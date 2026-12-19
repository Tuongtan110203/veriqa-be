<div align="center">

# Veriqa — Backend API

**AI-Powered QA Engineering Platform — Core API, Orchestration & Real-Time Engine**

[![NestJS](https://img.shields.io/badge/NestJS-11-E0234E?style=flat-square&logo=nestjs&logoColor=white)](https://nestjs.com/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.7-3178C6?style=flat-square&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-16-4169E1?style=flat-square&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Drizzle ORM](https://img.shields.io/badge/Drizzle-ORM-C5F74F?style=flat-square&logo=drizzle&logoColor=black)](https://orm.drizzle.team/)
[![Playwright](https://img.shields.io/badge/Playwright-Core-2EAD33?style=flat-square&logo=playwright&logoColor=white)](https://playwright.dev/)

[Frontend Repo](https://github.com/Tuongtan110203/veriqa-fe) · [Production API](https://221.121.1.229.sslip.io/health) · [Swagger Docs](http://localhost:4000/swagger)

</div>

---

## Overview

`veriqa-be` is the modular NestJS backend powering **Veriqa** — an end-to-end QA engineering platform combining test management, Playwright automation, AI-assisted test generation, failure clustering, visual regression, self-healing locators, PR impact analysis, autonomous AI exploration, and MCP server tooling.

### Core Capabilities

- **Auth, RBAC & Multi-Tenancy**: Cookie-based sessions, 6-digit email OTP verification, password reset, Google & Microsoft SSO, workspace roles (`owner > admin > member > viewer`), project-level roles, and workspace invitations.
- **Test Management**: Hierarchical suites, versioned test cases, shared steps, test plans, tags, CSV/Excel/PDF exports, and public shareable links.
- **Requirements & AI Generation**: PDF/DOCX/TXT/MD parsing, acceptance criteria extraction, risk analysis, traceability matrix, Notion import & sync, and streaming AI test case / scenario generation (Anthropic, OpenAI, Gemini).
- **Executions, Bugs & Realtime**: Test run orchestration, step-level evidence (screenshots, logs, videos), bug tracking, comments/attachments, and WebSocket (`ws`) live updates.
- **Autonomous & Quality Intelligence**:
  - **Failure Analysis**: Automated failure clustering, root-cause hypotheses, and remediation patches.
  - **Visual Regression**: Playwright screenshot capture + `pixelmatch` diffing, masks, and AI regression classification.
  - **Self-Healing**: Locator drift detection, candidate ranking, diff patches, and re-run verification.
  - **PR Impact Analysis**: GitHub webhook & OAuth integration to map changed files to impacted tests.
  - **AI Explorer**: Goal-driven autonomous browser exploration with findings & site mapping.
- **Integrations, MCP & Billing**: GitHub, Notion, Jira/Linear issue sync, Model Context Protocol (MCP) server + OAuth 2.0 grants, Cloudflare R2 / local evidence storage, and SePay bank-transfer billing.

---

## Tech Stack

| Layer | Technology |
|---|---|
| **Framework** | NestJS 11 (Express) · TypeScript 5.7 |
| **Database & ORM** | PostgreSQL 16 · Drizzle ORM (`database-first` SQL migrations) |
| **API Docs & Validation** | OpenAPI / Swagger (`/swagger`) · `class-validator` · Zod |
| **AI Providers** | Anthropic SDK · OpenAI · Google Gemini |
| **Browser & Visual Diff** | `playwright-core` · `pixelmatch` · `pngjs` |
| **Storage & Mail** | Cloudflare R2 (`@aws-sdk/client-s3`) · Nodemailer (SMTP) |
| **Realtime & Security** | WebSockets (`ws`) · `@nestjs/throttler` · `cookie-parser` |
| **Testing** | Jest · Supertest (E2E per module) |

---

## Project Structure

```text
veriqa-be/
├── .github/workflows/
│   └── deploy.yml              # CI (typecheck, build, test) → CD (SSH deploy to VPS)
├── db/
│   ├── migrations/             # Sequential SQL migrations (0000_foundation.sql → 0023_...)
│   └── seed/                   # Sample seed datasets
├── deploy/                     # Production deployment configs (Caddyfile, etc.)
├── scripts/
│   ├── migrate.ts              # Phase-based SQL migration runner
│   ├── pull.ts                 # Drizzle schema introspection
│   └── seed.ts                 # Database seeder
├── src/
│   ├── common/                 # Guards, decorators, filters, interceptors, helpers
│   ├── config/                 # Typed env configuration (AI, GitHub, SePay, R2, etc.)
│   ├── db/                     # Drizzle schema & database provider
│   └── modules/
│       ├── ai/                 # Multi-provider AI gateway, budgets & streaming
│       ├── analytics/          # Quality metrics, pass trends, coverage & exports
│       ├── api-tokens/         # Workspace API key management
│       ├── auth/               # Register, OTP verify, login, password reset, Google/MS SSO
│       ├── automation/         # Playwright script authoring & AI generation
│       ├── bugs/               # Bug tracker, comments & attachments
│       ├── executions/         # Test runs, results, GitHub CI & OAuth connections
│       ├── explorer/           # Autonomous AI Explorer sessions & findings
│       ├── failure-analysis/   # Failure clustering, hypotheses & fixes
│       ├── healing/            # Self-healing policies, events & locator candidates
│       ├── health/             # Healthcheck endpoint (/health)
│       ├── integrations/       # External issue trackers (Jira / Linear)
│       ├── mail/               # SMTP & console email delivery
│       ├── mcp/                # Model Context Protocol server & tools
│       ├── notifications/      # In-app notifications & preferences
│       ├── oauth/              # OAuth 2.0 server for MCP clients
│       ├── pr-impact/          # PR webhook & impacted test analysis
│       ├── profile/            # Current user profile & password management
│       ├── projects/           # Projects, environments, templates & starring
│       ├── realtime/           # WebSocket gateway
│       ├── requirements/       # Document ingestion, Notion sync & criteria
│       ├── security/           # Token hashing & encryption utilities
│       ├── storage/            # Cloudflare R2 & local disk file storage
│       ├── test-management/    # Suites, test cases, versions, shared steps & plans
│       ├── users/              # User repository & identity helpers
│       ├── visual/             # Visual baselines, snapshots, masks & schedules
│       └── workspaces/         # Workspaces, members, invitations & SePay billing
├── test/                       # E2E test suites (*.e2e-spec.ts)
├── Dockerfile
└── package.json
```

---

## Getting Started (Local Development)

### Prerequisites

- **Node.js** 22+
- **PostgreSQL** 16+
- **Playwright Chromium** (optional, required for visual regression / AI explorer): `npx playwright-core install chromium`

### Setup

```bash
# 1. Install dependencies
npm install

# 2. Configure environment variables
cp .env.example .env

# 3. Apply all database migrations
npm run db:migrate -- --phase 99

# 4. (Optional) Seed sample data
npm run db:seed

# 5. Start development server
npm run start:dev
```

- **API**: `http://localhost:4000`
- **Swagger UI**: `http://localhost:4000/swagger`
- **Health Check**: `http://localhost:4000/health`

---

## Environment Variables

See [`.env.example`](.env.example) for full documentation.

| Group | Variables |
|---|---|
| **Core** | `PORT`, `DATABASE_URL`, `CORS_ORIGIN`, `TRUST_PROXY`, `APP_URL`, `API_URL`, `AUTH_SECRET` |
| **Email (SMTP)** | `SMTP_HOST`, `SMTP_PORT`, `SMTP_SECURE`, `SMTP_USER`, `SMTP_PASS`, `MAIL_FROM` *(leave `SMTP_HOST` empty in dev to log emails to terminal)* |
| **AI Providers** | `ANTHROPIC_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`, `AI_MODEL`, `AI_LIGHT_MODEL`, `AI_MONTHLY_BUDGET_USD`, `AI_CASES_PER_CALL` |
| **Storage (R2 / Local)** | `R2_ACCOUNT_ID`, `R2_ACCESS_KEY_ID`, `R2_SECRET_ACCESS_KEY`, `R2_BUCKET`, `STORAGE_LOCAL_DIR` |
| **Visual / Browser** | `VISUAL_ALLOW_PRIVATE_HOSTS`, `VISUAL_BROWSER_CHANNEL`, `VISUAL_BROWSER_PATH` |
| **OAuth & Integrations** | `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `MICROSOFT_CLIENT_ID`, `MICROSOFT_CLIENT_SECRET`, `MICROSOFT_TENANT_ID`, `GITHUB_CLIENT_ID`, `GITHUB_CLIENT_SECRET`, `NOTION_CLIENT_ID`, `NOTION_CLIENT_SECRET` |
| **Billing (SePay)** | `SEPAY_BANK_CODE`, `SEPAY_BANK_ACCOUNT`, `SEPAY_ACCOUNT_NAME`, `SEPAY_WEBHOOK_API_KEY`, `SEPAY_API_TOKEN` |

---

## Scripts

| Command | Description |
|---|---|
| `npm run start:dev` | Start NestJS in watch mode (`http://localhost:4000`) |
| `npm run build` | Compile TypeScript to `dist/` |
| `npm run start:prod` | Run compiled production build (`node dist/main`) |
| `npm run db:migrate -- --phase 99` | Apply all pending SQL migrations |
| `npm run db:status` | Check applied and pending migrations |
| `npm run db:seed` | Seed sample workspaces, users, and projects |
| `npm test` | Run Jest unit tests |
| `npm run test:e2e` | Run E2E suites against `veriqa_test` (`.env.test`) |
| `npm run lint` | Lint and auto-fix with ESLint |

---

## CI/CD & Deployment

- **Pipeline**: [`.github/workflows/deploy.yml`](.github/workflows/deploy.yml)
  - **CI (`ci` job)**: Runs on every `push` and `pull_request` to `main` (`npm ci` → `npx tsc --noEmit` → `npm run build` → `npm test -- --passWithNoTests`).
  - **CD (`deploy` job)**: On `main` push after CI passes, SSHs into the production VPS (`221.121.1.229`), pulls latest code, builds, runs `npm run db:migrate -- --phase 99`, and restarts `pm2` (`veriqa-be`) behind **Caddy** HTTPS.
- See [`DEPLOY.md`](DEPLOY.md) for manual VPS / Docker setup details.
