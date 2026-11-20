import { useCallback, useEffect, useRef, useState, type PointerEvent } from "react";
import * as DialogPrimitive from "@radix-ui/react-dialog";
import { MoveUpRight, Pencil, Type, Undo2, X } from "lucide-react";
import { cn } from "@/lib/utils";
import { SendIcon } from "./icons";

type Pt = { x: number; y: number };
type Shape =
  | { kind: "pen"; color: string; width: number; points: Pt[] }
  | { kind: "arrow"; color: string; width: number; from: Pt; to: Pt }
  | { kind: "text"; color: string; size: number; at: Pt; text: string };
type Tool = Shape["kind"];

/** Annotation ink colours (drawn into the photo, not UI styling). */
const INKS: [string, ...string[]] = [
  "#6C38FF",
  "#FFFFFF",
  "#FF3B30",
  "#FFCC00",
  "#34C759",
  "#000000",
];
const MAX_SIDE = 1600;

function drawArrow(ctx: CanvasRenderingContext2D, a: Pt, b: Pt, w: number) {
  const ang = Math.atan2(b.y - a.y, b.x - a.x);
  const head = w * 4.5;
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x - Math.cos(ang) * head * 0.6, b.y - Math.sin(ang) * head * 0.6);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(b.x, b.y);
  ctx.lineTo(b.x - head * Math.cos(ang - Math.PI / 7), b.y - head * Math.sin(ang - Math.PI / 7));
  ctx.lineTo(b.x - head * Math.cos(ang + Math.PI / 7), b.y - head * Math.sin(ang + Math.PI / 7));
  ctx.closePath();
  ctx.fill();
}

type Props = {
  file: File | null;
  onClose: () => void;
  onSend: (dataUrl: string, caption: string) => void;
};

