import express, { type NextFunction, type Request, type Response } from "express";
import multer from "multer";
import { fieldEventRequest, mobileLoginRequest, pushTokenRequest } from "@clienthub/contracts";
import { z } from "zod";
import { HttpError } from "../errors.js";
import { DUMMY_HASH, verifyPassword } from "../passwords.js";
import type { PortalDb } from "../db.js";
import { authenticateField, fieldUserOf, signMobileToken } from "./auth.js";
import type { FieldService } from "./service.js";
import type { FieldStore } from "./store.js";

const LOCKOUT_ATTEMPTS = 5;
const LOCKOUT_MINUTES = 15;
const MAX_PHOTO_BYTES = 8 * 1024 * 1024;

const documentFields = z.object({
  clientId: z.uuid(),
  taskId: z.string().max(40).optional().transform((v) => v || null),
  note: z.string().max(1000).optional(),
});

/**
 * The FieldGo mobile API, mounted at /mobile/v1. Every write carries a clientId generated on the phone;
 * a replay answers with the stored result and `Idempotent-Replayed: true`.
 */
export function fieldRouter(deps: { db: PortalDb; store: FieldStore; service: FieldService; secret: string }) {
  const { db, store, service } = deps;
  const r = express.Router();
  const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: MAX_PHOTO_BYTES, files: 1, fields: 5 } });

  r.post("/session", async (req, res) => {
    const { email, password } = mobileLoginRequest.parse(req.body);
    // Lockout shares the sign-in audit table with the web portal.
    if (db.recentFailures(email, LOCKOUT_MINUTES) >= LOCKOUT_ATTEMPTS) {
      throw new HttpError(429, "Too many failed attempts. Try again in 15 minutes.", undefined, "locked");
    }
    const user = store.findByEmail(email);
    const ok = verifyPassword(password, user?.passwordHash ?? DUMMY_HASH) && !!user;
    db.recordSignIn(email, user?.id ?? null, ok, req.get("x-forwarded-for") ?? req.ip);
    if (!ok || !user) throw new HttpError(401, "Wrong email or password", undefined, "bad_credentials");
    const { passwordHash: _ignored, ...profile } = user;
    res.status(201).json({ ...(await signMobileToken(deps.secret, profile)), user: profile });
  });

  r.use(authenticateField(deps.secret, store));

  r.get("/me", (req, res) => {
    res.json(fieldUserOf(req));
  });

  r.get("/tasks", async (req, res) => {
    res.json({ tasks: await service.tasks(fieldUserOf(req)), serverTime: new Date().toISOString() });
  });

  r.post("/tasks/:taskId/events", async (req, res) => {
    const body = fieldEventRequest.parse(req.body);
    const { result, replayed } = await service.recordEvent(fieldUserOf(req), String(req.params.taskId), body);
    if (replayed) res.set("Idempotent-Replayed", "true");
    res.status(replayed ? 200 : 201).json(result);
  });

  r.post("/documents", (req: Request, res: Response, next: NextFunction) => {
    upload.single("photo")(req, res, (err: unknown) => {
      if (err instanceof multer.MulterError && err.code === "LIMIT_FILE_SIZE") {
        return next(new HttpError(413, "The photo is larger than 8 MB", undefined, "photo_too_large"));
      }
      next(err);
    });
  }, async (req, res) => {
    const fields = documentFields.parse(req.body);
    if (!req.file) throw new HttpError(400, "Attach the photo as `photo`", undefined, "photo_missing");
    const { document, replayed } = await service.submitDocument(fieldUserOf(req), {
      clientId: fields.clientId,
      taskId: fields.taskId,
      ...(fields.note ? { note: fields.note } : {}),
      photo: { data: new Uint8Array(req.file.buffer), filename: req.file.originalname || "photo.jpg", contentType: req.file.mimetype },
    });
    if (replayed) res.set("Idempotent-Replayed", "true");
    res.status(replayed ? 200 : 201).json(document);
  });

  r.get("/documents", async (req, res) => {
    res.json(await service.documents(fieldUserOf(req)));
  });

  r.put("/push-token", (req, res) => {
    const { token, platform } = pushTokenRequest.parse(req.body);
    store.savePushToken(fieldUserOf(req).id, token, platform);
    res.status(204).end();
  });

  return r;
}
