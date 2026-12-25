import type { VideoDetail } from "@/lib/videos/types";
import { hataOzeti } from "@/lib/videos/google-error";

const SEARCH_URL = "https://www.googleapis.com/youtube/v3/search";
const VIDEOS_URL = "https://www.googleapis.com/youtube/v3/videos";
const DEFAULT_ARAMA_SONUC = 25;
const PLAYLIST_ITEMS_URL = "https://www.googleapis.com/youtube/v3/playlistItems";

export function parseIsoDuration(iso: string): number {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(iso ?? "");
  if (!m) return 0;
  const [, h, min, s] = m;
  return (parseInt(h ?? "0", 10) * 3600) + (parseInt(min ?? "0", 10) * 60) + parseInt(s ?? "0", 10);
}

export async function searchVideoIds(
  query: string,
  deps: {
    apiKey: string; publishedAfter: string; max?: number;
    fetchImpl?: typeof fetch; onError?: (m: string) => void; sinyal?: () => AbortSignal;
  },
): Promise<string[]> {
  const f = deps.fetchImpl ?? fetch;
  const url = new URL(SEARCH_URL);
  url.searchParams.set("part", "snippet");
  url.searchParams.set("type", "video");
  url.searchParams.set("order", "relevance");
  // search.list çağrı başına kota harcar (sonuç sayısından bağımsız), o yüzden geniş pencere bedava.
  url.searchParams.set("maxResults", String(Math.max(1, Math.min(50, deps.max ?? DEFAULT_ARAMA_SONUC))));
  // Gömülemeyen videoyu kaynağında ele: detay ve Gemini çağrısı boşa gitmesin.
  url.searchParams.set("videoEmbeddable", "true");
  url.searchParams.set("q", query);
  url.searchParams.set("publishedAfter", deps.publishedAfter);
  url.searchParams.set("key", deps.apiKey);
  try {
    const res = await f(url.toString(), { signal: deps.sinyal?.() });
    if (!res.ok) {
      console.error("searchVideoIds HTTP", res.status);
      deps.onError?.(`YouTube search HTTP ${res.status}: ${await hataOzeti(res)}`);
      return [];
    }
    const data = (await res.json()) as { items?: { id?: { videoId?: string } }[] };
    return (data.items ?? []).map((it) => it.id?.videoId).filter((x): x is string => !!x);
  } catch (e) {
    console.error("searchVideoIds:", e);
    deps.onError?.(`YouTube search ağ hatası: ${String(e)}`);
    return [];
  }
}

type VideoItem = {
  id: string;
  snippet?: { title?: string; description?: string; channelTitle?: string; publishedAt?: string; liveBroadcastContent?: string };
  contentDetails?: { duration?: string; regionRestriction?: { blocked?: string[] } };
  statistics?: { viewCount?: string };
  status?: { embeddable?: boolean };
  liveStreamingDetails?: unknown;
};

function normalize(it: VideoItem): VideoDetail {
  const blocked = it.contentDetails?.regionRestriction?.blocked ?? [];
  return {
    youtube_video_id: it.id,
    baslik: it.snippet?.title ?? "",
    aciklama: it.snippet?.description ?? "",
    kanal: it.snippet?.channelTitle ?? "",
    sure_sn: parseIsoDuration(it.contentDetails?.duration ?? ""),
    izlenme: parseInt(it.statistics?.viewCount ?? "0", 10),
    yayin_tarihi: it.snippet?.publishedAt ?? "",
    embeddable: it.status?.embeddable !== false,
    blockedInTR: blocked.includes("TR"),
    isLiveRemnant: it.liveStreamingDetails != null || (it.snippet?.liveBroadcastContent ?? "none") !== "none",
  };
}

export async function fetchVideoDetails(
  ids: string[],
  deps: {
    apiKey: string; fetchImpl?: typeof fetch;
    onError?: (m: string) => void; sinyal?: () => AbortSignal;
  },
): Promise<VideoDetail[]> {
  if (ids.length === 0) return [];
  const f = deps.fetchImpl ?? fetch;
  const out: VideoDetail[] = [];
  for (let i = 0; i < ids.length; i += 50) {
    const batch = ids.slice(i, i + 50);
    const url = new URL(VIDEOS_URL);
    url.searchParams.set("part", "snippet,contentDetails,statistics,status,liveStreamingDetails");
    url.searchParams.set("id", batch.join(","));
    url.searchParams.set("key", deps.apiKey);
    try {
      const res = await f(url.toString(), { signal: deps.sinyal?.() });
      if (!res.ok) {
        console.error("fetchVideoDetails HTTP", res.status);
        deps.onError?.(`YouTube videos HTTP ${res.status}: ${await hataOzeti(res)}`);
        continue;
      }
      const data = (await res.json()) as { items?: VideoItem[] };
      for (const it of data.items ?? []) out.push(normalize(it));
    } catch (e) {
      console.error("fetchVideoDetails:", e);
      deps.onError?.(`YouTube videos ağ hatası: ${String(e)}`);
    }
  }
  return out;
}

// Playlist'in video id'lerini playlist sırasıyla döner. En fazla `max` id; fazlası varsa
// truncated=true. Herhangi bir hatada boş döner ve onError çağrılır.
export async function fetchPlaylistVideoIds(
  playlistId: string,
  deps: { apiKey: string; max?: number; fetchImpl?: typeof fetch; onError?: (m: string) => void },
): Promise<{ ids: string[]; truncated: boolean }> {
  const max = deps.max ?? 100;
  const f = deps.fetchImpl ?? fetch;
  const ids: string[] = [];
  let pageToken: string | undefined;
  try {
    do {
      const url = new URL(PLAYLIST_ITEMS_URL);
      url.searchParams.set("part", "contentDetails");
      url.searchParams.set("maxResults", "50");
      url.searchParams.set("playlistId", playlistId);
      url.searchParams.set("key", deps.apiKey);
      if (pageToken) url.searchParams.set("pageToken", pageToken);
      const res = await f(url.toString());
      if (!res.ok) {
        console.error("fetchPlaylistVideoIds HTTP", res.status);
        deps.onError?.(`YouTube playlistItems HTTP ${res.status}: ${await hataOzeti(res)}`);
        return { ids: [], truncated: false };
      }
      const data = (await res.json()) as {
        items?: { contentDetails?: { videoId?: string } }[];
        nextPageToken?: string;
      };
      for (const it of data.items ?? []) {
        const id = it.contentDetails?.videoId;
        if (id) ids.push(id);
      }
      pageToken = data.nextPageToken;
      if (ids.length > max) return { ids: ids.slice(0, max), truncated: true };
      if (ids.length === max) return { ids, truncated: pageToken !== undefined };
    } while (pageToken);
  } catch (e) {
    console.error("fetchPlaylistVideoIds:", e);
    deps.onError?.(`YouTube playlistItems ağ hatası: ${String(e)}`);
    return { ids: [], truncated: false };
  }
  return { ids, truncated: false };
}
