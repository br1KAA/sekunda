export default async function handler(req, res) {
  const key = process.env.YOUTUBE_API_KEY;
  if (!key) return res.status(503).json({ error: "YouTube statistika nije podešena na serveru." });
  const raw = String(req.query?.ids || "");
  const ids = [...new Set(raw.split(",").map(x => x.trim()).filter(x => /^[a-zA-Z0-9_-]{11}$/.test(x)))];
  if (!ids.length || ids.length > 50) return res.status(400).json({ error: "Neispravan spisak YouTube snimaka." });
  try {
    const url = new URL("https://www.googleapis.com/youtube/v3/videos");
    url.search = new URLSearchParams({ part: "statistics,snippet", id: ids.join(","), key }).toString();
    const response = await fetch(url, { signal: AbortSignal.timeout(9000) });
    const data = await response.json();
    if (!response.ok) {
      console.warn("YouTube stats error:", data?.error?.message);
      return res.status(response.status === 403 ? 503 : 502).json({ error: "YouTube trenutno ne dozvoljava čitanje statistike. Pokušaj kasnije." });
    }
    const items = (data.items || []).map(item => ({
      videoId: item.id,
      title: item.snippet?.title || "",
      artist: item.snippet?.channelTitle || "",
      views: Number(item.statistics?.viewCount || 0),
      thumbnail: item.snippet?.thumbnails?.medium?.url || item.snippet?.thumbnails?.default?.url || "",
      url: "https://www.youtube.com/watch?v=" + item.id
    }));
    res.setHeader("Cache-Control", "s-maxage=300, stale-while-revalidate=600");
    res.setHeader("Access-Control-Allow-Origin", "*");
    return res.status(200).json({ items, source: "YouTube Data API", fetchedAt: new Date().toISOString() });
  } catch (error) {
    console.warn("YouTube stats request failed:", error?.message || error);
    return res.status(503).json({ error: "YouTube statistika trenutno nije dostupna." });
  }
}