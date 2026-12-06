import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { requireAuth, requireScorer, errorResponse, json, parseBody } from "@/lib/api"
import { getMatchStateSnapshot, persistMatchOutcome } from "@/lib/cricket-engine/match-state"
import { nextInningsNumber, superOverBattingClubIds } from "@/lib/cricket-engine/match-flow"
import { sseHub } from "@/lib/realtime/sse-hub"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

const createSchema = z.object({
  inningsNumber: z.number().int().min(2).optional(),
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

    if (!body.inningsNumber && state.currentInningsNumber >= 2) {
      const current = [
        state.innings1,
        state.innings2,
        ...(state.superOvers ?? [state.superOver1, state.superOver2]),
      ].find((innings) => innings?.inningsNumber === state.currentInningsNumber)
      const existing = match.innings.find((innings) => innings.inningsNumber === state.currentInningsNumber)
      if (current && !current.isCompleted && existing) {
        sseHub.publish(matchId, state)
        return json({ innings: existing, created: false, state })
      }
    }

    const expectedNumber = nextInningsNumber(state)
    const nextNumber = body.inningsNumber ?? expectedNumber
    const existing = nextNumber
      ? match.innings.find((i) => i.inningsNumber === nextNumber)
      : undefined
    if (existing) {
      sseHub.publish(matchId, state)
      return json({ innings: existing, created: false, state })
    }

    const first = state.innings1
    if (!expectedNumber || nextNumber !== expectedNumber) {
      return errorResponse(409, "Complete the current innings before starting the next one", "INNINGS_IN_PROGRESS")
    }

    if (!first || !first.isCompleted) {
      return errorResponse(409, "Complete the current innings before starting the next one", "INNINGS_IN_PROGRESS")
    }

    const lastSuperOver = state.superOvers?.at(-1) ?? state.superOver2 ?? state.superOver1
    const superOverSetup =
      nextNumber >= 3
        ? superOverBattingClubIds(nextNumber, first.battingClubId, first.bowlingClubId)
        : null
    const battingClubId = superOverSetup?.battingClubId ?? first.bowlingClubId
    const bowlingClubId = superOverSetup?.bowlingClubId ?? first.battingClubId
    const targetRuns =
      nextNumber === 2
        ? first.totalRuns + 1
        : nextNumber >= 3 && nextNumber % 2 === 0
          ? (lastSuperOver?.totalRuns ?? 0) + 1
          : null

    const innings = await db.innings.create({
      data: {
        matchId,
        inningsNumber: nextNumber,
        battingClubId,
        bowlingClubId,
        targetRuns,
      },
    })

    const freshState = await getMatchStateSnapshot(matchId)
    if (!freshState) return errorResponse(404, "Match not found", "NOT_FOUND")
    const nextState = await persistMatchOutcome(matchId, freshState)
    sseHub.publish(matchId, nextState)

    return json({ innings, created: true, state: nextState })
  } catch (e: any) {
    if (e instanceof z.ZodError) return errorResponse(400, "Invalid innings request", "VALIDATION_ERROR")
    if (e?.status === 401 || e?.status === 403) return errorResponse(e.status, e.message, e.code)
    return errorResponse(500, e.message ?? "Unable to start next innings", "SERVER_ERROR")
  }
}
