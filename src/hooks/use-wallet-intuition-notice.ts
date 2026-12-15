"use client";

import { useQuery } from "@tanstack/react-query";
import { useAccount } from "wagmi";

import { INTUITION_CHAIN } from "@/lib/intuition/config";

/** The parts of a WalletConnect provider's session this hook reads. */
type WalletConnectSessionHost = {
  session?: {
    namespaces?: Record<string, { chains?: string[]; accounts?: string[] } | undefined>;
    peer?: { metadata?: { name?: string } };
  };
};

const INTUITION_CAIP2 = `eip155:${INTUITION_CHAIN.id}`;

/** Whether a WalletConnect session lets the app use the Intuition chain. */
function sessionCoversIntuition(session: NonNullable<WalletConnectSessionHost["session"]>): boolean {
  const eip155 = session.namespaces?.eip155;
  if (!eip155) return false;

  return (
    (eip155.chains ?? []).includes(INTUITION_CAIP2) ||
    (eip155.accounts ?? []).some((account) => account.startsWith(`${INTUITION_CAIP2}:`))
  );
}

/**
 * Returns a message to show when the connected wallet cannot publish, or
 * null when there is nothing to say.
 *
 * A WalletConnect session is limited to the chains the wallet granted when
 * it connected, and the app cannot widen it afterwards. Some wallets (e.g.
 * Rabby) only grant their built-in chains, which leaves out the Intuition
 * network: such a wallet can sign to link, but every publish is refused.
 * Inside the wallet's own browser the app talks to it directly and the
 * limit does not apply, so that is where the message sends the user.
 */
export function useWalletIntuitionNotice(): string | null {
  const { connector, address } = useAccount();

  const { data } = useQuery({
    queryKey: ["wallet-intuition-notice", connector?.uid ?? null, address ?? null],
    enabled: connector?.type === "walletConnect" && Boolean(address),
    staleTime: Infinity,
    queryFn: async (): Promise<string | null> => {
      const provider = (await connector?.getProvider()) as WalletConnectSessionHost | undefined;
      const session = provider?.session;
      if (!session || sessionCoversIntuition(session)) return null;

      const wallet = session.peer?.metadata?.name?.trim() || "This wallet";
      return (
        `${wallet} connected through WalletConnect without the ${INTUITION_CHAIN.name} network, ` +
        `so it can be linked but cannot publish from this browser. ` +
        `To publish with it, open Atlas in the wallet's in-app browser.`
      );
    },
  });

  return connector?.type === "walletConnect" ? (data ?? null) : null;
}
