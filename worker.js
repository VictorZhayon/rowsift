// Dedicated Web Worker for rowsift.wasm — keeps large CSV/TSV/NDJSON profiling
// and cleaning off the UI thread with dynamic output buffer doubling.

const MAX_OUT_BYTES = 64 * 1024 * 1024;

let ex = null;
let wasmMeta = null;
let wasmByteLength = 0;

// Keep the active dataset bytes in the worker so toggling cleaning rules,
// dedupe key, or column selection avoids re-transferring large files.
let currentBytes = null;
let currentPtr = 0;
let currentLen = 0;

function freeCurrent() {
  if (ex && currentPtr) {
    ex.blood_free(currentPtr, Math.max(1, currentLen));
    currentPtr = 0;
    currentLen = 0;
  }
  currentBytes = null;
}

function setCurrent(bytes) {
  freeCurrent();
  currentBytes = bytes;
  currentLen = bytes.byteLength;
  const allocLen = Math.max(1, currentLen);
  const ptr = ex.blood_alloc(allocLen, 1);
  if (!ptr) throw new Error("Out of WebAssembly memory for this file size.");
  new Uint8Array(ex.memory.buffer, ptr, currentLen).set(bytes);
  currentPtr = ptr;
}

function runWithGrow(initialCap, invoke) {
  if (!ex || currentBytes === null) {
    throw new Error("No dataset loaded in worker.");
  }
  if (currentLen === 0) {
    return new Uint8Array(0);
  }
  let cap = Math.min(MAX_OUT_BYTES, Math.max(64 * 1024, initialCap));
  while (cap <= MAX_OUT_BYTES) {
    const outPtr = ex.blood_alloc(cap, 1);
    if (!outPtr) throw new Error("Out of WebAssembly memory for output buffer.");
    try {
      const written = invoke(currentPtr, currentLen, outPtr, cap);
      if (written > 0) {
        return new Uint8Array(ex.memory.buffer, outPtr, written).slice();
      }
    } finally {
      ex.blood_free(outPtr, cap);
    }
    if (cap === MAX_OUT_BYTES) break;
    cap = Math.min(MAX_OUT_BYTES, cap * 2);
  }
  return null;
}

function withKeepSlice(keepCols, fn) {
  const arr = keepCols && keepCols.length > 0 ? Uint8Array.from(keepCols) : null;
  if (!arr) return fn(0, 0);
  const ptr = ex.blood_alloc(arr.byteLength, 1);
  if (!ptr) throw new Error("Out of WebAssembly memory for column mask.");
  try {
    new Uint8Array(ex.memory.buffer, ptr, arr.byteLength).set(arr);
    return fn(ptr, arr.byteLength);
  } finally {
    ex.blood_free(ptr, arr.byteLength);
  }
}

async function initWasm() {
  let meta = null;
  try {
    const mr = await fetch("./wasm-meta.json", { cache: "no-store" });
    if (mr.ok) meta = await mr.json();
  } catch {}
  const url = meta ? `./rowsift.wasm?v=${meta.rawBytes}-${meta.gzipBytes}` : "./rowsift.wasm";
  const res = await fetch(url, { cache: "no-cache" });
  if (!res.ok) throw new Error("rowsift.wasm not found — run ./build.sh first.");
  const bytes = await res.arrayBuffer();
  const { instance } = await WebAssembly.instantiate(bytes, {});
  ex = instance.exports;
  if (
    !ex.memory ||
    !ex.blood_alloc ||
    !ex.blood_free ||
    !ex.rowsift_analyze ||
    !ex.rowsift_clean ||
    !ex.rowsift_clean_ext ||
    !ex.rowsift_to_json
  ) {
    throw new Error("rowsift.wasm is missing expected v3 exports.");
  }
  wasmMeta = meta;
  wasmByteLength = bytes.byteLength;
}

self.addEventListener("message", async (ev) => {
  const msg = ev.data || {};
  const { id, type } = msg;

  try {
    if (type === "init") {
      await initWasm();
      self.postMessage({
        id,
        ok: true,
        meta: wasmMeta,
        rawBytes: wasmByteLength,
      });
      return;
    }

    if (type === "analyze") {
      const bytes = msg.bytes instanceof Uint8Array
        ? msg.bytes
        : new Uint8Array(msg.bytes || 0);
      setCurrent(bytes);

      const initialCap = 256 * 1024;
      const t0 = performance.now();
      const rawJson = runWithGrow(initialCap, (ip, il, op, ol) => ex.rowsift_analyze(ip, il, op, ol));
      const elapsedMs = performance.now() - t0;

      if (!rawJson) {
        self.postMessage({ id, ok: false, error: "Analysis report exceeded 64 MiB buffer limit." });
        return;
      }

      const buf = rawJson.buffer;
      self.postMessage({ id, ok: true, jsonBytes: rawJson, elapsedMs }, [buf]);
      return;
    }

    if (type === "clean") {
      const flags = msg.flags | 0;
      const keyCol = typeof msg.keyCol === "number" ? (msg.keyCol | 0) : -1;
      const keepCols = msg.keepCols || [];
      const initialCap = Math.max(64 * 1024, currentLen + 1024);
      const t0 = performance.now();
      const out = withKeepSlice(keepCols, (kp, kl) =>
        runWithGrow(initialCap, (ip, il, op, ol) => ex.rowsift_clean_ext(ip, il, op, ol, flags, keyCol, kp, kl))
      );
      const elapsedMs = performance.now() - t0;

      if (out === null) {
        self.postMessage({ id, ok: false, error: "Cleaned CSV exceeded 64 MiB buffer limit." });
        return;
      }

      // Count non-empty output lines quickly in the worker without decoding whole file on main thread.
      let nonEmptyLines = 0;
      let hasContent = false;
      for (let i = 0; i < out.byteLength; i++) {
        const b = out[i];
        if (b === 10) {
          if (hasContent) nonEmptyLines++;
          hasContent = false;
        } else if (b !== 13) {
          hasContent = true;
        }
      }
      if (hasContent) nonEmptyLines++;

      const buf = out.buffer;
      self.postMessage({ id, ok: true, bytes: out, nonEmptyLines, elapsedMs }, [buf]);
      return;
    }

    if (type === "to_json") {
      const flags = msg.flags | 0;
      const keyCol = typeof msg.keyCol === "number" ? (msg.keyCol | 0) : -1;
      const keepCols = msg.keepCols || [];
      const initialCap = Math.max(128 * 1024, currentLen * 2 + 1024);
      const t0 = performance.now();
      const out = withKeepSlice(keepCols, (kp, kl) =>
        runWithGrow(initialCap, (ip, il, op, ol) => ex.rowsift_to_json(ip, il, op, ol, flags, keyCol, kp, kl))
      );
      const elapsedMs = performance.now() - t0;

      if (out === null) {
        self.postMessage({ id, ok: false, error: "JSON export exceeded 64 MiB buffer limit." });
        return;
      }

      const buf = out.buffer;
      self.postMessage({ id, ok: true, bytes: out, elapsedMs }, [buf]);
      return;
    }

    self.postMessage({ id, ok: false, error: `Unknown worker message: ${type}` });
  } catch (err) {
    self.postMessage({
      id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
