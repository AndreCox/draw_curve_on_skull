/**
 * Parse an STL ArrayBuffer in a worker module. Resolves with
 * { positions, normals, count } or { error }. The buffer is transferred
 * (zero-copy) and becomes unusable to the caller.
 */
export function parseStlInWorker(buffer) {
  return new Promise((resolve, reject) => {
    let worker;
    try {
      worker = new Worker(new URL("./stlWorker.js", import.meta.url), {
        type: "module",
      });
    } catch (err) {
      reject(err);
      return;
    }
    worker.onmessage = (e) => {
      worker.terminate();
      resolve(e.data);
    };
    worker.onerror = (e) => {
      worker.terminate();
      reject(new Error((e && e.message) || "STL worker failed"));
    };
    worker.postMessage(buffer, [buffer]);
  });
}