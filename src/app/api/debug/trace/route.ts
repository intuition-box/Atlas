import "server-only";

import { z } from "zod";

import { api, okJson } from "@/lib/api/server";

export const runtime = "nodejs";

/**
 * TEMPORARY wallet diagnostics — remove before merging.
 * Writes client-reported wallet events to the server log.
 */
const BodySchema = z.object({
  ua: z.string().max(400),
  events: z
    .array(
      z.object({
        t: z.number(),
        event: z.string().max(80),
        data: z.record(z.string(), z.unknown()).optional(),
      }),
    )
    .max(100),
});

export const POST = api(BodySchema, async (ctx) => {
  for (const e of ctx.json.events) {
    console.info(
      `[wallet-trace] ${new Date(e.t).toISOString()} ${e.event} ${JSON.stringify(e.data ?? {}).slice(0, 600)}`,
    );
  }
  console.info(`[wallet-trace] ua ${ctx.json.ua}`);
  return okJson({ received: ctx.json.events.length });
}, { auth: "auth", rotateCsrf: false, maxJsonBytes: 65_536 });
