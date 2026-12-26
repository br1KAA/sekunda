
function normalizeItems(input) {
  const rows = [];
  const seen = new Set();
  const add = item => {
    if (!item || typeof item !== "object") return;
    const videoId = String(item.videoId || item.video_id || item.id?.videoId || item.id || "").trim();
    const title = String(item.title || item.title?.text || "").trim();
    if (!/^[a-zA-Z0-9_-]{11}$/.test(videoId) || !title || seen.has(videoId)) return;
    seen.add(videoId);
    rows.push({
      videoId,
      title,
      channelTitle: String(item.channelTitle || item.author || item.authorName || item.ownerText || "").trim()
    });
  };
  const visit = value => {
    if (!value || typeof value !== "object") return;
    if (Array.isArray(value)) { for (const child of value) visit(child); return; }
    if (value.videoRenderer?.videoId) {
      const v = value.videoRenderer;
      const text = x => x?.runs?.map(run => run.text || "").join("") || x?.simpleText || "";
      add({ videoId:v.videoId, title:text(v.title), channelTitle:text(v.ownerText)||text(v.shortBylineText) });
    } else if (value.videoId || value.video_id || (typeof value.id === "string" && value.title)) {
      add(value);
    }
    for (const [key, child] of Object.entries(value)) {
      if (key !== "videoRenderer") visit(child);
    }
  };
  visit(input);
  return rows;
}

const PUBLIC_INVIDIOUS = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://yt.chocolatemoo53.com",
  "https://invidious.tiekoetter.com"
];

function decodeHtml(value) {
  return String(value || "")
    .replace(/&amp;/g, "&").replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'").replace(/&lt;/g, "<").replace(/&gt;/g, ">");
}

function youtubeIdFromUrl(value) {
  try {
    const u = new URL(value, "https://www.youtube.com");
    if (u.hostname.endsWith("youtube.com")) return u.searchParams.get("v");
    if (u.hostname === "youtu.be") return u.pathname.slice(1).split("/")[0];
  } catch {}
  return "";
}


async function searchYouTubeInternal(q) {
  const response = await fetch("https://www.youtube.com/youtubei/v1/search?prettyPrint=false", {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      "Origin": "https://www.youtube.com",
      "Referer": "https://www.youtube.com/",
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "X-YouTube-Client-Name": "1",
      "X-YouTube-Client-Version": "2.20261224.01.00"
    },
    body: JSON.stringify({
      context: { client: { clientName: "WEB", clientVersion: "2.20261224.01.00", hl: "sr", gl: "RS" } },
      query: q + " official music",
      params: "EgIQAQ%3D%3D"
    }),
    signal: AbortSignal.timeout(7000)
  });
  if (!response.ok) throw new Error("YouTube internal search returned HTTP " + response.status);
  const data = await response.json();
  const items = [];
  const visit = value => {
    if (!value || typeof value !== "object") return;
    if (value.videoRenderer?.videoId) {
      const v = value.videoRenderer;
      const text = x => x?.runs?.map(run => run.text || "").join("") || x?.simpleText || "";
      items.push({
        videoId: v.videoId,
        title: text(v.title),
        channelTitle: text(v.ownerText) || text(v.shortBylineText),
        channelId: v.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || ""
      });
    }
    if (Array.isArray(value)) for (const child of value) visit(child);
    else for (const child of Object.values(value)) visit(child);
  };
  visit(data);
  const normalized = normalizeItems(items);
  if (!normalized.length) throw new Error("YouTube internal search returned no videos");
  return normalized.slice(0, 25);
}

