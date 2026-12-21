import type { KnowledgeEntry } from "./chatbotKnowledge.js";

/**
 * Built-in Dune: Awakening game knowledge, so common game questions get the game's answer even
 * when web lookups are off or the AI model would guess. Written from the Dune: Awakening wiki
 * (awakening.wiki). Keep entries short, factual and about the game, not the books or films.
 */
const GAME_FACTS: readonly GameFact[] = [
  // Release dates and updates (from awakening.wiki version pages)
  { id: "release-date", title: "Dune: Awakening release date", answer: "Dune: Awakening launched on PC (Steam) on 10 June 2025. Deluxe and Ultimate Edition pre-orders got Head Start from 5 June 2025. The console version came with Update 1.5: Head Start on 17 September 2026 and full console launch on 22 September 2026.", keywords: "release date released release release launch launched come out came out when head start early access steam pc console playstation ps5 xbox" },
  { id: "updates", title: "Major updates", answer: "Dune: Awakening's major updates so far: Update 1.1 launch (10 June 2025, Chapter 1), Update 1.2 (11 September 2025, Chapter 2 and Lost Harvest), Update 1.3 (3 February 2026, Chapter 3 and Raiders of the Broken Lands), Update 1.4 (19 May 2026, self-hosted servers and The Water Wars), Update 1.5 (17 September 2026, console launch and single-player mode) and Update 1.6 Blood and Ice (1 December 2026, the Polar Sink).", keywords: "updates update patch patches content update major update chapters timeline history versions dlc season" },
  { id: "chapter-1", title: "Chapter 1", answer: "Chapter 1 of the Dune: Awakening main story came with the game's launch (Update 1.1): Head Start on 5 June 2025 and full launch on 10 June 2025.", keywords: "chapter 1 chapter one main story launch update 1.1 story release date released come out came out when" },
  { id: "chapter-2", title: "Chapter 2", answer: "Chapter 2 of the Dune: Awakening main story was released on 11 September 2025 with Update 1.2, the first major content update. It explores your character's origins, and the update also added character re-customization, dynamic encounters and new contracts, alongside the Lost Harvest DLC.", keywords: "chapter 2 chapter two main story update 1.2 origins lost harvest story release date released come out came out when" },
  { id: "chapter-3", title: "Chapter 3", answer: "Chapter 3 of the Dune: Awakening main story was released on 3 February 2026 with Update 1.3. That update also revamped the Landsraad, raised max faction rank to 20, added Specializations, Augmentations, new Overland Locations and Testing Stations, removed taxes, and came with the Raiders of the Broken Lands DLC.", keywords: "chapter 3 chapter three main story update 1.3 landsraad revamp specialization augmentation raiders broken lands story release date released come out came out when" },
  { id: "update-1-4", title: "Update 1.4", answer: "Update 1.4 for Dune: Awakening was released on 19 May 2026. It added the Wind Pass and Old Quarry Overland Locations, self-hosted servers, made PvP fully optional, and came with The Water Wars DLC.", keywords: "update 1.4 self hosted servers self-hosted wind pass old quarry water wars pvp optional release date released come out came out when" },
  { id: "update-1-5", title: "Update 1.5 (console launch)", answer: "Update 1.5 was Dune: Awakening's console launch. It went live on 17 September 2026 for Steam players and console Head Start, with full console launch on 22 September 2026. It added a single-player mode, characters chosen from the main menu, big performance work, a combat balance pass, and the Filmic Archive DLC.", keywords: "update 1.5 console launch playstation ps5 xbox single player solo offline filmic archive release date released come out came out when" },
  { id: "update-1-6", title: "Update 1.6 (Blood and Ice)", answer: "Update 1.6, the Blood and Ice expansion, was revealed on 29 October 2026 and released on 1 December 2026. It is the fifth major content update for Dune: Awakening and adds the Polar Sink region.", keywords: "update 1.6 blood and ice expansion polar sink newest latest update release date released come out came out when" },
  { id: "character-transfers", title: "Character transfers", answer: "Character transfers between worlds were added to Dune: Awakening on 20 January 2026 with patch 1.2.40.0.", keywords: "character transfer transfers move character server world cross world" },
  { id: "dlc", title: "DLC packs", answer: "Dune: Awakening's DLC packs came with its updates: Lost Harvest (Update 1.2, Dunemen theme with the Treadwheel), Raiders of the Broken Lands (Update 1.3, Smugglers), The Water Wars (Update 1.4, Water Shippers) and Filmic Archive (Update 1.5, film outfits and Sardaukar items). Season Pass owners get them, or you can buy each one.", keywords: "dlc dlcs season pass lost harvest raiders broken lands water wars filmic archive paid content" },
  { id: "developer", title: "Developer", answer: "Dune: Awakening is made and published by Funcom, the Norwegian studio behind Conan Exiles. It's an open-world survival MMO set on Arrakis.", keywords: "developer dev devs funcom made by publisher studio who made" },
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
  { id: "polar-sink", title: "Polar Sink", answer: "The Polar Sink is a frozen region of Dune: Awakening added by Update 1.6, the Blood and Ice expansion, released on 1 December 2026.", keywords: "polar sink region cold north ice frozen frostbite" },
  { id: "arrakeen", title: "Arrakeen", answer: "Arrakeen is the Atreides capital city in Dune: Awakening, a settlement with traders and services for players.", keywords: "arrakeen city atreides capital settlement" },
  { id: "harko-village", title: "Harko Village", answer: "Harko Village is the Harkonnen interim capital in Dune: Awakening, a settlement with traders and services for players, built from the old Korona Village after Carthag was destroyed.", keywords: "harko village harkonnen city settlement carthag" },
  { id: "coriolis-storm", title: "Coriolis storm", answer: "The Coriolis storm is Arrakis's most powerful sandstorm. Once a week in Dune: Awakening it wipes and reshuffles the Deep Desert and moves the Hagga Basin's resource nodes. On official North America servers the reset is Tuesday 10:00 UTC (Europe 05:00 UTC); a self-hosted server can set its own time, and the bot's /storm command shows this server's. It comes in stages: a 6-hour Communinet warning with strong winds, about 9 hours of build-up while the storm forms, about an hour at its peak sweeping the Deep Desert, then the wipe and reset. Leave the Deep Desert at least 1–2 hours before the wipe.", keywords: "coriolis storm sandstorm weekly reset wipe when time stages warning build-up peak tuesday" },
  { id: "coriolis-wipe", title: "What the Coriolis storm wipes", answer: "The Coriolis storm wipes every player structure, vehicle, container and piece of loot left in the Deep Desert, and re-rolls its map: spice fields, resource nodes, outposts and points of interest move for the new Landsraad cycle. Your character, skills, Hagga Basin bases and anything stored outside the Deep Desert are untouched.", keywords: "coriolis wipe what gets wiped lose keep safe deep desert base vehicle loot reset survives" },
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
