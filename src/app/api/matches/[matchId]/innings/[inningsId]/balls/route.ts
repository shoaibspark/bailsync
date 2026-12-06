import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { sseHub } from "@/lib/realtime/sse-hub"
import { getMatchStateSnapshot, persistMatchOutcome } from "@/lib/cricket-engine/match-state"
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

    if (!z.string().uuid().safeParse(matchId).success || !z.string().uuid().safeParse(inningsId).success) {
      return errorResponse(400, "Invalid match or innings ID. Refresh the scoring page before recording a ball.", "VALIDATION_ERROR")
    }

    const snapshot = await getMatchStateSnapshot(matchId)
    if (!snapshot) return errorResponse(404, "Match not found", "NOT_FOUND")

    const inningsState = [
      snapshot.innings1,
      snapshot.innings2,
      ...(snapshot.superOvers?.length ? snapshot.superOvers : [snapshot.superOver1, snapshot.superOver2]),
    ].find((innings) => innings?.inningsId === inningsId)

    if (!inningsState) {
      return errorResponse(404, "Innings not found for this match", "NOT_FOUND")
    }
    if (
      snapshot.currentInningsId !== inningsId ||
      inningsState.isCompleted ||
      snapshot.matchStatus === "COMPLETED" ||
      snapshot.matchStatus === "ABANDONED"
    ) {
      return errorResponse(409, "This innings is no longer active. Refresh match state before scoring.", "STALE_INNINGS")
    }

    const body = await parseBody(req)
    const balls = Array.isArray(body) ? body : [body]

    const results = await appendDeliveriesToInnings(db, inningsId, balls)

    const updatedSnapshot = await getMatchStateSnapshot(matchId)
    if (updatedSnapshot) {
      const state = await persistMatchOutcome(matchId, updatedSnapshot)
      sseHub.publish(matchId, state)
    }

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
