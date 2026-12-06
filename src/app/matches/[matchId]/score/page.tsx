"use client"

import { useCallback, useEffect, useMemo, useRef, useState, type SVGProps } from "react"
import Link from "next/link"
import { useParams } from "next/navigation"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardFooter, CardHeader, CardTitle } from "@/components/ui/card"
import { Badge } from "@/components/ui/badge"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { SearchableSelect, searchJson } from "@/components/searchable-select"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Field, FieldGroup, FieldLabel } from "@/components/ui/field"
import { Empty, EmptyDescription, EmptyHeader, EmptyTitle } from "@/components/ui/empty"
import { RotateCcw, WifiOff, RefreshCw, Settings2, User, UserCheck, Trophy } from "lucide-react"
import toast from "react-hot-toast"
import { apiJson, isNetworkError } from "@/lib/api-client"
import { offlineQueue, flushQueue } from "@/lib/offline-queue"
import { readLocal, writeLocal } from "@/lib/local-cache"
import { useMatchStream } from "@/hooks/use-match-stream"
import { useCachedData } from "@/hooks/use-cached-data"
import { formatOvers, formatStrikeRate } from "@/lib/cricket-engine/formatters"
import { computeDisplayState } from "@/lib/cricket-engine/optimistic"
import { nextInningsNumber, superOverBattingClubIds } from "@/lib/cricket-engine/match-flow"
import {
  ALL_WICKET_TYPES,
  cancelStepsForDelivery,
  canCarryRunsOnWicketBall,
  completeStep,
  enqueueNextBowler,
  enqueueWicketSteps,
  isNonStrikerDismissalPossible,
  requiresFielder,
  type ScoringStep,
} from "@/lib/cricket-engine/scoring-flow"
import type { BallEventInput, InningsState, MatchState, WicketType } from "@/lib/cricket-engine/types"
import { AnimatedNumber } from "@/components/animated-number"
import { Skeleton } from "@/components/ui/skeleton"

const CACHE_KEY = (matchId: string) => `match:state:${matchId}`
const REMEMBER_KEY = (clubId: string) => `bailsync:remembered:${clubId}`
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const RUN_OPTIONS = [0, 1, 2, 3, 4, 6]
const WICKET_RUN_OPTIONS = [0, 1, 2, 3]

function isUuid(value: string | null | undefined): value is string {
  return typeof value === "string" && UUID_PATTERN.test(value)
}

type ActivePromptKind = "none" | "opening" | "dismissal" | "nextBatsman" | "nextBowler"
type ClubPlayer = { id: string; name: string; clubId: string }

type DeliveryPayload = BallEventInput & {
  matchId: string
  inningsId: string
  clientEventId: string
}

type BatterView = {
  playerId: string
  name: string
  runs: number
  balls: number
  strikeRate: number
  isOut: boolean
  isOnStrike: boolean
}

function selectedInnings(state: MatchState | null): InningsState | null {
  if (!state) return null
  const allInnings = [
    state.innings1,
    state.innings2,
    ...(state.superOvers?.length ? state.superOvers : [state.superOver1, state.superOver2]),
  ].filter((entry): entry is InningsState => entry !== null && entry !== undefined)
  if (
    state.matchStatus === "COMPLETED" ||
    state.matchStatus === "ABANDONED" ||
    (state.resultType !== "none" && state.resultType !== "tie")
  ) {
    return allInnings.at(-1) ?? null
  }
  if (state.currentInningsNumber === 1) return state.innings1
  if (state.currentInningsNumber === 2) return state.innings2
  return (
    state.superOvers?.find((innings) => innings.inningsNumber === state.currentInningsNumber) ??
    (state.currentInningsNumber === 3 ? state.superOver1 : state.superOver2)
  )
}

function batterView(
  innings: InningsState | null,
  playerId: string | null | undefined,
  playerNames: Record<string, string> | undefined,
  isOnStrike: boolean,
): BatterView | null {
  if (!innings || !playerId) return null
  const existing = innings.batters.find((batter) => batter.playerId === playerId)
  if (existing) {
    return {
      ...existing,
      name: playerNames?.[existing.playerId] || existing.name || "Unknown player",
    }
  }
  return {
    playerId,
    name: playerNames?.[playerId] ?? playerId,
    runs: 0,
    balls: 0,
    strikeRate: 0,
    isOut: false,
    isOnStrike,
  }
}

function newClientEventId() {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID()
  return `${Date.now()}-${Math.random().toString(36).slice(2)}`
}

function BatIcon(props: SVGProps<SVGSVGElement>) {
  return (
    <svg
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      {...props}
    >
      <path d="M15.8 2.7a4.6 4.6 0 0 1 6.5 6.5L11.6 19.9 4 12.3l11.8-9.6Z" />
      <path d="m8.4 15.5-4.7 4.7" />
      <path d="m5.1 12.9 6 6" />
    </svg>
  )
}

function isLegalDelivery(event: BallEventInput) {
  return event.extraType !== "WIDE" && event.extraType !== "NO_BALL"
}

function deliveryLabel(event: BallEventInput) {
  if (event.isWicket) return "W"
  if (event.extraType === "WIDE") return `wd${event.extraRuns || 1}`
  if (event.extraType === "NO_BALL") return `nb${event.extraRuns || 1}`
  if (event.extraType === "BYE") return `b${event.runsScored + event.extraRuns}`
  if (event.extraType === "LEG_BYE") return `lb${event.runsScored + event.extraRuns}`
  if (event.extraType === "PENALTY") return `p${event.extraRuns}`
  return String(event.runsScored)
}

function deliveryVariant(event: BallEventInput): "default" | "secondary" | "destructive" | "outline" {
  if (event.isWicket) return "destructive"
  if (event.runsScored >= 4 || event.extraRuns >= 4) return "secondary"
  return "outline"
}

function readRemembered(clubId: string): string[] {
  if (!clubId || typeof localStorage === "undefined") return []
  try {
    const value = JSON.parse(localStorage.getItem(REMEMBER_KEY(clubId)) ?? "[]")
    return Array.isArray(value) ? value.filter((id): id is string => typeof id === "string") : []
  } catch {
    return []
  }
}

function rememberPlayers(clubId: string, playerIds: string[]) {
  if (!clubId || typeof localStorage === "undefined") return
  const merged = Array.from(new Set([...readRemembered(clubId), ...playerIds.filter(Boolean)]))
  try {
    localStorage.setItem(REMEMBER_KEY(clubId), JSON.stringify(merged))
  } catch {}
}

/** Merge players by id, keeping the newest name/club for each. */
function mergePlayers(current: ClubPlayer[], next: ClubPlayer[]): ClubPlayer[] {
  const byId = new Map(current.map((player) => [player.id, player]))
  for (const player of next) byId.set(player.id, { ...byId.get(player.id), ...player })
  return Array.from(byId.values())
}

