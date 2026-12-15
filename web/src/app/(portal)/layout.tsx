import Link from "next/link";
import { redirect } from "next/navigation";
import { auth } from "@/auth";
import { LiveUpdates } from "@/components/live-updates";
import { Nav } from "@/components/nav";
import { SignOutButton } from "@/components/sign-out";

export default async function PortalLayout({ children }: { children: React.ReactNode }) {
  const session = await auth();
  if (!session?.user) redirect("/login");
  const { user } = session;

  return (
    <div className="shell">
      <a className="skip" href="#main">Skip to content</a>
      <aside className="sidebar">
        <Link className="brand" href="/">
          <span className="brand-mark" aria-hidden="true">CH</span>
          ClientHub
        </Link>
        <Nav role={user.role} />
        <div className="account">
          <span className="who">
            <strong>{user.name}</strong>
            <span className="muted" style={{ display: "block" }}>{user.company ?? "Operations team"}</span>
          </span>
          <LiveUpdates />
          <SignOutButton />
        </div>
      </aside>
      <main id="main" className="main">
        {children}
      </main>
    </div>
  );
}
