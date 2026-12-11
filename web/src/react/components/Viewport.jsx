import { useEffect, useRef, useState } from "react";
import { Viewer } from "../../viewer.js";
import { Interactor } from "../../interact.js";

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
      <div ref={containerRef} className="absolute inset-0" />

      {loading && (
        <div className="absolute inset-0 z-10 flex items-center justify-center bg-viewport/95 p-10 text-center text-neutral-600">
          {loaderText}
        </div>
      )}

      {dragOver && (
        <div className="pointer-events-none absolute inset-3 z-20 flex items-center justify-center rounded-xl border-[3px] border-dashed border-accent bg-accent/10 text-lg font-semibold text-accent">
          Drop an .stl file to load a skull
        </div>
      )}
    </div>
  );
}