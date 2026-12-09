# UniTrack

A departmental inventory and asset tracking MVP built with React, TypeScript, FastAPI, SQLAlchemy and PostgreSQL-compatible storage. The default local database is SQLite; PostgreSQL is supported by changing `DATABASE_URL`.

## Included in this MVP

- JWT sign-in, Argon2 password hashing and role-based API permissions.
- Department-scoped assets, stock records, requests and activity history.
- Asset registration, search and status/assignment updates through the API.
- Inventory receipts, stock adjustments and transaction records.
- Asset, inventory, maintenance and return request workflows with approval checks.
- Live dashboard metrics, status/category charts and recent activity.
- Department and user administration endpoints for super administrators.
- Alembic migration setup and API tests.

Password reset, refresh/revocation of JWT sessions, document uploads, QR code labels, scheduled maintenance plans, downloadable CSV/PDF reports and full user-management screens are not part of this first implementation milestone.

## Run locally

Requirements: Node.js 20.19+ (or 22.12+) and Python 3.12+.

### Backend

```powershell
cd backend
py -3.12 -m venv ..\.venv
..\.venv\Scripts\python.exe -m pip install -r requirements.lock
Copy-Item .env.example .env
```

Set a unique `JWT_SECRET_KEY` (at least 32 characters for production), and set `SEED_ADMIN_PASSWORD` to a password of at least 12 characters in `backend\.env`. Then run:

```powershell
..\.venv\Scripts\python.exe -m app.seed
..\.venv\Scripts\python.exe -m uvicorn app.main:app --reload
```

The local API is at `http://localhost:8000`; interactive API documentation is at `http://localhost:8000/docs`. `AUTO_CREATE_SCHEMA=true` is for local development. For managed deployments, set it to `false` and apply schema changes with Alembic:

```powershell
..\.venv\Scripts\alembic.exe upgrade head
```

For PostgreSQL, set a SQLAlchemy URL such as `postgresql+psycopg://user:password@localhost:5432/unitrack` in `backend\.env`.

### Frontend

In another terminal, from the project root:

```powershell
npm install
npm run dev
```

The frontend defaults to `http://localhost:8000/api`. Set `VITE_API_URL` in a local `.env` file to override the API base URL.

## Seed data and accounts

`python -m app.seed` creates an `Administration` department, starter categories and locations, and a super administrator using the `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` values from the environment. The seed operation is safe to rerun and does not reset an existing password. Do not use the example settings or local SQLite database for production.

The available roles are `super_admin`, `departmental_admin`, `inventory_officer`, `staff_member` and `auditor`. The API enforces write roles independently of the frontend controls. Non-super administrators are restricted to their department. Create departments with the super-admin `POST /api/departments` endpoint and create departmental users with `POST /api/users`.

## Development checks

```powershell
npm run build
npm run lint
.\.venv\Scripts\python.exe -m pytest
```

## Dependency versions

Exact JavaScript dependency versions are captured in `package-lock.json`; the full resolved Python environment is captured in `backend/requirements.lock` and the direct backend dependencies are listed in `backend/requirements.txt`. The initial baseline includes React 19.3.1, TypeScript 7.0.2, Vite 8.4.2, Tailwind CSS 4.3.5, FastAPI 0.135.1, SQLAlchemy 2.0.48 and Alembic 1.18.4. Run `npm ls --depth=0` and `python -m pip freeze` to inspect installed versions.

## Deployment notes

Before exposing this MVP publicly, configure HTTPS, a strong secret, production CORS origins, PostgreSQL backups and migrations, rate-limited login, monitoring and an operational token-revocation strategy. JWTs are held by the browser client and are short-lived; use a hardened deployment architecture and review the threat model before production use.
