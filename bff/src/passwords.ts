import { randomBytes, scryptSync, timingSafeEqual } from "node:crypto";

const N = 16384;
const KEY_LENGTH = 32;

/** scrypt with a per-user salt, encoded as `scrypt$N$salt$hash`. */
export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  const hash = scryptSync(password, salt, KEY_LENGTH, { N });
  return `scrypt$${N}$${salt.toString("base64url")}$${hash.toString("base64url")}`;
}

export function verifyPassword(password: string, encoded: string): boolean {
  const [scheme, n, salt, hash] = encoded.split("$");
  if (scheme !== "scrypt" || !n || !salt || !hash) return false;
  const expected = Buffer.from(hash, "base64url");
  const actual = scryptSync(password, Buffer.from(salt, "base64url"), expected.length, { N: Number(n) });
  return timingSafeEqual(actual, expected);
}

/** A fixed hash to verify against when the email is unknown, so response time does not reveal which emails exist. */
export const DUMMY_HASH = hashPassword(randomBytes(12).toString("hex"));
