export default async function handler(req, res) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) {
    return res.status(500).json({ error: "Nedostaje YOUTUBE_API_KEY u Vercel Production promenljivama." });
  }

  const q = String(req.query?.q || "").trim();
  if (!q) return res.status(400).json({ error: "Nedostaje pojam za pretragu." });
  if (q.length > 180) return res.status(400).json({ error: "Upit je predugačak." });

  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/search");
    url.search = new URLSearchParams({
      part: "snippet",
      type: "video",
      videoCategoryId: "10",
      maxResults: "25",
      q: q + " -live -concert -tour -audience -crowd -performance",
      key
    }).toString();

    const response = await fetch(url);
    const data = await response.json();

    if (!response.ok) {
      const reason = data?.error?.errors?.[0]?.reason || "";
      const message = data?.error?.message || "YouTube API pretraga nije uspela.";
      return res.status(response.status).json({ error: message, reason });
    }

    // Reject concert/live recordings even when YouTube ignores query exclusions.
    const livePattern = /\b(live|concert|tour|audience|crowd|festival|unplugged|performance|multicam|halftime|super\s*bowl|grammy|oscars?|stadium|arena|soundstorm|live\s+session|live\s+at)\b/i;
    const items = (data.items || [])
      .map(item => ({
        videoId: item.id?.videoId,
        title: item.snippet?.title || "",
        channelTitle: item.snippet?.channelTitle || ""
      }))
      .filter(item => item.videoId && !livePattern.test(item.title));

    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    return res.status(200).json({ items });
  } catch (error) {
    console.error("YouTube API request failed:", error);
    return res.status(502).json({
      error: "Greška pri povezivanju sa YouTube API-jem.",
      details: String(error?.message || error)
    });
  }
}