export function PhotoEditor({ file, onClose, onSend }: Props) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [img, setImg] = useState<HTMLImageElement | null>(null);
  const [shapes, setShapes] = useState<Shape[]>([]);
  const [draft, setDraft] = useState<Shape | null>(null);
  const [tool, setTool] = useState<Tool>("arrow");
  const [ink, setInk] = useState<string>(INKS[0]);
  const [label, setLabel] = useState("");
  const [caption, setCaption] = useState("");

  useEffect(() => {
    if (!file) return;
    const url = URL.createObjectURL(file);
    const el = new Image();
    el.onload = () => setImg(el);
    el.src = url;
    setShapes([]);
    setCaption("");
    return () => URL.revokeObjectURL(url);
  }, [file]);

  const scale = img ? Math.min(1, MAX_SIDE / Math.max(img.naturalWidth, img.naturalHeight)) : 1;
  const W = img ? Math.round(img.naturalWidth * scale) : 0;
  const H = img ? Math.round(img.naturalHeight * scale) : 0;
  const unit = Math.max(W, H) / 400;

  const redraw = useCallback(() => {
    const c = canvas.current;
    const ctx = c?.getContext("2d");
    if (!c || !ctx || !img) return;
    ctx.clearRect(0, 0, c.width, c.height);
    ctx.drawImage(img, 0, 0, c.width, c.height);
    ctx.lineCap = "round";
    ctx.lineJoin = "round";
    for (const s of draft ? [...shapes, draft] : shapes) {
      ctx.strokeStyle = s.color;
      ctx.fillStyle = s.color;
      if (s.kind === "pen") {
        ctx.lineWidth = s.width;
        ctx.beginPath();
        s.points.forEach((p, i) => (i ? ctx.lineTo(p.x, p.y) : ctx.moveTo(p.x, p.y)));
        ctx.stroke();
      } else if (s.kind === "arrow") {
        ctx.lineWidth = s.width;
        drawArrow(ctx, s.from, s.to, s.width);
      } else {
        ctx.font = `800 ${s.size}px Vazirmatn, sans-serif`;
        ctx.textBaseline = "middle";
        ctx.lineWidth = s.size / 8;
        ctx.strokeStyle = s.color === "#000000" ? "#FFFFFF" : "#000000";
        ctx.strokeText(s.text, s.at.x, s.at.y);
        ctx.fillText(s.text, s.at.x, s.at.y);
      }
    }
  }, [img, shapes, draft]);

  useEffect(redraw, [redraw]);

  const toPt = (e: PointerEvent<HTMLCanvasElement>): Pt => {
    const r = e.currentTarget.getBoundingClientRect();
    return { x: ((e.clientX - r.left) * W) / r.width, y: ((e.clientY - r.top) * H) / r.height };
  };

  const down = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const p = toPt(e);
    if (tool === "text") {
      const text = label.trim();
      if (text)
        setShapes((s) => [...s, { kind: "text", color: ink, size: unit * 22, at: p, text }]);
      return;
    }
    setDraft(
      tool === "pen"
        ? { kind: "pen", color: ink, width: unit * 4, points: [p] }
        : { kind: "arrow", color: ink, width: unit * 4, from: p, to: p },
    );
  };
  const move = (e: PointerEvent<HTMLCanvasElement>) => {
    if (!draft) return;
    const p = toPt(e);
    setDraft(
      draft.kind === "pen"
        ? { ...draft, points: [...draft.points, p] }
        : draft.kind === "arrow"
          ? { ...draft, to: p }
          : draft,
    );
  };
  const up = () => {
    if (draft) setShapes((s) => [...s, draft]);
    setDraft(null);
  };

  const send = () => {
    const c = canvas.current;
    if (!c) return;
    onSend(c.toDataURL("image/jpeg", 0.9), caption.trim());
  };

  const tools: { key: Tool; label: string; Icon: typeof Pencil }[] = [
    { key: "arrow", label: "Arrow", Icon: MoveUpRight },
    { key: "pen", label: "Draw", Icon: Pencil },
    { key: "text", label: "Text", Icon: Type },
  ];

  return (
    <DialogPrimitive.Root open={!!file} onOpenChange={(o) => !o && onClose()}>
      <DialogPrimitive.Portal>
        <DialogPrimitive.Content
          aria-describedby={undefined}
          className="pt-safe-header pb-safe-toolbar fixed inset-0 z-50 flex flex-col bg-background text-foreground"
        >
          <DialogPrimitive.Title className="sr-only">Edit photo</DialogPrimitive.Title>
          <div className="flex h-12 items-center justify-between px-3">
            <DialogPrimitive.Close
              aria-label="Cancel"
              className="grid h-10 w-10 place-items-center rounded-full text-primary"
            >
              <X size={26} />
            </DialogPrimitive.Close>
            <div className="flex items-center gap-1 rounded-full bg-composer p-1">
              {tools.map(({ key, label: l, Icon }) => (
                <button
                  key={key}
                  type="button"
                  aria-label={l}
                  aria-pressed={tool === key}
                  onClick={() => setTool(key)}
                  className={cn(
                    "grid h-9 w-9 place-items-center rounded-full transition-colors",
                    tool === key ? "bg-primary text-primary-foreground" : "text-primary",
                  )}
                >
                  <Icon size={18} />
                </button>
              ))}
            </div>
            <button
              type="button"
              aria-label="Undo"
              disabled={!shapes.length}
              onClick={() => setShapes((s) => s.slice(0, -1))}
              className="grid h-10 w-10 place-items-center rounded-full text-primary disabled:opacity-30"
            >
              <Undo2 size={22} />
            </button>
          </div>

          <div className="flex min-h-0 flex-1 items-center justify-center px-3 py-2">
            {img && (
              <canvas
                ref={canvas}
                width={W}
                height={H}
                onPointerDown={down}
                onPointerMove={move}
                onPointerUp={up}
                onPointerCancel={up}
                className="max-h-full max-w-full touch-none rounded-xl"
              />
            )}
          </div>

          <div className="flex items-center justify-center gap-2.5 py-2">
            {INKS.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Ink ${c}`}
                onClick={() => setInk(c)}
                className={cn(
                  "h-7 w-7 rounded-full border-2 transition-transform",
                  ink === c ? "scale-110 border-foreground" : "border-border",
                )}
                style={{ backgroundColor: c }}
              />
            ))}
          </div>

          {tool === "text" && (
            <div className="px-[11px] pb-2">
              <input
                dir="auto"
                value={label}
                onChange={(e) => setLabel(e.target.value)}
                placeholder="Type a label, then tap the photo"
                className="h-10 w-full rounded-full bg-composer px-4 text-[15px] outline-none placeholder:text-muted-foreground"
              />
            </div>
          )}

          <div className="flex items-center gap-2 px-[11px]">
            <input
              dir="auto"
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              placeholder="Add a caption"
              className="h-[42px] min-w-0 flex-1 rounded-full bg-composer px-4 text-[17px] outline-none placeholder:text-muted-foreground"
            />
            <button
              type="button"
              aria-label="Send photo"
              onClick={send}
              className="grid h-[42px] w-[42px] shrink-0 place-items-center rounded-full bg-primary text-primary-foreground active:scale-90"
            >
              <SendIcon size={22} />
            </button>
          </div>
        </DialogPrimitive.Content>
      </DialogPrimitive.Portal>
    </DialogPrimitive.Root>
  );
}
