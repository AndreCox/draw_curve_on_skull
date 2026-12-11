import { useEffect, useRef, useState } from "react";
import { Mode } from "../../session.js";

const BTN =
  "cursor-pointer rounded-lg border border-line bg-panel2 px-3 py-1.5 text-sm whitespace-nowrap text-ink transition-colors hover:border-accent disabled:cursor-default disabled:opacity-40 disabled:hover:border-line";
const BTN_ACTIVE = "border-accent bg-accent/25 text-[#cddcff]";

/** Top toolbar: mode buttons, edit actions, curve actions, view controls. */
export default function Toolbar({ session, app, onSave, onLoadStlBuffer }) {
  const fileRef = useRef(null);
  const [grid, setGrid] = useState(true);
  const mode = session.mode;

  useEffect(() => {
    if (app) app.viewer.setGridVisible(grid);
  }, [grid, app]);

  const toggleMode = (m) => session.setMode(mode === m ? Mode.IDLE : m);

  return (
    <header className="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-line bg-panel px-3.5 py-2.5">
      <div className="flex items-center gap-2 text-sm font-bold">
        Draw Curve on Skull
        <span className="rounded-full border border-accent px-2 py-px text-[0.68rem] font-semibold tracking-wide text-accent uppercase">
          web
        </span>
      </div>

      <nav className="flex items-center gap-1.5" aria-label="Modes">
        <button
          className={`${BTN} ${mode === Mode.DRAW ? BTN_ACTIVE : ""}`}
          onClick={() => toggleMode(Mode.DRAW)}
          title="Draw mode (click skull to add points)"
        >
          ✏️ Draw
        </button>
        <button
          className={`${BTN} ${mode === Mode.MOVE ? BTN_ACTIVE : ""}`}
          onClick={() => toggleMode(Mode.MOVE)}
          title="Move mode (click a point, then a new spot)"
        >
          ✥ Move
        </button>
        <button
          className={`${BTN} ${mode === Mode.DELETE ? BTN_ACTIVE : ""}`}
          onClick={() => toggleMode(Mode.DELETE)}
          title="Delete mode (click near a point)"
        >
          🗑 Delete
        </button>
      </nav>

      <nav className="flex items-center gap-1.5" aria-label="Editing">
        <button
          className={BTN}
          disabled={!session.canUndo()}
          onClick={() => session.undo()}
          title="Undo (Z)"
        >
          ↩ Undo
        </button>
        <button
          className={BTN}
          disabled={session.points.length === 0}
          onClick={() => session.clearPoints()}
          title="Remove all points"
        >
          ✕ Clear
        </button>
      </nav>

      <nav className="flex items-center gap-1.5" aria-label="Curve">
        <button
          className={BTN}
          onClick={() => session.toggleCurve()}
          title="Show or hide the fitted curve (Enter)"
        >
          〰 {session.curveVisible ? "Hide Curve" : "Show Curve"}
        </button>
        <button
          className={`${BTN} border-accent/60`}
          onClick={onSave}
          title="Save all outputs as a ZIP (Ctrl+S)"
        >
          💾 Save
        </button>
      </nav>

      <nav className="flex items-center gap-1.5" aria-label="View">
        <button
          className={BTN}
          disabled={!app}
          onClick={() => app.viewer.frameSkull()}
          title="Frame the skull"
        >
          🎯 Frame
        </button>
        <label className="flex cursor-pointer items-center gap-1.5 text-sm text-dim select-none">
          <input
            type="checkbox"
            checked={grid}
            onChange={(e) => setGrid(e.target.checked)}
            className="accent-[#2b6cff]"
          />
          Grid
        </label>
        <button
          className={BTN}
          onClick={() => fileRef.current && fileRef.current.click()}
          title="Load a skull STL file"
        >
          📂 Load STL…
        </button>
        <input
          ref={fileRef}
          type="file"
          accept=".stl"
          hidden
          onChange={async (e) => {
            const f = e.target.files && e.target.files[0];
            if (f) await onLoadStlBuffer(await f.arrayBuffer(), f.name);
            e.target.value = "";
          }}
        />
      </nav>
    </header>
  );
}