import type { LfgTemplateStorage } from "../../../infrastructure/database/lfg/LfgTemplateRepository.js";
import {
  MAX_TEMPLATES,
  READY_MADE_TEMPLATES,
  effectiveTemplates,
  findTemplate,
  isReadyMade,
  resolveTemplate,
  templateKey,
  type EffectiveLfgTemplate,
  type LfgTemplate,
  type LfgTemplateInput,
} from "./lfgTemplates.js";

/** How long a server's template list is reused for autocomplete before it is read again. */
const CACHE_MS = 60_000;

type SaveResult = { saved: EffectiveLfgTemplate; created: boolean } | { error: string };
type RemoveResult = "removed" | "hidden" | "missing";

/**
 * `/lfg` templates (#103). Reads and changes a server's templates and keeps a short per-server cache, because Discord
 * asks for autocomplete choices on every key press and gives the bot 3 seconds to answer. A change on this shard
 * clears its cache at once; other shards see it within a minute (each server lives on one shard, so in practice the
 * shard that runs the command is the one that answers its autocomplete).
 */
class LfgTemplateService {
  private readonly cache = new Map<string, { at: number; templates: EffectiveLfgTemplate[] }>();

  public constructor(private readonly storage: LfgTemplateStorage, private readonly now: () => number = Date.now) {}

  public initialize(): Promise<void> {
    return this.storage.initialize();
  }

  /** The templates `/lfg` offers in this server. */
  public async list(guildId: string): Promise<EffectiveLfgTemplate[]> {
    const cached = this.cache.get(guildId);
    if (cached && this.now() - cached.at < CACHE_MS) return cached.templates;
    const templates = effectiveTemplates(await this.storage.list(guildId));
    this.cache.set(guildId, { at: this.now(), templates });
    return templates;
  }

  public async find(guildId: string, value: string): Promise<EffectiveLfgTemplate | null> {
    return findTemplate(await this.list(guildId), value);
  }

  /**
   * Adds a template or changes one (a ready-made one included). A change keeps the fields staff leave out. A server
   * offers at most 25 templates, counting the ready-made ones it still shows.
   */
  public async save(guildId: string, input: LfgTemplateInput, userId: string): Promise<SaveResult> {
    this.cache.delete(guildId);
    const stored = await this.storage.list(guildId);
    const key = templateKey(input.name);
    const offered = effectiveTemplates(stored);
    const current: LfgTemplate | null = findTemplate(offered, key)
      ?? READY_MADE_TEMPLATES.find((template) => templateKey(template.name) === key)
      ?? null;
    const resolved = resolveTemplate(input, current);
    if ("error" in resolved) return resolved;
    const existsNow = offered.some((template) => template.key === key);
    if (!existsNow && offered.length >= MAX_TEMPLATES) {
      return { error: `This server already has ${MAX_TEMPLATES} templates. Remove one first.` };
    }
    await this.storage.save(guildId, key, { ...resolved.template, hidden: false }, userId);
    this.cache.delete(guildId);
    return { saved: { ...resolved.template, key, source: "server" }, created: !existsNow };
  }

  /**
   * Removes a server's template. A ready-made one is hidden instead (a hidden row is saved), so it does not come back
   * on the next start; saving a template with its name shows it again.
   */
  public async remove(guildId: string, name: string, userId: string): Promise<RemoveResult> {
    this.cache.delete(guildId);
    const key = templateKey(name);
    const offered = findTemplate(effectiveTemplates(await this.storage.list(guildId)), key);
    if (!offered) return "missing";
    if (isReadyMade(name)) {
      const ready = READY_MADE_TEMPLATES.find((template) => templateKey(template.name) === key)!;
      await this.storage.save(guildId, key, { ...ready, hidden: true }, userId);
      this.cache.delete(guildId);
      return "hidden";
    }
    await this.storage.remove(guildId, key);
    this.cache.delete(guildId);
    return "removed";
  }
}

export { LfgTemplateService };
export type { RemoveResult, SaveResult };
