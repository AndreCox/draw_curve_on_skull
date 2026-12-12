import { useRef } from "react";
import { CurveIcon, ListIcon, SkullMark, InfoIcon } from "./icons.jsx";

/** Small card shell used by the sidebar sections. */
function Card({
  icon,
  title,
  right,
  children,
  accentBar = false,
  className = "",
  bodyClassName = "",
}) {
  return (
    <section
      className={`flex flex-col overflow-hidden rounded-xl border border-line/80 bg-panel2/60 shadow-sm ${className}`}
    >
      {accentBar && (
        <div className="h-0.5 shrink-0 bg-gradient-to-r from-accent to-[#8b5cf6]" aria-hidden="true" />
      )}
      <header className="flex shrink-0 items-center gap-2 border-b border-line/60 px-3.5 py-2">
        <span className="text-accent">{icon}</span>
        <h2 className="text-[0.66rem] font-bold tracking-[0.14em] text-dim uppercase">
          {title}
        </h2>
        {right != null && <span className="ml-auto">{right}</span>}
      </header>
      <div className={`px-3.5 py-3 ${bodyClassName}`}>{children}</div>
    </section>
  );
}

/** Right sidebar: skull info, curve length readout, clickable point list. */
export default function Sidebar({ session, app, skullInfo }) {
  const timerRef = useRef(null);
  const fit = session.fit;
  // While drawing, show the provisional fit's length as a live estimate.
  const live = !fit && session.preview ? session.preview : null;
  const shown = fit || live;
  const [skullName, skullDetail] = skullInfo.split(" — ");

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
    <aside className="flex w-[320px] max-w-[45vw] shrink-0 flex-col gap-3 overflow-hidden border-l border-line bg-panel p-3">
      <Card icon={<SkullMark size={15} />} title="Skull">
        <div className="truncate text-sm font-semibold text-ink" title={skullName}>
          {skullName || skullInfo}
        </div>
        {skullDetail && (
          <div className="mt-1 inline-block rounded-full border border-line bg-panel px-2 py-px text-[0.66rem] font-medium text-dim">
            {skullDetail}
          </div>
        )}
      </Card>

      <Card
        icon={<CurveIcon size={15} />}
        title="Curve length"
        accentBar
        right={
          live ? (
            <span className="flex items-center gap-1.5 rounded-full bg-accent/15 px-2 py-px text-[0.6rem] font-bold tracking-wider text-[#a8c2ff] ring-1 ring-accent/30">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-accent" />
              LIVE
            </span>
          ) : null
        }
      >
        <div className="flex items-baseline gap-1.5">
          <span
            className={`text-[1.8rem] leading-none font-bold tracking-tight tabular-nums ${
              fit ? "text-ink" : live ? "text-ink/85" : "text-dim/50"
            }`}
          >
            {shown ? shown.lengthMm.toFixed(2) : "—"}
          </span>
          {shown && <span className="text-sm font-medium text-dim">mm</span>}
        </div>
        <div className="mt-2 text-[0.72rem] leading-snug text-dim">
          {live
            ? "Live estimate from the points so far — updates as you click."
            : "Arc length of the fitted, projected, smoothed curve."}
        </div>
      </Card>

      <Card
        icon={<ListIcon size={15} />}
        title="Points"
        right={
          <span className="rounded-full bg-accent/15 px-2 py-px text-[0.66rem] font-bold text-[#a8c2ff] ring-1 ring-accent/30">
            {session.points.length}
          </span>
        }
        className="flex min-h-0 grow flex-col"
        bodyClassName="flex min-h-0 grow flex-col"
      >
        <ol className="thin-scroll -mx-1.5 min-h-0 grow overflow-y-auto">
          {session.points.length === 0 && (
            <li className="rounded-lg border border-dashed border-line px-3 py-4 text-center text-[0.74rem] text-dim">
              No points yet — press <b className="text-ink">Draw</b> and click on
              the skull.
            </li>
          )}
          {session.points.map((p, i) => (
            <li key={i}>
              <button
                className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-accent/10 focus-visible:ring-2 focus-visible:ring-accent/50 focus-visible:outline-none"
                onClick={() => highlightRow(i)}
                title="Click to highlight in the viewport"
              >
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[0.62rem] font-bold ${
                    i === 0
                      ? "bg-fuchsia-500/20 text-fuchsia-300 ring-1 ring-fuchsia-500/40"
                      : "bg-accent/15 text-[#a8c2ff] ring-1 ring-accent/30"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-mono text-[0.72rem] tabular-nums text-ink/90">
                    {p.map((v) => v.toFixed(2)).join(", ")}
                  </span>
                  {i === 0 && (
                    <span className="mt-0.5 inline-block rounded-full border border-fuchsia-500/30 bg-fuchsia-500/10 px-1.5 py-px text-[0.6rem] font-semibold tracking-wide text-fuchsia-300">
                      burr hole
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex shrink-0 items-start gap-1.5 border-t border-line/60 pt-2 text-[0.68rem] leading-snug text-dim">
          <InfoIcon size={13} className="mt-px shrink-0" />
          <span>
            First point = burr hole (magenta). Click a row to highlight it in the
            viewport.
          </span>
        </div>
      </Card>
    </aside>
  );
}