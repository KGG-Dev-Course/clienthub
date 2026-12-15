import express, { type Request, type Response } from "express";
import { createSavedView, loginRequest, shipmentStatus } from "@clienthub/contracts";
import { z } from "zod";
import { authenticate, requireRole, requireUser } from "./auth.js";
import type { PortalDb } from "./db.js";
import { errorHandler, HttpError } from "./errors.js";
import { DUMMY_HASH, verifyPassword } from "./passwords.js";
import type { Portal } from "./portal.js";
import { fieldRouter } from "./field/routes.js";
import type { FieldService } from "./field/service.js";
import type { FieldStore } from "./field/store.js";

const LOCKOUT_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;

const listQuery = z.object({
  status: shipmentStatus.optional(),
  q: z.string().max(100).optional(),
  late: z.enum(["true", "false"]).optional().transform((v) => v === "true"),
  customerId: z.string().max(40).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(25),
});

export function createApp(deps: {
  db: PortalDb;
  portal: Portal;
  secret: string;
  dataSource: string;
  /** The FieldGo mobile API. Optional so the portal can run without it. */
  field?: { store: FieldStore; service: FieldService; secret: string; defaultCustomers: string[] };
}) {
  const { db, portal } = deps;
  const app = express();
  app.disable("x-powered-by");
  app.set("trust proxy", "loopback");
  app.use(express.json({ limit: "32kb" }));
  app.use(requestLog);

  app.get("/health", (_req, res) => {
    res.json({ status: "ok", dataSource: deps.dataSource });
  });

  const api = express.Router();
  api.use(authenticate(deps.secret));

  // Sign-in, called by the web app's Auth.js credentials provider with a login-scoped service token.
  api.post("/auth/login", (req, res) => {
    if (req.scope !== "login") throw new HttpError(403, "Login scope required");
    const { email, password } = loginRequest.parse(req.body);
    if (db.recentFailures(email, LOCKOUT_MINUTES) >= LOCKOUT_ATTEMPTS) {
      throw new HttpError(429, "Too many failed attempts. Try again later.");
    }
    const user = db.findUserByEmail(email);
    // Verify against a dummy hash when the email is unknown, so timing does not reveal registered emails.
    const ok = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH) && !!user;
    db.recordSignIn(email, user?.id ?? null, ok, req.get("x-forwarded-for") ?? req.ip);
    if (!ok || !user) throw new HttpError(401, "Invalid email or password");
    const { passwordHash: _ignored, ...profile } = user;
    res.json(profile);
  });

  api.get("/me", (req, res) => {
    const user = db.findUser(requireUser(req).id);
    if (!user) throw new HttpError(401, "Unknown user");
    res.json(user);
  });

  api.get("/dashboard", async (req, res) => {
    res.json(await portal.dashboard(requireUser(req)));
  });

  api.get("/shipments", async (req, res) => {
    const q = listQuery.parse(req.query);
    res.json(await portal.shipments(requireUser(req), q));
  });

  api.get("/shipments/:id", async (req, res) => {
    const id = z.uuid().safeParse(req.params.id);
    if (!id.success) throw new HttpError(404, "Not found");
    res.json(await portal.shipment(requireUser(req), id.data));
  });

  api.get("/billing", async (req, res) => {
    res.json(await portal.billing(requireUser(req)));
  });

  api.get("/admin/overview", async (req, res) => {
    requireRole(req, "admin");
    res.json(await portal.adminOverview());
  });

  api.get("/views", (req, res) => {
    res.json(db.listViews(requireUser(req).id));
  });
  api.post("/views", (req, res) => {
    const view = createSavedView.parse(req.body);
    res.status(201).json(db.saveView(requireUser(req).id, view.name, view.filters));
  });
  api.delete("/views/:id", (req, res) => {
    if (!db.deleteView(requireUser(req).id, Number(req.params.id))) throw new HttpError(404, "Not found");
    res.status(204).end();
  });

  // Live status changes as Server-Sent Events: customers get their own shipments, admins get everything.
  api.get("/stream", (req: Request, res: Response) => {
    const p = requireUser(req);
    res.writeHead(200, { "content-type": "text/event-stream", "cache-control": "no-cache, no-transform", connection: "keep-alive", "x-accel-buffering": "no" });
    res.write(": connected\n\n");
    const unsubscribe = portal.onStatusChange(({ customerId, ...update }) => {
      if (p.role === "customer" && customerId !== p.customerId) return;
      res.write(`event: status\nid: ${update.shipmentId}:${Date.parse(update.at)}\ndata: ${JSON.stringify(update)}\n\n`);
    });
    const heartbeat = setInterval(() => res.write(": keep-alive\n\n"), 25_000);
    req.on("close", () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // Dispatch: an admin adds stops to a field user's route (the phone gets a push notification).
  api.post("/admin/dispatch", async (req, res) => {
    requireRole(req, "admin");
    if (!deps.field) throw new HttpError(404, "Not found");
    const body = z.object({ fieldUserId: z.string().max(40), customerIds: z.array(z.string().max(40)).max(20).optional() }).parse(req.body);
    const created = await deps.field.service.dispatch(body.fieldUserId, body.customerIds ?? deps.field.defaultCustomers);
    res.status(201).json({ assigned: created.length, tasks: created.map((a) => a.id) });
  });

  app.use("/api", api);
  if (deps.field) app.use("/mobile/v1", fieldRouter({ db, store: deps.field.store, service: deps.field.service, secret: deps.field.secret }));
  app.use((_req, _res, next) => next(new HttpError(404, "Not found")));
  app.use(errorHandler);
  return app;
}

function requestLog(req: Request, res: Response, next: () => void) {
  const start = process.hrtime.bigint();
  res.on("finish", () => {
    if (req.path === "/health" || process.env.NODE_ENV === "test") return;
    const ms = Number(process.hrtime.bigint() - start) / 1e6;
    console.log(JSON.stringify({ level: "info", method: req.method, path: req.path, status: res.statusCode, ms: Math.round(ms * 10) / 10, user: req.principal?.id }));
  });
  next();
}
