import { lightMode } from "./check.js";
import { sendReply, forwardPost } from "./channel.js";
import {
  downloadMediaMessage,
  normalizeMessageContent,
  jidNormalizedUser,
} from "@whiskeysockets/baileys";
import { parsePhoneNumberFromString } from "libphonenumber-js/max";
import { setTimeout as sleep } from "node:timers/promises";
import fs from "node:fs";
import os from "node:os";
import pino from "pino";
import { queue, download, detect, streamTo, run } from "./download.js";
import { movieCommand, movieCommands } from "./movies.js";
const log = pino({ level: "silent" });
export function phone(value = "") {
  const n = value.trim().replace(/^\+/, "");
  if (!/^[1-9]\d{6,14}$/.test(n)) return;
  const parsed = parsePhoneNumberFromString("+" + n);
  if (parsed?.isValid() && parsed.number === "+" + n) return n;
}
export const cfg = {
  prefix: ".",
  mode: "private",
  ...JSON.parse(
    fs.existsSync("settings.json")
      ? fs.readFileSync("settings.json", "utf8")
      : "{}",
  ),
};
function save() {
  fs.writeFileSync("settings.json.tmp", JSON.stringify(cfg), { mode: 0o600 });
  fs.renameSync("settings.json.tmp", "settings.json");
}
const brand = "𝗦𝗮𝗻𝗷𝗼𝘆 𝗧𝗲𝗰𝗵𝗫 ⚡";
const groups = {
  "◈ System": "menu help alive ping uptime runtime system",
  "♫ Music & video":
    "play song lyrics video searchvideo ytmp3 ytmp4 ig fb tiktok twitter mediafire",
  "🎬 Movies & Anime": "movie tv anime animemovie episode",
  "⌕ Tools":
    "ytsearch google github weather translate qr shorturl sticker toimg tomp3",
  "♟ Group": "add kick promote demote group tagall hidetag",
  "⚙ Automation · on/off":
    "welcome goodbye antispam antilink autoreact autostatus autoread autotyping",
  "◆ Owner":
    "block unblock public private restart setmenu setalive setprefix setname adultgroup channel",
  "🔞 Adult · opt-in": "xnxx xvideo jilhub anyxxx",
};
const [, downloads, , , admins, toggles, controls] = Object.values(groups).map(
  (s) => s.split(" "),
);
export function menu() {
  return [
    "*RAM MINI BOT*",
    brand,
    ...Object.entries(groups).map(([title, list]) =>
      title.startsWith("🎬")
        ? [
            "*🎬 Cinema & Anime*",
            ...[
              "movie Title",
              "tv Series | Season | Episode",
              "anime Title | Episode",
              "animemovie Title",
              "episode TMDB_ID Season Episode",
            ].map((line) => cfg.prefix + line),
          ].join("\n")
        : "*" +
          title +
          "*\n" +
          list
            .split(" ")
            .map((s) => cfg.prefix + s)
            .join("  "),
    ),
    "*⚠ 18+ AGE NOTICE*",
    "Adult commands are visible in the menu for transparency, but are never automatic. Adults only; private chat only; no explicit content in groups.",
    "Only request media you have permission to save.",
  ].join("\n\n");
}
const mb = (n) => (n / 1048576).toFixed(1) + " MB";
async function status(ping) {
  const read = (p) => {
    try {
      return Number(fs.readFileSync("/sys/fs/cgroup/" + p, "utf8"));
    } catch {
      return 0;
    }
  };
  const lim = read("memory.max") || read("memory/memory.limit_in_bytes");
  const used = read("memory.current") || read("memory/memory.usage_in_bytes");
  const d = fs.statfsSync(".");
  const t = performance.now(),
    cpu = process.cpuUsage();
  await sleep(300);
  const delta = process.cpuUsage(cpu);
  return [
    "*RAM MINI BOT • ONLINE*",
    "CPU · bot " +
      ((delta.user + delta.system) / (10 * (performance.now() - t))).toFixed(
        1,
      ) +
      "% • " +
      os.availableParallelism() +
      " visible cores",
    "Load · " + os.loadavg()[0].toFixed(2),
    "RAM · " +
      (used ? mb(used) : "unknown") +
      " / " +
      (lim > 0 && lim < 1e15 ? mb(lim) : "unknown"),
    "Process · " + mb(process.memoryUsage().rss),
    "Disk · " + mb(d.bavail * d.bsize) + " free / " + mb(d.blocks * d.bsize),
    "Uptime · " + Math.floor(process.uptime()) + "s",
    "Ping · " + ping + " ms",
    "Node.js · " + process.version,
    new Date().toLocaleString("en-IN", { timeZone: "Asia/Kolkata" }) + " IST",
    brand,
  ].join("\n");
}
const recent = new Map(),
  seen = new Map();
