# AGENTS.md

## Vibe & Philosophy

This is a **lighthearted game for a group of friends and family** doing a silly weekly *På Spåret* guessing challenge. It is not an enterprise or high-security app, and we are happy to take pragmatic shortcuts.

- **Keep it simple.** Favor the smallest, easiest change that gets the job done.
- **UI/client-side shortcuts are fine.** For a trusted group of friends, gentle UI guards, honor-system behavior, or client-side checks are usually plenty. Don't over-engineer anti-cheat measures, tamper resistance, or exhaustive edge-case hardening.
- **Avoid database migrations when possible.** Because migrations have to be manually applied in the Supabase SQL editor, prefer changes that don't require schema/RPC changes. Don't add DB-level locks, extra settings tables, or strict enforcement migrations for features where a simple frontend/config shortcut works. If a feature really *does* need a migration, keep it minimal and note clearly that it must be run manually in Supabase.

## Stack

- Static PWA (no build step) in `public/`, hosted on Vercel.
- Supabase Postgres backend called via RPC functions using the publishable key (see `supabase/migrations/` and `README.md`).
- User-facing copy is in Swedish.
