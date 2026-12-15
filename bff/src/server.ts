import { createApp } from "./app.js";
import { loadConfig } from "./config.js";
import { PortalDb } from "./db.js";
import { ExpoPushNotifier, RecordingNotifier } from "./field/push.js";
import { FieldService } from "./field/service.js";
import { FieldStore } from "./field/store.js";
import { Portal } from "./portal.js";
import { demoUpstreams } from "./upstream/demo.js";
import { liveIntakeFlow, liveLedgerSync, liveShipPulse } from "./upstream/live.js";

const config = loadConfig();
const db = new PortalDb(config.DB_PATH);
db.seedDemoUsers();
const fieldStore = new FieldStore(db.connection);
fieldStore.seedDemoStaff();

const demo = config.DATA_SOURCE === "demo" ? demoUpstreams({ tickMs: config.DEMO_TICK_MS }) : undefined;
const intakeFlow = liveIntakeFlow(config.INTAKEFLOW_URL, config.UPSTREAM_TIMEOUT_MS);
const upstreams = demo
  ? { ...demo, ...(config.DEMO_INTAKEFLOW === "live" ? { intakeFlow } : {}) }
  : {
      shipPulse: liveShipPulse(config.SHIPPULSE_URL, config.UPSTREAM_TIMEOUT_MS),
      ledgerSync: liveLedgerSync(config.LEDGERSYNC_URL, config.UPSTREAM_TIMEOUT_MS),
      intakeFlow,
    };
const portal = new Portal(upstreams);

const DEMO_CUSTOMERS = ["CUST-00001", "CUST-00002", "CUST-00003", "CUST-00004"];
const fieldService = new FieldService(fieldStore, upstreams, {
  customerName: (id) => db.companyFor(id) ?? `Customer ${id}`,
  notifier: config.PUSH === "expo" ? new ExpoPushNotifier() : new RecordingNotifier(),
  ...(demo ? { onAssigned: demo.reserve } : {}),
});

// The demo driver starts the day with a route. Existing assignments are kept across restarts (file DB).
if (fieldStore.assignments("f-marco").length === 0) {
  fieldService
    .dispatch("f-marco", DEMO_CUSTOMERS)
    .then((t) => console.log(JSON.stringify({ level: "info", msg: "demo route dispatched", stops: t.length })))
    .catch((e) => console.warn(JSON.stringify({ level: "warn", msg: "could not dispatch the demo route", error: (e as Error).message })));
} else if (demo) {
  demo.reserve(fieldStore.assignments("f-marco").map((a) => a.shipmentId));
}

const app = createApp({
  db,
  portal,
  secret: config.BFF_JWT_SECRET,
  dataSource: config.DATA_SOURCE,
  field: { store: fieldStore, service: fieldService, secret: config.MOBILE_JWT_SECRET, defaultCustomers: DEMO_CUSTOMERS },
});
const server = app.listen(config.PORT, () => {
  console.log(JSON.stringify({ level: "info", msg: `ClientHub BFF on :${config.PORT}`, dataSource: config.DATA_SOURCE }));
});

for (const signal of ["SIGINT", "SIGTERM"] as const) {
  process.on(signal, () => {
    portal.close();
    demo?.stop();
    server.close(() => {
      db.close();
      process.exit(0);
    });
    server.closeAllConnections();
  });
}
