import { readFileSync } from "node:fs";
import { availableParallelism } from "node:os";

/** Most threads the AI model gets by default; more rarely makes a CPU model faster. */
const MAX_DEFAULT_THREADS = 8;

/**
 * How many CPU cores this process may really use: the container's CPU limit (cgroup v2 `cpu.max`, then v1
 * `cpu.cfs_quota_us`), or the machine's cores when there is no limit. Pterodactyl's "CPU limit 200%" is 2 here.
 */
function usableCpus(read: (file: string) => string = (file) => readFileSync(file, "utf8"), machineCpus: number = availableParallelism()): number {
  const tryRead = (file: string): string | null => {
    try {
      return read(file).trim();
    } catch {
      return null;
    }
  };
  let limit: number | null = null;
  const v2 = tryRead("/sys/fs/cgroup/cpu.max");
  if (v2) {
    const [quota, period] = v2.split(/\s+/);
    if (quota && quota !== "max" && Number(quota) > 0 && Number(period) > 0) limit = Number(quota) / Number(period);
  } else {
    const quota = Number(tryRead("/sys/fs/cgroup/cpu/cpu.cfs_quota_us"));
    const period = Number(tryRead("/sys/fs/cgroup/cpu/cpu.cfs_period_us"));
    if (quota > 0 && period > 0) limit = quota / period;
  }
  const cpus = Math.max(1, machineCpus);
  return limit === null ? cpus : Math.max(1, Math.min(cpus, Math.floor(limit)));
}

/**
 * Threads for the AI model when CHATBOT_AI_THREADS isn't set: one core is left for the bot itself, and never
 * more threads than cores. Running more llama.cpp threads than the container may use makes every thread wait on
 * the others, so the model gets far slower and keeps the CPU at its limit the whole time.
 */
function defaultModelThreads(cpus: number = usableCpus()): number {
  return Math.max(1, Math.min(MAX_DEFAULT_THREADS, cpus - 1));
}

export { defaultModelThreads, usableCpus };
