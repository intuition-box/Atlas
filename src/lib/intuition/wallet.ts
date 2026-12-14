/**
 * Intuition – Wallet Infrastructure Layer
 *
 * Responsibilities:
 *  - Wagmi configuration
 *  - Transport strategy
 *  - Connector setup
 *  - Safe chain enforcement
 *
 * This file MUST NOT contain protocol logic.
 */

import {
  type Transport,
  http,
  fallback,
  createConfig,
} from "wagmi";
import { injected, coinbaseWallet } from "wagmi/connectors";
import { getDefaultConfig } from "@rainbow-me/rainbowkit";
import { INTUITION_CHAIN } from "@/lib/intuition/config";

/* ────────────────────────────
   Chain Definition
──────────────────────────── */

const chains = [INTUITION_CHAIN] as const;

type ChainId = typeof INTUITION_CHAIN.id;

/* ────────────────────────────
   Transport Strategy
──────────────────────────── */

const rpcUrls = INTUITION_CHAIN.rpcUrls.default.http;

const transports: Record<ChainId, Transport> = {
  [INTUITION_CHAIN.id]: fallback(
    rpcUrls.map((url) =>
      http(url, {
        timeout: 8_000,
        retryCount: 2,
        retryDelay: 250,
      })
    )
  ),
} as Record<ChainId, Transport>;

/* ────────────────────────────
   Connector Strategy
──────────────────────────── */

const projectId =
  typeof window !== "undefined"
    ? process.env.NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID
    : undefined;

/**
 * Fallback connectors, used only when no WalletConnect project ID is set.
 *
 * Without a project ID there is no WalletConnect, so mobile browsers (which
 * have no injected provider) can only connect from inside a wallet's in-app
 * browser. Set NEXT_PUBLIC_WALLETCONNECT_PROJECT_ID to enable mobile wallets.
 */
function buildConnectors() {
  return [injected(), coinbaseWallet({ appName: "Atlas" })];
}

/* ────────────────────────────
   Wagmi Config
──────────────────────────── */

export const walletConfig = projectId
  ? getDefaultConfig({
      appName: "Atlas",
      projectId,
      chains,
      transports,
      ssr: true,
    })
  : createConfig({
      chains,
      transports,
      connectors: buildConnectors(),
      ssr: true,
    });

/* ────────────────────────────
   Public Helpers
──────────────────────────── */

export function getIntuitionChainId() {
  return INTUITION_CHAIN.id;
}
