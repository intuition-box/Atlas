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
import { connectorsForWallets, getWalletConnectConnector } from "@rainbow-me/rainbowkit";
import {
  baseAccount,
  injectedWallet,
  metaMaskWallet,
  rainbowWallet,
  safeWallet,
  walletConnectWallet,
} from "@rainbow-me/rainbowkit/wallets";
import { INTUITION_CHAIN } from "@/lib/intuition/config";
import { isMobileBrowserWithoutWallet, isMobileWalletBrowser } from "@/lib/intuition/platform";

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

/**
 * MetaMask, connected over WalletConnect in mobile browsers.
 *
 * RainbowKit's MetaMask wallet uses the MetaMask SDK on mobile. After a page
 * reload the SDK restores the account but reports its provider as
 * disconnected, and in that state it silently skips opening the MetaMask app
 * for transaction requests — the request is never shown to the user.
 *
 * WalletConnect sessions survive reloads, and requests are queued on the
 * relay, so they still show up in MetaMask even when the app has to be opened
 * by hand. Desktop and wallet in-app browsers keep RainbowKit's default.
 */
const metaMaskForPlatform: typeof metaMaskWallet = (params) => {
  const wallet = metaMaskWallet(params);
  if (!isMobileBrowserWithoutWallet()) return wallet;

  return {
    ...wallet,
    mobile: {
      getUri: (uri: string) => `metamask://wc?uri=${encodeURIComponent(uri)}`,
    },
    createConnector: getWalletConnectConnector({
      projectId: params.projectId,
      walletConnectParameters: params.walletConnectParameters,
    }),
  };
};

/**
 * RainbowKit wallet connectors: RainbowKit's default list, plus a direct
 * "Browser Wallet" entry inside a wallet's in-app browser.
 *
 * In an in-app browser the wallet is already in the page. Connecting to it
 * directly avoids WalletConnect, whose sessions some wallets (e.g. Rabby)
 * limit to their built-in chains, which rules out the Intuition network.
 * Desktop extensions are listed by RainbowKit on its own via EIP-6963.
 */
function buildRainbowKitConnectors(walletConnectProjectId: string) {
  const defaults = [safeWallet, rainbowWallet, baseAccount, metaMaskForPlatform, walletConnectWallet];

  return connectorsForWallets(
    [
      {
        groupName: "Popular",
        wallets: isMobileWalletBrowser() ? [injectedWallet, ...defaults] : defaults,
      },
    ],
    {
      appName: "Atlas",
      projectId: walletConnectProjectId,
      walletConnectParameters: {
        // wagmi treats a restored session as stale when the app's chain list
        // differs from the chains recorded for that connector, and then
        // disconnects it during reconnect. With a single fixed chain there is
        // nothing to go stale, and the disconnect can leave a session that is
        // no longer subscribed on the relay.
        isNewChainsStale: false,
      },
    },
  );
}

/* ────────────────────────────
   Wagmi Config
──────────────────────────── */

export const walletConfig = projectId
  ? createConfig({
      chains,
      transports,
      connectors: buildRainbowKitConnectors(projectId),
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
