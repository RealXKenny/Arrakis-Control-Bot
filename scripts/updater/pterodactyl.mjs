/**
 * Optional Pterodactyl panel integration for the update supervisor (shared by the dashboard and the bot; keep both
 * copies identical).
 *
 * After an update, the server's panel settings can fall behind the release: a new Docker image, a new startup
 * command, or new egg variables. With PTERODACTYL_URL and an application (admin) API key the supervisor:
 *
 * 1. Updates the egg itself to the one that ships inside the verified release (variables added, changed or removed,
 *    their descriptions, defaults and visibility, the install script, Docker images and startup), on panels whose
 *    application API can write eggs (Pelican: POST /api/application/eggs/import, matched by the egg's UUID so the
 *    egg keeps its ID and every server keeps its values). Pterodactyl 2 has no nests and no such route; it updates
 *    eggs through its Admin API (POST /api/admin/eggs/{id}/import), which takes the client API key of a root
 *    administrator (PTERODACTYL_CLIENT_KEY) or that administrator's signed-in session. Pterodactyl 1.x has no API that
 *    writes eggs: there, with
 *    PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD (plus PTERODACTYL_ADMIN_TOTP_SECRET for an account with
 *    two-factor authentication), the supervisor signs in to the admin area and uses its Update Egg import, checks the
 *    result through the API and signs out. Without them it writes the release egg to .arrakis/pterodactyl-egg.json
 *    and names every difference once per release, so the egg can be re-imported by hand in one step.
 * 2. Brings the server's startup command and Docker image in line with the release egg, and with a client API key
 *    restarts the server once so the change takes effect.
 *
 * Variable values are never changed: every current value is sent back exactly as the panel holds it. Only an egg
 * that is recognisably this application's (same name or author) is ever updated; a server on another egg is left
 * alone. PTERODACTYL_EGG_SYNC=off keeps the egg untouched and only syncs startup and image.
 *
 * Nothing here runs without the keys, and a panel that cannot be reached only produces a log line: the application
 * keeps running either way.
 */
import { Buffer } from "node:buffer";
import { execFile } from "node:child_process";
import { createHmac } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import process from "node:process";
import { URL, pathToFileURL } from "node:url";
import { promisify } from "node:util";

const KEY = /^[A-Za-z0-9_]{20,128}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const IMAGE =
  /^[a-z0-9][a-z0-9._/-]{0,200}(:[\w.-]{1,128})?(@sha256:[0-9a-f]{64})?$/;
const PRIVATE_HOST =
  /^(localhost|127\.\d+\.\d+\.\d+|10\.\d+\.\d+\.\d+|192\.168\.\d+\.\d+|172\.(1[6-9]|2\d|3[01])\.\d+\.\d+|\[::1\])$/;
const STATE_FILE = path.join(".arrakis", "pterodactyl.json");
const EGG_FILE = path.join(".arrakis", "pterodactyl-egg.json");
const OFF = /^(0|false|no|off)$/i;

/** Environment variables only the supervisor needs; the application itself never receives them. */
export const SUPERVISOR_ONLY_ENV = Object.freeze([
  "PTERODACTYL_APPLICATION_KEY",
  "PTERODACTYL_CLIENT_KEY",
  "PTERODACTYL_ADMIN_USER",
  "PTERODACTYL_ADMIN_PASSWORD",
  "PTERODACTYL_ADMIN_TOTP_SECRET",
]);
const TOTP_SECRET = /^[A-Z2-7]{16,128}=*$/;
/** A failed admin sign-in is tried again after this long at the earliest, so a wrong password never hammers the panel. */
const ADMIN_RETRY_MS = 6 * 60 * 60 * 1000;

/**
 * Panel settings, or null when the integration is not configured. Throws a plain Error with a readable message for
 * a value that is set but malformed, so the supervisor can say what to fix.
 */
