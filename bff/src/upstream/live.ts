import {
  intakeTicket,
  ledgerDashboard,
  ledgerExceptionPage,
  shipPulseEvent,
  shipPulsePage,
  shipPulseQueues,
  shipPulseShipment,
  shipPulseStatusChange,
} from "@clienthub/contracts";
import { z } from "zod";
import { HttpError, UpstreamError } from "../errors.js";
import { getJson, send } from "./http.js";
import type { IntakeFlowApi, LedgerSyncApi, ShipPulseApi } from "./types.js";

export function liveShipPulse(baseUrl: string, timeoutMs: number): ShipPulseApi {
  const api = (path: string) => new URL(`/api/v1${path}`, baseUrl).toString();
  return {
    listShipments(customerId, { status, cursor, limit }) {
      const q = new URLSearchParams({ customerId, limit: String(limit) });
      if (status) q.set("status", status);
      if (cursor) q.set("cursor", cursor);
      return getJson("shippulse", api(`/shipments?${q}`), shipPulsePage, timeoutMs);
    },
    getShipment: (id) => getJson("shippulse", api(`/shipments/${encodeURIComponent(id)}`), shipPulseShipment, timeoutMs),
    events: (id) => getJson("shippulse", api(`/shipments/${encodeURIComponent(id)}/events?limit=100`), z.array(shipPulseEvent), timeoutMs),
    late: (limit) => getJson("shippulse", api(`/shipments/late?limit=${limit}`), z.array(shipPulseShipment), timeoutMs),
    queues: () => getJson("shippulse", api("/admin/queues"), shipPulseQueues, timeoutMs),
    async postEvents(events) {
      await send("shippulse", api("/events"), { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ events }) }, timeoutMs);
    },
    subscribe(onChange, signal) {
      void followStream(api("/stream"), onChange, signal);
    },
  };
}

/** Reads ShipPulse's Server-Sent Events stream, reconnecting with backoff until aborted. */
async function followStream(url: string, onChange: Parameters<ShipPulseApi["subscribe"]>[0], signal: AbortSignal) {
  let backoff = 1000;
  while (!signal.aborted) {
    try {
      const res = await fetch(url, { headers: { accept: "text/event-stream" }, signal });
      if (!res.ok || !res.body) throw new Error(`stream answered ${res.status}`);
      backoff = 1000;
      const decoder = new TextDecoder();
      let buffer = "";
      for await (const chunk of res.body) {
        buffer += decoder.decode(chunk as Uint8Array, { stream: true });
        let end: number;
        while ((end = buffer.search(/\r?\n\r?\n/)) >= 0) {
          const frame = buffer.slice(0, end);
          buffer = buffer.slice(end).replace(/^\r?\n\r?\n/, "");
          const data = frame
            .split(/\r?\n/)
            .filter((l) => l.startsWith("data:"))
            .map((l) => l.slice(5).trimStart())
            .join("\n");
          if (!data) continue;
          const parsed = shipPulseStatusChange.safeParse(JSON.parse(data));
          if (parsed.success) onChange(parsed.data);
        }
      }
    } catch (e) {
      if (signal.aborted) return;
      console.warn(JSON.stringify({ level: "warn", msg: "ShipPulse stream disconnected", error: (e as Error).message, retryInMs: backoff }));
    }
    await new Promise((r) => setTimeout(r, backoff));
    backoff = Math.min(backoff * 2, 30_000);
  }
}

export function liveLedgerSync(baseUrl: string, timeoutMs: number): LedgerSyncApi {
  const api = (path: string) => new URL(`/api${path}`, baseUrl).toString();
  return {
    async openExceptions(max) {
      const items = [];
      for (let page = 1; items.length < max; page++) {
        const res = await getJson("ledgersync", api(`/exceptions?status=Open&pageSize=500&page=${page}`), ledgerExceptionPage, timeoutMs);
        items.push(...res.items);
        if (page * res.pageSize >= res.total) break;
      }
      return items.slice(0, max);
    },
    dashboard: () => getJson("ledgersync", api("/dashboard"), ledgerDashboard, timeoutMs),
  };
}

export function liveIntakeFlow(baseUrl: string, timeoutMs: number): IntakeFlowApi {
  const url = (path: string) => new URL(path, baseUrl).toString();
  return {
    async submitPhoto({ data, filename, contentType, sender, note }) {
      const form = new FormData();
      form.append("file", new Blob([data], { type: contentType }), filename);
      form.append("sender", sender);
      if (note) form.append("note", note);
      // OCR takes a second or two, more on a cold start: allow it longer than a plain read.
      const res = await send("intakeflow", url("/intake/photo"), { method: "POST", body: form }, Math.max(timeoutMs, 30_000), [413, 415, 422]);
      if (res.status === 413) throw new HttpError(413, "The photo is too large", undefined, "photo_too_large");
      if (res.status === 415) throw new HttpError(415, "Send a JPEG, PNG or WebP photo", undefined, "unsupported_photo");
      if (res.status === 422) {
        const detail = ((await res.json().catch(() => ({}))) as { detail?: string }).detail;
        throw new HttpError(422, detail ?? "The photo could not be read", undefined, "unreadable_photo");
      }
      return parseTicket(await res.json());
    },
    ticket: (id) => getJson("intakeflow", url(`/tickets/${encodeURIComponent(id)}`), intakeTicket, timeoutMs),
  };
}

function parseTicket(body: unknown) {
  const parsed = intakeTicket.safeParse(body);
  if (!parsed.success) throw new UpstreamError("intakeflow", "contract", "intakeflow response broke its contract");
  return parsed.data;
}
