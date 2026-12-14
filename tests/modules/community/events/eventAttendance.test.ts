import { describe, expect, it } from "vitest";
import type { VoiceBasedChannel } from "discord.js";
import { EventAttendanceRefusedError, type EventAttendanceResult } from "../../../../src/infrastructure/http/dashboard/DashboardEventsClient.js";
import { formatAttendanceResult, presentIn, refusalText } from "../../../../src/modules/community/events/eventAttendance.js";

const result = (overrides: Partial<EventAttendanceResult["attendance"]> = {}, attendeeSolaris = "25000"): EventAttendanceResult => ({
  event: { id: "race-night", title: "Race *night*", startsAt: "2026-12-08T19:30:00.000Z", attendeeSolaris },
  attendance: { inChannel: 3, marked: 1, alreadyMarked: 1, notSignedUp: 1, attended: 2, paid: 0, full: false, ...overrides },
  url: "https://dash.example/admin/events?event=race-night",
});

describe("event attendance roll call", () => {
  it("counts the people in the voice channel, never bots, up to the dashboard's limit", () => {
    const people = Array.from({ length: 205 }, (_, index) => ({ id: String(100000000000000000n + BigInt(index)), user: { bot: false } }));
    const members = new Map([["bot", { id: "999999999999999999", user: { bot: true } }], ...people.map((member) => [member.id, member] as const)]);
    const present = presentIn({ members } as unknown as VoiceBasedChannel);
    expect(present).toHaveLength(200);
    expect(present).not.toContain("999999999999999999");
  });

  it("answers with counts, the reward and the dashboard link, escaping the title and channel", () => {
    const text = formatAttendanceResult(result(), "Event *stage*");
    expect(text).toContain("Roll call for **Race \\*night\\*** in **Event \\*stage\\***: 3 in the channel.");
    expect(text).toContain("✅ Marked present now: 1");
    expect(text).toContain("Not signed up, so not marked: 1");
    expect(text).toContain("Reward: 25,000 Solaris per attendee.");
    expect(text).toContain("https://dash.example/admin/events?event=race-night");
  });

  it("warns when the event has no reward or the list is full", () => {
    const text = formatAttendanceResult(result({ full: true, alreadyMarked: 0, notSignedUp: 0 }, "0"), "Stage");
    expect(text).toContain("The attendance list is full");
    expect(text).toContain("This event has no attendance reward yet.");
    expect(text).not.toContain("Already marked");
  });

  it("explains each refusal", () => {
    expect(refusalText(new EventAttendanceRefusedError("not-staff"))).toContain("moderator or higher");
    expect(refusalText(new EventAttendanceRefusedError("unsupported"))).toContain("2.0.36");
  });
});
