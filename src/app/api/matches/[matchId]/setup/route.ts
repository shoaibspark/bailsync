import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { requireAuth, requireScorer, errorResponse, json, parseBody } from "@/lib/api"

const setupSchema = z.object({
  tossWinnerClubId: z.string().uuid(),
  tossDecision: z.enum(["BAT", "BOWL"]),
  oversPerInnings: z.number().int().min(1).max(50).optional(),
  maxOversPerBowler: z.number().int().min(1).max(20).optional(),
})

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await params
    const session = await requireAuth(req)
    requireScorer(session)

    const body = setupSchema.parse(await parseBody(req))
    const match = await db.match.findUnique({
      where: { id: matchId },
    })
    if (!match) return errorResponse(404, "Match not found", "NOT_FOUND")

    if (![match.homeClubId, match.awayClubId].includes(body.tossWinnerClubId)) {
      return errorResponse(400, "The toss winner must be one of the competing clubs", "INVALID_TOSS")
    }

    const recordedDeliveries = await db.ballEvent.count({
      where: { deletedAt: null, innings: { matchId } },
    })
    if (recordedDeliveries > 0) {
      return errorResponse(409, "The match setup cannot be changed after scoring has started", "MATCH_IN_PROGRESS")
    }

    const battingClubId =
      body.tossDecision === "BAT"
        ? body.tossWinnerClubId
        : body.tossWinnerClubId === match.homeClubId
          ? match.awayClubId
          : match.homeClubId
    const bowlingClubId = battingClubId === match.homeClubId ? match.awayClubId : match.homeClubId

    // Register every player from both clubs as available for this match.
    // Players are promoted to the batting/bowling line-up dynamically during
    // scoring (opening pair, next batsman, next bowler) rather than pre-selected.
    const allPlayers = await db.player.findMany({
      where: { clubId: { in: [match.homeClubId, match.awayClubId] } },
      select: { id: true, clubId: true },
    })

    // One pair of statements replaces the previous per-player upsert loop.
    // Setup is only allowed before any delivery exists, so rebuilding the
    // squad table for this match cannot discard live scoring state.
    await db.$transaction([
      db.matchSquad.deleteMany({ where: { matchId } }),
      db.matchSquad.createMany({
        data: allPlayers.map((player) => ({
          matchId,
          clubId: player.clubId,
          playerId: player.id,
          isPlayingXI: true,
        })),
        skipDuplicates: true,
      }),
    ])

    const result = await db.$transaction(async (tx) => {
      const innings = await tx.innings.upsert({
        where: { matchId_inningsNumber: { matchId, inningsNumber: 1 } },
        update: { battingClubId, bowlingClubId, isCompleted: false },
        create: { matchId, inningsNumber: 1, battingClubId, bowlingClubId },
      })

      const updatedMatch = await tx.match.update({
        where: { id: matchId },
        data: {
          tossWinnerClubId: body.tossWinnerClubId,
          tossDecision: body.tossDecision,
          oversPerInnings: body.oversPerInnings ?? match.oversPerInnings,
          maxOversPerBowler: body.maxOversPerBowler ?? match.maxOversPerBowler,
          status: "LIVE",
          activeScorerId: session.userId,
        },
        include: { homeClub: true, awayClub: true, innings: true },
      })

      return { match: updatedMatch, innings }
    })

    return json(result)
  } catch (e: any) {
    if (e instanceof z.ZodError) {
      return errorResponse(400, "Complete the toss and match rules to continue", "VALIDATION_ERROR")
    }
    if (e?.status === 401 || e?.status === 403) {
      return errorResponse(e.status, e.message, e.code)
    }
    return errorResponse(500, e.message ?? "Unable to set up the match", "SERVER_ERROR")
  }
}
