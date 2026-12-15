import "server-only";
import { redirect } from "next/navigation";
import { auth } from "@/auth";

export async function requireSession(role?: "customer" | "admin") {
  const session = await auth();
  if (!session?.user) redirect("/login");
  if (role && session.user.role !== role) redirect(session.user.role === "admin" ? "/admin" : "/dashboard");
  return session.user;
}
