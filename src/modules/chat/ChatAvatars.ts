import type { ChatAvatarStorage } from "../../infrastructure/database/chat/ChatAvatarRepository";

/** Icons the dashboard serves at /api/assets/chat-avatars/001.png … 120.png. Raise it when the dashboard adds more. */
export const CHAT_AVATAR_COUNT = 120;

/**
 * Gives every game player their own Dune icon for relayed chat: picked at random the first time they speak,
 * remembered in PostgreSQL, and never handed to anyone else. Undefined means "use the default colour avatar".
 */
export class ChatAvatars {
  private readonly known = new Map<string, number | null>();
  private readonly pending = new Map<string, Promise<number | undefined>>();
  private warnedFull = false;

  public constructor(
    private readonly storage: ChatAvatarStorage,
    private readonly dashboardUrl: string,
    private readonly warn: (message: string) => void = () => undefined,
    private readonly count = CHAT_AVATAR_COUNT,
  ) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  public async urlFor(playerKey: string): Promise<string | undefined> {
    const avatar = await this.numberFor(playerKey);
    return avatar ? new URL(`/api/assets/chat-avatars/${String(avatar).padStart(3, "0")}.png`, this.dashboardUrl).toString() : undefined;
  }

  private async numberFor(playerKey: string): Promise<number | undefined> {
    const cached = this.known.get(playerKey);
    if (cached !== undefined) return cached ?? undefined;
    let pending = this.pending.get(playerKey);
    if (!pending) {
      pending = this.storage.assign(playerKey, this.count).then((avatar) => {
        if (avatar === undefined && !this.warnedFull) {
          this.warnedFull = true;
          this.warn(`All ${this.count} chat relay icons are taken; new players get a default avatar until more icons are added.`);
        }
        // Dev note: A full roster is remembered for this run; a database hiccup is not, so it is asked again.
        this.known.set(playerKey, avatar ?? null);
        if (this.known.size > 10_000) this.known.delete(this.known.keys().next().value!);
        return avatar;
      }, () => undefined).finally(() => this.pending.delete(playerKey));
      this.pending.set(playerKey, pending);
    }
    return pending;
  }
}
