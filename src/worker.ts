import "reflect-metadata";
import { hostname } from "node:os";
import { init, Ledger } from "./store";
import { PressService } from "./press.service";

const WORKER_NAME = process.env.WORKER_ID || `${hostname()}-${process.pid}`;
const ROLE = process.env.WORKER_ROLE || "all"; // relay | consumer | all

async function run() {
  await init();
  const ledger = new Ledger();
  const press = new PressService(ledger);

  console.log(
    JSON.stringify({
      event: "worker_started",
      worker: WORKER_NAME,
      role: ROLE,
    }),
  );

  for (;;) {
    try {
      if (ROLE === "relay" || ROLE === "all") {
        await press.relayOutboxBatch();
      }
      if (ROLE === "consumer" || ROLE === "all") {
        const processed = await press.runWorkerTick(WORKER_NAME);
        for (const item of processed) {
          console.log(
            JSON.stringify({
              worker: WORKER_NAME,
              uid: item.uid,
              offset: item.streamEntryId,
              outcome: item.outcome,
            }),
          );
        }
        await press.processPendingPermitJobsTick(WORKER_NAME);
      }
    } catch (e) {
      console.error(
        JSON.stringify({
          event: "worker_tick_error",
          worker: WORKER_NAME,
          error: (e as Error).message,
        }),
      );
    }
    await new Promise((r) => setTimeout(r, 350));
  }
}

if (require.main === module) {
  run().catch((e) => {
    console.error(e);
    process.exit(1);
  });
}
