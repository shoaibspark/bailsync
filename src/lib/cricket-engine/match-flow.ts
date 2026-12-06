import type { InningsState, MatchState } from "./types"

type FlowInnings = Pick<InningsState, "isCompleted" | "inningsNumber">
type MatchProgress = {
  innings1: FlowInnings | null
  innings2: FlowInnings | null
  superOvers?: FlowInnings[]
  superOver1: FlowInnings | null
  superOver2: FlowInnings | null
  resultType: MatchState["resultType"]
  matchStatus?: MatchState["matchStatus"]
}

export function nextInningsNumber(
  state: MatchProgress,
): number | null {
  if (
    state.matchStatus === "COMPLETED" ||
    state.matchStatus === "ABANDONED" ||
    (state.resultType !== "none" && state.resultType !== "tie")
  ) {
    return null
  }

  const innings: InningsState[] = [
    state.innings1,
    state.innings2,
    ...(state.superOvers?.length ? state.superOvers : [state.superOver1, state.superOver2]),
  ].filter((entry): entry is InningsState => entry !== null && entry !== undefined)
  const latest = innings.at(-1)

  if (!state.innings1?.isCompleted || !latest?.isCompleted) return null
  if (!state.innings2) return 2
  if (state.resultType !== "tie") return null

  return latest.inningsNumber + 1
}

export function superOverBattingClubIds(
  inningsNumber: number,
  firstInningsBattingClubId: string,
  secondInningsBattingClubId: string,
): { battingClubId: string; bowlingClubId: string } {
  const pairNumber = Math.floor((inningsNumber - 3) / 2)
  const firstInPair = (inningsNumber - 3) % 2 === 0
  const firstRegulationTeamBatsFirst = pairNumber % 2 === 1
  const regulationBattingClubId =
    firstInPair === firstRegulationTeamBatsFirst
      ? firstInningsBattingClubId
      : secondInningsBattingClubId
  const otherClubId =
    regulationBattingClubId === firstInningsBattingClubId
      ? secondInningsBattingClubId
      : firstInningsBattingClubId
  return { battingClubId: regulationBattingClubId, bowlingClubId: otherClubId }
}
