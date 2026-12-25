export default async function handler(req, res) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return res.status(500).json({ error: "Nedostaje YOUTUBE_API_KEY u Vercel Production promenljivama." });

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
      if (isQuotaError(searchData)) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(429).json({
          error: "Dostignut je dnevni limit YouTube API pretrage. Pokušaj ponovo nakon resetovanja kvote ili povećaj limit u Google Cloud projektu.",
          reason: searchData?.error?.errors?.[0]?.reason || "quotaExceeded"
        });
      }
      return res.status(searchResponse.status).json({
        error: searchData?.error?.message || "YouTube API pretraga nije uspela.",
        reason: searchData?.error?.errors?.[0]?.reason || ""
      });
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
      if (isQuotaError(detailsData)) {
        res.setHeader("Cache-Control", "no-store");
        return res.status(429).json({
          error: "Dostignut je dnevni limit YouTube API-ja. Pokušaj ponovo nakon resetovanja kvote ili povećaj limit u Google Cloud projektu.",
          reason: detailsData?.error?.errors?.[0]?.reason || "quotaExceeded"
        });
      }
      return res.status(detailsResponse.status).json({
        error: detailsData?.error?.message || "Nije moguće proveriti dostupnost YouTube snimaka.",
        reason: detailsData?.error?.errors?.[0]?.reason || ""
      });
    }

    const playableIds = new Set((detailsData.items || [])
      .filter(item => item.status?.embeddable === true && item.status?.privacyStatus === "public" && item.status?.uploadStatus === "processed")
      .map(item => item.id));

    const items = candidates.filter(item => playableIds.has(item.videoId));
    res.setHeader("Cache-Control", "s-maxage=21600, stale-while-revalidate=86400");
    return res.status(200).json({ items, source: "youtube" });
  } catch (error) {
    console.error("YouTube API request failed:", error);
    return res.status(502).json({
      error: "Greška pri povezivanju sa YouTube API-jem.",
      details: String(error?.message || error)
    });
  }
}
