import { settingText as clean } from "./values.js";


/** A setting with surrounding space removed; empty and unfilled placeholders are unset. */
export function settingText(value: string | undefined): string {
  return (value ?? "").replace(/\s+#.*$/, "").trim().replace(/^(["'])(.*)\1$/, "$2").trim();
}
export function readWholeNumber(env: NodeJS.ProcessEnv, setting: string, fallback: number, min: number, max: number): number {
  const raw = env[setting]?.trim() || String(fallback);
  const value = Number(raw);
  if (!/^\d+$/.test(raw) || value < min || value > max) throw new Error(`${setting} must be a whole number from ${min} to ${max}.`);
  return value;
}
export function parseFlag(value: string | undefined, fallback: boolean, name: string): boolean {
  const normalized = value?.trim().toLowerCase();
  if (!normalized) return fallback;
  if (normalized === "true") return true;
  if (normalized === "false") return false;
  throw new Error(`${name} must be true or false.`);
}
export function readFlag(env: NodeJS.ProcessEnv, name: string, fallback: boolean): boolean {
  const value = env[name]?.trim().toLowerCase();
  if (!value) return fallback;
  if (["true", "1", "yes", "on"].includes(value)) return true;
  if (["false", "0", "no", "off"].includes(value)) return false;
  throw new Error(`${name} must be true or false.`);
}
export function readToggle(name: string, value: string | undefined): boolean {
  const flag = clean(value).toLowerCase();
  if (flag && !["true", "1", "yes", "on", "false", "0", "no", "off"].includes(flag)) throw new Error(`${name} must be on or off.`);
  return !["false", "0", "no", "off"].includes(flag);
}
export function readWhole(name: string, value: string | undefined, fallback: number, min: number, max: number): number {
  const text = clean(value);
  if (!text) return fallback;
  const number = Number(text);
  if (!Number.isInteger(number) || number < min || number > max) throw new Error(`${name} must be a whole number from ${min} to ${max}.`);
  return number;
}
