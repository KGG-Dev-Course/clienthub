import type { DatabaseSync } from "node:sqlite";
import type { FieldUser, TaskKind } from "@clienthub/contracts";
import { hashPassword } from "../passwords.js";

export type Assignment = {
  id: string;
  userId: string;
  shipmentId: string;
  kind: TaskKind;
  sequence: number;
  assignedAt: string;
};

/**
 * Field-staff data: accounts, the day's assignments (which shipments a driver picks up or delivers) and
 * an idempotency record per request the phone sends. The phone may resend a request many times while
 * its connection comes and goes; the first answer is stored and replayed.
 */
export class FieldStore {
  constructor(private readonly db: DatabaseSync) {
    db.exec(`
      CREATE TABLE IF NOT EXISTS field_staff (
        id            TEXT PRIMARY KEY,
        email         TEXT NOT NULL UNIQUE COLLATE NOCASE,
        name          TEXT NOT NULL,
        depot         TEXT NOT NULL,
        password_hash TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS assignments (
        id          TEXT PRIMARY KEY,
        user_id     TEXT NOT NULL REFERENCES field_staff(id) ON DELETE CASCADE,
        shipment_id TEXT NOT NULL,
        kind        TEXT NOT NULL CHECK (kind IN ('pickup', 'delivery')),
        sequence    INTEGER NOT NULL,
        assigned_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        UNIQUE (shipment_id, kind)
      );
      CREATE INDEX IF NOT EXISTS ix_assignments_user ON assignments (user_id, sequence);
      CREATE TABLE IF NOT EXISTS field_requests (
        user_id    TEXT NOT NULL,
        client_id  TEXT NOT NULL,
        kind       TEXT NOT NULL CHECK (kind IN ('event', 'document')),
        task_id    TEXT,
        response   TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (user_id, client_id)
      );
      CREATE INDEX IF NOT EXISTS ix_field_requests_docs ON field_requests (user_id, kind, created_at);
      CREATE TABLE IF NOT EXISTS push_tokens (
        user_id    TEXT NOT NULL REFERENCES field_staff(id) ON DELETE CASCADE,
        token      TEXT NOT NULL,
        platform   TEXT NOT NULL,
        updated_at TEXT NOT NULL DEFAULT (strftime('%Y-%m-%dT%H:%M:%fZ', 'now')),
        PRIMARY KEY (user_id, token)
      );
    `);
  }

  /** Demo account. Never seed this in production. */
  seedDemoStaff() {
    this.db
      .prepare(`INSERT INTO field_staff (id, email, name, depot, password_hash) VALUES (?, ?, ?, ?, ?) ON CONFLICT (id) DO NOTHING`)
      .run("f-marco", "driver@clienthub.example", "Marco Diaz", "Columbus, OH depot", hashPassword("demo-driver"));
  }

  findByEmail(email: string): (FieldUser & { passwordHash: string }) | undefined {
    const r = this.db.prepare("SELECT * FROM field_staff WHERE email = ?").get(email) as StaffRow | undefined;
    return r && { id: r.id, email: r.email, name: r.name, depot: r.depot, passwordHash: r.password_hash };
  }

  find(id: string): FieldUser | undefined {
    const r = this.db.prepare("SELECT * FROM field_staff WHERE id = ?").get(id) as StaffRow | undefined;
    return r && { id: r.id, email: r.email, name: r.name, depot: r.depot };
  }

  assignments(userId: string): Assignment[] {
    const rows = this.db
      .prepare("SELECT * FROM assignments WHERE user_id = ? ORDER BY sequence")
      .all(userId) as AssignmentRow[];
    return rows.map(toAssignment);
  }

  assignment(id: string): Assignment | undefined {
    const r = this.db.prepare("SELECT * FROM assignments WHERE id = ?").get(id) as AssignmentRow | undefined;
    return r && toAssignment(r);
  }

