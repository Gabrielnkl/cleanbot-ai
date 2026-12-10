import { index, integer, real, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: text("id").primaryKey(), name: text("name").notNull(), x: integer("x").notNull().default(0), y: integer("y").notNull().default(0), width: integer("width").notNull(), height: integer("height").notNull(),
  createdAt: text("created_at").notNull(),
});

export const houseConfiguration = sqliteTable("house_configuration", {
  id: text("id").primaryKey(), version: integer("version").notNull(), environment: text("environment").notNull(), updatedAt: text("updated_at").notNull(),
});

export const tasks = sqliteTable("tasks", {
  id: text("id").primaryKey(), taskType: text("task_type").notNull(), objective: text("objective").notNull(), status: text("status").notNull(), phase: text("phase").notNull(),
  currentObjective: text("current_objective"), failureReason: text("failure_reason"), createdAt: text("created_at").notNull(), startedAt: text("started_at"),
  updatedAt: text("updated_at").notNull(), completedAt: text("completed_at"), cancellationReason: text("cancellation_reason"),
});

export const taskCheckpoints = sqliteTable("task_checkpoints", {
  taskId: text("task_id").primaryKey().references(() => tasks.id, { onDelete: "cascade" }), version: integer("version").notNull(), snapshot: text("snapshot").notNull(),
  createdAt: text("created_at").notNull(),
});

export const cleaningSessions = sqliteTable("cleaning_sessions", {
  id: text("id").primaryKey(), taskId: text("task_id").references(() => tasks.id), status: text("status").notNull(), startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"), initialBattery: real("initial_battery").notNull(), finalBattery: real("final_battery"), cellsCleaned: integer("cells_cleaned").notNull().default(0),
  roomsVisited: text("rooms_visited").notNull().default("[]"), interruptionReason: text("interruption_reason"), summary: text("summary"),
}, (table) => [index("cleaning_sessions_started_at_idx").on(table.startedAt)]);

export const cleaningEvents = sqliteTable("cleaning_events", {
  id: text("id").primaryKey(), sessionId: text("session_id").references(() => cleaningSessions.id, { onDelete: "cascade" }),
  taskId: text("task_id").references(() => tasks.id, { onDelete: "cascade" }), roomId: text("room_id").references(() => rooms.id),
  eventType: text("event_type").notNull(), details: text("details").notNull().default("{}"), occurredAt: text("occurred_at").notNull(),
}, (table) => [index("cleaning_events_task_idx").on(table.taskId, table.occurredAt), index("cleaning_events_session_idx").on(table.sessionId, table.occurredAt)]);

export const robotMemory = sqliteTable("robot_memory", {
  id: text("id").primaryKey(), category: text("category").notNull(), content: text("content").notNull(), createdAt: text("created_at").notNull(), updatedAt: text("updated_at").notNull(),
});

export const userPreferences = sqliteTable("user_preferences", { key: text("key").primaryKey(), value: text("value").notNull(), updatedAt: text("updated_at").notNull() });

export const schemaMigrations = sqliteTable("schema_migrations", { version: integer("version").primaryKey(), appliedAt: text("applied_at").notNull() });
