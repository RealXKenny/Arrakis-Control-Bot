import { ChannelType, MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const panels = vi.hoisted(() => ({ refreshPersistentPanel: vi.fn(), refreshPersistentPanels: vi.fn() }));
vi.mock("../../../src/modules/administration/control/panelRefresh.js", () => panels);

import { announcementSource, buildAnnouncement, parseAnnouncementButtons, parseAnnouncementTranslate, runDashboardAction } from "../../../src/modules/system/dashboardJobs.js";
import { countDisplayableText } from "../../../src/shared/discord/discordLimits.js";

const GUILD = "200000000000000000";
const CHANNEL = "300000000000000001";
const ROLE = "400000000000000001";

function client(channel: Record<string, unknown> | null, shard: unknown = null) {
  return {
    allowedGuildIds: [GUILD],
    shard,
    channels: { fetch: vi.fn(() => Promise.resolve(channel)) },
  } as never;
}

function textChannel(send = vi.fn<(payload: unknown) => Promise<{ id: string }>>(() => Promise.resolve({ id: "500000000000000001" }))) {
  return { type: ChannelType.GuildText, guildId: GUILD, name: "news", send };
}

const job = (type: string, params: Record<string, string> = {}) => ({ id: "5d0c8c3e-6a9b-4c1f-9a51-2f4f0f7b9e01", type, params }) as never;

describe("dashboard jobs", () => {
  beforeEach(() => vi.clearAllMocks());

  it("posts an announcement that pings only the chosen role", async () => {
    const channel = textChannel();
    const outcome = await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Wipe", body: "Tuesday @everyone", roleId: ROLE }));
    expect(outcome).toEqual({ ok: true, message: "Posted in #news (500000000000000001)." });
    const payload = channel.send.mock.calls[0]![0] as { flags: number; allowedMentions: unknown; components: Array<{ toJSON(): unknown }> };
    expect(payload.flags).toBe(MessageFlags.IsComponentsV2);
    expect(payload.allowedMentions).toEqual({ parse: [], roles: [ROLE] });
    expect(JSON.stringify(payload.components[0]!.toJSON())).toContain(`<@&${ROLE}>`);
  });

  it("never pings @everyone and refuses channels outside the server or of the wrong kind", async () => {
    const channel = textChannel();
    await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text", roleId: GUILD }));
    expect((channel.send.mock.calls[0]![0] as { allowedMentions: unknown }).allowedMentions).toEqual({ parse: [], roles: [] });
    const voice = { ...textChannel(), type: ChannelType.GuildVoice };
    expect(await runDashboardAction(client(voice), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text" }))).toMatchObject({ ok: false });
    const elsewhere = { ...textChannel(), guildId: "200000000000000009" };
    expect(await runDashboardAction(client(elsewhere), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text" }))).toMatchObject({ ok: false });
    expect(await runDashboardAction(client(null), job("announce", { channelId: "nope", title: "Hi", body: "Text" }))).toMatchObject({ ok: false });
  });

  it("reports a Discord refusal instead of throwing", async () => {
    const channel = textChannel(vi.fn<(payload: unknown) => Promise<{ id: string }>>(() => Promise.reject(new Error("Missing Permissions"))));
    expect(await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text" }))).toEqual({
      ok: false,
      message: "Discord refused the post: Missing Permissions",
    });
  });

  it("adds link buttons from the dashboard and the Translate button in one row under the text", async () => {
    const channel = textChannel();
    const buttons = [
      { label: "Submit your ideas", url: "https://github.com/example/repo/issues" },
      { label: "Roadmap", url: "https://dashboard.example.com/roadmap" },
    ];
    const outcome = await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "2027", body: "Ideas?", buttons: JSON.stringify(buttons) }));
    expect(outcome).toMatchObject({ ok: true });
    const payload = channel.send.mock.calls[0]![0] as { components: Array<{ toJSON(): { components: Array<{ type: number; components?: unknown[] }> } }> };
    const rows = payload.components[0]!.toJSON().components.filter((part) => part.type === 1);
    expect(rows).toHaveLength(1);
    expect(rows[0]!.components).toEqual([
      expect.objectContaining({ type: 2, style: 5, label: "Submit your ideas", url: "https://github.com/example/repo/issues" }),
      expect.objectContaining({ type: 2, style: 5, label: "Roadmap", url: "https://dashboard.example.com/roadmap" }),
      expect.objectContaining({ type: 2, style: 2, custom_id: "translate-announcement" }),
    ]);
  });

  it("leaves the Translate button out when staff turned it off, and puts it in its own row after five links", async () => {
    const channel = textChannel();
    await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text", translate: "off" }));
    const plain = (channel.send.mock.calls[0]![0] as { components: Array<{ toJSON(): unknown }> }).components[0]!.toJSON();
    expect(JSON.stringify(plain)).not.toContain("translate-announcement");
    const links = Array.from({ length: 5 }, (_, index) => ({ label: `Link ${index}`, url: "https://example.com" }));
    const rows = buildAnnouncement("Hi", "Text", undefined, links, true).toJSON().components.filter((part) => part.type === 1) as Array<{ components: Array<{ custom_id?: string }> }>;
    expect(rows.map((row) => row.components.length)).toEqual([5, 1]);
    expect(rows[1]!.components[0]!.custom_id).toBe("translate-announcement");
    expect(await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text", translate: "maybe" }))).toEqual({
      ok: false,
      message: "The Translate button setting was not valid.",
    });
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("reads the Translate setting as on unless the dashboard sends off", () => {
    expect(parseAnnouncementTranslate(undefined)).toBe(true);
    expect(parseAnnouncementTranslate("on")).toBe(true);
    expect(parseAnnouncementTranslate("off")).toBe(false);
    expect(parseAnnouncementTranslate("false")).toBeNull();
  });

  it("translates the title and text of an announcement, not its footer", () => {
    const card = buildAnnouncement("Wipe", "Tuesday after the reboot.", ROLE, [], true).toJSON() as { components: Array<{ type: number; content?: string }> };
    const blocks = card.components.filter((part) => part.type === 10).map((part) => part.content!);
    expect(announcementSource(blocks)).toBe(`<@&${ROLE}>\n## Wipe\n\nTuesday after the reboot.`);
  });

  it("posts only the Translate row without link buttons, and fails rather than drop buttons it cannot read", async () => {
    const channel = textChannel();
    await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text" }));
    const card = (channel.send.mock.calls[0]![0] as { components: Array<{ toJSON(): { components: Array<{ type: number }> } }> }).components[0]!.toJSON();
    // The Translate button is on by default, so the only row holds it.
    expect(card.components.filter((part) => part.type === 1)).toHaveLength(1);
    expect(await runDashboardAction(client(channel), job("announce", { channelId: CHANNEL, title: "Hi", body: "Text", buttons: "not json" }))).toEqual({
      ok: false,
      message: "The link buttons were not valid.",
    });
    expect(channel.send).toHaveBeenCalledTimes(1);
  });

  it("accepts only https links with short labels, five at most", () => {
    const ok = { label: "Go", url: "https://example.com/a" };
    expect(parseAnnouncementButtons(undefined)).toEqual([]);
    expect(parseAnnouncementButtons(JSON.stringify([{ label: " Go ", url: " https://example.com/a " }]))).toEqual([ok]);
    for (const url of ["http://example.com", "javascript:alert(1)", "discord://x", "https://user:pw@example.com", "example.com", `https://example.com/${"a".repeat(512)}`]) {
      expect(parseAnnouncementButtons(JSON.stringify([{ label: "Go", url }]))).toBeNull();
    }
    expect(parseAnnouncementButtons(JSON.stringify([{ label: " ", url: ok.url }]))).toBeNull();
    expect(parseAnnouncementButtons(JSON.stringify([{ label: "L".repeat(81), url: ok.url }]))).toBeNull();
    expect(parseAnnouncementButtons(JSON.stringify(Array.from({ length: 6 }, () => ok)))).toBeNull();
    expect(parseAnnouncementButtons(JSON.stringify({ label: "Go", url: ok.url }))).toBeNull();
    expect(parseAnnouncementButtons(JSON.stringify([null]))).toBeNull();
  });

  it("keeps the longest announcement under the Components V2 text limit", () => {
    const card = buildAnnouncement("T".repeat(200), "B".repeat(3_500), ROLE, Array.from({ length: 5 }, () => ({ label: "L".repeat(80), url: "https://example.com" })), true);
    expect(countDisplayableText(card.toJSON())).toBeLessThanOrEqual(4_000);
  });

  it("refreshes one panel or all of them and names failures", async () => {
    panels.refreshPersistentPanel.mockResolvedValueOnce({ label: "music panel", status: "updated" }).mockResolvedValueOnce(null);
    expect(await runDashboardAction(client(null), job("refresh-panel", { label: "music panel" }))).toEqual({ ok: true, message: "Refreshed the music panel." });
    expect(await runDashboardAction(client(null), job("refresh-panel", { label: "gone" }))).toMatchObject({ ok: false });
    panels.refreshPersistentPanels.mockResolvedValueOnce([
      { label: "music panel", status: "updated" },
      { label: "storm panel", status: "failed", error: "x" },
    ]);
    expect(await runDashboardAction(client(null), job("refresh-all-panels"))).toEqual({
      ok: false,
      message: "Refreshed 1 of 2 panels. Failed: storm panel.",
    });
  });

  it("restarts only under the shard manager, and only after the outcome is reported", async () => {
    expect(await runDashboardAction(client(null), job("restart"))).toMatchObject({ ok: false });
    vi.useFakeTimers();
    const respawnAll = vi.fn(() => Promise.resolve());
    const outcome = await runDashboardAction(client(null, { respawnAll }), job("restart"));
    expect(outcome.ok).toBe(true);
    expect(respawnAll).not.toHaveBeenCalled();
    outcome.afterReport?.();
    vi.advanceTimersByTime(1_000);
    expect(respawnAll).toHaveBeenCalledOnce();
    vi.useRealTimers();
  });
});

describe("announcement attachments", () => {
  const id = "00000000-0000-4000-8000-000000000001.png";
  const job = { id: "1", type: "announce" as const, params: { channelId: "200000000000000002", title: "Map", body: "Look", files: JSON.stringify([{ id, name: "map.png" }]) } };
  const guildId = "100000000000000001";
  const client = (send: ReturnType<typeof vi.fn>) => ({ allowedGuildIds: [guildId], channels: { fetch: vi.fn(() => Promise.resolve({ type: ChannelType.GuildText, guildId, name: "news", send })) } }) as unknown as Parameters<typeof runDashboardAction>[0];

  it("posts the uploaded file with the announcement", async () => {
    const send = vi.fn().mockResolvedValue({ id: "9" });
    const outcome = await runDashboardAction(client(send), job, () => Promise.resolve(Buffer.from("png")));
    expect(outcome.ok).toBe(true);
    expect((send.mock.calls[0]?.[0] as { files?: unknown }).files).toEqual([{ attachment: Buffer.from("png"), name: "file-1.png" }]);
  });

  it("posts nothing when a file is gone", async () => {
    const send = vi.fn();
    expect((await runDashboardAction(client(send), job, () => Promise.resolve(null))).ok).toBe(false);
    expect(send).not.toHaveBeenCalled();
  });
});
