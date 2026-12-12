import { useEffect, useRef, useState } from "react";
import { Viewer } from "../../viewer.js";
import { Interactor } from "../../interact.js";
import { Mode } from "../../session.js";

/** Per-mode cursor over the viewport (canvas inherits from container). */
const CURSORS = {
  [Mode.IDLE]: "cursor-grab active:cursor-grabbing",
  [Mode.DRAW]: "cursor-crosshair",
  [Mode.MOVE]: "cursor-move",
  [Mode.DELETE]: "cursor-pointer",
};

/**
 * The 3D viewport: mounts the imperative three.js Viewer + Interactor into
 * a plain div (React never touches its children), plus the loading overlay
 * and STL drag & drop.
 */
export default function Viewport({
  session,
  onApp,
  onStatus,
  loading,
  loaderText,
  onLoadStlBuffer,
}) {
  const containerRef = useRef(null);
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    const viewer = new Viewer(containerRef.current);
    const interactor = new Interactor({ viewer, session, onStatus });
    viewer.start();
    onApp({ viewer, interactor });
    return () => {
      viewer.dispose();
    };
  }, [session, onApp, onStatus]);

  const onDrop = async (e) => {
    e.preventDefault();
    setDragOver(false);
    const f = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!f) return;
    if (/\.stl$/i.test(f.name)) {
      await onLoadStlBuffer(await f.arrayBuffer(), f.name);
    } else {
      onStatus(`"${f.name}" is not an STL file.`);
    }
  };

  return (
    <div
      className="relative min-w-0 flex-1 bg-viewport"
      onDragOver={(e) => {
        e.preventDefault();
        setDragOver(true);
      }}
      onDragLeave={() => setDragOver(false)}
      onDrop={onDrop}
    >
      <div
        ref={containerRef}
        className={`absolute inset-0 ${CURSORS[session.mode] || ""}`}
      />

      {/* Subtle vignette seating the bright 3D scene in the dark chrome. */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 z-[5] bg-[radial-gradient(ellipse_at_center,transparent_58%,rgba(20,22,29,0.10)_100%)]"
      />

      {loading && (
        <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-3 bg-viewport/95 p-10 text-center">
          <div className="h-8 w-8 animate-spin rounded-full border-[3px] border-neutral-300 border-t-accent" />
          <div className="max-w-sm text-sm text-neutral-600">{loaderText}</div>
        </div>
      )}

      {/* Empty state: nothing loaded and nothing loading. */}
      {!loading && !session.mesh && (
        <div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1.5 p-10 text-center">
          <div className="text-sm font-semibold text-neutral-500">
            No skull loaded
          </div>
          <div className="max-w-xs text-xs leading-relaxed text-neutral-400">
            Drop an .stl file anywhere on this viewport, or use{" "}
            <b className="font-semibold text-neutral-500">Load STL</b> in the
            toolbar.
          </div>
        </div>
      )}

      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-2xl border-[3px] border-dashed border-accent bg-accent/10 text-lg font-semibold text-accent backdrop-blur-[2px]">
          Drop an .stl file to load a skull
        </div>
      )}
    </div>
  );
}