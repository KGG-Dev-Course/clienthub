import type { Metadata } from "next";
import { LoginForm } from "./login-form";

export const metadata: Metadata = { title: "Sign in" };

export default async function LoginPage({ searchParams }: { searchParams: Promise<{ next?: string }> }) {
  const { next } = await searchParams;
  return (
    <main className="login">
      <div className="card">
        <div className="brand" style={{ padding: 0 }}>
          <span className="brand-mark" aria-hidden="true">CH</span>
          ClientHub
        </div>
        <div>
          <h1>Sign in</h1>
          <p className="muted">Track shipments, delivery performance and billing.</p>
        </div>
        <LoginForm next={next} />
        <div className="demo-accounts">
          <span>Demo accounts (fictional data):</span>
          <span><code>ops@redwood.example</code> / <code>demo-customer</code></span>
          <span><code>admin@clienthub.example</code> / <code>demo-admin</code></span>
        </div>
      </div>
    </main>
  );
}
