"use client";

import { useEffect, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import { statusUpdate, type StatusUpdate } from "@clienthub/contracts";

/**
 * Subscribes to /api/stream. Each status change shows a short notice (announced politely to screen
 * readers) and refreshes the server-rendered page, coalescing bursts into one refresh.
 */
export function LiveUpdates() {
  const router = useRouter();
  const [toasts, setToasts] = useState<Array<StatusUpdate & { key: string }>>([]);
  const [online, setOnline] = useState(false);
  const refresh = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    const source = new EventSource("/api/stream");
    source.onopen = () => setOnline(true);
    source.onerror = () => setOnline(false);
    source.addEventListener("status", (e) => {
      const parsed = statusUpdate.safeParse(JSON.parse((e as MessageEvent<string>).data));
      if (!parsed.success) return;
      const key = `${parsed.data.shipmentId}-${parsed.data.at}`;
      setToasts((t) => [...t.slice(-2), { ...parsed.data, key }]);
      setTimeout(() => setToasts((t) => t.filter((x) => x.key !== key)), 6000);
      document.dispatchEvent(new CustomEvent("shipment-status", { detail: parsed.data }));
      if (refresh.current) clearTimeout(refresh.current);
      refresh.current = setTimeout(() => router.refresh(), 800);
    });
    return () => {
      source.close();
      if (refresh.current) clearTimeout(refresh.current);
    };
  }, [router]);

  return (
    <>
      <span className="live-dot" data-state={online ? "online" : "offline"}>
        {online ? "Live" : "Connecting…"}
      </span>
      <div className="live" role="status" aria-live="polite">
        {toasts.map((t) => (
          <div className="toast" key={t.key}>
            <strong>{t.trackingNumber}</strong> is now <strong>{t.statusLabel.toLowerCase()}</strong>
          </div>
        ))}
      </div>
    </>
  );
}
