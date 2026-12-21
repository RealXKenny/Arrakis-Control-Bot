/**
 * Running totals of commands run and command errors since the bot started (#95). The once-a-minute dashboard check-in
 * carries them, and the dashboard turns them into its 24-hour chart and the `arrakis_bot_commands_total` /
 * `arrakis_bot_command_errors_total` Prometheus counters. Totals only: no command names, members or guilds.
 *
 * The bot never opens an HTTP port of its own, so these numbers reach Prometheus through the dashboard's
 * `/api/metrics` (behind its `METRICS_TOKEN`).
 */
export class CommandCounters {
  private commands = 0;
  private errors = 0;

  /** A slash or context menu command started running (after its preconditions passed). */
  public recordCommand(): void {
    this.commands = CommandCounters.next(this.commands);
  }

  /** A command, autocomplete or component handler threw. An expired interaction token is not counted. */
  public recordError(): void {
    this.errors = CommandCounters.next(this.errors);
  }

  public totals(): { total: number; errors: number } {
    return { total: this.commands, errors: this.errors };
  }

  // The dashboard accepts totals up to 10^12; wrapping to 0 reads there as a restart, never as a negative count.
  private static next(value: number): number {
    return value >= 1_000_000_000_000 ? 0 : value + 1;
  }
}
