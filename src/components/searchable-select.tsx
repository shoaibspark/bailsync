"use client"

import React, { useState, useRef, useEffect, useCallback, useMemo } from "react"
import { cn } from "@/lib/utils"
import { Button } from "@/components/ui/button"
import { Label } from "@/components/ui/label"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command"
import { Search, Plus, Loader2, ChevronDown, X } from "lucide-react"
import { useDebounce } from "@/hooks/useDebounce"
import { apiJson } from "@/lib/api-client"

const SEARCH_LIMIT = 100
/** How many options a picker shows before the user types anything. */
const INITIAL_LIMIT = 20

const defaultGetSearchKey = (item: { id: number | string }) => String(item.id)

interface SearchableSelectProps<T> {
  value: T | null
  onChange: (value: T | null) => void
  placeholder?: string
  label?: string
  searchFn: (query: string) => Promise<T[]>
  /**
   * Optional synchronous local search. When provided, its results are shown
   * instantly on every keystroke while `searchFn` runs debounced in the
   * background; remote matches are appended when they arrive.
   */
  localSearchFn?: (query: string) => T[]
  /**
   * Preloaded local data (e.g. from IndexedDB) shown instantly when the
   * popover opens, before `searchFn` resolves. `searchFn` still runs in the
   * background and its results replace the local list when they arrive.
   */
  localOptions?: T[]
  renderOption: (item: T) => React.ReactNode
  renderSelected?: (item: T) => React.ReactNode
  disabled?: boolean
  className?: string
  allowCreate?: boolean
  createLabel?: string
  onCreate?: (name: string) => Promise<T>
  getSearchKey?: (item: T) => string
  /** Show a small "x" that clears the current selection. Defaults to true. */
  clearable?: boolean
}

