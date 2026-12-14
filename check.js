import fs from "node:fs";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";
export function setup() {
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
if (process.argv[1] && pathToFileURL(process.argv[1]).href === import.meta.url)
  diagnostics();
