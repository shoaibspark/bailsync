// lib/cricket-engine/optimistic.ts
// Pure helpers for optimistically applying / rolling back deliveries on the
// client using the deterministic engine, so the UI updates instantly while the
// server round trip happens in the background.

import type {
  BallEventInput,
  InningsState,
  MatchConfig,
  MatchState,
} from "./types"
import { computeInningsState } from "./reducer"

type OptimisticDelivery = BallEventInput & { inningsId: string }

function inningsSetupFrom(innings: InningsState): Parameters<typeof computeInningsState>[1] {
  return {
    inningsNumber: innings.inningsNumber,
    inningsId: innings.inningsId,
    battingClubId: innings.battingClubId,
    battingClubName: innings.battingClubName,
    bowlingClubId: innings.bowlingClubId,
    bowlingClubName: innings.bowlingClubName,
    targetRuns: innings.targetRuns,
    playingXI: innings.playingXI,
    bowlingXI: innings.bowlingXI,
    isSuperOver: innings.isSuperOver,
  }
}

function currentInningsOf(state: MatchState): InningsState | null {
  if (state.currentInningsNumber === 1) return state.innings1
  if (state.currentInningsNumber === 2) return state.innings2
  return (
    state.superOvers?.find((innings) => innings.inningsNumber === state.currentInningsNumber) ??
    (state.currentInningsNumber === 3 ? state.superOver1 : state.superOver2)
  )
}

function setCurrentInnings(state: MatchState, innings: InningsState): MatchState {
  const next = { ...state }
  if (state.currentInningsNumber === 1) next.innings1 = innings
  else if (state.currentInningsNumber === 2) next.innings2 = innings
  else {
    const superOvers = state.superOvers ?? [state.superOver1, state.superOver2].filter(
      (item): item is InningsState => item !== null,
    )
    next.superOvers = [
      ...superOvers.filter((item) => item.inningsNumber !== innings.inningsNumber),
      innings,
    ].sort((a, b) => a.inningsNumber - b.inningsNumber)
    if (innings.inningsNumber === 3) next.superOver1 = innings
    if (innings.inningsNumber === 4) next.superOver2 = innings
  }
  return next
}

/**
 * Recompute the current innings from the authoritative server events, minus any
 * optimistically deleted events (by sequenceNumber), plus any pending
 * optimistic additions.
 */
export function computeDisplayState(
  state: MatchState,
  options: { adds?: OptimisticDelivery[]; deletes?: Set<number>; matchConfig?: MatchConfig },
): MatchState {
  const innings = currentInningsOf(state)
  if (!innings) return state
  const config = options.matchConfig ?? state.matchConfig
  const adds = options.adds ?? []
  const deletes = options.deletes ?? new Set<number>()

  // The API publishes SSE before its HTTP response, so for one render the
  // streamed state can contain an event that is still in `adds`. Without this
  // guard the reducer counts it twice and the score visibly jumps before the
  // cleanup effect removes the optimistic copy.
  const streamedSequences = new Set(innings.events.map((event) => event.sequenceNumber))
  const streamedClientEventIds = new Set(
    innings.events.map((event) => event.clientEventId).filter((id): id is string => Boolean(id)),
  )
  const pendingAdds = adds.filter((event) => {
    if (event.inningsId !== innings.inningsId) return false
    if (deletes.has(event.sequenceNumber)) return false
    // A clientEventId is the only reliable identity when several scorers are
    // online: another scorer's committed event can share our client sequence.
    if (event.clientEventId) return !streamedClientEventIds.has(event.clientEventId)
    // Legacy events without an id still need sequence-based reconciliation.
    return !streamedSequences.has(event.sequenceNumber)
  })

  const events = [...innings.events]
    .filter((e) => !deletes.has(e.sequenceNumber))
    .concat(pendingAdds)
  const next = computeInningsState(config, inningsSetupFrom(innings), events)
  return setCurrentInnings(state, next)
}

/** Build a `BallEventInput` for the next delivery, continuing the sequence. */
export function nextEvent(
  lastSeq: number,
  inningsId: string,
  payload: Omit<BallEventInput, "sequenceNumber">,
): BallEventInput {
  return { sequenceNumber: lastSeq + 1, ...payload }
}
