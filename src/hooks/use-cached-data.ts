"use client"

import { useCallback, useEffect, useRef, useState } from "react"
import { readLocal, removeLocal, writeLocal } from "@/lib/local-cache"

export type OptimisticMutation<T> = {
  /** Return the next cached value immediately. Return null to clear it. */
  apply: (current: T | null) => T | null
  /** The side effect that must succeed for the optimistic change to stay. */
  request: () => Promise<unknown>
  /** Revalidate from the API after success. Defaults to true. */
  revalidate?: boolean
}

export type CachedData<T> = {
  data: T | null
  updatedAt: number | null
  isLoading: boolean
  isRefreshing: boolean
  isOffline: boolean
  error: string | null
  refresh: () => Promise<void>
  /** Apply a change instantly, then roll back if the request fails. */
  mutate: (options: OptimisticMutation<T>) => Promise<void>
}

/**
 * Cache-first data loader backed by IndexedDB (localStorage fallback).
 * Renders the last stored payload instantly, then revalidates from the API.
 */
export function useCachedData<T>(
  key: string | null,
  fetcher: () => Promise<T>,
  options?: { enabled?: boolean; revalidateOnMount?: boolean },
): CachedData<T> {
  const enabled = options?.enabled ?? true
  const revalidateOnMount = options?.revalidateOnMount ?? true
  const [data, setData] = useState<T | null>(null)
  const [updatedAt, setUpdatedAt] = useState<number | null>(null)
  const [isLoading, setIsLoading] = useState(Boolean(key) && enabled)
  const [isRefreshing, setIsRefreshing] = useState(false)
  const [isOffline, setIsOffline] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const fetcherRef = useRef(fetcher)
  const dataRef = useRef<T | null>(null)

  useEffect(() => {
    fetcherRef.current = fetcher
  }, [fetcher])

  const refresh = useCallback(async () => {
    if (!key || !enabled) return
    setIsRefreshing(true)
    try {
      const payload = await fetcherRef.current()
      const entry = await writeLocal(key, payload)
      dataRef.current = payload
      setData(payload)
      setUpdatedAt(entry.updatedAt)
      setIsOffline(false)
      setError(null)
    } catch (err: any) {
      setIsOffline(true)
      setError(err?.message ?? "Unable to refresh")
    } finally {
      setIsRefreshing(false)
      setIsLoading(false)
    }
  }, [key, enabled])

  useEffect(() => {
    if (!key || !enabled) {
      setIsLoading(false)
      return
    }
    let cancelled = false
    setIsLoading(true)

    readLocal<T>(key)
      .then((entry) => {
        if (cancelled || !entry) return
        dataRef.current = entry.data
        setData(entry.data)
        setUpdatedAt(entry.updatedAt)
        setIsLoading(false)
      })
      .catch(() => {})

    if (revalidateOnMount) {
      refresh().catch(() => {})
    }

    return () => {
      cancelled = true
    }
  }, [key, enabled, revalidateOnMount, refresh])

  const mutate = useCallback(
    async ({ apply, request, revalidate = true }: OptimisticMutation<T>) => {
      const snapshot = dataRef.current
      const optimistic = apply(snapshot)

      if (key) {
        dataRef.current = optimistic
        setData(optimistic)
        if (optimistic === null) {
          await removeLocal(key).catch(() => {})
        } else {
          await writeLocal(key, optimistic).catch(() => {})
        }
      }

      try {
        await request()
        if (revalidate) await refresh()
      } catch (error) {
        dataRef.current = snapshot
        setData(snapshot)
        if (key) {
          if (snapshot === null) {
            await removeLocal(key).catch(() => {})
          } else {
            await writeLocal(key, snapshot).catch(() => {})
          }
        }
        // A partially completed batch can leave the server ahead of the
        // snapshot. Reconcile quietly when possible, while still surfacing the
        // original error to the caller.
        if (revalidate) await refresh().catch(() => {})
        throw error
      }
    },
    [key, refresh],
  )

  return { data, updatedAt, isLoading, isRefreshing, isOffline, error, refresh, mutate }
}
