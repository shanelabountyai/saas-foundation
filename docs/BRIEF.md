# saas-foundation in Brief

*Project write-up, 2026-12-11 (written 2026-12-12 by a scheduled run) for `main` at `c7a9e3b`, release `v1.7.0`. A template for Shane's own build-log projects, not a product with users and not a client engagement. Every claim cites the file, decision (D-) or pull request it rests on. Anything this run could not check says "not verified".*

## At a glance

| Question | Answer |
|---|---|
| **Who it's for** | Shane's own build-log projects. Each new project clones the template instead of rebuilding sign-in, orgs, roles and audit (`FOUNDATION_SPEC.md` intro, D-1, D-9). The last clone registry, `CLONES.md` at PR #29 (since removed from `main` in PR #33), lists 19 clones, all on `v1.7.0` except boxloop (on hold at `v1.2.1`). The template has no external users and no customers. |
| **What was decided** | It is a starter template with a shared git history, not a shared package: clones `git merge vX.Y.Z` to take fixes (D-1, D-7; `IMPLEMENTATION_PLAN.md` §3.1). Sign-in is a magic link plus TOTP, with no passwords and no Auth.js (D-4′). Security rules are executable invariants, INV-01 to INV-42 (`tests/invariants/`). Template-owned paths are never edited in a clone, and `foundation:drift` fails if they are (D-12, plan §3.2). Billing, notifications, SSO and API keys are deletable modules (D-3, D-24, D-28). Row-level security is opt-in (D-23). A `security:` release reaches every clone within 7 days (plan §3.3). |
| **What was left out** | Passwords, passkeys, Google/OAuth sign-in, SMS login, impersonation, file uploads, soft delete, Redis and subscription domain logic (spec §11). SAML and SCIM (D-25). A cookie banner: the template sets only strictly necessary cookies (D-20). A shared core package: the extraction planned "after clone #3" (D-7, plan §3.5) has not happened, and the repo records no decision to start it. The template itself is never deployed (plan §4). |
| **The complete journey** | Clone the repo, rename `origin` to `template`, check out a release tag, run `npm run new-project -- <name> <port>`, `db:setup` and `seed:demo`, and sign in at `/demo` (README Quickstart). The clone writes its own tables, routes and hooks in clone-owned files. When the template releases, the clone runs `foundation:status`, merges the tag, migrates and tests, and `foundation:drift` confirms core still matches (plan §3.3). The v1.6.x and v1.7.0 rollouts in `NEXT.md` are that loop run across every clone. |
| **Why someone comes back in week three** | Not designed for a visitor and not verified. A clone comes back when a release lands: 21 tags from `v1.0.0` (2026-09-25) to `v1.7.0` (2026-11-18), and each `security:` release carries the 7-day upgrade rule (`CHANGELOG.md`, plan §3.3). Nothing has been tagged since 2026-11-18. |
| **Design** | No visual design on purpose. `src/` has no stylesheet: the pages are unstyled semantic HTML plus one shared `ActionForm` (`src/core/ui/action-form.tsx`, D-15). Each clone brings its own design. The design that matters here is the code boundary: `src/core` never imports from `src/modules` or `src/app` (lint rule), and module code sits behind `// <module>` markers so it can be deleted (README, "Removing a module"). |

## What it is

A Next.js 16, Prisma 7 and PostgreSQL 17 template with the parts every multi-tenant app rebuilds: magic-link sign-in with TOTP, orgs and roles, one authorization path, an append-only audit log, share links and cron. Optional modules add Stripe billing, SMS notifications, OIDC SSO, and API keys with webhooks (README; `docs/v1.6.0-ADDENDUM.md` §1). Its safety rules are tests, and CI fails if one breaks (README).

## The problem it models

The spec's starting point: the portfolio's earlier apps each rebuilt auth and tenancy with different gaps. A security fix in one repo reached none of the others (`FOUNDATION_SPEC.md` §3, §10; D-5). The template answers both problems: one tested core, plus a release-and-merge path that carries a fix to every clone (`IMPLEMENTATION_PLAN.md` §3).

## What was built

