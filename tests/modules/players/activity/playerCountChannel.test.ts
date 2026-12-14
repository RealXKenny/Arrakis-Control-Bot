import type { Client } from "discord.js";
import { describe, expect, it, vi } from "vitest";

import { createPlayerCountUpdater, MIN_RENAME_GAP_MS, playerCountChannelName } from "../../../../src/modules/players/activity/playerCountChannel.js";

const channelId = "223456789012345678";

function fakeChannel(name = "voice") {
  const channel = {
    name,
    guild: { preferredLocale: "en-US" },
    isDMBased: () => false,
    setName: vi.fn().mockImplementation((next: string) => { channel.name = next; return Promise.resolve(channel); }),
  };
  const client = { channels: { fetch: vi.fn().mockResolvedValue(channel) } } as unknown as Client;
  return { channel, client };
}

describe("player count channel", () => {
  it("names the channel with the count out of the server's slots, in the server's language or a custom name", () => {
    expect(playerCountChannelName(12, 60, null)).toBe("🟢 Players online: 12/60");
    expect(playerCountChannelName(0, 60, null, "de")).toBe("🟢 Spieler online: 0/60");
    expect(playerCountChannelName(7, 40, "Sietch {online} of {max}")).toBe("Sietch 7 of 40");
  });

  it("renames only when the count changed, and at most once every 5 minutes", async () => {
    const { channel, client } = fakeChannel();
    const update = createPlayerCountUpdater(client, channelId, 60, null);
    expect(await update(3, 0)).toBe("renamed");
    expect(channel.name).toBe("🟢 Players online: 3/60");
    expect(await update(3, 2 * 60_000)).toBe("unchanged");
    expect(await update(4, 2 * 60_000)).toBe("waiting");
    expect(await update(5, 4 * 60_000)).toBe("waiting");
    expect(await update(5, MIN_RENAME_GAP_MS)).toBe("renamed");
    expect(channel.name).toBe("🟢 Players online: 5/60");
    expect(channel.setName).toHaveBeenCalledTimes(2);
  });

  it("never queues a second rename behind a slow one, and keeps the gap after a failure", async () => {
    const { channel, client } = fakeChannel();
    let finish!: () => void;
    channel.setName.mockImplementationOnce(() => new Promise<void>((resolve) => { finish = resolve; }));
    const update = createPlayerCountUpdater(client, channelId, 60, null);
    const slow = update(1, 0);
    await vi.waitFor(() => expect(channel.setName).toHaveBeenCalledTimes(1));
    expect(await update(2, 60_000)).toBe("busy");
    finish();
    expect(await slow).toBe("renamed");

    channel.setName.mockRejectedValueOnce(new Error("Missing Permissions"));
    await expect(update(2, MIN_RENAME_GAP_MS)).rejects.toThrow("Missing Permissions");
    expect(await update(2, MIN_RENAME_GAP_MS + 60_000)).toBe("waiting");
  });

  it("refuses a channel it can't rename", async () => {
    const client = { channels: { fetch: vi.fn().mockResolvedValue(null) } } as unknown as Client;
    await expect(createPlayerCountUpdater(client, channelId, 60, null)(1)).rejects.toThrow("can't be renamed");
  });
});
