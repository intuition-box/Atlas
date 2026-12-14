"use client";

import { useCallback, useEffect, useRef, useState } from "react";

import { IntuitionError } from "@/lib/intuition/types";

/**
 * True when wallet requests have to leave the browser for a wallet app:
 * a phone or tablet browser with no injected provider.
 *
 * Wallet in-app browsers inject a provider and prompt in place, and desktop
 * wallets prompt in an extension or via QR code, so neither needs a tap.
 */
function walletRequestsNeedTap(): boolean {
  if (typeof window === "undefined") return false;

  const ua = navigator.userAgent;
  const isMobile =
    /Android|iPhone|iPad|iPod/i.test(ua) ||
    // iPadOS reports a desktop user agent
    (/Macintosh/i.test(ua) && navigator.maxTouchPoints > 1);

  const hasInjectedProvider = "ethereum" in window && Boolean(window.ethereum);

  return isMobile && !hasInjectedProvider;
}

type PendingRequest = { label: string };

/**
 * Gate wallet requests behind a fresh tap on mobile.
 *
 * Mobile browsers only hand off to a wallet app when the hand-off closely
 * follows a user gesture. Publishing does several seconds of preparation
 * first, so by the time the transaction is requested the original tap no
 * longer counts and the wallet never opens.
 *
 * Pass `gate` as `beforeWalletRequest`. While `pending` is set, render a
 * button that calls `confirm`; the wallet request then follows that tap.
 * Where no tap is needed, `gate` resolves immediately.
 */
export function useWalletRequestGate() {
  const [pending, setPending] = useState<PendingRequest | null>(null);
  const settleRef = useRef<{ resolve: () => void; reject: (reason: unknown) => void } | null>(null);

  const gate = useCallback((label: string): Promise<void> => {
    if (!walletRequestsNeedTap()) return Promise.resolve();

    return new Promise<void>((resolve, reject) => {
      settleRef.current = { resolve, reject };
      setPending({ label });
    });
  }, []);

  /** Call from a click handler: releases the pending wallet request. */
  const confirm = useCallback(() => {
    const settle = settleRef.current;
    settleRef.current = null;
    setPending(null);
    settle?.resolve();
  }, []);

  /** Abort the pending wallet request, failing the operation as a user cancel. */
  const cancel = useCallback(() => {
    const settle = settleRef.current;
    settleRef.current = null;
    setPending(null);
    settle?.reject(new IntuitionError("USER_REJECTED", "Transaction was cancelled"));
  }, []);

  // Don't leave an operation waiting forever if the component goes away.
  useEffect(() => cancel, [cancel]);

  return { gate, pending, confirm, cancel };
}
