# Project Agent Guidelines

## Required Skills Usage
- Always check the available skills list before starting a task.
- If a skill matches the current task (e.g., `screenshot-capture`, `run-workflow`, `agy-customizations`, `conversations`, `antigravity-guide`), **read its `SKILL.md` first** and follow its instructions.

## Project Conventions (`docytrack-hei`)
- **Framework:** Next.js 14 (App Router), React 18, TypeScript, Tailwind CSS, Radix UI (`src/components/ui/`).
- **Data Layer:** Supports both Local Mode (`NEXT_PUBLIC_LOCAL_MODE=true` via `src/lib/supabase/localClient.ts` + `src/lib/supabase/mockData.ts`) and Supabase (`src/lib/supabase/client.ts`). Keep both working when adding or modifying tables/queries.
- **UI & Mobile:** Ensure dialogs, tables, and forms are responsive on mobile viewports (avoid edge-to-edge full-screen modals when a centered modal with margin is appropriate).
- **Hooks:** Never place React hooks (`useEffect`, `useState`, etc.) after conditional early returns.
