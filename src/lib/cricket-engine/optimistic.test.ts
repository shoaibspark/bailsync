import { describe, expect, it } from "vitest"
import { computeMatchState } from "./reducer"
import { computeDisplayState } from "./optimistic"
import type { MatchConfig, StoredBallEvent } from "./types"

const matchId = "match-test"
const firstInningsId = "ac117458-42b8-45f0-ba45-8387362ce064"
const secondInningsId = "55e86e76-a0a5-4bdd-965d-a841245d4411"
const matchConfig: MatchConfig = {
  oversPerInnings: 2,
  maxOversPerBowler: 2,
  ballsPerOver: 6,
  wideRuns: 1,
  noBallRuns: 1,
  lastManStands: false,
}

function delivery(inningsId: string, sequenceNumber: number): StoredBallEvent {
  return {
    id: `event-${inningsId}-${sequenceNumber}`,
    inningsId,
    sequenceNumber,
    overNumber: Math.floor((sequenceNumber - 1) / 6) + 1,
    ballInOver: ((sequenceNumber - 1) % 6) + 1,
    strikerId: "batter-1",
    nonStrikerId: "batter-2",
    bowlerId: "bowler-1",
    runsScored: 1,
    extraType: "NONE",
    extraRuns: 0,
    isWicket: false,
    createdAt: new Date(sequenceNumber),
    updatedAt: new Date(sequenceNumber),
  }
}

function stateAtSecondInnings() {
  const firstInningsEvents = Array.from({ length: 12 }, (_, index) =>
    delivery(firstInningsId, index + 1),
  )
  return {
    state: computeMatchState(
      matchId,
      [
        {
          inningsNumber: 1,
          inningsId: firstInningsId,
          matchId,
          battingClubId: "home",
          battingClubName: "Home",
          bowlingClubId: "away",
          bowlingClubName: "Away",
          playingXI: ["batter-1", "batter-2"],
          bowlingXI: ["bowler-1"],
          events: firstInningsEvents,
        },
        {
          inningsNumber: 2,
          inningsId: secondInningsId,
          matchId,
          battingClubId: "away",
          battingClubName: "Away",
          bowlingClubId: "home",
          bowlingClubName: "Home",
          targetRuns: 13,
          playingXI: ["batter-1", "batter-2"],
          bowlingXI: ["bowler-1"],
          events: [],
        },
      ],
      matchConfig,
    ),
    firstInningsEvents,
  }
}

describe("computeDisplayState", () => {
  it("does not apply pending deliveries from a completed innings to the next innings", () => {
    const { state, firstInningsEvents } = stateAtSecondInnings()

    const displayed = computeDisplayState(state, { adds: firstInningsEvents })

    expect(displayed.currentInningsNumber).toBe(2)
    expect(displayed.innings1?.totalRuns).toBe(12)
    expect(displayed.innings2?.totalRuns).toBe(0)
    expect(displayed.innings2?.isCompleted).toBe(false)
    expect(displayed.innings2?.events).toHaveLength(0)
  })

  it("still overlays pending deliveries belonging to the current innings", () => {
    const { state, firstInningsEvents } = stateAtSecondInnings()
    const nextInningsDelivery = delivery(secondInningsId, 1)

    const displayed = computeDisplayState(state, {
      adds: [...firstInningsEvents, nextInningsDelivery],
    })

    expect(displayed.innings2?.totalRuns).toBe(1)
    expect(displayed.innings2?.events).toHaveLength(1)
  })
})
