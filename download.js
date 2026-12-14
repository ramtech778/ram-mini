import fs from "node:fs";
import os from "node:os";
import { spawn } from "node:child_process";
import { pipeline } from "node:stream/promises";
import { Transform } from "node:stream";
import { getVideoMetadata } from "@whiskeysockets/baileys";
import { free, lightMode } from "./check.js";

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
export const limit =
  Number(process.env.MAX_FILE_MB || (lightMode() ? 32 : 64)) * MiB;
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
  const light = lightMode();
  return (
    available > (light ? 48 : 256) * MiB &&
    free() > (light ? 64 : 256) * MiB + 3 * limit
  );
}
let tail = Promise.resolve(),
  count = 0;
const pending = new Set();
export async function queue(key, reply, job) {
  if (count >= (lightMode() ? 3 : 10) || pending.has(key))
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
  return size;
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
  if (r.status !== 200 || Number(r.headers.get("content-length")) > limit) {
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
export async function download(cmd, arg, dir, reply, send) {
  const adult = ["xnxx", "xvideo", "jilhub", "anyxxx"].includes(cmd);
  if (adult) {
    if (!arg) return reply("⚠ Send a search name or a direct HTTPS URL.");
    const api = process.env.DOWNLOAD_API || process.env.xnxx_downlode_api;
    if (!api || new URL(api).protocol !== "https:")
      return reply(
        "⚠ Configure DOWNLOAD_API or xnxx_downlode_api with an authorized HTTPS provider.",
      );
    let url;
    try {
      const candidate = new URL(arg);
      if (
        candidate.protocol !== "https:" ||
        candidate.username ||
        candidate.password ||
        candidate.port
      )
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
      body: JSON.stringify({
        url,
        query: url ? undefined : arg,
        format: "mp4",
        maxBytes: limit,
      }),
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
  let local = false;
  if (!lightMode())
    try {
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
      local = true;
    } catch {
      // Fall through to the configured providers after a local failure.
    }
  if (!local) {
    const result = await fromProviders(
      {
        url,
        query: url ? undefined : arg,
        format,
        quality: "auto",
        maxBytes: limit,
      },
      file,
      reply,
    );
    if (!result)
      return reply(
        "⚠ Download unavailable. Check provider configuration or try later.",
      );
    name = result.name;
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

async function verifyMedia(file, format) {
  if (format === "mp4") {
    const meta = await getVideoMetadata(file);
    if (!meta?.width || !meta.height) throw Error("Missing video track");
  }
  if (format === "mp3") {
    const handle = await fs.promises.open(file, "r");
    try {
      const header = Buffer.alloc(10);
      const { bytesRead } = await handle.read(header, 0, 10, 0);
      if (
        bytesRead < 10 ||
        (header.toString("ascii", 0, 3) !== "ID3" &&
          !(header[0] === 255 && (header[1] & 0xe6) === 0xe2))
      )
        throw Error("Invalid audio header");
    } finally {
      await handle.close();
    }
  }
}

async function fromProviders(request, file, reply) {
  const providers = [
    [process.env.DOWNLOAD_API, process.env.DOWNLOAD_KEY],
    [process.env.BACKUP_DOWNLOAD_API, process.env.BACKUP_DOWNLOAD_KEY],
  ];
  const expected = {
    file: "application/octet-stream",
    mp3: "audio/mpeg",
    mp4: "video/mp4",
  }[request.format];
  for (const [index, [api, key]] of providers.entries()) {
    if (!api) continue;
    try {
      const endpoint = new URL(api);
      if (
        endpoint.protocol !== "https:" ||
        endpoint.username ||
        endpoint.password
      )
        continue;
      if (index) await reply("↻ Trying backup provider…").catch(() => {});
      fs.rmSync(file, { force: true });
      const r = await get(endpoint.href, {
        method: "POST",
        headers: {
          "content-type": "application/json",
          accept: expected,
          "accept-encoding": "identity",
          ...(key ? { authorization: "Bearer " + key } : {}),
        },
        body: JSON.stringify(request),
      });
      return await saveResponse(r, file, request.format, expected);
    } catch {
      fs.rmSync(file, { force: true });
      console.warn(
        index ? "Backup download failed" : "Primary download failed",
      );
    }
  }

  if (
    process.env.KNIGHTBOT_API_KEY &&
    request.format !== "file" &&
    (request.url || request.format === "mp3")
  ) {
    try {
      await reply("↻ Trying KnightBot backup…").catch(() => {});
      fs.rmSync(file, { force: true });
      const r = await knightDownload(
        request.url,
        request.query,
        request.format === "mp3",
        false,
      );
      return await saveResponse(r, file, request.format, expected);
    } catch {
      fs.rmSync(file, { force: true });
      console.warn("KnightBot backup failed");
    }
  }
}
async function saveResponse(r, file, format, expected) {
  const length = r.headers.get("content-length");
  const type = r.headers
    .get("content-type")
    ?.split(";")[0]
    .trim()
    .toLowerCase();
  if (type !== expected || (length !== null && !/^[1-9]\d*$/.test(length))) {
    await r.body?.cancel();
    throw Error("Invalid media response");
  }
  const size = await streamTo(r.body, file);
  if (length !== null && Number(length) !== size)
    throw Error("Incomplete response");
  await verifyMedia(file, format);
  const filename = r.headers
    .get("content-disposition")
    ?.match(/filename="?([^";]+)/i)?.[1];
  return {
    name:
      filename
        ?.replace(/[^a-zA-Z0-9_. -]/g, "_")
        .replace(/^\.+/, "")
        .slice(0, 120) || "download",
  };
}

async function knightDownload(url, arg, audio, doc) {
  if (doc || (!url && !audio)) throw Error("KnightBot route unavailable");
  const key = process.env.KNIGHTBOT_API_KEY;
  if (!key) throw Error("KnightBot key missing");
  const youtube =
    url && /(^|\.)(youtube\.com|youtu\.be)$/.test(new URL(url).hostname);
  const route = !url
    ? "/api/ytmp3"
    : youtube
      ? audio
        ? "/api/download/ytaudio"
        : "/api/download/ytmp4"
      : "/api/download";
  const endpoint = new URL(route, "https://knightbotapi.stream");
  if (url) endpoint.searchParams.set("url", url);
  else endpoint.searchParams.set("query", arg);
  if (youtube) endpoint.searchParams.set("format", audio ? "128kbps" : "480p");
  else if (url) endpoint.searchParams.set("type", audio ? "mp3" : "mp4");
  const r = await get(endpoint, { headers: { "X-API-Key": key } });
  let json = "";
  for await (const chunk of r.body) {
    json += Buffer.from(chunk).toString();
    if (json.length > 262144) throw Error("Oversized API response");
  }
  const data = JSON.parse(json);
  if (data.success !== true || typeof data.result?.download !== "string")
    throw Error("Invalid KnightBot response");
  const media = new URL(data.result.download);
  if (media.origin !== endpoint.origin || media.username || media.password)
    throw Error("Untrusted media URL");
  return get(media);
}
