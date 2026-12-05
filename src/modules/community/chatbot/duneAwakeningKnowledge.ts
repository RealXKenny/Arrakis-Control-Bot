import type { KnowledgeEntry } from "./chatbotKnowledge";

/**
 * Built-in Dune: Awakening game knowledge, so common game questions get the game's answer even
 * when web lookups are off or the AI model would guess. Written from the Dune: Awakening wiki
 * (awakening.wiki). Keep entries short, factual and about the game, not the books or films.
 */
const GAME_FACTS: readonly GameFact[] = [
  // Vehicles
  { id: "vehicles", title: "Vehicles", answer: "Dune: Awakening has ground vehicles (the Sandbike, Treadwheel, Buggy and Sandcrawler) and aerial ornithopters (the Scout, Assault and Carrier Ornithopter). You build them from parts and can fit modules for storage, speed, mining, scanning or combat.", keywords: "vehicle vehicles car cars transport ride drive fly thopter thopters" },
  { id: "ornithopter", title: "Ornithopters", answer: "Ornithopters (thopters) are the flying vehicles of Dune: Awakening. The Scout Ornithopter is the fast, agile one-seater; the Assault Ornithopter has more armor, more seats and a stronger arsenal; and the Carrier Ornithopter lifts and carries other vehicles.", keywords: "ornithopter ornithopters thopter thopters fly flying aircraft aerial" },
  { id: "scout-ornithopter", title: "Scout Ornithopter", answer: "The Scout Ornithopter is a light aerial vehicle in Dune: Awakening, known for its unmatched speed and agility. It's great for scouting, scanning and racing: fit it with a scanner for environmental surveying, and configure it for storage, extra speed or combat.", keywords: "scout ornithopter light thopter small thopter scanner" },
  { id: "assault-ornithopter", title: "Assault Ornithopter", answer: "The Assault Ornithopter is a versatile aerial vehicle in Dune: Awakening built for squad transport. It has better armor, more seats and a stronger arsenal than the Scout Ornithopter, and its modules can set it up for storage, speed or combat.", keywords: "assault ornithopter medium thopter squad transport" },
  { id: "carrier-ornithopter", title: "Carrier Ornithopter", answer: "The Carrier Ornithopter is a huge aerial vehicle in Dune: Awakening, a smaller cousin of the Carryall. It lifts other vehicles such as the Buggy, Sandcrawler or smaller ornithopters and carries them across the Overland Map, and a Cargo Container module allows very large hauls.", keywords: "carrier ornithopter carryall heavy thopter lift transport vehicles cargo container" },
  { id: "sandbike", title: "Sandbike", answer: "The Sandbike is a fast one-person ground vehicle and the first vehicle you get in Dune: Awakening. It's ideal for exploring behind the Shield Wall in the Hagga Basin.", keywords: "sandbike sand bike bike motorbike first vehicle" },
  { id: "treadwheel", title: "Treadwheel", answer: "The Treadwheel is a quick ground vehicle added in the Lost Harvest update as an alternative to the Sandbike. It trades top speed for stronger acceleration, a tighter turning circle, less worm attraction and full-speed reverse.", keywords: "treadwheel tread wheel lost harvest" },
  { id: "buggy", title: "Buggy", answer: "The Buggy is a four-seat utility ground vehicle in Dune: Awakening with a large inventory. Modules can set it up for cargo, mining or combat, which makes it the go-to for group harvesting runs.", keywords: "buggy groundcar ground car four seat mining" },
  { id: "sandcrawler", title: "Sandcrawler", answer: "The Sandcrawler is a ground vehicle in Dune: Awakening that harvests huge amounts of Spice Sand (not Flour Sand). It's slow, so move it to spice fields carefully, often with a Carrier Ornithopter.", keywords: "sandcrawler sand crawler spice harvester harvest" },
  // World
  { id: "hagga-basin", title: "Hagga Basin", answer: "The Hagga Basin is the main starting region of Dune: Awakening: a huge depression partly sheltered by the Shield Wall, so it escapes the worst Coriolis storms. Its resource nodes move around after each storm.", keywords: "hagga basin region starting area map shield wall" },
  { id: "deep-desert", title: "Deep Desert", answer: "The Deep Desert is the dangerous, resource-rich endgame region of Dune: Awakening. It has huge shipwrecks, great spice blows and Testing Stations, PvP in most areas, and it is reset by the weekly Coriolis storm.", keywords: "deep desert dd endgame pvp region" },
  { id: "polar-sink", title: "Polar Sink", answer: "The Polar Sink is a newer Dune: Awakening region, released with game update 1.6.0.", keywords: "polar sink region cold north" },
  { id: "arrakeen", title: "Arrakeen", answer: "Arrakeen is the Atreides capital city in Dune: Awakening, a settlement with traders and services for players.", keywords: "arrakeen city atreides capital settlement" },
  { id: "harko-village", title: "Harko Village", answer: "Harko Village is the Harkonnen interim capital in Dune: Awakening, a settlement with traders and services for players, built from the old Korona Village after Carthag was destroyed.", keywords: "harko village harkonnen city settlement carthag" },
  { id: "coriolis-storm", title: "Coriolis storm", answer: "The Coriolis storm is Arrakis's most powerful sandstorm. Once a week in Dune: Awakening it resets the Deep Desert and moves the Hagga Basin's resource nodes; the game announces the storm's apex time on Monday. Use the bot's storm commands to see when the next one hits.", keywords: "coriolis storm sandstorm weekly reset wipe" },
  { id: "sandworm", title: "Sandworms", answer: "Sandworms (Shai-Hulud) live in the open sand and hunt by vibration. In Dune: Awakening walking, driving or using a shield on open sand draws them in, so watch the worm warning and get to rock. A Thumper calls a nearby worm on purpose.", keywords: "sandworm sandworms worm worms shai hulud shai-hulud thumper vibration" },
  // Resources and survival
  { id: "spice", title: "Spice", answer: "Spice (melange) is the most valuable resource in Dune: Awakening. You harvest Spice Sand from spice fields and blows, then refine it into Spice Melange at a Spice Refinery to sell or craft with. Eating spice is addictive.", keywords: "spice melange spice sand refinery addiction harvest" },
  { id: "water", title: "Water", answer: "Water is a key survival resource in Dune: Awakening. Wear a stillsuit, drink when thirsty, and gather water from Windtraps, Dew Reapers, Blood Purifiers or a Deathstill at your base.", keywords: "water thirst drink windtrap dew reaper blood purifier deathstill hydration" },
  { id: "stillsuit", title: "Stillsuit", answer: "A stillsuit is the Fremen survival suit in Dune: Awakening that reclaims your body's moisture so you lose water more slowly in the desert. Empty its catchpocket to collect the water it saves.", keywords: "stillsuit still suit catchpocket moisture" },
  { id: "windtrap", title: "Windtrap", answer: "A Windtrap is a base machine in Dune: Awakening that collects water from the air over time. It needs a Filter and must be placed near a Sub-Fief Console with the Construction Tool.", keywords: "windtrap wind trap water base filter" },
  { id: "heat", title: "Heat and sunstroke", answer: "In Dune: Awakening open sunlight builds heat exposure; stay in it too long and you get sunstroke and start losing health. Travel in shade, at night, or with heat-resistant gear.", keywords: "heat sun sunlight sunstroke shade exposure" },
  { id: "shields", title: "Shields", answer: "Holtzman shields in Dune: Awakening deflect fast attacks like darts and blades using a power pack. Slow attacks get through, and an active shield on open sand drives sandworms wild, so switch it off on the dunes.", keywords: "shield shields holtzman power pack" },
  { id: "plastanium", title: "Plastanium", answer: "Plastanium in Dune: Awakening is made from titanium threaded with stravidium fibers. Stravidium mass is found in the Deep Desert and refined into fibers.", keywords: "plastanium titanium stravidium deep desert" },
  { id: "solari", title: "Solari", answer: "Solari is the money of Dune: Awakening. You earn it from contracts and selling, keep it on you or bank it, and spend it at vendors and the exchange.", keywords: "solari money currency coins cash" },
  // Factions and classes
  { id: "factions", title: "Factions", answer: "Guilds in Dune: Awakening can align with House Atreides or House Harkonnen. Each week the Landsraad votes on a decree, and guilds from both houses compete to win its favor for their house.", keywords: "faction factions house atreides harkonnen landsraad guild align" },
  { id: "landsraad", title: "Landsraad", answer: "The Landsraad in Dune: Awakening votes on a weekly decree. Guilds aligned with House Atreides or House Harkonnen complete tasks to win its favor for their house.", keywords: "landsraad decree vote weekly council" },
  { id: "classes", title: "Classes (disciplines)", answer: "Dune: Awakening has five disciplines (classes): Swordmaster (close combat), Trooper (ranged weapons and suspensors), Mentat (recon and strategy), Bene Gesserit (physical mastery and manipulation) and Planetologist (resources, terrain and vehicles). You pick a starting one except Planetologist, and can learn the others through play.", keywords: "class classes discipline disciplines archetype swordmaster trooper mentat bene gesserit planetologist skill tree" },
];

