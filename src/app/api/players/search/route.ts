import type { NextRequest } from "next/server"
import { z } from "zod"
import { db } from "@/lib/db"
import { requireAuth, errorResponse, json } from "@/lib/api"

const SEARCH_LIMIT = 100

const searchSchema = z.object({
  // An empty query is the initial page shown when a picker is opened.
  q: z.string().max(100).optional().default(""),
  clubId: z.string().uuid().optional(),
  limit: z.coerce.number().min(1).max(SEARCH_LIMIT).default(SEARCH_LIMIT),
})

export const runtime = "nodejs"
export const dynamic = "force-dynamic"

export async function GET(req: NextRequest) {
  try {
    await requireAuth(req)
    const { searchParams } = new URL(req.url)
    const parsed = searchSchema.parse({
      q: searchParams.get("q"),
      clubId: searchParams.get("clubId") || undefined,
      limit: searchParams.get("limit"),
    })

    const query = parsed.q.trim()
    const players = await db.player.findMany({
      where: {
        ...(parsed.clubId ? { clubId: parsed.clubId } : {}),
        ...(query ? { name: { contains: query, mode: "insensitive" } } : {}),
      },
      include: { club: { select: { id: true, name: true } } },
      orderBy: { name: "asc" },
      take: parsed.limit,
    })

    return json(players)
  } catch (e: any) {
    if (e?.status === 401) return errorResponse(401, e.message, e.code)
    return errorResponse(500, e.message ?? "Unable to search players", "SERVER_ERROR")
  }
}
