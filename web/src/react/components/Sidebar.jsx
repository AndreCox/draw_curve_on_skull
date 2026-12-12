import { useRef } from "react";
import { CurveIcon, ListIcon, InfoIcon } from "./icons.jsx";

/** Soft-shadow card: molded white surface, quiet ordinal badge (01/02/03). */
function Card({ icon, title, right, num, children, className = "", bodyClassName = "" }) {
  return (
    <section
      className={`flex flex-col overflow-hidden rounded-[18px] bg-surface shadow-[0_1px_2px_rgba(28,28,30,0.05),0_4px_16px_rgba(28,28,30,0.07)] ${className}`}
    >
      <header className="flex shrink-0 items-center gap-2 px-4 pt-3.5 pb-1">
        <span className="text-faint">{icon}</span>
        <h2 className="text-[0.66rem] font-bold tracking-[0.12em] text-dim uppercase">
          {title}
        </h2>
        <span className="ml-auto flex items-center gap-1.5">
          {right != null && right}
          {num != null && (
            <span className="rounded-full border border-line px-[7px] py-px font-mono text-[0.58rem] text-faint">
              {num}
            </span>
          )}
        </span>
      </header>
      <div className={`px-4 pt-1.5 pb-4 ${bodyClassName}`}>{children}</div>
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
    <aside className="flex w-[320px] max-w-[45vw] shrink-0 flex-col gap-3.5 overflow-hidden bg-canvas p-3.5">
      <Card icon={<span className="grid h-[18px] w-[18px] place-items-center overflow-hidden rounded-[4px] bg-black"><img src="/brand/brand-mark-chip-dark.svg" alt="" className="h-full w-full" /></span>} title="Specimen" num="01">
        <div className="truncate text-[0.85rem] font-semibold tracking-tight text-ink" title={skullName}>
          {skullName || skullInfo}
        </div>
        {skullDetail && (
          <div className="mt-1.5 inline-block rounded-full bg-surface2 px-2 py-px text-[0.66rem] font-medium text-dim">
            {skullDetail}
          </div>
        )}
      </Card>

      <Card
        icon={<CurveIcon size={15} />}
        title="Curve length"
        num="02"
        right={
          live ? (
            <span className="flex items-center gap-1.5 rounded-full bg-surface2 px-2 py-px text-[0.6rem] font-bold tracking-wider text-dim ring-1 ring-line">
              <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-mag" />
              LIVE
            </span>
          ) : null
        }
      >
        <div className="flex items-baseline gap-1.5">
          <span
            className={`font-mono text-[1.85rem] leading-none font-semibold tracking-tight tabular-nums ${
              fit ? "text-ink" : live ? "text-ink/80" : "text-faint"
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
        num="03"
        right={
          <span className="rounded-full border border-line px-2 py-px font-mono text-[0.62rem] font-semibold text-dim">
            {session.points.length}
          </span>
        }
        className="min-h-0 grow"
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
                className="group flex w-full cursor-pointer items-center gap-2.5 rounded-lg px-1.5 py-1.5 text-left transition-colors hover:bg-surface2 focus-visible:ring-2 focus-visible:ring-accent/40 focus-visible:outline-none"
                onClick={() => highlightRow(i)}
                title="Click to highlight in the viewport"
              >
                <span
                  className={`grid h-5 w-5 shrink-0 place-items-center rounded-full text-[0.64rem] font-semibold tabular-nums ${
                    i === 0
                      ? "bg-mag/10 text-mag ring-1 ring-mag/30"
                      : "bg-surface2 text-dim ring-1 ring-line"
                  }`}
                >
                  {i + 1}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[0.74rem] tabular-nums text-ink/80">
                    {p.map((v) => v.toFixed(2)).join(", ")}
                  </span>
                  {i === 0 && (
                    <span className="mt-0.5 inline-block rounded-full border border-mag/30 bg-mag/10 px-1.5 py-px text-[0.6rem] font-semibold tracking-wide text-mag">
                      burr hole
                    </span>
                  )}
                </span>
              </button>
            </li>
          ))}
        </ol>
        <div className="mt-2 flex shrink-0 items-start gap-1.5 border-t border-line pt-2 text-[0.68rem] leading-snug text-dim">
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