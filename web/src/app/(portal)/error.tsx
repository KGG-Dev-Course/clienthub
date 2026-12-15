"use client";

export default function PortalError({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="card" role="alert" style={{ maxWidth: 560 }}>
      <h1>Something went wrong</h1>
      <p className="muted" style={{ margin: "8px 0 16px" }}>
        We couldn&apos;t load this page. The shipment or billing service may be briefly unavailable.
      </p>
      <button className="btn" onClick={reset} type="button">Try again</button>
    </div>
  );
}