export function pterodactylSettings(env = process.env) {
  const url = String(env.PTERODACTYL_URL ?? "").trim();
  const applicationKey = String(env.PTERODACTYL_APPLICATION_KEY ?? "").trim();
  const clientKey = String(env.PTERODACTYL_CLIENT_KEY ?? "").trim();
  const enabled = !OFF.test(String(env.PTERODACTYL_SYNC ?? "").trim());
  const eggSync = !OFF.test(String(env.PTERODACTYL_EGG_SYNC ?? "").trim());
  if (!url && !applicationKey && !clientKey) return null;
  if (!enabled) return null;
  if (!url)
    throw new Error(
      "PTERODACTYL_URL is empty, so the panel keys cannot be used",
    );
  let parsed;
  try {
    parsed = new URL(url);
  } catch {
    throw new Error(
      "PTERODACTYL_URL must be the panel address, such as https://panel.example.com",
    );
  }
  const local =
    parsed.protocol === "http:" && PRIVATE_HOST.test(parsed.hostname);
  if (
    (parsed.protocol !== "https:" && !local) ||
    parsed.username ||
    parsed.password ||
    parsed.search
  )
    throw new Error(
      "PTERODACTYL_URL must use https (http only on a private network) and carry no credentials",
    );
  if (applicationKey && !KEY.test(applicationKey))
    throw new Error("PTERODACTYL_APPLICATION_KEY is malformed");
  if (clientKey && !KEY.test(clientKey))
    throw new Error("PTERODACTYL_CLIENT_KEY is malformed");
  const adminUser = String(env.PTERODACTYL_ADMIN_USER ?? "").trim();
  const adminPassword = String(env.PTERODACTYL_ADMIN_PASSWORD ?? "");
  const adminTotp = String(env.PTERODACTYL_ADMIN_TOTP_SECRET ?? "")
    .replace(/\s+/g, "")
    .toUpperCase();
  if (Boolean(adminUser) !== Boolean(adminPassword))
    throw new Error(
      "PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD must be set together",
    );
  if (adminTotp && !TOTP_SECRET.test(adminTotp))
    throw new Error(
      "PTERODACTYL_ADMIN_TOTP_SECRET must be the base32 secret of the account (letters A-Z and 2-7)",
    );
  const serverUuid = String(env.P_SERVER_UUID ?? "").trim();
  if (!UUID.test(serverUuid))
    throw new Error(
      "P_SERVER_UUID is missing; the panel integration only works on Pterodactyl",
    );
  return {
    panel: parsed.origin + parsed.pathname.replace(/\/+$/, ""),
    applicationKey: applicationKey || null,
    clientKey: clientKey || null,
    serverUuid,
    eggSync,
    admin: adminUser
      ? {
          user: adminUser,
          password: adminPassword,
          totpSecret: adminTotp || null,
        }
      : null,
  };
}

/** The environment the application is started with: everything except the panel keys. */
export function applicationEnvironment(env = process.env) {
  const copy = { ...env };
  for (const name of SUPERVISOR_ONLY_ENV) delete copy[name];
  return copy;
}

/**
 * The egg that ships with the installed release, named by package.json `arrakisRelease.egg`: a JSON file, or a
 * script exporting `createPterodactylEgg()`. Returns null when the release names none.
 */
export async function loadReleaseEgg(root, config) {
  const relative = config?.egg;
  if (!relative) return null;
  if (
    typeof relative !== "string" ||
    path.isAbsolute(relative) ||
    relative.split(/[\\/]/).includes("..")
  )
    throw new Error("arrakisRelease.egg must be a path inside the install");
  const file = path.join(root, relative);
  if (relative.endsWith(".json"))
    return JSON.parse(await fs.readFile(file, "utf8"));
  if (!relative.endsWith(".mjs"))
    throw new Error("arrakisRelease.egg must be a .json or .mjs file");
  // In a process of its own: this supervisor stays running across updates, and Node keeps the first copy of a module
  // it imported, so importing here would hand the panel the egg of the version that was installed before.
  const script = `const loaded = await import(process.argv[1]);
    if (typeof loaded.createPterodactylEgg !== 'function') process.exit(3);
    process.stdout.write(JSON.stringify(loaded.createPterodactylEgg()));`;
  try {
    const { stdout } = await promisify(execFile)(
      process.execPath,
      ["--input-type=module", "-e", script, pathToFileURL(file).href],
      // No panel keys or application secrets: building the egg needs only Node itself.
      {
        env: { PATH: process.env.PATH, SystemRoot: process.env.SystemRoot },
        maxBuffer: 10 * 1024 * 1024,
      },
    );
    return JSON.parse(stdout);
  } catch (error) {
    if (error?.code === 3)
      throw new Error(`${relative} does not export createPterodactylEgg()`, {
        cause: error,
      });
    throw error;
  }
}

/**
 * Compare the panel's view of this server with the release egg. Returns what to change (`image`, `startup`, either
 * may be null) and which egg variables the panel does not know yet.
 */
export function planSync(egg, server) {
  const images = Object.values(egg?.docker_images ?? {}).filter(
    (value) => typeof value === "string" && IMAGE.test(value),
  );
  const currentImage = server.container?.image ?? "";
  const image =
    images.length && !images.includes(currentImage) ? images[0] : null;
  const startup = typeof egg?.startup === "string" ? egg.startup.trim() : "";
  const currentStartup = String(server.container?.startup_command ?? "").trim();
  const panelVariables = new Set(
    serverVariables(server).map((variable) => variable.env_variable),
  );
  const missingVariables = (egg?.variables ?? [])
    .map((variable) => variable?.env_variable)
    .filter((name) => typeof name === "string" && !panelVariables.has(name));
  return {
    image,
    startup: startup && startup !== currentStartup ? startup : null,
    missingVariables,
  };
}

