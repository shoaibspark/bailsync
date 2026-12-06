// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/matches/[matchId]/innings/route"

const mocks = vi.hoisted(() => ({
  findMatch: vi.fn(),
  updateMatch: vi.fn(),
  createInnings: vi.fn(),
  getState: vi.fn(),
  publish: vi.fn(),
}))

vi.mock("@/lib/db", () => ({
  db: {
    match: { findUnique: mocks.findMatch, update: mocks.updateMatch },
    innings: { create: mocks.createInnings },
  },
}))

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    requireAuth: async () => ({ userId: "test-scorer", role: "SCORER", clubIds: [] }),
  }
})

vi.mock("@/lib/cricket-engine/match-state", () => ({
  getMatchStateSnapshot: mocks.getState,
}))

vi.mock("@/lib/realtime/sse-hub", () => ({
  sseHub: { publish: mocks.publish },
}))

const matchId = "match-1"
const firstInnings = {
  inningsNumber: 1,
  isCompleted: true,
  battingClubId: "club-home",
  bowlingClubId: "club-away",
  totalRuns: 120,
}
const secondInnings = {
  id: "innings-2",
  inningsNumber: 2,
  battingClubId: "club-away",
  bowlingClubId: "club-home",
  targetRuns: 121,
}
const state1 = { innings1: firstInnings, innings2: null, currentInningsNumber: 1 }
const state2 = { innings1: firstInnings, innings2: secondInnings, currentInningsNumber: 2 }

function postInnings() {
  const req = new NextRequest(`http://localhost/api/matches/${matchId}/innings`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: "{}",
  })
  return POST(req, { params: Promise.resolve({ matchId }) })
}

describe("starting the next innings", () => {
  beforeEach(() => {
    vi.clearAllMocks()
    mocks.findMatch.mockResolvedValue({ innings: [{ inningsNumber: 1 }] })
    mocks.getState.mockResolvedValueOnce(state1).mockResolvedValueOnce(state2)
    mocks.createInnings.mockResolvedValue(secondInnings)
    mocks.updateMatch.mockResolvedValue({})
  })

  it("returns and broadcasts the new authoritative match state", async () => {
    const response = await postInnings()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ innings: secondInnings, created: true, state: state2 })
    expect(mocks.publish).toHaveBeenCalledWith(matchId, state2)
  })

  it("returns and broadcasts the existing innings state on a retry", async () => {
    mocks.findMatch.mockResolvedValue({ innings: [{ inningsNumber: 1 }, secondInnings] })
    mocks.getState.mockReset().mockResolvedValue(state2)

    const response = await postInnings()
    const body = await response.json()

    expect(response.status).toBe(200)
    expect(body).toMatchObject({ innings: secondInnings, created: false, state: state2 })
    expect(mocks.publish).toHaveBeenCalledWith(matchId, state2)
    expect(mocks.createInnings).not.toHaveBeenCalled()
  })
})
