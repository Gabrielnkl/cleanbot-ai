# CleanBot AI

An incremental learning project for an autonomous vacuum simulator and LLM agent. The repository has a TypeScript monorepo foundation, deterministic simulation, A* navigation, and a custom Responses API agent loop.

## Stack

- React, TypeScript, Vite, and a starter dashboard
- Node.js, TypeScript, Fastify, and WebSocket endpoint
- Deterministic TypeScript simulation and A* pathfinding/navigation
- OpenAI official TypeScript SDK with the Responses API and strict function tools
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

Open <http://127.0.0.1:5173>. The API listens on <http://127.0.0.1:3001>; check `GET /health`. The agent endpoint is `POST /api/agent/chat`. The API key is read only by the API process; the web app does not receive it. Without a configured key, the server starts normally and the agent endpoint returns `503 agent_not_configured`.

Set `OPENAI_API_KEY` in the server-side `.env` file. `OPENAI_MODEL` defaults to `gpt-5.4-mini` and can be changed without editing source code.

Example request:

```sh
curl -X POST http://127.0.0.1:3001/api/agent/chat \
  -H 'content-type: application/json' \
  -d '{"instruction":"How much battery do you have?"}'
```

## Database

Drizzle table definitions are in `apps/api/src/database/schema.ts`. Generate a migration with `npm run db:generate`, then apply it with `npm run db:migrate`. SQLite files are kept under `apps/api/data` when using the example URL; the database client creates the directory as needed.

## Checks

```sh
npm run typecheck
npm test
npm run build
```

All automated tests use a mocked Responses client and need no OpenAI key or network access.

## M4 agent architecture

`POST /api/agent/chat` validates the instruction with the shared Zod schema, then sends it to the API's custom agent loop. The loop adds a current robot observation, exposes six strict function tools, validates every returned argument with Zod, executes tools sequentially through the TypeScript registry, and sends JSON tool outputs back with `previous_response_id` until the model returns text. The loop stops after six model iterations, twelve tool calls, or three invalid argument payloads. Each SDK request has a 20 second timeout and automatic retries are disabled.

The tools are `get_robot_status`, `get_house_map`, `navigate_to`, `clean_current_room`, `pause_robot`, and `return_to_dock`. Navigation uses the M3 pathfinder and `advanceNavigation`; cleaning and movement use the M2 simulator actions. The model cannot set a robot position directly, edit environment cells, change battery/statistics, or bypass simulator validation. Tool calls are non-parallel so physical actions are serialized. Runtime state is in memory and resets when the API restarts.

The endpoint uses a simple request/response lifecycle without streaming. A navigation or current-room cleaning tool runs to completion within that request, yielding between simulation ticks. A concurrent pause tool request can pause at a tick boundary. Persistent sessions, UI controls, and autonomous planning are later milestones.

## Architecture decisions

- `apps/web`, `apps/api`, and `packages/shared` are npm workspaces, keeping the UI, server, and shared contracts separate while allowing a single install and root commands.
- The server owns the API and authoritative simulator state. The browser only displays state and sends user intents.
- SQLite is wired through Drizzle, but live simulator state stays out of the database. The initial schema covers rooms, sessions, events, memory, and preferences.
- OpenAI credentials remain server-side and are never passed to the frontend.

## Roadmap

M1 foundation ✓ → M2 deterministic simulation ✓ → M3 navigation ✓ → M4 OpenAI agent ✓ → M5 autonomous behavior → M6 real-time dashboard → M7 persistent memory → M8 portfolio polish.