function serverVariables(server) {
  return (server.relationships?.variables?.data ?? [])
    .map((entry) => entry?.attributes)
    .filter(
      (variable) => variable && typeof variable.env_variable === "string",
    );
}

/** Every variable value exactly as the panel holds it, so a startup update changes no setting. */
export function currentEnvironment(server) {
  const environment = {};
  for (const variable of serverVariables(server))
    environment[variable.env_variable] =
      variable.server_value ?? variable.default_value ?? "";
  return environment;
}

async function panelRequest(settings, key, method, route, body, fetchImpl) {
  // A form (an egg file upload) sets its own multipart Content-Type with the boundary.
  const form = body instanceof globalThis.FormData;
  const response = await fetchImpl(`${settings.panel}${route}`, {
    method,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${key}`,
      ...(form ? {} : { "Content-Type": "application/json" }),
      "User-Agent": "arrakis-control-updater",
    },
    body:
      body === undefined
        ? undefined
        : form || typeof body === "string"
          ? body
          : JSON.stringify(body),
    redirect: "error",
    signal: globalThis.AbortSignal.timeout(15_000),
  });
  if (response.status === 204) return null;
  const text = await response.text();
  if (!response.ok) {
    let detail = "";
    try {
      detail = JSON.parse(text)?.errors?.[0]?.detail ?? "";
    } catch {
      // Not JSON; the status says enough.
    }
    const error = new Error(
      `the panel answered ${response.status}${detail ? ` (${String(detail).slice(0, 200)})` : ""}`,
    );
    error.status = response.status;
    throw error;
  }
  if (text.length > 4 * 1024 * 1024)
    throw new Error("the panel response was too large");
  return text ? JSON.parse(text) : null;
}

/** This server as the application API sees it, with its variables. */
export async function findServer(settings, fetchImpl = globalThis.fetch) {
  const query = `filter[uuid]=${encodeURIComponent(settings.serverUuid)}&include=variables`;
  const list = await panelRequest(
    settings,
    settings.applicationKey,
    "GET",
    `/api/application/servers?${query}`,
    undefined,
    fetchImpl,
  );
  const match = (list?.data ?? [])
    .map((entry) => entry?.attributes)
    .find((server) => server?.uuid === settings.serverUuid);
  if (!match) throw new Error("the application API key cannot see this server");
  return match;
}

/** The release egg with the version it belongs to in its description, so the panel shows which release it matches. */
export function versionedEgg(egg, version) {
  const description = String(egg?.description ?? "").replace(
    /\s*Release \d+\.\d+\.\d+[^\s]*\.$/,
    "",
  );
  return {
    ...egg,
    description: version
      ? `${description} Release ${version}.`.trim()
      : description,
  };
}

const VARIABLE_FIELDS = [
  "name",
  "description",
  "default_value",
  "user_viewable",
  "user_editable",
  "rules",
];

function normalisedField(field, value) {
  if (field === "rules")
    return (
      Array.isArray(value) ? value.join("|") : String(value ?? "")
    ).trim();
  if (field === "user_viewable" || field === "user_editable")
    return value === true || value === 1 || value === "1";
  return String(value ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
}

function lines(text) {
  return String(text ?? "")
    .replace(/\r\n/g, "\n")
    .trim();
}

/**
 * Every way the panel's egg differs from the release egg, as short readable lines. `panelVariables` are the egg's
 * variable attributes as the application API returns them. The description is compared only with `description: true`
 * (it carries the release number, which alone is no reason to ask anyone to re-import an egg by hand).
 */
export function eggChanges(
  releaseEgg,
  panelEgg,
  panelVariables,
  { description = false } = {},
) {
  const changes = [];
  if (
    description &&
    lines(panelEgg?.description) !== lines(releaseEgg?.description)
  )
    changes.push("description");
  if (lines(panelEgg?.startup) !== lines(releaseEgg?.startup))
    changes.push("startup command");
  const images = (value) =>
    Object.values(value ?? {})
      .map(String)
      .sort()
      .join(",");
  if (images(panelEgg?.docker_images) !== images(releaseEgg?.docker_images))
    changes.push("Docker images");
  const install = releaseEgg?.scripts?.installation;
  if (install && lines(panelEgg?.script?.install) !== lines(install.script))
    changes.push("install script");
  if (
    install?.container &&
    String(panelEgg?.script?.container ?? "") !== install.container
  )
    changes.push("install container");
  if (
    releaseEgg?.config?.stop !== undefined &&
    String(panelEgg?.config?.stop ?? "") !== releaseEgg.config.stop
  )
    changes.push("stop command");

  const panel = new Map(
    (panelVariables ?? [])
      .filter((v) => typeof v?.env_variable === "string")
      .map((v) => [v.env_variable, v]),
  );
  const release = (releaseEgg?.variables ?? []).filter(
    (v) => typeof v?.env_variable === "string",
  );
  const added = release
    .filter((v) => !panel.has(v.env_variable))
    .map((v) => v.env_variable);
  const releaseNames = new Set(release.map((v) => v.env_variable));
  const removed = [...panel.keys()].filter((name) => !releaseNames.has(name));
  const changed = release
    .filter((v) => panel.has(v.env_variable))
    .filter((v) =>
      VARIABLE_FIELDS.some(
        (field) =>
          normalisedField(field, v[field]) !==
          normalisedField(field, panel.get(v.env_variable)[field]),
      ),
    )
    .map((v) => v.env_variable);
  if (added.length) changes.push(`new variables ${added.join(", ")}`);
  if (changed.length) changes.push(`changed variables ${changed.join(", ")}`);
  if (removed.length) changes.push(`removed variables ${removed.join(", ")}`);
  return changes;
}

/** Whether the panel's egg is this application's egg (same name or author), so it is safe to replace. */
export function isReleaseEgg(panelEgg, releaseEgg) {
  const same = (a, b) =>
    String(a ?? "")
      .trim()
      .toLowerCase() ===
    String(b ?? "")
      .trim()
      .toLowerCase();
  return (
    (Boolean(releaseEgg?.name) && same(panelEgg?.name, releaseEgg.name)) ||
    (Boolean(releaseEgg?.author) && same(panelEgg?.author, releaseEgg.author))
  );
}

/**
 * Pterodactyl 1.x reports the nest on every server; Pelican and Pterodactyl 2 have none (a server made on 1.x can still
 * name one on Pterodactyl 2). syncEgg tells Pelican and Pterodactyl 2 apart by their answers and then uses
 * 'pterodactyl2'.
 */
export function panelFlavour(server) {
  return server?.nest !== undefined && server?.nest !== null
    ? "pterodactyl"
    : "pelican";
}

/** The current RFC 6238 code (SHA-1, 6 digits, 30 s) for a base32 authenticator secret. */
export function totpCode(secret, now = Date.now()) {
  const alphabet = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
  let bits = "";
  for (const char of String(secret).replace(/=+$/, "").toUpperCase()) {
    const index = alphabet.indexOf(char);
    if (index < 0) throw new Error("the authenticator secret is not base32");
    bits += index.toString(2).padStart(5, "0");
  }
  const key = Buffer.from(
    (bits.match(/.{8}/g) ?? []).map((byte) => Number.parseInt(byte, 2)),
  );
  const counter = Buffer.alloc(8);
  counter.writeBigUInt64BE(BigInt(Math.floor(now / 30_000)));
  const digest = createHmac("sha1", key).update(counter).digest();
  const offset = digest[digest.length - 1] & 0x0f;
  const value = (digest.readUInt32BE(offset) & 0x7fffffff) % 1_000_000;
  return String(value).padStart(6, "0");
}

function cookieJar() {
  const jar = new Map();
  return {
    get: (name) => jar.get(name),
    header: () =>
      [...jar].map(([name, value]) => `${name}=${value}`).join("; "),
    store(response) {
      const cookies =
        typeof response.headers.getSetCookie === "function"
          ? response.headers.getSetCookie()
          : [response.headers.get("set-cookie")].filter(Boolean);
      for (const cookie of cookies) {
        const pair = String(cookie).split(";")[0];
        const split = pair.indexOf("=");
        if (split < 1) continue;
        const name = pair.slice(0, split).trim();
        const value = pair.slice(split + 1).trim();
        if (!value || value === "deleted") jar.delete(name);
        else jar.set(name, value);
      }
    },
  };
}

async function webRequest(
  settings,
  jar,
  method,
  route,
  body,
  fetchImpl,
  { stateful = false } = {},
) {
  const headers = {
    Accept: "application/json",
    "X-Requested-With": "XMLHttpRequest",
    "User-Agent": "arrakis-control-updater",
  };
  // Pterodactyl 2's Admin API only treats a request as the signed-in session when it comes from the panel's own origin.
  if (stateful) {
    headers.Origin = new URL(settings.panel).origin;
    headers.Referer = `${settings.panel}/`;
  }
  const cookies = jar.header();
  if (cookies) headers.Cookie = cookies;
  const xsrf = jar.get("XSRF-TOKEN");
  if (xsrf) headers["X-XSRF-TOKEN"] = decodeURIComponent(xsrf);
  if (typeof body === "string") headers["Content-Type"] = "application/json";
  const response = await fetchImpl(`${settings.panel}${route}`, {
    method,
    headers,
    body,
    redirect: "manual",
    signal: globalThis.AbortSignal.timeout(20_000),
  });
  jar.store(response);
  return response;
}

async function webJson(response) {
  try {
    return JSON.parse(await response.text());
  } catch {
    return null;
  }
}

const RECAPTCHA_ADVICE =
  "the panel asks for a reCAPTCHA at sign-in, which the updater cannot answer; turn reCAPTCHA off under " +
  "Admin → Settings → Advanced, or import the egg by hand";

/** Whether the panel's sign-in page says reCAPTCHA is on (`window.SiteConfiguration` on Pterodactyl 1.x). */
export function asksForRecaptcha(page) {
  return /"recaptcha"\s*:\s*\{\s*"enabled"\s*:\s*true\b/.test(String(page));
}

/**
 * Why the panel turned the admin sign-in down, from its status and JSON error, without quoting anything that could
 * carry a secret. Wrong credentials (400, 401, 403, 422) are told apart from an expired session (419), rate limiting
 * (429) and a failure of the panel itself (5xx), which says nothing about the user or password.
 */
export function signInFailure(status, answer) {
  const error = answer?.errors?.[0] ?? {};
  const detail = String(error.detail ?? answer?.message ?? "");
  const code = /^[A-Za-z]\w{0,59}$/.test(String(error.code ?? ""))
    ? ` ${error.code}`
    : "";
  if (/recaptcha/i.test(detail)) return RECAPTCHA_ADVICE;
  if (status === 429)
    return "the panel is limiting sign-in attempts; it is tried again later";
  if (status === 419)
    return (
      "the panel did not accept the sign-in session (419: its CSRF cookie was refused or expired); check that " +
      "PTERODACTYL_URL is the panel's own address and that nothing in front of the panel drops its cookies"
    );
  if (status >= 500)
    return (
      `the panel failed with a server error while signing in (${status}${code}), so the admin user and password ` +
      "were not checked; the panel's own log (storage/logs) names the cause. Pterodactyl 1.x also answers this way " +
      "while reCAPTCHA is on (Admin → Settings → Advanced)"
    );
  if (status === 400 || status === 401 || status === 403 || status === 422)
    return `the panel rejected the admin user or password (${status}); check PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD`;
  return `the panel refused the admin sign-in (${status}${code})`;
}

/** The release egg as the egg file an administrator would upload (`import_file`). */
function eggFileForm(releaseEgg) {
  const form = new globalThis.FormData();
  form.append(
    "import_file",
    new globalThis.Blob([`${JSON.stringify(releaseEgg, null, 2)}\n`], {
      type: "application/json",
    }),
    "egg.json",
  );
  return form;
}

/**
 * Pterodactyl 2: update the egg from the release egg file through the Admin API with a root administrator's client API
 * key. The panel keeps the egg's ID and every server's values. Throws the panel's answer (with `status`) on a refusal.
 */
export async function importEggThroughAdminApi({
  settings,
  eggId,
  releaseEgg,
  fetchImpl = globalThis.fetch,
}) {
  await panelRequest(
    settings,
    settings.clientKey,
    "POST",
    `/api/admin/eggs/${encodeURIComponent(eggId)}/import`,
    eggFileForm(releaseEgg),
    fetchImpl,
  );
}

/**
 * Update the egg the way an administrator does, signed in as PTERODACTYL_ADMIN_USER, with the account's two-factor code
 * when PTERODACTYL_ADMIN_TOTP_SECRET is set. Pterodactyl 1.x: the admin area's Update Egg (Nests → egg). Pterodactyl 2
 * (`flavour: 'pterodactyl2'`): the Admin API's egg import, which the admin area itself uses with the signed-in session.
 * The panel keeps the egg's ID and every server's values; it adds, changes and removes variables to match the file.
 * Signs out afterwards. Throws a readable Error on any refusal.
 */
export async function importEggAsAdmin({
  settings,
  eggId,
  releaseEgg,
  flavour = "pterodactyl",
  fetchImpl = globalThis.fetch,
}) {
  const two = flavour === "pterodactyl2";
  const options = { stateful: two };
  const jar = cookieJar();
  const loginPage = await webRequest(
    settings,
    jar,
    "GET",
    "/auth/login",
    undefined,
    fetchImpl,
    options,
  );
  const page = await loginPage.text().catch(() => "");
  // The updater cannot solve a reCAPTCHA. Stop before posting the password, so no failed attempt is counted: on
  // Pterodactyl 1.x a sign-in without a reCAPTCHA answer does not even fail cleanly, a panel bug turns it into a 500.
  if (asksForRecaptcha(page)) throw new Error(RECAPTCHA_ADVICE);
  // Pterodactyl 2's sign-in page is part of its single-page app; Sanctum hands out the CSRF cookie on its own route.
  if (two && !jar.get("XSRF-TOKEN")) {
    const csrf = await webRequest(
      settings,
      jar,
      "GET",
      "/sanctum/csrf-cookie",
      undefined,
      fetchImpl,
      options,
    );
    await csrf.text().catch(() => "");
  }
  if (!jar.get("XSRF-TOKEN"))
    throw new Error(
      "the panel sign-in page set no CSRF cookie; is PTERODACTYL_URL right?",
    );
  let response = await webRequest(
    settings,
    jar,
    "POST",
    "/auth/login",
    JSON.stringify({
      user: settings.admin.user,
      password: settings.admin.password,
    }),
    fetchImpl,
    options,
  );
  let answer = await webJson(response);
  if (!response.ok) throw new Error(signInFailure(response.status, answer));
  if (answer?.data?.complete === false) {
    if (!settings.admin.totpSecret)
      throw new Error(
        "the admin account uses two-factor authentication; set PTERODACTYL_ADMIN_TOTP_SECRET",
      );
    response = await webRequest(
      settings,
      jar,
      "POST",
      "/auth/login/checkpoint",
      JSON.stringify({
        confirmation_token: answer.data.confirmation_token,
        authentication_code: totpCode(settings.admin.totpSecret),
      }),
      fetchImpl,
      options,
    );
    answer = await webJson(response);
    if (!response.ok)
      throw new Error(
        "the panel refused the two-factor code; check PTERODACTYL_ADMIN_TOTP_SECRET and the server clock",
      );
  }
  if (answer?.data?.complete !== true)
    throw new Error("the panel did not complete the admin sign-in");
  try {
    const form = eggFileForm(releaseEgg);
    if (!two) form.append("_method", "PUT");
    response = await webRequest(
      settings,
      jar,
      "POST",
      two
        ? `/api/admin/eggs/${encodeURIComponent(eggId)}/import`
        : `/admin/nests/egg/${encodeURIComponent(eggId)}`,
      form,
      fetchImpl,
      options,
    );
    const location = response.headers.get("location") ?? "";
    await response.text().catch(() => "");
    if (response.status === 403)
      throw new Error("the admin user is not a panel (root) administrator");
    if (two && (response.status === 401 || response.status === 419))
      throw new Error(
        `the panel's Admin API did not accept the signed-in session (${response.status})`,
      );
    if (response.status >= 400 || /\/auth\/login/.test(location))
      throw new Error(`the panel refused the egg update (${response.status})`);
  } finally {
    await webRequest(
      settings,
      jar,
      "POST",
      "/auth/logout",
      undefined,
      fetchImpl,
      options,
    )
      .then((done) => done.text())
      .catch(() => undefined);
  }
}

