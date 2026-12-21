import { requestIdOf } from "../../infrastructure/http/dashboard/dashboardRequest.js";

/**
 * The request id line for a private error reply after a failed dashboard call: the same id is in the bot's log line
 * and the dashboard's, so staff can trace the failure from a screenshot. Empty when the error carries no id (it never
 * reached the dashboard client, or came from somewhere else). The id is ours and never contains member text.
 */
export function requestReference(error: unknown): string {
  const requestId = requestIdOf(error);
  return requestId ? `\n-# Request id: \`${requestId}\`. Staff can find it in the bot and dashboard logs.` : "";
}
