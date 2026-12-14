import "dotenv/config";
import { fork } from "node:child_process";
import { diagnostics, lightMode } from "./check.js";
diagnostics();
let pairNumber = process.env.PAIR_NUMBER,
  worker,
  stopping = false,
  failures = 0;
function launch() {
  const start = Date.now();
  worker = fork("./index.js", [], {
    ...(lightMode()
      ? { execArgv: ["--max-old-space-size=96", "--max-semi-space-size=2"] }
      : {}),
    env: { ...process.env, PAIR_NUMBER: pairNumber },
    stdio: ["inherit", "inherit", "inherit", "ipc"],
  });
  let last = start;
  worker.on("message", (m) => {
    last = Date.now();
    if (m?.number) pairNumber = m.number;
  });
  const watchdog = setInterval(() => {
    if (Date.now() - last > 90000) worker.kill("SIGKILL");
  }, 15000);
  worker.once("exit", (code) => {
    clearInterval(watchdog);
    if (stopping || code === 0 || code === 2) {
      process.exitCode = code || 0;
      return;
    }
    if (Date.now() - start > 300000 || code === 75) failures = 0;
    if (++failures > 7) {
      console.error("Repeated failures • inspect logs before restarting");
      process.exitCode = 2;
      return;
    }
    const delay = code === 75 ? 1 : Math.min(60, 2 ** failures);
    console.warn("Worker stopped", code, "restart in seconds", delay);
    setTimeout(launch, delay * 1000);
  });
}
for (const signal of ["SIGTERM", "SIGINT"])
  process.on(signal, () => {
    stopping = true;
    worker.kill(signal);
  });
launch();
