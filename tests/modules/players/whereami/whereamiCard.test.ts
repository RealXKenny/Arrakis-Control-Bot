import { describe, expect, it } from "vitest";

import { parseWhereami, type Whereami } from "../../../../src/infrastructure/http/dashboard/DashboardWhereamiClient.js";
import { whereamiCardBody } from "../../../../src/modules/players/whereami/whereamiCard.js";

const ORIGIN = "https://dashboard.example.com";
const ok = (extra: Partial<Extract<Whereami, { status: "ok" }>> = {}): Whereami => ({
  status: "ok",
  online: true,
  lastSeenAt: null,
  map: "HaggaBasin",
  mapLabel: "Hagga Basin",
  place: { kind: "region", name: "Western Vermillius Gap" },
  position: { x: -120000, y: 60000, z: 2141 },
  url: `${ORIGIN}/map/hagga-basin`,
  ...extra,
});

describe("whereamiCardBody", () => {
  it("names the place, the coordinates and the live map", () => {
    const body = whereamiCardBody(ok());
    expect(body).toContain("Your character is online.");
    expect(body).toContain("📍 You are in **Western Vermillius Gap** (Hagga Basin).");
    expect(body).toContain("-# Coordinates: -120,000, 60,000, 2,141");
    expect(body).toContain(`Live map: ${ORIGIN}/map/hagga-basin`);
  });

  it("words a just-logged-out character and each kind of place", () => {
    expect(whereamiCardBody(ok({ online: false, lastSeenAt: 1_765_224_000_000 }))).toContain("Your character logged out <t:1765224000:R>.");
    expect(whereamiCardBody(ok({ online: false }))).toContain("Your character just logged out.");
    expect(whereamiCardBody(ok({ place: { kind: "near", name: "Sheol" } }))).toContain("📍 Near **Sheol** (Hagga Basin).");
    expect(whereamiCardBody(ok({ map: "DeepDesert", mapLabel: "Deep Desert", place: { kind: "sector", name: "E5", pvp: true } }))).toContain("📍 Deep Desert sector **E5** (PvP).");
    expect(whereamiCardBody(ok({ place: { kind: "sector", name: "A1", pvp: false } }))).toContain("(PvE).");
    expect(whereamiCardBody(ok({ map: "Arrakeen", mapLabel: "Arrakeen", place: { kind: "hub", name: "Arrakeen" } }))).toContain("📍 You are in **Arrakeen**.");
    expect(whereamiCardBody(ok({ map: null, mapLabel: null, place: null }))).toContain("Somewhere the live map does not show");
  });

  it("escapes place names so they cannot change the formatting", () => {
    expect(whereamiCardBody(ok({ place: { kind: "region", name: "The O'odham *x*" } }))).toContain("The O'odham \\*x\\*");
  });

  it("explains offline and refused lookups without a position", () => {
    const offline = whereamiCardBody({ status: "offline", lastSeenAt: 1_765_220_400_000 });
    expect(offline).toContain("Your character went offline <t:1765220400:R>.");
    expect(offline).toContain("15 minutes after you log out");
    expect(offline).not.toContain("Coordinates");
    expect(whereamiCardBody({ status: "offline", lastSeenAt: null })).toContain("Your character is offline.");
    expect(whereamiCardBody({ status: "unlinked" })).toContain("player link panel");
    expect(whereamiCardBody({ status: "limited" })).toContain("Too many location lookups");
    expect(whereamiCardBody({ status: "disabled" })).toContain("not available on this server");
    expect(whereamiCardBody({ status: "unavailable" })).toContain("unavailable right now");
  });
});

describe("parseWhereami", () => {
  const body = {
    ok: true,
    apiVersion: "1",
    status: "ok",
    online: true,
    lastSeenAt: "2026-12-08T19:59:30.250Z",
    map: "HaggaBasin",
    mapLabel: "Hagga Basin",
    place: { kind: "region", name: "Western Vermillius Gap" },
    position: { x: -120000, y: 60000, z: 2141 },
    url: `${ORIGIN}/map/hagga-basin`,
  };

  it("keeps links on the configured dashboard and drops unknown maps and places", () => {
    expect(parseWhereami({ ...body, url: "https://evil.example/map" }, ORIGIN)).toMatchObject({ url: `${ORIGIN}/map` });
    expect(parseWhereami({ ...body, map: "Moon" }, ORIGIN)).toMatchObject({ map: null, mapLabel: null, place: null });
    expect(parseWhereami({ ...body, place: { kind: "teleport", name: "x" } }, ORIGIN)).toMatchObject({ place: null });
    expect(parseWhereami({ ...body, place: { kind: "sector", name: "Z9", pvp: true } }, ORIGIN)).toMatchObject({ place: null });
  });

  it("refuses answers without a usable position or the wrong API version", () => {
    expect(() => parseWhereami({ ...body, position: { x: "1", y: 2, z: 3 } }, ORIGIN)).toThrow();
    expect(() => parseWhereami({ ...body, position: { x: 1e12, y: 2, z: 3 } }, ORIGIN)).toThrow();
    expect(() => parseWhereami({ ...body, apiVersion: "2" }, ORIGIN)).toThrow();
    expect(() => parseWhereami({ ...body, online: "yes" }, ORIGIN)).toThrow();
    expect(() => parseWhereami(null, ORIGIN)).toThrow();
  });
});
