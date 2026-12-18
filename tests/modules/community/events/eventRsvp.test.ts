import { describe, expect, it, vi } from "vitest";
import { DashboardEventsClient, EventRsvpUnavailableError, parseEventRsvp, type EventRsvpResult } from "../../../../src/infrastructure/http/dashboard/DashboardEventsClient.js";
import { formatRsvpReply, parseRsvpId, rsvpButtonId, rsvpLinkRow } from "../../../../src/modules/community/events/eventRsvp.js";

const origin = "https://dash.example";
const answer = (overrides: Record<string, unknown> = {}) => ({
  ok: true,
  apiVersion: "1",
  outcome: "joined",
  event: {
    id: "spice-race",
    title: "Spice *race*",
    startsAt: "2026-12-20T18:00:00.000Z",
    url: `${origin}/events#spice-race`,
    calendar: { google: "https://calendar.google.com/calendar/render?action=TEMPLATE", ics: `${origin}/api/v2/events/spice-race/calendar.ics` },
  },
  registration: { status: "registered", waitlistPosition: null, registered: 4, capacity: 100, waiting: 0, open: true },
  ...overrides,
});

describe("event sign-up buttons", () => {
  it("reads the dashboard's custom IDs and nothing else", () => {
    expect(parseRsvpId("event-rsvp:join:spice-race")).toEqual({ action: "join", eventId: "spice-race" });
    expect(parseRsvpId(rsvpButtonId("leave", "spice-race"))).toEqual({ action: "leave", eventId: "spice-race" });
    expect(parseRsvpId("event-rsvp:delete:spice-race")).toBeNull();
    expect(parseRsvpId("event-rsvp:join:../admin")).toBeNull();
  });

  it("validates the answer and keeps links on the dashboard and Google Calendar", () => {
    const parsed = parseEventRsvp(answer(), origin);
    expect(parsed.event.calendar?.ics).toBe(`${origin}/api/v2/events/spice-race/calendar.ics`);
    const evil = parseEventRsvp(answer({ event: { ...answer().event, url: "https://evil.example/", calendar: { google: "https://evil.example/", ics: `${origin}/x.ics` } } }), origin);
    expect(evil.event.url).toBeNull();
    expect(evil.event.calendar).toBeNull();
    const long = `https://calendar.google.com/calendar/render?action=TEMPLATE&details=${"x".repeat(500)}`;
    expect(parseEventRsvp(answer({ event: { ...answer().event, calendar: { google: long, ics: `${origin}/x.ics` } } }), origin).event.calendar).toBeNull();
    expect(() => parseEventRsvp(answer({ outcome: "hacked" }), origin)).toThrow();
    expect(() => parseEventRsvp(answer({ registration: { status: "admin" } }), origin)).toThrow();
  });

  it("answers in plain words with the counts and calendar links", () => {
    const joined = parseEventRsvp(answer(), origin);
    const text = formatRsvpReply(joined);
    expect(text).toContain("You're going to **Spice \\*race\\***.");
    expect(text).toContain("Going: 4/100 · Waiting list: 0");
    expect(text).toContain("<t:1797789600:F>");
    expect(rsvpLinkRow(joined)[0]!.toJSON().components).toHaveLength(3);
    const waiting: EventRsvpResult = { ...joined, outcome: "waiting", registration: { ...joined.registration, status: "waiting", waitlistPosition: 2 } };
    expect(formatRsvpReply(waiting)).toContain("waiting list at position 2");
    const left: EventRsvpResult = { ...joined, outcome: "left", registration: { ...joined.registration, status: null } };
    expect(formatRsvpReply(left)).toContain("You left **Spice \\*race\\***.");
  });

  it("sends the member and action, and tells busy apart from missing", async () => {
    const fetcher = vi.fn().mockResolvedValue(new Response(JSON.stringify(answer()), { status: 200 }));
    const client = new DashboardEventsClient(`${origin}/`, "token", fetcher as unknown as typeof fetch);
    await client.rsvp("spice-race", "123456789012345678", "join");
    expect(JSON.parse(fetcher.mock.calls[0][1].body)).toEqual({ eventId: "spice-race", userId: "123456789012345678", action: "join" });
    expect(fetcher.mock.calls[0][1].headers.Authorization).toBe("Bearer token");
    fetcher.mockResolvedValueOnce(new Response(JSON.stringify({ ok: false, outcome: "missing" }), { status: 404 }));
    await expect(client.rsvp("spice-race", "123456789012345678", "join")).rejects.toEqual(new EventRsvpUnavailableError("missing"));
    fetcher.mockResolvedValueOnce(new Response("{}", { status: 429 }));
    await expect(client.rsvp("spice-race", "123456789012345678", "join")).rejects.toEqual(new EventRsvpUnavailableError("busy"));
  });
});
