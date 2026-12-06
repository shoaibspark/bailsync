import { describe, expect, it } from "vitest"
import { matchStatusForState } from "./match-lifecycle"

const noInnings = {
  innings1: null,
  innings2: null,
  superOvers: [],
  superOver1: null,
  superOver2: null,
}

describe("match lifecycle", () => {
  it("marks decisive results as completed", () => {
    expect(matchStatusForState({ ...noInnings, resultType: "win_runs" })).toBe("COMPLETED")
  })

  it("keeps a regulation tie at the innings break until a Super Over starts", () => {
    expect(
      matchStatusForState({
        ...noInnings,
        innings2: { inningsNumber: 2, isCompleted: true },
        resultType: "tie",
      }),
    ).toBe("INNINGS_BREAK")
  })

  it("marks a started Super Over live and a completed tied pair at the break", () => {
    expect(
      matchStatusForState({
        ...noInnings,
        innings2: { inningsNumber: 2, isCompleted: true },
        superOvers: [{ inningsNumber: 3, isCompleted: false }],
        resultType: "tie",
      }),
    ).toBe("LIVE")
    expect(
      matchStatusForState({
        ...noInnings,
        innings2: { inningsNumber: 2, isCompleted: true },
        superOvers: [
          { inningsNumber: 3, isCompleted: true },
          { inningsNumber: 4, isCompleted: true },
        ],
        resultType: "tie",
      }),
    ).toBe("INNINGS_BREAK")
  })

  it("preserves scheduled and abandoned lifecycle states", () => {
    expect(matchStatusForState({ ...noInnings, resultType: "none" })).toBe("SCHEDULED")
    expect(matchStatusForState({ ...noInnings, resultType: "abandoned" })).toBe("ABANDONED")
  })
})
