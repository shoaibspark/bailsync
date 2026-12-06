import { describe, expect, it } from "vitest"
import { nextInningsNumber, superOverBattingClubIds } from "./match-flow"

const completed = (inningsNumber: number) => ({ inningsNumber, isCompleted: true })
const emptyState = {
  innings1: completed(1),
  innings2: null,
  superOvers: [],
  superOver1: null,
  superOver2: null,
  resultType: "none" as const,
}

describe("match flow", () => {
  it("only starts the next sequential innings after the current one is complete", () => {
    expect(nextInningsNumber(emptyState)).toBe(2)
    expect(
      nextInningsNumber({
        ...emptyState,
        innings2: { inningsNumber: 2, isCompleted: true },
        resultType: "tie",
      }),
    ).toBe(3)
    expect(
      nextInningsNumber({
        ...emptyState,
        innings2: completed(2),
        superOvers: [completed(3), completed(4)],
        resultType: "tie",
      }),
    ).toBe(5)
    expect(
      nextInningsNumber({
        ...emptyState,
        innings2: completed(2),
        resultType: "win_runs",
        matchStatus: "COMPLETED",
      }),
    ).toBeNull()
    expect(nextInningsNumber({ ...emptyState, matchStatus: "ABANDONED" })).toBeNull()
  })

  it("alternates the batting order between repeated Super Over pairs", () => {
    expect([3, 4, 5, 6].map((number) => superOverBattingClubIds(number, "first", "second").battingClubId))
      .toEqual(["second", "first", "first", "second"])
  })
})
