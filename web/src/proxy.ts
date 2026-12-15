import { NextResponse, type NextRequest } from "next/server";
import { getToken } from "next-auth/jwt";

/**
 * Page guards, checked before rendering. Signed-out visitors go to /login; customers cannot open
 * /admin and admins land on /admin. The BFF enforces the same rules again on every data call.
 *
 * The proxy only reads the session; it never writes the cookie. (Auth.js's `auth()` wrapper re-issues
 * the session cookie on every response, so a prefetch that started before sign-out and finished after
 * it would sign the user back in.) Sessions therefore last a fixed 8 hours from sign-in.
 */
export default async function proxy(req: NextRequest) {
  const { pathname, search } = req.nextUrl;
  const secure = req.nextUrl.protocol === "https:";
  const token = await getToken({
    req,
    secret: process.env.AUTH_SECRET,
    secureCookie: secure,
    salt: secure ? "__Secure-authjs.session-token" : "authjs.session-token",
  });
  const role = token?.role;
  const isLogin = pathname === "/login";

  if (!role) {
    if (isLogin) return NextResponse.next();
    const url = new URL("/login", req.nextUrl);
    if (pathname !== "/") url.searchParams.set("next", pathname + search);
    return NextResponse.redirect(url);
  }
  const home = role === "admin" ? "/admin" : "/dashboard";
  if (isLogin || pathname === "/") return NextResponse.redirect(new URL(home, req.nextUrl));
  if (pathname.startsWith("/admin") && role !== "admin") return NextResponse.redirect(new URL("/dashboard", req.nextUrl));
  if (role === "admin" && ["/dashboard", "/billing"].some((p) => pathname.startsWith(p))) {
    return NextResponse.redirect(new URL("/admin", req.nextUrl));
  }
  return NextResponse.next();
}

export const config = {
  // Everything except Auth.js endpoints, the stream relay (it checks the session itself) and static files.
  matcher: ["/((?!api/|_next/|favicon.ico|robots.txt|.*\\.(?:png|svg|ico|webp)$).*)"],
};
