import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { sseHub } from "@/lib/realtime/sse-hub"
import { getMatchStateSnapshot } from "@/lib/cricket-engine/match-state"
import { requireAuth, requireScorer, json, errorResponse, parseBody } from "@/lib/api"
import { appendDeliveriesToInnings } from "@/lib/scoring/append-deliveries"
import { Prisma } from "@prisma/client"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string; inningsId: string }> },
) {
  try {
    const { matchId, inningsId } = await params
    const session = await requireAuth(req)
    requireScorer(session)

    const body = await parseBody(req)
    const balls = Array.isArray(body) ? body : [body]

    const results = await appendDeliveriesToInnings(db, inningsId, balls)

    const state = await getMatchStateSnapshot(matchId)
    if (state) sseHub.publish(matchId, state)

    return json({ ok: true, count: results.length })
  } catch (e: any) {
    if (e instanceof z.ZodError) {
      return errorResponse(400, "Invalid ball details", "VALIDATION_ERROR")
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2002") {
      return errorResponse(409, "This delivery has already been recorded", "CONFLICT")
    }
    if (e instanceof Prisma.PrismaClientKnownRequestError && e.code === "P2023") {
      return errorResponse(400, "This delivery could not be stored", "VALIDATION_ERROR")
    }
    if (e?.status === 401 || e?.status === 403) {
      return errorResponse(e.status, e.message, e.code)
    }
    return errorResponse(500, e.message ?? "Failed to append balls", "SERVER_ERROR")
  }
}
