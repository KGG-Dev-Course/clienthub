import type { NextFunction, Request, Response } from "express";
import { jwtVerify, SignJWT } from "jose";
import type { FieldUser } from "@clienthub/contracts";
import { HttpError } from "../errors.js";
import type { FieldStore } from "./store.js";

/**
 * Bearer tokens for the FieldGo app. Unlike the web app (a trusted server that signs a token per call),
 * the phone is a public client, so the BFF issues the token itself: HS256 with its own key, its own
 * audience, and a 12-hour lifetime that covers one shift. The phone keeps it in the OS keystore.
 */
const ISSUER = "clienthub-bff";
const AUDIENCE = "fieldgo";
export const MOBILE_TOKEN_HOURS = 12;

declare module "express-serve-static-core" {
  interface Request {
    fieldUser?: FieldUser;
  }
}

export async function signMobileToken(secret: string, user: FieldUser, now = new Date()) {
  const expiresAt = new Date(now.getTime() + MOBILE_TOKEN_HOURS * 3_600_000);
  const token = await new SignJWT({ role: "field" })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuer(ISSUER)
    .setAudience(AUDIENCE)
    .setSubject(user.id)
    .setIssuedAt(Math.floor(now.getTime() / 1000))
    .setExpirationTime(Math.floor(expiresAt.getTime() / 1000))
    .sign(new TextEncoder().encode(secret));
  return { accessToken: token, expiresAt: expiresAt.toISOString() };
}

export function authenticateField(secret: string, store: FieldStore) {
  const key = new TextEncoder().encode(secret);
  return async (req: Request, _res: Response, next: NextFunction) => {
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) return next(new HttpError(401, "Sign in again", undefined, "signed_out"));
    try {
      const { payload } = await jwtVerify(header.slice(7), key, { issuer: ISSUER, audience: AUDIENCE, algorithms: ["HS256"] });
      const user = payload.sub ? store.find(payload.sub) : undefined;
      if (!user) throw new Error("unknown user");
      req.fieldUser = user;
      next();
    } catch {
      next(new HttpError(401, "Sign in again", undefined, "signed_out"));
    }
  };
}

export function fieldUserOf(req: Request): FieldUser {
  if (!req.fieldUser) throw new HttpError(401, "Sign in again", undefined, "signed_out");
  return req.fieldUser;
}
