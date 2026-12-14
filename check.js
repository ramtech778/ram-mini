import { config } from "dotenv";
import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
export const lightMode = () => process.env.LIGHT_MODE === "true";
export function setup() {
  if (lightMode()) return;
  process.env.PATH =
    process.cwd() +
    "/.venv/bin:" +
    process.cwd() +
    "/node_modules/ffmpeg-static:" +
    process.env.PATH;
}
export function diagnostics() {
  setup();
  console.info(
    "RAM MINI BOT",
    process.version,
    "Free disk MiB",
    Math.floor(free() / 1048576),
  );
  for (const file of ["menu", "alive"])
    console.info(
      file,
      fs.existsSync("media/" + file + ".mp4")
        ? "MP4 ready"
        : "missing • using text",
    );
  if (lightMode()) {
    const status = (key) => {
      const value = process.env[key];
      if (!value) return "unset";
      try {
        const u = new URL(value);
        if (u.protocol === "https:" && !u.username && !u.password)
          return "configured";
      } catch {}
      return "invalid";
    };
    console.info(
      "Light mode • primary",
      status("DOWNLOAD_API"),
      "• backup",
      status("BACKUP_DOWNLOAD_API"),
    );
    return;
  }
  for (const tool of ["ffmpeg", "yt-dlp"]) {
    const run = (name, args) =>
      spawnSync(name, args, { encoding: "utf8", timeout: 120000 });
    const probe = () =>
      run(tool, [tool === "ffmpeg" ? "-version" : "--version"]);
    let r = probe();
    if (r.status !== 0 && process.env.AUTO_INSTALL === "true") {
      console.info("Installing", tool);
      if (tool === "ffmpeg")
        run("npm", [
          "install",
          "--no-save",
          "--package-lock=false",
          "ffmpeg-static@5",
        ]);
      else if (run("python3", ["-m", "venv", ".venv"]).status === 0)
        run(".venv/bin/python", [
          "-m",
          "pip",
          "install",
          "-U",
          "yt-dlp[default]",
        ]);
      r = probe();
    }
    console.info(
      tool,
      r.status === 0 ? r.stdout.split("\n")[0] : "unavailable • see README",
    );
  }
}
export function free() {
  const d = fs.statfsSync(".");
  return d.bavail * d.bsize;
}
if (
  process.argv[1] &&
  pathToFileURL(process.argv[1]).href === import.meta.url
) {
  config();
  diagnostics();
}
