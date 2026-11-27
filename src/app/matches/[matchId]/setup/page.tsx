"use client"

import { useEffect, useState } from "react"
import Link from "next/link"
import { useParams, useRouter } from "next/navigation"
import { ArrowLeft, ArrowRight, LoaderCircle, ShieldCheck, Swords } from "lucide-react"
import toast from "react-hot-toast"
import { Button } from "@/components/ui/button"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { apiJson } from "@/lib/api-client"
import { cn } from "@/lib/utils"

type Club = { id: string; name: string; shortName: string | null }
type MatchDetail = {
  id: string
  status: string
  homeClub: Club
  awayClub: Club
  oversPerInnings: number
  maxOversPerBowler: number
  tossWinnerClubId: string | null
  tossDecision: "BAT" | "BOWL" | null
}

export default function MatchSetupPage() {
  const { matchId } = useParams<{ matchId: string }>()
  const router = useRouter()
  const [match, setMatch] = useState<MatchDetail | null>(null)
  const [tossWinner, setTossWinner] = useState("")
  const [decision, setDecision] = useState<"BAT" | "BOWL">("BAT")
  const [overs, setOvers] = useState(20)
  const [maxOvers, setMaxOvers] = useState(4)
  const [loading, setLoading] = useState(true)
  const [submitting, setSubmitting] = useState(false)
  const [loadError, setLoadError] = useState("")

  useEffect(() => {
    let active = true
    apiJson<MatchDetail>(`/api/matches/${matchId}`)
      .then((detail) => {
        if (!active) return
        setMatch(detail)
        setTossWinner(detail.tossWinnerClubId || detail.homeClub.id)
        setDecision(detail.tossDecision || "BAT")
        setOvers(detail.oversPerInnings)
        setMaxOvers(detail.maxOversPerBowler)
      })
      .catch((cause: any) => {
        if (active) setLoadError(cause.message ?? "Unable to load match setup")
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => {
      active = false
    }
  }, [matchId])

  const battingClubId =
    decision === "BAT" ? tossWinner : tossWinner === match?.homeClub.id ? match?.awayClub.id : match?.homeClub.id

  const submit = async () => {
    if (!match) return
    setSubmitting(true)
    try {
      await apiJson(`/api/matches/${match.id}/setup`, {
        method: "POST",
        body: {
          tossWinnerClubId: tossWinner,
          tossDecision: decision,
          oversPerInnings: overs,
          maxOversPerBowler: maxOvers,
        },
      })
      router.push(`/matches/${match.id}/score`)
      router.refresh()
    } catch (cause: any) {
      toast.error(cause.message ?? "Unable to start the match")
    } finally {
      setSubmitting(false)
    }
  }

  if (loading) {
    return (
      <div className="mx-auto max-w-4xl px-4 py-10">
        <div className="h-80 animate-pulse rounded-2xl bg-muted" />
      </div>
    )
  }

  if (!match) {
    return (
      <div className="mx-auto max-w-3xl px-4 py-10">
        <Alert variant="destructive">
          <AlertTitle>Setup unavailable</AlertTitle>
          <AlertDescription>{loadError || "Match not found"}</AlertDescription>
        </Alert>
      </div>
    )
  }

  const battingClub = battingClubId === match.homeClub.id ? match.homeClub : match.awayClub
  const bowlingClub = battingClub.id === match.homeClub.id ? match.awayClub : match.homeClub

  return (
    <div className="mx-auto w-full max-w-5xl px-3 py-4 sm:px-6 sm:py-9 lg:px-8">
      <Button asChild variant="ghost" size="sm" className="mb-4 -ml-2 sm:mb-5">
        <Link href={`/matches/${matchId}`}><ArrowLeft />Back to match</Link>
      </Button>
      <div className="mb-5 sm:mb-7">
        <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary sm:text-xs">
          <ShieldCheck className="size-4" /> Match setup
        </div>
        <h1 className="text-lg font-bold tracking-tight sm:text-3xl sm:text-4xl">
          {match.homeClub.name} vs {match.awayClub.name}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground sm:text-base">
          Record the toss, confirm the basics, then start scoring. Players are chosen as the game unfolds.
        </p>
      </div>

      <div className="grid gap-6 lg:grid-cols-[340px_minmax(0,1fr)] lg:items-start">
        <div className="flex flex-col gap-5 lg:sticky lg:top-24">
          <Card>
            <CardHeader>
              <CardTitle className="flex items-center gap-2"><Swords className="size-5" /> Toss</CardTitle>
              <CardDescription>Choose who won the toss and what they decided.</CardDescription>
            </CardHeader>
            <CardContent className="flex flex-col gap-5">
              <div className="flex flex-col gap-2">
                <Label>Toss winner</Label>
                <div className="grid grid-cols-2 gap-2">
                  {[match.homeClub, match.awayClub].map((club) => (
                    <button
                      key={club.id}
                      type="button"
                      onClick={() => setTossWinner(club.id)}
                      aria-pressed={tossWinner === club.id}
                      className={cn(
                        "min-h-12 rounded-lg border px-3 text-sm font-semibold transition-colors",
                        tossWinner === club.id
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-card hover:bg-muted",
                      )}
                    >
                      {club.shortName || club.name}
                    </button>
                  ))}
                </div>
              </div>
              <div className="flex flex-col gap-2">
                <Label>Decision</Label>
                <div className="grid grid-cols-2 gap-2">
                  {(["BAT", "BOWL"] as const).map((item) => (
                    <button
                      key={item}
                      type="button"
                      onClick={() => setDecision(item)}
                      aria-pressed={decision === item}
                      className={cn(
                        "min-h-12 rounded-lg border px-3 text-sm font-semibold transition-colors",
                        decision === item
                          ? "border-primary bg-primary text-primary-foreground"
                          : "bg-card hover:bg-muted",
                      )}
                    >
                      {item === "BAT" ? "Bat first" : "Bowl first"}
                    </button>
                  ))}
                </div>
              </div>
              <div className="rounded-lg border bg-muted/50 p-4">
                <p className="text-sm font-semibold">{battingClub.shortName || battingClub.name} bats first</p>
                <p className="text-xs text-muted-foreground">
                  {bowlingClub.shortName || bowlingClub.name} bowls first
                </p>
              </div>
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>Match rules</CardTitle>
              <CardDescription>Overs and bowler limits for this innings.</CardDescription>
            </CardHeader>
            <CardContent className="grid gap-4 sm:grid-cols-2">
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-overs">Overs per innings</Label>
                <Input
                  id="setup-overs"
                  type="number"
                  min={1}
                  max={50}
                  value={overs}
                  onChange={(event) => setOvers(event.target.valueAsNumber || 1)}
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="setup-max-overs">Max overs per bowler</Label>
                <Input
                  id="setup-max-overs"
                  type="number"
                  min={1}
                  max={20}
                  value={maxOvers}
                  onChange={(event) => setMaxOvers(event.target.valueAsNumber || 1)}
                />
              </div>
            </CardContent>
          </Card>

          <Button size="lg" className="w-full" disabled={submitting} onClick={submit}>
            {submitting ? <LoaderCircle className="animate-spin" /> : <ArrowRight />}
            {submitting ? "Starting match…" : "Start scoring"}
          </Button>
          <p className="text-center text-xs text-muted-foreground">
            Players are picked during scoring — opening pair, next batsman, next bowler.
          </p>
        </div>

        {/* The page header already names both sides; these summaries only fill
            the wide-screen column, so phones skip them. */}
        <div className="hidden gap-5 lg:grid">
          <Card>
            <CardHeader>
              <CardTitle>{match.homeClub.name}</CardTitle>
              <CardDescription>Home club</CardDescription>
            </CardHeader>
            <CardContent className="py-4">
              <p className="text-sm">{match.homeClub.shortName || match.homeClub.name}</p>
            </CardContent>
          </Card>
          <Card>
            <CardHeader>
              <CardTitle>{match.awayClub.name}</CardTitle>
              <CardDescription>Away club</CardDescription>
            </CardHeader>
            <CardContent className="py-4">
              <p className="text-sm">{match.awayClub.shortName || match.awayClub.name}</p>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  )
}
