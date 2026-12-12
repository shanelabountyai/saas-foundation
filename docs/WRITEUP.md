# saas-foundation: technical write-up

*Written 2026-12-12 by a scheduled run, for `main` at `c7a9e3b` (release `v1.7.0`). The template for Shane's build-log projects; it has no users of its own and is never deployed (`IMPLEMENTATION_PLAN.md` §4). Every claim cites a decision in `FOUNDATION_SPEC.md` §0 (D-1 to D-22, D-32) or `docs/v1.6.0-ADDENDUM.md` §0 (D-23 to D-31), a file or a PR. Test counts are those recorded in `NEXT.md` at each gate. This run ran no tests.*

## 1. Shape of the system

| Layer | Where | Rule |
|---|---|---|
| Core | `src/core/` (env, clock, db, auth, tenancy, authz, audit, tokens, email, share, cron, ai, net, demo-gate, ui) | template-owned; never imports from `src/modules` or `src/app` (ESLint core-boundary rule, README "Layout") |
| Modules | `src/modules/{billing,notifications,sso,apikeys}` and one `.prisma` file each | template-owned and deletable; lines elsewhere marked `// <module>` go with them (README, "Removing a module") |
| Security routes | login, demo, onboarding, account, org settings, `/s/[token]`, `/api/{health,cron,webhooks/stripe}`, `src/proxy.ts` | template-owned thin calls into core (D-12, plan §3.2) |
| Clone-owned seams | `src/app/cron-jobs.ts`, `org-hooks.ts`, `export-hooks.ts`, `modules.ts`, `required-modules.ts`, `tests/fixtures/app.ts` | where a clone plugs in without touching core (D-19c, D-22; CHANGELOG 1.6.x–1.7.0) |
| Invariants | `tests/invariants/` (28 files, INV-01 to INV-42) plus `controls/` and `harness.ts` | the security rules as tests; CI fails if one breaks |
| Clone tooling | `scripts/new-project.ts`, `db:setup`, `foundation:drift`, `foundation:status`, `foundation:check-modules`, `rls:policies` | the sync model in plan §3 |
| Spikes | `spikes/s1`–`s4` | questions answered before building (spec §0 S1–S3; kickoff S4a–S4c) |

Stack: Next.js 16, Prisma 7 with `@prisma/adapter-pg` (D-2′), PostgreSQL 17, vitest, Playwright. Template development runs on port 4100 (`dev:template`), and a clone's port is set by `new-project` (spec §9).

## 2. The hard problems and how they were solved

### 2.1 Getting a fix to every clone

Clones are git descendants of the template. `origin` is renamed `template`, and a clone takes a fix with `git merge vX.Y.Z` (plan §3.1, §3.3). That stays clean only if clones never edit template-owned paths, so `foundation:drift` diffs those paths against `FOUNDATION_VERSION` in each clone's CI. It ignores added lines marked `// app` or `// <module>` (D-13, D-19d). An urgent local patch is excused in `FOUNDATION_PATCHES.md` by a hash of the diff itself, so any later edit to that path fails drift again (plan §3.2). Spike S3 proved that a template migration with an earlier timestamp, merged after a later clone migration, still applies and replays cleanly (spec §0, S3 ✔).

### 2.2 Modules you can delete

Each module owns its schema file and migrations (D-14d). `foundation:check-modules` deletes every module in a scratch copy and requires validate, typecheck, the module-tooling unit tests, build and drift to pass. CI runs it as the `modules-removed` job (D-19e, README). Clones that removed modules found three template bugs this check had not caught: RLS migrations that assumed `BillingAccount` existed (F-09), an unmarked cross-org entry (F-10), and a guard test that asserted every module was present (F-17, F-18). Each was fixed upstream (`BACKLOG.md`; v1.6.1–v1.6.3).

### 2.3 Security rules as executable invariants

INV-01 to INV-04 discover every `'use server'` export, build valid input from each action's zod schema, and check that an anonymous or cross-org caller is refused and the database is unchanged. Deliberately vulnerable controls prove the harness goes red (spike S2, D-15b). Later invariants cover RLS (INV-29–33), export (INV-34), SSO (INV-35–38), AI spend (INV-39), API keys and webhooks (INV-40–41), and "every model is org-scoped or named global" (INV-42, `CHANGELOG.md` 1.7.0). `NEXT.md` records each milestone's new invariants as mutation-checked red (for example M4: 7 mutations).

### 2.4 Auth without passwords

Magic link plus TOTP, with TOTP required for owner and admin (D-4′). Link requests and redemption are route handlers with a same-origin check, a pending TOTP secret waits sealed in an httpOnly cookie, and recovery codes are HMAC-keyed (D-14). A browser test found something the unit tests missed: the recovery codes were never shown after TOTP confirmation (D-15h).

