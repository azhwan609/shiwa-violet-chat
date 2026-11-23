/**
 * Pure helpers for continuous speech dictation. Mobile browsers (notably Android Chrome)
 * often re-send text they already delivered — either cumulative finals ("hello", "hello how")
 * or the same final twice after a restart. These helpers merge such results without repeats.
 */

const words = (text: string) => text.trim().split(/\s+/).filter(Boolean);

/** Comparable form: ignore case, punctuation, ZWNJ and Arabic/Persian letter variants. */
function norm(word: string) {
  return word
    .toLowerCase()
    .replace(/[\u200c\u200f\u200e]/g, "")
    .replace(/[يى]/g, "ی")
    .replace(/ك/g, "ک")
    .replace(/[.,!?؟،؛:;"'«»()\-]/g, "");
}

/**
 * Append `next` to `prev`, skipping any words of `next` that only repeat the end of `prev`.
 * Handles cumulative results (next starts with all of prev) and replayed results.
 */
export function mergeTranscript(prev: string, next: string): string {
  const a = words(prev);
  const b = words(next);
  if (!b.length) return a.join(" ");
  if (!a.length) return collapseRepeats(b).join(" ");
  const an = a.map(norm);
  const bn = b.map(norm);

  // Whole `next` already present at the end of `prev` (replayed final) → nothing new.
  const tail = an.slice(-bn.length).join(" ");
  if (bn.length <= an.length && tail === bn.join(" ")) return a.join(" ");

  // Cumulative: `next` contains all of `prev` from the start → keep `next`.
  if (bn.length >= an.length && bn.slice(0, an.length).join(" ") === an.join(" ")) {
    return collapseRepeats(b).join(" ");
  }

  // Largest overlap between the end of prev and the start of next.
  let overlap = 0;
  for (let size = Math.min(an.length, bn.length); size > 0; size -= 1) {
    if (an.slice(-size).join(" ") === bn.slice(0, size).join(" ")) {
      overlap = size;
      break;
    }
  }
  return collapseRepeats([...a, ...b.slice(overlap)]).join(" ");
}

/**
 * Remove recognizer stutter: the same word or phrase (up to 4 words) repeated back-to-back
 * three or more times is kept once; a natural double like "خیلی خیلی" is preserved.
 */
export function collapseRepeats(list: string[]): string[] {
  const out = [...list];
  for (let size = 4; size >= 1; size -= 1) {
    let i = 0;
    while (i + size * 2 <= out.length) {
      const chunk = out.slice(i, i + size).map(norm).join(" ");
      let reps = 1;
      while (
        i + size * (reps + 1) <= out.length &&
        out.slice(i + size * reps, i + size * (reps + 1)).map(norm).join(" ") === chunk
      ) {
        reps += 1;
      }
      // Phrases (2+ words) repeated even twice are recognizer echoes; single words need 3+.
      if (reps >= (size === 1 ? 3 : 2)) out.splice(i + size, size * (reps - 1));
      i += 1;
    }
  }
  return out;
}
