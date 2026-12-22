# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project Overview

**WanderLuxe** is an AI-powered travel planning platform that combines real-time trip collaboration, comprehensive booking management, AI-assisted recommendations, three itinerary views (timeline, FullCalendar, interactive map with 3D route playback), a My Trips globe, calendar sync (iCal feed), a built-in MCP server, and professional PDF export. It's a full-stack React/TypeScript application with a PostgreSQL backend via Supabase.

## Quick Start Commands

### Development
```bash
npm install              # or npm ci (lockfile resolves against registry.npmjs.org)
npm run dev             # Vite on http://localhost:8080 + Express (tsx server/index.ts) on 5001; Vite proxies /api → 5001
npm run dev:frontend    # Vite only (no Express backend)
npm run dev:server      # Express server only
npm run type-check      # TypeScript type checking
npm run lint            # ESLint code quality check
```

> **Note**: The project uses **npm** (Node 22+ — `concurrently` 10 in `npm run dev` requires it). `.npmrc` sets `legacy-peer-deps=true` so installs resolve. You can also run binaries directly via `npx` (e.g. `npx tsc --noEmit`, `npx vitest run`).

### Building & Testing
```bash
npm run build           # Full pipeline: build:sitemap → vite build → prerender (puppeteer)
npm run build:dev       # Development build
npm run preview         # Preview production build (port 8080)
npm run test            # Run tests (Vitest) — there is no CI, so run this before pushing
npx vitest run src/path/to/file.test.ts   # Single file
npm run test:watch      # Watch mode
npm run test:coverage   # Coverage report
npx knip                # Dead files / exports / dependencies (config in knip.json; not part of npm test)
npm run contrast        # WCAG AA text-contrast scan (axe-core + puppeteer) of public routes at desktop + phone width; starts its own Vite server from .env, exits 1 on any failure. `-- --url <base>` scans a deployed site, `-- /route` adds routes
npm run evals           # Eval harness (LLM + integration; on-demand only, never part of npm test)
npm run evals:seed      # Create/reset eval-user fixture data (run before evals)
npm run evals:chat      # One suite at a time: evals:chat | evals:parsing | evals:mcp
```

## Architecture Overview

### Tech Stack
- **Frontend**: React 19 + TypeScript + Vite 8 + Tailwind CSS
- **State Management**: React Context (auth) + TanStack Query (server state) + React hooks (UI state)
- **Database / Auth**: Supabase (PostgreSQL) with Row Level Security (RLS); Supabase Auth with Google OAuth
- **Real-time**: Supabase real-time subscriptions via WebSocket
- **Backend**: Express.js + Supabase Edge Functions (Deno)
- **AI**: Google Gemini 2.5 Flash for chat + doc parsing (hardcoded in Edge Function + Express; no env override); OpenAI (default `gpt-4.1`, `OPENAI_MODEL` override) for Print Studio design generation
- **Calendar**: FullCalendar (trip calendar view) + ical-generator (token-gated iCal feed)
- **3D**: Three.js (plain `three`, no React renderer) for the My Trips globe and the map's lifted flight arcs; always behind a dynamic import, in its own `three` chunk
- **MCP**: built-in Model Context Protocol server (`server/routes/mcp.ts`, OAuth 2.1 via Supabase)
- **Payments**: Stripe (Pro subscription, $3.99/mo — raises the Print Studio from 1 edition/day to 10; AI chat is unlimited on every tier)
- **External APIs**: Google Places, Google Time Zone, OpenWeatherMap (weather), AeroDataBox (flights), Serper (web search), Expedia Group affiliate (booking), Mailgun (share + reminder emails), Unsplash, ExchangeRate-API
- **Analytics**: PostHog + Google Analytics/GTM, consent-gated via `ConsentContext`
- **Testing**: Vitest
- **PWA**: Service worker + manifest for installable app

### Directory Structure

```
src/
├── components/
│   ├── trip/              # Trip feature components (19 subdirs)
│   │   ├── _shared/       # Shared trip utilities
│   │   ├── atlas/         # My Trips globe (Three.js): trips as pins, routes from home
│   │   ├── accommodation/ # Hotel management
│   │   ├── ai-assistant/  # AI assistant components
│   │   ├── budget/        # Expense tracking
│   │   ├── calendar/      # FullCalendar view + iCal sync sheet
│   │   ├── create/        # Trip creation flow
│   │   ├── dashboard/     # Trip dashboard cards
│   │   ├── day/           # Day-by-day components
│   │   ├── details/       # Trip detail views
│   │   ├── dining/        # Restaurant reservations
│   │   ├── hero/          # Trip hero/header
│   │   ├── map/           # Interactive trip map (Google Maps, tilted travel playback, 3D flight arcs)
│   │   ├── print-studio/  # Print dialog (Simple PDF + Studio edition), Letter-page PrintDocument, art, fit loop
│   │   ├── stats/         # Trip statistics
│   │   ├── timeline/      # Itinerary display
│   │   ├── transportation/# Flight/train/car bookings
│   │   ├── travelers/     # Collaborator management
│   │   └── weather/       # Weather display components
│   ├── admin/             # Admin dashboard components
│   ├── discovery/         # One-time first-run hints (DiscoverHint)
│   ├── layout/            # Sidebar, Navigation, AppLayout
│   ├── navigation/        # Navigation components
│   ├── landing/           # Landing page sections (WhySignUp, etc.)
│   └── ui/                # Shadcn/ui primitive components (~55)
├── pages/                 # Route pages (MyTrips, TripDetails, Budget, Profile, Explore, Settings, InviteRedeem,
│                          #   Guide `/guide`, LLMTraining `/about`, OauthConsent `/oauth/consent`, etc.)
├── hooks/                 # Custom hooks (useSidebarState, useAIAssistant, useTripQuery, etc.)
├── services/              # Business logic (pdfmake-export, travelers, tripDaysService, etc.)
├── contexts/              # React Context (AuthContext, ConsentContext)
├── config/                # Environment config (env.ts)
├── constants/             # Shared constants (unsplash.ts)
├── lib/                   # Theme, utilities
├── integrations/supabase/ # Supabase client & auto-generated types
├── test/                  # Test setup
├── types/                 # TypeScript definitions
└── utils/                 # Utility functions

server/
├── app.ts                # Express app (canonical-host redirects, CORS, static serving + cache headers); no listen, so Vercel can import it
├── index.ts              # HTTP server around app.ts (local dev only; Vercel imports app.ts directly)
├── securityHeaders.ts    # helmet CSP + security headers (also stamped onto Vercel CDN routes at build)
├── lib/                  # icalFeed (iCal builder), mcpTools (MCP tool registry), tripWrites, tripDates, budgetSummary,
│                         #   sitemap, printDesign (Print Studio OpenAI call + trip payload), printSnapshot
└── routes/               # API routes, registered in routes/index.ts (Stripe, AI chat, MCP server, iCal feed, admin insights,
                          #   invite preview, account export/deletion, Print Studio design generation,
                          #   live sitemap.xml + llms.txt)

supabase/
├── functions/            # Serverless Deno functions (13 functions + _shared)
│   ├── ai-chat/                  # AI chat via Gemini 2.5 Flash
│   ├── fetch-unsplash-metadata/  # Unsplash image metadata
│   ├── fetch-url-metadata/       # URL metadata extraction
│   ├── flight-status-proxy/      # AeroDataBox flight lookup (30-min cache)
│   ├── generate-image/           # Unsplash photo search (NOT AI image generation, despite the name)
│   ├── google-places-proxy/      # Google Places API proxy (autocomplete, details, photo proxy)
│   ├── parse-travel-doc/         # Travel document parsing (Gemini vision OCR)
│   ├── place-coordinates-proxy/  # Batch place → lat/lng for the map view (cached, soft-fail)
│   ├── send-email/               # Share notification email via Mailgun
│   ├── send-trip-reminders/      # Scheduled trip reminder emails (Mailgun, pg_cron + CRON_SECRET)
│   ├── timezone-proxy/           # place_id → IANA timezone (Google Time Zone API, cached)
│   ├── update-exchange-rates/    # Currency exchange updates (ExchangeRate-API)
│   └── weather-proxy/            # Weather data proxy (OpenWeatherMap)
├── migrations/           # SQL migration files
└── config.toml          # Supabase configuration
```

