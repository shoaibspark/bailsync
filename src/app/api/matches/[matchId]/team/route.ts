import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { requireAuth, requireScorer, errorResponse, json, parseBody } from "@/lib/api"

const teamSchema = z.object({
  clubId: z.string().uuid(),
  playerIds: z.array(z.string().uuid()),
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

    const body = teamSchema.parse(await parseBody(req))
    const match = await db.match.findUnique({ where: { id: matchId } })
    if (!match) return errorResponse(404, "Match not found", "NOT_FOUND")
    if (![match.homeClubId, match.awayClubId].includes(body.clubId)) {
      return errorResponse(400, "That club is not part of this match", "INVALID_CLUB")
    }

    const players = await db.player.findMany({
      where: { id: { in: body.playerIds }, clubId: body.clubId },
    })
    if (players.length !== body.playerIds.length) {
      return errorResponse(400, "One or more players are not registered for this club", "INVALID_PLAYER")
    }

    await db.$transaction(async (tx) => {
      // Clear any previously remembered team for this club in this match, then save the new one.
      await tx.matchSquad.updateMany({
        where: { matchId, clubId: body.clubId },
        data: { isPlayingXI: false },
      })
      for (const playerId of body.playerIds) {
        await tx.matchSquad.upsert({
          where: { matchId_playerId: { matchId, playerId } },
          update: { isPlayingXI: true },
          create: { matchId, clubId: body.clubId, playerId, isPlayingXI: true },
        })
      }
    })

    return json({ ok: true })
  } catch (e: any) {
    if (e instanceof z.ZodError) {
      return errorResponse(400, "Check the team selection and try again", "VALIDATION_ERROR")
    }
    if (e?.status === 401 || e?.status === 403) {
      return errorResponse(e.status, e.message, e.code)
    }
    return errorResponse(500, e.message ?? "Unable to save the team", "SERVER_ERROR")
  }
}

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  try {
    const { matchId } = await params
    const match = await db.match.findUnique({
      where: { id: matchId },
      include: {
        squads: { where: { isPlayingXI: true }, include: { player: true } },
      },
    })
    if (!match) return errorResponse(404, "Match not found", "NOT_FOUND")

    const remembered: Record<string, string[]> = {}
    for (const squad of match.squads) {
      if (!remembered[squad.clubId]) remembered[squad.clubId] = []
      remembered[squad.clubId].push(squad.playerId)
    }

    return json({ remembered })
  } catch (e: any) {
    if (e?.status === 401 || e?.status === 403) {
      return errorResponse(e.status, e.message, e.code)
    }
    return errorResponse(500, e.message ?? "Unable to load the team", "SERVER_ERROR")
  }
}
