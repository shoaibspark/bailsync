import type { NextRequest } from "next/server"
import { errorResponse, json } from "@/lib/api"
import { getMatchStateSnapshot, persistMatchOutcome } from "@/lib/cricket-engine/match-state"

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ matchId: string }> },
) {
  const { matchId } = await params
  const snapshot = await getMatchStateSnapshot(matchId)
  if (!snapshot) return errorResponse(404, "Match not found", "NOT_FOUND")
  const state = await persistMatchOutcome(matchId, snapshot)
  return json(state)
}