### Core Concepts

#### 1. **State Management Strategy**
- **Global Auth**: `AuthContext` (React Context) - authentication state; token refresh is the Supabase client's `autoRefreshToken`, AuthContext re-validates on tab focus
- **Server State**: `TanStack Query` - data fetching, caching, real-time subscriptions
- **UI State**: React hooks (`useState`) - dialogs, forms, selected items
- **Complex UI State**: `useSidebarState` hook - manages sidebar panels and dialog states

#### 2. **Real-Time Collaboration**
All real-time updates via Supabase subscriptions:
```
useAccommodationsRealtime() → .channel() → .on('postgres_changes')
 ├─ Initial data via useQuery()
 ├─ Subscribe to accommodations table INSERT/UPDATE/DELETE
 ├─ Update React Query cache with .setQueryData()
 └─ Component auto-re-renders
```

Real-time hooks exist for: accommodations, activities, reservations, invite links, travelers (`trip_shares`), the calendar view (trip-wide `useCalendarRealtime`), the map (`useMapRealtime`), and viewing status (`useTripViewingStatus` — a `postgres_changes` channel over a 30s `presence_updated_at` heartbeat, not Supabase Presence). Exchange rates subscribe inline in `budget/utils/currencyConverter.ts`. AI chat streams over SSE, not a realtime subscription.

#### 3. **Data Flow Pattern**
```
Component (Page/Feature)
  ↓
useQuery / useRealtime Hook
  ↓
React Query Cache
  ↓
Supabase client (auto-generated types from database)
  ↓
PostgreSQL database
```

