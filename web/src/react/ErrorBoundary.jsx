import { Component } from "react";

/**
 * Catches render-phase crashes anywhere below it and shows a recoverable
 * error card instead of unmounting the whole app (which used to blank the
 * sidebar/viewport with no way back). The button does a full reload — the
 * one recovery that always works, including after hot-update drift.
 */
export default class ErrorBoundary extends Component {
  constructor(props) {
    super(props);
    this.state = { error: null };
  }

  static getDerivedStateFromError(error) {
    return { error };
  }

  componentDidCatch(error, info) {
    // Keep the trail for debugging (browser console + bug reports).
    console.error("Draw Curve on Skull crashed:", error, info);
  }

  render() {
    const { error } = this.state;
    if (!error) return this.props.children;
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 bg-chrome p-10 text-center text-ink">
        <div className="text-lg font-bold">Something went wrong</div>
        <div className="max-w-md text-sm leading-relaxed text-dim">
          The interface hit an unexpected error and stopped rendering. Your
          points and curve live in memory — reload to start fresh (saved
          exports are unaffected).
        </div>
        <code className="max-w-lg overflow-hidden text-ellipsis rounded-lg border border-line bg-panel px-3 py-2 font-mono text-[0.72rem] text-dim">
          {String(error && error.message ? error.message : error)}
        </code>
        <button
          onClick={() => window.location.reload()}
          className="cursor-pointer rounded-lg bg-accent px-4 py-2 text-sm font-semibold text-white shadow-sm shadow-accent/30 transition-colors hover:bg-[#4d86ff] focus-visible:ring-2 focus-visible:ring-accent/60 focus-visible:outline-none"
        >
          Reload the app
        </button>
      </div>
    );
  }
}