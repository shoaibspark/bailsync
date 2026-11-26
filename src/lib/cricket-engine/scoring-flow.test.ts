import { describe, expect, it } from "vitest"
import {
  cancelStepsForDelivery,
  canCarryRunsOnWicketBall,
  completeStep,
  currentStep,
  enqueueNextBowler,
  enqueueWicketSteps,
  isNonStrikerDismissalPossible,
  requiresFielder,
  type ScoringStep,
} from "@/lib/cricket-engine/scoring-flow"

describe("scoring step queue", () => {
  it("queues the dismissal step before the next batsman when a wicket is recorded", () => {
    const queue = enqueueWicketSteps([], "delivery-1")

    expect(queue.map((step) => step.kind)).toEqual(["dismissal", "nextBatsman"])
  })

  it("keeps the next bowler step queued after the wicket steps when the over also ends", () => {
    const queue = enqueueNextBowler(enqueueWicketSteps([], "delivery-1"))

    expect(queue.map((step) => step.kind)).toEqual(["dismissal", "nextBatsman", "nextBowler"])
    expect(currentStep(queue)?.kind).toBe("dismissal")
  })

  it("asks for the next batsman and then the next bowler once the dismissal is confirmed", () => {
    const queue = enqueueNextBowler(enqueueWicketSteps([], "delivery-1"))

    const afterDismissal = completeStep(queue, queue[0])
    expect(currentStep(afterDismissal)?.kind).toBe("nextBatsman")

    const afterBatsman = completeStep(afterDismissal, afterDismissal[0])
    expect(currentStep(afterBatsman)?.kind).toBe("nextBowler")

    const afterBowler = completeStep(afterBatsman, afterBatsman[0])
    expect(currentStep(afterBowler)).toBeNull()
  })

  it("does not queue the same step twice", () => {
    const queue = enqueueNextBowler(enqueueNextBowler([]))

    expect(queue.filter((step) => step.kind === "nextBowler")).toHaveLength(1)
  })

  it("does not queue two next bowler steps for two different deliveries in one over", () => {
    const queue = enqueueNextBowler(enqueueWicketSteps([], "delivery-1"))

    expect(queue.filter((step) => step.kind === "nextBowler")).toHaveLength(1)
  })

  it("removes both wicket steps when the wicket is cancelled", () => {
    const queue = enqueueNextBowler(enqueueWicketSteps([], "delivery-1"))

    const cancelled = cancelStepsForDelivery(queue, "delivery-1")

    expect(cancelled.map((step) => step.kind)).toEqual(["nextBowler"])
  })

  it("keeps the steps of another delivery when one wicket is cancelled", () => {
    const queue: ScoringStep[] = [
      ...enqueueWicketSteps([], "delivery-1"),
      ...enqueueWicketSteps([], "delivery-2"),
    ]

    const cancelled = cancelStepsForDelivery(queue, "delivery-1")

    expect(cancelled.map((step) => step.kind)).toEqual(["dismissal", "nextBatsman"])
    expect(cancelled.every((step) => "deliveryId" in step && step.deliveryId === "delivery-2")).toBe(true)
  })
})

describe("dismissal rules", () => {
  it("allows the non-striker to be dismissed on a run out", () => {
    expect(isNonStrikerDismissalPossible("RUN_OUT")).toBe(true)
  })

  it("allows the non-striker to be dismissed when retired", () => {
    expect(isNonStrikerDismissalPossible("RETIRED_HURT")).toBe(true)
    expect(isNonStrikerDismissalPossible("RETIRED_OUT")).toBe(true)
    expect(isNonStrikerDismissalPossible("OBSTRUCTING_FIELD")).toBe(true)
    expect(isNonStrikerDismissalPossible("TIMED_OUT")).toBe(true)
  })

  it("only lets the striker be dismissed when bowled", () => {
    expect(isNonStrikerDismissalPossible("BOWLED")).toBe(false)
    expect(isNonStrikerDismissalPossible("LBW")).toBe(false)
    expect(isNonStrikerDismissalPossible("CAUGHT")).toBe(false)
    expect(isNonStrikerDismissalPossible("STUMPED")).toBe(false)
    expect(isNonStrikerDismissalPossible("HIT_WICKET")).toBe(false)
  })

  it("requires a fielder for catches, run outs and stumpings", () => {
    expect(requiresFielder("CAUGHT")).toBe(true)
    expect(requiresFielder("RUN_OUT")).toBe(true)
    expect(requiresFielder("STUMPED")).toBe(true)
  })

  it("does not require a fielder when the bowler got the batter out", () => {
    expect(requiresFielder("BOWLED")).toBe(false)
    expect(requiresFielder("LBW")).toBe(false)
    expect(requiresFielder("HIT_WICKET")).toBe(false)
  })

  it("only allows runs on the wicket ball for a run out", () => {
    expect(canCarryRunsOnWicketBall("RUN_OUT")).toBe(true)
    expect(canCarryRunsOnWicketBall("BOWLED")).toBe(false)
    expect(canCarryRunsOnWicketBall("CAUGHT")).toBe(false)
  })
})
