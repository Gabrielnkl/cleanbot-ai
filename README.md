# CleanBot AI

An incremental learning project for an autonomous vacuum simulator and LLM agent. This repository currently contains **M1: project foundation** only.

## Stack

- React, TypeScript, Vite, and a starter dashboard
- Node.js, TypeScript, Fastify, and WebSocket endpoint
- SQLite with better-sqlite3 and Drizzle ORM schema
- Zod for shared runtime validation

## Requirements

- Node.js 22 or newer
- npm 10 or newer

## Run locally

```sh
cp .env.example .env
npm install
npm run dev
```

Open <http://127.0.0.1:5173>. The API listens on <http://127.0.0.1:3001>; check `GET /health`. A WebSocket connection is available at `ws://127.0.0.1:3001/ws` and sends a connection event. No API key is needed for M1.

## Database

Drizzle table definitions are in `apps/api/src/database/schema.ts`. Generate a migration with `npm run db:generate`, then apply it with `npm run db:migrate`. SQLite files are kept under `apps/api/data` when using the example URL; the directory is created as needed in a later database setup step.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

## M1 architecture decisions

- `apps/web`, `apps/api`, and `packages/shared` are npm workspaces, keeping the UI, server, and shared contracts separate while allowing a single install and root commands.
- The server owns the API and will own authoritative simulator state. The browser only displays state and sends user intents.
- SQLite is wired through Drizzle, but live simulator state stays out of the database. The initial schema covers rooms, sessions, events, memory, and preferences.
- OpenAI credentials are intentionally not needed until M4. When introduced, they will remain server-side.

## Roadmap

M1 foundation → M2 deterministic simulation → M3 navigation → M4 OpenAI agent → M5 autonomous behavior → M6 real-time dashboard → M7 persistent memory → M8 portfolio polish.
