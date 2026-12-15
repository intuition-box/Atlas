"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import { useAccount, useSignMessage, useDisconnect } from "wagmi";
import { useConnectModal } from "@rainbow-me/rainbowkit";
import { Loader2, Wallet } from "lucide-react";
import { toHex } from "viem";

import { WalletNotice } from "@/components/attestation/wallet-notice";
import { useWalletIntuitionNotice } from "@/hooks/use-wallet-intuition-notice";

import { apiGet, apiPost } from "@/lib/api/client";
import { trace, describeError } from "@/lib/intuition/trace"; // TEMPORARY diagnostics
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EncryptedText } from "@/components/ui/encrypted-text";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from "@/components/ui/alert-dialog";

/* ────────────────────────────
   Types
──────────────────────────── */

type WalletRow = {
  address: string;
  linkedAt: string;
};

type WalletMeResponse = {
  wallets: WalletRow[];
};

type RequestMessageResponse = {
  message: string;
  ts: number;
  nonce: string;
  validUntil: number;
};

type LinkResponse = {
  linked: boolean;
  address: string;
};

type Status = {
  type: "idle" | "linking" | "unlinking" | "success" | "error";
  message?: string;
  /** The wallet address this status relates to. */
  address?: string;
};

/* ────────────────────────────
   Helpers
──────────────────────────── */

function truncateAddress(address: string): string {
  if (address.length <= 10) return address;
  return `${address.slice(0, 6)}…${address.slice(-4)}`;
}

/** The wallet is on a chain this app does not configure, so wagmi refuses to use it. */
function isChainError(error: unknown): boolean {
  const name = error instanceof Error ? error.name : "";
  return (
    name === "SwitchChainError" ||
    name === "ChainNotConfiguredError" ||
    name === "ConnectorChainMismatchError"
  );
}

/** The user declined the request in their wallet. */
function isUserRejection(error: unknown): boolean {
  const e = error as { name?: string; code?: number } | null;
  return e?.name === "UserRejectedRequestError" || e?.code === 4001;
}

/* ────────────────────────────
   Component
──────────────────────────── */

/**
 * Wallet management card for the user settings page.
 *
 * Displays all linked wallets in a grid with unlink buttons,
 * plus a card to connect and link a new wallet.
 */
