import type { z } from "zod";
import { UpstreamError } from "../errors.js";

export type Service = "shippulse" | "ledgersync" | "intakeflow";

/**
 * GET JSON from an upstream and validate it against its contract. Timeouts, non-2xx answers and contract
 * violations all become UpstreamError, which the API turns into 502 (or 404) problem details.
 */
export async function getJson<S extends z.ZodType>(
  service: Service,
  url: string,
  schema: S,
  timeoutMs: number,
): Promise<z.infer<S>> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { accept: "application/json" }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new UpstreamError(service, "unreachable", `${service} unreachable: ${(e as Error).message}`);
  }
  if (!res.ok) {
    throw new UpstreamError(service, "status", `${service} answered ${res.status} for ${new URL(url).pathname}`, res.status);
  }
  const body: unknown = await res.json();
  const parsed = schema.safeParse(body);
  if (!parsed.success) {
    const issues = parsed.error.issues.slice(0, 5).map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new UpstreamError(service, "contract", `${service} response broke its contract`, res.status, issues);
  }
  return parsed.data;
}

/**
 * A write to an upstream. Network failures and unexpected statuses become UpstreamError (so 502 to the
 * caller); statuses listed in `pass` are returned for the caller to map to its own client errors.
 */
export async function send(service: Service, url: string, init: RequestInit, timeoutMs: number, pass: number[] = []): Promise<Response> {
  let res: Response;
  try {
    res = await fetch(url, { ...init, headers: { accept: "application/json", ...init.headers }, signal: AbortSignal.timeout(timeoutMs) });
  } catch (e) {
    throw new UpstreamError(service, "unreachable", `${service} unreachable: ${(e as Error).message}`);
  }
  if (!res.ok && !pass.includes(res.status)) {
    throw new UpstreamError(service, "status", `${service} answered ${res.status} for ${new URL(url).pathname}`, res.status);
  }
  return res;
}
