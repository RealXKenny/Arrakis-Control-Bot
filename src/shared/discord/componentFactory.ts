import { AttachmentBuilder, ComponentType, ContainerBuilder, MediaGalleryBuilder, MediaGalleryItemBuilder, MessageFlags, SeparatorSpacingSize, type AttachmentPayload, type APIContainerComponent, type APIMessageTopLevelComponent } from "discord.js";
import { truncateDiscordText } from "./discordLimits.js";
import { createPanelBanner, type PanelBannerOptions } from "./imageFactory.js";
import { PANEL_COLORS } from "./panelStyle.js";

const TEMPORARY_IMAGE_NAME = "arrakis-temporary-response.png";

type ContainerChild = (container: ContainerBuilder) => void;

interface CreateContainerOptions {
  title?: string;
  body?: string;
  color?: number;
  children?: ContainerChild[];
}

function createContainer({ title, body, color = PANEL_COLORS.accent, children = [] }: CreateContainerOptions): ContainerBuilder {
  const container = new ContainerBuilder().setAccentColor(color);

  if (title) {
    container.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(title, 500)));
  }

  if (body) {
    container.addTextDisplayComponents((text) => text.setContent(truncateDiscordText(body, 3_200)));
  }

  if (children.length) {
    container.addSeparatorComponents((separator) => separator.setSpacing(SeparatorSpacingSize.Small));
  }

  for (const child of children) {
    child(container);
  }

  return container;
}

type V2Component = APIMessageTopLevelComponent | ContainerBuilder;

type V2File = AttachmentPayload | AttachmentBuilder;

interface V2Response {
  components: V2Component[];
  files: V2File[];
  flags: MessageFlags.IsComponentsV2;
}

/** Feature banner shown above a response that brings no image of its own. */
type ResponseBanner = Omit<PanelBannerOptions, "filename">;

const DEFAULT_RESPONSE_BANNER: ResponseBanner = Object.freeze({ artwork: "temporary", title: "Arrakis Control", subtitle: "Response", detail: "Request received • Action recorded" });

const textOnly = (): boolean => ["1", "true", "on", "yes"].includes(process.env.BOT_TEXT_ONLY?.trim().toLowerCase() ?? "");

function createV2Response(components: V2Component[], files: V2File[] = [], banner: ResponseBanner = DEFAULT_RESPONSE_BANNER): V2Response {
  // Dev note: Every container needs its V2 passport stamped at Discord's border.
  // BOT_TEXT_ONLY (#132) leaves out the generated banner, for slow connections and screen readers.
  if (!textOnly() && !components.some(hasMediaGallery)) {
    const gallery = new MediaGalleryBuilder().addItems(new MediaGalleryItemBuilder()
      .setURL(`attachment://${TEMPORARY_IMAGE_NAME}`).setDescription(`${banner.title} banner`));
    const [first, ...rest] = components;
    const card = first ? asContainerJSON(first) : null;
    // Dev note: The banner sits inside the first card so it shares that card's accent instead of floating in a box of its own.
    components = card
      ? [new ContainerBuilder({ ...card, components: [gallery.toJSON(), ...card.components] }), ...rest]
      : [new ContainerBuilder().setAccentColor(PANEL_COLORS.accent).addMediaGalleryComponents(gallery), ...components];
    files = [createPanelBanner({ ...banner, filename: TEMPORARY_IMAGE_NAME }), ...files];
  }
  return {
    components,
    files,
    flags: MessageFlags.IsComponentsV2,
  };
}

function asContainerJSON(component: V2Component): APIContainerComponent | null {
  const value = component instanceof ContainerBuilder ? component.toJSON() : component;
  return value.type === ComponentType.Container ? value : null;
}

function hasMediaGallery(component: V2Component): boolean {
  const value = "toJSON" in component && typeof component.toJSON === "function" ? component.toJSON() : component;
  return containsMediaGallery(value);
}

function containsMediaGallery(value: unknown): boolean {
  if (Array.isArray(value)) return value.some(containsMediaGallery);
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return record.type === ComponentType.MediaGallery || Object.values(record).some(containsMediaGallery);
}

export type { ResponseBanner };
export { createContainer, createV2Response };
