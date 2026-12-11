import { useRef } from "react";

/** Right sidebar: skull info, curve length readout, clickable point list. */
export default function Sidebar({ session, app, skullInfo }) {
  const timerRef = useRef(null);
  const fit = session.fit;

  const highlightRow = (i) => {
    if (!app) return;
    app.viewer.setHighlight(i, session.points);
    clearTimeout(timerRef.current);
    timerRef.current = setTimeout(
      () => app.viewer.setHighlight(null, session.points),
      1500
    );
  };

  return (
    <aside className="flex w-[300px] max-w-[45vw] shrink-0 flex-col gap-2.5 overflow-hidden border-l border-line bg-panel p-3">
      <section className="rounded-lg border border-line bg-panel2 px-3 py-2.5">
        <h2 className="mb-1 text-[0.7rem] font-semibold tracking-wider text-dim uppercase">
          Skull
        </h2>
        <div className="text-sm break-all">{skullInfo}</div>
      </section>

      <section className="rounded-lg border border-line bg-panel2 px-3 py-2.5">
        <h2 className="mb-1 text-[0.7rem] font-semibold tracking-wider text-dim uppercase">
          Curve length
        </h2>
        <div
          className={`text-2xl ${fit ? "font-bold text-ink" : "font-normal text-dim"}`}
        >
          {fit ? `${fit.lengthMm.toFixed(2)} mm` : "—"}
        </div>
        <div className="mt-1 text-xs text-dim">
          Arc length of the fitted, projected, smoothed curve.
        </div>
      </section>

      <section className="flex min-h-0 grow flex-col rounded-lg border border-line bg-panel2 px-3 py-2.5">
        <h2 className="mb-1 text-[0.7rem] font-semibold tracking-wider text-dim uppercase">
          Points <span className="text-ink">{session.points.length}</span>
        </h2>
        <ol className="thin-scroll min-h-0 grow overflow-y-auto">
          {session.points.length === 0 && (
            <li className="px-2 py-1 text-xs text-dim italic">
              No points yet — press Draw and click on the skull.
            </li>
          )}
          {session.points.map((p, i) => (
            <li key={i}>
              <button
                className="w-full cursor-pointer rounded px-2 py-1 text-left hover:bg-accent/20"
                onClick={() => highlightRow(i)}
                title="Click to highlight in the viewport"
              >
                <span className="block font-mono text-[0.7rem] whitespace-nowrap text-ink">
                  {i + 1}. {p.map((v) => v.toFixed(2)).join(", ")}
                </span>
                {i === 0 && (
                  <span className="mt-0.5 inline-block rounded bg-[#ff00ff33] px-1.5 py-px text-[0.62rem] font-semibold text-[#ff77ff]">
                    burr hole
                  </span>
                )}
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-1 text-xs text-dim">
          First point = burr hole (magenta). Click a row to highlight it.
        </div>
      </section>
    </aside>
  );
}