  /** Adds assignments after the driver's current last stop. A shipment+kind already assigned is skipped. */
  assign(userId: string, items: Array<{ shipmentId: string; kind: TaskKind }>): Assignment[] {
    const { next } = this.db
      .prepare("SELECT coalesce(max(sequence), 0) + 1 AS next FROM assignments WHERE user_id = ?")
      .get(userId) as { next: number };
    const insert = this.db.prepare(
      `INSERT INTO assignments (id, user_id, shipment_id, kind, sequence) VALUES (?, ?, ?, ?, ?)
       ON CONFLICT (shipment_id, kind) DO NOTHING RETURNING *`,
    );
    const created: Assignment[] = [];
    items.forEach((item, i) => {
      const id = `T-${item.shipmentId.slice(0, 8)}-${item.kind === "pickup" ? "P" : "D"}`;
      const row = insert.get(id, userId, item.shipmentId, item.kind, next + i) as AssignmentRow | undefined;
      if (row) created.push(toAssignment(row));
    });
    return created;
  }

  /** The stored answer for a request the phone already sent, if any. */
  replay<T>(userId: string, clientId: string): { kind: string; response: T } | undefined {
    const r = this.db
      .prepare("SELECT kind, response FROM field_requests WHERE user_id = ? AND client_id = ?")
      .get(userId, clientId) as { kind: string; response: string } | undefined;
    return r && { kind: r.kind, response: JSON.parse(r.response) as T };
  }

  remember(userId: string, clientId: string, kind: "event" | "document", taskId: string | null, response: unknown) {
    this.db
      .prepare("INSERT INTO field_requests (user_id, client_id, kind, task_id, response) VALUES (?, ?, ?, ?, ?) ON CONFLICT DO NOTHING")
      .run(userId, clientId, kind, taskId, JSON.stringify(response));
  }

  /** The latest update this driver recorded for each of their tasks. */
  lastEvents(userId: string): Map<string, { type: string; acceptedAt: string }> {
    const rows = this.db
      .prepare("SELECT task_id, response FROM field_requests WHERE user_id = ? AND kind = 'event' ORDER BY created_at")
      .all(userId) as Array<{ task_id: string; response: string }>;
    const out = new Map<string, { type: string; acceptedAt: string }>();
    for (const r of rows) {
      const { type, acceptedAt } = JSON.parse(r.response) as { type: string; acceptedAt: string };
      out.set(r.task_id, { type, acceptedAt });
    }
    return out;
  }

  documents<T>(userId: string, limit: number): T[] {
    const rows = this.db
      .prepare("SELECT response FROM field_requests WHERE user_id = ? AND kind = 'document' ORDER BY created_at DESC LIMIT ?")
      .all(userId, limit) as Array<{ response: string }>;
    return rows.map((r) => JSON.parse(r.response) as T);
  }

  savePushToken(userId: string, token: string, platform: string) {
    this.db
      .prepare(
        `INSERT INTO push_tokens (user_id, token, platform) VALUES (?, ?, ?)
         ON CONFLICT (user_id, token) DO UPDATE SET platform = excluded.platform, updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now')`,
      )
      .run(userId, token, platform);
  }

  pushTokens(userId: string): string[] {
    return (this.db.prepare("SELECT token FROM push_tokens WHERE user_id = ?").all(userId) as Array<{ token: string }>).map((r) => r.token);
  }

  dropPushToken(token: string) {
    this.db.prepare("DELETE FROM push_tokens WHERE token = ?").run(token);
  }
}

type StaffRow = { id: string; email: string; name: string; depot: string; password_hash: string };
type AssignmentRow = { id: string; user_id: string; shipment_id: string; kind: TaskKind; sequence: number; assigned_at: string };

function toAssignment(r: AssignmentRow): Assignment {
  return { id: r.id, userId: r.user_id, shipmentId: r.shipment_id, kind: r.kind, sequence: r.sequence, assignedAt: r.assigned_at };
}
