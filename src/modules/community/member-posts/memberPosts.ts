import { ContainerBuilder, MessageFlags, SectionBuilder, TextDisplayBuilder, ThumbnailBuilder, type MessageCreateOptions } from "discord.js";

import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { withTranslateButton } from "../../../shared/discord/translateButton.js";
import { safeLogText } from "../../audit/logStyle.js";

/** One person on a welcome or goodbye card. Times are epoch milliseconds; unknown ones are left off the card. */
interface MemberPostData {
  userId: string;
  tag: string;
  serverName: string;
  avatarUrl?: string;
  createdAt?: number | null;
  joinedAt?: number | null;
  leftAt?: number | null;
  memberNumber?: number;
}

const stamp = (time: number, style: "D" | "R") => `<t:${Math.floor(time / 1_000)}:${style}>`;

function card(color: number, heading: string, body: string, small: string[], avatarUrl?: string): MessageCreateOptions {
  const text = [`### ${heading}`, body].join("\n");
  const footer = `-# ${small.join(" · ")}`;
  const container = new ContainerBuilder().setAccentColor(color);
  if (avatarUrl) {
    container.addSectionComponents(new SectionBuilder()
      .addTextDisplayComponents(new TextDisplayBuilder().setContent(text), new TextDisplayBuilder().setContent(footer))
      .setThumbnailAccessory(new ThumbnailBuilder().setURL(avatarUrl).setDescription("Member's avatar")));
  } else {
    container.addTextDisplayComponents((display) => display.setContent(text), (display) => display.setContent(footer));
  }
  return withTranslateButton<MessageCreateOptions>({ components: [container], flags: MessageFlags.IsComponentsV2, allowedMentions: { parse: [] } });
}

function welcomePost(member: MemberPostData, env: NodeJS.ProcessEnv = process.env): MessageCreateOptions {
  const links = [env.RULES_CHANNEL_ID, env.ROLE_PANEL_CHANNEL_ID].filter((id): id is string => /^\d{15,25}$/.test(id ?? "")).map((id) => `<#${id}>`);
  const body = [
    `<@${member.userId}> joined **${safeLogText(member.serverName, 100)}**.`,
    links.length ? `Start here: ${links.join(" · ")}` : "Say hello, read the rules, and pick your roles to get started.",
  ].join("\n");
  const small = [
    ...(member.memberNumber ? [`Member #${member.memberNumber}`] : []),
    ...(member.joinedAt ? [`Joined ${stamp(member.joinedAt, "D")}`] : []),
    ...(member.createdAt ? [`Account created ${stamp(member.createdAt, "R")}`] : []),
    `ID ${member.userId}`,
  ];
  return card(PANEL_COLORS.success, `Welcome, ${safeLogText(member.tag, 100)}`, body, small, member.avatarUrl);
}

function goodbyePost(member: MemberPostData): MessageCreateOptions {
  const tag = safeLogText(member.tag, 100);
  const body = `<@${member.userId}> is no longer in **${safeLogText(member.serverName, 100)}**. We wish them well.`;
  const small = [
    ...(member.joinedAt ? [`Joined ${stamp(member.joinedAt, "D")}`] : []),
    member.leftAt ? `Left ${stamp(member.leftAt, "D")}` : "Leave date not recorded",
    `ID ${member.userId}`,
  ];
  return card(PANEL_COLORS.danger, `${tag} left`, body, small, member.avatarUrl);
}

export { goodbyePost, welcomePost };
export type { MemberPostData };
