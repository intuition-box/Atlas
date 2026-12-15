import { TriangleAlert } from "lucide-react";

import { cn } from "@/lib/utils";

/** Warning shown when the connected wallet cannot publish onchain. */
export function WalletNotice({ message, className }: { message: string; className?: string }) {
  return (
    <div
      role="status"
      className={cn(
        "flex items-start gap-2 rounded-lg border border-amber-400/40 bg-amber-400/10 p-3 text-left",
        className,
      )}
    >
      <TriangleAlert className="mt-0.5 size-4 shrink-0 text-amber-400" aria-hidden="true" />
      <p className="text-xs font-medium text-amber-400 break-words">{message}</p>
    </div>
  );
}
