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
        inningsId: "innings-1",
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
    mockApiJson.mockResolvedValue({ ok: true })
    render(<ScoringConsole />)
  })

  afterEach(() => {
    expect(mockToastError).not.toHaveBeenCalled()
  })

  /** Find a field by its label text, open its combobox, pick the option by visible name. */
  async function selectField(labelText: string, optionName: string) {
    const label = screen.getAllByText(labelText).find((el) => el.closest('[data-slot="field"]')) as Element
    const field = label.closest('[data-slot="field"]') as HTMLElement
    const combobox = within(field).getByRole("combobox")
    await user.click(combobox)
    await user.click((await screen.findAllByRole("option", { name: optionName }))[0])
  }

  async function openInnings() {
    screen.getAllByText("Open the innings", {
      selector: '[data-slot="alert-title"]',
    })[0]
    await selectField("Opening batter 1", "Batter 1")
    await selectField("Opening batter 2", "Batter 2")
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

    const dismissalAlert = alertWithText("Who is out?")
    const combos = within(dismissalAlert).getAllByRole("combobox")
    await user.click(combos[0]) // dismissed batter combobox
    const options = screen.getAllByRole("option")
    expect(options.find((o) => o.textContent.startsWith("Non-striker ·"))!.getAttribute("aria-disabled")).toBe("true")
    await user.click(options.find((o) => o.textContent.startsWith("Striker ·"))!)
    await user.click(screen.getAllByRole("button", { name: "Confirm dismissal" })[0])

    alertWithText("Next batsman")
    const batsmanCombos = within(alertWithText("Next batsman")).getAllByRole("combobox")
    await user.click(batsmanCombos[0])
    await user.click(screen.getAllByRole("option")[0])
    await user.click(screen.getAllByRole("button", { name: "Confirm batsman" })[0])

    expect(scoreboard()).toBe("2 / 1")
  })

  it("allows the non-striker to be chosen on a run out, including runs completed", async () => {
    await openInnings()

    // 1 run rotates strike: Batter 2 is now on strike
    await user.click(screen.getAllByRole("button", { name: "Record 1 run" })[0])
    await user.click(screen.getAllByRole("button", { name: "Record wicket" })[0])

    const dismissalAlert = alertWithText("Who is out?")
    const combos = within(dismissalAlert).getAllByRole("combobox")
    await user.click(combos[1]) // wicket type
    await user.click(screen.getByRole("option", { name: "RUN OUT" }))
    const combos2 = within(dismissalAlert).getAllByRole("combobox")
    await user.click(combos2[0]) // dismissed batter combobox
    const options = screen.getAllByRole("option")
    expect(options.find((o) => o.textContent.startsWith("Non-striker ·"))!.getAttribute("aria-disabled")).not.toBe("true")
    await user.click(options.find((o) => o.textContent.startsWith("Non-striker ·"))!)
    await user.click(screen.getAllByRole("button", { name: "Confirm dismissal" })[0])

    alertWithText("Next batsman")
    const batsmanCombos = within(alertWithText("Next batsman")).getAllByRole("combobox")
    await user.click(batsmanCombos[0])
    await user.click(screen.getAllByRole("option")[0])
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
