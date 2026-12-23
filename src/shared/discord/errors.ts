/** True when Discord says the message or its channel no longer exists. */
export function isGone(error: unknown): boolean {
  return typeof error === "object" && error !== null && "code" in error && (error.code === 10003 || error.code === 10008);
}
