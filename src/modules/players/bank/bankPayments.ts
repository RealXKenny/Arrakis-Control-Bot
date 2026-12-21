import { ActionRowBuilder, ButtonBuilder, ButtonStyle, MessageFlags, type ChatInputCommandInteraction, type MessageCreateOptions, type User } from "discord.js";

import type { BankMember, BankPaymentRequest, BankPaymentResult, DashboardBankClient } from "../../../infrastructure/http/dashboard/DashboardBankClient.js";
import { createContainer } from "../../../shared/discord/componentFactory.js";
import { sendMemberDm } from "../../../shared/discord/memberDm.js";
import { PANEL_COLORS } from "../../../shared/discord/panelStyle.js";
import { forgetLots, formatSolaris, paymentNote, paymentReceipt, paymentResult } from "./bankCard.js";

const TITLE = "## Your bank";
export const PAY_CONFIRM_MS = 60_000;

export interface PendingPayment {
  interaction: ChatInputCommandInteraction;
  member: BankMember;
  recipient: User;
  request: Omit<BankPaymentRequest, "confirmed">;
  expiresAt: number;
}

/** Large payments waiting for a button press, by the command's interaction id. A restart drops them unsent. */
const pending = new Map<string, PendingPayment>();

export function bankReply(body: string, color: number) {
  return { components: [createContainer({ title: TITLE, body, color })], allowedMentions: { parse: [] }, flags: MessageFlags.IsComponentsV2 as const };
}

export async function askToConfirm(payment: Omit<PendingPayment, "expiresAt">, amount: string): Promise<void> {
  const id = payment.interaction.id;
  for (const [key, entry] of pending) if (entry.expiresAt <= Date.now()) pending.delete(key);
  pending.set(id, { ...payment, expiresAt: Date.now() + PAY_CONFIRM_MS });
  const prompt = bankReply(`Send **${formatSolaris(amount)} Solaris** to <@${payment.recipient.id}>? This cannot be undone.${paymentNote(payment.request.note)}`, PANEL_COLORS.warning);
  const buttons = new ActionRowBuilder<ButtonBuilder>().addComponents(
    new ButtonBuilder().setCustomId(`bank-pay:confirm:${id}`).setLabel("Send Solaris").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`bank-pay:cancel:${id}`).setLabel("Cancel").setStyle(ButtonStyle.Secondary),
  );
  await payment.interaction.editReply({ ...prompt, components: [...prompt.components, buttons] });
}

/** Takes the waiting payment, so a second press finds nothing. Only its payer can take it. */
export function takePending(id: string, userId: string): PendingPayment | null {
  const entry = pending.get(id);
  if (!entry || entry.member.userId !== userId) return null;
  pending.delete(id);
  return entry.expiresAt > Date.now() ? entry : null;
}

/** Shows the payer what happened and, once paid, sends both members a receipt by DM. */
export async function finishPayment(payment: Omit<PendingPayment, "expiresAt">, result: Extract<BankPaymentResult, { kind: "payment" }>): Promise<void> {
  const { interaction, member, recipient, request } = payment;
  forgetLots(member.userId);
  const outcome = paymentResult(result, recipient.id, request.note ?? null, result.url);
  let body = outcome.body;
  if (result.state === "completed") {
    const dm = (content: string) => bankReply(content, PANEL_COLORS.success) as unknown as MessageCreateOptions;
    const delivered = await sendMemberDm(interaction.client, recipient, dm(paymentReceipt(result.amount, member.userId, request.note ?? null, result.url)))
      .then(() => true, () => false);
    // The payer's lasting receipt; the private reply disappears with the Discord session.
    await sendMemberDm(interaction.client, interaction.user, dm(body)).catch(() => undefined);
    if (!delivered) body += "\n-# Their DMs are closed, so tell them yourself.";
  }
  await interaction.editReply(bankReply(body, outcome.ok === true ? PANEL_COLORS.success : outcome.ok === false ? PANEL_COLORS.danger : PANEL_COLORS.warning));
}

/** Sends a confirmed payment; the key is the command's, so it can never pay twice. */
export async function payConfirmed(bank: DashboardBankClient, payment: PendingPayment): Promise<void> {
  const result = await bank.pay(payment.member, { ...payment.request, confirmed: true });
  if (result.kind === "confirm") throw new Error("The dashboard did not accept the payment confirmation");
  await finishPayment(payment, result);
}
