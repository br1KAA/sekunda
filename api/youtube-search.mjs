const INVIDIOUS_INSTANCES = [
  "https://inv.nadeko.net",
  "https://invidious.nerdvpn.de",
  "https://yt.chocolatemoo53.com",
  "https://invidious.tiekoetter.com"
];

const unwantedPattern = /\\b(live|concert|koncert|tour|audience|crowd|festival|unplugged|performance|multicam|halftime|super\\s*bowl|grammy|oscars?|stadium|arena|soundstorm|live\\s+session|live\\s+at|nastup|uzivo|uživo|svadba|karaoke|cover|tribute|reaction|interview|podcast|news|shorts?|instrumental|acapella|a\\s+cappella|vocal\\s+only|fan\\s*made|compilation|greek|grcka|grčka|hebrew|jevrejska|jewish)\\b/i;

function normalizeItems(items) {
  return (items || [])
    .filter(item => item && (item.type === "video" || !item.type))
    .map(item => ({
      videoId: item.videoId || item.id?.videoId || "",
      title: item.title || "",
      channelTitle: item.author || item.channelTitle || item.snippet?.channelTitle || "",
      channelId: item.authorId || item.channelId || item.snippet?.channelId || ""
    }))
    .filter(item => item.videoId && item.title && !unwantedPattern.test(item.title) && !/[\\u0370-\\u03FF\\u0590-\\u05FF]/.test(item.title));
}


function extractBalancedJson(source, start) {
  let depth = 0, inString = false, escaped = false;
  for (let i = start; i < source.length; i++) {
    const ch = source[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') inString = true;
    else if (ch === "{") depth++;
    else if (ch === "}" && --depth === 0) return source.slice(start, i + 1);
  }
  return "";
}

async function searchYouTubePage(q) {
  const url = new URL("https://www.youtube.com/results");
  url.search = new URLSearchParams({ search_query: q }).toString();
  const response = await fetch(url, {
    headers: {
      "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/131.0.0.0 Safari/537.36",
      "Accept-Language": "sr-RS,sr;q=0.9,en;q=0.8"
    },
    signal: AbortSignal.timeout(6500)
  });
  if (!response.ok) throw new Error("YouTube page returned HTTP " + response.status);
  const html = await response.text();
  const results = [];
  const marker = '"videoRenderer":';
  let cursor = 0;
  while (results.length < 25) {
    const at = html.indexOf(marker, cursor);
    if (at < 0) break;
    const start = html.indexOf("{", at + marker.length);
    if (start < 0) break;
    const raw = extractBalancedJson(html, start);
    if (!raw) break;
    cursor = start + raw.length;
    try {
      const item = JSON.parse(raw);
      const text = value => value?.runs?.map(run => run.text || "").join("") || value?.simpleText || "";
      const videoId = item.videoId;
      const title = text(item.title);
      const channelTitle = text(item.ownerText) || text(item.shortBylineText);
      if (videoId && title) results.push({ videoId, title, channelTitle, channelId: item.ownerText?.runs?.[0]?.navigationEndpoint?.browseEndpoint?.browseId || "" });
    } catch {}
  }
  const items = normalizeItems(results);
  if (!items.length) throw new Error("YouTube page returned no usable videos");
  return items;
}

async function searchInvidious(q) {
  const requests = INVIDIOUS_INSTANCES.map(async base => {
    const url = new URL("/api/v1/search", base);
    url.search = new URLSearchParams({ q, type: "video", sort_by: "relevance" }).toString();
    const response = await fetch(url, {
      headers: { "Accept": "application/json", "User-Agent": "SEKUNDA/1.0" },
      signal: AbortSignal.timeout(5500)
    });
    if (!response.ok) throw new Error(base + " returned HTTP " + response.status);
    const data = await response.json();
    const items = normalizeItems(data).slice(0, 25);
    if (!items.length) throw new Error(base + " returned no usable videos");
    return items;
  });

  try {
    return await Promise.any(requests);
  } catch (error) {
    console.error("All Invidious fallbacks failed:", error);
    return [];
  }
}

export default async function handler(req, res) {
  const q = String(req.query?.q || "").trim();
  if (!q) return res.status(400).json({ error: "Nedostaje pojam za pretragu." });
  if (q.length > 180) return res.status(400).json({ error: "Upit je predugačak." });

  res.setHeader("Cache-Control", "s-maxage=1800, stale-while-revalidate=3600");

  const key = process.env.YOUTUBE_API_KEY;
  if (key) {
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

      const searchResponse = await fetch(searchUrl, { signal: AbortSignal.timeout(6500) });
      const searchData = await searchResponse.json();

      if (searchResponse.ok) {
        const candidates = normalizeItems((searchData.items || []).map(item => ({
          type: "video",
          videoId: item.id?.videoId,
          title: item.snippet?.title || "",
          author: item.snippet?.channelTitle || "",
          authorId: item.snippet?.channelId || ""
        })));

        if (candidates.length) {
          const detailsUrl = new URL("https://www.googleapis.com/youtube/v3/videos");
          detailsUrl.search = new URLSearchParams({
            part: "status,contentDetails",
            id: candidates.map(item => item.videoId).join(","),
            key
          }).toString();

          const detailsResponse = await fetch(detailsUrl, { signal: AbortSignal.timeout(6500) });
          const detailsData = await detailsResponse.json();
          if (detailsResponse.ok) {
            const playableIds = new Set((detailsData.items || [])
              .filter(item => item.status?.embeddable === true && item.status?.privacyStatus === "public" && item.status?.uploadStatus === "processed")
              .map(item => item.id));
            const playable = candidates.filter(item => playableIds.has(item.videoId));
            if (playable.length) return res.status(200).json({ items: playable, source: "youtube" });
          } else {
            console.warn("YouTube video details failed; trying fallback:", detailsData?.error?.message);
          }
        } else if (!searchData.items?.length) {
          return res.status(200).json({ items: [], source: "youtube" });
        }
      } else {
        const reason = searchData?.error?.errors?.[0]?.reason || "";
        console.warn("YouTube search failed; trying Invidious fallback:", reason, searchData?.error?.message);
        // Quota exhaustion is expected to persist until Google's daily reset.
      }
    } catch (error) {
      console.warn("YouTube API unavailable; trying Invidious fallback:", error?.message || error);
    }
  } else {
    console.warn("YOUTUBE_API_KEY missing; using Invidious fallback.");
  }

  try {
    const pageItems = await searchYouTubePage(q);
    return res.status(200).json({ items: pageItems, source: "youtube-page" });
  } catch (error) {
    console.warn("YouTube HTML fallback failed:", error?.message || error);
  }

  const fallbackItems = await searchInvidious(q);
  if (fallbackItems.length) {
    return res.status(200).json({ items: fallbackItems, source: "invidious" });
  }

  return res.status(503).json({
    error: "Pretraga je trenutno nedostupna. YouTube API je dostigao limit, a rezervni izvori ne odgovaraju. Pokušaj ponovo kasnije."
  });
}
