"use client";

import { useCallback } from "react";
import { useAccount, useSwitchChain } from "wagmi";

import { INTUITION_CHAIN } from "@/lib/intuition/config";

/**
 * Shown when the wallet cannot be moved to the Intuition chain.
 *
 * The usual cause on mobile is a wallet that does not know the network: over
 * WalletConnect the session then excludes it and neither a switch nor an
 * add-network request can succeed until the user adds it and reconnects.
 */
export const INTUITION_CHAIN_UNAVAILABLE_MESSAGE =
  `Your wallet could not switch to ${INTUITION_CHAIN.name}. ` +
  `Add the network in your wallet (chain ID ${INTUITION_CHAIN.id}), reconnect, and try again.`;

/**
 * Returns a function that makes sure the connected wallet is on the
 * Intuition chain, requesting a switch only when it is actually needed.
 *
 * The current chain is read from the connector itself rather than wagmi's
 * `useChainId()`, which can be stale when several wallet extensions are
 * installed.
 *
 * Skipping the redundant switch matters on mobile: every wallet request
 * sends the user to their wallet app. A switch to the chain the wallet is
 * already on shows nothing there, and the browser is suspended in the
 * background before it can send the real transaction request.
 *
 * Throws if the switch is rejected or fails.
 */
export function useEnsureIntuitionChain(): () => Promise<void> {
  const { connector } = useAccount();
  const { switchChainAsync } = useSwitchChain();

  return useCallback(async () => {
    let walletChainId: number | null = null;
    try {
      walletChainId = (await connector?.getChainId()) ?? null;
    } catch {
      // Unknown chain — fall through and request the switch.
    }

    if (walletChainId === INTUITION_CHAIN.id) return;

    await switchChainAsync({ chainId: INTUITION_CHAIN.id });
  }, [connector, switchChainAsync]);
}
