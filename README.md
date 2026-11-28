# Tempo

Tempo is a single-workspace Kanban app with anonymous Supabase authentication, task dependencies, and explainable recommendations.

To explore without configuration, run `npm install` (or `npm ci`), then `npm run dev` and open `/?workspace=demo` on the printed development URL. A deployed instance supports the same demo link. The default URL starts the Supabase guest workspace.

## Local setup

1. Install Node.js 24 and run `npm ci`.
2. Create a Supabase project and enable anonymous sign-ins in its Auth settings.
3. Apply [the migration](supabase/migrations/20261127000100_tempo.sql) once in the Supabase SQL Editor or through the Supabase CLI.
4. Copy `.env.example` to `.env.local`. Set the project URL and browser-safe publishable or anon key. Keep service-role keys outside the frontend.
5. Run `npm run dev`. Tempo opens an empty workspace for a fresh guest and reuses the session in that browser.

Clearing browser storage or switching devices can remove access to a guest workspace. Team members are assignment records. They do not receive accounts or invitations.

## Workflows

- Create, edit and delete tasks across To Do, In Progress, In Review and Done. Drag a card by its handle or use the Status field in task details. Filtered cross-column drops append to the destination to preserve the order of hidden cards.
- Add members and custom labels, assign multiple values per task, and search titles. Filters combine across dimensions. The workspace summary uses the full board.
- Post chronological comments and inspect task activity. Due dates use the browser's local calendar. Blocked tasks require confirmation before moving to Done.
- Add prerequisites in task details. A task is blocked when it is open and any direct prerequisite is open. Completing or reopening a prerequisite immediately changes the derived board state.
- Open the command palette with Ctrl/Cmd+K to search tasks and run workspace commands, press N to quick-create a task, or press ? for the shortcut reference. Use a card’s action button or right-click it to open, move, or delete it. A move toast offers undo until dismissed or replaced.
- Switch between the live guest workspace and release demo from the workspace menu. The guest profile offers a skippable tour, and Settings controls sidebar collapse, card density, and demo reset.
- The notification center lists actual overdue tasks and high-priority tasks due soon. Read state and display preferences are stored locally in the browser.

## Architecture

React and Vite render the board, task drawer, directories and Pulse. The data layer shares one Supabase client, deduplicates anonymous sign-ins, and refreshes the board after mutations. Existing-task saves and drag moves apply an optimistic board snapshot and roll it back on rejected writes.

PostgreSQL RLS scopes every table to `auth.uid()`. Composite foreign keys enforce ownership across relationships. Task saves update assignments and labels in a single transaction. Board moves use midpoints and reindex transactionally if positions become too close. Activity triggers write snapshots atomically with changes. Dependency RPCs serialize writes per guest with a transaction advisory lock and use a recursive query to prevent new cycles. The frontend checks for the same cycles with a visited-set graph traversal.

Pulse ranks open tasks with no unfinished prerequisites. It adds priority points (high 30, normal 15, low 5), urgency points (overdue 40, today 30, 1–3 days 20, 4–7 days 10), 5 points per directly unblocked task up to 30, and 2 points per unique reachable unfinished downstream task up to 15. Earlier due date, creation time and task ID break ties. The view separately lists bottlenecks and deadline attention.

Momentum reads the last 14 local calendar days of RLS-protected task activity and counts transitions into and out of Done. Reordering, edits, and seeded example statuses contribute zero. When there are no qualifying transitions, Pulse explains how to start collecting data.

The demo uses a separate data adapter and storage namespace. Its realistic release tasks start with empty activity history. Demo writes never go to Supabase, and demo data cannot appear in the live guest board. The demo uses local browser storage and falls back to tab memory if storage is unavailable.

## Verification

```sh
npm run lint
npm run typecheck
npm test
npm run build
npx playwright install chromium
npm run e2e
```

The migration tests apply the SQL against embedded PostgreSQL with simulated Supabase roles. Chromium smoke tests use a controlled API fixture and save desktop and mobile screenshots to `test-results/`. Live verification requires a configured Supabase project. Check persistence and isolation across two independent anonymous browser sessions, then try adding opposite dependency edges concurrently within one guest workspace. Only one of those edge inserts should succeed.

## Deployment

Use `npm run build` and publish `dist` on the chosen static host. Set the same two public environment values in the host and rebuild. Verify persistence, guest isolation and anonymous sign-in in clean browsers. Configure bot protection and rate limits before making a demo public.

Optional focus mode and history replay are outside this implementation.
