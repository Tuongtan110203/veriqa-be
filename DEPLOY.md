# Deploying Veriqa on one server

> Built and run on one machine with Docker Desktop (13/12/2026): migrations, sign-up, sign-in across both names,
> a website check with Chromium, restart and backup. **Not tried yet:** real domains with a public certificate, real
> mail, R2 and AI keys.

## What you need

- A Linux server with Docker, 4 GB RAM or more (Chromium runs on it).
- Two DNS names on the same domain pointing at it, e.g. `app.example.com` and `api.example.com`.
- Both repositories cloned next to each other (`Veriqa-BE`, `Veriqa-FE`).

## Steps

```bash
cd Veriqa-BE/deploy
cp .env.example .env          # domains and a database password
cp ../.env.example api.env    # secrets of the API, see below
docker compose up -d --build
```

In `api.env` set at least:

| Key | Why |
|---|---|
| `AUTH_SECRET` | long random value; changing it later signs everyone out and makes stored secrets unreadable |
| `SMTP_*`, `MAIL_FROM` | sign-up codes and notifications |
| `GEMINI_API_KEY` / `ANTHROPIC_API_KEY` / `OPENAI_API_KEY` | AI features |
| `AI_MONTHLY_BUDGET_USD` | cap per workspace per month |
| `R2_*` | file storage; without them files stay in the `files` volume |
| `VISUAL_ALLOW_PRIVATE_HOSTS=false` | keep it: it stops users pointing the server's browser at your network |

`DATABASE_URL`, `APP_URL`, `CORS_ORIGIN`, `API_URL` and `PORT` are set by the compose file. Do not run `db:seed`
on a real server: it wipes the accounts.

## Update

```bash
git pull   # in both repositories
docker compose up -d --build
```

Migrations run before the API starts.

## Back up

```bash
docker compose exec db pg_dump -U veriqa veriqa > veriqa-$(date +%F).sql
```

Also back up the `files` volume (or the R2 bucket).

## Before inviting real users

- Fill in the legal entity and contact addresses in `Veriqa-FE/lib/legal.ts` and have the Terms and Privacy Policy reviewed.
- Exploring and visual checks open websites from your server, and run inside the API process. Give it its own machine
  before many people use them.
- Run one API instance only: background AI jobs and the check scheduler live in the process.
