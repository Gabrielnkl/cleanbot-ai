# CleanBot AI

CleanBot AI is a simulated autonomous vacuum robot controlled through a live dashboard and a natural-language agent. It demonstrates how to connect an LLM to a deterministic environment without giving the model direct control of movement or robot state.

The project addresses a practical agent-engineering problem: translating an ambiguous instruction such as “clean the house” into observable, bounded actions while preserving safety, explainability, and a source of truth outside the model.

> This is a grid-based simulator. It does not control physical vacuum hardware.

## What it demonstrates

- OpenAI Responses API function calling through the official TypeScript SDK.
- Strict Zod validation and an explicit tool registry.
- A deterministic simulator, A* navigation, battery reserve checks, and bounded task execution.
- A React dashboard that renders authoritative backend state on Canvas and receives versioned WebSocket events.
- SQLite persistence for tasks, cleaning sessions, event history, house configuration, and structured memory.
- Conservative restart handling: unfinished tasks are recorded as interrupted and are never automatically resumed.

## Technology

React, TypeScript, Vite, HTML Canvas, Node.js, Fastify, WebSockets, OpenAI TypeScript SDK, Responses API, Zod, SQLite, better-sqlite3, Drizzle ORM, and Vitest.

## Architecture

```mermaid
flowchart LR
  User[User] --> Web[React dashboard]
  Web -->|HTTP intents| API[Fastify API]
  Web <-->|versioned snapshots and events| WS[WebSocket endpoint]
  WS --- API
  API --> Agent[Responses API agent loop]
  Agent -->|validated high-level tools| Registry[Zod tool registry]
  Registry --> Tasks[Autonomous task service]
  Registry --> Runtime[Robot runtime]
  Tasks --> Runtime
  Runtime --> Navigation[A* navigation]
  Navigation --> Simulator[Deterministic simulator]
  API --> Persistence[Persistence repository]
  Tasks -->|validated checkpoints| Persistence
  Persistence --> SQLite[(SQLite via Drizzle)]
```

The LLM interprets instructions and requests high-level actions. Deterministic TypeScript components control navigation, movement, cleaning, battery constraints, task limits, collision handling, and simulator state. The model cannot set coordinates or mutate robot state directly. The backend is authoritative; the browser only renders snapshots and submits user intents.

### Agent tool-calling lifecycle

```mermaid
sequenceDiagram
  participant U as User
  participant A as Fastify API
  participant L as Agent loop
  participant M as OpenAI Responses API
  participant T as Validated tool registry
  participant S as Simulator/task service
  U->>A: Natural-language instruction
  A->>L: Validated instruction + current observation
  L->>M: Instruction and strict function schemas
  M-->>L: Function call or final response
  L->>T: Validate tool name and arguments
  T->>S: Execute controlled high-level operation
  S-->>T: Structured result
  T-->>L: Function output
  L->>M: Continue with tool output
  M-->>L: Final explanation
  L-->>A: Reply and tool-call records
  A-->>U: Structured response
```

### Autonomous task lifecycle

```mermaid
flowchart TD
  Start[Create task] --> Observe[Observe simulator]
  Observe --> Choose[Select reachable dirty objective]
  Choose --> Feasible{Can clean and reserve dock return?}
  Feasible -->|No, needs charge| Dock[Navigate to dock and charge]
  Dock --> Observe
  Feasible -->|No safe route| Blocked[Stop as blocked]
  Feasible -->|Yes| Navigate[Navigate one validated tick at a time]
  Navigate --> Clean[Clean through simulator]
  Clean --> Boundary{Pause, cancel, or failure?}
  Boundary -->|Continue| Observe
  Boundary -->|Pause/cancel| Stop[Persist safe boundary]
  Observe -->|No dirt remains| Return[Return to dock]
  Return --> Complete[Complete and persist session]
```

### Component responsibilities

- `apps/web`: dashboard presentation, Canvas rendering, API calls, and WebSocket reconnect/snapshot handling. It does not simulate robot movement.
- `apps/api/src/agent`: OpenAI Responses API loop and validated high-level tools.
- `apps/api/src/tasks`: deterministic task lifecycle, objective selection, battery estimates, and bounded execution.
- `apps/api/src/navigation`: A* pathfinding and navigation execution.
- `apps/api/src/simulator`: environment, robot state, movement, collision checks, cleaning, and charging.
- `apps/api/src/database`: Drizzle schema/migrations and repository operations, separate from simulator logic.
- `packages/shared`: Zod contracts shared across the API and web app.

## Local setup

Requirements: Node.js 22+ and npm 10+.

```sh
git clone https://github.com/Gabrielnkl/cleanbot-ai.git
cd cleanbot-ai
npm ci
cp .env.example .env
npm run db:migrate
npm run dev
```

Open <http://127.0.0.1:5173>. The API listens on <http://127.0.0.1:3001>; `GET /health` checks that it is available. The API runs migrations at startup as well, so the explicit migration command is useful for verifying or initializing the database separately.