const GAME_ENTRY_WEIGHT = 1.1;

function duneAwakeningEntries(): KnowledgeEntry[] {
  return GAME_FACTS.map((fact) => ({ id: `game:${fact.id}`, source: "game" as const, title: fact.title, answer: fact.answer, keywords: `${fact.keywords ?? ""} dune awakening game`, weight: GAME_ENTRY_WEIGHT }));
}

interface GameFact { id: string; title: string; answer: string; keywords?: string }

/** The built-in facts for `/dune`, in catalog order. */
function duneAwakeningFacts(): readonly GameFact[] {
  return GAME_FACTS;
}

const normalize = (value: string): string => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9 ]+/g, " ").replace(/\s+/g, " ").trim();

/** Finds a fact by id, exact title, or the best keyword match for free text. */
function findDuneAwakeningFact(query: string): GameFact | null {
  const wanted = normalize(query);
  if (!wanted) return null;
  const exact = GAME_FACTS.find((fact) => fact.id === query.trim().toLowerCase() || normalize(fact.title) === wanted);
  if (exact) return exact;
  const words = wanted.split(" ").filter((word) => word.length > 1);
  let best: GameFact | null = null;
  let bestScore = 0;
  for (const fact of GAME_FACTS) {
    const haystack = ` ${normalize(`${fact.title} ${fact.keywords ?? ""}`)} `;
    const score = words.reduce((total, word) => total + (haystack.includes(` ${word} `) ? 2 : word.length >= 4 && haystack.includes(word) ? 1 : 0), 0) + (normalize(fact.title).startsWith(wanted) ? 3 : 0);
    if (score > bestScore) {
      best = fact;
      bestScore = score;
    }
  }
  return bestScore >= 2 ? best : null;
}

/** Up to `limit` topics whose title or keywords contain what the member has typed, for autocomplete. */
function suggestDuneAwakeningFacts(query: string, limit = 25): GameFact[] {
  const wanted = normalize(query);
  if (!wanted) return GAME_FACTS.slice(0, limit);
  const starts = GAME_FACTS.filter((fact) => normalize(fact.title).startsWith(wanted));
  const contains = GAME_FACTS.filter((fact) => !starts.includes(fact) && normalize(`${fact.title} ${fact.keywords ?? ""}`).includes(wanted));
  return [...starts, ...contains].slice(0, limit);
}

export { duneAwakeningEntries, duneAwakeningFacts, findDuneAwakeningFact, suggestDuneAwakeningFacts };
export type { GameFact };
