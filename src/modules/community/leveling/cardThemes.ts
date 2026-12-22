/** Colors a member can give their `/level rank` card (#126). `arrakis` is the card everyone starts with. */
const CARD_THEMES = {
  arrakis: { label: "Arrakis blue", deep: "#5b6cff", accent: "#8f9bff", soft: "#c7cdff" },
  spice: { label: "Spice orange", deep: "#d97706", accent: "#f5a524", soft: "#ffd9a0" },
  sietch: { label: "Sietch sand", deep: "#a07c46", accent: "#c9a36b", soft: "#ecd9b8" },
  oasis: { label: "Oasis teal", deep: "#0f9d8f", accent: "#4fd1c5", soft: "#b2f5ea" },
  blood: { label: "Harkonnen red", deep: "#c53030", accent: "#f06a6a", soft: "#ffc9c9" },
} as const;

type CardTheme = keyof typeof CARD_THEMES;

/** A stored value the bot no longer knows falls back to the default card. */
const cardTheme = (value: string | null | undefined): CardTheme => (value && Object.hasOwn(CARD_THEMES, value) ? value as CardTheme : "arrakis");

export { CARD_THEMES, cardTheme };
export type { CardTheme };
