// lib/cricket-engine/scoring-flow.ts
// Pure scoring-console flow rules. No I/O and no React here so every
// combination of delivery, dismissal and over end can be tested headlessly.

import type { WicketType } from "@/lib/cricket-engine/types"

/**
 * Every wicket type the engine understands. The console used to offer only
 * eight of them, which made obstruction and timeout dismissals impossible to
 * record.
 */
export const ALL_WICKET_TYPES: WicketType[] = [
  "BOWLED",
  "CAUGHT",
  "LBW",
  "RUN_OUT",
  "STUMPED",
  "HIT_WICKET",
  "RETIRED_HURT",
  "RETIRED_OUT",
  "OBSTRUCTING_FIELD",
  "TIMED_OUT",
]

/**
 * A dismissal the non-striker can suffer. Only dismissals that do not come
 * from the delivery itself can take the non-striker.
 */
const NON_STRIKER_DISMISSALS: WicketType[] = [
  "RUN_OUT",
  "RETIRED_HURT",
  "RETIRED_OUT",
  "OBSTRUCTING_FIELD",
  "TIMED_OUT",
]

/** Dismissals where a fielder is recorded against the wicket. */
const FIELDER_DISMISSALS: WicketType[] = ["CAUGHT", "RUN_OUT", "STUMPED"]

/**
 * A step the scorer has to answer before the next delivery can be recorded.
 *
 * The console keeps these in a queue instead of a single "current prompt"
 * because a wicket on the last ball of an over needs three answers: who was
 * dismissed, who comes in, and who bowls next. A single prompt slot made the
 * last two overwrite each other.
 */
export type ScoringStep =
  | { kind: "opening" }
  | { kind: "dismissal"; deliveryId: string }
  | { kind: "nextBatsman"; deliveryId: string }
  | { kind: "nextBowler" }

/** The step the scorer is currently being asked to answer. */
export function currentStep(queue: ScoringStep[]): ScoringStep | null {
  return queue.length > 0 ? queue[0] : null
}

/** Queue the steps a wicket needs: who was dismissed, then who comes in. */
export function enqueueWicketSteps(queue: ScoringStep[], deliveryId: string): ScoringStep[] {
  const steps: ScoringStep[] = [
    { kind: "dismissal", deliveryId },
    { kind: "nextBatsman", deliveryId },
  ]
  return [...queue, ...steps.filter((step) => !hasStep(queue, step))]
}

/**
 * Queue the next bowler. Called when an over ends. The step is appended so it
 * never replaces a dismissal or a new batsman that is still waiting for an
 * answer.
 */
export function enqueueNextBowler(queue: ScoringStep[]): ScoringStep[] {
  const step: ScoringStep = { kind: "nextBowler" }
  if (hasStep(queue, step)) return queue
  return [...queue, step]
}

/** Remove an answered step from the queue. */
export function completeStep(queue: ScoringStep[], step: ScoringStep): ScoringStep[] {
  const index = queue.findIndex((candidate) => sameStep(candidate, step))
  if (index === -1) return queue
  return [...queue.slice(0, index), ...queue.slice(index + 1)]
}

/** Drop every step that belongs to a delivery that was cancelled. */
export function cancelStepsForDelivery(queue: ScoringStep[], deliveryId: string): ScoringStep[] {
  return queue.filter((step) => !("deliveryId" in step) || step.deliveryId !== deliveryId)
}

/** True when the non-striker can be the dismissed batter for this wicket type. */
export function isNonStrikerDismissalPossible(wicketType: WicketType): boolean {
  return NON_STRIKER_DISMISSALS.includes(wicketType)
}

/** True when the dismissal should record the fielder who took the wicket. */
export function requiresFielder(wicketType: WicketType): boolean {
  return FIELDER_DISMISSALS.includes(wicketType)
}

/** True when the dismissal ball can also carry runs completed by the batters. */
export function canCarryRunsOnWicketBall(wicketType: WicketType): boolean {
  return wicketType === "RUN_OUT"
}

function hasStep(queue: ScoringStep[], step: ScoringStep): boolean {
  return queue.some((candidate) => sameStep(candidate, step))
}

function sameStep(a: ScoringStep, b: ScoringStep): boolean {
  if (a.kind !== b.kind) return false
  if ("deliveryId" in a && "deliveryId" in b) return a.deliveryId === b.deliveryId
  return true
}
