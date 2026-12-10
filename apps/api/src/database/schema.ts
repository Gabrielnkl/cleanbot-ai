import { integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

export const rooms = sqliteTable("rooms", {
  id: text("id").primaryKey(),
  name: text("name").notNull(),
  width: integer("width").notNull(),
  height: integer("height").notNull(),
  createdAt: text("created_at").notNull(),
});

export const cleaningSessions = sqliteTable("cleaning_sessions", {
  id: text("id").primaryKey(),
  status: text("status").notNull(),
  startedAt: text("started_at").notNull(),
  finishedAt: text("finished_at"),
  summary: text("summary"),
});

export const cleaningEvents = sqliteTable("cleaning_events", {
  id: text("id").primaryKey(),
  sessionId: text("session_id").notNull().references(() => cleaningSessions.id),
  roomId: text("room_id").references(() => rooms.id),
  eventType: text("event_type").notNull(),
  details: text("details"),
  occurredAt: text("occurred_at").notNull(),
});

export const robotMemory = sqliteTable("robot_memory", {
  id: text("id").primaryKey(),
  category: text("category").notNull(),
  content: text("content").notNull(),
  createdAt: text("created_at").notNull(),
});

export const userPreferences = sqliteTable("user_preferences", {
  key: text("key").primaryKey(),
  value: text("value").notNull(),
  updatedAt: text("updated_at").notNull(),
});
