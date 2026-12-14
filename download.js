import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { free } from "./check.js";

const sites =
  "youtube.com youtu.be instagram.com facebook.com fb.watch tiktok.com twitter.com x.com mediafire.com".split(
    " ",
  );
export function link(raw) {
  try {
    const u = new URL(raw);
    if (
      !["https:", "http:"].includes(u.protocol) ||
      u.port ||
      u.username ||
      u.password
    )
      return;
    if (sites.some((h) => u.hostname === h || u.hostname.endsWith("." + h))) {
      u.protocol = "https:";
      return u.href;
    }
  } catch {}
}
export function detect(body) {
  return (body.match(/https?:\/\/[^\s<>]+/gi) || [])
    .map((x) => link(x.replace(/[),.!]+$/, "")))
    .find(Boolean);
}
const MiB = 1048576;
export const limit = Number(process.env.MAX_FILE_MB || 64) * MiB;
export const timeout = Number(process.env.DOWNLOAD_TIMEOUT_MS || 1800000);
if (
  !Number.isSafeInteger(limit) ||
  limit <= 0 ||
  !Number.isInteger(timeout) ||
  timeout < 1000 ||
  timeout > 2147483647
)
  throw Error("Invalid download configuration");
function capacity() {
  let available = os.freemem();
  try {
    const read = (n) => Number(fs.readFileSync("/sys/fs/cgroup/memory." + n));
    if (Number.isFinite(read("max")))
      available = Math.min(available, read("max") - read("current"));
  } catch {}
  const light = process.env.LIGHT_MODE === "true";
  return available > (light ? 48 : 256) * MiB && free() > (light ? 64 : 256) * MiB + 3 * limit;
}
let tail = Promise.resolve(),
  count = 0;
