import { readFile, rename, statfs, writeFile } from "node:fs/promises";
import { dirname } from "node:path";

/** Hourly readings kept: thirty days. */
export const MAX_READINGS = 720;
const HOUR_MS = 3_600_000;
const MB = 1_048_576;

export interface ResourceReading { at: string; rssMb: number; heapMb: number; cpuPercent: number; diskUsedMb: number | null }

export interface ResourceProbes {
  memory(): { rss: number; heapUsed: number };
  /** Processor time used by the bot since it started, in microseconds. */
  cpuMicros(): number;
  diskUsedBytes(path: string): Promise<number | null>;
}

const probes: ResourceProbes = {
  memory: () => process.memoryUsage(),
  cpuMicros: () => { const { user, system } = process.cpuUsage(); return user + system; },
  diskUsedBytes: async (path) => statfs(path).then((disk) => (disk.blocks - disk.bfree) * disk.bsize, () => null),
};

/** Average and peak of each figure, with a row per day, as Markdown. */
export function resourceReport(readings: readonly ResourceReading[]): string {
  const row = (label: string, rows: readonly ResourceReading[]): string => {
    const figure = (pick: (reading: ResourceReading) => number | null): string => {
      const values = rows.map(pick).filter((value): value is number => value !== null);
      return values.length ? `${Math.round(values.reduce((sum, value) => sum + value, 0) / values.length)} / ${Math.max(...values)}` : "-";
    };
    return `| ${label} | ${figure((r) => r.rssMb)} | ${figure((r) => r.heapMb)} | ${figure((r) => r.cpuPercent)} | ${figure((r) => r.diskUsedMb)} |`;
  };
  const days = new Map<string, ResourceReading[]>();
  for (const reading of readings) days.set(reading.at.slice(0, 10), [...(days.get(reading.at.slice(0, 10)) ?? []), reading]);
  return [
    "# Resource report",
    "",
    "Average / peak of hourly readings (UTC days), last 30 days at most. Processor is percent of one core. Disk is the whole volume the file is on.",
    "",
    "| Period | Memory MB | Heap MB | Processor % | Disk used MB |",
    "| --- | --- | --- | --- | --- |",
    row("All", readings),
    ...[...days].map(([day, rows]) => row(day, rows)),
    "",
    `<!-- readings ${JSON.stringify(readings)} -->`,
    "",
  ].join("\n");
}

/** The readings kept in an earlier report, so a restart carries on where it stopped. */
export function readReadings(report: string): ResourceReading[] {
  const stored = /^<!-- readings (.*) -->$/m.exec(report)?.[1];
  try {
    const rows: unknown = stored ? JSON.parse(stored) : [];
    return Array.isArray(rows)
      ? rows.filter((row): row is ResourceReading => typeof row?.at === "string" && typeof row.rssMb === "number").slice(-MAX_READINGS)
      : [];
  } catch {
    return [];
  }
}

/**
 * Keeps `RESOURCE_REPORT_FILE` (roadmap b234): one reading an hour of memory, processor and disk use,
 * summarised for planning hosting. Unset keeps nothing.
 */
export class ResourceReport {
  private last: { at: number; cpu: number };
  private writtenAt?: number;

  public constructor(private readonly file: string, private readonly source: ResourceProbes = probes, startedAt = Date.now()) {
    this.last = { at: startedAt, cpu: source.cpuMicros() };
  }

  /** Call on every metrics sample; it writes at most once an hour. */
  public async record(now = Date.now()): Promise<boolean> {
    if (now - (this.writtenAt ?? this.last.at) < (this.writtenAt === undefined ? 0 : HOUR_MS)) return false;
    const cpu = this.source.cpuMicros();
    const elapsedMicros = Math.max(1, (now - this.last.at) * 1_000);
    const memory = this.source.memory();
    const disk = await this.source.diskUsedBytes(dirname(this.file));
    const reading: ResourceReading = {
      at: new Date(now).toISOString(),
      rssMb: Math.round(memory.rss / MB),
      heapMb: Math.round(memory.heapUsed / MB),
      cpuPercent: Math.round(((cpu - this.last.cpu) / elapsedMicros) * 100),
      diskUsedMb: disk === null ? null : Math.round(disk / MB),
    };
    const earlier = readReadings(await readFile(this.file, "utf8").catch(() => ""));
    const temporary = `${this.file}.tmp`;
    await writeFile(temporary, resourceReport([...earlier, reading].slice(-MAX_READINGS)), "utf8");
    await rename(temporary, this.file);
    this.last = { at: now, cpu };
    this.writtenAt = now;
    return true;
  }
}
