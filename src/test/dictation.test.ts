import { describe, expect, it } from "vitest";
import { collapseRepeats, mergeTranscript } from "@/lib/dictation";

describe("voice dictation merging", () => {
  it("does not repeat words when the browser sends cumulative results", () => {
    expect(mergeTranscript("سلام", "سلام خوبی")).toBe("سلام خوبی");
  });

  it("ignores a final result that is sent twice", () => {
    expect(mergeTranscript("سلام خوبی", "خوبی")).toBe("سلام خوبی");
  });

  it("appends only the new part when results overlap", () => {
    expect(mergeTranscript("من امروز", "امروز رفتم خونه")).toBe("من امروز رفتم خونه");
  });

  it("merges Arabic and Persian character variants without duplicating phrases", () => {
    expect(mergeTranscript("ميخوام کمک", "می‌خوام کمک می‌کنی؟")).toBe("ميخوام کمک می‌کنی؟");
  });

  it("ignores punctuation and diacritic differences in replayed speech", () => {
    expect(mergeTranscript("سَلام، خوبی؟", "سلام خوبی")).toBe("سَلام، خوبی؟");
  });

  it("collapses a word stuttered three times but preserves a natural double", () => {
    expect(collapseRepeats(["سلام", "سلام", "سلام"])).toEqual(["سلام"]);
    expect(collapseRepeats(["خیلی", "خیلی", "خوبه"])).toEqual(["خیلی", "خیلی", "خوبه"]);
  });

  it("collapses a repeated phrase", () => {
    expect(mergeTranscript("", "حالت چطوره حالت چطوره")).toBe("حالت چطوره");
  });
});
