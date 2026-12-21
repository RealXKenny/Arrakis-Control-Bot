import { describe, expect, it, vi } from "vitest";

import { parseLanguageChange, parsePickedLanguages } from "../../../../src/infrastructure/http/dashboard/DashboardLanguageClient.js";
import { MemberLanguages } from "../../../../src/modules/community/language/MemberLanguages.js";
import { LANGUAGE_CHOICES, languageCardBody } from "../../../../src/modules/community/language/languageCard.js";
import { BOT_LANGUAGES } from "../../../../src/shared/i18n/languages.js";
import { interactionLanguage } from "../../../../src/support/i18n/localizeInteractions.js";

const ORIGIN = "https://dashboard.example.com";
const PAUL = "100000000000000001";
const CHANI = "100000000000000002";
const list = (entries: Record<string, string>, complete = true) => ({ complete, locales: new Map(Object.entries(entries)) as never });

describe("DashboardLanguageClient parsing", () => {
  it("keeps links on the configured dashboard and refuses a language this bot does not know", () => {
    expect(parseLanguageChange({ ok: true, apiVersion: "1", status: "ok", locale: "de", url: "https://evil.example/" }, ORIGIN))
      .toEqual({ status: "ok", locale: "de", url: `${ORIGIN}/` });
    expect(() => parseLanguageChange({ ok: true, apiVersion: "1", status: "ok", locale: "xx", url: ORIGIN }, ORIGIN)).toThrow();
    expect(() => parseLanguageChange({ ok: true, apiVersion: "2", status: "ok", locale: null }, ORIGIN)).toThrow();
  });

  it("skips bad entries one by one in the list", () => {
    const parsed = parsePickedLanguages({ ok: true, apiVersion: "1", status: "ok", complete: false, locales: { [PAUL]: "de", chani: "fr", [CHANI]: "xx" } });
    expect(parsed).toEqual({ complete: false, locales: new Map([[PAUL, "de"]]) });
  });
});

describe("MemberLanguages picked languages (#115)", () => {
  it("prefers the picked language over the stored Discord language, and a dashboard-sent locale over both", async () => {
    const languages = new MemberLanguages(null);
    languages.remember(PAUL, "ja");
    expect(await languages.languageFor(PAUL)).toBe("ja");
    languages.pick(PAUL, "de");
    expect(languages.pickedFor(PAUL)).toBe("de");
    expect(await languages.languageFor(PAUL)).toBe("de");
    expect(await languages.languageFor(PAUL, { dashboardLocale: "fr" })).toBe("fr");
    languages.pick(PAUL, null);
    expect(await languages.languageFor(PAUL)).toBe("ja");
  });

  it("replaces the list on sync but keeps changes made on this shard after the sync started", async () => {
    const languages = new MemberLanguages(null);
    let release!: (value: unknown) => void;
    const pending = new Promise((resolve) => { release = resolve; });
    const source = { list: vi.fn(async () => { await pending; return list({ [PAUL]: "de", [CHANI]: "fr" }); }) };
    let clock = 1_000;
    const sync = languages.syncPicked(source, () => clock);
    // While the dashboard is answering, Chani picks Automatic and Paul picks Korean here.
    clock = 2_000;
    languages.pick(CHANI, null, 1_500);
    languages.pick(PAUL, "ko", 1_500);
    expect(await languages.syncPicked(source)).toBe(false); // overlapping run skipped
    release(undefined);
    expect(await sync).toBe(true);
    expect(languages.pickedFor(PAUL)).toBe("ko");
    expect(languages.pickedFor(CHANI)).toBeNull();
    // The next sync started after those changes, so the dashboard's list wins again.
    source.list.mockResolvedValueOnce(list({ [PAUL]: "it" }));
    expect(await languages.syncPicked(source, () => 3_000)).toBe(true);
    expect(languages.pickedFor(PAUL)).toBe("it");
  });

  it("keeps the last list when the dashboard fails or cannot say, and logs failures once", async () => {
    const warn = vi.fn();
    const info = vi.fn();
    const languages = new MemberLanguages(null, { warn, info });
    await languages.syncPicked({ list: () => Promise.resolve(list({ [PAUL]: "de" })) });
    expect(await languages.syncPicked({ list: () => Promise.resolve(null) })).toBe(false);
    const failing = { list: () => Promise.reject(new Error("HTTP 503")) };
    await languages.syncPicked(failing);
    await languages.syncPicked(failing);
    expect(languages.pickedFor(PAUL)).toBe("de");
    expect(warn).toHaveBeenCalledOnce();
    await languages.syncPicked({ list: () => Promise.resolve(list({ [PAUL]: "de" }, false)) });
    expect(info).toHaveBeenCalledWith(expect.stringContaining("after 2 failed syncs"));
    expect(warn).toHaveBeenLastCalledWith(expect.stringContaining("only part"));
  });

  it("syncs at start and on an interval until stopped", async () => {
    vi.useFakeTimers();
    try {
      const languages = new MemberLanguages(null);
      const source = { list: vi.fn(() => Promise.resolve(list({}))) };
      languages.startPickedSync(source, 1_000);
      languages.startPickedSync(source, 1_000); // a second start is ignored
      await vi.advanceTimersByTimeAsync(2_500);
      expect(source.list).toHaveBeenCalledTimes(3);
      languages.stopPickedSync();
      await vi.advanceTimersByTimeAsync(5_000);
      expect(source.list).toHaveBeenCalledTimes(3);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe("interactionLanguage with a picked language", () => {
  it("answers in the picked language before the member's Discord language", () => {
    const languages = new MemberLanguages(null);
    languages.pick(PAUL, "pl");
    const client = { memberLanguages: languages };
    expect(interactionLanguage({ locale: "fr", guildLocale: "de", user: { id: PAUL }, client })).toBe("pl");
    expect(interactionLanguage({ locale: "fr", guildLocale: "de", user: { id: CHANI }, client })).toBe("fr");
    expect(interactionLanguage({ locale: "fr", guildLocale: "de", user: { id: PAUL } })).toBe("fr");
  });
});

describe("/language card", () => {
  const url = `${ORIGIN}/`;
  it("offers Automatic and every language under its own name", () => {
    expect(LANGUAGE_CHOICES.map((choice) => choice.value)).toEqual(["automatic", ...BOT_LANGUAGES]);
    expect(LANGUAGE_CHOICES.find((choice) => choice.value === "ja")?.name).toBe("日本語");
  });

  it("words each answer", () => {
    expect(languageCardBody("set", { status: "ok", locale: "de", url }, "en")).toContain("now answers you in **Deutsch**");
    expect(languageCardBody("status", { status: "ok", locale: "de", url }, "en")).toContain("You picked **Deutsch**");
    expect(languageCardBody("status", { status: "ok", locale: null, url }, "fr")).toContain("(now **Français**)");
    expect(languageCardBody("clear", { status: "ok", locale: null, url }, "fr")).toContain("follows your Discord language again");
    expect(languageCardBody("set", { status: "ok", locale: "de", url }, "en")).toContain(`[dashboard page](${url})`);
    expect(languageCardBody("set", { status: "limited" }, "en")).toContain("too often");
    expect(languageCardBody("set", { status: "unavailable" }, "en")).toContain("unavailable");
  });
});
