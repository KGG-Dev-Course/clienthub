import NextAuth, { CredentialsSignin, type DefaultSession } from "next-auth";
import Credentials from "next-auth/providers/credentials";
import { loginRequest, portalUser, type PortalUser, type Role } from "@clienthub/contracts";
import { bffLogin } from "@/lib/bff";

declare module "next-auth" {
  interface Session {
    user: { id: string; role: Role; company: string | null; customerId: string | null } & DefaultSession["user"];
  }
  interface User {
    role?: Role;
    company?: string | null;
    customerId?: string | null;
  }
}

declare module "@auth/core/jwt" {
  interface JWT {
    uid?: string;
    role?: Role;
    company?: string | null;
    customerId?: string | null;
  }
}

class TooManyAttempts extends CredentialsSignin {
  code = "locked";
}

/**
 * Auth.js with a credentials provider backed by the BFF (which owns the user table and lockout).
 * Sessions are encrypted JWT cookies, valid 8 hours; the role and tenant ride in the token, so page
 * guards in proxy.ts need no database call.
 */
export const { handlers, auth, signIn, signOut } = NextAuth({
  session: { strategy: "jwt", maxAge: 8 * 60 * 60 },
  pages: { signIn: "/login" },
  trustHost: true,
  providers: [
    Credentials({
      credentials: { email: { label: "Email", type: "email" }, password: { label: "Password", type: "password" } },
      async authorize(raw) {
        const parsed = loginRequest.safeParse(raw);
        if (!parsed.success) return null;
        const result = await bffLogin(parsed.data.email, parsed.data.password);
        if (result === "locked") throw new TooManyAttempts();
        if (!result) return null;
        const user: PortalUser = portalUser.parse(result);
        return { id: user.id, email: user.email, name: user.name, role: user.role, company: user.company, customerId: user.customerId };
      },
    }),
  ],
  callbacks: {
    jwt({ token, user }) {
      if (user) {
        token.uid = user.id!;
        token.role = user.role!;
        token.company = user.company ?? null;
        token.customerId = user.customerId ?? null;
      }
      return token;
    },
    session({ session, token }) {
      session.user.id = token.uid!;
      session.user.role = token.role!;
      session.user.company = token.company ?? null;
      session.user.customerId = token.customerId ?? null;
      return session;
    },
  },
});