### 2.5 Opt-in row-level security

`withOrg` and `asSystem` sit over two Prisma clients. `rls:policies` generates one policy per org-owned table, and `RLS_MODE=enforce` turns RLS on per clone (D-23; addendum §2). With RLS off, `withOrg` skips `set_config` (D-31), because spike S4c measured it at 4 round trips. The template's CI always runs both legs. A clone runs the enforce leg only when it sets `RLS_ENFORCE=1` (`.github/workflows/ci.yml`). v1.6.0's claim that "merge and set nothing behaves as 1.5.0" held only for a role with `BYPASSRLS`. Quorum found that, and v1.6.2 corrected it (F-12).

### 2.6 Time zones in the database

`@prisma/adapter-pg` sent a `Date` with no offset, and Postgres read it in the session zone, so writes landed 5–6 hours off against `now()`. The fix forces `timezone=UTC` on the connection, and CI's Postgres runs under `TZ=America/Chicago` so the guard test can go red (D-17g, `ci.yml`).

## 3. Testing and gates

| Gate | Result | Source |
|---|---|---|
| CI on `main` | `c7a9e3b`: `ci (off)`, `ci (enforce)`, `modules-removed` all success, 2026-12-08 | run 48148245028 |
| v1.0.0 | 122 tests plus 10/10 e2e; clean-clone acceptance about 10 s on a warm cache (limit 30 min, cold not measured) | `NEXT.md` (M8) |
| v1.6.0 M13 | RLS off 282 passed / 21 skipped; enforce 302 / 1; e2e enforce 14/14; check-modules passes with all four modules removed | `NEXT.md` |
| v1.6.1 scorecard row | 286 passed / 21 skipped | `NEXT.md` (2026-11-09) |
| CI steps | lint, typecheck, `prisma migrate deploy`, vitest; matrix off and enforce; Postgres 17 under `TZ=America/Chicago` | `.github/workflows/ci.yml` |

The suite size on `main` today is **not verified**. The last count in `NEXT.md` predates v1.6.4–v1.7.0, and the 1.7.1 numbers in PR #28's body belong to a branch that never merged.

## 4. What broke, and what it taught

- **The README's own quickstart failed** in the acceptance run (`git checkout -b main` in a fresh clone). Pushed tags are never moved, so the fix shipped as `v1.0.1` (`NEXT.md` M8).
- **Each clone rollout found template bugs** the template's own CI could not see: a name collision on `Org.events` (F-06), e2e specs that assumed the template's seed (F-08), migrations and tests that assumed every module was present (F-09, F-17, F-18), a hard-coded CI database name (F-14) (`BACKLOG.md`).
- **A version number was reused.** v1.5.0 was planned as RLS/SSO, but the tag went to vitest 5 first. The release was renumbered v1.6.0, and the old kickoff files now just point onward (`docs/v1.5.0-*.md`).
- **The 2026-11-17 audit** looked past the invariants and found gaps beyond them. Its fixes shipped as v1.6.4–v1.7.0 (PRs #20–#27; `CHANGELOG.md`).

## 5. Limits and not verified

- **Never deployed** (plan §4). Production behaviour is each clone's to prove. The 1.7.0 migration that backfills webhook creators was "not verified against Neon's owner role" (`CHANGELOG.md` 1.7.0).
- **Not pinned:** SSO issuer fetches (`CHANGELOG.md` 1.7.0).
- **Success measure** (spec §13: the first clone reaches its first domain feature within a day, with zero auth code): not recorded in this repo; not verified.
- **Docs that lag the code** (not edited by this run): README's `CLONES.md` link (file removed in PR #33), "INV-01 to INV-28", and "no audit-log viewer / security page"; BACKLOG F-01 and F-02; `NEXT.md` top entries dated before v1.7.0 merged.
- **Not verified in this run:** the current test count; each clone's version on its own `main` since `CLONES.md` was removed; why PR #28 closed (no comment on it).

## 6. Sources

`README.md` · `NEXT.md` · `FOUNDATION_SPEC.md` (§0, §9, §11–§13) · `IMPLEMENTATION_PLAN.md` · `BACKLOG.md` · `CHANGELOG.md` · `docs/v1.6.0-KICKOFF.md` · `docs/v1.6.0-ADDENDUM.md` · `docs/v1.5.0-*.md` · `.github/workflows/ci.yml` · `vercel.json` · `tests/invariants/` · `CLONES.md` at `f9fd0a5` (PR #29) · PRs #1–#33 · tags `v1.0.0`–`v1.7.0`.
