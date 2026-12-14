"use client";

import { type ReactNode, useEffect } from "react";
import { WagmiProvider, useAccount, useConnections } from "wagmi";
import { RainbowKitProvider, darkTheme } from "@rainbow-me/rainbowkit";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";

import { walletConfig } from "@/lib/intuition/wallet";
import { setWalletClient } from "@/lib/intuition/client";
import { trace, traceProvider } from "@/lib/intuition/trace";

import "@rainbow-me/rainbowkit/styles.css";

/* ────────────────────────────
   Query Client (stable singleton)
──────────────────────────── */

const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      retry: 2,
    },
  },
});

/* ────────────────────────────
   Connector Sync
──────────────────────────── */

/**
 * Syncs the active wagmi connector's provider into the Intuition client.
 *
 * Uses the connector's `getProvider()` method to get the exact provider
 * the user connected with (MetaMask, Rabby, Phantom, etc.), then passes
 * it to our Intuition client to build a viem WalletClient from.
 */
function ConnectorSync() {
  const { connector, isConnected, address } = useAccount();

  useEffect(() => {
    if (!isConnected || !connector || !address) {
      setWalletClient(null);
      return;
    }

    let cancelled = false;

    void (async () => {
      try {
        const provider = await connector.getProvider();
        if (cancelled) return;
        // TEMPORARY diagnostics — remove before merging.
        trace("connector", { id: connector.id, type: connector.type, name: connector.name });
        traceProvider(provider, connector.id);
        if (connector.type === "walletConnect") {
          void ensureSessionSubscribed(provider as WalletConnectRelayHost).catch((error) => {
            trace("relay:ensure-error", { error: String(error).slice(0, 200) }); // TEMPORARY
          });
        }
        setWalletClient({ address: address as `0x${string}`, provider });
      } catch (err) {
        // Provider unavailable — wallet may be locked or disconnected
        if (!cancelled) setWalletClient(null);
      }
    })();

    return () => {
      cancelled = true;
      setWalletClient(null);
    };
  }, [connector, isConnected, address]);

  return null;
}

/* ────────────────────────────
   WalletConnect Resume
──────────────────────────── */

/** The parts of a WalletConnect provider needed to keep its relay link healthy. */
type WalletConnectRelayHost = {
  session?: { topic?: string };
  signer?: {
    client?: {
      core?: {
        relayer?: {
          restartTransport?: () => Promise<void>;
          subscribe?: (topic: string) => Promise<unknown>;
          connected?: boolean;
          subscriber?: { topics?: string[]; hasAnyTopics?: boolean };
        };
      };
    };
  };
};

/**
 * Make sure the relay delivers messages for the provider's active session.
 *
 * A restored session can end up without a relay subscription for its topic.
 * Requests are still published — the wallet shows them — but its responses
 * are never delivered, so every signature or transaction waits forever.
 * Subscribing again makes the relay deliver them, including missed ones.
 */
async function ensureSessionSubscribed(provider: WalletConnectRelayHost): Promise<void> {
  const topic = provider.session?.topic;
  const relayer = provider.signer?.client?.core?.relayer;
  if (!topic || !relayer?.subscribe) return;

  const subscribed = relayer.subscriber?.topics?.includes(topic) ?? false;
  trace("relay:ensure", { subscribed, connected: relayer.connected }); // TEMPORARY
  if (subscribed) return;

  await relayer.subscribe(topic);
  trace("relay:resubscribed", { topics: relayer.subscriber?.topics?.length }); // TEMPORARY
}

/** Ignore brief tab switches; a frozen socket needs a real trip to another app. */
const MIN_HIDDEN_MS_BEFORE_RESTART = 2_000;

/**
 * Reopens the WalletConnect relay socket when the page returns to the
 * foreground.
 *
 * Approving a request means leaving the browser for the wallet app. Mobile
 * browsers freeze the page meanwhile, and its relay socket dies without a
 * close event. WalletConnect does not react to the page becoming visible
 * again, so it keeps waiting on the dead socket and the wallet's response
 * (a signature, a transaction hash) never arrives. Restarting the transport
 * resubscribes and the relay delivers what was missed.
 */
function WalletConnectResume() {
  const { connector, isConnected } = useAccount();

  useEffect(() => {
    if (!isConnected || !connector || connector.type !== "walletConnect") return;

    let hiddenAt: number | null = null;

    const onVisibilityChange = () => {
      if (document.visibilityState === "hidden") {
        hiddenAt = Date.now();
        return;
      }
      if (hiddenAt === null) return;
      const hiddenFor = Date.now() - hiddenAt;
      hiddenAt = null;
      if (hiddenFor < MIN_HIDDEN_MS_BEFORE_RESTART) return;

      void (async () => {
        try {
          const provider = (await connector.getProvider()) as WalletConnectRelayHost;
          const relayer = provider.signer?.client?.core?.relayer;
          trace("relay:restart", { hiddenFor, connected: relayer?.connected }); // TEMPORARY
          await relayer?.restartTransport?.();
          await ensureSessionSubscribed(provider);
          trace("relay:restarted", { connected: relayer?.connected }); // TEMPORARY
        } catch (error) {
          // Offline or already reconnecting — WalletConnect retries on its own.
          trace("relay:restart-error", { error: String(error).slice(0, 200) }); // TEMPORARY
        }
      })();
    };

    document.addEventListener("visibilitychange", onVisibilityChange);
    return () => document.removeEventListener("visibilitychange", onVisibilityChange);
  }, [connector, isConnected]);

  return null;
}

/* ────────────────────────────
   Provider
──────────────────────────── */

export function WalletProvider({ children }: { children: ReactNode }) {
  return (
    <WagmiProvider config={walletConfig}>
      <QueryClientProvider client={queryClient}>
        <RainbowKitProvider
          coolMode
          modalSize="compact"
          theme={darkTheme({
            accentColor: "hsl(var(--primary))",
            borderRadius: "medium",
          })}
        >
          <ConnectorSync />
          <WalletConnectResume />
          {children}
        </RainbowKitProvider>
      </QueryClientProvider>
    </WagmiProvider>
  );
}
