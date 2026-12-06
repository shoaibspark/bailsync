// @vitest-environment jsdom
import { describe, expect, it, vi, beforeAll, beforeEach, afterEach } from "vitest"
import { render, screen, within, cleanup } from "@testing-library/react"
import userEvent from "@testing-library/user-event"
import { computeMatchState } from "@/lib/cricket-engine/reducer"
import ScoringConsole from "@/app/matches/[matchId]/score/page"
import { useMatchStream } from "@/hooks/use-match-stream"
import { useSession } from "@/hooks/use-session"
import { apiJson } from "@/lib/api-client"
import { offlineQueue } from "@/lib/offline-queue"
import { toast } from "react-hot-toast"

vi.mock("@/hooks/use-match-stream")
vi.mock("@/hooks/use-session")
vi.mock("@/lib/api-client")
vi.mock("@/lib/offline-queue")
vi.mock("react-hot-toast")
vi.mock("@/components/animated-number", () => ({
  AnimatedNumber: ({ value }: { value: number }) => (
    <span data-testid="animated-number">{value}</span>
  ),
}))
vi.mock("next/navigation", () => ({
  useParams: () => ({ matchId: "match-test" }),
  useRouter: () => ({ push: vi.fn(), replace: vi.fn() }),
  Link: ({ children }: { children: React.ReactNode }) => <span>{children}</span>,
}))

const mockUseMatchStream = vi.mocked(useMatchStream)
const mockUseSession = vi.mocked(useSession)
const mockApiJson = vi.mocked(apiJson)
const mockToastError = vi.mocked(toast.error)

// Radix primitives call pointer-capture methods jsdom doesn't implement.
beforeAll(() => {
  if (typeof Element !== "undefined" && !Element.prototype.setPointerCapture) {
    Element.prototype.setPointerCapture = () => {}
    Element.prototype.releasePointerCapture = () => {}
    Element.prototype.hasPointerCapture = () => true
    Element.prototype.scrollIntoView = () => {}
  }
  if (typeof ResizeObserver === "undefined") {
    // @ts-ignore - mock for jsdom
    globalThis.ResizeObserver = class ResizeObserver {
      observe = () => {}
      unobserve = () => {}
      disconnect = () => {}
    }
  }
})

const battingClubId = "club-bat"
const bowlingClubId = "club-bowl"
const matchId = "match-test"

// Batters s1..s11, bowlers b1..b11
const batters = Array.from({ length: 11 }, (_, i) => `s${i + 1}`)
const bowlers = Array.from({ length: 11 }, (_, i) => `b${i + 1}`)

const playerNames = Object.fromEntries([
  ...batters.map((id, i) => [id, `Batter ${i + 1}`]),
  ...bowlers.map((id, i) => [id, `Bowler ${i + 1}`]),
])

const matchConfig = {
  oversPerInnings: 20,
  maxOversPerBowler: 4,
  ballsPerOver: 6,
  wideRuns: 1,
  noBallRuns: 1,
  lastManStands: false,
}

function buildState(events: any[] = []) {
  return computeMatchState(
    matchId,
    [
      {
        inningsNumber: 1,
        inningsId: "ac117458-42b8-45f0-ba45-8387362ce064",
        matchId,
        battingClubId,
        battingClubName: "Batting Club",
        bowlingClubId,
        bowlingClubName: "Bowling Club",
        targetRuns: undefined,
        playingXI: batters,
        bowlingXI: bowlers,
        isSuperOver: false,
        events,
      },
    ],
    matchConfig,
    {
      homeClub: { id: "club-home", name: "Home", shortName: null },
      awayClub: { id: "club-away", name: "Away", shortName: null },
      playerNames,
    },
  )
}

