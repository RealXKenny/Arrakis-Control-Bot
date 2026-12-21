import { randomUUID } from "node:crypto";

/**
 * Shared request ids with the dashboard. Every bot call to the dashboard sends a fresh `X-Request-ID`; the dashboard
 * (`src/server/pages-api.ts` and `src/proxy.ts` there) keeps a supplied id that matches its pattern, logs it, echoes it
 * in the `X-Request-ID` response header and adds it as `requestId` to every non-2xx body. Any error a call throws
 * carries the same id as `requestId`, so the bot's log line and a staff reply can name the request the dashboard
 * logged.
 */
export const REQUEST_ID_HEADER = "X-Request-ID";

/** The dashboard's accepted id pattern; an id that does not match is replaced there by a random one. */
export const REQUEST_ID_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/;

export type DashboardRequestInit = Omit<RequestInit, "headers"> & { headers?: Record<string, string> };

/** A new id for one dashboard call. The `bot-` prefix tells the bot's calls apart in the dashboard's logs. */
export function createDashboardRequestId(): string {
  return `bot-${randomUUID()}`;
}

/** The dashboard request id an error (or the error it wraps as `cause`, a few levels deep) was tagged with, if any. */
export function requestIdOf(error: unknown): string | undefined {
  let current: unknown = error;
  for (let depth = 0; depth < 4 && current instanceof Error; depth += 1) {
    const id = (current as Error & { requestId?: unknown }).requestId;
    if (typeof id === "string" && REQUEST_ID_PATTERN.test(id)) return id;
    current = current.cause;
  }
  return undefined;
}

/** Tags an error with the request id it came from. An id that is already there (an inner call's) is kept. */
export function attachRequestId<T>(error: T, requestId: string): T {
  if (error instanceof Error && !Object.hasOwn(error, "requestId") && Object.isExtensible(error)) {
    try {
      Object.defineProperty(error, "requestId", { value: requestId, enumerable: false, configurable: true, writable: true });
    } catch {
      // A read-only foreign error keeps its own shape; the request still happened with the header.
    }
  }
  return error;
}

/**
 * Sends one dashboard request with a fresh `X-Request-ID` and hands the response to `read`. Whatever the fetch or
 * `read` throws (network failure, timeout, HTTP status, bad body) leaves with that id attached; errors keep their own
 * class, so `instanceof` checks in callers still work.
 */
export async function dashboardRequest<T>(
  fetcher: typeof fetch,
  input: string | URL,
  init: DashboardRequestInit,
  read: (response: Response, requestId: string) => Promise<T>,
): Promise<T> {
  const requestId = createDashboardRequestId();
  try {
    const response = await fetcher(input, { ...init, headers: { ...init.headers, [REQUEST_ID_HEADER]: requestId } });
    return await read(response, requestId);
  } catch (error) {
    throw attachRequestId(error, requestId);
  }
}
