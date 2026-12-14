# SSA Acceleration

Single Subject Acceleration (SSA) request intake and review for Wake County Public School System.

Parents submit requests through Google Forms; a Google Apps Script forwards each response to a
secret-guarded webhook. SSA staff and school staff review the resulting submissions, record
qualification and parent permission, and track outcomes across school years.

> **Status:** Phase 0 complete — API, SPA shell, migrations, school seed, and CI. See
> [docs/plans/implementation-plan.md](docs/plans/implementation-plan.md) for what comes next.

## Documentation

| Document | What it covers |
|---|---|
| [docs/plans/application-idea.md](docs/plans/application-idea.md) | Original requirements |
| [docs/plans/implementation-plan.md](docs/plans/implementation-plan.md) | Architecture, data model, API, business rules, phased delivery |
| [docs/plans/webhook.md](docs/plans/webhook.md) | Google Forms webhook design |
| [docs/plans/webhook-log.md](docs/plans/webhook-log.md) | Webhook log and replay design |
| [docs/scripts/README.md](docs/scripts/README.md) | Google Forms → API Apps Script setup and field mapping |
| [docs/plans/multiple-webhooks.md](docs/plans/multiple-webhooks.md) | Plan: test + production Student ID webhooks with active toggles |
| [docs/data/wcpss-schools.csv](docs/data/wcpss-schools.csv) | Canonical WCPSS school list snapshot |

## Screens

Static HTML mockups live in [docs/mockups](docs/mockups) (open any file in a browser).
Rendered screenshots are in [docs/images/screenshots](docs/images/screenshots).

| Screen | Preview |
|---|---|
| Submissions (SSA staff) | [01-submissions.png](docs/images/screenshots/01-submissions.png) |
| Submission detail | [12-submission-detail.png](docs/images/screenshots/12-submission-detail.png) |
| Submissions (school staff) | [09-submissions-school-staff.png](docs/images/screenshots/09-submissions-school-staff.png) |
| School staff review | [14-school-staff-review.png](docs/images/screenshots/14-school-staff-review.png) |
| Collapsed sidebar | [13-sidebar-collapsed.png](docs/images/screenshots/13-sidebar-collapsed.png) |
| Reports | [02-reports.png](docs/images/screenshots/02-reports.png) |
| Webhook log | [03-webhook-log.png](docs/images/screenshots/03-webhook-log.png) |
| Settings | [04-settings.png](docs/images/screenshots/04-settings.png) |
| Approvals | [07-approvals.png](docs/images/screenshots/07-approvals.png) |
| Add submission | [08-add-submission.png](docs/images/screenshots/08-add-submission.png) |
| School matching | [11-school-matching.png](docs/images/screenshots/11-school-matching.png) |
| Audit trail | [10-audit-trail.png](docs/images/screenshots/10-audit-trail.png) |
| Sign in | [05-signin.png](docs/images/screenshots/05-signin.png) |
| Request access | [06-register.png](docs/images/screenshots/06-register.png) |

## Data

[docs/data/wcpss-schools.csv](docs/data/wcpss-schools.csv) — snapshot of the 202 current WCPSS
schools taken from the district ArcGIS feed (name, short name, grade span, calendar, Track 4 flag).

## Continuous integration

`.github/workflows/ci.yml` runs on every push and pull request. Until application code exists it
checks repository hygiene: no committed `.env`, no literal secret in the env template, the school
snapshot is intact, and every mockup asset and documentation link resolves.

## Local setup

Requirements: Node.js 20.11+ (22 recommended) and npm 10+.

```bash
npm install            # installs both workspaces (client, server)
cp .env.example .env   # then fill in the values
npm run dev            # API on :4000, SPA on :5173 (proxies /api)
```

**Sign in for the first time:** the API creates the bootstrap administrator from
`BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` on first boot (only when no active admin
exists). The template ships with `admin@ssa.local` / `localdev@12345!` for local development —
set different values per App Service slot.

**No email is sent in v1.** Registration returns the verification link in the API response and
shows it on screen, so you can confirm an address without a mail server.

| Command | What it does |
|---|---|
| `npm run dev` | API (tsx watch) + Vite dev server together |
| `npm run build` | Compiles the server and builds the SPA into `client/dist` |
| `npm start` | Runs the built API; in `NODE_ENV=production` it also serves the SPA |
| `npm test` | Vitest (server) and client tests |
| `npm run lint` / `npm run typecheck` | ESLint 9 and `tsc` for both workspaces |
| `npm run migrate` | Applies `server/migrations/*.sql`, recording each in `dbo.schema_migrations` |
| `npm run seed:schools` | Upserts the school snapshot (never deletes; manual rows preserved) |
| `npm run seed:demo` | Loads 20 sample Apex Elementary submissions for local UI work (skips if already present) |
| `npm run refresh:schools` | Diffs the live ArcGIS feed against the database — report only |

API endpoints available today: `GET /health`, `GET /api/openapi.json`, and Swagger UI at
`/api/docs`. Staff sign-in, registration, approvals, per-year submission windows, settings,
the audit trail, submissions (list/detail/review/comments/CSV export), school matching, and
the Google Forms intake webhook are live. The SPA has the dashboard, the submissions grid with
its review drawer, add-submission, approvals, and settings screens.

In Azure, set the same keys as App Service settings per slot (`staging` → test database,
`production` → production database), using Key Vault references for secrets.

## Design system

[docs/css/wcpss.css](docs/css/wcpss.css) — navy `#165788`, orange `#df6d1c`, Open Sans / Roboto Mono,
4px control radius, orange top rule. Every screen uses it.
