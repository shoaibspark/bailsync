# Bailsync — Local Operating Summary

## Default Architecture
- **Next.js 16 App Router** (React 19, TypeScript, Tailwind)
- **Prisma + PostgreSQL** (event-sourced cricket scoring)
- **Radix UI + shadcn/ui** component primitives
- **React Hook Form + Zod** for form validation
- **SSE hub** for live match state streaming
- **IndexedDB + localStorage** offline queue

## First Milestone (Current)
**SearchableSelect across club/player/tournament selection pages**
- Created `SearchableSelect` component (`src/components/searchable-select.tsx`) with local-first search, debounced remote search, result caching, and create-new-on-no-match
- Created `useDebounce` hook (`src/hooks/useDebounce.ts`)
- Added search API endpoints: `/api/clubs/search`, `/api/players/search`, `/api/tournaments/search`
- Added `NONE` to `PlayerRole` enum + migration (`prisma/migrations/20261127000000_add_none_player_role/`)
- Updated match creation page: SearchableSelect for home/away clubs + tournament with create-new
- Updated scoring console: SearchableSelect for all player selectors (striker, non-striker, bowlers, dismissed batter, fielder) with create-new player (role defaults to `NONE`)
- Renamed "Opening batter 1/2" → "Striker/Non-striker"
- Updated players page club selector with SearchableSelect + create-new club
- 57/57 tests pass, `tsc --noEmit` clean, `next build` succeeds

## Key Guardrails
- TypeScript strict mode — no `any` in new code (except pre-existing API route patterns)
- Search endpoints require authentication (`requireAuth`)
- Create endpoints enforce role-based access (clubs: superadmin, players: manager + club manager)
- `NONE` player role allows ad-hoc player creation without requiring a role assignment
- No task is marked complete without verification (per system prompt doctrine)

## Current Runtime Constraints
- Working directory: `/mnt/Personal/dev/Developement/bailsync`
- Platform: Linux, Git repo present
- Model: nvidia/nemotron-3.5-super-vl-120b-a12b
- Date: Fri Nov 27 2026
- Build command: `prisma generate && prisma migrate deploy && next build`
- Test command: `vitest run`

## Next Steps (if continuing)
1. Run `prisma migrate deploy` to apply the `NONE` enum migration to the database
2. Consider adding SearchableSelect to any remaining club/player selection surfaces
3. Add eval coverage for the SearchableSelect component
4. Add integration tests for create-new flows (club, player, tournament)
