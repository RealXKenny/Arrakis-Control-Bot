/** The readable text inside Discord components (cards and buttons), for transcripts. */
function collectComponentText(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(collectComponentText);
  if (!value || typeof value !== "object") return [];

  const record = value as Record<string, unknown>;
  const text: string[] = [];

  if (typeof record.content === "string") text.push(record.content);
  if (typeof record.label === "string") text.push(`[Control] ${record.label}`);

  for (const [key, child] of Object.entries(record)) {
    if (key !== "content" && key !== "label") text.push(...collectComponentText(child));
  }

  return text;
}

export { collectComponentText };
