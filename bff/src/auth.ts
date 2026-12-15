import type { NextFunction, Request, Response } from "express";
import { jwtVerify, SignJWT } from "jose";
import { role, type PortalUser, type Role } from "@clienthub/contracts";
import { z } from "zod";
import { HttpError } from "./errors.js";

/**
 * Service-to-service authentication. The BFF is not exposed to browsers: the Next.js server calls it
 * with a short-lived HS256 token it signs per request. `sub` is the portal user (or "web" for sign-in),
 * and the BFF re-derives tenant scope (customerId) from that token, never from query parameters.
 */
export const ISSUER = "clienthub-web";
export const AUDIENCE = "clienthub-bff";

const claims = z.object({
  sub: z.string(),
  scope: z.enum(["user", "login"]),
  role: role.optional(),
  customerId: z.string().nullable().optional(),
  company: z.string().nullable().optional(),
});

export type Principal = { id: string; role: Role; customerId: string | null; company: string | null };

declare module "express-serve-static-core" {
  interface Request {
    principal?: Principal;
    scope?: "user" | "login";
  }
}

export function authenticate(secret: string) {
  const key = new TextEncoder().encode(secret);
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return next(new HttpError(401, "Missing bearer token"));
    try {
      const { payload } = await jwtVerify(header.slice(7), key, {
        issuer: ISSUER,
        audience: AUDIENCE,
        algorithms: ["HS256"],
        maxTokenAge: "5m",
      });
      const c = claims.parse(payload);
      req.scope = c.scope;
      if (c.scope === "user") {
        if (!c.role) throw new Error("user token without role");
        req.principal = { id: c.sub, role: c.role, customerId: c.customerId ?? null, company: c.company ?? null };
      }
      next();
    } catch {
      next(new HttpError(401, "Invalid or expired token"));
    }
  };
}

export function requireUser(req: Request): Principal {
  if (req.scope !== "user" || !req.principal) throw new HttpError(401, "User token required");
  return req.principal;
}

export function requireRole(req: Request, wanted: Role): Principal {
  const p = requireUser(req);
  if (p.role !== wanted) throw new HttpError(403, "Not allowed for this role");
  return p;
}

/** Used by the web app (and tests) to call the BFF. */
export async function signServiceToken(
  secret: string,
  subject: string,
  scope: "user" | "login",
  user?: Pick<PortalUser, "role" | "customerId" | "company">,
): Promise<string> {
  return new SignJWT({ scope, ...(user ?? {}) })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(subject)
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(new TextEncoder().encode(secret));
}
