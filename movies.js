import { classics, deliver, rights } from "./cinema.js";
export const movieCommands = ["movie", "tv", "episode", "anime", "animemovie"];
const idOK = (x) => /^[1-9]\d{0,9}$/.test(x);
const base = "https://api.themoviedb.org/3/";
const normalize = (s) =>
  s
    .toLowerCase()
    .replace(/[.\[\]]/g, "")
    .trim();
async function get(url, options = {}) {
  const r = await fetch(url, {
    ...options,
    redirect: "error",
    signal: AbortSignal.timeout(12000),
  });
  if (!r.ok) throw Error("Metadata provider unavailable");
  return r.json();
}
function tmdb(path) {
  if (!process.env.TMDB_TOKEN) throw Error("TMDB unavailable");
  return get(base + path, {
    headers: { Authorization: "Bearer " + process.env.TMDB_TOKEN },
  });
}
async function animeInfo(title, movie) {
  const query =
    "query($search:String,$id:Int,$format:MediaFormat){Media(search:$search,id:$id,type:ANIME,format:$format){id title{romaji english} seasonYear averageScore episodes description(asHtml:false) coverImage{large} externalLinks{type site url} streamingEpisodes{title site url}}}";
  const variables = {
    ...(idOK(title) ? { id: Number(title) } : { search: title }),
    ...(movie ? { format: "MOVIE" } : {}),
  };
  const result = await get("https://graphql.anilist.co", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ query, variables }),
  });
  return result.data?.Media;
}
async function checked(raw, domains) {
  try {
    const u = new URL(raw);
    if (
      u.protocol !== "https:" ||
      u.username ||
      u.password ||
      u.port ||
      !domains.some((d) => u.hostname === d || u.hostname.endsWith("." + d))
    )
      return;
    const r = await fetch(u, {
      redirect: "error",
      signal: AbortSignal.timeout(7000),
    });
    await r.body?.cancel();
    if (
      r.status === 200 &&
      r.headers.get("content-type")?.includes("text/html")
    )
      return u.href;
  } catch {}
}
const services = [
  "crunchyroll.com",
  "netflix.com",
  "disneyplus.com",
  "primevideo.com",
  "hulu.com",
  "hidive.com",
  "youtube.com",
  "bilibili.tv",
  "tubitv.com",
  "apple.com",
];
async function streaming(kind, item, season, episode, reply) {
  const none = "No verified download or official streaming option found.";
  if (kind === "anime") {
    const links = [
      ...(item.streamingEpisodes || []).filter(
        (e) =>
          episode &&
          new RegExp("\\bEpisode\\s+0*" + episode + "\\b", "i").test(e.title),
      ),
      ...(item.externalLinks || []).filter((e) => e.type === "STREAMING"),
    ];
    const options = await Promise.all(
      links.slice(0, 4).map(async (e) => {
        const url = await checked(e.url, services);
        return url && e.site + " · " + url;
      }),
    );
    const valid = options.filter(Boolean);
    return reply(
      valid.length
        ? "Official streaming • check local availability\n" + valid.join("\n")
        : none,
    );
  }
  const region = (process.env.WATCH_REGION || "IN").toUpperCase();
  try {
    const path =
      kind +
      "/" +
      item.id +
      (season ? "/season/" + season : "") +
      "/watch/providers";
    const data = (await tmdb(path)).results?.[region];
    const names = [
      ...new Set(
        ["flatrate", "free", "ads", "rent", "buy"]
          .flatMap((k) => (data?.[k] || []).map((x) => x.provider_name))
          .filter(Boolean),
      ),
    ];
    if (names.length) {
      const url = await checked(data.link, ["themoviedb.org"]);
      return reply(
        [
          "Official viewing options • " +
            region +
            (season ? " • Season " + season : ""),
          names.join(" · "),
          url,
          "Availability via JustWatch",
        ]
          .filter(Boolean)
          .join("\n"),
      );
    }
  } catch {}
  return reply(none);
}
export async function movieCommand(cmd, arg, reply, send, sender) {
  const usage =
    "Use .movie Title, .tv Series | Season | Episode, .anime Title | Episode, .animemovie Title or .episode TMDB_ID Season Episode";
  const [title, ...nums] = arg
    .trim()
    .split(cmd === "episode" ? /\s+/ : /\|/)
    .map((x) => x.trim());
  const kind = ["tv", "episode"].includes(cmd)
    ? "tv"
    : cmd.startsWith("anime")
      ? "anime"
      : "movie";
  if (
    !title ||
    title.length > 180 ||
    nums.some((n) => !idOK(n)) ||
    (cmd === "episode" && (!idOK(title) || nums.length !== 2)) ||
    (kind === "tv"
      ? ![0, 2].includes(nums.length)
      : nums.length > (cmd === "anime" ? 1 : 0))
  )
    return reply(usage);
  const season = kind === "tv" ? nums[0] : undefined;
  const episode = nums.at(-1);
  const classic =
    kind === "movie" &&
    classics.find((x) => normalize(x.title) === normalize(title));
  let item;
  if (classic) item = classic;
  else
    try {
      if (kind === "anime") item = await animeInfo(title, cmd === "animemovie");
      else if (idOK(title)) item = await tmdb(kind + "/" + title);
      else {
        const { results } = await tmdb(
          "search/" +
            kind +
            "?include_adult=false&query=" +
            encodeURIComponent(title),
        );
        item =
          results?.find(
            (x) => normalize(x.title || x.name || "") === normalize(title),
          ) || results?.[0];
      }
    } catch {
      if (idOK(title) && rights([kind, title, ...nums].join(":")).authorized)
        item = { id: title, name: kind + " " + title };
      else
        return reply(
          "⚠ Title lookup unavailable. Try again later or use an approved catalog ID.",
        );
    }
  if (!item || (!classic && !idOK(String(item.id))))
    return reply("Title not found.");
  if (item.episodes && Number(episode) > item.episodes)
    return reply("Episode exceeds known count.");
  const name =
    kind === "anime"
      ? item.title?.english || item.title?.romaji || item.name
      : item.title || item.name;
  const label =
    name + (season ? " • S" + season : "") + (episode ? " • E" + episode : "");
  const year =
    classic?.year ||
    item.seasonYear ||
    (item.release_date || item.first_air_date || "").slice(0, 4);
  const score = kind === "anime" ? item.averageScore : item.vote_average;
  const caption = [
    "*" + label + "*",
    classic
      ? "Public domain • Library of Congress"
      : (kind === "anime" ? "AniList" : "TMDB") + " ID " + item.id,
    year,
    score != null && "Rating " + score + (kind === "anime" ? "/100" : "/10"),
    item.episodes && "Episodes " + item.episodes,
    (item.description || item.overview || "")
      .replace(/<[^>]*>|https?:\/\/\S+/gi, "")
      .slice(0, 480),
  ]
    .filter(Boolean)
    .join("\n");
  const poster =
    kind === "anime"
      ? item.coverImage?.large
      : item.poster_path &&
        "https://image.tmdb.org/t/p/w500" + item.poster_path;
  if (poster && /^https:\/\/(image\.tmdb\.org|s4\.anilist\.co)\//.test(poster))
    await send({ image: { url: poster }, caption }).catch(() => reply(caption));
  else await reply(caption);
  if (!episode && (kind === "tv" || cmd === "anime"))
    return reply(
      "Use ." +
        kind +
        " " +
        item.id +
        (kind === "tv" ? " | SEASON" : "") +
        " | EPISODE",
    );
  const key = classic
    ? "archive:" + classic.archive
    : [kind, item.id, ...nums].join(":");
  await deliver({
    entry: rights(key),
    classic,
    title: label,
    searchTitle: name,
    season,
    episode,
    legacy: classic ? null : key.replaceAll(":", "/"),
    sender,
    reply,
    send,
    stream: async () => {
      if (!classic) return streaming(kind, item, season, episode, reply);
      const page = await checked(
        "https://archive.org/details/" + classic.archive,
        ["archive.org"],
      );
      return reply(
        page
          ? "Public-domain archive player\n" + page
          : "No verified copy is currently reachable.",
      );
    },
  });
}
