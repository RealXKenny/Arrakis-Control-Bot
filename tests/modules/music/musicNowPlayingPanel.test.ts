import { createPanelStorage } from "../../helpers/panelStorage.js";
import { Collection, EmbedBuilder, type Client, type Message } from "discord.js";
import { expect, it, vi } from "vitest";
import { MusicNowPlayingPanel, NOW_PLAYING_MARKER } from "../../../src/modules/music/MusicNowPlayingPanel.js";

it("keeps the oldest song card and deletes only the bot's marked duplicates", async () => {
  const card = (id: string, author: string, marked = true) => ({ id, author: { id: author },
    embeds: marked ? [{ footer: { text: NOW_PLAYING_MARKER } }] : [], delete: vi.fn(), edit: vi.fn() });
  const recent = card("new", "bot");
  const oldest = card("old", "bot");
  const human = card("human", "user");
  const controls = card("controls", "bot", false);
  const send = vi.fn();
  const fetch = vi.fn().mockImplementation((options: { message?: string }) => Promise.resolve(options.message ? oldest : new Collection([recent, human, controls, oldest].map((item) => [item.id, item as unknown as Message]))));
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue({ id: "requests", isSendable: () => true,
    isDMBased: () => false, messages: { fetch }, send }) } };
  const panel = new MusicNowPlayingPanel(client as unknown as Client, "requests");
  const payload = { embeds: [new EmbedBuilder().setDescription("Song")] };
  await panel.update(payload);
  await panel.update(payload);
  expect(recent.delete).toHaveBeenCalledOnce();
  // The second update shows the same song, so the card is not edited again.
  expect(oldest.edit).toHaveBeenCalledOnce();
  expect(human.delete).not.toHaveBeenCalled();
  expect(controls.delete).not.toHaveBeenCalled();
  expect(send).not.toHaveBeenCalled();
  expect(fetch).toHaveBeenCalledTimes(2);
  expect(fetch).toHaveBeenLastCalledWith({ message: "old", force: true });
});

it("does not create more cards if reading history fails", async () => {
  const send = vi.fn();
  const client = { panelStorage: createPanelStorage(), user: { id: "bot" }, channels: { fetch: vi.fn().mockResolvedValue({ id: "requests", isSendable: () => true, isDMBased: () => false,
    messages: { fetch: vi.fn().mockRejectedValue(new Error("Forbidden")) }, send }) } };
  await expect(new MusicNowPlayingPanel(client as unknown as Client, "requests").update({ content: "Song" })).rejects.toThrow("Forbidden");
  expect(send).not.toHaveBeenCalled();
});
