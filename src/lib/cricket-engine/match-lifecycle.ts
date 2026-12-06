import type { InningsState, MatchState } from "./types"

const persistedResultTypes = {
  none: null,
  win_runs: "WIN_RUNS",
  win_wickets: "WIN_WICKETS",
  tie: "TIE",
  no_result: "NO_RESULT",
  abandoned: "ABANDONED",
} as const

type StatusInnings = Pick<InningsState, "isCompleted" | "inningsNumber">
type MatchProgress = {
  innings1: StatusInnings | null
  innings2: StatusInnings | null
  superOvers?: StatusInnings[]
  superOver1: StatusInnings | null
  superOver2: StatusInnings | null
  resultType: MatchState["resultType"]
  matchStatus?: MatchState["matchStatus"]
}

export function matchStatusForState(state: MatchProgress): NonNullable<MatchState["matchStatus"]> {
  if (state.matchStatus === "ABANDONED") return "ABANDONED"
  if (state.resultType === "abandoned") return "ABANDONED"
  if (state.resultType !== "none" && state.resultType !== "tie") return "COMPLETED"

  const lastInnings = [
    state.innings1,
    state.innings2,
    ...(state.superOvers?.length ? state.superOvers : [state.superOver1, state.superOver2]),
  ]
    .filter((innings): innings is InningsState => innings !== null && innings !== undefined)
    .at(-1)

  if (!lastInnings) return "SCHEDULED"
  return lastInnings.isCompleted ? "INNINGS_BREAK" : "LIVE"
}

export function matchPersistenceFields(state: MatchState) {
  return {
    status: matchStatusForState(state),
    resultType: persistedResultTypes[state.resultType],
    resultSummary: state.resultSummary,
    winnerClubId: state.winnerClubId,
  }
}