export function WalletLinkSection() {
  const { data: session, update: refreshSession } = useSession();
  const { address: connectedAddress, isConnected, connector } = useAccount();
  const walletNotice = useWalletIntuitionNotice();
  const signMessage = useSignMessage();
  const disconnectWallet = useDisconnect();
  const { openConnectModal } = useConnectModal();

  const sessionWallet = session?.user?.walletAddress;
  const [wallets, setWallets] = useState<WalletRow[]>(
    sessionWallet ? [{ address: sessionWallet, linkedAt: "" }] : []
  );
  const [loading, setLoading] = useState(true);
  const [status, setStatus] = useState<Status>({ type: "idle" });
  const [pendingLink, setPendingLink] = useState(false);
  const [unlinkDialogOpen, setUnlinkDialogOpen] = useState<string | null>(null);

  const mountedRef = useRef(true);
  useEffect(() => {
    mountedRef.current = true;
    return () => { mountedRef.current = false; };
  }, []);

  /* ────────── Fetch linked wallets ────────── */

  const fetchWallets = useCallback(async () => {
    const result = await apiGet<WalletMeResponse>("/api/wallet/me");
    if (!mountedRef.current) return;

    if (result.ok) {
      setWallets(result.value.wallets);
    }
    setLoading(false);
  }, []);

  useEffect(() => {
    fetchWallets();
  }, [fetchWallets]);

  /* ────────── Link flow ────────── */

  const linkWallet = useCallback(async (addr: string) => {
    if (!mountedRef.current) return;
    setStatus({ type: "linking", message: "Requesting message…", address: addr });
    trace("link:start", { visibility: document.visibilityState });

    // 1. Request message
    const msgResult = await apiPost<RequestMessageResponse>(
      "/api/wallet/request-message",
      { address: addr },
    );
    trace("link:message", { ok: msgResult.ok, mounted: mountedRef.current });
    if (!msgResult.ok) {
      if (mountedRef.current) {
        setStatus({ type: "error", message: "Failed to request message", address: addr });
      }
      return;
    }

    // 2. Sign message
    if (mountedRef.current) {
      setStatus({ type: "linking", message: "Please sign the message in your wallet…", address: addr });
    }

    let signature: string;
    try {
      try {
        signature = await signMessage.mutateAsync({ message: msgResult.value.message });
      } catch (error) {
        if (!isChainError(error) || !connector) throw error;

        // The wallet is connected on a chain this app does not configure
        // (e.g. it does not know the Intuition network), which makes wagmi
        // refuse to sign. Ownership proofs are not chain-specific, so ask the
        // wallet directly instead.
        trace("link:sign-direct", { reason: error instanceof Error ? error.name : "unknown" }); // TEMPORARY
        const provider = (await connector.getProvider()) as {
          request: (args: { method: string; params: unknown[] }) => Promise<unknown>;
        };
        const result = await provider.request({
          method: "personal_sign",
          params: [toHex(msgResult.value.message), addr],
        });
        if (typeof result !== "string") throw new Error("Wallet returned an invalid signature");
        signature = result;
      }
      trace("link:signed", { mounted: mountedRef.current });
    } catch (error) {
      trace("link:sign-error", { error: describeError(error) });
      if (mountedRef.current) {
        setStatus({
          type: "error",
          message: isUserRejection(error) ? "Signing cancelled" : "Signing failed",
          address: addr,
        });
      }
      return;
    }

    // 3. Submit to link endpoint
    if (mountedRef.current) {
      setStatus({ type: "linking", message: "Verifying…", address: addr });
    }

    const linkResult = await apiPost<LinkResponse>("/api/wallet/link", {
      address: addr,
      message: msgResult.value.message,
      signature,
    });

    trace("link:result", { ok: linkResult.ok, mounted: mountedRef.current, error: linkResult.ok ? undefined : describeError(linkResult.error) });
    if (!mountedRef.current) return;

    if (linkResult.ok) {
      // The session carries the linked wallet address, and publishing reads it
      // from there. It otherwise only refreshes when the window regains focus,
      // which never happens in a wallet's in-app browser (no app switch).
      void refreshSession();
      await fetchWallets();
      setStatus({ type: "success", message: "Wallet linked!", address: addr });
      setTimeout(() => {
        if (mountedRef.current) setStatus({ type: "idle" });
      }, 3_000);
    } else {
      setStatus({ type: "error", message: "Failed to link wallet", address: addr });
    }
  }, [signMessage, connector, fetchWallets, refreshSession]);

  /* ────────── Auto-link after connect ────────── */

  useEffect(() => {
    if (pendingLink && isConnected && connectedAddress) {
      setPendingLink(false);
      linkWallet(connectedAddress);
    }
  }, [pendingLink, isConnected, connectedAddress, linkWallet]);

  /* ────────── Connect + link ────────── */

  const handleConnectAndLink = useCallback(() => {
    if (isConnected && connectedAddress) {
      linkWallet(connectedAddress);
    } else {
      setPendingLink(true);
      openConnectModal?.();
    }
  }, [isConnected, connectedAddress, linkWallet, openConnectModal]);

  /* ────────── Unlink flow ────────── */

  const handleUnlink = useCallback(async (address: string) => {
    setStatus({ type: "unlinking", message: "Unlinking…", address });

    const result = await apiPost<{ unlinked: boolean }>("/api/wallet/unlink", {
      address,
    });

    if (!mountedRef.current) return;

    if (result.ok) {
      if (connectedAddress?.toLowerCase() === address.toLowerCase()) {
        disconnectWallet.mutate();
      }
      void refreshSession();
      setStatus({ type: "success", message: "Wallet unlinked", address });
      setTimeout(async () => {
        if (!mountedRef.current) return;
        await fetchWallets();
        setStatus({ type: "idle" });
      }, 3_000);
    } else {
      setStatus({ type: "error", message: "Failed to unlink wallet", address });
    }
  }, [connectedAddress, disconnectWallet, fetchWallets, refreshSession]);

  /* ────────── Render ────────── */

  const isWorking = status.type === "linking" || status.type === "unlinking";

  // Check if the currently connected wallet is already linked
  const connectedIsLinked = connectedAddress
    ? wallets.some((w) => w.address === connectedAddress.toLowerCase())
    : false;

  return (
    <Card data-tour="settings-wallets">
      <CardHeader>
        <CardTitle>Wallets</CardTitle>
        <CardDescription>Link wallets for attestation minting and identity verification.</CardDescription>
      </CardHeader>

      <CardContent>
        <div className="grid gap-3 sm:grid-cols-2">
          {/* Linked wallet cards */}
          {wallets.map((wallet) => {
            const walletStatus =
              status.address?.toLowerCase() === wallet.address.toLowerCase() &&
              status.type !== "idle" && status.type !== "linking"
                ? status
                : null;

            return (
              <div
                key={wallet.address}
                className="relative overflow-hidden rounded-lg border border-border/60 p-3 text-sm"
              >
                <h2 className="text-xs font-medium text-muted-foreground mb-3">Linked</h2>
                <div className="flex items-center justify-between gap-2">
                  <div className="flex items-center gap-2 min-w-0">
                    <Wallet className="size-4 shrink-0 text-muted-foreground" />
                    <EncryptedText
                      text={truncateAddress(wallet.address)}
                      scrambleOnly={loading}
                      scrambleOneChar={loading}
                      revealDelayMs={40}
                      flipDelayMs={30}
                      className="font-mono text-sm"
                    />
                  </div>
                  <AlertDialog
                    open={unlinkDialogOpen === wallet.address}
                    onOpenChange={(open) => setUnlinkDialogOpen(open ? wallet.address : null)}
                  >
                    <AlertDialogTrigger
                      render={
                        <Button
                          variant="destructive"
                          size="xs"
                          disabled={status.type === "unlinking"}
                        />
                      }
                    >
                      {status.type === "unlinking" && status.address?.toLowerCase() === wallet.address.toLowerCase() ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        "Unlink"
                      )}
                    </AlertDialogTrigger>
                    <AlertDialogContent>
                      <AlertDialogHeader>
                        <AlertDialogTitle>Unlink wallet?</AlertDialogTitle>
                        <AlertDialogDescription>
                          This will disconnect {truncateAddress(wallet.address)} from your account.
                          You can always link it again later.
                        </AlertDialogDescription>
                      </AlertDialogHeader>
                      <AlertDialogFooter>
                        <AlertDialogCancel>Cancel</AlertDialogCancel>
                        <AlertDialogAction
                          variant="destructive"
                          onClick={() => {
                            setUnlinkDialogOpen(null);
                            handleUnlink(wallet.address);
                          }}
                        >
                          Unlink
                        </AlertDialogAction>
                      </AlertDialogFooter>
                    </AlertDialogContent>
                  </AlertDialog>
                </div>

                {walletStatus?.message ? (
                  <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-card/80 backdrop-blur-sm">
                    <p
                      className={`text-xs font-medium ${
                        walletStatus.type === "error"
                          ? "text-destructive"
                          : walletStatus.type === "success"
                            ? "text-emerald-500"
                            : "text-muted-foreground"
                      }`}
                    >
                      {walletStatus.message}
                    </p>
                  </div>
                ) : null}
              </div>
            );
          })}

          <div className="relative overflow-hidden rounded-lg border border-dashed border-amber-400/40 p-3 text-sm">
            <h2 className="text-xs font-medium text-amber-400/70 mb-3">Connect</h2>
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Wallet className="size-4 shrink-0 text-amber-400" />
                <EncryptedText
                  text="0x0000…0000"
                  scrambleOnly
                  scrambleOneChar
                  className="font-mono text-sm text-amber-400"
                />
              </div>
              <Button
                size="xs"
                onClick={handleConnectAndLink}
                disabled={isWorking || loading}
                className="bg-amber-400/15 text-amber-400 hover:bg-amber-400/25"
              >
                {status.type === "linking" ? (
                  <>
                    <Loader2 className="size-4 animate-spin" />
                    Linking…
                  </>
                ) : (
                  "Add wallet"
                )}
              </Button>
            </div>

            {/* Overlay: linking progress + errors for wallets not yet in the list */}
            {status.message &&
              (status.type === "linking" ||
                (status.type === "error" && status.address && !wallets.some((w) => w.address.toLowerCase() === status.address!.toLowerCase()))) ? (
              <div className="absolute inset-0 flex items-center justify-center rounded-lg bg-card/80 backdrop-blur-sm">
                <p
                  className={`text-xs font-medium ${
                    status.type === "error" ? "text-destructive" : "text-muted-foreground"
                  }`}
                >
                  {status.message}
                </p>
              </div>
            ) : null}
          </div>

          {walletNotice ? <WalletNotice message={walletNotice} /> : null}

          {wallets.length > 0 ? (
            <p className="text-xs text-muted-foreground">
              With a linked wallet, other users can already make onchain claims about you.
            </p>
          ) : null}
        </div>
      </CardContent>
    </Card>
  );
}
