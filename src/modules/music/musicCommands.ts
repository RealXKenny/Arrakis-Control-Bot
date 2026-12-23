export const MUSIC_COMMANDS = {
  play: "Request a song or playlist in the music lounge.",
  queue: "Show the current song and upcoming requests.",
  now: "Show the current song and artwork.",
  skip: "Skip your song, or vote to skip someone else's.",
  pause: "Pause your currently playing song.",
  resume: "Resume your currently playing song.",
  volume: "Set the volume while your song is playing.",
  sound: "Pick a sound preset while your song is playing.",
  stop: "Clear requests and return to waiting music (Owner or DJ role).",
  clear: "Clear upcoming songs (Owner or DJ role).",
  "music-panel": "Publish or refresh the music controls (Manage Server).",
} as const;
export type MusicCommandName = keyof typeof MUSIC_COMMANDS;
