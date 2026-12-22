import { afterEach, describe, expect, it, vi } from "vitest";

import { defang, execute } from "../../src/commands/community/scam-report/report-scam.js";

const interaction = (send: ReturnType<typeof vi.fn>) => ({
  user: { id: "me" },
  guild: { channels: { fetch: vi.fn(() => Promise.resolve({ isSendable: () => true, send })) } },
  options: { getUser: () => ({ id: "them", tag: "them#1" }), getString: () => "Free nitro https://evil.example.com ```" },
  deferReply: vi.fn(() => Promise.resolve()),
  editReply: vi.fn(() => Promise.resolve()),
});

describe("/report-scam", () => {
  afterEach(() => { delete process.env.MOD_LOG_CHANNEL_ID; });

  it("sends staff a report whose links cannot be clicked, once per window", async () => {
    process.env.MOD_LOG_CHANNEL_ID = "123";
    const send = vi.fn((message: { content: string; allowedMentions: unknown }) => Promise.resolve(message));
    await execute(interaction(send) as never, 1_000);
    await execute(interaction(send) as never, 2_000);
    expect(send).toHaveBeenCalledOnce();
    const { content, allowedMentions } = send.mock.calls[0]![0];
    expect(content).toContain("hxxps://evil[.]example[.]com");
    expect(content).not.toContain("https://");
    expect(content.match(/```/g)).toHaveLength(2);
    expect(allowedMentions).toEqual({ parse: [] });
  });

  it("breaks up bare domains too", () => {
    expect(defang("go to discord.gift now")).toBe("go to discord[.]gift now");
  });
});
