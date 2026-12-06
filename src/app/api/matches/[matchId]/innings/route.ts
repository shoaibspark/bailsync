import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { requireAuth, requireScorer, errorResponse, json, parseBody } from "@/lib/api"
import { getMatchStateSnapshot } from "@/lib/cricket-engine/match-state"
import { sseHub } from "@/lib/realtime/sse-hub"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const createSchema = z.object({
  inningsNumber: z.number().int().min(2).max(4).optional(),
})

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await params
    const session = await requireAuth(req)
    requireScorer(session)

    const body = createSchema.parse(await parseBody(req).catch(() => ({})))
    const match = await db.match.findUnique({
      where: { id: matchId },
      include: { innings: { orderBy: { inningsNumber: "asc" } } },
    })
    if (!match) return errorResponse(404, "Match not found", "NOT_FOUND")

    const state = await getMatchStateSnapshot(matchId)
    if (!state) return errorResponse(404, "Match not found", "NOT_FOUND")

    const nextNumber = body.inningsNumber ?? 2
    if (nextNumber !== 2) {
      return errorResponse(400, "Only the second innings can be started from scoring", "INVALID_INNINGS")
    }

    const existing = match.innings.find((i) => i.inningsNumber === nextNumber)
    if (existing) {
      sseHub.publish(matchId, state)
      return json({ innings: existing, created: false, state })
    }

    const first = state.innings1
    if (!first || !first.isCompleted) {
      return errorResponse(409, "Complete the current innings before starting the next one", "INNINGS_IN_PROGRESS")
    }

    const innings = await db.innings.create({
      data: {
        matchId,
        inningsNumber: nextNumber,
        battingClubId: first.bowlingClubId,
        bowlingClubId: first.battingClubId,
        targetRuns: first.totalRuns + 1,
      },
    })

    await db.match.update({
      where: { id: matchId },
      data: { status: "LIVE" },
    })

    const nextState = await getMatchStateSnapshot(matchId)
    if (!nextState) return errorResponse(404, "Match not found", "NOT_FOUND")
    sseHub.publish(matchId, nextState)

    return json({ innings, created: true, state: nextState })
  } catch (e: any) {
    if (e instanceof z.ZodError) return errorResponse(400, "Invalid innings request", "VALIDATION_ERROR")
    if (e?.status === 401 || e?.status === 403) return errorResponse(e.status, e.message, e.code)
    return errorResponse(500, e.message ?? "Unable to start next innings", "SERVER_ERROR")
  }
}
