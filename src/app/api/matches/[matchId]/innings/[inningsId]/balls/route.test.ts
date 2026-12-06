// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest"
import { NextRequest } from "next/server"
import { db } from "@/lib/db"
import { POST } from "@/app/api/matches/[matchId]/innings/[inningsId]/balls/route"

vi.mock("@/lib/api", async (importOriginal) => {
  const actual = await importOriginal<typeof import("@/lib/api")>()
  return {
    ...actual,
    requireAuth: async () => ({ userId: "test-scorer", role: "SCORER", clubIds: [] }),
  }
})

type Fixture = {
  matchId: string
  inningsId: string
  strikerId: string
  nonStrikerId: string
  bowlerId: string
  clubIds: string[]
}

let fixture: Fixture
const suffix = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`

function postBall(
  matchId: string,
  inningsId: string,
  ball: Record<string, unknown>,
): Promise<Response> {
  const req = new NextRequest(`http://localhost/api/matches/${matchId}/innings/${inningsId}/balls`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify(ball),
  })
  return POST(req, { params: Promise.resolve({ matchId, inningsId }) })
}

function delivery(inningsId: string, clientEventId: string, runs = 1) {
  return {
    inningsId,
    sequenceNumber: 1,
    strikerId: fixture.strikerId,
    nonStrikerId: fixture.nonStrikerId,
    bowlerId: fixture.bowlerId,
    runsScored: runs,
    extraType: "NONE",
    extraRuns: 0,
    isWicket: false,
    clientEventId,
  }
}

beforeAll(async () => {
  const battingClub = await db.club.create({
    data: { name: `Test Batting Club ${suffix}` },
  })
  const bowlingClub = await db.club.create({
    data: { name: `Test Bowling Club ${suffix}` },
  })
  const [striker, nonStriker, bowler] = await Promise.all([
    db.player.create({ data: { clubId: battingClub.id, name: `Striker ${suffix}` } }),
    db.player.create({ data: { clubId: battingClub.id, name: `NonStriker ${suffix}` } }),
    db.player.create({ data: { clubId: bowlingClub.id, name: `Bowler ${suffix}` } }),
  ])
  const match = await db.match.create({
    data: {
      homeClubId: battingClub.id,
      awayClubId: bowlingClub.id,
      status: "LIVE",
    },
  })
  const innings = await db.innings.create({
    data: {
      matchId: match.id,
      inningsNumber: 1,
      battingClubId: battingClub.id,
      bowlingClubId: bowlingClub.id,
    },
  })

  fixture = {
    matchId: match.id,
    inningsId: innings.id,
    strikerId: striker.id,
    nonStrikerId: nonStriker.id,
    bowlerId: bowler.id,
    clubIds: [battingClub.id, bowlingClub.id],
  }
})

afterAll(async () => {
  if (!fixture) return
  await db.match.delete({ where: { id: fixture.matchId } })
  await db.club.deleteMany({ where: { id: { in: fixture.clubIds } } })
  await db.$disconnect()
})

describe("recording deliveries concurrently", () => {
  it("rejects a non-UUID innings ID without attempting a database insert", async () => {
    const invalidInningsId = "ui-test-3"
    const response = await postBall(
      fixture.matchId,
      invalidInningsId,
      delivery(invalidInningsId, `invalid-${suffix}`),
    )

    expect(response.status).toBe(400)
    expect(await response.json()).toMatchObject({
      error: { code: "VALIDATION_ERROR" },
    })
  })

  it(
    "records every rapid delivery instead of rejecting one with a conflict",
    async () => {
      const responses = await Promise.all(
        Array.from({ length: 6 }, (_, index) =>
          postBall(
            fixture.matchId,
            fixture.inningsId,
            delivery(fixture.inningsId, `rapid-${suffix}-${index}`),
          ),
        ),
      )

      const statuses = responses.map((response) => response.status)
      expect(statuses).toEqual([200, 200, 200, 200, 200, 200])

      const stored = await db.ballEvent.findMany({
        where: { inningsId: fixture.inningsId },
        orderBy: { sequenceNumber: "asc" },
      })
      expect(stored).toHaveLength(6)
      expect(new Set(stored.map((event) => event.sequenceNumber)).size).toBe(6)
    },
    30_000,
  )

  it(
    "treats a replayed client event id as the same delivery",
    async () => {
      const clientEventId = `replay-${suffix}`

      const first = await postBall(
        fixture.matchId,
        fixture.inningsId,
        delivery(fixture.inningsId, clientEventId),
      )
      const second = await postBall(
        fixture.matchId,
        fixture.inningsId,
        delivery(fixture.inningsId, clientEventId),
      )

      expect(first.status).toBe(200)
      expect(second.status).toBe(200)

      const stored = await db.ballEvent.findMany({
        where: { inningsId: fixture.inningsId, clientEventId },
      })
      expect(stored).toHaveLength(1)
    },
    30_000,
  )

  it(
    "records a delivery that is replayed concurrently with its first send",
    async () => {
      const clientEventId = `concurrent-replay-${suffix}`

      const responses = await Promise.all([
        postBall(
          fixture.matchId,
          fixture.inningsId,
          delivery(fixture.inningsId, clientEventId),
        ),
        postBall(
          fixture.matchId,
          fixture.inningsId,
          delivery(fixture.inningsId, clientEventId),
        ),
      ])

      expect(responses.map((response) => response.status)).toEqual([200, 200])

      const stored = await db.ballEvent.findMany({
        where: { inningsId: fixture.inningsId, clientEventId },
      })
      expect(stored).toHaveLength(1)
    },
    30_000,
  )
})
