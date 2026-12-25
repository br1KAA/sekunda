export default {
  async fetch(request) {
    const key = process.env.YOUTUBE_API_KEY;
    if (!key) {
      return Response.json(
        { error: "Nedostaje YOUTUBE_API_KEY u Vercel Production promenljivama." },
        { status: 500 }
      );
    }

    const { searchParams } = new URL(request.url);
    const q = (searchParams.get("q") || "").trim();

    if (!q) {
      return Response.json({ error: "Nedostaje pojam za pretragu." }, { status: 400 });
    }
    if (q.length > 180) {
      return Response.json({ error: "Upit je predugačak." }, { status: 400 });
    }

    try {
      const youtubeUrl = new URL("https://www.googleapis.com/youtube/v3/search");
      youtubeUrl.search = new URLSearchParams({
        part: "snippet",
        type: "video",
        videoCategoryId: "10",
        maxResults: "10",
        q,
        key
      }).toString();

      const response = await fetch(youtubeUrl);
      const data = await response.json();

      if (!response.ok) {
        const reason = data?.error?.errors?.[0]?.reason || "";
        const message = data?.error?.message || "YouTube API pretraga nije uspela.";
        return Response.json(
          { error: message, reason },
          { status: response.status, headers: { "Cache-Control": "no-store" } }
        );
      }

      const items = (data.items || [])
        .map(item => ({
          videoId: item.id?.videoId,
          title: item.snippet?.title || "",
          channelTitle: item.snippet?.channelTitle || ""
        }))
        .filter(item => item.videoId);

      return Response.json(
        { items },
        { headers: { "Cache-Control": "s-maxage=300, stale-while-revalidate=600" } }
      );
    } catch (error) {
      return Response.json(
        { error: "Greška pri povezivanju sa YouTube API-jem.", details: String(error?.message || error) },
        { status: 502, headers: { "Cache-Control": "no-store" } }
      );
    }
  }
};
