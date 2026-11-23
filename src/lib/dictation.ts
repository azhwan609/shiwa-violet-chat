/**
 * Pure helpers for continuous speech dictation. Mobile browsers (notably Android Chrome)
 * may resend cumulative or repeated results after automatically ending recognition.
 */
const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Normalize Persian/Arabic orthographic variants for reliable overlap detection. */
function norm(word: string) {
  return word
    .normalize("NFKC")
    .toLowerCase()
    .replace(/[\u064B-\u065F\u0670\u0640]/g, "") // diacritics and tatweel
    .replace(/[\u200c\u200f\u200e\uFEFF]/g, "") // ZWNJ, direction marks and BOM
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[ۀة]/g, "ه")
    .replace(/[ؤ]/g, "و")
    .replace(/[إأٱ]/g, "ا")
    .replace(/[.,!?؟،؛:؛\"'«»()\-…]/g, "");
}

/**
 * Append `next` to `prev`, skipping words that overlap the end of `prev`.
 * Handles cumulative results, replayed finals, and minor Persian spelling variants.
 */
export function mergeTranscript(prev: string, next: string): string {
  const a = words(prev);
  const b = words(next);
  if (!b.length) return a.join(" ");
  if (!a.length) return collapseRepeats(b).join(" ");
  const an = a.map(norm);
  const bn = b.map(norm);

  const tail = an.slice(-bn.length).join(" ");
  if (bn.length <= an.length && tail === bn.join(" ")) return a.join(" ");

  if (bn.length >= an.length && bn.slice(0, an.length).join(" ") === an.join(" ")) {
    return collapseRepeats([...a, ...b.slice(a.length)]).join(" ");
  }

  let overlap = 0;
  for (let size = Math.min(an.length, bn.length); size > 0; size -= 1) {
    if (an.slice(-size).join(" ") === bn.slice(0, size).join(" ")) {
      overlap = size;
      break;
    }
  }
  return collapseRepeats([...a, ...b.slice(overlap)]).join(" ");
}

/** Remove recognizer stutter while preserving natural repetitions such as "خیلی خیلی". */
export function collapseRepeats(list: string[]): string[] {
  const out = [...list];
  for (let size = 4; size >= 1; size -= 1) {
    let index = 0;
    while (index + size * 2 <= out.length) {
      const chunk = out.slice(index, index + size).map(norm).join(" ");
      let repetitions = 1;
      while (
        index + size * (repetitions + 1) <= out.length &&
        out.slice(index + size * repetitions, index + size * (repetitions + 1)).map(norm).join(" ") === chunk
      ) {
        repetitions += 1;
      }
      if (repetitions >= (size === 1 ? 3 : 2)) {
        out.splice(index + size, size * (repetitions - 1));
      }
      index += 1;
    }
  }
  return out;
}