const pending = new Set();
export async function queue(key, reply, job) {
  if (count >= 10 || pending.has(key))
    return reply("⚠ Queue full or request already pending.");
  pending.add(key);
  const position = ++count;
  const previous = tail;
  let release;
  tail = new Promise((r) => (release = r));
  try {
    await reply("⏳ Queue position " + position).catch(() => {});
    await previous;
    if (!capacity()) return await reply("⚠ Low memory or storage. Try later.");
    const dir = fs.mkdtempSync(".work/job-");
    try {
      await job(dir);
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } finally {
    count--;
    pending.delete(key);
    release();
  }
}
export async function streamTo(stream, file, max = limit) {
  let size = 0;
  await pipeline(
    stream,
    new Transform({
      transform(chunk, enc, next) {
        size += chunk.length;
        next(size > max ? Error("Size limit") : null, chunk);
      },
    }),
    fs.createWriteStream(file, { flags: "wx", mode: 0o600 }),
  );
  if (!size) throw Error("Empty download");
}
export function run(tool, args, dir, diskBudget = 3 * limit) {
  return new Promise((resolve, reject) => {
    const child = spawn(tool, args, {
      stdio: "ignore",
      detached: true,
      env: {
        PATH: process.env.PATH,
        HOME: process.env.HOME,
        LANG: "C.UTF-8",
        PYTHONPATH: process.env.PYTHONPATH,
      },
    });
    const stop = () => {
      if (child.pid)
        try {
          process.kill(-child.pid, "SIGKILL");
        } catch {}
    };
    const timer = setTimeout(stop, timeout);
    const monitor = setInterval(() => {
      try {
        const size = fs
          .readdirSync(dir)
          .reduce((n, f) => n + fs.statSync(dir + "/" + f).size, 0);
        if (size > diskBudget || free() < 128 * MiB) stop();
      } catch {}
    }, 1000);
    child.once("error", reject);
    child.once("close", (code) => {
      clearTimeout(timer);
      clearInterval(monitor);
      code === 0 ? resolve() : reject(Error("Conversion or extraction failed"));
    });
  });
}
async function get(url, options = {}) {
  const r = await fetch(url, {
    redirect: "error",
    signal: AbortSignal.timeout(timeout),
    ...options,
  });
  if (!r.ok || Number(r.headers.get("content-length")) > limit) {
    await r.body?.cancel();
    throw Error("Provider unavailable");
  }
  return r;
}
async function mediafire(input, file) {
  const url = new URL(input);
  if (
    !/^(www\.)?mediafire\.com$/.test(url.hostname) ||
    !/^\/file\//.test(url.pathname)
  )
    throw Error("Use a MediaFire file link");
  url.hostname = "www.mediafire.com";
  const page = await get(url, { signal: AbortSignal.timeout(20000) });
  let html = "";
  for await (const chunk of page.body) {
    html += Buffer.from(chunk).toString();
    if (html.length > 2000000) throw Error("Large page");
  }
  const src = html.match(
    /https:\/\/download\d*\.mediafire\.com\/[^"'<>\s]+/i,
  )?.[0];
  if (!src) throw Error("Missing download");
  const r = await get(src.replaceAll("&amp;", "&"));
  if (r.headers.get("content-type")?.includes("text/html"))
    throw Error("Invalid file");
  await streamTo(r.body, file);
  return (
    new URL(src).pathname
      .split("/")
      .pop()
      .replace(/[^a-z0-9._-]/gi, "_")
      .slice(-120) || "file"
  );
}
async function knightDownload(url, arg, audio, doc) {
  if (doc || (!url && !audio)) throw Error("KnightBot route unavailable");
  const key = process.env.KNIGHTBOT_API_KEY;
  if (!key) throw Error("KnightBot key missing");
  const youtube = url && /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname);
  const route = !url ? "/api/ytmp3" : youtube ? (audio ? "/api/download/ytaudio" : "/api/download/ytmp4") : "/api/download";
  const endpoint = new URL(route, "https://knightbotapi.stream");
  if (url) endpoint.searchParams.set("url", url);
  else endpoint.searchParams.set("query", arg);
  if (youtube) endpoint.searchParams.set("format", audio ? "128kbps" : "480p");
  else if (url) endpoint.searchParams.set("type", audio ? "mp3" : "mp4");
  const r = await get(endpoint, {headers: {"X-API-Key": key}});
  let json = "";
  for await (const chunk of r.body) {
    json += Buffer.from(chunk).toString();
    if (json.length > 262144) throw Error("Oversized API response");
  }
  const data = JSON.parse(json);
  if (data.success !== true || typeof data.result?.download !== "string") throw Error("Invalid KnightBot response");
  const media = new URL(data.result.download);
  if (media.origin !== endpoint.origin || media.username || media.password) throw Error("Untrusted media URL");
  return get(media);
}
export async function download(cmd, arg, dir, reply, send) {
  const adult = ["xnxx", "xvideo", "jilhub", "anyxxx"].includes(cmd);
  if (adult) {
    if (!arg) return reply("⚠ Send a search name or a direct HTTPS URL.");
    const api = process.env.DOWNLOAD_API || process.env.xnxx_downlode_api;
    if (!api || new URL(api).protocol !== "https:")
      return reply("⚠ Configure DOWNLOAD_API or xnxx_downlode_api with an authorized HTTPS provider.");
    let url;
    try {
      const candidate = new URL(arg);
      if (candidate.protocol !== "https:" || candidate.username || candidate.password || candidate.port)
        throw Error();
      url = candidate.href;
    } catch {
      url = undefined;
    }
    const file = dir + "/media.mp4";
    await reply("↓ Adult provider request • Only save authorized content.");
    const r = await get(api, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        ...(process.env.DOWNLOAD_KEY
          ? { authorization: "Bearer " + process.env.DOWNLOAD_KEY }
          : {}),
      },
      body: JSON.stringify({ url, query: url ? undefined : arg, format: "mp4", maxBytes: limit }),
    });
    if (!r.headers.get("content-type")?.startsWith("video/mp4"))
      throw Error("Unexpected adult provider format");
    await streamTo(r.body, file);
    const size = fs.statSync(file).size;
    await reply("↑ Sending " + (size / MiB).toFixed(1) + " MB…");
    return send({ video: { url: file }, mimetype: "video/mp4" });
  }
  const audio = ["play", "song", "ytmp3"].includes(cmd);
  const url = link(arg);
  const doc = url && /(^|\.)mediafire\.com$/.test(new URL(url).hostname);
  if (
    !arg ||
    (!url &&
      (!["play", "song", "video", "movie"].includes(cmd) ||
        arg.includes("://"))) ||
    (cmd === "mediafire" && !doc)
  )
    return reply("⚠ Send a supported link or use .play / .video with a title.");
  const format = doc ? "file" : audio ? "mp3" : "mp4";
  const file = dir + "/media." + format;
  let name = "download";
  await reply(
    "↓ Downloading " +
      format.toUpperCase() +
      " • Only save authorized content.",
  );
  try {
    if (process.env.LIGHT_MODE === "true") throw Error("API mode");
    if (doc) name = await mediafire(url, file);
    else
      await run(
        "yt-dlp",
        [
          "--ignore-config",
          "--no-cache-dir",
          "--format-sort",
          "filesize:" + limit,
          "--postprocessor-args",
          "ffmpeg:-threads 1",
          "--no-playlist",
          "--max-filesize",
          String(limit),
          "--retries",
          "2",
          "--fragment-retries",
          "2",
          "--socket-timeout",
          "25",
          "--js-runtimes",
          "node",
          "-o",
          dir + "/media.%(ext)s",
          ...(audio
            ? ["-f", "ba/b", "-x", "--audio-format", "mp3"]
            : [
                "-f",
                "bv*[ext=mp4]+ba[ext=m4a]/b[ext=mp4]/b",
                "--merge-output-format",
                "mp4",
                "--recode-video",
                "mp4",
              ]),
          "--",
          url || "ytsearch1:" + arg,
        ],
        dir,
      );
    if (!fs.statSync(file).size) throw Error("Missing output");
  } catch (error) {
    const providers = [[process.env.DOWNLOAD_API, process.env.DOWNLOAD_KEY], [process.env.BACKUP_DOWNLOAD_API, process.env.BACKUP_DOWNLOAD_KEY]];
    let done = false;
    for (const [api, key] of providers) {
      if (!api) continue;
      try {
        if (new URL(api).protocol !== "https:") continue;
        fs.rmSync(file, { force: true });
        const r = await get(api, {
          method: "POST",
          headers: {"content-type":"application/json", ...(key ? {authorization:"Bearer " + key} : {})},
          body: JSON.stringify({url, query: url ? undefined : arg, format, maxBytes: limit}),
        });
        if (!r.headers.get("content-type")?.startsWith(doc ? "application/octet-stream" : audio ? "audio/mpeg" : "video/mp4")) {
          await r.body?.cancel();
          throw Error("Unexpected format");
        }
        await streamTo(r.body, file);
        done = true;
        break;
      } catch { fs.rmSync(file, { force: true }); }
    }
    if (!done && process.env.KNIGHTBOT_API_KEY) {
      try {
        await reply("↻ Trying KnightBot backup…");
        const r = await knightDownload(url, arg, audio, doc);
        if (!r.headers.get("content-type")?.startsWith(audio ? "audio/mpeg" : "video/mp4")) {
          await r.body?.cancel();
          throw Error("Unexpected media format");
        }
        await streamTo(r.body, file);
        done = true;
      } catch { fs.rmSync(file, {force:true}); }
    }
    if (!done) return reply("Download provider unavailable. Check API configuration.");
  }
  const size = fs.statSync(file).size;
  if (size > limit) return reply("⚠ File exceeds the configured upload limit.");
  await reply("↑ Sending " + (size / MiB).toFixed(1) + " MB…");
  await send(
    doc
      ? {
          document: { url: file },
          fileName: name,
          mimetype: "application/octet-stream",
        }
      : audio
        ? { audio: { url: file }, mimetype: "audio/mpeg" }
        : { video: { url: file }, mimetype: "video/mp4" },
  );
}
