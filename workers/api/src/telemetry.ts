import { tracing } from "cloudflare:workers";

/**
 * Logs and span tags for Workers Observability, exported to Datadog. Objects passed to console.* become log
 * attributes (the console method sets the status), and span attributes land on the exported APM spans.
 * Never record player data beyond ids: no tokens, cookies or Discord profiles.
 */
type Fields = Record<string, unknown>;
type SpanValue = string | number | boolean;

/** The active span, or undefined on runtimes without the custom-spans API (older workerd, e.g. the test pool). */
function activeSpan(): Span | undefined {
  return typeof tracing?.getActiveSpan === "function" ? tracing.getActiveSpan() : undefined;
}

export function logInfo(event: string, fields: Fields = {}): void {
  console.log({ event, ...fields });
}

export function logError(event: string, err: unknown, fields: Fields = {}): void {
  const error =
    err instanceof Error ? { kind: err.name, message: err.message, stack: err.stack } : { message: String(err) };
  activeSpan()?.recordException(err instanceof Error ? err : String(err));
  console.error({ event, ...fields, error });
}

/** Tags the active span (the invocation's root span outside custom spans). Undefined values are skipped. */
export function tagSpan(attrs: Record<string, SpanValue | null | undefined>): void {
  const span = activeSpan();
  if (!span) return;
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) span.setAttribute(k, v);
}
