import { describe, expect, it } from "vitest";
import {
  composeResearchAnswer,
  isWebResearchRequest,
  MAX_RESEARCH_RESULTS,
  normalizeSearchResults,
  parseFallbackSearchResults,
  parseModelJson,
} from "@/lib/ai-core/research";

describe("Joker web research", () => {
  it("recognizes an explicit Persian deep-search request with links", () => {
    expect(
      isWebResearchRequest(
        "جوکر میشه بری یه جستجو عمیق بزنی و بهترین سایت‌های فریم دستگاه رو پیدا کنی؟ لینک شون رو بفرست",
      ),
    ).toBe(true);
    expect(isWebResearchRequest("جوکر تحقیق کن و منبع بده")).toBe(true);
  });

  it("does not spend web searches on ordinary chat", () => {
    expect(isWebResearchRequest("جوکر خوبی؟")).toBe(false);
    expect(isWebResearchRequest("جوکر نظرت درباره این عکس چیه؟")).toBe(false);
  });

  it("recognizes research requests addressed to Joker, جوکر, and Agent", () => {
    expect(isWebResearchRequest("Joker, search the web and send links about cycling helmets")).toBe(
      true,
    );
    expect(isWebResearchRequest("Agent جستجو کن و لینک منابع را بفرست")).toBe(true);
    expect(isWebResearchRequest("جوکر خوبی؟")).toBe(false);
  });

  it("parses only actual fallback search result links and excludes unsafe URLs", () => {
    const html = `<div class="result"><a class="result__a" href="https://example.org/page?x=1&amp;y=2">Example source</a><a class="result__snippet">Useful excerpt</a></div>
      <div class="result"><a class="result__a" href="javascript:alert(1)">Bad</a></div>
      <div class="result"><a class="result__a" href="https://second.example/article">Second</a></div>`;
    const sources = parseFallbackSearchResults(html);
    expect(sources.map(({ url }) => url)).toEqual([
      "https://example.org/page?x=1&y=2",
      "https://second.example/article",
    ]);
    expect(sources[0]?.title).toBe("Example source");
  });

  it("keeps at most five unique safe HTTP sources", () => {
    const results = Array.from({ length: 8 }, (_, index) => ({
      url: `https://example.com/resource-${index}`,
      title: `Resource ${index}`,
      excerpts: ["Useful excerpt"],
    }));
    results.push({ url: "javascript:alert(1)", title: "Unsafe", excerpts: [] });
    const sources = normalizeSearchResults({ results: [...results, results[0]] });
    expect(sources).toHaveLength(MAX_RESEARCH_RESULTS);
    expect(sources.every((source) => source.url.startsWith("https://"))).toBe(true);
  });

  it("accepts a fenced JSON model response", () => {
    expect(parseModelJson('```json\n{"queries":["device mockup tools"]}\n```')).toEqual({
      queries: ["device mockup tools"],
    });
  });

  it("builds answers only from provider-returned URLs and removes duplicate selections", () => {
    const sources = normalizeSearchResults({
      results: [
        { url: "https://one.example/", title: "One", excerpts: ["First"] },
        { url: "https://two.example/", title: "Two", excerpts: ["Second"] },
      ],
    });
    const answer = composeResearchAnswer(
      JSON.stringify({
        introduction: "این دو انتخاب خوب‌اند https://invented.example/",
        items: [
          { sourceIndex: 1, description: "مناسب موبایل https://fake.example/" },
          { sourceIndex: 1, description: "تکراری" },
          { sourceIndex: 2, description: "مناسب دسکتاپ" },
          { sourceIndex: 5, description: "وجود ندارد" },
        ],
      }),
      sources,
    );
    expect(answer).toContain("https://one.example/");
    expect(answer).toContain("https://two.example/");
    expect(answer).not.toContain("invented.example");
    expect(answer).not.toContain("fake.example");
    expect(answer.match(/https:\/\//gu)).toHaveLength(2);
  });
});