| Release | What | Where it is proven |
|---|---|---|
| v1.0.0–v1.0.3 (2026-09-25 to 09-27) | Core, `billing` and `notifications` modules, `/demo`, clone tooling (`new-project`, `db:setup`, `foundation:drift`, `foundation:status`, `foundation:check-modules`), INV-01 to INV-28 | `NEXT.md` M8: 122 tests plus 10/10 e2e; acceptance run from a clean clone to a working `/demo` sign-in in about 10 s on a warm cache, against a limit of 30 minutes (not measured cold) |
| v1.1.0–v1.4.1 | Review fixes, a `scorekeeper` role (D-21), the `filterListedOrgs` clone hook (D-22), Next.js security patches | `CHANGELOG.md`; PRs #3, #4, #7, #10 |
| v1.5.0 (2026-11-04) | vitest 5 | PR #11 |
| v1.6.0 (2026-11-06) | Opt-in RLS, an `sso` module, an `apikeys` module with webhooks, an audit-log viewer, a security settings page, per-org data export, AI spend guards; INV-29 to INV-41 | PR #12; `docs/v1.6.0-ADDENDUM.md`; M13 gate in `NEXT.md`: RLS off 282 passed / 21 skipped, enforce 302 / 1, e2e 14/14 |
| v1.6.1–v1.6.6 (2026-11-07 to 11-17) | Rollout fallout and the 2026-11-17 audit's `security:` fixes | PRs #13, #15, #19, #21, #23, #24 |
| v1.7.0 (2026-11-18) | The rest of the audit (A-04, A-08, A-11, A-12, A-14, webhook address pinning, `AiHold` CHECK); INV-42 | PRs #26, #27; `CHANGELOG.md` 1.7.0: "every audit finding is fixed" |

The suite counts above are the ones `NEXT.md` records at each gate. The count on `main` today was **not verified** by this run, since it ran no tests. CI on `main` (`c7a9e3b`) passed all three jobs on 2026-12-08: `ci (off)`, `ci (enforce)` and `modules-removed` (run 48148245028).

## The decisions that shaped it

- **A template, not a package** (D-1, D-7). Clones keep their own code. Fixes arrive by `git merge` of a tag, so the shared history must survive, and GitHub's "Use this template" button is banned (README).
- **No passwords** (D-4′). This removes credential stuffing, the reset flow, lockout and breach checks. The accepted cost is that every sign-in goes through email.
- **Rules as tests.** INV-01 to INV-04 call every server action with generated input, and deliberately vulnerable controls prove the harness goes red (D-15; plan spike S2).
- **RLS opt-in, off by default** (D-23). 14 clones shared the core when RLS shipped, and forcing transaction-per-request on all of them was judged too costly; with RLS off, `withOrg` costs nothing (D-31).
- **Owner calls from the 2026-11-17 audit:** a credential does not outlive the right that made it. A member's API keys and webhook endpoints end with their membership or their demotion (`CHANGELOG.md` 1.7.0, A-04 and A-08).

## Status

- **Released:** `v1.7.0` (tag, `FOUNDATION_VERSION`). There are no GitHub Releases; the tags are the releases.
- **Deployed:** no. "The template itself is never deployed: CI proves it, and clones deploy" (plan §4). Clones that deploy are their own repos.
- **Open on `main`:** `NEXT.md`'s top entries are dated 2026-11-17 and still read "v1.7.0 PR open", although PRs #26 and #27 merged on 2026-11-18. PR #28 (v1.7.1) closed unmerged 30 seconds after it opened, and its items appear in 1.7.0's second half (#27). BACKLOG F-16 (a dev-only `minimatch` advisory) is still open.
- **Documents that disagree with the code** (recorded here, not fixed, because this run is write-up only): README links `CLONES.md`, which PR #33 removed. README still says INV-01 to INV-28, and that there is "no audit-log viewer and no `/o/[org]/settings/security` page", but the suite runs to INV-42 and v1.6.0 built both pages. BACKLOG F-01 and F-02 still read as unbuilt.

## What is next (from the repo, not new proposals)

- The D-7 package extraction stays unscheduled (plan §3.5).
- BACKLOG F-16 waits on a semver-major lint update.
- Remaining v1.7.0 caveat: SSO issuer fetches are not pinned (`CHANGELOG.md` 1.7.0).

Technical detail: `docs/WRITEUP.md`.
