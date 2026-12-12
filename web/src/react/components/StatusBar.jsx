import { Mode } from "../../session.js";

const MODE_HINTS = {
  [Mode.IDLE]: "Pick a mode to start editing.",
  [Mode.DRAW]: "Click on the skull to add points · right-click to finish",
  [Mode.MOVE]: "Drag a point along the skull to move it · click near one to nudge",
  [Mode.DELETE]: "Click near the point you want to delete.",
};

const KBD =
  "rounded border border-line bg-panel2 px-1.5 py-px font-mono text-[0.64rem] leading-normal text-dim";

/** Bottom status bar: session message + per-mode hint + shortcut chips. */
export default function StatusBar({ mode, status }) {
  return (
    <footer className="flex items-center justify-between gap-4 border-t border-line bg-chrome px-4 py-1.5 text-[0.72rem]">
      <span className="flex min-w-0 items-center gap-2">
        <span
          className={`h-1.5 w-1.5 shrink-0 rounded-full ${
            mode === Mode.IDLE ? "bg-dim/50" : "bg-accent"
          }`}
          aria-hidden="true"
        />
        <span className="truncate text-dim">{status}</span>
      </span>
      <span className="hidden shrink-0 items-center gap-4 text-dim/80 lg:flex">
        <span className="truncate">{MODE_HINTS[mode] || ""}</span>
        <span className="flex items-center gap-1.5">
          <span className="flex items-center gap-1">
            <kbd className={KBD}>D</kbd>
            <kbd className={KBD}>M</kbd>
            <kbd className={KBD}>X</kbd>
          </span>
          modes
          <kbd className={KBD}>Z</kbd> undo
          <kbd className={KBD}>Ctrl+⇧+Z</kbd> redo
          <kbd className={KBD}>Enter</kbd> curve
          <kbd className={KBD}>Ctrl+S</kbd> save
          <kbd className={KBD}>Esc</kbd> idle
        </span>
      </span>
    </footer>
  );
}