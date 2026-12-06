// @vitest-environment jsdom
import React, { useCallback, useState } from "react"
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest"
import { cleanup, render, screen } from "@testing-library/react"
import { computeMatchState } from "@/lib/cricket-engine/reducer"
import type { MatchState } from "@/lib/cricket-engine/types"
import MatchPage from "@/app/matches/[matchId]/page"
import { useMatchStream } from "@/hooks/use-match-stream"
import { useSession } from "@/hooks/use-session"
import { apiJson } from "@/lib/api-client"

vi.mock("@/hooks/use-match-stream")
vi.mock("@/hooks/use-session")
vi.mock("@/lib/api-client")
vi.mock("@/lib/local-cache", () => ({
  readLocal: vi.fn(async () => null),
  writeLocal: vi.fn(async () => undefined),
}))
vi.mock("next/navigation", () => ({
  useParams: () => ({ matchId: "match-test" }),
  useRouter: () => ({ push: vi.fn(), refresh: vi.fn() }),
}))
vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    ...props
  }: React.AnchorHTMLAttributes<HTMLAnchorElement> & { href: string }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}))
vi.mock("@/components/animated-number", () => ({
  AnimatedNumber: ({ value }: { value: number }) => <span>{value}</span>,
}))
vi.mock("react-hot-toast", () => ({
  default: { error: vi.fn(), success: vi.fn() },
}))

const mockUseMatchStream = vi.mocked(useMatchStream)
const mockUseSession = vi.mocked(useSession)
const mockApiJson = vi.mocked(apiJson)
const matchId = "match-test"

const matchConfig = {
  oversPerInnings: 2,
  maxOversPerBowler: 1,
  ballsPerOver: 6,
  wideRuns: 1,
  noBallRuns: 1,
  lastManStands: false,
}

function buildTiedState(): MatchState {
  const state = computeMatchState(
    matchId,
    [
      {
        inningsNumber: 1,
        inningsId: "ac117458-42b8-45f0-ba45-8387362ce064",
        matchId,
        battingClubId: "home",
        battingClubName: "t1",
        bowlingClubId: "away",
        bowlingClubName: "t2",
        playingXI: [],
        bowlingXI: [],
        isSuperOver: false,
        events: [],
      },
    ],
    matchConfig,
    {
      homeClub: { id: "home", name: "t1", shortName: null },
      awayClub: { id: "away", name: "t2", shortName: null },
      playerNames: {},
    },
  )
  const innings1 = { ...state.innings1!, totalRuns: 15, isCompleted: true }
  const innings2 = {
    ...innings1,
    inningsNumber: 2,
    inningsId: "55e86e76-a0a5-4bdd-965d-a841245d4411",
    battingClubId: "away",
    battingClubName: "t2",
    bowlingClubId: "home",
    bowlingClubName: "t1",
    targetRuns: 16,
  }

  return {
    ...state,
    innings1,
    innings2,
    currentInningsNumber: 2,
    currentInningsId: innings2.inningsId,
    matchStatus: "INNINGS_BREAK",
    resultType: "tie",
    resultSummary: "Match tied",
  }
}

function buildCompletedState(): MatchState {
  const tied = buildTiedState()
  return {
    ...tied,
    innings2: { ...tied.innings2!, totalRuns: 21 },
    matchStatus: "COMPLETED",
    resultType: "win_wickets",
    resultSummary: "t2 won by 2 wickets",
    winnerClubId: "away",
  }
}

describe("MatchPage lifecycle messaging", () => {
  let streamState: MatchState

  beforeEach(() => {
    cleanup()
    streamState = buildTiedState()
    mockUseMatchStream.mockImplementation(() => {
      const [state, setState] = useState<MatchState | null>(streamState)
      const acceptState = useCallback((next: MatchState) => setState(next), [])
      return {
        state,
        acceptState,
        connected: true,
        connecting: false,
        reconnecting: false,
        lastUpdated: Date.now(),
      }
    })
    mockUseSession.mockReturnValue({
      session: { userId: "u1", email: "admin@test", role: "SCORER", clubIds: [] },
      user: null,
      status: "authenticated",
      loading: false,
      authenticated: true,
    })
  })

  afterEach(() => {
    cleanup()
  })

  it("explains that a tied regulation match needs a Super Over", async () => {
    mockApiJson.mockResolvedValue(buildTiedState())
    render(<MatchPage />)

    expect(await screen.findByText("Match tied — Super Over needed")).toBeTruthy()
    expect(screen.getByText("Tie-break needed")).toBeTruthy()
    expect(screen.getByRole("link", { name: /Start Super Over/ }).getAttribute("href")).toBe(
      `/matches/${matchId}/score`,
    )
  })

  it("replaces a stale tied stream snapshot with the authoritative completed state", async () => {
    mockApiJson.mockResolvedValue(buildCompletedState())
    render(<MatchPage />)

    expect(await screen.findAllByText("t2 won by 2 wickets")).toHaveLength(2)
    expect(screen.getByText("Completed")).toBeTruthy()
    expect(screen.queryByText("Match tied — Super Over needed")).toBeNull()
    expect(screen.queryByRole("link", { name: /Start Super Over/ })).toBeNull()
  })
})
