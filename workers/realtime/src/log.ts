/**
 * Structured logs for Workers Observability. Objects passed to console.* become log attributes in the
 * Cloudflare dashboard and in the Datadog logs export, and the console method sets the log status.
 * Never log player data beyond ids (no tokens, cookies or Discord profiles).
 */
type Fields = Record<string, unknown>;

export function logInfo(event: string, fields: Fields = {}): void {
  console.log({ event, ...fields });
}

export function logError(event: string, err: unknown, fields: Fields = {}): void {
  const error =
    err instanceof Error ? { kind: err.name, message: err.message, stack: err.stack } : { message: String(err) };
  console.error({ event, ...fields, error });
}