const describeError = (error) =>
  error instanceof Error ? error.message : String(error);
const eggVariables = (egg) =>
  (egg?.relationships?.variables?.data ?? [])
    .map((entry) => entry?.attributes)
    .filter(Boolean);

/**
 * Update the server's egg to the release egg. Returns `{ updated }`. Never throws for a panel that refuses: a key
 * without egg permissions, a panel without an egg API or a foreign egg only produce a log line.
 */
export async function syncEgg({
  root,
  settings,
  server,
  releaseEgg,
  version,
  log,
  fetchImpl = globalThis.fetch,
}) {
  if (!settings.eggSync || !releaseEgg) return { updated: false };
  let flavour = panelFlavour(server);
  const flatRoute = `/api/application/eggs/${encodeURIComponent(server.egg)}`;
  let eggRoute =
    flavour === "pterodactyl"
      ? `/api/application/nests/${encodeURIComponent(server.nest)}/eggs/${encodeURIComponent(server.egg)}`
      : flatRoute;
  const readEgg = async () => {
    const route = `${eggRoute}?include=variables`;
    const answer = await panelRequest(
      settings,
      settings.applicationKey,
      "GET",
      route,
      undefined,
      fetchImpl,
    );
    return answer?.attributes;
  };
  let panelEgg;
  try {
    try {
      panelEgg = await readEgg();
    } catch (error) {
      // Pterodactyl 2 removed the nest routes (they answer 404), yet a server made on 1.x can still name its nest.
      if (flavour !== "pterodactyl" || error?.status !== 404) throw error;
      flavour = "pterodactyl2";
      eggRoute = flatRoute;
      panelEgg = await readEgg();
    }
  } catch (error) {
    if (error?.status === 403 || error?.status === 401)
      log(
        "Panel: the application API key cannot read eggs, so the egg is not updated. Give the key read access to " +
          (flavour === "pterodactyl"
            ? "Nests and Eggs."
            : "Eggs (and write access to update them on Pelican)."),
      );
    else
      log(`Panel: could not read the server's egg (${describeError(error)}).`);
    return { updated: false };
  }
  if (!panelEgg) return { updated: false };
  const state = await readState(root);
  if (!isReleaseEgg(panelEgg, releaseEgg)) {
    if (state.foreignEggReported !== `${version}|${panelEgg.id}`) {
      log(
        `Panel: this server uses the egg "${panelEgg.name}", which is not the ${releaseEgg.name} egg, so it is left ` +
          "alone. Import the release egg and switch the server to it to keep its settings up to date automatically.",
      );
      await writeState(root, {
        ...state,
        foreignEggReported: `${version}|${panelEgg.id}`,
      });
    }
    return { updated: false };
  }
  const variables = eggVariables(panelEgg);
  // The description carries the release number: compare it only where the API itself can write the egg, so a new
  // number alone never asks anyone to import an egg by hand or sign in to the admin area.
  const apiWrites =
    flavour === "pelican" ||
    (flavour === "pterodactyl2" && Boolean(settings.clientKey));
  const changes = eggChanges(releaseEgg, panelEgg, variables, {
    description: apiWrites,
  });
  if (!changes.length) return { updated: false };
  const updated = () => {
    log(
      `Panel: egg "${panelEgg.name}" updated to ${version} (${changes.join("; ")}).`,
    );
    return { updated: true };
  };
  const confirm = async () => {
    const after = await readEgg();
    const left = after
      ? eggChanges(releaseEgg, after, eggVariables(after))
      : [];
    if (left.length)
      throw new Error(
        `the panel still differs afterwards (${left.join("; ")})`,
      );
  };

  if (flavour === "pelican") {
    try {
      // Compact JSON on one line: Pelican reads the body as YAML, of which single-line JSON is a valid subset.
      await panelRequest(
        settings,
        settings.applicationKey,
        "POST",
        "/api/application/eggs/import",
        JSON.stringify({ ...releaseEgg, uuid: panelEgg.uuid }),
        fetchImpl,
      );
      return updated();
    } catch (error) {
      // Pterodactyl 2 has no nests either, but no such route: its GET-only /eggs/{egg} answers the POST with 405.
      if (error?.status === 405 || error?.status === 404)
        flavour = "pterodactyl2";
      else {
        if (error?.status === 403 || error?.status === 401)
          log(
            "Panel: the application API key cannot write eggs; give it Eggs read and write to update the egg.",
          );
        else log(`Panel: the egg update failed (${describeError(error)}).`);
        return { updated: false };
      }
    }
  }

  const two = flavour === "pterodactyl2";
  const handChanges = eggChanges(releaseEgg, panelEgg, variables);
  const report = `${version}|${handChanges.join(";")}`;
  if (two && settings.clientKey) {
    try {
      await importEggThroughAdminApi({
        settings,
        eggId: panelEgg.id,
        releaseEgg: panelEgg.uuid
          ? { ...releaseEgg, uuid: panelEgg.uuid }
          : releaseEgg,
        fetchImpl,
      });
      await confirm();
      return updated();
    } catch (error) {
      if (state.adminApiFailed !== report) {
        let message = `Panel: the egg update through the Admin API failed (${describeError(error)}).`;
        if (error?.status === 401 || error?.status === 403)
          message =
            "Panel: Pterodactyl 2 updates eggs only through its Admin API, which refused PTERODACTYL_CLIENT_KEY " +
            `(${describeError(error)}). The key must be a client API key of a root administrator.`;
        log(message);
        await writeState(root, {
          ...(await readState(root)),
          adminApiFailed: report,
        });
      }
    }
  }
  if (!handChanges.length) return { updated: false };

  // Leave the release egg ready to import, and update it as an administrator when a sign-in is configured.
  await fs.mkdir(path.join(root, ".arrakis"), { recursive: true });
  await fs.writeFile(
    path.join(root, EGG_FILE),
    `${JSON.stringify(releaseEgg, null, 2)}\n`,
    { mode: 0o644 },
  );
  const latest = await readState(root);
  if (settings.admin) {
    const lastFailure =
      latest.adminFailed?.report === report
        ? Date.parse(latest.adminFailed.at)
        : Number.NaN;
    if (!(Date.now() - lastFailure < ADMIN_RETRY_MS)) {
      try {
        await importEggAsAdmin({
          settings,
          eggId: panelEgg.id,
          releaseEgg,
          flavour,
          fetchImpl,
        });
        await confirm();
        const saved = await readState(root);
        delete saved.adminFailed;
        await writeState(root, saved);
        return updated();
      } catch (error) {
        log(
          `Panel: the egg update through the admin area failed: ${describeError(error)}. ` +
            "It is tried again in 6 hours or with the next release.",
        );
        await writeState(root, {
          ...(await readState(root)),
          adminFailed: { report, at: new Date().toISOString() },
        });
        return { updated: false };
      }
    }
    return { updated: false };
  }
  if (latest.eggReportedFor !== report) {
    const file = EGG_FILE.split(path.sep).join("/");
    const differs = `Panel: the egg "${panelEgg.name}" differs from ${version} (${handChanges.join("; ")}).`;
    let advice =
      "Pterodactyl's API cannot edit eggs: set PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD to have updates " +
      `do it, or import ${file} (File Manager → download) under Admin → Nests → the egg → Update Egg.`;
    if (two)
      advice =
        "Pterodactyl 2 updates eggs only through its Admin API: set PTERODACTYL_CLIENT_KEY to a client API key of a " +
        "root administrator (or PTERODACTYL_ADMIN_USER and PTERODACTYL_ADMIN_PASSWORD) to have updates do it, or " +
        `import ${file} (File Manager → download) over this egg in the panel's admin area (Eggs → the egg → import).`;
    log(
      `${differs} ${advice} Values already set on this server stay as they are.`,
    );
    await writeState(root, { ...latest, eggReportedFor: report });
  }
  return { updated: false };
}

