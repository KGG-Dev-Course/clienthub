"use server";

import { AuthError } from "next-auth";
import { signIn } from "@/auth";

export type LoginState = { error?: string; email?: string; next?: string };

/** Only same-site paths are honoured as a post-login destination (no open redirect). */
function safeNext(value: FormDataEntryValue | null): string | undefined {
  const next = typeof value === "string" ? value : "";
  return next.startsWith("/") && !next.startsWith("//") ? next : undefined;
}

/**
 * Signs in without a server-side redirect and tells the form where to go. The browser then loads that
 * page fresh, with the new session cookie, so the proxy routes each role to its own home.
 */
export async function login(_prev: LoginState, form: FormData): Promise<LoginState> {
  const email = String(form.get("email") ?? "");
  try {
    await signIn("credentials", { email, password: String(form.get("password") ?? ""), redirect: false });
    return { next: safeNext(form.get("next")) ?? "/" };
  } catch (e) {
    if (e instanceof AuthError) {
      const locked = e.type === "CredentialsSignin" && (e as AuthError & { code?: string }).code === "locked";
      return { email, error: locked ? "Too many failed attempts. Try again in 15 minutes." : "That email and password don't match an account." };
    }
    throw e;
  }
}
