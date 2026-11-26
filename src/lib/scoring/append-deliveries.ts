// lib/scoring/append-deliveries.ts
// Appends deliveries to an innings.
//
// Sequence numbers are allocated by the server inside the insert statement
// itself (`MAX(sequenceNumber) + 1` in the same statement as the insert), so
// two scorers tapping at the same time can never read the same maximum and
// claim the same sequence. When two inserts do collide on the unique
// constraint the loser retries and picks the next free number. A delivery
// that is replayed with the same `clientEventId` is treated as the same
// delivery instead of an error.

import { Prisma, type PrismaClient } from "@prisma/client"
import { z } from "zod"

export const ballSchema = z.object({
  inningsId: z.string(),
  sequenceNumber: z.number().int().positive(),
  overNumber: z.number().int().optional(),
  ballInOver: z.number().int().optional(),
  strikerId: z.string(),
  nonStrikerId: z.string(),
  bowlerId: z.string(),
  runsScored: z.number().int().min(0),
  extraType: z.enum(["NONE", "WIDE", "NO_BALL", "BYE", "LEG_BYE", "PENALTY"]),
  extraRuns: z.number().int().min(0),
  isWicket: z.boolean(),
  wicketType: z
    .enum([
      "BOWLED",
      "CAUGHT",
      "LBW",
      "RUN_OUT",
      "STUMPED",
      "HIT_WICKET",
      "RETIRED_HURT",
      "RETIRED_OUT",
      "OBSTRUCTING_FIELD",
      "TIMED_OUT",
    ])
    .optional(),
  dismissedPlayerId: z.string().nullable().optional(),
  fielderId: z.string().nullable().optional(),
  incomingBatterId: z.string().nullable().optional(),
  clientEventId: z.string().optional(),
  commentaryText: z.string().optional(),
})

export type ParsedBall = z.infer<typeof ballSchema>

export type AppendedDelivery = {
  id: string
  inningsId: string
  sequenceNumber: number
  /** True when the delivery was already stored under the same client event id. */
  duplicate: boolean
}

/** How many times a conflicting insert is retried before giving up. */
const MAX_ATTEMPTS = 8

/**
 * Store deliveries for an innings.
 *
 * Every delivery is inserted with a sequence number that is computed in the
 * same statement as the insert, so the allocation cannot race. A delivery that
 * is already stored under the same client event id is returned as a duplicate
 * rather than raising a conflict.
 */
export async function appendDeliveriesToInnings(
  prisma: PrismaClient,
  inningsId: string,
  rawBalls: unknown[],
): Promise<AppendedDelivery[]> {
  const balls = rawBalls.map((raw) => ballSchema.parse(raw))
  for (const ball of balls) {
    if (ball.inningsId !== inningsId) {
      throw new Error("The ball does not belong to this innings")
    }
  }

  const appended: AppendedDelivery[] = []
  for (const ball of balls) {
    appended.push(await appendDelivery(prisma, ball))
  }
  return appended
}

async function appendDelivery(
  prisma: PrismaClient,
  ball: ParsedBall,
): Promise<AppendedDelivery> {
  let lastError: unknown

  for (let attempt = 1; attempt <= MAX_ATTEMPTS; attempt += 1) {
    try {
      const rows = await prisma.$queryRaw<Array<{ id: string; inningsId: string; sequenceNumber: number }>>`
        INSERT INTO "BallEvent" (
          "inningsId", "sequenceNumber", "overNumber", "ballInOver",
          "strikerId", "nonStrikerId", "bowlerId",
          "runsScored", "extraType", "extraRuns", "isWicket", "wicketType",
          "dismissedPlayerId", "fielderId", "incomingBatterId",
          "clientEventId", "commentaryText", "updatedAt"
        )
        SELECT
          CAST(${ball.inningsId} AS uuid),
          COALESCE(MAX("sequenceNumber"), 0) + 1,
          ${ball.overNumber ?? 0},
          ${ball.ballInOver ?? 0},
          CAST(${ball.strikerId} AS uuid),
          CAST(${ball.nonStrikerId} AS uuid),
          CAST(${ball.bowlerId} AS uuid),
          ${ball.runsScored},
          CAST(${ball.extraType} AS "ExtraType"),
          ${ball.extraRuns},
          ${ball.isWicket},
          CAST(${ball.wicketType ?? null} AS "WicketType"),
          CAST(${ball.dismissedPlayerId ?? null} AS uuid),
          CAST(${ball.fielderId ?? null} AS uuid),
          CAST(${ball.incomingBatterId ?? null} AS uuid),
          ${ball.clientEventId ?? null},
          ${ball.commentaryText ?? null},
          now()
        FROM "BallEvent"
        WHERE "inningsId" = CAST(${ball.inningsId} AS uuid)
        RETURNING "id", "inningsId", "sequenceNumber"
      `
      const row = rows[0]
      return { id: row.id, inningsId: row.inningsId, sequenceNumber: row.sequenceNumber, duplicate: false }
    } catch (error) {
      lastError = error
      if (!isUniqueConflict(error)) throw error

      // The delivery may already be stored under the same client event id: a
      // replayed request is the same delivery, not a conflict.
      if (ball.clientEventId && uniqueTarget(error).includes("clientEventId")) {
        const existing = await prisma.ballEvent.findUnique({
          where: { clientEventId: ball.clientEventId },
          select: { id: true, inningsId: true, sequenceNumber: true },
        })
        if (existing) {
          return { ...existing, duplicate: true }
        }
      }

      if (attempt === MAX_ATTEMPTS) throw error
      // Another delivery took this sequence number. Back off a little so the
      // retry does not collide with the same neighbour again.
      await sleep(Math.min(20 * attempt, 200) + Math.floor(Math.random() * 25))
    }
  }

  throw lastError
}

/**
 * A unique constraint was violated. Prisma reports its own inserts as P2002;
 * raw statements surface the Postgres error code (23505) as P2010.
 */
function isUniqueConflict(error: unknown): boolean {
  if (error instanceof Prisma.PrismaClientKnownRequestError) {
    if (error.code === "P2002") return true
    if (error.code === "P2010") {
      const code = (error.meta as { code?: unknown } | undefined)?.code
      return code === "23505" || code === 23505
    }
  }
  return false
}

/** The columns that caused a unique conflict. */
function uniqueTarget(error: unknown): string[] {
  if (!(error instanceof Prisma.PrismaClientKnownRequestError)) return []

  const meta = error.meta as { target?: unknown; message?: unknown } | undefined
  if (Array.isArray(meta?.target)) return meta.target.map(String)
  if (typeof meta?.target === "string") return [meta.target]

  // Raw statement failures only carry the Postgres message, for example:
  // Key ("inningsId", "sequenceNumber")=(...) already exists.
  const message = typeof meta?.message === "string" ? meta.message : ""
  const match = message.match(/Key \(([^)]+)\)/)
  if (!match) return []
  return match[1]
    .split(",")
    .map((part) => part.trim().replace(/^"|"$/g, ""))
    .filter(Boolean)
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms))
}
