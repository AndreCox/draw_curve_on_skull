import { useEffect, useRef, useState } from "react";
import { Mode } from "../../session.js";
import {
  PencilIcon,
  MoveIcon,
  TrashIcon,
  UndoIcon,
  RedoIcon,
  ClearXIcon,
  CurveIcon,
  SaveIcon,
  FrameIcon,
  GridIcon,
  FolderIcon,
  SkullMark,
} from "./icons.jsx";

const GHOST =
  "inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[0.8rem] font-medium whitespace-nowrap text-dim transition-colors hover:bg-panel2 hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none disabled:cursor-default disabled:opacity-40 disabled:hover:bg-transparent disabled:hover:text-dim";

const MODES = [
  {
    m: Mode.DRAW,
    label: "Draw",
    Icon: PencilIcon,
    hint: "Draw mode — click the skull to add points (D)",
  },
  {
    m: Mode.MOVE,
    label: "Move",
    Icon: MoveIcon,
    hint: "Move mode — drag points along the skull to reposition them (M)",
  },
  {
    m: Mode.DELETE,
    label: "Delete",
    Icon: TrashIcon,
    hint: "Delete mode — click near a point to remove it (X)",
  },
];

const Divider = () => <div className="h-6 w-px shrink-0 bg-line" aria-hidden="true" />;

function GridToggle({ checked, onChange }) {
  return (
    <button
      role="switch"
      aria-checked={checked}
      onClick={() => onChange(!checked)}
      title="Show or hide the reference grid"
      className="inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2 py-1.5 text-[0.8rem] font-medium text-dim transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none"
    >
      <GridIcon size={15} className={checked ? "text-accent" : ""} />
      Grid
      <span
        className={`relative ml-0.5 h-4 w-7 rounded-full transition-colors ${
          checked ? "bg-accent" : "bg-line"
        }`}
      >
        <span
          className={`absolute top-0.5 h-3 w-3 rounded-full bg-white shadow transition-all ${
            checked ? "left-3.5" : "left-0.5"
          }`}
        />
      </span>
    </button>
  );
}

/** Top toolbar: brand, mode switch, edit actions, curve actions, view controls. */
export default function Toolbar({ session, app, onSave, onLoadStlBuffer }) {
  const fileRef = useRef(null);
  const [grid, setGrid] = useState(true);
  const mode = session.mode;

  useEffect(() => {
    if (app) app.viewer.setGridVisible(grid);
  }, [grid, app]);

  const toggleMode = (m) => session.setMode(mode === m ? Mode.IDLE : m);

  return (
    <header className="flex flex-wrap items-center gap-x-3 gap-y-2 border-b border-line bg-panel px-4 py-2">
      {/* Brand */}
      <div className="flex items-center gap-2.5 pr-1">
        <div className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-gradient-to-br from-accent to-[#8b5cf6] text-white shadow-md shadow-accent/25">
          <SkullMark size={19} />
        </div>
        <div className="leading-tight">
          <div className="text-[0.9rem] font-bold tracking-tight text-ink">
            Draw Curve on Skull
          </div>
          <div className="text-[0.6rem] font-semibold tracking-[0.16em] text-dim uppercase">
            Web edition
          </div>
        </div>
      </div>

      <Divider />

      {/* Mode segmented control */}
      <div
        className="flex items-center gap-0.5 rounded-xl border border-line bg-chrome p-1"
        role="group"
        aria-label="Modes"
      >
        {MODES.map(({ m, label, Icon, hint }) => {
          const active = mode === m;
          return (
            <button
              key={m}
              onClick={() => toggleMode(m)}
              title={hint}
              aria-pressed={active}
              className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-3 py-1.5 text-[0.8rem] font-medium transition-all focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${
                active
                  ? "bg-accent text-white shadow-sm shadow-accent/40"
                  : "text-dim hover:bg-panel2 hover:text-ink"
              }`}
            >
              <Icon size={15} />
              {label}
            </button>
          );
        })}
      </div>

      <Divider />

      {/* Editing */}
      <nav className="flex items-center gap-0.5" aria-label="Editing">
        <button
          className={GHOST}
          disabled={!session.canUndo()}
          onClick={() => session.undo()}
          title="Undo (Z)"
        >
          <UndoIcon size={15} /> Undo
        </button>
        <button
          className={GHOST}
          disabled={!session.canRedo()}
          onClick={() => session.redo()}
          title="Redo (Ctrl+Shift+Z)"
        >
          <RedoIcon size={15} /> Redo
        </button>
        <button
          className={GHOST}
          disabled={session.points.length === 0}
          onClick={() => session.clearPoints()}
          title="Remove all points"
        >
          <ClearXIcon size={15} /> Clear
        </button>
      </nav>

      <Divider />

      {/* Curve + save */}
      <nav className="flex items-center gap-1.5" aria-label="Curve">
        <button
          onClick={() => session.toggleCurve()}
          title="Show or hide the fitted curve (Enter)"
          aria-pressed={session.curveVisible}
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg px-2.5 py-1.5 text-[0.8rem] font-medium whitespace-nowrap transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${
            session.curveVisible
              ? "bg-accent/15 text-[#a8c2ff] ring-1 ring-accent/40"
              : "text-dim hover:bg-panel2 hover:text-ink"
          }`}
        >
          <CurveIcon size={15} />
          {session.curveVisible ? "Hide curve" : "Show curve"}
        </button>
        <button
          onClick={onSave}
          disabled={session.points.length < 2}
          title={
            session.points.length < 2
              ? "Place at least 2 points to save"
              : "Save all outputs as a ZIP (Ctrl+S)"
          }
          className={`inline-flex cursor-pointer items-center gap-1.5 rounded-lg bg-accent px-3 py-1.5 text-[0.8rem] font-semibold whitespace-nowrap text-white shadow-sm shadow-accent/30 transition-colors focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none ${
            session.points.length < 2
              ? "cursor-default opacity-40"
              : "hover:bg-[#4d86ff]"
          }`}
        >
          <SaveIcon size={15} /> Save
        </button>
      </nav>

      {/* View / file cluster */}
      <div className="ml-auto flex items-center gap-1.5">
        <button
          className={GHOST}
          disabled={!app}
          onClick={() => app.viewer.frameSkull()}
          title="Frame the skull"
        >
          <FrameIcon size={15} /> Frame
        </button>
        <GridToggle checked={grid} onChange={setGrid} />
        <button
          className={GHOST}
          onClick={() => fileRef.current && fileRef.current.click()}
          title="Load a skull STL file (or drop one on the viewport)"
        >
          <FolderIcon size={15} /> Load STL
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
      </div>
    </header>
  );
}