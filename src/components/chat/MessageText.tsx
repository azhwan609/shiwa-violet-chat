import { Fragment, type ReactNode } from "react";

const LINK_PATTERN = /\[([^\]\n]{1,180})\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<]+)/giu;
const TRAILING_PUNCTUATION = /[،؛,.!؟?;:]$/u;

function SafeLink({ url, label }: { url: string; label: string }) {
  let href: string;
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return <>{label}</>;
    href = parsed.toString();
  } catch {
    return <>{label}</>;
  }
  return (
    <a
      href={href}
      target="_blank"
      rel="noopener noreferrer nofollow"
      dir="ltr"
      draggable={false}
      onClick={(event) => event.stopPropagation()}
      onDoubleClick={(event) => event.stopPropagation()}
      className="break-all font-semibold text-primary underline decoration-primary/60 underline-offset-4"
    >
      {label}
    </a>
  );
}

/** Render only safe HTTP(S) links; all other message text remains plain text. */
export function MessageText({ text }: { text: string }) {
  const nodes: ReactNode[] = [];
  let cursor = 0;
  let match: RegExpExecArray | null;
  LINK_PATTERN.lastIndex = 0;
  while ((match = LINK_PATTERN.exec(text)) !== null) {
    if (match.index > cursor) nodes.push(<Fragment key={`text-${cursor}`}>{text.slice(cursor, match.index)}</Fragment>);
    const markdownLabel = match[1];
    const markdownUrl = match[2];
    let url = markdownUrl ?? match[3] ?? "";
    let trailing = "";
    if (!markdownUrl) {
      while (TRAILING_PUNCTUATION.test(url)) {
        trailing = url.slice(-1) + trailing;
        url = url.slice(0, -1);
      }
    }
    if (url) nodes.push(<SafeLink key={`link-${match.index}`} url={url} label={markdownLabel ?? url} />);
    if (trailing) nodes.push(<Fragment key={`tail-${match.index}`}>{trailing}</Fragment>);
    cursor = match.index + match[0].length;
    if (trailing && !markdownUrl) {
      // The punctuation was included in the raw-URL match and has already been rendered.
      cursor = match.index + match[0].length;
    }
  }
  if (cursor < text.length) nodes.push(<Fragment key={`text-${cursor}`}>{text.slice(cursor)}</Fragment>);
  return <>{nodes}</>;
}