`.env.example` contains placeholders only. Set `OPENAI_API_KEY` in the API environment to enable live agent requests. `OPENAI_MODEL` defaults to `gpt-5.4-mini`; leave the key blank to run the simulator, task API, dashboard, and tests without making model calls. The key is never sent to the frontend. `DATABASE_URL` defaults to `file:./data/cleanbot.sqlite` under `apps/api`.

To use another web-to-API origin, set `VITE_API_URL` in `apps/web/.env` based on `apps/web/.env.example` before starting Vite.

## Docker Compose

Docker Compose runs the API and web app. SQLite is embedded in the API and stored in a named volume; a separate database service is unnecessary.

```sh
cp .env.example .env
# Optionally add OPENAI_API_KEY to .env for live model calls.
docker compose up --build
```

Open <http://localhost:5173> and check <http://localhost:3001/health>. The API applies migrations on startup. Data remains in the `cleanbot-data` volume across container restarts. `VITE_API_URL` is embedded into the frontend at image build time; use `VITE_API_URL=http://localhost:3001` for a browser on the same machine.

## Demo walkthrough

1. Start the app using the local or Compose instructions above.
2. In the dashboard, inspect the initial rooms, dirty cells, robot position, and battery.
3. With `OPENAI_API_KEY` configured, send “Clean the entire house and return to the charging station.” in chat. The response includes the task tool result; the map and task panel show backend progress.
4. Alternatively, start the deterministic scenario without an API key:

   ```sh
   curl -X POST http://127.0.0.1:3001/api/tasks \
     -H 'content-type: application/json' \
     -d '{"kind":"clean_house_and_return"}'
   ```

5. Watch navigation, cleaning, task phase, and battery updates in the dashboard. Use Pause/Resume/Cancel to exercise safe task controls.
6. Open Cleaning history to review the persisted session. Restart the API to verify the house configuration and history remain. Any unfinished task is marked interrupted; it is not automatically resumed.

Agent requests use the OpenAI API and may incur account charges. Automated tests use mocked Responses API output and do not require a key or network access.

### Screenshots

Screenshots are intentionally not checked in until captured from a real running build. To create portfolio screenshots, start the app with a clean database, open the dashboard, capture the idle map, then capture a second image while a task is active. Store genuine captures under `docs/screenshots/` and update this README with relative image links.

## Database and persistence

Drizzle table definitions live in `apps/api/src/database/schema.ts`; checked-in migrations are under `apps/api/drizzle`. Use `npm run db:generate` when changing schema and `npm run db:migrate` to apply migrations. At startup, the API loads the saved house configuration and marks unfinished tasks interrupted. A versioned checkpoint stores a validated simulator snapshot, but navigation waypoints are not persisted or reused. The runtime starts at the dock with the saved environment; there is no automatic task resume or complete robot-position restoration yet.

Meaningful lifecycle/domain events and session summaries are persisted; high-frequency movement and WebSocket updates are not. Structured memory supports room descriptions, room priorities, and cleaning restrictions. Those records do not alter authoritative house layout.

## API examples

- `POST /api/agent/chat` with `{ "instruction": "How much battery do you have?" }`
- `POST /api/tasks` with `{ "kind": "clean_house_and_return" }`
- `GET /api/tasks/:id`, plus `POST /api/tasks/:id/pause`, `/resume`, or `/cancel`
- `GET /api/history/sessions`, `GET /api/history/tasks`, and individual history routes
- `GET /ws` for a versioned dashboard snapshot and subsequent events

## Development checks

```sh
npm test
npm run typecheck
npm run build
npm run db:migrate
git diff --check
```

GitHub Actions runs tests, typechecks, production builds, and migration initialization on pushes to `main` and pull requests. CI uses no OpenAI secrets.

## Technical challenges

- Keeping language-model output constrained to validated high-level actions while the simulator remains authoritative.
- Preserving deterministic movement and battery safety while tasks observe and replan after changes.
- Handling WebSocket ordering/reconnects without letting the frontend become a second source of simulation state.
- Persisting enough state for audit and diagnosis while refusing unsafe restart resumes from stale execution state.

## Limitations and roadmap

- This is a deterministic grid simulation, not a robotics stack; it has no physical sensors, motor control, or hardware deployment.
- The agent requires a configured OpenAI API key for live natural-language requests. Offline task controls and tests work without it.
- Restart recovery preserves house configuration and history but resets robot position to the dock and interrupts active tasks. Restoring and manually resuming a validated checkpoint is future work.
- Room preferences and structured memory are stored but are not yet a complete user-managed memory experience.
- Current navigation uses four-directional grid movement and does not model physical dynamics or uncertainty.

Potential next steps include task recovery tooling, richer preference-aware scheduling, broader fault-injection tests, captured demo screenshots, and portfolio polish based on reviewer feedback.
