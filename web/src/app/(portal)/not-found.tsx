import Link from "next/link";

export default function NotFound() {
  return (
    <div className="card" style={{ maxWidth: 560 }}>
      <h1>Not found</h1>
      <p className="muted" style={{ margin: "8px 0 16px" }}>That page or shipment doesn&apos;t exist, or it isn&apos;t on your account.</p>
      <Link className="btn" href="/">Go to overview</Link>
    </div>
  );
}
