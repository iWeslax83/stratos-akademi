import { describe, it, expect, vi, afterEach } from "vitest";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createProductionPorts, TARAMA_BUTCESI_MS } from "@/lib/videos/ports";
import { maxDuration } from "@/app/api/cron/video-tara/route";

const yeniPorts = () =>
  createProductionPorts({} as SupabaseClient, { youtubeKey: "Y", geminiKey: "G" });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("üretim portlarının süre bütçesi", () => {
  it("bütçe, fonksiyon sınırından önce biter ve DB yazımına pay bırakır", () => {
    expect(TARAMA_BUTCESI_MS).toBeLessThanOrEqual((maxDuration - 10) * 1000);
  });

  it("bütçe dolana kadar sureDoldu false, sonra true döner", () => {
    vi.useFakeTimers();
    const p = yeniPorts();
    expect(p.sureDoldu!()).toBe(false);
    vi.advanceTimersByTime(TARAMA_BUTCESI_MS);
    expect(p.sureDoldu!()).toBe(true);
  });

  it("YouTube ve Gemini çağrılarının hepsine iptal sinyali verir", async () => {
    const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, json: async () => ({}) }) as Response);
    vi.stubGlobal("fetch", fetchMock);
    const p = yeniPorts();
    await p.searchVideoIds("drone");
    await p.fetchVideoDetails(["a"]);
    await p.classify({ baslik: "b", aciklama: "" } as never, []);
    expect(fetchMock).toHaveBeenCalledTimes(3);
    for (const [, init] of fetchMock.mock.calls) expect(init?.signal).toBeInstanceOf(AbortSignal);
  });
});
