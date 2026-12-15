import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";
import { hashPassword } from "./passwords.js";
import type { PortalUser, Role, SavedView } from "@clienthub/contracts";

/**
 * The portal's own data, in SQL: users, saved table views and the sign-in audit trail.
 * Shipments and finance data stay in their source systems and are read through the BFF.
 */
export class PortalDb {
  readonly #db: DatabaseSync;

  constructor(path: string) {
    if (path !== ":memory:") mkdirSync(dirname(path), { recursive: true });
    this.#db = new DatabaseSync(path);
    this.#db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON;");
    this.#migrate();
  }

  #migrate() {
    this.#db.exec(`
      CREATE TABLE IF NOT EXISTS users (
        id            TEXT PRIMARY KEY,
        email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name          TEXT NOT NULL,
        role          TEXT NOT NULL CHECK (role IN ('customer', 'admin')),
        company       TEXT,
        customer_id   TEXT,
        password_hash TEXT NOT NULL,
        created_at    TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        CHECK (role = 'admin' OR customer_id IS NOT NULL)
      );
      CREATE TABLE IF NOT EXISTS saved_views (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        user_id    TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        name       TEXT NOT NULL,
        filters    TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (user_id, name)
      );
      CREATE TABLE IF NOT EXISTS sign_ins (
        id         INTEGER PRIMARY KEY AUTOINCREMENT,
        email      TEXT NOT NULL,
        user_id    TEXT,
        succeeded  INTEGER NOT NULL,
        ip         TEXT,
        at         TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now'))
      );
      CREATE INDEX IF NOT EXISTS ix_sign_ins_email_at ON sign_ins (email, at);
    `);
  }

  /** Demo accounts. Passwords are documented in the README; never seed these in production. */
  seedDemoUsers() {
    const users: Array<Omit<PortalUser, "id"> & { id: string; password: string }> = [
      { id: "u-redwood", email: "ops@redwood.example", name: "Dana Whitfield", role: "customer", company: "Redwood Analytics LLC", customerId: "CUST-00001", password: "demo-customer" },
      { id: "u-blueharbor", email: "logistics@blueharbor.example", name: "Sam Okafor", role: "customer", company: "Blue Harbor Foods", customerId: "CUST-00002", password: "demo-customer" },
      { id: "u-admin", email: "admin@clienthub.example", name: "Priya Raman", role: "admin", company: null, customerId: null, password: "demo-admin" },
    ];
    const insert = this.#db.prepare(
      `INSERT INTO users (id, email, name, role, company, customer_id, password_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`,
    );
    for (const u of users) insert.run(u.id, u.email, u.name, u.role, u.company, u.customerId, hashPassword(u.password));
  }

  findUserByEmail(email: string): (PortalUser & { passwordHash: string }) | undefined {
    const row = this.#db.prepare("SELECT * FROM users WHERE email = ?").get(email) as UserRow | undefined;
    return row && { ...toUser(row), passwordHash: row.password_hash };
  }

  findUser(id: string): PortalUser | undefined {
    const row = this.#db.prepare("SELECT * FROM users WHERE id = ?").get(id) as UserRow | undefined;
    return row && toUser(row);
  }

  recordSignIn(email: string, userId: string | null, succeeded: boolean, ip: string | undefined) {
    this.#db.prepare("INSERT INTO sign_ins (email, user_id, succeeded, ip) VALUES (?, ?, ?, ?)").run(email, userId, succeeded ? 1 : 0, ip ?? null);
  }

  /** Failed attempts for this email in the last `minutes`: the lockout check. */
  recentFailures(email: string, minutes: number): number {
    const row = this.#db
      .prepare(
        `SELECT count(*) AS n FROM sign_ins
          WHERE email = ? COLLATE NOCASE AND succeeded = 0
            AND at > strftime('%Y-%m-%dT%H:%M:%fZ', 'now', ?)`,
      )
      .get(email, `-${minutes} minutes`) as { n: number };
    return row.n;
  }

  listViews(userId: string): SavedView[] {
    const rows = this.#db
      .prepare("SELECT id, name, filters, created_at FROM saved_views WHERE user_id = ? ORDER BY name")
      .all(userId) as Array<{ id: number; name: string; filters: string; created_at: string }>;
    return rows.map((r) => ({ id: r.id, name: r.name, filters: JSON.parse(r.filters), createdAt: r.created_at }));
  }

  /** Upsert by name: saving a view with an existing name replaces its filters. */
  saveView(userId: string, name: string, filters: SavedView["filters"]): SavedView {
    const row = this.#db
      .prepare(
        `INSERT INTO saved_views (user_id, name, filters) VALUES (?, ?, ?)
         ON CONFLICT (user_id, name) DO UPDATE SET filters = excluded.filters
         RETURNING id, name, filters, created_at`,
      )
      .get(userId, name, JSON.stringify(filters)) as { id: number; name: string; filters: string; created_at: string };
    return { id: row.id, name: row.name, filters: JSON.parse(row.filters), createdAt: row.created_at };
  }

  deleteView(userId: string, id: number): boolean {
    return Number(this.#db.prepare("DELETE FROM saved_views WHERE id = ? AND user_id = ?").run(id, userId).changes) > 0;
  }

  /** A customer's company name from its portal account, if it has one. */
  companyFor(customerId: string): string | undefined {
    const row = this.#db.prepare("SELECT company FROM users WHERE customer_id = ? AND company IS NOT NULL LIMIT 1").get(customerId) as { company: string } | undefined;
    return row?.company;
  }

  /** The shared connection, for stores that keep their own tables in the same file (field/store.ts). */
  get connection(): DatabaseSync {
    return this.#db;
  }

  close() {
    this.#db.close();
  }
}

type UserRow = {
  id: string;
  email: string;
  name: string;
  role: Role;
  company: string | null;
  customer_id: string | null;
  password_hash: string;
};

function toUser(r: UserRow): PortalUser {
  return { id: r.id, email: r.email, name: r.name, role: r.role, company: r.company, customerId: r.customer_id };
}
