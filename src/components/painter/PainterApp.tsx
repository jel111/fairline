import { useEffect, useRef, useState, type ReactNode } from "react";
import {
  Check,
  Download,
  Eraser,
  Lasso,
  Paintbrush,
  PenTool,
  Route,
  Rotate3d,
  RotateCcw,
  Undo2,
  Redo2,
  Upload,
  Wand2,
  X,
} from "lucide-react";
import { PainterEngine, type PainterInfo, type Tool } from "@/components/painter/engine";

const TOOLS: { id: Tool; label: string; icon: typeof Paintbrush }[] = [
  { id: "lasso", label: "Lasso", icon: Lasso },
  { id: "pen", label: "Pen", icon: PenTool },
  { id: "seam", label: "Seam", icon: Route },
  { id: "brush", label: "Brush", icon: Paintbrush },
  { id: "eraser", label: "Eraser", icon: Eraser },
  { id: "wand", label: "Wand", icon: Wand2 },
  { id: "orbit", label: "Spin", icon: Rotate3d },
];

const STARTER = ["#f4f1ea", "#2a2a2a", "#c23b3b", "#2f6f9f"];
const EXTRA = ["#3d8c5a", "#d4743a", "#6b5b95", "#d6c15a"];

export function PainterApp() {
  const viewRef = useRef<HTMLCanvasElement>(null);
  const overlayRef = useRef<HTMLCanvasElement>(null);
  const engineRef = useRef<PainterEngine | null>(null);
  const fileRef = useRef<HTMLInputElement>(null);
  const colorRef = useRef<HTMLInputElement>(null);
  const [tool, setTool] = useState<Tool>("lasso");
  const [filament, setFilament] = useState(2);
  const [palette, setPalette] = useState(STARTER);
  const [brush, setBrush] = useState(28);
  const [wand, setWand] = useState(32);
  const [info, setInfo] = useState<PainterInfo>({
    faces: 0,
    undo: 0,
    redo: 0,
    penPoints: 0,
    seamPoints: 0,
    seamClosed: false,
    name: "Mascot",
    status: "Opening the bench…",
  });
  const [error, setError] = useState("");

  useEffect(() => {
    const view = viewRef.current;
    const overlay = overlayRef.current;
    if (!view || !overlay) return;
    const engine = new PainterEngine(view, overlay, setInfo);
    engine.setTool("lasso");
    engine.setFilament(2);
    engine.setPalette(STARTER);
    engineRef.current = engine;
    return () => {
      engine.dispose();
      engineRef.current = null;
    };
  }, []);

  function chooseTool(next: Tool) {
    setTool(next);
    engineRef.current?.setTool(next);
  }

  function chooseFilament(index: number) {
    setFilament(index);
    engineRef.current?.setFilament(index);
  }

  function updatePalette(next: string[]) {
    setPalette(next);
    engineRef.current?.setPalette(next);
  }

  async function onFile(file: File | undefined) {
    if (!file) return;
    setError("");
    try {
      const buffer = await file.arrayBuffer();
      await engineRef.current?.openSTL(buffer, file.name);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Could not read that STL.");
    }
  }

  async function onExport() {
    const engine = engineRef.current;
    if (!engine) return;
    const blob = engine.exportBlob();
    const filename = `${info.name.replace(/[^\w.-]+/g, "-") || "fairline"}.3mf`;
    const shareFile = new File([blob], filename, { type: blob.type });
    const nav = navigator as Navigator & {
      canShare?: (data: ShareData) => boolean;
    };
    if (nav.share && nav.canShare?.({ files: [shareFile] })) {
      try {
        await nav.share({ files: [shareFile], title: filename });
        return;
      } catch (err) {
        if (err instanceof DOMException && err.name === "AbortError") return;
      }
    }
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  }

  return (
    <main className="flex h-dvh flex-col bg-bg text-fg">
      <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-3 sm:px-4">
        <div className="min-w-0">
          <h1 className="text-base font-semibold tracking-tight">Fairline</h1>
          <p className="truncate text-xs text-muted">{info.name}</p>
        </div>
        <div className="ml-auto flex items-center gap-1.5">
          <IconButton label="Undo" disabled={info.undo === 0} onClick={() => engineRef.current?.undo()}>
            <Undo2 />
          </IconButton>
          <IconButton label="Redo" disabled={info.redo === 0} onClick={() => engineRef.current?.redo()}>
            <Redo2 />
          </IconButton>
          <IconButton label="Sample mascot" onClick={() => engineRef.current?.resetSample()}>
            <RotateCcw />
          </IconButton>
          <IconButton label="Open STL" onClick={() => fileRef.current?.click()}>
            <Upload />
          </IconButton>
          <button
            type="button"
            onClick={() => void onExport()}
            className="inline-flex h-11 items-center gap-2 rounded-md bg-fg px-3 text-sm font-semibold text-bg"
          >
            <Download className="size-4" />
            <span>3MF</span>
          </button>
        </div>
        <input
          ref={fileRef}
          type="file"
          accept=".stl,model/stl"
          className="sr-only"
          onChange={(event) => {
            void onFile(event.target.files?.[0]);
            event.target.value = "";
          }}
        />
      </header>

      <div className="relative min-h-0 flex-1 touch-none">
        <canvas ref={viewRef} className="absolute inset-0 h-full w-full" />
        <canvas ref={overlayRef} className="pointer-events-none absolute inset-0 h-full w-full" />
        <p className="pointer-events-none absolute top-3 right-3 left-3 text-sm text-muted sm:left-auto sm:max-w-sm sm:text-right">
          {error || info.status}
        </p>
      </div>

      <footer className="shrink-0 border-t border-line bg-surface px-3 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
          <div className="flex flex-wrap gap-1.5" role="toolbar" aria-label="Tools">
            {TOOLS.map((item) => {
              const Icon = item.icon;
              const active = tool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  aria-pressed={active}
                  onClick={() => chooseTool(item.id)}
                  className={`inline-flex h-11 shrink-0 items-center gap-2 rounded-md px-3 text-sm font-medium ${
                    active ? "bg-fg text-bg" : "bg-surface-2 text-fg"
                  }`}
                >
                  <Icon className="size-4" />
                  {item.label}
                </button>
              );
            })}
            {tool === "pen" && info.penPoints >= 3 && (
              <button
                type="button"
                onClick={() => engineRef.current?.fillPen()}
                className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-fg px-3 text-sm font-semibold text-bg"
              >
                <Check className="size-4" />
                Fill
              </button>
            )}
            {tool === "pen" && info.penPoints > 0 && (
              <button
                type="button"
                onClick={() => engineRef.current?.clearPen()}
                className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-surface-2 px-3 text-sm font-medium text-fg"
              >
                <X className="size-4" />
                Clear
              </button>
            )}
            {tool === "seam" && info.seamPoints >= 3 && !info.seamClosed && (
              <button
                type="button"
                onClick={() => engineRef.current?.closeSeam()}
                className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-fg px-3 text-sm font-semibold text-bg"
              >
                <Check className="size-4" />
                Close seam
              </button>
            )}
            {tool === "seam" && info.seamPoints > 0 && (
              <button
                type="button"
                onClick={() => engineRef.current?.clearSeam()}
                className="inline-flex h-11 shrink-0 items-center gap-2 rounded-md bg-surface-2 px-3 text-sm font-medium text-fg"
              >
                <X className="size-4" />
                Clear
              </button>
            )}
          </div>

          <div className="flex flex-1 flex-wrap items-center gap-3">
            <div className="flex items-center gap-1.5" role="listbox" aria-label="Filaments">
              {palette.map((hex, index) => (
                <button
                  key={`${hex}-${index}`}
                  type="button"
                  role="option"
                  aria-selected={filament === index}
                  aria-label={`Filament ${index + 1}`}
                  onClick={() => chooseFilament(index)}
                  className={`size-11 rounded-sm ${filament === index ? "ring-2 ring-fg ring-offset-2 ring-offset-surface" : ""}`}
                  style={{ backgroundColor: hex }}
                />
              ))}
              {palette.length < 8 && (
                <button
                  type="button"
                  aria-label="Add filament"
                  onClick={() => updatePalette([...palette, EXTRA[palette.length - STARTER.length] ?? "#888888"])}
                  className="inline-flex size-11 items-center justify-center rounded-sm bg-surface-2 text-lg text-muted"
                >
                  +
                </button>
              )}
              <button
                type="button"
                onClick={() => colorRef.current?.click()}
                className="h-11 rounded-md bg-surface-2 px-3 text-sm font-medium text-fg"
              >
                Color
              </button>
              <input
                ref={colorRef}
                type="color"
                className="sr-only"
                value={palette[filament] ?? "#f4f1ea"}
                onChange={(event) => {
                  const next = palette.slice();
                  next[filament] = event.target.value;
                  updatePalette(next);
                }}
              />
            </div>

            {(tool === "brush" || tool === "eraser") && (
              <label className="flex min-w-40 flex-1 items-center gap-3 text-sm text-muted">
                Size
                <input
                  type="range"
                  min={6}
                  max={96}
                  value={brush}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setBrush(value);
                    engineRef.current?.setBrush(value);
                  }}
                />
              </label>
            )}
            {tool === "wand" && (
              <label className="flex min-w-40 flex-1 items-center gap-3 text-sm text-muted">
                Spread
                <input
                  type="range"
                  min={8}
                  max={75}
                  value={wand}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setWand(value);
                    engineRef.current?.setWand(value);
                  }}
                />
              </label>
            )}
            <p className="hidden text-sm text-subtle xl:block">
              Two fingers or right-drag to spin. Export is a painted 3MF for OrcaSlicer or Bambu Studio.
            </p>
          </div>
        </div>
      </footer>
    </main>
  );
}

function IconButton({
  label,
  disabled,
  onClick,
  children,
}: {
  label: string;
  disabled?: boolean;
  onClick: () => void;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      disabled={disabled}
      onClick={onClick}
      className="inline-flex size-11 items-center justify-center rounded-md bg-surface-2 text-fg disabled:opacity-35 [&>svg]:size-4"
    >
      {children}
    </button>
  );
}
