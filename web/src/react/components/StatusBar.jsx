import { Mode } from "../../session.js";

const MODE_HINTS = {
  [Mode.IDLE]: "Pick a mode to start editing.",
  [Mode.DRAW]: "Click on the skull to add points · right-click to finish",
  [Mode.MOVE]: "Drag a point along the skull to move it · click near one to nudge",
  [Mode.DELETE]: "Click near the point you want to delete.",
};

/** Device LED per mode — amber working, red destructive. (Green idle LED
    removed on user request — glowing green circles read AI-generated.) */
const LED = {
  [Mode.DRAW]: "bg-[#ff9f0a] shadow-[0_0_6px_rgba(255,159,10,0.5)]",
  [Mode.MOVE]: "bg-[#ff9f0a] shadow-[0_0_6px_rgba(255,159,10,0.5)]",
  [Mode.DELETE]: "bg-[#d32f2f] shadow-[0_0_6px_rgba(211,47,47,0.5)]",
};

const KBD =
  "rounded border border-white/10 bg-white/[0.07] px-2 py-0.5 font-mono text-[0.68rem] leading-normal text-fog";

/** Bottom status bar (the charcoal base): session message + hint + shortcuts. */
export default function StatusBar({ mode, status }) {
  return (
    <footer className="flex items-center justify-between gap-4 bg-charcoal px-4 py-1.5 text-[0.72rem]">
      <span className="flex min-w-0 items-center gap-2">
        {LED[mode] && (
          <span
            className={`h-1.5 w-1.5 shrink-0 rounded-full ${LED[mode]}`}
            aria-hidden="true"
          />
        )}
        <span className="truncate text-fog">{status}</span>
      </span>
      <span className="hidden shrink-0 items-center gap-4 text-fog/85 lg:flex">
        <span className="truncate">{MODE_HINTS[mode] || ""}</span>
        <span className="flex items-center gap-1.5">
          <span className="flex items-center gap-1">
            <kbd className={KBD}>D</kbd>
            <kbd className={KBD}>M</kbd>
            <kbd className={KBD}>X</kbd>
          </span>
          modes
          <kbd className={KBD}>Z</kbd> undo
          <kbd className={KBD}>Ctrl+Shift+Z</kbd> redo
          <kbd className={KBD}>Enter</kbd> curve
          <kbd className={KBD}>Ctrl+S</kbd> save
          <kbd className={KBD}>Esc</kbd> idle
        </span>
      </span>
    </footer>
  );
}