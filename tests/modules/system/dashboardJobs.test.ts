import { ChannelType, MessageFlags } from "discord.js";
import { beforeEach, describe, expect, it, vi } from "vitest";

const panels = vi.hoisted(() => ({ refreshPersistentPanel: vi.fn(), refreshPersistentPanels: vi.fn() }));
vi.mock("../../../src/modules/administration/control/panelRefresh.js", () => panels);

import { buildAnnouncement, runDashboardAction } from "../../../src/modules/system/dashboardJobs.js";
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

  it("keeps the longest announcement under the Components V2 text limit", () => {
    const card = buildAnnouncement("T".repeat(200), "B".repeat(3_500), ROLE);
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