async function searchDuckDuckGo(q) {
  const url = new URL("https://html.duckduckgo.com/html/");
  url.search = new URLSearchParams({ q: "site:youtube.com/watch " + q + " official music" }).toString();
  const response = await fetch(url, {
    headers: { "User-Agent": "Mozilla/5.0 (compatible; SEKUNDA/1.0)", "Accept": "text/html" },
    signal: AbortSignal.timeout(6500)
  });
  if (!response.ok) throw new Error("DuckDuckGo returned HTTP " + response.status);
  const html = await response.text();
  const items = [];
  const anchors = html.matchAll(/<a[^>]+class="result__a"[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi);
  for (const match of anchors) {
    let href = decodeHtml(match[1]);
    try {
      const u = new URL(href, "https://html.duckduckgo.com");
      const redirected = u.searchParams.get("uddg");
      if (redirected) href = decodeURIComponent(redirected);
    } catch {}
    const videoId = youtubeIdFromUrl(href);
    const title = decodeHtml(match[2].replace(/<[^>]+>/g, "").replace(/<\/?b>/g, "")).replace(/\s+/g, " ").trim();
    if (videoId && title) items.push({ videoId, title, channelTitle: "" });
  }
  const normalized = normalizeItems(items);
  if (!normalized.length) throw new Error("DuckDuckGo returned no YouTube results");
  return normalized.slice(0, 20);
}

async function searchPublicInvidious(q) {
  const attempts = PUBLIC_INVIDIOUS.map(async base => {
    const url = new URL("/api/v1/search", base);
    url.search = new URLSearchParams({ q: q + " music", type: "video", sort_by: "relevance" }).toString();
    const response = await fetch(url, {
      headers: { "Accept": "application/json", "User-Agent": "SEKUNDA/1.0" },
      signal: AbortSignal.timeout(6500)
    });
    if (!response.ok) throw new Error(base + " returned HTTP " + response.status);
    const data = await response.json();
    const items = normalizeItems(data).slice(0, 20);
    if (!items.length) throw new Error(base + " returned no usable videos");
    return items;
  });
  return Promise.any(attempts);
}

export default async function handler(req, res) {
  const key = process.env.YOUTUBE_API_KEY;
  // The official key is optional: free public search fallbacks still work without it.

  const q = String(req.query?.q || "").trim();
  if (!q) return res.status(400).json({ error: "Nedostaje pojam za pretragu." });
  if (q.length > 180) return res.status(400).json({ error: "Upit je predugačak." });

  const isQuotaError = data => {
    const reason = data?.error?.errors?.[0]?.reason || "";
    const message = data?.error?.message || "";
    return /quota|dailyLimitExceeded/i.test(reason + " " + message);
  };

  try {
    const searchUrl = new URL("https://www.googleapis.com/youtube/v3/search");
    searchUrl.search = new URLSearchParams({
      part: "snippet",
      type: "video",
      videoCategoryId: "10",
      maxResults: "25",
      regionCode: "RS",
      relevanceLanguage: "sr",
      q: '"' + q + '" -live -concert -koncert -tour -audience -crowd -performance -nastup -uzivo -uživo -svadba -karaoke -cover -remix -greek -grcka -grčka -hebrew -jevrejska -jewish',
      key
    }).toString();

    const searchResponse = await fetch(searchUrl);
    const searchData = await searchResponse.json();
    if (!searchResponse.ok) {
      if (!isQuotaError(searchData)) {
        console.warn("YouTube API error:", searchData?.error?.message);
      } else {
        console.warn("YouTube API quota exhausted; trying free search fallbacks.");
      }
      throw new Error("YouTube Data API search unavailable");
    }

    const unwantedPattern = /\\b(live|concert|koncert|tour|audience|crowd|festival|unplugged|performance|multicam|halftime|super\\s*bowl|grammy|oscars?|stadium|arena|soundstorm|live\\s+session|live\\s+at|nastup|uzivo|uživo|svadba|karaoke|cover|tribute|reaction|interview|podcast|news|shorts?|instrumental|acapella|a\\s+cappella|vocal\\s+only|fan\\s*made|compilation|greek|grcka|grčka|hebrew|jevrejska|jewish)\\b/i;
    const candidates = (searchData.items || [])
      .map(item => ({
        videoId: item.id?.videoId,
        title: item.snippet?.title || "",
        channelTitle: item.snippet?.channelTitle || "",
        channelId: item.snippet?.channelId || ""
      }))
      .filter(item => item.videoId && !unwantedPattern.test(item.title) && !/[\\u0370-\\u03FF\\u0590-\\u05FF]/.test(item.title));

    if (!candidates.length) {
      res.setHeader("Cache-Control", "s-maxage=21600, stale-while-revalidate=86400");
      return res.status(200).json({ items: [] });
    }

    const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
    detailsUrl.search = new URLSearchParams({
      part: "status,contentDetails",
      id: candidates.map(item => item.videoId).join(","),
      key
    }).toString();

    const detailsResponse = await fetch(detailsUrl);
    const detailsData = await detailsResponse.json();
    if (!detailsResponse.ok) {
      console.warn("YouTube video details unavailable; trying free fallbacks:", detailsData?.error?.message);
      throw new Error("YouTube Data API video details unavailable");
    }

    const playableIds = new Set((detailsData.items || [])
      .filter(item => item.status?.embeddable === true && item.status?.privacyStatus === "public" && item.status?.uploadStatus === "processed")
      .map(item => item.id));

    const items = candidates.filter(item => playableIds.has(item.videoId));
    res.setHeader("Cache-Control", "s-maxage=21600, stale-while-revalidate=86400");
    return res.status(200).json({ items, source: "youtube" });
  } catch (error) {
    console.warn("YouTube Data API unavailable; trying free fallbacks:", error?.message || error);
  }

  // Public search frontends do not consume the Google Data API quota.
  const fallbackSources = [
    ["YouTube internal", () => searchYouTubeInternal(q)],
    ["DuckDuckGo", () => searchDuckDuckGo(q)],
    ["Invidious", () => searchPublicInvidious(q)]
  ];
  for (const [source, run] of fallbackSources) {
    try {
      const items = await run();
      res.setHeader("Cache-Control", "s-maxage=21600, stale-while-revalidate=86400");
      return res.status(200).json({ items, source: source.toLowerCase() });
    } catch (error) {
      console.warn(source + " fallback failed:", error?.message || error);
    }
  }

  return res.status(503).json({
    error: "Besplatni izvori pretrage su trenutno nedostupni. Pokušaj ponovo kasnije; Google dnevna kvota se resetuje automatski."
  });
}
