import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { BufferAttribute, BufferGeometry } from "three";
import { CurveSession, Mode } from "../session.js";
import { parseStlInWorker } from "../stlparse.js";
import { meshFromStlGeometry } from "../geometry.js";
import { Interactor } from "../interact.js";
import { saveBundle } from "./saveflow.js";
import { useSessionVersion } from "./hooks.js";
import Toolbar from "./components/Toolbar.jsx";
import Sidebar from "./components/Sidebar.jsx";
import StatusBar from "./components/StatusBar.jsx";
import Viewport from "./components/Viewport.jsx";

/**
 * App shell: owns the CurveSession (framework-free state machine) and the
 * imperative three.js layer ({viewer, interactor}), wires them to React
 * components, and handles STL loading, saving and keyboard shortcuts.
 */
export default function App() {
  const session = useMemo(() => new CurveSession(), []);
  const version = useSessionVersion(session);

  const [app, setApp] = useState(null); // { viewer, interactor }
  const [status, setStatus] = useState("Starting…");
  const [stlName, setStlName] = useState(null);
  const [skullInfo, setSkullInfo] = useState("No STL loaded.");
  const [loading, setLoading] = useState(true);
  const [loaderText, setLoaderText] = useState("Loading skull…");

  const appRef = useRef(null);
  appRef.current = app;
  const usedNames = useMemo(() => new Set(), []);

  // Surface session messages in the status bar.
  useEffect(() => {
    const msg = session.takeMessage();
    if (msg) setStatus(msg);
  }, [version, session]);

  // Mirror session state into the imperative three.js viewer.
  useEffect(() => {
    if (!app) return;
    app.viewer.setPoints(session.points);
    app.viewer.setCurve(session.fit, session.curveVisible, session.mesh);
    // Live preview tube while drawing (session.preview is draw-mode only).
    app.viewer.setPreview(
      session.curveVisible ? null : session.preview,
      session.mesh
    );
  }, [version, app, session]);

  const loadStlBuffer = useCallback(
    async (buffer, name) => {
      const a = appRef.current;
      if (!a) return;
      setLoading(true);
      setLoaderText(`Loading ${name}…`);
      // Let the loader paint before the parse starts; parsing runs in a
      // worker so the UI stays responsive even on large patient scans.
      await new Promise((r) => setTimeout(r, 0));
      try {
        const parsed = await parseStlInWorker(buffer);
        if (parsed.error) throw new Error(parsed.error);
        const geometry = new BufferGeometry();
        geometry.setAttribute(
          "position",
          new BufferAttribute(parsed.positions, 3)
        );
        if (parsed.normals)
          geometry.setAttribute(
            "normal",
            new BufferAttribute(parsed.normals, 3)
          );
        const { nFacets } = a.viewer.loadSkull(geometry, name);
        session.setMesh(meshFromStlGeometry(geometry));
        setStlName(name);
        setSkullInfo(`${name} — ${nFacets.toLocaleString()} triangles`);
        setLoading(false);
        setStatus(
          `Loaded ${name} (${nFacets.toLocaleString()} triangles). Press Draw to start.${
            parsed.warning ? ` ${parsed.warning}` : ""
          }`
        );
      } catch (err) {
        // Always clear the overlay: a failed load must never leave the
        // spinner stuck over the viewport (the previous skull, if any,
        // stays loaded and usable).
        setLoading(false);
        setLoaderText("");
        setStatus(`Could not load ${name}: ${err.message}`);
      }
    },
    [session]
  );

  // Default skull shipped in public/data (gitignored; see web/README.md).
  useEffect(() => {
    if (!app) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("data/skull.stl");
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const buf = await res.arrayBuffer();
        if (cancelled) return;
        await loadStlBuffer(buf, "skull.stl");
      } catch {
        if (!cancelled) {
          setLoading(false);
          setLoaderText("");
          setStatus("No default skull found — use Load STL… to open a file.");
        }
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [app, loadStlBuffer]);

  const save = useCallback(() => {
    const a = appRef.current;
    if (!a) return;
    try {
      const zipName = saveBundle({
        session,
        viewer: a.viewer,
        stlName,
        usedNames,
      });
      setStatus(
        `Saved ${zipName}.zip (curve_3d.csv, clicked_points.csv, curve.mat, camera.json + 2 PNGs).`
      );
    } catch (err) {
      setStatus(err.message || `Save failed: ${err.message}`);
    }
  }, [session, stlName, usedNames]);

  // Keyboard shortcuts (mirrors the Python app).
  useEffect(() => {
    const onKey = (e) => {
      if (e.target instanceof HTMLElement && e.target.matches("input, textarea, select")) return;
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "y") {
        e.preventDefault();
        session.redo();
        return;
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === "z") {
        e.preventDefault();
        session.redo();
        return;
      }
      if (e.ctrlKey || e.metaKey || e.altKey) return;
      switch (e.key) {
        case "z":
        case "Z":
          session.undo();
          break;
        case "Enter":
          session.toggleCurve();
          break;
        case "Delete":
        case "Backspace": {
          e.preventDefault();
          const a = appRef.current;
          const pts = session.points;
          const target =
            a?.interactor.lastHit ?? (pts.length ? pts[pts.length - 1] : null);
          if (target) {
            const i = session.nearestPointIndex(target);
            if (i >= 0) session.deletePoint(i);
          } else {
            setStatus("No point to delete.");
          }
          break;
        }
        case "d":
        case "D":
          session.setMode(Mode.DRAW);
          break;
        case "m":
        case "M":
          session.setMode(Mode.MOVE);
          break;
        case "x":
        case "X":
          session.setMode(Mode.DELETE);
          break;
        case "Escape":
          session.setMode(Mode.IDLE);
          break;
        default:
          break;
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [session, save]);

  // Debug/test hook (used by the browser E2E harness).
  useEffect(() => {
    if (app) window.__app = { ...app, session, save };
  }, [app, session, save]);

  return (
    <div className="flex h-full flex-col bg-chrome text-ink">
      <Toolbar
        session={session}
        app={app}
        onSave={save}
        onLoadStlBuffer={loadStlBuffer}
      />
      <div className="flex min-h-0 flex-1">
        <Viewport
          session={session}
          onApp={setApp}
          onStatus={setStatus}
          loading={loading}
          loaderText={loaderText}
          onLoadStlBuffer={loadStlBuffer}
        />
        <Sidebar session={session} app={app} skullInfo={skullInfo} />
      </div>
      <StatusBar mode={session.mode} status={status} />
    </div>
  );
}