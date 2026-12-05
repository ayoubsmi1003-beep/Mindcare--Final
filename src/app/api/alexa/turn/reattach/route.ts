import { identite, refusIaClinique } from "@/app/api/jarvis/_commun";
import { clientSql } from "@/server/jarvis/client-sql";
import { isSameOriginRequest } from "@/server/auth/same-origin";
import { alexa } from "@/i18n/alexa";
import { z } from "zod";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

/**
 * H4 re-attach: the state and the events after `after` of one of the caller's own turns (read_alexa_turn_events; RLS and the
 * gate decide, absent and not-yours answer the same). The client finishes speaking from the first event it has not heard.
 */
const reattach = z.object({ clientTurnId: z.uuid(), after: z.number().int().min(0).max(100000).default(0) }).strict();
export async function POST(request: Request): Promise<Response> {
  const refus = await refusIaClinique(); if (refus) return refus;
  if (!isSameOriginRequest(request)) return new Response(null, { status: 403 });
  const actor = await identite(); if (!actor) return Response.json({ ok: false }, { status: 401 });
  const asked = reattach.safeParse(await request.json().catch(() => null));
  if (!asked.success) return Response.json({ ok: false, error: { code: "invalid", message: alexa.format } }, { status: 400 });
  const read = await clientSql(actor).rpc<unknown>("read_alexa_turn_events", { p_client_turn_id: asked.data.clientTurnId, p_after_seq: asked.data.after }).catch(() => ({ data: null, error: true }));
  const value = Array.isArray(read.data) && read.data.length === 1 ? read.data[0] : read.data;
  if (read.error || value === null || value === undefined) return Response.json({ ok: false, error: { code: "unavailable" } }, { status: 404 });
  return Response.json(value, { headers: { "Cache-Control": "no-store" } });
}
