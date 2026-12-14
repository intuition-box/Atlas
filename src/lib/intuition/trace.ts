/**
 * TEMPORARY wallet diagnostics — remove before merging.
 *
 * Buffers client-side wallet events and ships them to the server log so a
 * mobile publish attempt can be followed without remote debugging.
 */

import { apiPost } from "@/lib/api/client";

type TraceEvent = { t: number; event: string; data?: Record<string, unknown> };

const buffer: TraceEvent[] = [];
let timer: ReturnType<typeof setTimeout> | null = null;
let flushing = false;

async function flush(): Promise<void> {
  timer = null;
  if (flushing || buffer.length === 0) return;
  flushing = true;
  const events = buffer.splice(0, buffer.length);
  try {
    await apiPost(
      "/api/debug/trace",
      { ua: navigator.userAgent, events },
      { maxRetries: 0, timeoutMs: 10_000 },
    );
  } catch {
    // Diagnostics must never break the app.
  } finally {
    flushing = false;
    if (buffer.length > 0 && !timer) timer = setTimeout(flush, 300);
  }
}

/** Record a diagnostic event (client only; no-op on the server). */
export function trace(event: string, data?: Record<string, unknown>): void {
  if (typeof window === "undefined") return;
  buffer.push({ t: Date.now(), event, data });
  if (!timer) timer = setTimeout(flush, 300);
}

/** Short, safe description of an unknown error. */
export function describeError(error: unknown): string {
  if (error instanceof Error) return `${error.name}: ${error.message}`.slice(0, 400);
  try {
    return JSON.stringify(error).slice(0, 400);
  } catch {
    return String(error).slice(0, 400);
  }
}

/* ── Capture the MetaMask SDK's own debug output (TEMPORARY) ── */

if (typeof window !== "undefined") {
  try {
    // The SDK logs through the `debug` package, enabled via localStorage.
    window.localStorage.setItem("debug", "MM_SDK");
  } catch {
    // Storage unavailable — skip SDK logs.
  }

  const interesting = /RCPMS|PlatfformManager|openDeeplink|deeplink|paused|resume/i;
  for (const level of ["debug", "log"] as const) {
    const original = console[level].bind(console);
    console[level] = (...args: unknown[]) => {
      original(...args);
      try {
        const text = args
          .filter((a) => typeof a === "string")
          .join(" ")
          .replace(/%c/g, "")
          .replace(/color: [^;]+;?/g, "")
          .trim();
        // Truncated on purpose: full lines can carry channel ids and payloads.
        if (text.includes("MM_SDK") && interesting.test(text)) trace("sdk", { line: text.slice(0, 170) });
      } catch {
        // never break logging
      }
    };
  }
}
