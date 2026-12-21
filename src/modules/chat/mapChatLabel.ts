const MAP_LABELS = new Map<string, string>([
  ["HaggaBasin.0", "Hagga Basin"],
  ["Survival_1.dim_1", "Hagga Basin PvP"],
  ["DeepDesert_1.0", "Deep Desert PvP"],
  ["DeepDesert_1.dim_1", "Deep Desert PvE"],
  ["SH_Arrakeen.0", "Arrakeen"],
  ["SH_HarkoVillage.0", "Harko Village"],
  ["Survival_1.dim_0", "World Overmap"],
  ["PolarCap_1.0", "Polar Cap"],
]);

export function mapChatLabel(routingKey: string): string {
  // Dev note: Friendly labels dress the UI; routing keys keep their work clothes.
  return MAP_LABELS.get(routingKey) ?? routingKey;
}
