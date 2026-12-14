import "dotenv/config";
import { sendReply, rememberPost } from "./channel.js";
import fs from "node:fs";
import { createInterface } from "node:readline";
import makeWASocket, {
  Browsers,
  DisconnectReason,
  useMultiFileAuthState,
} from "@whiskeysockets/baileys";
import pino from "pino";
import { cfg, handle, phone } from "./commands.js";
import { backup, restore, valid } from "./session.js";
import { setup, lightMode } from "./check.js";
process.umask(0o077);
setup();
const logger = pino();
function fail(event, error) {
  logger.error({ event, type: error?.name, status: error?.output?.statusCode });
}
process.on("uncaughtException", (e) => {
  fail("fatal", e);
  process.exit(1);
});
process.on("unhandledRejection", (e) => {
  fail("rejection", e);
  process.exit(1);
});
fs.mkdirSync("media", { recursive: true });
fs.mkdirSync(".work", { recursive: true });
for (const dir of fs.readdirSync(".work"))
  if (/^job-[\w-]{6}$/.test(dir))
    fs.rmSync(".work/" + dir, { recursive: true, force: true });
try {
  restore();
} catch {
  console.error(
    "Check session and backups. For revoked credentials move all session directories aside before pairing.",
  );
  process.exit(2);
}
const { state, saveCreds } = await useMultiFileAuthState("session");
let number = phone(process.env.PAIR_NUMBER);
let health = "waiting for input";
setInterval(() => {
  process.send?.("heartbeat");
}, 15000).unref();
setInterval(
  () =>
    logger.info({
      health,
      rssMiB: Math.round(process.memoryUsage().rss / 1048576),
      uptime: Math.round(process.uptime()),
    }),
  300000,
).unref();
if (!valid("session") && !number) {
  const rl = createInterface({ input: process.stdin, terminal: false });
  console.log(
    "RAM MINI BOT • Enter WhatsApp number with country code, e.g. +14155552671",
  );
  for await (const line of rl) {
    number = phone(line);
    if (number) break;
    console.warn("Invalid international number. Try again.");
  }
  rl.close();
  if (!number) {
    console.error(
      "No console input. Set PAIR_NUMBER in private environment variables.",
    );
    process.exit(2);
  }
  process.send?.({ number });
}
health = "connecting";
const s = makeWASocket({
  auth: state,
  logger: pino({ level: "silent" }),
  browser: Browsers.ubuntu("Chrome"),
  markOnlineOnConnect: false,
  syncFullHistory: false,
  ...(lightMode() ? { shouldSyncHistoryMessage: () => false } : {}),
});
let saving = Promise.resolve(),
  requested = false,
  closing = false;
s.ev.on("creds.update", () => {
  saving = saving.then(saveCreds);
});
s.ev.on("group-participants.update", async (e) => {
  if (
    (e.action === "add" && cfg.welcome) ||
    (e.action === "remove" && cfg.goodbye)
  )
    await sendReply(s, e.id, {
      text: e.action === "add" ? "Welcome!" : "Goodbye!",
    }).catch((err) => fail("greeting", err));
});
async function exit(code) {
  if (closing) return;
  closing = true;
  await saving;
  process.exit(code);
}
s.ev.on("connection.update", async ({ connection, lastDisconnect, qr }) => {
  if (connection === "close") {
    const status = lastDisconnect?.error?.output?.statusCode;
    logger.warn({ event: "disconnected", status });
    if (status === DisconnectReason.loggedOut) {
      fs.writeFileSync("session/revoked", "");
      console.error(
        "Logged out. Move session and backup folders aside to pair again.",
      );
      return exit(2);
    }
    return exit(
      [
        DisconnectReason.connectionReplaced,
        DisconnectReason.forbidden,
      ].includes(status)
        ? 2
        : 1,
    );
  }
  if (connection === "open") {
    health = "connected";
    logger.info("WhatsApp connected");
    await saving;
    backup();
  }
  if (qr && !requested && !state.creds.account && number) {
    requested = true;
    try {
      const code = await s.requestPairingCode(number);
      console.log("Private pairing code •", code);
    } catch (e) {
      fail("pairing_failed", e);
      await exit(1);
    }
  }
});
setInterval(() => {
  if (health === "connected") backup();
}, 600000).unref();
s.ev.on("messages.upsert", ({ type, messages }) => {
  for (const m of messages) {
    if (m.key?.remoteJid?.endsWith("@newsletter")) {
      try {
        rememberPost(m);
      } catch (e) {
        fail("channel_post", e);
      }
    } else if (type === "notify")
      handle(s, m).catch((e) => fail("message_failed", e));
  }
});
