// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { POST } from "@/app/api/matches/[matchId]/innings/route"

const mocks = vi.hoisted(() => ({
  findMatch: vi.fn(),
  updateMatch: vi.fn(),
  createInnings: vi.fn(),
  getState: vi.fn(),
  persistState: vi.fn(),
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
  persistMatchOutcome: mocks.persistState,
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
const state1 = {
  innings1: firstInnings,
  innings2: null,
  superOvers: [],
  resultType: "none",
  matchStatus: "INNINGS_BREAK",
  currentInningsNumber: 1,
}
const state2 = {
  ...state1,
  innings2: { ...secondInnings, isCompleted: false },
  matchStatus: "LIVE",
  currentInningsNumber: 2,
}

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
    mocks.persistState.mockImplementation(async (_matchId, state) => state)
  })

  it("returns and broadcasts the new authoritative match state", async () => {
    const response = await postInnings()
    const body = await response.json()

    expect(response.status, JSON.stringify(body)).toBe(200)
    expect(body).toMatchObject({ innings: secondInnings, created: true, state: state2 })
    expect(mocks.publish).toHaveBeenCalledWith(matchId, state2)
    expect(mocks.persistState).toHaveBeenCalledWith(matchId, state2)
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

  it("creates the first Super Over with the regulation chasing team batting first", async () => {
    const tiedState = {
      ...state1,
      innings2: { ...secondInnings, isCompleted: true, totalRuns: 120 },
      resultType: "tie",
      matchStatus: "INNINGS_BREAK",
      currentInningsNumber: 2,
    }
    const created = {
      id: "innings-3",
      inningsNumber: 3,
      battingClubId: "club-away",
      bowlingClubId: "club-home",
      targetRuns: null,
    }
    const nextState = { ...tiedState, superOvers: [{ ...created, isCompleted: false }] }
    mocks.findMatch.mockResolvedValue({ innings: [{ inningsNumber: 1 }, { inningsNumber: 2 }] })
    mocks.getState.mockReset().mockResolvedValueOnce(tiedState).mockResolvedValueOnce(nextState)
    mocks.createInnings.mockResolvedValue(created)
    mocks.persistState.mockImplementation(async (_matchId, state) => state)

    const req = new NextRequest(`http://localhost/api/matches/${matchId}/innings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inningsNumber: 3 }),
    })
    const response = await POST(req, { params: Promise.resolve({ matchId }) })

    expect(response.status).toBe(200)
    expect(mocks.createInnings).toHaveBeenCalledWith({
      data: {
        matchId,
        inningsNumber: 3,
        battingClubId: "club-away",
        bowlingClubId: "club-home",
        targetRuns: null,
      },
    })
  })

  it("alternates batting order and targets in a repeated Super Over", async () => {
    const superOver3 = {
      inningsNumber: 3,
      battingClubId: "club-away",
      bowlingClubId: "club-home",
      totalRuns: 8,
      isCompleted: true,
    }
    const superOver4 = {
      inningsNumber: 4,
      battingClubId: "club-home",
      bowlingClubId: "club-away",
      totalRuns: 8,
      isCompleted: true,
    }
    const tiedState = {
      ...state1,
      innings2: { ...secondInnings, isCompleted: true, totalRuns: 120 },
      superOvers: [superOver3, superOver4],
      resultType: "tie",
      matchStatus: "INNINGS_BREAK",
      currentInningsNumber: 4,
    }
    mocks.findMatch.mockResolvedValue({
      innings: [1, 2, 3, 4].map((inningsNumber) => ({ inningsNumber })),
    })
    mocks.getState.mockReset().mockResolvedValueOnce(tiedState).mockResolvedValueOnce(tiedState)
    mocks.createInnings.mockResolvedValue({ id: "innings-5", inningsNumber: 5 })
    mocks.persistState.mockImplementation(async (_matchId, state) => state)

    const req = new NextRequest(`http://localhost/api/matches/${matchId}/innings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ inningsNumber: 5 }),
    })
    const response = await POST(req, { params: Promise.resolve({ matchId }) })

    expect(response.status).toBe(200)
    expect(mocks.createInnings).toHaveBeenCalledWith({
      data: {
        matchId,
        inningsNumber: 5,
        battingClubId: "club-home",
        bowlingClubId: "club-away",
        targetRuns: null,
      },
    })
  })
})
