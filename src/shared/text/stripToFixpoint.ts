/**
 * Applies `pattern` (a global regex) repeatedly until a pass makes no further change, so that text a prior pass
 * exposes (e.g. `<scr<script>ipt>` losing its inner tag first) cannot leave a match behind. A single `.replace`
 * cannot guarantee that; CodeQL flags it as `js/incomplete-multi-character-sanitization`.
 */
export function stripToFixpoint(input: string, pattern: RegExp): string {
  let previous: string;
  let current = input;
  do {
    previous = current;
    current = current.replace(pattern, "");
  } while (current !== previous);
  return current;
}