describe("ScoringConsole headless — all ball possibilities", () => {
  const user = userEvent.setup()

  beforeEach(() => {
    cleanup()
    mockUseMatchStream.mockReturnValue({
      state: buildState(),
      acceptState: vi.fn(),
      connected: true,
      connecting: false,
      reconnecting: false,
      lastUpdated: Date.now(),
    })
    mockUseSession.mockReturnValue({
      session: { userId: "u1", email: "scorer@test", role: "SCORER", clubIds: [] },
      user: null,
      status: "authenticated",
      loading: false,
      authenticated: true,
    })
    mockApiJson.mockImplementation(async (input: any) => {
      const url = String(input)
      if (url.includes(`/api/matches/${matchId}/state`)) return buildState()
      if (url.includes("/players/search")) {
        return batters.map((id, i) => ({ id, name: `Batter ${i + 1}`, clubId: battingClubId }))
      }
      return []
    })
    render(<ScoringConsole />)
  })

  afterEach(() => {
    expect(mockToastError).not.toHaveBeenCalled()
  })

  /** Find a field by its label text, open its searchable select, pick the option by visible name. */
  async function selectField(labelText: string, optionName: string) {
    const label = screen.getAllByText(labelText).find((el) => el.closest('[data-slot="field"]')) as Element
    const field = label.closest('[data-slot="field"]') as HTMLElement
    const trigger = field.querySelector('button')
    await user.click(trigger!)
    const input = await screen.findByTestId("searchable-select-input")
    await user.clear(input)
    await user.type(input, optionName)
    const option = await screen.findByRole("option", { name: optionName })
    await user.click(option)
  }

  async function openInnings() {
    screen.getAllByText("Open the innings", {
      selector: '[data-slot="alert-title"]',
    })[0]
    await selectField("Striker", "Batter 1")
    await selectField("Non-striker", "Batter 2")
    await selectField("Opening bowler", "Bowler 1")
    await user.click(screen.getAllByRole("button", { name: "Start innings" })[0])
    await screen.findByText("Batting Club vs Bowling Club")
  }

  function scoreboard() {
    const numbers = screen.getAllByTestId("animated-number").map((el) => el.textContent)
    return `${numbers[0]} / ${numbers[1]}`
  }

  /** Find the alert whose text includes the given substring. */
  function alertWithText(text: string) {
    return screen.getAllByRole("alert").find((el) => el.textContent!.includes(text))!
  }

  it("disables scoring when the streamed innings ID is not a server UUID", async () => {
    cleanup()
    const staleState = buildState()
    staleState.currentInningsId = "ui-test-3"
    if (staleState.innings1) staleState.innings1.inningsId = "ui-test-3"
    mockUseMatchStream.mockReturnValue({
      state: staleState,
      acceptState: vi.fn(),
      connected: true,
      connecting: false,
      reconnecting: false,
      lastUpdated: Date.now(),
    })
    render(<ScoringConsole />)

    expect(
      await screen.findByText("This innings is not server-backed. Reconnect to refresh match state."),
    ).toBeTruthy()
    expect(screen.getByRole("button", { name: "Record 0 runs" }).hasAttribute("disabled")).toBe(true)
  })

  it("opens the innings then records every normal run type", async () => {
    await openInnings()

    for (const runs of [0, 1, 2, 3, 4, 6]) {
                    await user.click(screen.getAllByRole("button", { name: `Record ${runs} ${runs === 1 ? "run" : "runs"}` })[0])
    }

    expect(scoreboard()).toBe("16 / 0")
  })

  it("records each extra type", async () => {
    await openInnings()

                  await user.click(screen.getAllByRole("button", { name: "Record wide, one extra run" })[0])
                  await user.click(screen.getAllByRole("button", { name: "Record no ball, one extra run" })[0])
                  await user.click(screen.getAllByRole("button", { name: "Record bye, one extra run" })[0])
                  await user.click(screen.getAllByRole("button", { name: "Record leg bye, one extra run" })[0])
  })

  it("records a bowled wicket then a new batsman", async () => {
    await openInnings()
    await user.click(screen.getAllByRole("button", { name: "Record 2 runs" })[0])
    await user.click(screen.getAllByRole("button", { name: "Record wicket" })[0])

    const dismissalAlert = alertWithText("Wicket type")
    await selectField("Dismissed batter", "Batter 1")
    await user.click(screen.getAllByRole("button", { name: "Confirm dismissal" })[0])

    alertWithText("Next batsman")
    await selectField("Next batsman", "Batter 3")
    await user.click(screen.getAllByRole("button", { name: "Confirm batsman" })[0])

    expect(scoreboard()).toBe("2 / 1")
  })

  it("allows the non-striker to be chosen on a run out, including runs completed", async () => {
    await openInnings()

    // 1 run rotates strike: Batter 2 is now on strike
    await user.click(screen.getAllByRole("button", { name: "Record 1 run" })[0])
    await user.click(screen.getAllByRole("button", { name: "Record wicket" })[0])

    const dismissalAlert = alertWithText("Wicket type")
    const wicketTypeCombos = within(dismissalAlert).getAllByRole("combobox")
    await user.click(wicketTypeCombos[0]) // wicket type
    await user.click(screen.getByRole("option", { name: "RUN OUT" }))
    await selectField("Dismissed batter", "Batter 2")
    await user.click(screen.getAllByRole("button", { name: "Confirm dismissal" })[0])

    alertWithText("Next batsman")
    await selectField("Next batsman", "Batter 3")
    await user.click(screen.getAllByRole("button", { name: "Confirm batsman" })[0])

    expect(scoreboard()).toBe("1 / 1")
  })

  it("renders without errors after recording balls and a wicket at over end", async () => {
    for (let i = 0; i < 5; i += 1) {
      await user.click(screen.getAllByRole("button", { name: "Record 0 runs" })[0])
    }
    await user.click(screen.getAllByRole("button", { name: "Record wicket" })[0])
    await new Promise((r) => setTimeout(r, 50))

    // Component should still be rendering the scorer UI (not crashed)
    expect(screen.getByText("Record wicket")).toBeTruthy()
  })

  it("undo removes the last delivery", async () => {
    await openInnings()
    await user.click(screen.getAllByRole("button", { name: "Record 4 runs" })[0])
    expect(scoreboard()).toBe("4 / 0")

    await user.click(screen.getAllByRole("button", { name: "Undo" })[0])
    expect(scoreboard()).toBe("0 / 0")
  })
})
