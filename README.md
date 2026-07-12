# Buno Home Decor — Accounting & Order Management

Internal accounting and order management for Buno Home Decor. Built on **Payload 3** (Next 16 + React 19 + Postgres). The Payload admin panel *is* the app.

## Running it

```bash
docker compose up -d     # Postgres 18 on host port 5433
pnpm install
pnpm dev                 # http://localhost:3000
```

Open <http://localhost:3000> — it redirects to `/admin`.

**First run:** you'll get a **Create first user** screen. That account is automatically made an **admin**. After it exists, self-signup is permanently closed — new users are created from inside the panel by an admin.

## Roles

| Role | Can do |
| --- | --- |
| `admin` | Everything, including creating users and changing roles |
| `partner` | See all financials |
| `staff` | Enter orders and day-to-day data |

Only an admin can set a user's `role`. If anyone else tries, Payload **silently strips** the field — the request returns `200` but the role is unchanged. Check the database, not the HTTP status, when verifying this.

## Environment

Copy `.env.example` to `.env`. `DATABASE_URI` defaults to the Docker Postgres on **5433** (chosen so it can't collide with a local Postgres on 5432). To use a local Postgres instead:

```
DATABASE_URI=postgres://postgres:YOUR_PASSWORD@localhost:5432/accounting
```

## Two things that will bite you

**1. Regenerate the import map after adding any custom admin component.**

```bash
pnpm generate:importmap
```

Payload resolves custom components through `src/app/(payload)/admin/importMap.js`. If it's stale, the affected component silently renders **nothing** — no server error, just an empty area and a console warning. Commit the generated file. It runs automatically in dev, but CI must run it before `build`.

**2. Postgres 18 changed its Docker mount point.** The volume mounts at `/var/lib/postgresql`, *not* `/var/lib/postgresql/data` like PG ≤17 — the cluster now lives in a version-numbered subdirectory so `pg_upgrade` works. Mounting the old path makes the container crash-loop on boot.

## Migrations

Local dev uses `push: true` (schema auto-syncs). Production runs migrations explicitly. **Never mix the two against the same database.**

```bash
pnpm payload migrate:create <name>   # after a schema change; commit the SQL
pnpm ci                              # migrate + build (production)
```

## Scripts

| | |
| --- | --- |
| `pnpm dev` | Dev server |
| `pnpm build` | Production build |
| `pnpm generate:types` | Regenerate `src/payload-types.ts` |
| `pnpm generate:importmap` | Regenerate the admin import map |
| `pnpm generate:db-schema` | Typed Drizzle schema for raw SQL |
