import { createHash } from "node:crypto";
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { fileURLToPath } from "node:url";
import fs from "node:fs";
import { setTimeout as wait } from "node:timers/promises";
import { getVideoMetadata } from "@whiskeysockets/baileys";
import { free, lightMode } from "./check.js";
import { queue, run, streamTo, limit, timeout } from "./download.js";

// These exact Library of Congress editions carry the Public Domain Mark.
export const classics = [
  {
    title: "The Morning Alarm",
    year: 1896,
    archive: "loc-film-00694248-the-morning-alarm",
    file: "00183938.ia.mp4",
    bytes: 2725498,
    sha256: "1782e79c6c288dd8c80a164427bd3f0e552ba3767ac50f7fb0dc599d1bd63608",
  },
  {
    title: "Newark Athlete No. 1",
    year: 1891,
    archive: "loc-film-00694134-newark-athlete-no-1",
    file: "00047558.ia.mp4",
    bytes: 2582570,
    sha256: "e7c996d1f56419368d67573dd32f381d157ae5d1845c3272f3780d403e0ab008",
  },
].map((x) => ({
  ...x,
  height: 480,
  url: "https://archive.org/download/" + x.archive + "/" + x.file,
}));

export function rights(key) {
  if (process.env.ENABLE_AUTHORIZED_MEDIA !== "true") return {};
  const path = process.env.MOVIE_RIGHTS_FILE || "movie-rights.json";
  if (!fs.existsSync(path)) return {};
  try {
    const entry = JSON.parse(fs.readFileSync(path, "utf8"))[key];
    if (
      entry?.authorized === true &&
      typeof entry.rights === "string" &&
      entry.rights.trim() &&
      (!entry.expires || Date.parse(entry.expires) > Date.now())
    )
      return entry;
  } catch {
    console.warn("Invalid movie rights catalog");
  }
  return {};
}
function safe(raw) {
  const u = new URL(raw);
  if (u.protocol !== "https:" || u.username || u.password || u.port)
    throw Error("Unsafe URL");
  return u;
}
async function resolveBox(entry, title, season, episode) {
  const { stdout } = await promisify(execFile)(
    process.env.MOVIEBOX_PYTHON || "python3",
    [
      fileURLToPath(new URL("./moviebox.py", import.meta.url)),
      title,
      String(entry.subject),
      season || "1",
      episode || "",
    ],
    {
      timeout: 25000,
      maxBuffer: 256000,
      env: { PATH: process.env.PATH, LANG: "C.UTF-8" },
    },
  );
  return JSON.parse(stdout).flatMap((file) => {
    const pin = entry.files?.find(
      (p) =>
        String(p.id) === file.id &&
        p.bytes === file.bytes &&
        p.host === safe(file.url).hostname,
    );
    return pin
      ? [
          {
            url: file.url,
            bytes: file.bytes,
            height: file.height,
            sha256: pin.sha256,
          },
        ]
      : [];
  });
}
function ordered(files) {
  return files
    .filter(
      (f) =>
        f &&
        Number.isSafeInteger(f.bytes) &&
        f.bytes > 0 &&
        /^[a-f0-9]{64}$/.test(f.sha256),
    )
    .sort(
      (a, b) =>
        Number(b.bytes <= limit) - Number(a.bytes <= limit) ||
        b.height - a.height,
    );
}
async function open(file) {
  let url = safe(file.url);
  const signal = AbortSignal.timeout(timeout);
  for (let n = 0; n < 5; n++) {
    const r = await fetch(url, {
      signal,
      redirect: "manual",
      headers: { "accept-encoding": "identity" },
    });
    if (r.status === 200) return r;
    await r.body?.cancel();
    if (
      !file.archive ||
      ![301, 302, 303, 307, 308].includes(r.status) ||
      !r.headers.get("location")
    )
      break;
    url = safe(new URL(r.headers.get("location"), url));
    if (!/(^|\.)archive\.org$/.test(url.hostname)) break;
  }
  throw Error("Provider unavailable");
}
async function verify(file, path, reply) {
  const r = await open(file);
  if (
    !/^video\/mp4\b|^application\/octet-stream\b/i.test(
      r.headers.get("content-type") || "",
    ) ||
    (r.headers.has("content-length") &&
      Number(r.headers.get("content-length")) !== file.bytes)
  ) {
    await r.body?.cancel();
    throw Error("Invalid provider response");
  }
  let total = 0,
    step = 25;
  const hash = createHash("sha256");
  async function* chunks() {
    for await (const data of r.body) {
      total += data.length;
      if (total > file.bytes) throw Error("Oversized file");
      hash.update(data);
      if ((total * 100) / file.bytes >= step && step < 100) {
        if (free() < (lightMode() ? 32 : 128) * 1048576)
          throw Error("Insufficient storage");
        await reply("↓ Verifying media · " + step + "%").catch(() => {});
        step += 25;
      }
      yield data;
    }
  }
  await streamTo(chunks(), path, file.bytes);
  if (total !== file.bytes || hash.digest("hex") !== file.sha256)
    throw Error("Incomplete or corrupt media");
}
async function retry(fn) {
  try {
    return await fn();
  } catch {
    await wait(350);
    return fn();
  }
}
export async function deliver({
  entry,
  classic,
  title,
  searchTitle,
  season,
  episode,
  legacy,
  sender,
  reply,
  send,
  stream,
}) {
  const alternatives = Array.isArray(entry.alternatives)
    ? [...entry.alternatives]
    : [];
  if (classic) alternatives.push(classic);
  if (entry.provider && legacy && process.env.MEDIA_PROVIDER_URL) {
    try {
      alternatives.push({
        ...entry.provider,
        url: new URL(
          "/embed/download/" + legacy,
          safe(process.env.MEDIA_PROVIDER_URL),
        ).href,
      });
    } catch {}
  }
  const primary =
    !lightMode() &&
    entry.subject &&
    Array.isArray(entry.files) &&
    entry.files.length > 0 &&
    process.env.MOVIEBOX_ENABLED === "true";
  if (!primary && !alternatives.length) return stream();
  await queue(sender, reply, async (dir) => {
    const path = dir + "/verified.mp4";
    async function tryFiles(files, backup) {
      for (const file of ordered(files)) {
        const upload = file.bytes <= limit;
        let share = false;
        try {
          share =
            backup &&
            file.public === true &&
            !safe(file.url).search &&
            !safe(file.url).hash;
        } catch {
          continue;
        }
        if (!upload && !share) continue;
        try {
          await retry(async () => {
            fs.rmSync(path, { force: true });
            if (free() < file.bytes + (lightMode() ? 64 : 256) * 1048576)
              throw Error("Insufficient storage");
            await verify(file, path, reply);
          });
          if (lightMode()) {
            const meta = await getVideoMetadata(path);
            if (!meta?.width || !meta.height) throw Error("Invalid MP4");
          } else
            await run(
              "ffmpeg",
              [
                "-nostdin",
                "-v",
                "error",
                "-xerror",
                "-protocol_whitelist",
                "file",
                "-f",
                "mov",
                "-i",
                path,
                "-map",
                "0:v:0",
                "-map",
                "0:a?",
                "-c",
                "copy",
                "-f",
                "null",
                "-",
              ],
              dir,
              file.bytes,
            );
          await reply("✓ 100% · File verified");
          if (upload) {
            try {
              await send({
                document: { url: path },
                fileName:
                  title.replace(/[^\p{L}\p{N} ._-]/gu, "_").slice(0, 100) +
                  ".mp4",
                mimetype: "video/mp4",
                caption: title,
              });
              if (!share) return true;
            } catch {
              if (!share) continue;
            }
          }
          if (share) {
            await reply("✓ Verified download · " + title + "\n" + file.url);
            return true;
          }
        } catch {
          console.warn("Movie provider failed verification or delivery");
        }
      }
      return false;
    }
    if (primary) {
      await reply("🎬 Checking approved Movie Box edition…");
      try {
        if (
          await tryFiles(
            await retry(() =>
              resolveBox(entry, searchTitle || title, season, episode),
            ),
            false,
          )
        )
          return;
      } catch {
        console.warn("Movie Box unavailable");
      }
    }
    if (alternatives.length) {
      await reply("🎞 Checking authorized download…");
      if (
        await tryFiles(
          alternatives.map((x) => ({
            ...x,
            public: x === classic || x.public === true,
          })),
          true,
        )
      )
        return;
    }
    await stream();
  });
}
