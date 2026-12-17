import { Prisma } from "@prisma/client";
import { z } from "zod";

import { api, okJson, errJson } from "@/lib/api/server";
import { db } from "@/lib/db/client";

export const runtime = "nodejs";

const ItemSchema = z.object({
  attestationId: z.string().trim().min(1),
  /** Null when the position was already onchain and no new transaction was sent. */
  txHash: z.string().trim().min(1).nullable(),
  onchainId: z.string().trim().min(1).optional(),
});

const BodySchema = z.object({
  items: z
    .array(ItemSchema)
    .min(1)
    .max(500)
    .refine(
      (items) =>
        new Set(items.map((i) => i.attestationId)).size === items.length,
      { message: "Duplicate attestation IDs" },
    ),
});

type BatchMintOk = {
  minted: Array<{
    id: string;
    mintedAt: string;
    mintTxHash: string | null;
    onchainId: string | null;
  }>;
  skipped: string[];
};

type UpdatedRow = {
  id: string;
  mintedAt: Date;
  mintTxHash: string | null;
  onchainId: string | null;
};

/**
 * POST /api/attestation/batch-mint
 *
 * Persists batch mint results to the database.
 * Called after the client successfully mints triples on-chain via the Intuition SDK.
 *
 * Flow:
 * 1. Client calls batchCreateAttestations() → gets txHash + onchainIds
 * 2. Client calls this endpoint with the results
 * 3. We persist mintedAt, mintTxHash, onchainId for each attestation
 *
 * All rows are updated in a single statement: a per-row interactive
 * transaction exceeded Prisma's 5 s limit for large carts, which rolled back
 * the whole save after the attestations were already onchain.
 *
 * Idempotent: already-minted, revoked or foreign items are returned in `skipped`.
 */
export const POST = api(
  BodySchema,
  async (ctx) => {
    const { viewerId, json } = ctx;
    const { items } = json;

    const values = Prisma.join(
      items.map(
        (i) =>
          Prisma.sql`(${i.attestationId}, ${i.txHash}, ${i.onchainId ?? null})`,
      ),
    );

    const rows = await db.$queryRaw<UpdatedRow[]>`
    UPDATE "Attestation" AS a
    SET "mintedAt" = NOW(),
        "mintTxHash" = v."txHash",
        "onchainId" = v."onchainId"
    FROM (VALUES ${values}) AS v("id", "txHash", "onchainId")
    WHERE a."id" = v."id"
      AND a."fromUserId" = ${viewerId!}
      AND a."revokedAt" IS NULL
      AND a."mintedAt" IS NULL
    RETURNING a."id", a."mintedAt", a."mintTxHash", a."onchainId"
  `;

    if (rows.length === 0) {
      const alreadyMinted = await db.attestation.count({
        where: {
          id: { in: items.map((i) => i.attestationId) },
          fromUserId: viewerId!,
          mintedAt: { not: null },
        },
      });
      if (alreadyMinted === 0) {
        return errJson({
          code: "NOT_FOUND",
          message: "No valid attestations found to mint",
          status: 404,
        });
      }
    }

    const mintedIds = new Set(rows.map((r) => r.id));

    return okJson<BatchMintOk>({
      minted: rows.map((r) => ({
        id: r.id,
        mintedAt: r.mintedAt.toISOString(),
        mintTxHash: r.mintTxHash,
        onchainId: r.onchainId,
      })),
      skipped: items
        .map((i) => i.attestationId)
        .filter((id) => !mintedIds.has(id)),
    });
  },
  { auth: "onboarded" },
);