export function SearchableSelect<T extends { id: number | string }>({
  value,
  onChange,
  placeholder = "Search...",
  label,
  searchFn,
  localSearchFn,
  localOptions,
  renderOption,
  renderSelected,
  disabled = false,
  className,
  allowCreate = false,
  createLabel = "Create new",
  onCreate,
  getSearchKey = defaultGetSearchKey,
  clearable = true,
}: SearchableSelectProps<T>) {
  const [searchQuery, setSearchQuery] = useState("")
  const [options, setOptions] = useState<T[]>([])
  // The query that `options` were fetched for. Lets us tell whether the list
  // on screen matches what the user has typed (it lags behind by the debounce
  // delay plus the network/store time).
  const [resultsQuery, setResultsQuery] = useState<string | null>(null)
  // Key of the currently highlighted row (controlled so we can reset it to the
  // first entry every time fresh results arrive).
  const [highlightedKey, setHighlightedKey] = useState("")
  // True when Enter was pressed before results for the typed query were ready.
  const [pendingEnter, setPendingEnter] = useState(false)
  const [isLoading, setIsLoading] = useState(false)
  const [isOpen, setIsOpen] = useState(false)
  // Local (IndexedDB) data shown instantly on open, before the API resolves.
  const [localData, setLocalData] = useState<T[]>([])
  // Remote (debounced) results for the local-first search mode.
  const [remoteResults, setRemoteResults] = useState<T[]>([])
  const [remoteQuery, setRemoteQuery] = useState<string | null>(null)
  const [isRemoteLoading, setIsRemoteLoading] = useState(false)
  const hasLocalSearch = !!localSearchFn
  const debouncedQuery = useDebounce(searchQuery, 300)
  const inputRef = useRef<HTMLInputElement | null>(null)
  // Cache remote search results by query so the same term isn't re-fetched
  // from the API every time the user types it again.
  const queryCache = useRef<Map<string, T[]>>(new Map())

  // cmdk hardcodes type="text" on its input and doesn't accept a `type` prop.
  // Setting type="search" ourselves keeps mobile keyboards from showing the
  // password / payment / location autofill bar. The popover content mounts on
  // every open, so a callback ref applies it exactly when the input appears.
  //
  // Do NOT put `autoFocus` on the input: React focuses autoFocus elements
  // before this ref callback runs, so Android would read the field as
  // type="text" at focus time and show the autofill bar anyway. Focus is
  // handled by `initialFocus` on PopoverContent, which runs after this.
  const setInputRef = useCallback((node: HTMLInputElement | null) => {
    inputRef.current = node
    node?.setAttribute("type", "search")
  }, [])

  const valueKey = value ? getSearchKey(value) : null

  // Keep the latest props in refs so the fetch effect only depends on stable
  // values. Callers commonly pass inline `searchFn`/`getSearchKey` closures;
  // depending on those directly re-runs the effect every render and causes an
  // infinite update loop.
  const valueRef = useRef(value)
  valueRef.current = value
  const searchFnRef = useRef(searchFn)
  searchFnRef.current = searchFn
  const getSearchKeyRef = useRef(getSearchKey)
  getSearchKeyRef.current = getSearchKey
  // Instant local results — recomputed on every keystroke, no debounce.
  const computedLocalOptions = useMemo(() => {
    if (!hasLocalSearch || !localSearchFn) return [] as T[]
    return localSearchFn(searchQuery)
  }, [hasLocalSearch, localSearchFn, searchQuery])

  // Keep preloaded localOptions in sync (e.g. fresh IndexedDB reads).
  useEffect(() => {
    setLocalData(localOptions ?? [])
  }, [localOptions])

  // What the list actually renders: local matches first, then any remote
  // matches that arrived for the exact query currently typed.
  const effectiveOptions = useMemo(() => {
    if (!hasLocalSearch) return options
    const keyOf = (item: T) => getSearchKey(item)
    let base = computedLocalOptions
    if (
      value &&
      valueKey &&
      !searchQuery.trim() &&
      !base.some((item) => keyOf(item) === valueKey)
    ) {
      base = [value, ...base]
    }
    if (remoteQuery !== searchQuery) return base
    const seen = new Set(base.map(keyOf))
    return [...base, ...remoteResults.filter((item) => !seen.has(keyOf(item)))]
  }, [hasLocalSearch, options, computedLocalOptions, remoteQuery, remoteResults, searchQuery, value, valueKey, getSearchKey])

  const closeAndReset = () => {
    setIsOpen(false)
    setSearchQuery("")
    setResultsQuery(null)
    setRemoteResults([])
    setRemoteQuery(null)
    setIsRemoteLoading(false)
    setPendingEnter(false)
  }

  const handleSelect = (item: T) => {
    onChange(item)
    closeAndReset()
  }

  const handleClear = (e: React.MouseEvent) => {
    e.stopPropagation()
    onChange(null)
  }

  useEffect(() => {
    if (!isOpen || !hasLocalSearch) return
    // The local list already covers untyped queries; only ask the server for
    // a real search term.
    if (!debouncedQuery.trim()) return
    let cancelled = false
    setIsRemoteLoading(true)
    const cached = queryCache.current.get(debouncedQuery)
    if (cached) {
      setRemoteResults(cached)
      setRemoteQuery(debouncedQuery)
      setIsRemoteLoading(false)
      return
    }
    searchFnRef.current(debouncedQuery)
      .then((results) => {
        if (cancelled) return
        queryCache.current.set(debouncedQuery, results)
        setRemoteResults(results)
        setRemoteQuery(debouncedQuery)
      })
      .catch(() => {
        if (!cancelled) setRemoteQuery(debouncedQuery)
      })
      .finally(() => {
        if (cancelled) return
        setIsRemoteLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [debouncedQuery, isOpen, hasLocalSearch])

  useEffect(() => {
    if (!isOpen || hasLocalSearch) return
    // An empty query is the initial page: opening the picker must show the
    // first entries instead of an empty list. While the user is typing, wait
    // for the debounce (searchQuery set, debouncedQuery still empty).
    if (!debouncedQuery.trim() && searchQuery.trim()) return
    const currentValue = valueRef.current
    const keyOf = (item: T) => getSearchKeyRef.current(item)
    let cancelled = false
    setIsLoading(true)

    // Show preloaded local data instantly while the API call is in flight.
    const initialLocal = localData.filter((item) => {
      if (!searchQuery.trim()) return true
      return keyOf(item).toLowerCase().includes(searchQuery.toLowerCase())
    })
    setOptions(initialLocal)

    const cached = queryCache.current.get(debouncedQuery)
    if (cached) {
      const next =
        currentValue &&
          valueKey &&
          !debouncedQuery.trim() &&
          !cached.find((r) => keyOf(r) === valueKey)
          ? [currentValue, ...cached]
          : cached
      setOptions(next)
      setResultsQuery(debouncedQuery)
      setHighlightedKey(next.length > 0 ? keyOf(next[0]) : "")
      setIsLoading(false)
      return
    }
    searchFnRef.current(debouncedQuery)
      .then((results) => {
        if (cancelled) return
        queryCache.current.set(debouncedQuery, results)
        // Only pin the current selection to the top when nothing has been
        // typed. With a query, the first row must be the first real match,
        // since Enter selects it.
        const next =
          currentValue &&
            valueKey &&
            !debouncedQuery.trim() &&
            !results.find((r) => keyOf(r) === valueKey)
            ? [currentValue, ...results]
            : results
        setOptions(next)
        setResultsQuery(debouncedQuery)
        setHighlightedKey(next.length > 0 ? keyOf(next[0]) : "")
      })
      .finally(() => {
        if (cancelled) return
        setIsLoading(false)
      })
    return () => {
      cancelled = true
    }
  }, [debouncedQuery, isOpen, valueKey, hasLocalSearch, localData, searchQuery])

  // Keep the first visible row highlighted as the user types in local-first
  // mode. Remote arrivals must not steal the arrow-key selection.
  useEffect(() => {
    if (!isOpen || !hasLocalSearch) return
    const first = effectiveOptions[0]
    setHighlightedKey(first ? getSearchKeyRef.current(first) : "")
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchQuery, isOpen, hasLocalSearch])

  // If Enter was pressed while results were still loading, select the first
  // entry as soon as results for the typed query arrive.
  useEffect(() => {
    if (!pendingEnter || !isOpen) return
    const ready = hasLocalSearch
      ? !isRemoteLoading || effectiveOptions.length > 0
      : !isLoading && resultsQuery === searchQuery
    if (!ready) return
    setPendingEnter(false)
    if (effectiveOptions.length > 0) handleSelect(effectiveOptions[0])
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingEnter, isOpen, isLoading, isRemoteLoading, resultsQuery, searchQuery, effectiveOptions, hasLocalSearch])

  const handleSearchChange = (next: string) => {
    setSearchQuery(next)
    setPendingEnter(false)
    if (!next.trim()) {
      setRemoteResults([])
      setRemoteQuery(next)
      setIsRemoteLoading(false)
    }
  }

  // Handled on <Command> so it runs before cmdk's own Enter handling. cmdk
  // skips its handler when the event is default-prevented, and it also ignores
  // Enter during IME composition, which some mobile keyboards trigger.
  const handleKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    if (e.key !== "Enter" && e.keyCode !== 13) return
    e.preventDefault()

    const resultsReady = hasLocalSearch
      ? !isRemoteLoading || effectiveOptions.length > 0
      : !isLoading && resultsQuery === searchQuery
    if (!resultsReady) {
      setPendingEnter(true)
      return
    }

    // Use the highlighted row (arrow keys still work); falls back to the first.
    const target =
      effectiveOptions.find((o) => getSearchKey(o) === highlightedKey) ?? effectiveOptions[0]
    if (target) handleSelect(target)
  }

  const handleCreate = async () => {
    if (!onCreate || !searchQuery.trim()) return
    setIsLoading(true)
    try {
      const newItem = await onCreate(searchQuery)
      onChange(newItem)
      closeAndReset()
    } finally {
      setIsLoading(false)
    }
  }

  const showClear = clearable && !!value && !disabled

  return (
    <div className={cn("w-full", className)}>
      {label && <Label className="mb-1.5 block text-sm font-medium">{label}</Label>}
      <Popover
        open={isOpen}
        onOpenChange={(open) => {
          if (open) setIsOpen(true)
          else closeAndReset()
        }}
      >
        {/* The clear button is a sibling of the trigger, not a child: the
            trigger is a <button>, and buttons can't be nested. */}
        <div className="relative">
          <PopoverTrigger
            disabled={disabled}
            data-placeholder={!value ? "" : undefined}
            className={cn(
              "flex h-9 w-full items-center justify-between gap-1.5 rounded-lg border border-input bg-card px-2.5 py-2 text-sm whitespace-nowrap outline-none select-none transition-colors",
              "focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50",
              "disabled:cursor-not-allowed disabled:opacity-50",
              "data-[placeholder]:text-muted-foreground"
            )}
          >
            <span
              className={cn(
                "flex flex-1 items-center gap-1.5 overflow-hidden text-left",
                showClear && "pr-6"
              )}
            >
              {value ? (
                renderSelected ? renderSelected(value) : renderOption(value)
              ) : (
                <span className="truncate text-muted-foreground">{placeholder}</span>
              )}
            </span>
            <ChevronDown className="pointer-events-none size-4 shrink-0 text-muted-foreground" />
          </PopoverTrigger>
          {showClear && (
            <button
              type="button"
              aria-label="Clear selection"
              onClick={handleClear}
              className="absolute right-8 top-1/2 z-10 flex size-6 -translate-y-1/2 items-center justify-center rounded-md text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-3 focus-visible:ring-ring/50"
            >
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <PopoverContent
          align="start"
          sideOffset={4}
          className="w-(--anchor-width) p-0"
        >
          <Command
            shouldFilter={false}
            value={highlightedKey}
            onValueChange={setHighlightedKey}
            onKeyDown={handleKeyDown}
          >
            {/* globals.css applies a global :focus-visible outline; the popover
                already frames the field, so opt this input out of it. */}
            <CommandInput
              ref={setInputRef}
              placeholder={placeholder}
              className="focus:outline-none focus-visible:outline-none"
              value={searchQuery}
              onValueChange={handleSearchChange}
              autoCorrect="off"
              autoCapitalize="none"
              spellCheck={false}
              enterKeyHint="go"
              data-testid="searchable-select-input"
            />
            <CommandList>
              {effectiveOptions.length === 0 ? (
                <CommandEmpty>
                  {isRemoteLoading ? (
                    <>
                      <Loader2 className="mx-auto h-6 w-6 animate-spin text-muted-foreground" />
                      <p className="text-center text-sm text-muted-foreground">Searching...</p>
                    </>
                  ) : (
                    <>
                      <Search className="mx-auto h-6 w-6 text-muted-foreground" />
                      <p className="text-center text-sm text-muted-foreground">No results found</p>
                      {allowCreate && searchQuery.trim() && (
                        <Button variant="outline" className="mt-2 mx-auto" onClick={handleCreate} size="sm">
                          <Plus className="mr-2 h-4 w-4" />
                          {createLabel} &quot;{searchQuery}&quot;
                        </Button>
                      )}
                    </>
                  )}
                </CommandEmpty>
              ) : (
                <CommandGroup>
                  {effectiveOptions.map((option) => (
                    <CommandItem
                      key={getSearchKey(option)}
                      value={getSearchKey(option)}
                      onSelect={() => handleSelect(option)}
                      className={cn(
                        "cursor-pointer",
                        value && getSearchKey(value) === getSearchKey(option) && "bg-accent"
                      )}
                    >
                      {renderOption(option)}
                    </CommandItem>
                  ))}
                  {isRemoteLoading && (
                    <div className="flex items-center justify-center gap-2 py-2 text-sm text-muted-foreground">
                      <Loader2 className="size-4 animate-spin" />
                      <span>Searching...</span>
                    </div>
                  )}
                </CommandGroup>
              )}
            </CommandList>
          </Command>
        </PopoverContent>
      </Popover>
    </div>
  )
}

/**
 * Helper to build a searchFn that hits a search API route and slices to the
 * limit. Pass your own create function as `onCreate`.
 */
export async function searchJson<T extends { id: string }>(
  url: string,
  query: string,
): Promise<T[]> {
  const limit = query.trim() ? SEARCH_LIMIT : INITIAL_LIMIT
  const searchParams = new URLSearchParams({ q: query, limit: String(limit) })
  // Callers may pass pre-set query params (e.g. a clubId filter).
  const separator = url.includes("?") ? "&" : "?"
  const results = await apiJson<T[]>(`${url}${separator}${searchParams.toString()}`)
  return results.slice(0, SEARCH_LIMIT)
}

export default SearchableSelect