async function readState(root) {
  try {
    return JSON.parse(await fs.readFile(path.join(root, STATE_FILE), "utf8"));
  } catch {
    return {};
  }
}

async function writeState(root, state) {
  await fs.mkdir(path.join(root, ".arrakis"), { recursive: true });
  await fs.writeFile(
    path.join(root, STATE_FILE),
    `${JSON.stringify(state, null, 2)}\n`,
    { mode: 0o600 },
  );
}

/**
 * Bring the panel's startup command and Docker image in line with the installed release's egg, then restart the
 * server once when that changed something (a new image or startup command only applies on the next container start).
 * Returns `{ changed, restarting }`. A restart is asked for at most once per release and target, so a panel that
 * keeps the old values can never cause a restart loop.
 */
export async function syncPanel({
  root,
  config,
  version,
  settings,
  log,
  fetchImpl = globalThis.fetch,
}) {
  if (!settings) return { changed: false, restarting: false };
  if (!settings.applicationKey) {
    log(
      "PTERODACTYL_CLIENT_KEY is set without PTERODACTYL_APPLICATION_KEY; the panel settings are not synced.",
    );
    return { changed: false, restarting: false };
  }
  const egg = await loadReleaseEgg(root, config);
  if (!egg) return { changed: false, restarting: false };
  const releaseEgg = versionedEgg(egg, version);
  let server = await findServer(settings, fetchImpl);
  const { updated: eggUpdated } = await syncEgg({
    root,
    settings,
    server,
    releaseEgg,
    version,
    log,
    fetchImpl,
  });
  // The egg update adds and removes variables; read the server again so the startup update sends the current set.
  if (eggUpdated) server = await findServer(settings, fetchImpl);
  const plan = planSync(egg, server);
  if (!plan.image && !plan.startup)
    return { changed: eggUpdated, restarting: false };

  const image = plan.image ?? server.container.image;
  const startup = plan.startup ?? server.container.startup_command;
  await panelRequest(
    settings,
    settings.applicationKey,
    "PATCH",
    `/api/application/servers/${encodeURIComponent(server.id)}/startup`,
    {
      startup,
      environment: currentEnvironment(server),
      egg: server.egg,
      image,
      skip_scripts: server.container?.skip_scripts === true,
    },
    fetchImpl,
  );
  if (plan.image) log(`Panel: Docker image set to ${image}.`);
  if (plan.startup)
    log("Panel: startup command updated to the one in the release egg.");

  const target = `${version}|${image}|${startup}`;
  const state = await readState(root);
  if (state.restartedFor === target)
    return { changed: true, restarting: false };
  if (!settings.clientKey) {
    log(
      "Restart the server from the panel once to use the new settings (or set PTERODACTYL_CLIENT_KEY to do it automatically).",
    );
    return { changed: true, restarting: false };
  }
  await writeState(root, {
    ...state,
    restartedFor: target,
    restartedAt: new Date().toISOString(),
  });
  await panelRequest(
    settings,
    settings.clientKey,
    "POST",
    `/api/client/servers/${encodeURIComponent(server.identifier)}/power`,
    { signal: "restart" },
    fetchImpl,
  );
  log("Panel: restarting the server so the new settings take effect.");
  return { changed: true, restarting: true };
}
