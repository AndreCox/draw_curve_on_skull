/**
 * React bridge for the framework-free CurveSession: re-renders the caller
 * whenever the session emits a change (version counter).
 */

import { useSyncExternalStore } from "react";

export function useSessionVersion(session) {
  return useSyncExternalStore(
    (onChange) => session.onChange(onChange),
    () => session.version
  );
}