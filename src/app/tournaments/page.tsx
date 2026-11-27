"use client"

import { useMemo, useState } from "react"
import { Controller, useForm } from "react-hook-form"
import { zodResolver } from "@hookform/resolvers/zod"
import { z } from "zod"
import toast from "react-hot-toast"
import { CalendarDays, LoaderCircle, Pencil, Plus, Save, Search, Trash2, Trophy, X } from "lucide-react"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"
import { Checkbox } from "@/components/ui/checkbox"
import { Select, SelectContent, SelectGroup, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select"
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card"
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from "@/components/ui/item"
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table"
import { Badge } from "@/components/ui/badge"
import { TablePagination } from "@/components/table-pagination"
import { SelectionBar, SelectionCheck } from "@/components/selection-bar"
import { ConfirmDialog } from "@/components/ui/confirm-dialog"
import { FloatingActionButton } from "@/components/floating-action"
import { ListSkeleton } from "@/components/list-skeleton"
import { apiJson } from "@/lib/api-client"
import { useCachedData } from "@/hooks/use-cached-data"
import { useLongPressSelect } from "@/hooks/use-long-press-select"
import { useSession } from "@/hooks/use-session"
import { isManager, isSuperadmin } from "@/lib/roles"
import { cn } from "@/lib/utils"

const schema = z.object({
  name: z.string().min(2, "Enter the tournament name"),
  format: z.enum(["LEAGUE", "KNOCKOUT", "GROUP_KNOCKOUT"]),
  oversPerInnings: z.number().int().min(1).max(50),
  maxOversPerBowler: z.number().int().min(1).max(20),
  ballsPerOver: z.number().int().min(1).max(12),
  wideRuns: z.number().int().min(0).max(10),
  noBallRuns: z.number().int().min(0).max(10),
  lastManStands: z.boolean(),
})

type Tournament = {
  id: string
  name: string
  format: "LEAGUE" | "KNOCKOUT" | "GROUP_KNOCKOUT"
  oversPerInnings: number
  maxOversPerBowler: number
  ballsPerOver: number
  wideRuns: number
  noBallRuns: number
  lastManStands: boolean
  managerId: string | null
}

const formatLabels = {
  LEAGUE: "League",
  KNOCKOUT: "Knockout",
  GROUP_KNOCKOUT: "Group + knockout",
}

export default function TournamentsPage() {
  const [open, setOpen] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [editing, setEditing] = useState<Tournament | null>(null)
  const [editValues, setEditValues] = useState({ name: "", format: "LEAGUE" as Tournament["format"], oversPerInnings: 20, maxOversPerBowler: 4, ballsPerOver: 6 })
  const [savingEdit, setSavingEdit] = useState(false)
  const [deletingId, setDeletingId] = useState("")
  const [selected, setSelected] = useState<string[]>([])
  const [bulkDeleting, setBulkDeleting] = useState(false)
  const [deleteRequest, setDeleteRequest] = useState<{
    ids: string[]
    title: string
    description: string
  } | null>(null)
  const [query, setQuery] = useState("")
  const [page, setPage] = useState(1)
  const [pageSize, setPageSize] = useState(10)
  const [selectionMode, setSelectionMode] = useState(false)
  const { session, status } = useSession()
  const sessionLoading = status === "loading"
  const canManage = isManager(session?.role)
  const canEditTournament = (tournament: Tournament) => isSuperadmin(session?.role) || (session?.role === "ADMIN" && tournament.managerId === session.userId)
  const form = useForm<z.infer<typeof schema>>({
    resolver: zodResolver(schema),
    defaultValues: {
      name: "",
      format: "LEAGUE",
      oversPerInnings: 20,
      maxOversPerBowler: 4,
      ballsPerOver: 6,
      wideRuns: 1,
      noBallRuns: 1,
      lastManStands: false,
    },
  })

  const tournamentsCache = useCachedData<Tournament[]>("tournaments:list", () => apiJson<Tournament[]>("/api/tournaments"))
  const tournaments = tournamentsCache.data ?? []
  const loading = tournamentsCache.isLoading && !tournaments.length

  const visibleTournaments = useMemo(() => {
    const term = query.trim().toLowerCase()
    if (!term) return tournaments
    return tournaments.filter((tournament) =>
      [tournament.name, formatLabels[tournament.format]].some((field) => field.toLowerCase().includes(term)),
    )
  }, [tournaments, query])

  const pageCount = Math.max(1, Math.ceil(visibleTournaments.length / pageSize))
  const currentPage = Math.min(page, pageCount)
  const pageTournaments = visibleTournaments.slice((currentPage - 1) * pageSize, currentPage * pageSize)
  const selectableIds = pageTournaments.filter((tournament) => canEditTournament(tournament)).map((tournament) => tournament.id)
  const allVisibleSelected = selectableIds.length > 0 && selectableIds.every((id) => selected.includes(id))

  const toggleAll = () => {
    setSelected((current) =>
      allVisibleSelected
        ? current.filter((id) => !selectableIds.includes(id))
        : Array.from(new Set([...current, ...selectableIds])),
    )
  }

  const toggleOne = (id: string) => {
    setSelected((current) => (current.includes(id) ? current.filter((item) => item !== id) : [...current, id]))
  }

  const { handlers: longPressHandlers } = useLongPressSelect({
    onLongPress: (id) => {
      setSelectionMode(true)
      setSelected((current) => (current.includes(id) ? current : [...current, id]))
    },
  })

  const onSubmit = async (values: z.infer<typeof schema>) => {
    setSubmitting(true)
    form.reset()
    setOpen(false)
    try {
      await tournamentsCache.mutate({
        apply: (current) => [
          ...(current ?? []),
          {
            id: `optimistic-tournament-${Date.now()}`,
            name: values.name,
            format: values.format,
            oversPerInnings: values.oversPerInnings,
            maxOversPerBowler: values.maxOversPerBowler,
            ballsPerOver: values.ballsPerOver,
            wideRuns: values.wideRuns,
            noBallRuns: values.noBallRuns,
            lastManStands: values.lastManStands,
            managerId: null,
          },
        ],
        request: () =>
          apiJson<Tournament>("/api/tournaments", {
            method: "POST",
            body: values,
          }),
      })
    } catch (cause: any) {
      toast.error(cause.message ?? "Unable to create the tournament")
    } finally {
      setSubmitting(false)
    }
  }

  const startEditing = (tournament: Tournament) => {
    setEditing(tournament)
    setEditValues({
      name: tournament.name,
      format: tournament.format,
      oversPerInnings: tournament.oversPerInnings,
      maxOversPerBowler: tournament.maxOversPerBowler,
      ballsPerOver: tournament.ballsPerOver,
    })
  }

  const saveEditing = async () => {
    if (!editing) return
    const updated = editing
    setSavingEdit(true)
    setEditing(null)
    try {
      await tournamentsCache.mutate({
        apply: (current) =>
          (current ?? []).map((tournament) => (tournament.id === updated.id ? { ...tournament, ...editValues } : tournament)),
        request: () =>
          apiJson<Tournament>(`/api/tournaments/${updated.id}`, {
            method: "PATCH",
            body: editValues,
          }),
      })
    } catch (cause: any) {
      toast.error(cause.message ?? "Unable to update the tournament")
    } finally {
      setSavingEdit(false)
    }
  }

  const deleteTournament = (tournament: Tournament) => {
    setDeleteRequest({
      ids: [tournament.id],
      title: `Delete ${tournament.name}?`,
      description: "Fixtures stay in place but lose their competition.",
    })
  }

  const bulkDeleteTournaments = () => {
    if (!selected.length) return
    const deleteCount = selected.length
    setDeleteRequest({
      ids: [...selected],
      title: `Delete ${deleteCount} tournament${deleteCount === 1 ? "" : "s"}?`,
      description: "Fixtures stay in place but lose their competition.",
    })
  }

  const confirmDelete = async () => {
    if (!deleteRequest) return
    const ids = deleteRequest.ids
    if (ids.length === 1) setDeletingId(ids[0])
    else setBulkDeleting(true)
    setSelected((current) => current.filter((id) => !ids.includes(id)))
    if (editing && ids.includes(editing.id)) setEditing(null)
    try {
      await tournamentsCache.mutate({
        apply: (current) => (current ?? []).filter((tournament) => !ids.includes(tournament.id)),
        request: async () => {
          for (const id of ids) {
            await apiJson(`/api/tournaments/${id}`, { method: "DELETE" })
          }
        },
      })
      setDeleteRequest(null)
    } catch (cause: any) {
      toast.error(
        cause.message ??
          (ids.length === 1
            ? "Unable to delete the tournament"
            : "Unable to delete the selected tournaments"),
      )
    } finally {
      setDeletingId("")
      setBulkDeleting(false)
    }
  }

  return (
    <div className="mx-auto w-full max-w-7xl px-3 py-4 pb-24 max-[374px]:px-2 sm:px-6 sm:py-8 lg:px-8">
      <div className="mb-4 flex flex-col gap-3 sm:mb-6 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="mb-1 flex items-center gap-1 text-[10px] font-semibold uppercase tracking-[0.14em] text-primary sm:text-xs">
            <Trophy className="size-4" /> Competition centre
          </div>
          <div className="flex items-center gap-2">
            <h1 className="text-lg font-bold tracking-tight sm:text-3xl">Tournaments</h1>
            {status !== "loading" && !canManage && (
              <Badge variant="outline" className="shrink-0 text-[10px]">View only</Badge>
            )}
          </div>
          <p className="mt-1 max-w-2xl text-xs text-muted-foreground sm:text-sm sm:text-base">Set the format and scoring rules for every fixture in an event.</p>
        </div>
        <Button onClick={() => setOpen((current) => !current)} disabled={!canManage} className="hidden sm:inline-flex sm:h-9 sm:w-auto">
          {open ? <X /> : <Plus />}
          {open ? "Close" : "Create tournament"}
        </Button>
      </div>

      {open && canManage && (
        <Card id="tournament-create" className="mb-6 scroll-mt-20 border-primary/20 bg-primary/[0.03]">
          <CardHeader>
            <CardTitle>Create a tournament</CardTitle>
            <CardDescription>These defaults can be adjusted on each match during setup.</CardDescription>
          </CardHeader>
          <CardContent>
            <form onSubmit={form.handleSubmit(onSubmit)} className="flex flex-col gap-5">
              <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-4">
                <div className="flex flex-col gap-2 sm:col-span-2">
                  <Label htmlFor="tournament-name">Tournament name</Label>
                  <Input id="tournament-name" placeholder="Summer League 2026" aria-invalid={Boolean(form.formState.errors.name)} {...form.register("name")} />
                  {form.formState.errors.name && <p className="text-sm text-destructive">{form.formState.errors.name.message}</p>}
                </div>
                <div className="flex flex-col gap-2 sm:col-span-2 lg:col-span-1">
                  <Label>Format</Label>
                  <Controller
                    control={form.control}
                    name="format"
                    render={({ field }) => (
                      <Select value={field.value} onValueChange={field.onChange}>
                        <SelectTrigger className="w-full"><SelectValue /></SelectTrigger>
                        <SelectContent>
                          <SelectGroup>
                            <SelectItem value="LEAGUE">League</SelectItem>
                            <SelectItem value="KNOCKOUT">Knockout</SelectItem>
                            <SelectItem value="GROUP_KNOCKOUT">Group + knockout</SelectItem>
                          </SelectGroup>
                        </SelectContent>
                      </Select>
                    )}
                  />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="overs">Overs per innings</Label>
                  <Input id="overs" type="number" min={1} max={50} {...form.register("oversPerInnings", { valueAsNumber: true })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="max-overs">Max overs per bowler</Label>
                  <Input id="max-overs" type="number" min={1} max={20} {...form.register("maxOversPerBowler", { valueAsNumber: true })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="balls">Balls per over</Label>
                  <Input id="balls" type="number" min={1} max={12} {...form.register("ballsPerOver", { valueAsNumber: true })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="wide-runs">Wide penalty</Label>
                  <Input id="wide-runs" type="number" min={0} max={10} {...form.register("wideRuns", { valueAsNumber: true })} />
                </div>
                <div className="flex flex-col gap-2">
                  <Label htmlFor="no-ball-runs">No-ball penalty</Label>
                  <Input id="no-ball-runs" type="number" min={0} max={10} {...form.register("noBallRuns", { valueAsNumber: true })} />
                </div>
              </div>
              <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
                <Controller
                  control={form.control}
                  name="lastManStands"
                  render={({ field }) => (
                    <label className="flex cursor-pointer items-center gap-3 text-sm font-medium">
                      <Checkbox checked={field.value} onCheckedChange={(checked) => field.onChange(checked === true)} />
                      Last man stands
                    </label>
                  )}
                />
                <Button type="submit" className="h-10 w-full text-sm sm:h-9 sm:w-auto" disabled={submitting}>
                  {submitting && <LoaderCircle className="animate-spin" />}
                  Create tournament
                </Button>
              </div>
            </form>
          </CardContent>
        </Card>
      )}

      {editing && (
        <Card className="mb-6 border-primary/30 bg-primary/[0.03]">
          <CardHeader>
            <CardTitle>Edit {editing.name}</CardTitle>
            <CardDescription>Adjust the format and scoring limits for this competition.</CardDescription>
          </CardHeader>
          <CardContent>
            <div className="grid gap-5 lg:grid-cols-[1.2fr_0.8fr_0.6fr_0.6fr_0.6fr_auto] lg:items-end">
              <div className="flex flex-col gap-2">
                <Label htmlFor="edit-tournament-name">Tournament name</Label>
                <Input id="edit-tournament-name" value={editValues.name} onChange={(event) => setEditValues((current) => ({ ...current, name: event.target.value }))} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="edit-tournament-format">Format</Label>
                <Select value={editValues.format} onValueChange={(value) => setEditValues((current) => ({ ...current, format: value as Tournament["format"] }))}>
                  <SelectTrigger id="edit-tournament-format"><SelectValue /></SelectTrigger>
                  <SelectContent>
                    <SelectGroup>
                      <SelectItem value="LEAGUE">League</SelectItem>
                      <SelectItem value="KNOCKOUT">Knockout</SelectItem>
                      <SelectItem value="GROUP_KNOCKOUT">Group + knockout</SelectItem>
                    </SelectGroup>
                  </SelectContent>
                </Select>
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="edit-tournament-overs">Overs</Label>
                <Input id="edit-tournament-overs" type="number" min={1} max={50} value={editValues.oversPerInnings} onChange={(event) => setEditValues((current) => ({ ...current, oversPerInnings: Number(event.target.value) }))} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="edit-tournament-max-overs">Max per bowler</Label>
                <Input id="edit-tournament-max-overs" type="number" min={1} max={20} value={editValues.maxOversPerBowler} onChange={(event) => setEditValues((current) => ({ ...current, maxOversPerBowler: Number(event.target.value) }))} />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="edit-tournament-balls">Balls per over</Label>
                <Input id="edit-tournament-balls" type="number" min={1} max={12} value={editValues.ballsPerOver} onChange={(event) => setEditValues((current) => ({ ...current, ballsPerOver: Number(event.target.value) }))} />
              </div>
              <div className="flex flex-wrap gap-2">
                <Button onClick={saveEditing} disabled={savingEdit || editValues.name.trim().length < 2}>
                  {savingEdit ? <LoaderCircle className="animate-spin" /> : <Save />}
                  Save changes
                </Button>
                <Button variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              </div>
            </div>
          </CardContent>
        </Card>
      )}

      <div className="mb-4 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full sm:max-w-xs">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-muted-foreground" />
          <Input
            value={query}
            onChange={(event) => {
              setQuery(event.target.value)
              setPage(1)
            }}
            placeholder="Search tournaments"
            className="h-10 pl-9 text-sm sm:h-9 sm:pl-9"
            aria-label="Search tournaments"
          />
        </div>
        {selected.length > 0 && (
          <div className="hidden flex-wrap items-center gap-2 rounded-lg border bg-muted/40 px-3 py-2 lg:flex">
            <span className="text-sm font-medium">{selected.length} selected</span>
            <Button variant="destructive" size="sm" onClick={bulkDeleteTournaments} disabled={bulkDeleting}>
              {bulkDeleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
              Delete selected
            </Button>
            <Button variant="ghost" size="sm" onClick={() => setSelected([])}>Clear</Button>
          </div>
        )}
      </div>

      {loading ? (
        <ListSkeleton columns={7} rows={5} />
      ) : tournaments.length === 0 ? (
        <Card className="border-dashed">
          <CardContent className="flex flex-col items-center py-14 text-center">
            <span className="flex size-12 items-center justify-center rounded-full bg-muted"><CalendarDays className="text-muted-foreground" /></span>
            <h2 className="mt-4 font-semibold">No tournaments yet</h2>
            <p className="mt-1 max-w-md text-sm text-muted-foreground">Create your first competition, then add fixtures and teams.</p>
          </CardContent>
        </Card>
      ) : (
        <>
          <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:hidden">
            {visibleTournaments.map((tournament) => {
              const isSelected = selected.includes(tournament.id)
              return (
                <Item
                  key={tournament.id}
                  variant="outline"
                  size="sm"
                  {...longPressHandlers(tournament.id)}
                  onClick={() => {
                    if (selectionMode) toggleOne(tournament.id)
                  }}
                  className={cn(
                    "relative gap-2.5 py-1.5",
                    isSelected && "border-primary ring-2 ring-primary",
                  )}
                >
                  {selectionMode && (
                    <span className="absolute right-2 top-1/2 -translate-y-1/2">
                      <SelectionCheck checked={isSelected} />
                    </span>
                  )}
                  <ItemMedia className="size-9 shrink-0 rounded-lg bg-primary/10 text-primary">
                    <Trophy className="size-4" />
                  </ItemMedia>
                  <ItemContent className="min-w-0">
                    <ItemTitle className="truncate text-[13px] leading-tight">{tournament.name}</ItemTitle>
                    <ItemDescription className="truncate text-[11px]">
                      {formatLabels[tournament.format]} · {tournament.oversPerInnings} overs · {tournament.maxOversPerBowler} per bowler
                    </ItemDescription>
                  </ItemContent>
                  <ItemActions className="gap-0.5">
                    {sessionLoading ? (
                      <Button variant="ghost" size="icon-sm" disabled aria-hidden="true">
                        <Pencil className="opacity-0" />
                      </Button>
                    ) : canEditTournament(tournament) && (
                      <Button variant="ghost" size="icon-sm" onClick={() => startEditing(tournament)} aria-label={`Edit ${tournament.name}`}>
                        <Pencil />
                      </Button>
                    )}
                    {sessionLoading ? (
                      <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" disabled aria-hidden="true">
                        <Trash2 className="opacity-0" />
                      </Button>
                    ) : canEditTournament(tournament) && (
                      <Button variant="ghost" size="icon-sm" className="text-destructive hover:text-destructive" onClick={() => deleteTournament(tournament)} disabled={deletingId === tournament.id} aria-label={`Delete ${tournament.name}`}>
                        {deletingId === tournament.id ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                      </Button>
                    )}
                  </ItemActions>
                </Item>
              )
            })}
          </div>

          <Card className="hidden overflow-hidden lg:block">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead className="w-10">
                    <Checkbox checked={allVisibleSelected} onCheckedChange={toggleAll} aria-label="Select all tournaments on this page" />
                  </TableHead>
                  <TableHead>Tournament</TableHead>
                  <TableHead>Format</TableHead>
                  <TableHead className="text-right">Overs</TableHead>
                  <TableHead className="text-right">Max per bowler</TableHead>
                  <TableHead className="text-right">Last man</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {pageTournaments.map((tournament) => (
                  <TableRow key={tournament.id} data-state={selected.includes(tournament.id) ? "selected" : undefined}>
                    <TableCell>
                      <Checkbox
                        checked={selected.includes(tournament.id)}
                        onCheckedChange={() => toggleOne(tournament.id)}
                        disabled={!canEditTournament(tournament)}
                        aria-label={`Select ${tournament.name}`}
                      />
                    </TableCell>
                    <TableCell className="font-semibold">{tournament.name}</TableCell>
                    <TableCell>{formatLabels[tournament.format]}</TableCell>
                    <TableCell className="text-right">{tournament.oversPerInnings}</TableCell>
                    <TableCell className="text-right">{tournament.maxOversPerBowler}</TableCell>
                    <TableCell className="text-right">{tournament.lastManStands ? "Yes" : "No"}</TableCell>
                    <TableCell className="text-right">
                      <div className="flex justify-end gap-2">
                        {sessionLoading ? (
                          <Button variant="outline" size="sm" className="invisible" disabled aria-hidden="true">
                            <Pencil />Edit
                          </Button>
                        ) : canEditTournament(tournament) && (
                          <Button variant="outline" size="sm" onClick={() => startEditing(tournament)} aria-label={`Edit ${tournament.name}`}>
                            <Pencil />Edit
                          </Button>
                        )}
                        {sessionLoading ? (
                          <Button variant="destructive" size="sm" className="invisible" disabled aria-hidden="true">
                            <Trash2 />Delete
                          </Button>
                        ) : canEditTournament(tournament) && (
                          <Button variant="destructive" size="sm" onClick={() => deleteTournament(tournament)} disabled={deletingId === tournament.id} aria-label={`Delete ${tournament.name}`}>
                            {deletingId === tournament.id ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
                            Delete
                          </Button>
                        )}
                      </div>
                    </TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
            <TablePagination
              page={currentPage}
              pageCount={pageCount}
              pageSize={pageSize}
              total={visibleTournaments.length}
              onPageChange={setPage}
              onPageSizeChange={(size) => {
                setPageSize(size)
                setPage(1)
              }}
              label="tournaments"
            />
          </Card>
        </>
      )}
      <FloatingActionButton
        className={selected.length > 0 ? "hidden" : undefined}
        aria-label={open ? "Close the new tournament form" : "Create tournament"}
        aria-expanded={open}
        aria-controls="tournament-create"
        disabled={!canManage}
        onClick={() => {
          const next = !open
          setOpen(next)
          if (next) {
            window.setTimeout(() => {
              document.getElementById("tournament-create")?.scrollIntoView({ behavior: "smooth", block: "start" })
            }, 60)
          }
        }}
      >
        {open ? <X /> : <Plus />}
      </FloatingActionButton>
      <ConfirmDialog
        open={deleteRequest !== null}
        onOpenChange={(open) => {
          if (!open) setDeleteRequest(null)
        }}
        title={deleteRequest?.title ?? ""}
        description={deleteRequest?.description}
        confirmLabel="Delete"
        destructive
        pending={deletingId !== "" || bulkDeleting}
        onConfirm={confirmDelete}
      />
      <SelectionBar
        count={selected.length}
        onClear={() => {
          setSelected([])
          setSelectionMode(false)
        }}
        actions={
          <Button variant="destructive" size="sm" onClick={bulkDeleteTournaments} disabled={bulkDeleting}>
            {bulkDeleting ? <LoaderCircle className="animate-spin" /> : <Trash2 />}
            Delete
          </Button>
        }
      />
    </div>
  )
}
