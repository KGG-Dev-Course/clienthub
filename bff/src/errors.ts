import type { NextFunction, Request, Response } from "express";
import { ZodError } from "zod";

export class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly details?: unknown,
    /** A stable machine-readable reason, for clients that act on it (the FieldGo sync queue does). */
    readonly code?: string,
  ) {
    super(message);
  }
}

/** An upstream service failed or answered with something that does not match its contract. */
export class UpstreamError extends Error {
  constructor(
    readonly service: "shippulse" | "ledgersync" | "intakeflow",
    readonly kind: "unreachable" | "status" | "contract",
    message: string,
    readonly status?: number,
    readonly issues?: string[],
  ) {
    super(message);
  }
}

const SERVICE_NAMES = { shippulse: "Shipment", ledgersync: "Billing", intakeflow: "Document" } as const;

/** RFC 9457 problem details for every error, so the web app handles one shape. */
export function errorHandler(err: unknown, req: Request, res: Response, _next: NextFunction) {
  if (err instanceof HttpError) {
    return res.status(err.status).type("application/problem+json").json({ title: err.message, status: err.status, ...(err.code ? { code: err.code } : {}), ...(err.details ? { errors: err.details } : {}) });
  }
  if (err instanceof ZodError) {
    const errors = err.issues.map((i) => ({ field: i.path.join("."), message: i.message }));
    return res.status(400).type("application/problem+json").json({ title: "Validation failed", status: 400, errors });
  }
  if (err instanceof UpstreamError) {
    if (err.kind === "status" && err.status === 404) {
      return res.status(404).type("application/problem+json").json({ title: "Not found", status: 404 });
    }
    console.error(JSON.stringify({ level: "error", msg: err.message, service: err.service, kind: err.kind, issues: err.issues, path: req.path }));
    return res.status(502).type("application/problem+json").json({
      title: `${SERVICE_NAMES[err.service]} service unavailable`,
      status: 502,
      detail: err.kind === "contract" ? "The upstream response did not match the expected contract." : undefined,
    });
  }
  console.error(JSON.stringify({ level: "error", msg: String(err), stack: err instanceof Error ? err.stack : undefined, path: req.path }));
  return res.status(500).type("application/problem+json").json({ title: "Internal error", status: 500 });
}
