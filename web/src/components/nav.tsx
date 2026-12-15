"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import type { Role } from "@clienthub/contracts";
import { BoxIcon, GaugeIcon, HomeIcon, ReceiptIcon } from "./icons";

const LINKS: Record<Role, Array<{ href: string; label: string; icon: React.ReactNode }>> = {
  customer: [
    { href: "/dashboard", label: "Overview", icon: <HomeIcon /> },
    { href: "/shipments", label: "Shipments", icon: <BoxIcon /> },
    { href: "/billing", label: "Billing", icon: <ReceiptIcon /> },
  ],
  admin: [
    { href: "/admin", label: "Operations", icon: <GaugeIcon /> },
    { href: "/shipments", label: "Shipments", icon: <BoxIcon /> },
  ],
};

export function Nav({ role }: { role: Role }) {
  const path = usePathname();
  return (
    <nav className="nav" aria-label="Main">
      {LINKS[role].map((l) => (
        <Link key={l.href} href={l.href} aria-current={path === l.href || path.startsWith(`${l.href}/`) ? "page" : undefined}>
          {l.icon}
          {l.label}
        </Link>
      ))}
    </nav>
  );
}
