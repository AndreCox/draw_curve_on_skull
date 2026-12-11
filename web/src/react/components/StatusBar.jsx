import { Mode } from "../../session.js";

const MODE_HINTS = {
  [Mode.IDLE]: "Pick a mode to start editing.",
  [Mode.DRAW]: "Click on the skull to add points · right-click to finish · Z to undo",
  [Mode.MOVE]: "Click near a point, then click where it should move to.",
  [Mode.DELETE]: "Click near the point you want to delete.",
};

/** Bottom status bar: session message + per-mode hint. */
export default function StatusBar({ mode, status }) {
  return (
    <footer className="flex items-center justify-between gap-4 border-t border-line bg-panel px-3.5 py-1.5 text-xs">
      <span className="truncate text-dim">{status}</span>
      <span className="shrink-0 text-dim/70">{MODE_HINTS[mode] || ""}</span>
    </footer>
  );
}