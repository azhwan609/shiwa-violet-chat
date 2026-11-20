import { Check } from "lucide-react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import { cn } from "@/lib/utils";
import { CHAT_FONTS, fontStack, type ChatSettings } from "./useChatSettings";

type Props = {
  open: boolean;
  onOpenChange: (o: boolean) => void;
  settings: ChatSettings;
  onChange: (patch: Partial<ChatSettings>) => void;
};

export function SettingsDialog({ open, onOpenChange, settings, onChange }: Props) {
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[88dvh] w-[calc(100%-22px)] max-w-md overflow-y-auto rounded-3xl border-border bg-card">
        <DialogHeader className="text-start">
          <DialogTitle className="text-xl font-extrabold">Settings</DialogTitle>
          <DialogDescription>Typography and device preferences</DialogDescription>
        </DialogHeader>

        <section className="space-y-2">
          <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Font
          </h3>
          <div className="space-y-1.5">
            {CHAT_FONTS.map((f) => (
              <button
                key={f.key}
                type="button"
                onClick={() => onChange({ font: f.key })}
                aria-pressed={settings.font === f.key}
                className={cn(
                  "flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-start transition-colors",
                  settings.font === f.key
                    ? "border-primary bg-primary/10"
                    : "border-border hover:bg-accent",
                )}
              >
                <div className="min-w-0 flex-1" style={{ fontFamily: fontStack(f.key) }}>
                  <div className="text-[15px] font-bold">{f.label}</div>
                  <div dir="rtl" className="truncate text-start text-[15px] text-muted-foreground">
                    سلام، حالت چطوره؟
                  </div>
                </div>
                {settings.font === f.key && <Check size={18} className="shrink-0 text-primary" />}
              </button>
            ))}
          </div>
        </section>

        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">
              Text size
            </h3>
            <span className="text-sm tabular-nums text-muted-foreground">{settings.size}px</span>
          </div>
          <Slider
            min={13}
            max={22}
            step={1}
            value={[settings.size]}
            onValueChange={([v]) => v !== undefined && onChange({ size: v })}
          />
          <div className="rounded-2xl bg-bubble-in px-3.5 py-2" style={{ fontSize: settings.size }}>
            <p dir="auto">Hello! · سلام شیوا</p>
          </div>
        </section>

        <section className="space-y-1">
          <h3 className="pb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Device
          </h3>
          <label className="flex items-center justify-between gap-4 rounded-2xl px-1 py-2">
            <span className="text-[15px]">
              Send with Enter
              <span className="block text-xs text-muted-foreground">
                Shift + Enter adds a new line
              </span>
            </span>
            <Switch
              checked={settings.enterToSend}
              onCheckedChange={(v) => onChange({ enterToSend: v })}
            />
          </label>
        </section>
      </DialogContent>
    </Dialog>
  );
}
