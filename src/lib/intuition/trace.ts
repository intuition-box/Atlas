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

  const interesting = /transport|relay|socket|stalled|subscrib|internet|interrupted|attempt/i;
  for (const level of ["debug", "log", "info", "warn", "error"] as const) {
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
        if (interesting.test(text) && !text.includes("wallet-trace")) {
          trace("console", { level, line: text.slice(0, 170) });
        }
      } catch {
        // never break logging
      }
    };
  }
}

/* ── Page lifecycle + raw provider tracing (TEMPORARY) ── */

if (typeof window !== "undefined") {
  const nav = performance.getEntriesByType("navigation")[0] as PerformanceNavigationTiming | undefined;
  trace("page:load", { navType: nav?.type, path: window.location.pathname });
  document.addEventListener("visibilitychange", () => {
    trace("page:visibility", { state: document.visibilityState, focus: document.hasFocus() });
  });
  window.addEventListener("online", () => trace("page:online"));
  window.addEventListener("offline", () => trace("page:offline"));
  window.addEventListener("pagehide", () => trace("page:hide"));
}

type TraceableProvider = {
  request: (args: { method: string; params?: unknown }) => Promise<unknown>;
  on?: (event: string, listener: (...args: unknown[]) => void) => void;
  signer?: { client?: { core?: { relayer?: { on?: (e: string, l: () => void) => void; connected?: boolean } } } };
  session?: { namespaces?: Record<string, { chains?: string[]; accounts?: string[]; methods?: string[] }> };
  chainId?: unknown;
  __atlasTraced?: boolean;
};

/** Patch a wallet provider in place so every request through it is traced. */
export function traceProvider(input: unknown, label: string): void {
  const provider = input as TraceableProvider | null;
  if (!provider || typeof provider.request !== "function" || provider.__atlasTraced) return;
  provider.__atlasTraced = true;

  try {
    const eip155 = provider.session?.namespaces?.eip155;
    trace("provider:attach", {
      label,
      chainId: provider.chainId,
      sessionChains: eip155?.chains,
      sessionAccounts: eip155?.accounts?.map((a) => a.slice(0, 22)),
      relayerConnected: provider.signer?.client?.core?.relayer?.connected,
    });
  } catch (error) {
    trace("provider:attach-error", { error: describeError(error) });
  }

  const original = provider.request.bind(provider);
  provider.request = async (args) => {
    const quiet = args.method === "eth_chainId" || args.method === "eth_accounts";
    const started = Date.now();
    if (!quiet) {
      trace("wc:start", {
        method: args.method,
        visibility: document.visibilityState,
        focus: document.hasFocus(),
        relayerConnected: provider.signer?.client?.core?.relayer?.connected,
      });
    }
    try {
      const result = await original(args);
      if (!quiet) trace("wc:ok", { method: args.method, ms: Date.now() - started });
      return result;
    } catch (error) {
      trace("wc:error", { method: args.method, ms: Date.now() - started, error: describeError(error) });
      throw error;
    }
  };

  for (const event of ["connect", "disconnect", "chainChanged", "accountsChanged", "session_delete", "session_event"]) {
    try {
      provider.on?.(event, (payload: unknown) => {
        trace(`provider:${event}`, { payload: describeError(payload).slice(0, 120) });
      });
    } catch {
      // ignore
    }
  }
  const relayer = provider.signer?.client?.core?.relayer;
  for (const event of ["relayer_connect", "relayer_disconnect", "relayer_transport_closed", "relayer_connection_stalled"]) {
    try {
      relayer?.on?.(event, () => trace(`relay:${event}`));
    } catch {
      // ignore
    }
  }
}