function remember(map, k, v) {
  if (map.size >= (lightMode() ? 1000 : 5000))
    map.delete(map.keys().next().value);
  map.set(k, v);
}
export function participant(meta, ...ids) {
  const keys = ids.filter(Boolean).map(jidNormalizedUser);
  return meta.participants.find((p) =>
    [p.id, p.phoneNumber, p.lid].some(
      (x) => x && keys.includes(jidNormalizedUser(x)),
    ),
  );
}
export async function handle(s, m) {
  const { key } = m,
    j = key.remoteJid;
  if (!j || !m.message || !key.id) return;
  const id = j + "|" + key.id;
  if (seen.has(id)) return;
  remember(seen, id, true);
  if (j === "status@broadcast") {
    if (cfg.autostatus) await s.readMessages([key]);
    return;
  }
  const msg = normalizeMessageContent(m.message);
  const body =
    msg?.conversation ||
    msg?.extendedTextMessage?.text ||
    msg?.videoMessage?.caption ||
    msg?.imageMessage?.caption ||
    msg?.documentMessage?.caption ||
    "";
  const group = j.endsWith("@g.us");
  const sender = group ? key.participant : j;
  const alt = group ? key.participantAlt : key.remoteJidAlt;
  const number = phone(process.env.OWNER_NUMBER);
  const owner =
    key.fromMe ||
    Boolean(
      number &&
      [sender, alt].some(
        (x) => x && jidNormalizedUser(x) === number + "@s.whatsapp.net",
      ),
    );
  const send = (data) => sendReply(s, j, data, { quoted: m });
  const reply = (text) => send({ text });
  const video = (name, caption) =>
    fs.existsSync("media/" + name + ".mp4")
      ? send({ video: { url: "media/" + name + ".mp4" }, caption })
      : reply(caption);
  const context =
    msg?.extendedTextMessage?.contextInfo ||
    msg?.videoMessage?.contextInfo ||
    msg?.imageMessage?.contextInfo ||
    msg?.documentMessage?.contextInfo;
  const source = context?.quotedMessage
    ? {
        key: {
          remoteJid: j,
          id: context.stanzaId,
          participant: context.participant,
        },
        message: normalizeMessageContent(context.quotedMessage),
      }
    : { ...m, message: msg };
  const receive = () =>
    downloadMediaMessage(
      source,
      "stream",
      {},
      { logger: log, reuploadRequest: s.updateMediaMessage },
    );
  const rateKey = j + "|" + sender;
  if (group && !owner && (cfg.antilink || cfg.antispam)) {
    const now = Date.now(),
      times = (recent.get(rateKey) || []).filter((t) => now - t < 10000);
    times.push(now);
    remember(recent, rateKey, times.slice(-7));
    if (
      (cfg.antilink && /chat\.whatsapp\.com\//i.test(body)) ||
      (cfg.antispam && times.length > 6)
    ) {
      const meta = await s.groupMetadata(j);
      const actor = participant(meta, sender, alt);
      if (
        actor &&
        !actor.admin &&
        participant(meta, s.user.id, s.user.lid)?.admin
      ) {
        await s.sendMessage(j, { delete: key });
        return;
      }
    }
  }
  const isMovie =
    body.startsWith(cfg.prefix) &&
    movieCommands.includes(
      body.slice(cfg.prefix.length).trim().split(/\s+/)[0].toLowerCase(),
    );
  if (
    cfg.mode !== "public" &&
    !owner &&
    !(isMovie && process.env.MOVIES_PUBLIC !== "false")
  )
    return;
  if (cfg.autoread && !key.fromMe) await s.readMessages([key]).catch(() => {});
  const explicit = body.startsWith(cfg.prefix);
  const auto = !explicit && !key.fromMe && detect(body);
  if (!explicit && !auto) return;
  const [raw, ...args] = auto
    ? ["video", auto]
    : body.slice(cfg.prefix.length).trim().split(/\s+/);
  const cmd = raw.toLowerCase(),
    arg = args.join(" ");
  if ([...controls, ...admins, ...toggles].includes(cmd) && !owner)
    return reply("⚠ Owner only.");
  if (cfg.autoreact)
    await s.sendMessage(j, { react: { text: "⚡", key } }).catch(() => {});
  if (cfg.autotyping)
    await s.sendPresenceUpdate("composing", j).catch(() => {});
  try {
    if (toggles.includes(cmd)) {
      if (["on", "off"].includes(arg)) {
        cfg[cmd] = arg === "on";
        save();
      }
      return await reply("✓ " + cmd + " · " + (cfg[cmd] ? "on" : "off"));
    }
    if (admins.includes(cmd)) {
      if (!group) return await reply("⚠ Group chat required.");
      const meta = await s.groupMetadata(j);
      const bot = participant(meta, s.user.id, s.user.lid);
      if (
        !bot?.admin ||
        (!key.fromMe && !participant(meta, sender, alt)?.admin)
      )
        return await reply("⚠ Both owner and bot must be group admins.");
      const ids = context?.mentionedJid?.length
        ? context.mentionedJid
        : context?.participant
          ? [context.participant]
          : [];
      if (["tagall", "hidetag"].includes(cmd)) {
        const mentions = meta.participants.map((p) => p.id);
        return await send({
          text:
            (arg || "Group announcement") +
            (cmd === "tagall"
              ? "\n" + mentions.map((x) => "@" + x.split("@")[0]).join(" ")
              : ""),
          mentions,
        });
      }
      if (cmd === "group") {
        if (!["open", "close"].includes(arg))
          return await reply("⚠ Use group open or group close.");
        await s.groupSettingUpdate(
          j,
          arg === "close" ? "announcement" : "not_announcement",
        );
      } else {
        if (cmd === "add") {
          if (!phone(arg))
            return await reply("⚠ Include country code and digits.");
          ids.splice(0, ids.length, phone(arg) + "@s.whatsapp.net");
        }
        if (!ids.length) return await reply("⚠ Mention or reply to a member.");
        const result = await s.groupParticipantsUpdate(
          j,
          ids,
          cmd === "kick" ? "remove" : cmd,
        );
        if (!result.length || result.some((r) => Number(r.status) !== 200))
          return await reply(
            "⚠ Some changes were refused. Check privacy and permissions.",
          );
      }
      return await reply("✓ Group updated.");
    }
    if (cmd === "adultgroup") {
      if (!["on", "off"].includes(arg))
        return await reply(
          "⚠ Use .adultgroup on or .adultgroup off. This is an owner-only explicit opt-in.",
        );
      cfg.adultGroups = arg === "on";
      save();
      return await reply(
        "✓ Adult group use · " + (cfg.adultGroups ? "on" : "off"),
      );
    }
    if (["xnxx", "xvideo", "jilhub", "anyxxx"].includes(cmd)) {
      const groupsAllowed =
        cfg.adultGroups ?? process.env.ADULT_DOWNLOADS_ALLOW_GROUPS === "true";
      if (group && !groupsAllowed)
        return await reply("⚠ 18+ commands are private-chat only by default.");
      if (!owner && process.env.ADULT_DOWNLOADS_ALLOW_OTHER_USERS !== "true")
        return await reply(
          "⚠ Adult commands are owner-only unless explicitly enabled.",
        );
      if (process.env.ADULT_DOWNLOADS_ENABLED !== "true")
        return await reply(
          "⚠ Adult downloader is disabled. Set ADULT_DOWNLOADS_ENABLED=true after configuring an authorized provider.",
        );
      return await queue(sender, reply, (dir) =>
        download(cmd, arg, dir, reply, send),
      );
    }
    if (movieCommands.includes(cmd))
      return await movieCommand(cmd, arg, reply, send, sender);
    if (cmd === "searchvideo") {
      if (!arg.trim())
        return await reply("Usage: " + cfg.prefix + "searchvideo TITLE");
      return await queue(sender, reply, (dir) =>
        download("video", arg, dir, reply, send),
      );
    }
    if (downloads.includes(cmd) && cmd !== "lyrics")
      return await queue(sender, reply, (dir) =>
        download(cmd, arg, dir, reply, send),
      );
    switch (cmd) {
      case "lyrics": {
        if (!arg) return await reply("⚠ Enter song title and artist.");
        const res = await fetch(
          "https://lrclib.net/api/search?q=" + encodeURIComponent(arg),
          { signal: AbortSignal.timeout(12000) },
        );
        if (!res.ok) throw Error();
        const track = (await res.json()).find((x) => x.plainLyrics);
        await reply(
          track
            ? track.trackName +
                " • " +
                track.artistName +
                "\n\n" +
                track.plainLyrics.slice(0, 60000)
            : "⚠ Lyrics unavailable.",
        );
        break;
      }
      case "weather": {
        if (!arg) throw Error("Enter city");
        const res = await fetch(
          "https://wttr.in/" + encodeURIComponent(arg) + "?format=3",
          { signal: AbortSignal.timeout(10000) },
        );
        if (!res.ok) throw Error("Weather unavailable");
        await reply(await res.text());
        break;
      }
      case "shorturl": {
        const u = new URL(arg);
        if (!["https:", "http:"].includes(u.protocol))
          throw Error("HTTP URL required");
        const res = await fetch(
          "https://tinyurl.com/api-create.php?url=" +
            encodeURIComponent(u.href),
          { signal: AbortSignal.timeout(10000) },
        );
        if (!res.ok) throw Error("Shortener unavailable");
        await reply(await res.text());
        break;
      }
      case "qr": {
        if (!arg || arg.length > 500)
          throw Error("Enter text up to 500 characters");
        const QR = (await import("qrcode")).default;
        await send({ image: await QR.toBuffer(arg) });
        break;
      }
      case "translate": {
        const [lang, ...words] = args;
        if (!/^[a-z]{2}$/.test(lang) || !words.length)
          throw Error("Usage: .translate en text");
        const res = await fetch(
          "https://api.mymemory.translated.net/get?q=" +
            encodeURIComponent(words.join(" ")) +
            "&langpair=bn%7C" +
            lang,
          { signal: AbortSignal.timeout(10000) },
        );
        const data = await res.json();
        await reply(data.responseData?.translatedText || "Unavailable");
        break;
      }
      case "sticker":
      case "toimg":
      case "tomp3": {
        if (lightMode())
          return await reply(
            "⚠ Local conversion is unavailable in light mode.",
          );
        await queue(sender, reply, async (dir) => {
          const input = dir + "/input";
          await streamTo(await receive(), input, 20 * 1048576);
          const out =
            dir +
            (cmd === "sticker"
              ? "/out.webp"
              : cmd === "toimg"
                ? "/out.png"
                : "/out.mp3");
          await run(
            "ffmpeg",
            [
              "-nostdin",
              "-format_whitelist",
              "mov,mp4,m4a,3gp,3g2,mj2,matroska,webm,mp3,ogg,wav,aac,image2,image2pipe,jpeg_pipe,png_pipe,webp_pipe",
              "-protocol_whitelist",
              "file,pipe",
              "-threads",
              "1",
              "-i",
              input,
              ...(cmd === "sticker"
                ? [
                    "-t",
                    "6",
                    "-vf",
                    "fps=12,scale=512:512:force_original_aspect_ratio=decrease",
                    "-an",
                  ]
                : cmd === "toimg"
                  ? ["-frames:v", "1"]
                  : ["-vn"]),
              out,
            ],
            dir,
          );
          await send(
            cmd === "sticker"
              ? { sticker: { url: out } }
              : cmd === "toimg"
                ? { image: { url: out } }
                : { audio: { url: out }, mimetype: "audio/mpeg" },
          );
        });
        break;
      }
      case "channel":
        return await forwardPost(s, j, arg, reply);
      case "menu":
      case "help":
        await video("menu", menu());
        break;
      case "alive":
      case "system":
      case "ping": {
        const t = Date.now();
        await reply("⚡ Pong");
        const ping = Date.now() - t;
        if (cmd === "ping") await reply("Send latency · " + ping + " ms");
        else if (cmd === "alive") await video("alive", await status(ping));
        else await reply(await status(ping));
        break;
      }
      case "uptime":
      case "runtime":
        await reply(Math.floor(process.uptime()) + " seconds");
        break;
      case "public":
      case "private":
        cfg.mode = cmd;
        save();
        await reply("✓ " + cmd + " mode");
        break;
      case "setprefix":
        if (!/^\S$/.test(arg))
          return await reply("⚠ Enter one prefix character.");
        cfg.prefix = arg;
        save();
        await reply("✓ Prefix updated");
        break;
      case "setname":
        if (!arg) return await reply("⚠ Enter a name.");
        await s.updateProfileName(arg);
        cfg.name = arg;
        save();
        await reply("✓ Name updated");
        break;
      case "restart":
        await reply("✓ Restarting…");
        process.exit(75);
      case "setmenu":
      case "setalive": {
        const media =
          source.message.videoMessage || source.message.documentMessage;
        if (media?.mimetype !== "video/mp4")
          return await reply("⚠ Reply to an MP4 or use a video caption.");
        await queue(sender, reply, async (dir) => {
          const file = dir + "/input";
          await streamTo(await receive(), file);
          const fd = fs.openSync(file, "r"),
            head = Buffer.alloc(12);
          try {
            fs.readSync(fd, head);
          } finally {
            fs.closeSync(fd);
          }
          if (head.toString("ascii", 4, 8) !== "ftyp") throw Error();
          fs.renameSync(file, "media/" + cmd.slice(3) + ".mp4");
          await reply("✓ Video saved.");
        });
        break;
      }
      case "google":
      case "ytsearch":
        await reply(
          (cmd === "google"
            ? "https://www.google.com/search?q="
            : "https://www.youtube.com/results?search_query=") +
            encodeURIComponent(arg),
        );
        break;
      case "github":
        await reply("https://github.com/" + encodeURIComponent(arg));
        break;
      case "block":
      case "unblock":
        if (group) return await reply("⚠ Use in a direct chat.");
        await s.updateBlockStatus(j, cmd);
        await reply("✓ Updated.");
        break;
      default:
        await reply("⚠ Unknown command. Use " + cfg.prefix + "menu");
    }
  } catch (e) {
    console.error(
      JSON.stringify({
        event: "command_failed",
        command: cmd.slice(0, 20),
        type: e.name,
        status: e.output?.statusCode,
      }),
    );
    await reply(
      "⚠ Request failed. Check input, permissions, file size and service availability.",
    );
  } finally {
    if (cfg.autotyping) await s.sendPresenceUpdate("paused", j).catch(() => {});
  }
}