#### 4. **Trip Architecture**
- Root entity: `trips` table (destination, dates, budget, default IANA `timezone`, `calendar_feed_token`/`calendar_feed_enabled`, etc.). Public showcase trips also carry `title` ("N Days in X", N = nights at that place; `tripTitle()` in `utils/tripUrl.ts` falls back to `destination`) and `previous_slugs` (old slugs that `scripts/prerender.ts` turns into `dist/slug-redirects.json` and the server 301s)
- Sub-entities: `trip_days`, `day_activities`, `accommodations`, `transportation`, `reservations`
- Relationships: `*_travelers` tables link users to bookings
- Sharing: `trip_shares` (email shares, view/edit) + `trip_invite_links` (link invites with permission and optional expiry, redeemed at `/invite/:code`). An email share also mints a 30-day invite link (RLS: `can_edit_trip`, so editors can manage links too; the timeline header's Invite button opens the Travelers panel where they live) and the `send-email` button points at it, so a logged-out recipient sees the invite preview and gets in whichever email they sign up with
- Timezones: all times are floating wall-clock values, never converted between zones. Items carry nullable `timezone` columns (transportation: `departure_timezone`/`arrival_timezone`); NULL inherits the trip default (see §17)
- Security: RLS policies enforce trip ownership and share permissions. The `trips_guard_ownership` trigger stops client roles changing `user_id`, and stops non-admins setting `is_public`

#### 5. **AI Chat Integration**
- Chat interface: `AIAssistantPanel` (`src/components/trip/ai-assistant/`) — combined chat + document extraction surface, mounted full-screen on mobile (`fullscreen` prop: a `FullScreenModal`, with chat state kept outside it so closing doesn't drop the conversation) and inside `AssistantDock` (desktop: docked beside the timeline, collapsible to a floating button, floating overlay over the full-width calendar)
- Backend: client calls Express (`POST /api/trips/:id/assistant`, streaming SSE via `useAIAssistant`), which **proxies to the `ai-chat` Edge Function**. The Edge Function drives Gemini 2.5 Flash with `find_place` (Google Places) + `search_web` (Serper) function calling and returns the 429s, so chat-behaviour changes need an Edge Function redeploy. Only the anon route (`/api/trips/:tripId/assistant/anon`) calls Gemini from Express, with no tools. Strict link policy: only tool-returned URLs are allowed, others are rewritten to Google Search
- Structured outputs: ` ```create_items ` blocks add accommodations/transportation/activities/reservations to the itinerary; ` ```place_cards ` render rich cards with "Add to trip" and, for stays, "Book on Expedia" affiliate links
- Document extraction: `parse-travel-doc` Edge Function (Gemini vision OCR, images/PDFs ≤15 MB, up to 10 items per document)
- Data: `ai_chat_threads` + `ai_chat_messages` tables; `user_ai_usage` tracks usage
- Limits: anonymous visitors get a 5-message trial on public trips (counted client-side in sessionStorage; the server only applies 10 requests/15 min per IP). Signed-in chat is **unlimited on every tier** but rate-limited to **15 messages/minute** (429 `RATE_LIMITED` with `retryAfter`) as a human-pace guard; doc imports (OCR) are capped at **20/day for every tier** (429 `DAILY_LIMIT_REACHED`), enforced inside `parse-travel-doc` itself. Both enforced via the `increment_ai_usage`/`increment_ai_import_usage` RPCs (single source of truth; profile columns `ai_messages_limit`/`ai_imports_limit` remain per-user operator overrides — `-1` = unlimited, and a non-negative message limit re-enables a daily cap as a kill-switch). `PaywallModal` now pitches the Print Studio
- Context: Includes trip details in system prompt for location-specific recommendations

#### 6. **Component Patterns**

**Sidebar (Fixed Layout)**
- `useSidebarState()` manages complex nested dialog states
- Secondary panels for accommodation/activity/dining details
- Responsive: Fixed on desktop, drawer on mobile

**Trip Details Page**
- Wrapper component routes to top-level tabs: Timeline, Budget, Booking (Expedia affiliate widget), Chat
- The Timeline tab carries its own three-way **Timeline ⇄ Calendar ⇄ Map** switch, persisted in the `?view=` query param (`timeline` is the absent state, so old bookmarks keep working)
- `TimelineView` also consumes one-shot deep-link params from the Guide page and strips them after opening: `?sync=1` (calendar sync sheet), `?export=pdf` and `?print=1` (both open the single Print dialog — `export=pdf` on its Simple PDF half, `print=1` on its Studio half)
- Each view fetches its own data via React Query
- Real-time subscriptions keep data fresh
- Shared trip permissions checked via `useTripPermissions()`

**Forms & toasts**
- `react-hook-form` + `zod` (`zodResolver`) + Shadcn/ui form components (about 9 feature files use them; not every dialog does)
- Toasts: Sonner only (`toast` from `sonner`; the shadcn `use-toast`/`toaster` pair is gone)

**Dialogs**
- `Shadcn/ui` Dialog primitive (Radix UI based)
- Controlled via `useSidebarState()` or local `useState()`
- Mutation handling with optimistic updates via React Query

#### 7. **PDF Export**
- **Entry point**: the Simple PDF section of the Print dialog (`components/trip/print-studio/SimplePdfSection.tsx`). `ExportPdfButton` and `PdfExportDialog` are gone; the pdfmake pipeline below is unchanged
- **Fully client-side** via pdfmake (no server endpoint; the old `/api/export-pdf` note was stale)
- **Modules**: `src/services/pdf/` — `theme.ts` (type scale/spacing/colors/page tokens — all sizes and colors MUST come from here), `images.ts` (cover-crop + supersampled data URIs), `builder.ts` (pure `buildDocDefinition(data, opts)`), `data.ts` (Supabase fetch), `format.ts` (locale-pinned formatters), `pagination.ts` (orphan-heading rule)
- **Orchestrator**: `src/services/pdfmake-export.ts` (fonts → fetch → build → download)
- **Fonts**: DM Sans + DM Serif Display TTFs lazy-loaded by `src/services/pdf-fonts.ts`; these fonts have no glyph for emoji/dingbats (e.g. ✈) — never put such characters in doc content
- **Layout is device-independent**: same output on mobile/desktop; Letter/A4 is a user option
- **Tests**: `npx vitest run src/services/pdf` (snapshots + theme invariants); `PDF_PREVIEW=1 npx vitest run src/services/pdf/render.test.ts` writes `node_modules/.cache/wanderluxe-pdf-preview.pdf`

#### 8. **Database Schema** (30 tables)
Key tables:
- `trips` - Trip records with dates, budget, destination, default timezone, calendar-feed token
- `trip_days` - Days within a trip
- `day_activities` / `day_activity_travelers` - Activities and assignments
- `accommodations` / `accommodations_days` / `accommodation_travelers` - Hotel bookings
- `transportation` / `transportation_travelers` - Flight/train/car bookings
- `reservations` / `reservation_travelers` - Dining reservations (`reservation_time` + optional `end_time`; create paths write a 90-minute default end, and only the iCal feed reads a NULL end as +90 min via `effectiveReservationEnd` in `src/utils/timeUtils.ts`)
- `trip_shares` - Trip sharing & permissions
- `trip_invite_links` - Link-based invites (permission + optional expiry)
- `profiles` - User profiles (created by the browser in `AuthContext`; holds `subscription_tier` + AI limits). Clients write through **column-level grants**: a new column the browser writes needs its own `GRANT INSERT/UPDATE (col) ... TO authenticated`, and signed-out visitors can read only `id`, `full_name`, `avatar_url`. Tier, limits, `is_admin` and Stripe IDs are service-role only
- `ai_chat_threads` / `ai_chat_messages` - AI conversation history
- `user_ai_usage` - AI usage tracking (daily message/import counts + per-minute rate-limit window). Clients get SELECT on their own row only: every write goes through the SECURITY DEFINER `increment_ai_usage`/`increment_ai_import_usage` RPCs or the service role, since a client UPDATE would reset the OCR cap and chat rate window
- `print_design_usage` - Print Studio daily edition count per user (service role only: no policies, no client grants, so it can't be reset from the browser)
- `trip_print_designs` - Print Studio editions (AI palette/fonts/motif/copy per trip). The Express route (service role) writes `design`; `copy_overrides` is the one column a browser may write (column-level GRANT + RLS `can_edit_trip`, frozen once `finalized_at` is set); `content_snapshot`/`finalized_at`/`finalized_by` are server-only
- `currencies` / `exchange_rates` - Multi-currency support
- `weather_cache` - Cached weather data (6h TTL)
- `timezone_cache` - place_id → IANA timezone (permanent)
- `place_coordinates` - place/text → lat,lng cache for the map view (shared across trips; cache keys are derived server-side only)
- `flight_status_cache` - AeroDataBox lookups (30-min TTL)
- `expenses` / `other_expenses` - Expense tracking
- `trip_reminder_sends` - Reminder-email dedup
- `admin_insights` - Saved Gemini-generated admin insights
- `user_engagement_events` / `trip_view_status` - Analytics & live viewing presence

All tables have RLS policies: users can only access their own trips or shared trips.

#### 9. **Key Custom Hooks**
- `useSidebarState()` - Complex sidebar UI state management
- `useAIAssistant()` - AI chat state: SSE streaming, threads, place cards, anon trial
- `useTripQuery()` - Trip data fetching
- `useAccommodationsRealtime()` - Real-time accommodations
- `useActivitiesRealtime()` - Real-time activities
- `useReservationsRealtime()` - Real-time dining
- `useTravelers()` - Collaborator management
- `useTripPermissions()` - Permission checking
- `useSessionKeepAlive()` - Session management with tab visibility detection
- `useTripTimezone()` / `useResolveTimezone()` - Trip default timezone + place→IANA resolution (lazy, self-healing)
- `useCalendarEvents()` / `useCalendarRealtime()` / `useCalendarFeed()` - Calendar event adapter, trip-wide realtime, iCal feed token (live in `components/trip/calendar/`)
- `useAdminMetrics()` / `useAdminInsights()` - Admin dashboard metrics + AI insights
- `usePublicTrips()` - Explore showcase trips, grouped by region on `/explore` via `lib/regions.ts` and cross-linked by `RelatedItineraries` at the foot of every public trip page (`CopyTripButton` copies one into your own account via the `copy_public_trip` Postgres function — the whole deep copy runs in a single transaction; see `services/copyTripService.ts`). Showcase dates are kept evergreen by the operator-only `roll_public_trip_dates()` SQL function (run each January)
- `useIsAdmin()` - Admin role checking (reads `profiles.is_admin`)
- `usePWAInstall()` - PWA install prompt
- `useWeather()` - Weather data fetching
- `useDocumentExtraction()` - Travel document parsing
- `useTravelStats()` - Travel statistics
- `useTripViewingStatus()` - Trip viewing analytics
- `useInviteLinks()` - Invite link management
- `useVersionCheck()` - App version update detection
- `useBufferedStreaming()` - Buffered AI streaming responses
- `useVisualViewport()` - Mobile viewport handling
- `useRealtimeSubscription()` - Generic real-time subscription helper (**dedupes by `channelKey` in a module-level Set** — two views sharing a key means the second one gets no events; pass `dedup: false` for a per-instance channel, as `useSidebarState` does)
- `useTripMapData()` / `usePlaceCoordinates()` / `usePlayback()` / `useMapRealtime()` - Map view data, geocoding, route playback, realtime (live in `components/trip/map/`)
- `useTravelAtlas()` - My Trips globe data: trip + home coordinates via the place-coordinates proxy, built into an `AtlasModel` (lives in `components/trip/atlas/`)
- `useCameraTween()` / `useMapIs3D()` / `useTraveler()` - Map camera moves (tilt, heading, `flyAlong`), vector-map detection, the playback traveler dot (live in `components/trip/map/`)
- `useFirstRun()` - One-time discovery hints (`first-trip`, `map-view`, `calendar-sync`, `share-trip`, `doc-import`, `live-collab`)

#### 10. **Styling System**
- **Framework**: Tailwind CSS with custom config
- **Typography**: Fraunces (headings h1-h3, `font-display`, loaded as a 400–600 weight range), Figtree (body/UI, `font-sans`) via Google Fonts. The PDF export and Print Studio bundle their own files and still use DM Serif Display / DM Sans
  - Each stack's second entry is a metric-matched local fallback (`Fraunces Fallback` = Georgia, regular/bold/italic faces; `Figtree Fallback` = Arial, one face per weight; `size-adjust` + ascent/descent overrides in `src/index.css`) so the `display=swap` font swap moves nothing. Put it in any new `font-family` stack. Fraunces is loaded 400–600, so `font-semibold` is a real face and `font-bold` clamps to 600; its fallback maps 400–500 to Georgia and 600–700 to Georgia Bold
- **Colors**: Warm editorial travel palette via CSS custom properties + Tailwind scales
  - Sand/Earth: warm neutrals for text and backgrounds
  - Sunset (50-900): orange accent scale; 700→800 is the sunset button fill, 500/600 are non-text accents only
  - Navy (800-950): dark tones
  - CSS vars (`--background`, `--foreground`, `--border`, etc.) in `src/index.css` control semantic tokens
  - `--destructive-ink` is the **text** step of destructive red (5.6:1 on cream); `--destructive` is tuned as a *fill* and reaches only 3.7:1 as ink — use `text-destructive-ink` for small red text, never `text-destructive`
- **Dark mode**: `darkMode: 'class'` in `tailwind.config.ts`; the `.dark` block in `index.css` redefines the same token set
- **Shadows**: Brown-tinted warm shadows (`shadow-warm-sm`, `shadow-warm`, `shadow-warm-lg`, `shadow-warm-xl`)
- **Border Radius**: `rounded-card` (0.75rem) for cards
- **Button Variants**: `sunset` variant for primary CTAs (rust gradient, `sunset-700` → `sunset-800`; white text on the brighter 500/600 steps fails AA)
- **Components**: Shadcn/ui (~55 Radix UI primitives)
- **Animations**: Custom fade-up, fade-down, slide-up, slide-down for chrome. The map and the atlas are *spatial* surfaces with their own, looser motion rules (rotate, tilt, travel a path): see Motion in `DESIGN.md` section 6 before adding motion anywhere
- **Responsive**: Mobile-first with Tailwind breakpoints
- **Utilities**: `bg-grain` (subtle noise texture, parent must be positioned), `img-warm` (subtle saturation filter for photos)
- **Safe areas (installed iOS app)**: pad with `max(<base>, env(safe-area-inset-*))`, never a bare `env()` (a bare one replaces the base padding with 0 wherever there is no inset). `--app-nav-h` already includes the top inset, so don't add it again. `--app-bottom-clear` is the room bottom floaters leave free (6rem under the trip tab bar, else 0); toasts use it. Stacking: Dialog z-250, AlertDialog z-260, cookie banner z-60 over the z-50 nav and tab bar
- **Gotcha**: Custom `@layer utilities` in `index.css` override Tailwind built-in utilities (e.g. `position: relative` overrides `fixed`) — avoid setting `position` in custom utility classes

#### 11. **Stripe Integration**
- Pro subscription billing via `server/routes/stripe.ts` — checkout, webhook, billing portal, cancel-at-period-end + reactivate (UI in `Profile.tsx`)
- **WanderLuxe Pro = $3.99/mo** (inline `price_data`, `unit_amount: 399` — no Stripe price-ID env var) and raises the **Print Studio** from 1 edition a day (every signed-in member) to 10 (see §23). The webhook sets `profiles.subscription_tier`; AI limits are identical on both tiers (`ai_messages_limit=-1`, `ai_imports_limit=20`) — chat is free product-wide, the OCR cap is universal abuse protection
- Stripe SDK v20+ in dependencies

#### 12. **Admin Dashboard**
- Components in `src/components/admin/` — single-scroll sections: AI Insights, Pulse KPIs, sign-in trend, action breakdown, engagement frequency, sharing
- **AI Insights**: `server/routes/admin-insights.ts` streams Gemini-generated platform analysis (admin-only, rate-limited 10/hr, saved to `admin_insights`)
- Data via `useAdminMetrics()` + `useAdminInsights()`; protected via `useIsAdmin()` (`profiles.is_admin`, not an email match)

#### 13. **PWA Support**
- `public/manifest.json` + `public/sw.js` for installable app
- `usePWAInstall()` hook for install prompt
- **Version stamping**: `vite.config.ts` emits `dist/version.json` and injects `__APP_SHA__` into `sw.js` at build time; `useVersionCheck()` polls `version.json` to detect updates

#### 14. **Weather Integration**
- Provider: **OpenWeatherMap** (`weather-proxy` Edge Function: geocoding + current conditions + 5-day/3-hour forecast condensed to daily highs/lows)
- Caching: 6h server-side in `weather_cache`; 30-min client staleTime in `useWeather()`
- UI: `DayWeatherBadge` on timeline days (`trip/timeline/`) + `WeatherDetailModal` (`trip/weather/`)

#### 15. **Eval Harness** (`evals/`)
- **On-demand only**: `npm run evals` (never part of `npm test`: the root `vitest.config.ts` include globs don't match the `.eval.ts` suffix; helper logic uses `.test.ts` and DOES run in `npm test`)
- **Suites**: `evals/mcp` (deterministic MCP tool + auth/RLS/discovery checks, no LLM cost), `evals/chat` (hybrid: deterministic asserts + Gemini-as-judge, pass ≥ 3.5/5, N=1 so judge scores vary run-to-run — the scorecard records raw scores for drift), `evals/parsing` (golden-file grading vs the **deployed** `parse-travel-doc`, pass ≥ 90% field accuracy; text fixtures are wrapped in PDFs via `evals/helpers/textToPdf.ts` since the function rejects non-image/non-PDF uploads)
- **Fixtures**: dedicated eval user (`EVAL_USER_EMAIL`/`EVAL_USER_PASSWORD` in `.env`) in the prod Supabase project with two fixed-UUID trips (`evals/fixtures/trips.ts`); `npm run evals:seed` is idempotent (ownership-guarded) and resets chat history + AI usage
- **Server**: `evals/globalSetup.ts` spawns Express from the working tree on port 8090 (override with `EVALS_SERVER_URL`); chat cases proxy to the **deployed** ai-chat Edge Function, so Edge Function changes need a redeploy before chat evals reflect them
- **Results**: `evals/results/<timestamp>.json` (gitignored) + console summary table; status `error` = infra flake (retried once), distinct from `fail` = quality regression
- **Helper unit tests** (`evals/helpers/*.test.ts`, node-env via `// @vitest-environment node`) run in `npm test` — SSE parsing, scorecard math, field comparison, retry, text-to-PDF

#### 16. **Calendar View & iCal Feed**
- `src/components/trip/calendar/` — `TripCalendarView` (lazy-loaded FullCalendar time grid), one arm of the three-way view switch in `TimelineView.tsx`
- Defaults: 3-day view anchored at trip start (today if mid-trip); dense 7am–10pm slot window with a show-full-day toggle (`slotWindow.ts`)
- `eventMapping.ts` maps trip entities → events; drag/resize applies minimal mutations (`calendarMutations.ts`); click-to-edit opens entity dialogs; `AddEntityPicker` for empty-slot adds
- Chips (`CalendarEventChip` + `calendarTheme.css`, with timezone badges), desktop hover peek (`CalendarEventPeek`/`peekFacts.ts`)
- **Pastel category colours**: blocks are painted by the timeline's `getEventCategory` (sage activity, ocean water/ferry, clay dining, slate transport, lodging stays), not by entity type — `eventMapping.ts` stores `extendedProps.category`, `TripCalendarView`'s `eventClassNames` emits `wl-cat-*` (styled in `calendarTheme.css`), and the chip icon takes the full-strength `CATEGORY_ICON_CLASS` ink from `timeline-utils.ts`, so calendar and timeline share one colour language. Pastels sit near OKLCH L .92 so text stays AA
- **Rental cars in the feed**: a `rental_car` leg is emitted as two short bookends (`-pickup` 60 min, `-return` 30 min UIDs) rather than one pickup→return block — a multi-day span would sit "in progress" all week and read as the current/next event on a phone. Other multi-day legs (red-eyes, overnight trains) stay a single timed event; you really are on them. Mirrors the timeline's rental split in `useDayTimeline.ts`
- **iCal feed**: `server/routes/calendar.ts` serves `GET /api/trips/:tripId/calendar.ics?token=…` built by `server/lib/icalFeed.ts` (ical-generator; floating times, stable UIDs, zone text in summaries). Gated by `trips.calendar_feed_token`/`calendar_feed_enabled`; `CalendarSyncSheet` + `useCalendarFeed` handle subscribe URL (Google/Apple/Outlook), `.ics` download, token reset, and disable

#### 17. **Timezone System**
- Times are floating wall-clock values (`HH:MM`) — **never convert them between zones**. Each trip has a default IANA `timezone`; items carry nullable overrides (`day_activities.timezone`, `reservations.timezone`, `accommodations.timezone`, `transportation.departure_timezone`/`arrival_timezone`); NULL = inherit trip default
- Resolution: `timezone-proxy` Edge Function (place_id → geometry → Google Time Zone API → IANA id, with an offline boundary-lookup fallback via `tz-lookup` when the Time Zone API is refused/unavailable), cached permanently in `timezone_cache`; client side `useResolveTimezone()` + `useTripTimezone()` (lazy self-healing)
- UI: searchable IANA `TimezoneSelect` combobox; forms auto-fill the zone from the chosen place; label helpers in `src/utils/timezoneLabel.ts` (`effectiveTz`, `tzAbbrev`, `shouldShowBadge`, `transportTzLabels`, `getTimezoneOptions`) drive badges on timeline rows, calendar chips, map stops, PDF times, and iCal summaries

#### 18. **MCP Server**
- `server/routes/mcp.ts`: streamable-HTTP, stateless; OAuth 2.1 via Supabase (ES256 JWT, RFC 9728 discovery); `MCP_PUBLIC_BASE_URL` sets the public base URL
- Tools in `server/lib/mcpTools.ts` — **20 total**: `list_trips`, `get_trip`, `get_trip_budget`, `create_trip`, `update_trip`, plus add/update/delete for activity, dining, accommodation, transportation, and expense
- Timezone-aware (times stay wall-clock); `update_trip` returns at-risk days and requires `confirm_remove_days: true` before dropping days that contain items; writes go through `server/lib/tripWrites.ts`
- Covered by `evals/mcp` (full read+write lifecycle, auth/RLS/discovery)
- Public docs (Connectors Directory submission link): `docs/mcp.md`. Every tool needs a `title` + `readOnlyHint`/`destructiveHint` (the directory rejects tools without them; `mcpTools.test.ts` enforces it). `registerWanderluxeTools` copies `title` into `annotations.title`, which the directory reads. Never reuse one zod schema instance across two parameters: the SDK serializes the second as a type-less `$ref` and the directory flags it, so shared field schemas are factories (`dateField()`) Keep the doc in step when a tool or parameter changes

#### 19. **Booking Tab (Expedia Affiliate)**
- `src/components/trip/BookingView.tsx` + `src/lib/expedia.ts` — embedded Expedia Group affiliate search widget (stays + flights, Partnerize network), fallback deep link, and a human travel-advisor CTA (Fora Travel)
- AI-chat hotel place cards (`is_stay`) get "Book on Expedia" deep links (`buildExpediaHotelSearchUrl`)
- Affiliate click tracking via gtag (`trackExpediaClick`); CSP/COEP in `server/securityHeaders.ts` is tuned so the widget iframe loads — don't re-enable COEP

#### 20. **Trip Map View**
- `src/components/trip/map/` — `TripMapView` (lazy-loaded), the third arm of the itinerary view switch. Google Maps via `@vis.gl/react-google-maps`
- **Data**: `useTripMapData` composes the same five sources as `useCalendarEvents` (days, stays, transportation, reservations, + the `day_id → date` join), then projects them through the pure `buildStops.ts` ordering engine into `MapStop[]` / per-day `DayFrame[]` with lead/trail "ghost" stops so a day never appears to start from nowhere
- **Geocoding**: `usePlaceCoordinates` batches places (≤100/request) to the `place-coordinates-proxy` Edge Function → `place_coordinates` table. Soft-fail contract like `timezone-proxy`: a bad item yields `null`, never a non-200. **Cache keys are derived server-side only** — if the client sent them, a caller could point a well-known place at arbitrary coordinates in a table every trip reads
- **Vector map**: `MapCanvas` asks for `renderingType="VECTOR"`; that is a request, so everything 3D keys off `useMapIs3D` (live `getRenderingType()`), and a raster fallback behaves exactly like the flat map. Still one `<Map>` instance (Dynamic Maps bills per instantiation)
- **Playback**: `usePlayback` steps through a day's stops; `PlaybackDriver` (inside the Map subtree) registers a `MapDriver` (`goTo`, `travel`, `halt`, `rest`, `toggleTilt`). Stepping forward *travels the leg*: `useCameraTween.flyAlong` carries the camera along the drawn path, pulling back for legs longer than the viewport (`cameraPath.ts`: `flightDip`/`flightZoom`/`flightDuration`), while `useTraveler` moves a dot and inks the leg imperatively (no React state per frame). On a vector map the tour tilts to 50° and turns toward each leg's bearing (capped at 70° a step), then hands the camera back. Honours `prefers-reduced-motion` (cuts), and any drag interrupts mid-flight
- **3D flight arcs**: `FlightArcs3D` → `FlightArcOverlay` (a `google.maps.WebGLOverlayView` that three renders into, lazy-loaded only when the map is vector and the trip has a flight). Each `air` segment is a screen-space ribbon (`flightArcMesh.ts`) over the same bowed path the route layer draws (`buildSegmentArcs`), lifted by `arcLiftMeters`: the one formula the traveler's altitude also uses, so the dot rides the line. Arcs fade in with tilt. Always `renderer.resetState()` after drawing: the GL context is Google's
- **3D button**: shown only on a vector map; tilts for free exploration
- **Measured against the live Maps API** (do not relearn these): a map answers `getRenderingType() === 'VECTOR'` optimistically from creation and only drops to RASTER ~600ms later, so `useMapIs3D` waits for the first `tilesloaded`; the map clamps tilt by zoom (30° up to z10, linear to 45° at z14, 60° at z15, 67° from z16) and `getTilt()` reports the granted value synchronously after `moveCamera`; an `InfoWindow`'s auto-pan snaps a tilted map flat, so `MapCanvas` passes `disableAutoPan` while tilted; an AdvancedMarker at altitude sits over the ground point `altitude × tan(tilt)` further along the heading, which is what `aimBelow` + `flyAlong`'s `altitudeAt` compensate for; vector rendering is refused on software GL (SwiftShader), keyless, and where WebGL is missing, all of which fall back to raster
- **Testing the map for real**: Vercel has `VITE_GOOGLE_MAPS_API_KEY` on the production target only (previews render "Map unavailable"), and edge-function CORS blocks geocoding off `wanderluxe.io`, so the live map is only testable in production or in a harness that serves the dev build as origin `wanderluxe.io` with the coordinates proxy stubbed
- **Realtime**: `useMapRealtime` uses channel key `map:${tripId}` — deliberately *not* `calendar:${tripId}`. `useRealtimeSubscription` dedupes by key through a module-level Set, so a shared key would leave whichever view mounted second permanently dead
- **Editing**: clicking a stop opens the same entity dialogs as the timeline (activity, dining, accommodation, transportation)
- **Config**: needs `VITE_GOOGLE_MAPS_API_KEY` (renders a "Map unavailable" panel without it). `VITE_GOOGLE_MAPS_MAP_ID` is optional — `resolveMapId()` falls back to a demo map ID. Note a Cloud map ID disables inline marker styles
- Camera fitting uses a **bounds literal**, not `new google.maps.LatLngBounds()`, so a render before the Maps script settles cannot throw and take the view down

#### 21. **Timeline & Day Card**
The timeline is the default itinerary view; each day renders as a `CompactDayCard`.
- **Engine**: `day/components/useDayTimeline.ts` turns the four entity types into ordered rows; `timeline-utils.ts` holds the pure logic — time periods (`getTimePeriod` → early-morning…night), `groupSimilarEvents` for collapsible clusters, and event categories (`ocean`/`clay`/`sage`/`slate`/`lodging`) that drive row icons
- **Rows**: `TimelineRow` / `SortableTimelineRow` / `GroupedEventCard`, sectioned by `TimePeriodHeader`, with `NowIndicator` on today and `LayoverHintRow` for layover / free-time / overlap hints
- **Click = read, not edit**: clicking any event opens `EventDetailDialog`, a read-only view of every populated field with an explicit **Edit** button. One tagged union covers activities, stays, transport and dining; empty fields drop out. Dates are built **from their parts, never `Date.parse`** — these are floating wall-clock values (see §17)
- **Design invariants** (from the redesign; changing them re-breaks what was fixed):
  - No resting category wash on rows — at 4% over cream those hues only muddy the paper. Category is carried at full strength by the row icon; hover keeps the wash
  - Overlap hints never fire on lodging rows — a check-in is a window you pass through, not an appointment, and a false alarm in red teaches people to ignore the real ones
  - A missing end time renders as *absence*, not a "tbd" placeholder in real-time weight
  - Past events recede by **ink level**, not `opacity-50`, which had crushed the meta line to 2.1:1. Every text element must clear AA
  - The rail hairline terminates at the first and last node (`railStart`/`railEnd`); a single-row day draws a node and no line

#### 22. **First-Run Discovery Hints**
- `src/components/discovery/DiscoverHint.tsx` + `useFirstRun` — a single dismissible line that appears once, in place, beside the feature it describes. Deliberately not a tour
- Keys (`DiscoveryKey`): `first-trip` (a trip with days but no items; renders the three-way "Nothing planned yet" banner in `TimelineView`, and blank days collapse to one line via `quietEmptyDays` until the first item lands), `map-view`, `calendar-sync`, `share-trip` (3+ items, nobody else on the trip), `doc-import`, `live-collab`. State mirrors to `localStorage` (`wl.discovery`) and reads synchronously on first render so a dismissed hint never flashes back

#### 23. **Print Studio (1 edition/day free, 10/day Pro)**
Full contract: **`docs/print-studio.md` — read it before changing `src/lib/printDesign/`, `components/trip/print-studio/`, `components/landing/print-showcase/`, `server/routes/print-design.ts` or `server/lib/print*.ts`.** Core rules:
- One **Print** button (TimelineView toolbar) opens `PrintStudioDialog`: a free Simple PDF section (§7) above the Studio edition. Every signed-in member gets 1 edition a day, Pro 10 (UTC days, `print_design_usage`, spent by `consume_print_design` and refunded on failure; `GET /api/print-design/quota` drives the dialog). A free member who has spent today's sees the first day page of their own trip in the fixed `SAMPLE_TEASER_DESIGN` (no AI call)
- **An edition is fixed Letter pages** (816 × 1056 CSS px, `@page { size: 8.5in 11in; margin: 0 }` injected by the edition page). `buildPrintTrip` (`src/lib/printDesign/trip.ts`, shared client/server) reads every field of the trip; `planEdition` (`plan.ts`) decides the pages from day density, trip length and the design's per-day places (pairs, chapters, banners, bookings); `PrintDocument` measures every page and replans on overflow (`fit.ts`: tighten first, split only between items). Photos are never cropped
- **The model is creative director only**: OpenAI returns a `PrintDesignSpec` (palette, font pairing, motif, layout, cover copy, and per day a headline, caption, place and feature flag) through a strict json_schema; it never decides pages, and every item prints from the trip rows, so model output can degrade style, never content. The payload is built from the same projection (weekdays included, money and codes stripped)
- `sanitizePrintDesign` (`spec.ts`) fixes **legibility and facts, not taste**: only text colours move (OKLCH lightness) until they clear `PALETTE_FLOORS`; prose that fails the house voice (`voice.ts` `findSlop`) or names the wrong weekday is dropped. The edition page re-sanitizes the stored model output on read
- Art (`art.tsx`) is filled SVG illustration per motif, inks picked from the edition's fills by hue; it never sits behind words
- Traveler edits live in `copy_overrides`, a layer over `design` (captions `day.<date>`, headlines `headline.<date>`); **the house-voice gate never applies to human writing** (`edits.ts`). The traveler's own day titles outrank model headlines (`withDayTitles`)
- An edition renders from live trip data until finalized; finalizing (server route, service role) freezes raw rows into `content_snapshot`, replayed through `buildPrintTrip`
- An edition never prints prices: the Ledger is an opt-in page per print (`?budget=1`) and the generation payload omits all costs
- Output page `/trip/:tripId/print/:designId` renders with no app chrome (AppLayout skips nav/footer there)

#### 24. **Travel Atlas (My Trips globe)**
- `src/components/trip/atlas/`, mounted in `MyTrips.tsx` above the travel-year chart: every trip as a pin on a paper globe, routes drawn from the traveler's home, countries with a started trip inked in
- **No schema of its own**: `useTravelAtlas` geocodes `trips.primary_destination_place_id` (else `primary_destination`/`destination` as text) and `profiles.home_location` through `place-coordinates-proxy`, in batches of 25 (the proxy nulls a whole batch's uncached lookups past its 60/hour budget, so one big batch would never resolve). Pending share invites are left out
- **Model** (`atlasModel.ts`, pure): trips within 30 km share a pin; a pin's lead trip is current, then soonest upcoming, then latest past, and the atlas-wide lead is where the globe opens. Status compares floating `YYYY-MM-DD` strings against the viewer's local date, never `Date.parse` (§17). Countries come from the resolved address; `atlasSummary` writes the numbers as a sentence because DESIGN.md forbids the big-number stat tile
- **Scene** (`GlobeScene.ts`): plain three, driven imperatively. The world is Natural Earth 1:110m (`world-atlas`, ~39 KB gz, lazy) painted to a canvas texture in palette colours (`globeTexture.ts`). world-atlas keeps antimeridian-crossing shapes as one ring, so `unwrapRing` makes longitudes continuous before anything draws or hit-tests them. Arcs fade behind the limb; shaders write raw sRGB so screen colours equal the palette hexes
- **Interaction**: drag to turn (a finger owns only the horizontal axis; `touch-pan-y` keeps page scroll), arrow keys, hover label, click a pin to open the trip (a tap opens the label with an "Open trip" link first), Now/Next/Latest shortcuts that fly the globe. Idle drift stops on hover, drag, off screen, hidden tab and under reduced motion; rendering stops with it
- **Budget**: `TravelAtlasView` imports no three. `AtlasGlobe` dynamic-imports the scene, world data and texture painter; no WebGL means the section returns null
- **Design**: no sunset on the globe (One Citrus Peel Rule); the next-or-now trip is marked by size and a pulse

## Common Development Tasks

### Adding a New Trip Feature
1. Create component in `src/components/trip/[feature]/`
2. Create service layer in `src/services/` if needed
3. Use `useQuery()` or custom real-time hook for data
4. Handle mutations with React Query invalidation
5. Add dialog state to `useSidebarState()` if sidebar integration needed
6. Update trip details route in `App.tsx` if new tab needed

### Adding API Endpoint
1. Create a router in `server/routes/`
2. Register it in `registerRoutes()` (`server/routes/index.ts`), which `server/app.ts` mounts before `express.static` and the SPA catch-all
3. Express uses the service-role key and bypasses RLS, so do your own auth + trip-access check (see `canAccessTrip` in `ai-chat.ts`)
4. Use Edge Functions for external API calls (Google Places, Gemini, OpenWeatherMap, Mailgun)

### Adding Database Table/Migration
1. Create SQL file in `supabase/migrations/`, with RLS policies
2. Apply it (Supabase MCP `apply_migration`, dashboard, or CLI). Nothing applies migrations automatically
3. Types are **not** regenerated for you: use the Supabase MCP `generate_typescript_types` (reflects applied schema only) or hand-edit `src/integrations/supabase/types/database.ts`
4. Update TypeScript models in `src/integrations/supabase/types/models.ts`
5. New column on an existing entity? See **Gotchas** — there are many write sites

## Important Files & Patterns

| File/Pattern | Purpose |
|---|---|
| `hooks/useSidebarState.ts` | Sidebar UI state management (largest hook) |
| `services/pdfmake-export.ts` | PDF export orchestrator (see `src/services/pdf/` for builder/theme) |
| `contexts/AuthContext.tsx` | Global authentication state |
| `pages/TripDetails.tsx` | Trip detail page wrapper |
| `components/trip/*/` | Feature-specific components |
| `hooks/use*Realtime.tsx` + `hooks/useRealtimeSubscription.ts` | Real-time data hooks + shared subscription helper |
| `integrations/supabase/` | Supabase types & client (auto-generated) |
| `services/` | Business logic layer |
| `server/routes/stripe.ts` | Stripe payment routes |
| `server/routes/mcp.ts` + `server/lib/mcpTools.ts` | MCP server & 20-tool registry |
| `server/routes/calendar.ts` + `server/lib/icalFeed.ts` | Token-gated iCal feed |
| `docs/print-studio.md` | Print Studio contract + file map (trip projection, page planner, fit loop, art, generation, sanitizer, voice, edits, finalize, showcase) |
| `components/trip/calendar/` | FullCalendar view, sync sheet, calendar hooks |
| `components/trip/map/` | Trip map view — stop model, travel playback, 3D flight arcs, geocoding |
| `components/trip/atlas/` | My Trips globe — `atlasModel.ts` (pure), `GlobeScene.ts` (three), `TravelAtlasView.tsx` |
| `components/trip/day/components/timeline-utils.ts` | Pure timeline logic (periods, grouping, categories) |
| `components/trip/day/components/useDayTimeline.ts` | Builds a day's rows from the four entity types |
| `utils/timezoneLabel.ts` | Timezone label/badge helpers |
| `DESIGN.md` + `DESIGN.json` | Full design-system spec (palette hexes, type scale, component rules) — **read before visual work** |
| `vitest.config.ts` | Test configuration |
| `sonar-project.properties` | SonarQube scan config (`reminiscent-io_wanderluxe`) |

## Environment Variables

Required in `.env`:
- `VITE_SUPABASE_URL` - Supabase project URL
- `VITE_SUPABASE_ANON_KEY` - Supabase anonymous key
- `SUPABASE_SERVICE_ROLE_KEY` - Server-only service-role key used by Express routes (`server/routes/*`). Bypasses RLS, so those routes do their own authorization checks (e.g. `canAccessTrip` in `ai-chat.ts`). Never expose to the client. The server reuses `VITE_SUPABASE_URL` for the project URL.
- `VITE_GOOGLE_MAPS_API_KEY` - Google Places API + the trip Map view (map renders "Map unavailable" without it)
- `GEMINI_API_KEY` - Google Gemini API key (used by both the chat Edge Function and `parse-travel-doc`). Model is hardcoded to `gemini-2.5-flash` in each function; no env override.
- `SERPER_API_KEY` - (optional, Edge Function secret) Serper API for web search when recommending restaurants; enables direct Resy/OpenTable booking links
- `AERODATABOX_API_KEY` - (Edge Function secret) RapidAPI key for AeroDataBox; consumed by the `flight-status-proxy` Edge Function. Required for the flight-number lookup button in the transportation dialog. Free tier: 600 calls/month.
- `STRIPE_SECRET_KEY` - Stripe payment processing
- `STRIPE_WEBHOOK_SECRET` - Stripe webhook verification
- `VITE_PARSE_TRAVEL_DOC_URL` - Travel document parsing endpoint
- `MCP_PUBLIC_BASE_URL` - Public base URL advertised by the MCP server (OAuth discovery)
- `OPENAI_API_KEY` - (server) ChatGPT API key for Print Studio design generation (`server/routes/print-design.ts`); the route 503s without it
- `OPENAI_MODEL` - (optional, server) overrides the Print Studio model (default `gpt-4.1`)
- `VITE_GOOGLE_MAPS_MAP_ID` - (optional) Cloud map ID for the map view; `resolveMapId()` falls back to a demo ID. A Cloud map ID disables inline marker styles
- `VITE_PLACE_PHOTO_CACHE_TTL_MS` - (optional) TTL for the client-side place-photo cache
- `SITE_URL` - (server) canonical site URL used by sitemap/prerender/share links
- `ALLOWED_ORIGINS` - (server, comma-separated) CORS allowlist for Express (distinct from the Edge Functions' singular `ALLOWED_ORIGIN`)
- `VITE_POSTHOG_KEY` / `VITE_POSTHOG_HOST` - (optional) PostHog analytics

Edge Function secrets (set via `supabase secrets set`, not `.env`):
- `GOOGLE_PLACES_API_KEY` - `google-places-proxy` + `timezone-proxy` + `place-coordinates-proxy`
- `OPENWEATHERMAP_API_KEY` - `weather-proxy` (5-day forecasts)
- `MAILGUN_API_KEY` / `MAILGUN_DOMAIN` - `send-trip-reminders` (reminder emails; domain defaults to `mail.wanderluxe.io`)
- `EXCHANGE_RATE_API` - `update-exchange-rates` (ExchangeRate-API key)
- `UNSPLASH_ACCESS_KEY` - `generate-image` / `fetch-unsplash-metadata`
- `CRON_SECRET` - auth for scheduled functions (`send-trip-reminders`, `update-exchange-rates`)
- `ALLOWED_ORIGIN` - CORS origin for Edge Functions (defaults to `https://wanderluxe.io`)

## Gotchas

- **A new entity column has many write sites**; patching one silently drops the field elsewhere. Activities: `TimelineContent.tsx` (`buildActivityPayload`), `useSidebarState.ts`, `ActivityDialog.tsx`, `placeCardAddService.ts`, `bulkImportService.ts`. Accommodations: `AccommodationDialog.tsx` (inline payload) and `calendarMutations.ts` (rebuilds the form field by field; an omitted field is written as NULL). Server: `server/lib/tripWrites.ts` + `mcpTools.ts` and the iCal query in `server/routes/calendar.ts` use explicit column lists. Grep `from('<table>')` and trace one field from form to every read surface
- **FK delete rules aren't in `supabase/migrations/`** (the base schema predates them). `accommodations_days.day_id → trip_days` is NO ACTION, so delete those rows before deleting trip days (`tripWrites.ts` does)
- **Merged ≠ applied**: check the live schema before assuming a migration is in prod. The typed client doesn't error on unknown columns passed as variables, so `tsc` won't catch a missing generated type
- **Edge Functions reject `localhost:8080`**: every function imports `getCorsHeaders` from `supabase/functions/_shared/cors.ts`, which allows only `ALLOWED_ORIGIN`. A deploy must ship the `_shared/` files next to `index.ts` (the Supabase MCP `deploy_edge_function` takes a file list; the dashboard's single-file editor does not). Places, timezone and coordinate lookups fail in local dev by design; verify them with `curl` against the deployed function
- **Tests in a checkout without `.env`** (e.g. a fresh worktree) fail at collection when the import graph reaches `@/integrations/supabase/client`, because `validateEnv()` throws. Add `vi.mock('@/integrations/supabase/client', () => ({ supabase: {} }))` inline, as ~25 test files already do; don't loosen `validateEnv`
- **`cn()` must know every custom font size**: `src/lib/utils.ts` registers the `text-ui-*` ramp with tailwind-merge. A size missing from that list is read as a text colour, so `cn('text-ui-md', 'text-foreground')` silently drops it. Add new `fontSize` keys from `tailwind.config.ts` there too
- **TypeScript**: `strict` is **off** (`strict: false` in `tsconfig.app.json`, `strictNullChecks: false` in `tsconfig.json`); only `noImplicitAny` is on
- **`npm run type-check` is not a clean baseline**: `tsc -b` currently exits with ~300 pre-existing errors across `src/` and `supabase/functions/`. A red run does not mean your change broke something; compare against a pre-change run, or grep the output for the files you touched
- **Head tags are never deduped**: on React 19, react-helmet-async 3 renders plain elements that React hoists into `<head>`, so two mounted `<SEO>`s emit two og:titles and crawlers read the first. One `<SEO>` per page. `scripts/prerender.ts` renders `/` last (it overwrites `dist/index.html`, the shell every other route boots from), drops the `data-shell` fallback `<title>`/description once a page renders its own, and warns on any duplicate left
- **No CI**: nothing runs tests on push. SonarCloud (`sonar-project.properties`) only scans, and counts only `src/` tests as tests

## Deployment

**Vercel**. `vercel.json` sets the build command to `npm run build:vercel`: the normal `npm run build`, then `scripts/build-vercel-output.ts` writes `.vercel/output` (Build Output API v3), which Vercel serves as-is:
- `static/`: `dist/` on the CDN (Vite bundle + prerendered HTML)
- `functions/server.func/`: `server/app.ts` (the Express app, no `listen`) bundled by esbuild into one `index.mjs`, plus the `dist/` HTML/JSON it reads (`process.cwd()` is the function root). Streaming on (SSE chat), `maxDuration` 300, runtime = the build's Node major
- `config.json` routes: `/api/*`, `/mcp`, `/.well-known/oauth-protected-resource*`, `/sitemap.xml`, `/llms.txt`, `/invite/*` → function, ahead of the filesystem (so the live sitemap beats the build-time copy); each prerendered page → its `index.html`; filesystem; `/trip/*` + `/explore/*` misses → function (legacy 301s, else SPA); everything else → `/index.html`
- The CDN never runs Express, so the script runs `server/securityHeaders.ts` (helmet) once at build time and stamps its headers onto every route, and mirrors `cacheControlFor()` from `server/app.ts`. Change the CSP in `securityHeaders.ts` only; a new Express-owned path outside `/api` must also be added to the route regex in the script
- CORS: production allows `ALLOWED_ORIGINS`, `wanderluxe.io`, and this deployment's own `VERCEL_URL` / `VERCEL_BRANCH_URL` / `VERCEL_PROJECT_PRODUCTION_URL` (never all of `*.vercel.app`)
- Prerender: Vercel's build image can't launch puppeteer's Chrome (no `libnspr4`), so `scripts/prerender.ts` launches `@sparticuz/chromium` when `VERCEL` is set. Prerender failures never fail the build, so check the build log for `[prerender] Wrote …/explore/<slug>/index.html` lines and `N prerendered routes` from the output script
- `express-rate-limit` counts in memory, so on Vercel each function instance keeps its own window
- Env vars: same names as `.env` (§ Environment Variables). `VITE_*` must be present at **build** time; Vite inlines them

Database migrations go through the Supabase dashboard/CLI, Edge Functions deploy via Supabase.