export default function ScoringConsole() {
  const { matchId } = useParams<{ matchId: string }>()
  const stream = useMatchStream(matchId)
  const acceptStreamState = stream.acceptState

  const [cachedState, setCachedState] = useState<MatchState | null>(null)
  const [validatedMatchId, setValidatedMatchId] = useState<string | null>(null)
  const [online, setOnline] = useState(typeof navigator !== "undefined" ? navigator.onLine : true)
  const [pending, setPending] = useState(0)
  const [submitting, setSubmitting] = useState(false)
  const [adds, setAdds] = useState<DeliveryPayload[]>([])
  const [deletes, setDeletes] = useState<Set<number>>(new Set())
  const [announcement, setAnnouncement] = useState("")

  const [steps, setSteps] = useState<ScoringStep[]>([])
  const [selectedOpeningBatters, setSelectedOpeningBatters] = useState<string[]>([])
  const [selectedOpeningBowler, setSelectedOpeningBowler] = useState("")
  const [openingSelection, setOpeningSelection] = useState<{
    strikerId: string
    nonStrikerId: string
    bowlerId: string
  } | null>(null)
  const [nextBatsmanId, setNextBatsmanId] = useState("")
  const [nextBowlerId, setNextBowlerId] = useState("")
  const [selectedWicketType, setSelectedWicketType] = useState<WicketType>("BOWLED")
  const [dismissedPlayerId, setDismissedPlayerId] = useState("")
  const [fielderId, setFielderId] = useState("")
  const [wicketRuns, setWicketRuns] = useState(0)
  const [pendingWicket, setPendingWicket] = useState<DeliveryPayload | null>(null)
  const [pendingBowlerId, setPendingBowlerId] = useState<string | null>(null)
  // Players typed into a selector are added to their club and to the match squad
  // on the spot, so a fixture between brand-new clubs can be scored immediately.
  const [localPlayers, setLocalPlayers] = useState<ClubPlayer[]>([])

  // The step the scorer is being asked to answer right now. Steps are queued
  // because a wicket on the last ball of an over needs three answers: who was
  // dismissed, who comes in, and who bowls next.
  const activeStep: ScoringStep | null = steps.length > 0 ? steps[0] : null
  const activeKind: ActivePromptKind = activeStep?.kind ?? "none"

  const nextSequenceRef = useRef(1)
  const openingPromptRef = useRef("")
  const overPromptRef = useRef("")

  const serverState = stream.state ?? cachedState
  const stateReady = !online || validatedMatchId === matchId
  const isLoading = !serverState && (stream.connecting || stream.reconnecting)

  // Preload all players/clubs from IndexedDB (instant) and refresh from API
  // in the background so SearchableSelect popovers show local data first.
  const playersCache = useCachedData<ClubPlayer[]>("players:list", () =>
    apiJson<ClubPlayer[]>("/api/players"),
  )
  const cachedPlayers = playersCache.data ?? []

  // Names from the server plus players created during this innings, so a newly
  // typed name is shown before the next state frame arrives.
  const playerNames = useMemo<Record<string, string>>(() => {
    const names: Record<string, string> = {}
    for (const player of localPlayers) names[player.id] = player.name
    return { ...names, ...(serverState?.playerNames ?? {}) }
  }, [localPlayers, serverState?.playerNames])

  useEffect(() => {
    let active = true
    readLocal<MatchState>(CACHE_KEY(matchId))
      .then((cached) => {
        if (active && cached?.data) setCachedState(cached.data)
      })
      .catch(() => {})
    return () => {
      active = false
    }
  }, [matchId])

  useEffect(() => {
    if (!online) return
    let active = true
    apiJson<MatchState>(`/api/matches/${matchId}/state`, { cache: "no-store" })
      .then((state) => {
        if (!active) return
        acceptStreamState(state)
        setCachedState(state)
        setValidatedMatchId(matchId)
      })
      .catch((cause: unknown) => {
        if (!active) return
        if (isNetworkError(cause)) {
          setOnline(false)
          return
        }
        toast.error(cause instanceof Error ? cause.message : "Unable to refresh match state")
      })
    return () => {
      active = false
    }
  }, [acceptStreamState, matchId, online])

  useEffect(() => {
    if (!serverState) return
    writeLocal(CACHE_KEY(matchId), serverState).catch(() => {})
  }, [matchId, serverState])

  useEffect(() => {
    const goOnline = () => setOnline(true)
    const goOffline = () => setOnline(false)
    window.addEventListener("online", goOnline)
    window.addEventListener("offline", goOffline)
    return () => {
      window.removeEventListener("online", goOnline)
      window.removeEventListener("offline", goOffline)
    }
  }, [])

  const displayState = useMemo(
    () =>
      serverState
        ? computeDisplayState(serverState, { adds, deletes, matchConfig: serverState.matchConfig })
        : null,
    [serverState, adds, deletes],
  )

  const innings = useMemo(() => (displayState ? selectedInnings(displayState) : null), [displayState])
  const inningsId = innings?.inningsId ?? serverState?.currentInningsId ?? ""

  // The engine derives openers from playingXI order. Until the first delivery,
  // use the user's selection as a local overlay so no dot ball is consumed.
  const striker = batterView(
    innings,
    openingSelection?.strikerId ?? innings?.strikerId,
    playerNames,
    true,
  )
  const nonStriker = batterView(
    innings,
    openingSelection?.nonStrikerId ?? innings?.nonStrikerId,
    playerNames,
    false,
  )
  const currentBowler = innings?.bowlers.find((bowler) => bowler.isCurrent)
  const effectiveBowlerId = pendingBowlerId ?? openingSelection?.bowlerId ?? currentBowler?.playerId ?? ""
  const displayBowler = innings?.bowlers.find((bowler) => bowler.playerId === effectiveBowlerId)

  const playerName = useCallback(
    (playerId?: string | null) =>
      playerId ? playerNames[playerId] ?? "Unknown player" : "Unknown player",
    [playerNames],
  )

  const searchPlayers = async (clubId: string, query: string): Promise<ClubPlayer[]> => {
    const results = await searchJson<ClubPlayer>(`/api/players/search?clubId=${clubId}`, query)
    return results.map((p) => ({ id: p.id, name: p.name, clubId: p.clubId ?? clubId }))
  }

  const createPlayer = async (clubId: string, name: string): Promise<ClubPlayer> => {
    const player = await apiJson<ClubPlayer>("/api/players", {
      method: "POST",
      body: { clubId, name, role: "NONE" },
    })
    const created = { id: player.id, name: player.name, clubId: player.clubId ?? clubId }
    setLocalPlayers((prev) => mergePlayers(prev, [created]))
    return created
  }

  /** Add players to the match squad so the engine and scorecard can use them. */
  const registerSquad = useCallback(
    async (clubId: string, playerIds: string[]) => {
      if (!clubId || playerIds.length === 0) return
      const existing =
        (clubId === innings?.battingClubId ? innings?.playingXI : innings?.bowlingXI) ?? []
      const ids = Array.from(new Set([...existing, ...playerIds.filter(Boolean)]))
      try {
        await apiJson(`/api/matches/${matchId}/team`, {
          method: "POST",
          body: { clubId, playerIds: ids },
        })
      } catch {
        // Not fatal: the player stays selectable locally and the next pick retries.
      }
    },
    [matchId, innings?.battingClubId, innings?.playingXI, innings?.bowlingXI],
  )

  const ballsPerOver = displayState?.matchConfig.ballsPerOver || 6
  const pendingSequences = useMemo(
    () => new Set(adds.filter((event) => event.inningsId === inningsId).map((event) => event.sequenceNumber)),
    [adds, inningsId],
  )

  const latestOverBalls = useMemo(() => {
    if (!innings || innings.events.length === 0) return []
    let legalInOver = innings.legalBalls % ballsPerOver
    if (legalInOver === 0) legalInOver = ballsPerOver
    const result: BallEventInput[] = []
    for (let index = innings.events.length - 1; index >= 0; index -= 1) {
      const event = innings.events[index]
      result.unshift(event)
      if (!isLegalDelivery(event)) continue
      legalInOver -= 1
      if (legalInOver <= 0) break
    }
    return result
  }, [innings, ballsPerOver])

  const recentDeliveries = useMemo(() => {
    if (!innings) return []
    let legalBalls = 0
    return innings.events
      .map((event) => {
        const label = `${Math.floor(legalBalls / ballsPerOver) + 1}.${(legalBalls % ballsPerOver) + 1}`
        const outcome = event.isWicket
          ? `${playerName(event.dismissedPlayerId)} out`
          : event.commentaryText || `${playerName(event.strikerId)} · ${playerName(event.bowlerId)}`
        const row = {
          event,
          label,
          result: deliveryLabel(event),
          outcome,
          isPending: pendingSequences.has(event.sequenceNumber),
        }
        if (isLegalDelivery(event)) legalBalls += 1
        return row
      })
      .reverse()
      .slice(0, 6)
  }, [innings, ballsPerOver, playerName, pendingSequences])

  const battingClubId = innings?.battingClubId ?? ""
  const bowlingClubId = innings?.bowlingClubId ?? ""

  const battingClubPlayers = useMemo<ClubPlayer[]>(() => {
    const xi = (innings?.playingXI ?? []).map((id) => ({
      id,
      clubId: battingClubId,
      name: playerNames[id] ?? id,
    }))
    return [
      ...xi,
      ...localPlayers.filter(
        (player) => player.clubId === battingClubId && !xi.some((existing) => existing.id === player.id),
      ),
    ]
  }, [innings?.playingXI, playerNames, battingClubId, localPlayers])
  const openingBatters = battingClubPlayers

  const bowlingClubPlayers = useMemo<ClubPlayer[]>(() => {
    const xi = (innings?.bowlingXI ?? []).map((id) => ({
      id,
      clubId: bowlingClubId,
      name: playerNames[id] ?? id,
    }))
    return [
      ...xi,
      ...localPlayers.filter(
        (player) => player.clubId === bowlingClubId && !xi.some((existing) => existing.id === player.id),
      ),
    ]
  }, [innings?.bowlingXI, playerNames, bowlingClubId, localPlayers])

  const availableBatsmen = useMemo(() => {
    if (!innings) return []
    return battingClubPlayers.filter((player) => {
      if (player.id === striker?.playerId || player.id === nonStriker?.playerId) return false
      const stat = innings.batters.find((batter) => batter.playerId === player.id)
      return !stat?.isOut
    })
  }, [innings, battingClubPlayers, striker?.playerId, nonStriker?.playerId])

  // Batters who are already out cannot come in again; the search results for a
  // picker come from the whole club, so they must be filtered out explicitly.
  const outBatterIds = useMemo(
    () =>
      new Set(
        (innings?.batters ?? []).filter((batter) => batter.isOut).map((batter) => batter.playerId),
      ),
    [innings?.batters],
  )

  const availableBowlers = useMemo(() => {
    if (!innings) return []
    const candidates = bowlingClubPlayers.filter((player) => {
      if (player.id === effectiveBowlerId) return false
      const stat = innings.bowlers.find((bowler) => bowler.playerId === player.id)
      return !stat?.atMaxOvers
    })
    const withoutPrevious = candidates.filter((player) => player.id !== innings.previousBowlerId)
    return withoutPrevious.length > 0 ? withoutPrevious : candidates
  }, [innings, bowlingClubPlayers, effectiveBowlerId])

  const battingKey = battingClubPlayers.map((p) => p.id).join(",")
  const bowlingKey = bowlingClubPlayers.map((p) => p.id).join(",")

  const updatePending = useCallback(async () => {
    const count = await offlineQueue.count(matchId, inningsId)
    setPending(count)
  }, [matchId, inningsId])

  useEffect(() => {
    updatePending()
  }, [updatePending])

  useEffect(() => {
    const serverSeq = selectedInnings(serverState ?? stream.state ?? cachedState)?.lastSequenceNumber ?? 0
    const localSeq = adds
      .filter((event) => event.inningsId === inningsId)
      .reduce((max, event) => Math.max(max, event.sequenceNumber), 0)
    nextSequenceRef.current = Math.max(serverSeq, localSeq) + 1
  }, [serverState, stream.state, cachedState, adds, inningsId])

  // SSE is the source of truth: once a locally optimistic delivery appears in
  // the streamed state, drop the optimistic copy.
  useEffect(() => {
    if (!stream.state) return
    const streamedInnings = [
      stream.state.innings1,
      stream.state.innings2,
      ...(stream.state.superOvers?.length
        ? stream.state.superOvers
        : [stream.state.superOver1, stream.state.superOver2]),
    ].filter((entry): entry is InningsState => entry !== null && entry !== undefined)
    const eventsByInningsId = new Map(streamedInnings.map((entry) => [entry.inningsId, entry.events]))
    const currentEvents = streamedInnings.find((entry) => entry.inningsId === inningsId)?.events ?? []
    setAdds((prev) =>
      prev.filter((event) => {
        // Another scorer can commit a different event with the same client
        // sequence, so an id-bearing optimistic event is removed only by id.
        const events = eventsByInningsId.get(event.inningsId)
        if (!events) return true
        if (event.clientEventId) return !events.some((item) => item.clientEventId === event.clientEventId)
        return !events.some((item) => item.sequenceNumber === event.sequenceNumber)
      }),
    )
    setDeletes((prev) => {
      const next = new Set(prev)
      for (const event of currentEvents) next.delete(event.sequenceNumber)
      return next
    })
  }, [stream.state, inningsId])

  useEffect(() => {
    if (!battingClubId || !bowlingClubId || !battingKey || !bowlingKey) return
    const rememberedBatters = readRemembered(battingClubId)
    const rememberedBowler = readRemembered(bowlingClubId)

    setSelectedOpeningBatters((prev) => {
      const retained = prev.filter((id) => openingBatters.some((player) => player.id === id))
      if (retained.length === 2) return retained
      const preferred = openingBatters
        .filter((player) => rememberedBatters.includes(player.id))
        .map((player) => player.id)
      const chosen = preferred.length >= 2 ? preferred.slice(0, 2) : openingBatters.slice(0, 2).map((p) => p.id)
      return chosen
    })
    setSelectedOpeningBowler((prev) => {
      if (prev) return prev
      const preferred = bowlingClubPlayers.find((player) => rememberedBowler.includes(player.id))
      return preferred?.id ?? bowlingClubPlayers[0]?.id ?? ""
    })
  }, [battingClubId, bowlingClubId, battingKey, bowlingKey, openingBatters, bowlingClubPlayers])

  const inningsKey = innings ? `${innings.inningsId}:${innings.inningsNumber}` : ""

  useEffect(() => {
    setOpeningSelection(null)
    setDeletes(new Set())
  }, [inningsKey])

  useEffect(() => {
    if (!innings || !inningsKey || openingPromptRef.current === inningsKey) return
    if (innings.lastSequenceNumber === 0) {
      openingPromptRef.current = inningsKey
      setSteps([{ kind: "opening" }])
      setAnnouncement("Choose the opening batters and bowler")
    }
  }, [innings, inningsKey])

  useEffect(() => {
    if (openingSelection && innings && innings.lastSequenceNumber > 0) setOpeningSelection(null)
  }, [openingSelection, innings?.lastSequenceNumber])

  useEffect(() => {
    if (!innings || !displayState || innings.isCompleted || !inningsKey) return
    const ballsPerOver = displayState.matchConfig.ballsPerOver || 6
    if (innings.legalBalls <= 0 || innings.legalBalls % ballsPerOver !== 0) return
    const overKey = `${inningsKey}:${Math.floor(innings.legalBalls / ballsPerOver)}`
    if (overPromptRef.current === overKey) return
    overPromptRef.current = overKey
    // The next bowler is appended to the queue: an over that ends on a wicket
    // still has to ask who was dismissed and who comes in first.
    setSteps((prev) => enqueueNextBowler(prev))
    setNextBowlerId(availableBowlers[0]?.id ?? "")
    setAnnouncement("Over complete — choose the next bowler")
  }, [innings, inningsKey, displayState, availableBowlers])

  useEffect(() => {
    if (pendingBowlerId && currentBowler?.playerId === pendingBowlerId) setPendingBowlerId(null)
  }, [pendingBowlerId, currentBowler?.playerId])

  const revertOptimistic = useCallback((event: DeliveryPayload) => {
    setAdds((prev) => prev.filter((item) => item.clientEventId !== event.clientEventId))
    setSteps((prev) => cancelStepsForDelivery(prev, event.clientEventId))
    setPendingWicket((prev) => (prev?.clientEventId === event.clientEventId ? null : prev))
  }, [])

  const postDelivery = useCallback(
    async (event: DeliveryPayload) => {
      if (!online) {
        try {
          await offlineQueue.add(event)
          await updatePending()
          // Keep the optimistic delivery visible until its SSE frame arrives.
          // A queued ball should appear immediately even while offline.
          toast.error("Connection lost. Delivery saved locally for sync")
          setAnnouncement("Delivery saved locally for sync")
          return
        } catch {
          revertOptimistic(event)
          toast.error("Connection lost and the delivery could not be stored on this device")
          return
        }
      }

      try {
        await apiJson(`/api/matches/${matchId}/innings/${inningsId}/balls`, {
          method: "POST",
          body: [event],
        })
        // Keep the optimistic delivery visible. The SSE `state` frame published
        // by the API is the only thing that may remove it, so a fast response
        // can never make the score flicker backwards. No success toast: the
        // scoreboard itself is the confirmation.
        setAnnouncement("Delivery recorded")
      } catch (cause: any) {
        revertOptimistic(event)
        if (isNetworkError(cause)) {
          try {
            await offlineQueue.add(event)
            await updatePending()
            toast.error("Connection lost. Delivery saved locally for sync")
            setAnnouncement("Delivery saved locally for sync")
            return
          } catch {
            toast.error("Connection lost and the delivery could not be stored on this device")
            return
          }
        }
        toast.error(cause.message ?? "Unable to record this delivery")
      }
    },
    [matchId, inningsId, online, updatePending, revertOptimistic],
  )

  const recordDelivery = useCallback(
    (payload: Partial<Omit<BallEventInput, "sequenceNumber">>) => {
      if (!stateReady) {
        toast.error("Refreshing match state. Please wait before scoring.")
        return
      }
      if (!isUuid(inningsId)) {
        toast.error("This innings is not available on the server. Refresh match state before scoring.")
        return
      }
      if (!inningsId || !striker || !nonStriker || !effectiveBowlerId) {
        toast.error("Select the openers and a bowler before recording a delivery")
        return
      }
      const event: DeliveryPayload = {
        sequenceNumber: nextSequenceRef.current++,
        matchId,
        inningsId,
        clientEventId: newClientEventId(),
        strikerId: striker.playerId,
        nonStrikerId: nonStriker.playerId,
        bowlerId: effectiveBowlerId,
        runsScored: payload.runsScored ?? 0,
        extraType: payload.extraType ?? "NONE",
        extraRuns: payload.extraRuns ?? 0,
        isWicket: payload.isWicket ?? false,
        wicketType: payload.wicketType,
        dismissedPlayerId: payload.dismissedPlayerId,
        fielderId: payload.fielderId,
        incomingBatterId: payload.incomingBatterId,
        commentaryText: payload.commentaryText,
      }
      setAdds((prev) => [...prev, event])
      postDelivery(event)
    },
    [inningsId, striker, nonStriker, effectiveBowlerId, matchId, postDelivery, stateReady],
  )

  const sync = async () => {
    if (!isUuid(inningsId)) {
      toast.error("This innings is not available on the server. Refresh match state before syncing.")
      return
    }
    if (!stateReady) return
    setSubmitting(true)
    try {
      const result = await flushQueue(matchId, inningsId)
      await updatePending()
      if (result.failed) {
        toast.error("Some deliveries could not be synced")
      } else {
        setAnnouncement(`${result.flushed} queued deliveries synced`)
      }
    } catch (cause: any) {
      toast.error(cause.message ?? "Unable to sync queued deliveries")
    } finally {
      setSubmitting(false)
    }
  }

  const undo = async () => {
    if (!stateReady || !isUuid(inningsId)) {
      toast.error("Refreshing match state. Please wait before changing the score.")
      return
    }
    setSubmitting(true)
    let deletedSequence: number | undefined
    try {
      const currentAdds = adds.filter((event) => event.inningsId === inningsId)
      if (currentAdds.length > 0) {
        const last = currentAdds[currentAdds.length - 1]
        setAdds((prev) => prev.filter((event) => event.clientEventId !== last.clientEventId))
        if (pendingWicket?.clientEventId === last.clientEventId) setPendingWicket(null)
        setAnnouncement("Delivery removed")
        return
      }
      deletedSequence = selectedInnings(stream.state ?? cachedState)?.lastSequenceNumber
      if (deletedSequence == null) {
        toast.error("No delivery to undo")
        return
      }
      setDeletes((prev) => new Set(prev).add(deletedSequence!))
      await apiJson(`/api/matches/${matchId}/innings/${inningsId}/balls/last`, { method: "DELETE" })
      setAnnouncement("Last delivery undone")
    } catch (cause: any) {
      if (deletedSequence != null) {
        setDeletes((prev) => {
          const next = new Set(prev)
          next.delete(deletedSequence!)
          return next
        })
      }
      toast.error(cause.message ?? "Unable to undo")
    } finally {
      setSubmitting(false)
    }
  }

  const confirmOpening = async () => {
    const [firstBatter, secondBatter] = selectedOpeningBatters
    if (!firstBatter || !secondBatter || firstBatter === secondBatter || !selectedOpeningBowler) {
      toast.error("Pick two different opening batters and the opening bowler")
      return
    }
    rememberPlayers(battingClubId, [firstBatter, secondBatter])
    rememberPlayers(bowlingClubId, [selectedOpeningBowler])
    setOpeningSelection({
      strikerId: firstBatter,
      nonStrikerId: secondBatter,
      bowlerId: selectedOpeningBowler,
    })
    setSteps([])
    setAnnouncement("Openers ready — record the first delivery")
    await Promise.all([
      registerSquad(battingClubId, [firstBatter, secondBatter]),
      registerSquad(bowlingClubId, [selectedOpeningBowler]),
    ])
  }

  const openWicket = () => {
    if (!striker || !nonStriker || !effectiveBowlerId || !inningsId) return
    const event: DeliveryPayload = {
      sequenceNumber: nextSequenceRef.current++,
      matchId,
      inningsId,
      clientEventId: newClientEventId(),
      strikerId: striker.playerId,
      nonStrikerId: nonStriker.playerId,
      bowlerId: effectiveBowlerId,
      runsScored: 0,
      extraType: "NONE",
      extraRuns: 0,
      isWicket: true,
      wicketType: selectedWicketType,
      dismissedPlayerId: striker.playerId,
      incomingBatterId: undefined,
      commentaryText: "Wicket",
    }
    setPendingWicket(event)
    setAdds((prev) => [...prev, event])
    setSteps((prev) => enqueueWicketSteps(prev, event.clientEventId))
    setDismissedPlayerId(striker.playerId)
    setFielderId("")
    setWicketRuns(0)
    setNextBatsmanId(availableBatsmen[0]?.id ?? "")
    setAnnouncement("Wicket — record who was out")
  }

  /** Keep the dismissal details consistent with the chosen wicket type. */
  const changeWicketType = (value: WicketType) => {
    setSelectedWicketType(value)
    if (
      !isNonStrikerDismissalPossible(value) &&
      dismissedPlayerId === (pendingWicket?.nonStrikerId ?? nonStriker?.playerId)
    ) {
      setDismissedPlayerId(pendingWicket?.strikerId ?? striker?.playerId ?? "")
    }
    if (!requiresFielder(value)) setFielderId("")
    if (!canCarryRunsOnWicketBall(value)) setWicketRuns(0)
  }

  const confirmDismissal = () => {
    if (!pendingWicket || !dismissedPlayerId) return
    const updated: DeliveryPayload = {
      ...pendingWicket,
      dismissedPlayerId,
      wicketType: selectedWicketType,
      fielderId: fielderId || undefined,
      runsScored: wicketRuns,
      commentaryText: `${playerName(dismissedPlayerId)} ${selectedWicketType
        .replaceAll("_", " ")
        .toLowerCase()}`,
    }
    setPendingWicket(updated)
    setAdds((prev) =>
      prev.map((event) => (event.clientEventId === updated.clientEventId ? updated : event)),
    )
    setSteps((prev) =>
      completeStep(prev, { kind: "dismissal", deliveryId: updated.clientEventId }),
    )
    setAnnouncement(`${playerName(dismissedPlayerId)} is out — choose the next batsman`)
  }

  const confirmNextBatsman = async () => {
    if (!nextBatsmanId || !pendingWicket) return
    const completed: DeliveryPayload = {
      ...pendingWicket,
      incomingBatterId: nextBatsmanId,
      wicketType: selectedWicketType,
    }
    setAdds((prev) =>
      prev.map((event) => (event.clientEventId === completed.clientEventId ? completed : event)),
    )
    rememberPlayers(battingClubId, [nextBatsmanId])
    setPendingWicket(null)
    setSteps((prev) =>
      completeStep(prev, { kind: "nextBatsman", deliveryId: completed.clientEventId }),
    )
    setNextBatsmanId("")
    setAnnouncement("New batsman at the crease")
    // Register before the delivery so the engine knows the incoming batter.
    await registerSquad(battingClubId, [nextBatsmanId])
    postDelivery(completed)
  }

  const cancelWicket = () => {
    if (pendingWicket) {
      setAdds((prev) => prev.filter((e) => e.clientEventId !== pendingWicket.clientEventId))
      setSteps((prev) => cancelStepsForDelivery(prev, pendingWicket.clientEventId))
    }
    setPendingWicket(null)
    setDismissedPlayerId("")
    setFielderId("")
    setWicketRuns(0)
    setNextBatsmanId("")
    setAnnouncement("Wicket cancelled")
  }

  const confirmNextBowler = async () => {
    if (!nextBowlerId) return
    rememberPlayers(bowlingClubId, [nextBowlerId])
    setPendingBowlerId(nextBowlerId)
    setSteps((prev) => completeStep(prev, { kind: "nextBowler" }))
    setNextBowlerId("")
    setAnnouncement("New bowler — next delivery")
    await registerSquad(bowlingClubId, [nextBowlerId])
  }

  const playerSearchableSelect = (
    label: string,
    valueId: string | null,
    players: ClubPlayer[],
    clubId: string,
    onChange: (playerId: string | null) => void,
    placeholder: string,
    isSelectable?: (player: ClubPlayer) => boolean,
  ) => {
    const selectedPlayer = valueId ? players.find((p) => p.id === valueId) ?? null : null
    return (
      <Field>
        <FieldLabel>{label}</FieldLabel>
        <SearchableSelect<ClubPlayer>
          value={selectedPlayer}
          onChange={(player) => {
            // Keep the picked player locally so the field shows their name even
            // before the squad/state refetch (and for club players not yet in
            // the match squad).
            if (player) setLocalPlayers((prev) => mergePlayers(prev, [player]))
            onChange(player?.id ?? null)
          }}
          placeholder={placeholder}
          searchFn={async (query) => {
            const results = await searchPlayers(clubId, query)
            return isSelectable ? results.filter(isSelectable) : results
          }}
          localOptions={cachedPlayers.filter((p) => p.clubId === clubId && (!isSelectable || isSelectable(p)))}
          allowCreate
          createLabel="Create new player"
          onCreate={(name) => createPlayer(clubId, name)}
          renderOption={(player) => player.name}
          renderSelected={(player) => player.name}
        />
      </Field>
    )
  }

  const renderPrompt = () => {
    if (innings?.isCompleted) return null
    if (activeKind === "none") return null

    if (activeKind === "opening") {
      return (
        <Alert className="border-primary/30 bg-primary/5">
          <Trophy />
          <AlertTitle>Open the innings</AlertTitle>
          <AlertDescription className="grid gap-4">
            <FieldGroup className="grid gap-3 sm:grid-cols-3">
              {playerSearchableSelect(
                "Striker",
                selectedOpeningBatters[0] ?? null,
                openingBatters.filter((player) => player.id !== selectedOpeningBatters[1]),
                battingClubId,
                (value) => setSelectedOpeningBatters([value ?? "", selectedOpeningBatters[1] ?? ""]),
                "Select striker",
                (player) =>
                  openingBatters.some((eligible) => eligible.id === player.id) &&
                  player.id !== selectedOpeningBatters[1],
              )}
              {playerSearchableSelect(
                "Non-striker",
                selectedOpeningBatters[1] ?? null,
                openingBatters.filter((player) => player.id !== selectedOpeningBatters[0]),
                battingClubId,
                (value) => setSelectedOpeningBatters([selectedOpeningBatters[0] ?? "", value ?? ""]),
                "Select non-striker",
                (player) =>
                  openingBatters.some((eligible) => eligible.id === player.id) &&
                  player.id !== selectedOpeningBatters[0],
              )}
              {playerSearchableSelect(
                "Opening bowler",
                selectedOpeningBowler || null,
                bowlingClubPlayers,
                bowlingClubId,
                (value) => setSelectedOpeningBowler(value ?? ""),
                "Select bowler",
              )}
            </FieldGroup>
            <div className="flex gap-2">
              <Button variant="outline" onClick={() => setSteps([])}>
                Cancel
              </Button>
              <Button
                onClick={confirmOpening}
                disabled={
                  selectedOpeningBatters.length !== 2 ||
                  selectedOpeningBatters[0] === selectedOpeningBatters[1] ||
                  !selectedOpeningBowler ||
                  submitting
                }
              >
                Start innings
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )
    }

    if (activeKind === "dismissal") {
      const nonStrikerAllowed = isNonStrikerDismissalPossible(selectedWicketType)
      // Read the batters from the delivery itself: the optimistic wicket is
      // already applied to the displayed innings, so with no spare batter the
      // dismissed striker reads as null there. The pending delivery still
      // knows exactly who was at the crease.
      const dismissalStrikerId = pendingWicket?.strikerId ?? striker?.playerId ?? ""
      const dismissalNonStrikerId = pendingWicket?.nonStrikerId ?? nonStriker?.playerId ?? ""
      return (
        <Alert className="border-primary/30 bg-primary/5">
          <User />
          <AlertTitle>Wicket type</AlertTitle>
          <AlertDescription className="grid gap-4">
            <FieldGroup className="grid gap-3 sm:grid-cols-2">
              <Field>
                <FieldLabel>Wicket type</FieldLabel>
                <Select value={selectedWicketType} onValueChange={(value) => changeWicketType(value as WicketType)}>
                  <SelectTrigger>
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {ALL_WICKET_TYPES.map((type) => (
                        <SelectItem key={type} value={type}>
                          {type.replaceAll("_", " ")}
                        </SelectItem>
                      ))}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              <Field>
                <FieldLabel>Dismissed batter</FieldLabel>
                <Select
                  value={dismissedPlayerId}
                  onValueChange={setDismissedPlayerId}
                >
                  <SelectTrigger>
                    <SelectValue placeholder="Select batter" />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      {dismissalStrikerId && (
                        <SelectItem key="striker" value={dismissalStrikerId}>
                          Striker · {playerName(dismissalStrikerId)}
                        </SelectItem>
                      )}
                      {dismissalNonStrikerId && dismissalNonStrikerId !== dismissalStrikerId && (
                        <SelectItem
                          key="non-striker"
                          value={dismissalNonStrikerId}
                          disabled={!nonStrikerAllowed}
                        >
                          Non-striker · {playerName(dismissalNonStrikerId)}
                        </SelectItem>
                      )}
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </Field>
              {!nonStrikerAllowed && dismissedPlayerId === dismissalNonStrikerId && (
                <p className="mt-1 text-[10px] text-muted-foreground">
                  Only the striker can be out on this dismissal type
                </p>
              )}
              {requiresFielder(selectedWicketType) && (
                <Field>
                  <FieldLabel>Fielder</FieldLabel>
                  {playerSearchableSelect(
                    "Fielder",
                    fielderId || null,
                    bowlingClubPlayers,
                    bowlingClubId,
                    (value) => setFielderId(value ?? ""),
                    "Select fielder",
                  )}
                </Field>
              )}
              {canCarryRunsOnWicketBall(selectedWicketType) && (
                <Field>
                  <FieldLabel>Runs completed</FieldLabel>
                  <Select value={String(wicketRuns)} onValueChange={(value) => setWicketRuns(Number(value))}>
                    <SelectTrigger>
                      <SelectValue placeholder="0" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectGroup>
                        {WICKET_RUN_OPTIONS.map((runs) => (
                          <SelectItem key={runs} value={String(runs)}>
                            {runs}
                          </SelectItem>
                        ))}
                      </SelectGroup>
                    </SelectContent>
                  </Select>
                </Field>
              )}
            </FieldGroup>
            <div className="flex gap-2">
              <Button variant="outline" onClick={cancelWicket}>
                Cancel
              </Button>
              <Button
                onClick={confirmDismissal}
                disabled={!dismissedPlayerId || submitting}
              >
                Confirm dismissal
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )
    }

    if (activeKind === "nextBatsman") {
      return (
        <Alert className="border-primary/30 bg-primary/5">
          <User />
          <AlertTitle>Next batsman</AlertTitle>
          <AlertDescription className="grid gap-4">
            <FieldGroup className="grid gap-3 sm:grid-cols-2">
              {playerSearchableSelect(
                "Next batsman",
                nextBatsmanId || null,
                availableBatsmen,
                battingClubId,
                (value) => setNextBatsmanId(value ?? ""),
                "Select batsman",
                (player) =>
                  !outBatterIds.has(player.id) &&
                  player.id !== striker?.playerId &&
                  player.id !== nonStriker?.playerId,
              )}
            </FieldGroup>
            <div className="flex gap-2">
              <Button variant="outline" onClick={cancelWicket}>
                Cancel
              </Button>
              <Button onClick={confirmNextBatsman} disabled={!nextBatsmanId || submitting}>
                Confirm batsman
              </Button>
            </div>
          </AlertDescription>
        </Alert>
      )
    }

    return (
      <Alert className="border-primary/30 bg-primary/5">
        <UserCheck />
        <AlertTitle>Next bowler</AlertTitle>
        <AlertDescription className="grid gap-4">
          {playerSearchableSelect(
            "Next bowler",
            nextBowlerId || null,
            availableBowlers,
            bowlingClubId,
            (value) => setNextBowlerId(value ?? ""),
            "Select bowler",
          )}
          <div className="flex gap-2">
            <Button variant="outline" onClick={() => setSteps((prev) => prev.filter((step) => step.kind !== "nextBowler"))}>
              Cancel
            </Button>
            <Button onClick={confirmNextBowler} disabled={!nextBowlerId || submitting}>
              Confirm bowler
            </Button>
          </div>
        </AlertDescription>
      </Alert>
    )
  }

  if (isLoading) {
    return (
      <div className="mx-auto w-full max-w-7xl px-4 py-4 sm:px-6 sm:py-6 lg:py-8">
        <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
          <Card className="overflow-hidden lg:col-span-2">
            <CardContent className="grid gap-4 p-4 sm:p-6">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="h-12 w-32" />
              <div className="grid grid-cols-6 gap-1.5 sm:gap-3">
                {[0, 1, 2, 3, 4, 5].map((i) => (
                  <Skeleton key={i} className="h-16 sm:h-20" />
                ))}
              </div>
            </CardContent>
          </Card>
          <Card className="h-72 overflow-hidden lg:col-span-2">
            <CardContent className="p-4 sm:p-6">
              <Skeleton className="h-8 w-40" />
              <Skeleton className="mt-3 h-40 w-full" />
            </CardContent>
          </Card>
        </div>
      </div>
    )
  }

  if (!serverState || (stream.reconnecting && !stream.connected)) {
    return (
      <div className="mx-auto w-full max-w-3xl px-4 py-10">
        <div className="rounded-lg border border-destructive/50 bg-destructive/10 p-4">
          <h3 className="font-semibold text-destructive">Live scoring is disconnected</h3>
          <p className="mt-1 text-sm text-muted-foreground">
            Reconnecting to the live score stream. Your queued deliveries are safe on this device.
          </p>
        </div>
      </div>
    )
  }

  if (!innings || !inningsId) {
    return (
      <div className="mx-auto w-full max-w-2xl px-4 py-10">
        <Card>
          <CardHeader>
            <div className="mb-3 flex size-11 items-center justify-center rounded-full bg-muted">
              <Settings2 />
            </div>
            <CardTitle>Set up the match before scoring</CardTitle>
            <CardDescription>Record the toss and match rules to start scoring.</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-col gap-4 sm:flex-row">
            <Button asChild>
              <Link href={`/matches/${matchId}/setup`}>Open match setup</Link>
            </Button>
            <Button asChild variant="outline">
              <Link href={`/matches/${matchId}`}>View match details</Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    )
  }

  const nextNumber = displayState ? nextInningsNumber(displayState) : null
  const canStartNextInnings = stateReady && nextNumber !== null && Boolean(innings?.isCompleted)
  const matchComplete = Boolean(
    displayState &&
      (displayState.matchStatus === "COMPLETED" ||
        (displayState.resultType !== "none" && displayState.resultType !== "tie")),
  )
  const tieAwaitingSuperOver = Boolean(
    !matchComplete &&
      displayState?.resultType === "tie" &&
      nextNumber !== null &&
      nextNumber >= 3 &&
      nextNumber % 2 === 1,
  )
  const superOverInningsBreak = Boolean(
    !matchComplete &&
      displayState?.resultType === "tie" &&
      innings.isSuperOver &&
      innings.isCompleted &&
      nextNumber !== null &&
      nextNumber >= 4 &&
      nextNumber % 2 === 0,
  )
  const superOverRound = tieAwaitingSuperOver && nextNumber !== null
    ? Math.ceil((nextNumber - 2) / 2)
    : null
  const nextSuperOverBattingClubId =
    displayState?.innings1 && nextNumber !== null && nextNumber >= 3
      ? superOverBattingClubIds(
          nextNumber,
          displayState.innings1.battingClubId,
          displayState.innings1.bowlingClubId,
        ).battingClubId
      : null
  const nextSuperOverBattingClubName =
    nextSuperOverBattingClubId === displayState?.innings1?.battingClubId
      ? displayState.innings1?.battingClubName
      : displayState?.innings1?.bowlingClubName
  const lastSuperOver =
    displayState?.superOvers?.at(-1) ?? displayState?.superOver2 ?? displayState?.superOver1
  const nextSuperOverTarget =
    nextNumber !== null && nextNumber >= 4 && nextNumber % 2 === 0
      ? (lastSuperOver?.totalRuns ?? 0) + 1
      : null
  const canScore =
    stateReady &&
    isUuid(inningsId) &&
    !submitting &&
    !matchComplete &&
    !innings?.isCompleted &&
    Boolean(striker && nonStriker && effectiveBowlerId)

  const matchSummary = (() => {
    if (!displayState) return null
    const inningsList = [
      displayState.innings1,
      displayState.innings2,
      ...(displayState.superOvers ?? [displayState.superOver1, displayState.superOver2]),
    ].filter((entry): entry is InningsState => entry !== null)
    const batters = inningsList.flatMap((inn) => (inn.batters ?? []).map((b) => ({ ...b, inningsNumber: inn.inningsNumber, team: inn.battingClubName })))
    const bowlers = inningsList.flatMap((inn) => (inn.bowlers ?? []).map((b) => ({ ...b, inningsNumber: inn.inningsNumber, team: inn.bowlingClubName })))
    const topBatter = [...batters].sort((a, b) => (b.runs - a.runs) || (a.balls - b.balls) || ((b.fours + b.sixes * 2) - (a.fours + a.sixes * 2)))[0]
    const topBowler = [...bowlers].sort((a, b) => (b.wickets - a.wickets) || (a.runsConceded - b.runsConceded) || (a.ballsBowled - b.ballsBowled))[0]
    const batterPoints = topBatter ? topBatter.runs + topBatter.fours + topBatter.sixes * 2 : -1
    const bowlerPoints = topBowler ? topBowler.wickets * 20 - topBowler.runsConceded / 10 : -1
    const motm = bowlerPoints > batterPoints ? (topBowler ? { kind: "bowler" as const, ...topBowler } : null) : (topBatter ? { kind: "batter" as const, ...topBatter } : null)
    return { topBatter, topBowler, motm }
  })()

  const startNextInnings = async () => {
    if (nextNumber === null || !stateReady) return
    setSubmitting(true)
    try {
      const { state: next } = await apiJson<{ state: MatchState }>(`/api/matches/${matchId}/innings`, {
        method: "POST",
        body: { inningsNumber: nextNumber },
      })
      stream.acceptState(next)
      setCachedState(next)
      setOpeningSelection(null)
      setSteps([])
      setPendingBowlerId(null)
      openingPromptRef.current = ""
      overPromptRef.current = ""
      const message = nextNumber >= 3 ? "Super Over started" : "Next innings started"
      setAnnouncement(message)
      toast.success(message)
    } catch (cause: any) {
      toast.error(cause.message ?? "Unable to start next innings")
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-3 py-4 max-[374px]:px-2 sm:px-6 sm:py-6 lg:py-8">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-start sm:justify-between">
        <div className="min-w-0">
          <h1 className="text-balance break-words text-base font-bold tracking-tight sm:text-3xl">
            {innings.battingClubName} vs {innings.bowlingClubName}
          </h1>
          <p className="mt-1 text-sm text-muted-foreground">
            Innings {innings.inningsNumber} · {serverState.homeClub?.name ?? "Home"} vs{" "}
            {serverState.awayClub?.name ?? "Away"}
          </p>
        </div>
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="outline" size="sm">
            <Link href={`/matches/${matchId}`}>Match centre</Link>
          </Button>
          {!matchComplete && !tieAwaitingSuperOver && !superOverInningsBreak && (
            <Button asChild variant="ghost" size="sm">
              <Link href={`/matches/${matchId}/setup`}>Setup</Link>
            </Button>
          )}
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-[minmax(320px,420px)_minmax(0,1fr)]">
        <Card data-scoring-panel="compact" className="overflow-hidden gap-0 py-0 lg:col-span-2">
          <CardHeader className="border-b bg-muted/30 px-4 py-3 sm:px-6">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <div className="min-w-0">
                <CardTitle>
                  {matchComplete
                    ? "Final score"
                    : tieAwaitingSuperOver
                    ? "Tied score"
                    : superOverInningsBreak
                      ? "Super Over score"
                      : innings.isCompleted
                        ? "Innings score"
                        : "Live score"}
                </CardTitle>
                <CardDescription className="mt-1 truncate text-xs sm:text-sm">
                  {innings.battingClubName} batting · {innings.bowlingClubName} bowling
                </CardDescription>
              </div>
              <div className="flex flex-wrap gap-1.5">
                <Badge variant={online ? "secondary" : "destructive"}>{online ? "Online" : "Offline"}</Badge>
                {matchComplete ? (
                  <Badge variant="default">Completed</Badge>
                ) : tieAwaitingSuperOver ? (
                  <Badge variant="secondary">Tied · Super Over next</Badge>
                ) : superOverInningsBreak ? (
                  <Badge variant="outline">Super Over innings break</Badge>
                ) : displayState?.matchStatus === "INNINGS_BREAK" ? (
                  <Badge variant="outline">Innings break</Badge>
                ) : stream.connected ? (
                  <Badge variant="outline">Live</Badge>
                ) : null}
                {pending > 0 && <Badge variant="outline">{pending} queued</Badge>}
                {innings.isCompleted && !tieAwaitingSuperOver && !superOverInningsBreak && <Badge variant="outline">Complete</Badge>}
              </div>
            </div>
          </CardHeader>
          <CardContent className="grid gap-3 p-3 max-[374px]:p-2 sm:gap-4 sm:p-6">
            <div className="grid gap-3 sm:flex sm:items-end sm:justify-between">
              <div className="min-w-0">
                <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-muted-foreground">
                  {innings.isSuperOver ? `Super Over ${Math.ceil((innings.inningsNumber - 2) / 2)}` : `Innings ${innings.inningsNumber}`}
                </p>
                <div
                  className="mt-0.5 flex items-baseline gap-1.5 font-mono font-bold tracking-tight"
                  aria-hidden="true"
                >
                  <AnimatedNumber value={innings.totalRuns} className="text-4xl sm:text-5xl" />
                  <span className="mx-0.5 text-xl text-muted-foreground sm:text-3xl">/</span>
                  <AnimatedNumber value={innings.wickets} className="text-3xl sm:text-4xl" />
                </div>
              </div>
              <div className="grid grid-cols-3 gap-2 sm:grid-cols-6">
                <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Overs</p>
                  <p className="mt-0.5 text-sm font-semibold">{formatOvers(innings.legalBalls, ballsPerOver)}</p>
                </div>
                <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">CRR</p>
                  <p className="mt-0.5 text-sm font-semibold">{innings.crr}</p>
                </div>
                <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                  <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Extras</p>
                  <p className="mt-0.5 text-sm font-semibold">{innings.extras.total}</p>
                </div>
                {innings.targetRuns !== undefined ? (
                  <>
                    <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Target</p>
                      <p className="mt-0.5 text-sm font-semibold">{innings.targetRuns}</p>
                    </div>
                    <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                      <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">Need</p>
                      <p className="mt-0.5 text-sm font-semibold">{innings.runsRemaining}</p>
                    </div>
                    {!innings.isCompleted && (
                      <div className="rounded-md border bg-muted/20 px-2 py-1.5">
                        <p className="text-[9px] font-semibold uppercase tracking-wider text-muted-foreground">RRR</p>
                        <p className="mt-0.5 text-sm font-semibold">{innings.rrr}</p>
                      </div>
                    )}
                  </>
                ) : null}
              </div>
            </div>

            {!innings.isCompleted && !matchComplete && (
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
              <div className="min-w-0 rounded-md border bg-muted/20 p-2">
                <p className="flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                  <BatIcon className="size-3" />
                  Striker
                </p>
                <p className="mt-0.5 truncate text-sm font-semibold sm:text-xs">{striker?.name ?? "—"}</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-[10px]">
                  {striker ? `${striker.runs} (${striker.balls}) · SR ${formatStrikeRate(striker.runs, striker.balls)}` : "Pick an opener"}
                </p>
              </div>
              <div className="min-w-0 rounded-md border bg-muted/20 p-2">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Non-striker</p>
                <p className="mt-0.5 truncate text-sm font-semibold sm:text-xs">{nonStriker?.name ?? "—"}</p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-[10px]">
                  {nonStriker ? `${nonStriker.runs} (${nonStriker.balls}) · SR ${formatStrikeRate(nonStriker.runs, nonStriker.balls)}` : "Pick an opener"}
                </p>
              </div>
              <div className="col-span-2 min-w-0 rounded-md border bg-muted/20 p-2 sm:col-span-1">
                <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Bowler</p>
                <p className="mt-0.5 truncate text-sm font-semibold sm:text-xs">
                  {effectiveBowlerId ? playerName(effectiveBowlerId) : "Pick bowler"}
                </p>
                <p className="mt-0.5 truncate text-[11px] text-muted-foreground sm:text-[10px]">
                  {displayBowler
                    ? `${displayBowler.overs} ov · ${displayBowler.maidens} maid · ${displayBowler.runsConceded} runs · ${displayBowler.wickets} wkts`
                    : "No figures yet"}
                </p>
              </div>
            </div>
            )}

            <div className="grid gap-4 border-t pt-3">
              {!innings.isCompleted && !matchComplete && (
              <>
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-sm font-semibold">Record delivery</p>
                  <p className="text-xs text-muted-foreground">
                    {!stateReady
                      ? "Refreshing match state before scoring."
                      : !isUuid(inningsId)
                        ? "This innings is not server-backed. Reconnect to refresh match state."
                        : "Tap the runs scored on this ball."}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  onClick={undo}
                  disabled={submitting || !stateReady || !isUuid(inningsId)}
                >
                  <RotateCcw data-icon="inline-start" />
                  Undo
                </Button>
              </div>

              {renderPrompt()}
              </>
              )}

              {(innings.isCompleted || matchComplete) && (
                <Card className="overflow-hidden border-primary/30 bg-gradient-to-br from-primary/10 via-card to-card">
                  <CardHeader className="flex-row items-start gap-3 space-y-0 p-4 sm:p-5">
                    <div className="flex size-10 shrink-0 items-center justify-center rounded-full bg-primary/15 text-primary">
                      <Trophy aria-hidden="true" />
                    </div>
                    <div className="min-w-0">
                      <CardDescription className="text-xs font-semibold uppercase tracking-wider text-primary">
                        {tieAwaitingSuperOver
                          ? "Tie-break"
                          : matchComplete
                            ? "Final result"
                            : superOverInningsBreak
                              ? `Super Over ${Math.ceil((innings.inningsNumber - 2) / 2)} · Innings break`
                            : innings.isSuperOver
                              ? "Super Over complete"
                              : `Innings ${innings.inningsNumber} complete`}
                      </CardDescription>
                      <CardTitle className="mt-1 text-lg leading-snug sm:text-xl">
                        {tieAwaitingSuperOver
                          ? nextNumber === 3
                            ? "Match tied"
                            : `Super Over ${superOverRound! - 1} tied`
                          : superOverInningsBreak
                            ? "First innings complete"
                          : matchComplete
                            ? "Match complete"
                            : "Innings complete"}
                      </CardTitle>
                      <p className="mt-1 break-words text-sm font-medium text-foreground">
                        {superOverInningsBreak
                          ? `${innings.battingClubName} finished on ${innings.totalRuns}/${innings.wickets} in ${formatOvers(innings.legalBalls, ballsPerOver)} overs.`
                          : displayState?.resultSummary ?? `${innings.battingClubName} ${innings.totalRuns}/${innings.wickets} in ${formatOvers(innings.legalBalls, ballsPerOver)} overs.`}
                      </p>
                    </div>
                  </CardHeader>
                  <CardContent className="grid gap-3 px-4 pb-4 pt-0 sm:px-5 sm:pb-5">
                    {tieAwaitingSuperOver && (
                      <div className="rounded-lg border bg-background/70 p-3">
                        <p className="text-sm font-semibold">
                          {nextNumber === 3
                            ? "A Super Over will decide the winner."
                            : `Still level after Super Over ${superOverRound! - 1}.`}
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          {nextSuperOverBattingClubName ? `${nextSuperOverBattingClubName} will bat first. ` : ""}
                          One over and two wickets per team.
                          {superOverRound !== null && superOverRound > 1 && " Batting order alternates each round."}
                        </p>
                      </div>
                    )}
                    {superOverInningsBreak && nextSuperOverTarget !== null && (
                      <div className="rounded-lg border bg-background/70 p-3">
                        <p className="text-sm font-semibold">
                          Target {nextSuperOverTarget} for {nextSuperOverBattingClubName ?? "the chasing team"}.
                        </p>
                        <p className="mt-1 text-sm text-muted-foreground">
                          One over to chase; the innings ends when the target is reached or two wickets fall.
                        </p>
                      </div>
                    )}
                    {!matchComplete && !tieAwaitingSuperOver && !superOverInningsBreak && canStartNextInnings && displayState?.innings1 && (
                      <p className="text-sm text-muted-foreground">
                        {nextNumber === 2 ? (
                          <>Target for {displayState.innings1.bowlingClubName}: {displayState.innings1.totalRuns + 1} runs.</>
                        ) : (
                          <>
                            Super Overs use one over and two wickets per team.{" "}
                            {nextNumber === 3 ? "The team that batted second in regulation bats first." : "The batting order alternates for each new Super Over."}
                          </>
                        )}
                      </p>
                    )}
                    {matchComplete && matchSummary?.motm && (
                      <div className="flex min-w-0 items-center gap-3 rounded-lg border bg-background/70 p-3">
                        <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-primary/10 text-primary">
                          <Trophy aria-hidden="true" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">
                            Player of the match
                          </p>
                          <p className="truncate font-semibold text-foreground">{matchSummary.motm.name}</p>
                        </div>
                        <p className="shrink-0 text-right text-xs text-muted-foreground">
                          {matchSummary.motm.kind === "batter"
                            ? `${matchSummary.motm.runs} (${matchSummary.motm.balls}) · SR ${formatStrikeRate(matchSummary.motm.runs, matchSummary.motm.balls)}`
                            : `${matchSummary.motm.wickets}/${matchSummary.motm.runsConceded} · ${matchSummary.motm.overs} ov`}
                        </p>
                      </div>
                    )}
                    {matchComplete && (matchSummary?.topBatter || matchSummary?.topBowler) && (
                      <div className="grid grid-cols-2 gap-2 max-[359px]:grid-cols-1">
                        {matchSummary.topBatter && (
                          <div className="min-w-0 rounded-lg border bg-background/70 p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Top batter</p>
                            <p className="mt-1 break-words text-sm font-semibold text-foreground">{matchSummary.topBatter.name}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">{matchSummary.topBatter.runs} ({matchSummary.topBatter.balls})</p>
                          </div>
                        )}
                        {matchSummary.topBowler && (
                          <div className="min-w-0 rounded-lg border bg-background/70 p-3">
                            <p className="text-[10px] font-semibold uppercase tracking-wider text-muted-foreground">Top bowler</p>
                            <p className="mt-1 break-words text-sm font-semibold text-foreground">{matchSummary.topBowler.name}</p>
                            <p className="mt-0.5 text-xs text-muted-foreground">{matchSummary.topBowler.wickets}/{matchSummary.topBowler.runsConceded} ({matchSummary.topBowler.overs} ov)</p>
                          </div>
                        )}
                      </div>
                    )}
                  </CardContent>
                  <CardFooter className="flex-col gap-2 border-t bg-background/40 p-4 sm:flex-row sm:justify-end sm:p-5">
                    {canStartNextInnings && (
                      <Button className="w-full sm:w-auto" onClick={startNextInnings} disabled={submitting}>
                        {nextNumber && nextNumber >= 3
                          ? nextNumber % 2 === 0
                            ? `Start Super Over ${Math.ceil((nextNumber - 2) / 2)} · Innings 2`
                            : `Start Super Over ${Math.ceil((nextNumber - 2) / 2)}`
                          : "Start next innings"}
                      </Button>
                    )}
                    <Button className="w-full sm:w-auto" asChild variant={canStartNextInnings ? "outline" : "default"}>
                      <Link href={`/matches/${matchId}`}>
                        {tieAwaitingSuperOver ? "View full scorecard" : "View match summary"}
                      </Link>
                    </Button>
                  </CardFooter>
                </Card>
              )}

              {!innings.isCompleted && !matchComplete && (
              <>
              <div className="grid gap-2">
                <p className="text-xs font-semibold text-muted-foreground sm:hidden">Runs</p>
                {/* Two rows on phones so every run button is a comfortable
                    thumb target; one row of six from tablet up. */}
                <div className="grid grid-cols-3 gap-2 sm:grid-cols-6 sm:gap-3">
                  {RUN_OPTIONS.map((runs) => (
                    <Button
                      key={runs}
                      type="button"
                      className="h-14 min-w-0 px-1 text-2xl font-bold sm:h-20"
                      variant={runs === 6 ? "destructive" : runs >= 4 ? "secondary" : "default"}
                      onClick={() => recordDelivery({ runsScored: runs })}
                      disabled={!canScore || activeKind !== "none"}
                      aria-label={`Record ${runs} ${runs === 1 ? "run" : "runs"}`}
                    >
                      {runs}
                    </Button>
                  ))}
                </div>
              </div>

              <div>
                <p className="mb-1.5 text-xs font-semibold">Extras</p>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  <Button
                    variant="outline"
                    className="h-14"
                    onClick={() => recordDelivery({ runsScored: 0, extraType: "WIDE", extraRuns: 1 })}
                    disabled={!canScore || activeKind !== "none"}
                    aria-label="Record wide, one extra run"
                  >
                    Wide +1
                  </Button>
                  <Button
                    variant="outline"
                    className="h-14"
                    onClick={() => recordDelivery({ runsScored: 0, extraType: "NO_BALL", extraRuns: 1 })}
                    disabled={!canScore || activeKind !== "none"}
                    aria-label="Record no ball, one extra run"
                  >
                    No ball +1
                  </Button>
                  <Button
                    variant="outline"
                    className="h-14"
                    onClick={() => recordDelivery({ runsScored: 0, extraType: "BYE", extraRuns: 1 })}
                    disabled={!canScore || activeKind !== "none"}
                    aria-label="Record bye, one extra run"
                  >
                    Bye +1
                  </Button>
                  <Button
                    variant="outline"
                    className="h-14"
                    onClick={() => recordDelivery({ runsScored: 0, extraType: "LEG_BYE", extraRuns: 1 })}
                    disabled={!canScore || activeKind !== "none"}
                    aria-label="Record leg bye, one extra run"
                  >
                    Leg bye +1
                  </Button>
                </div>
              </div>

              <Button
                variant="destructive"
                className="h-14 w-full text-base"
                onClick={openWicket}
                disabled={!canScore || activeKind !== "none"}
              >
                Record wicket
              </Button>
              </>
              )}

              {pending > 0 && (
                <Alert>
                  <WifiOff />
                  <AlertTitle>{pending} deliveries waiting to sync</AlertTitle>
                  <AlertDescription className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                    <span>Keep this screen open until all deliveries are synced.</span>
                    <Button variant="outline" size="sm" onClick={sync} disabled={submitting || !online || !stateReady || !isUuid(inningsId)}>
                      <RefreshCw data-icon="inline-start" />
                      Sync now
                    </Button>
                  </AlertDescription>
                </Alert>
              )}
            </div>

            <p className="sr-only" role="status" aria-live="polite" aria-atomic="true">
              {`${innings.totalRuns} runs for ${innings.wickets} wickets after ${innings.overs} overs`}
            </p>
          </CardContent>
        </Card>

        {/* The live-score strip above already shows all three players on phones,
            so the detailed card is desktop-only to keep mobile scrolling short. */}
        <Card className="hidden overflow-hidden lg:col-start-1 lg:block">
          <CardHeader className="border-b bg-muted/30 px-4 py-4 sm:px-6">
            <CardTitle>Players</CardTitle>
            <CardDescription className="mt-1">
              Striker, non-striker, and current bowler.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <div className="grid grid-cols-2 gap-3">
              <div className="min-w-0 rounded-lg border p-3">
                <p className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  <BatIcon className="size-3.5" />
                  Striker
                </p>
                <p className="mt-2 flex min-w-0 items-center gap-1.5 font-bold">
                  <BatIcon className="size-4 shrink-0 text-primary" />
                  <span className="truncate">{striker?.name ?? "—"}</span>
                </p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {striker
                    ? `${striker.runs} (${striker.balls}) · SR ${formatStrikeRate(striker.runs, striker.balls)}`
                    : "Pick an opener"}
                </p>
              </div>
              <div className="min-w-0 rounded-lg border p-3">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Non-striker</p>
                <p className="mt-2 truncate font-bold">{nonStriker?.name ?? "—"}</p>
                <p className="mt-1 text-sm text-muted-foreground">
                  {nonStriker
                    ? `${nonStriker.runs} (${nonStriker.balls}) · SR ${formatStrikeRate(nonStriker.runs, nonStriker.balls)}`
                    : "Pick an opener"}
                </p>
              </div>
            </div>

            <div className="mt-3 flex items-center justify-between gap-3 rounded-lg border p-3">
              <div className="min-w-0">
                <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">Bowling</p>
                <p className="mt-1 truncate font-bold">
                  {effectiveBowlerId ? playerName(effectiveBowlerId) : "Pick bowler"}
                </p>
                <p className="mt-0.5 text-sm text-muted-foreground">
                  {displayBowler
                    ? `${displayBowler.overs} ov · ${displayBowler.maidens} maid · ${displayBowler.runsConceded} runs · ${displayBowler.wickets} wkts`
                    : "No figures yet"}
                </p>
              </div>
              {pendingBowlerId && <Badge variant="secondary">Next over</Badge>}
            </div>
          </CardContent>
        </Card>

        <Card className="overflow-hidden lg:col-span-2">
          <CardHeader className="border-b bg-muted/30 px-4 py-4 sm:px-6">
            <CardTitle>Ball by ball</CardTitle>
            <CardDescription className="mt-1">
              Latest over and delivery record.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-4 sm:p-6">
            <div className="grid gap-4">
              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">Latest over</p>
                <div className="flex flex-wrap gap-1.5">
                  {latestOverBalls.length > 0 ? (
                    latestOverBalls.map((event) => (
                      <Badge key={event.sequenceNumber} variant={deliveryVariant(event)} className="min-w-9 justify-center font-mono">
                        {deliveryLabel(event)}
                      </Badge>
                    ))
                  ) : (
                    <span className="text-sm text-muted-foreground">No balls yet</span>
                  )}
                </div>
              </div>

              <div>
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                  Delivery record
                </p>
                {recentDeliveries.length > 0 ? (
                  <div className="grid gap-2">
                    {recentDeliveries.map((row) => (
                      <div
                        key={row.event.sequenceNumber}
                        className="flex items-center gap-3 rounded-lg border px-3 py-2"
                      >
                        <Badge
                          variant={deliveryVariant(row.event)}
                          className="w-10 shrink-0 justify-center font-mono"
                        >
                          {row.result}
                        </Badge>
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-sm font-medium">{row.outcome}</p>
                          <p className="text-xs text-muted-foreground">
                            Ball {row.label} · {playerName(row.event.bowlerId)}
                          </p>
                        </div>
                        {row.isPending && <Badge variant="outline">Pending</Badge>}
                      </div>
                    ))}
                  </div>
                ) : (
                  <Empty className="border-dashed p-4">
                    <EmptyHeader>
                      <EmptyTitle className="text-sm">No deliveries yet</EmptyTitle>
                      <EmptyDescription>Record a ball to see it here.</EmptyDescription>
                    </EmptyHeader>
                  </Empty>
                )}
              </div>
            </div>

            <p className="sr-only" role="status" aria-live="polite">
              {announcement}
            </p>
          </CardContent>
        </Card>
      </div>
    </div>
  )
}
