import type { FilterOptions } from "shoukaku";

/** Ready-made Lavalink filters members can pick (#216). `off` clears them. */
const SOUND_PRESETS: Record<string, { label: string; filters: FilterOptions }> = {
  off: { label: "Normal", filters: {} },
  bass: { label: "Bass boost", filters: { equalizer: [{ band: 0, gain: 0.2 }, { band: 1, gain: 0.15 }, { band: 2, gain: 0.1 }, { band: 3, gain: 0.05 }] } },
  treble: { label: "Clear highs", filters: { equalizer: [{ band: 10, gain: 0.1 }, { band: 11, gain: 0.15 }, { band: 12, gain: 0.2 }, { band: 13, gain: 0.2 }] } },
  nightcore: { label: "Nightcore", filters: { timescale: { speed: 1.15, pitch: 1.15, rate: 1 } } },
  slowed: { label: "Slowed", filters: { timescale: { speed: 0.85, pitch: 0.92, rate: 1 } } },
  "8d": { label: "8D", filters: { rotation: { rotationHz: 0.15 } } },
};

export { SOUND_PRESETS };
