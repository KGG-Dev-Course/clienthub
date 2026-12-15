import "server-only";
import { SignJWT } from "jose";
import type { Session } from "next-auth";
import type { z } from "zod";

/**
 * Server-side client for the BFF. Every call carries a 60-second HS256 token naming the signed-in user,
 * their role and tenant. The browser never sees the BFF or the shared secret.
 */
const BFF_URL = process.env.BFF_URL ?? "http://localhost:4000";

function secret() {
  const s = process.env.BFF_JWT_SECRET;
  if (!s || s.length < 32) throw new Error("BFF_JWT_SECRET must be set (32+ characters)");
  return new TextEncoder().encode(s);
}

async function token(sub: string, scope: "user" | "login", claims: Record<string, unknown> = {}) {
  return new SignJWT({ scope, ...claims })
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(sub)
    .setIssuer("clienthub-web")
    .setAudience("clienthub-bff")
    .setIssuedAt()
    .setExpirationTime("60s")
    .sign(secret());
}

export class BffError extends Error {
  constructor(
    readonly status: number,
    readonly title: string,
  ) {
    super(`BFF ${status}: ${title}`);
  }
}

export async function userToken(user: Session["user"]) {
  return token(user.id, "user", { role: user.role, customerId: user.customerId, company: user.company });
}

export async function bff<S extends z.ZodType>(
  user: Session["user"],
  path: string,
  schema: S,
  init: { method?: string; body?: unknown } = {},
): Promise<z.infer<S>> {
  const res = await fetch(`${BFF_URL}/api${path}`, {
    method: init.method ?? "GET",
    headers: {
      authorization: `Bearer ${await userToken(user)}`,
      ...(init.body !== undefined ? { "content-type": "application/json" } : {}),
    },
    body: init.body !== undefined ? JSON.stringify(init.body) : null,
    cache: "no-store",
    signal: AbortSignal.timeout(10_000),
  });
  if (!res.ok) {
    const problem = (await res.json().catch(() => ({}))) as { title?: string };
    throw new BffError(res.status, problem.title ?? res.statusText);
  }
  if (res.status === 204) return undefined as z.infer<S>;
  return schema.parse(await res.json());
}

/** Returns the profile, null for bad credentials, or "locked" after too many failures. */
export async function bffLogin(email: string, password: string): Promise<unknown | null | "locked"> {
  const res = await fetch(`${BFF_URL}/api/auth/login`, {
    method: "POST",
    headers: { authorization: `Bearer ${await token("web", "login")}`, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
    cache: "no-store",
  });
  if (res.status === 429) return "locked";
  if (!res.ok) return null;
  return res.json();
}

export function bffStreamUrl() {
  return `${BFF_URL}/api/stream`;
}
