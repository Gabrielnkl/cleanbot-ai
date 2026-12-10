CREATE TABLE `house_configuration` (
	`id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`environment` text NOT NULL,
	`updated_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `schema_migrations` (
	`version` integer PRIMARY KEY NOT NULL,
	`applied_at` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `task_checkpoints` (
	`task_id` text PRIMARY KEY NOT NULL,
	`version` integer NOT NULL,
	`snapshot` text NOT NULL,
	`created_at` text NOT NULL,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `tasks` (
	`id` text PRIMARY KEY NOT NULL,
	`task_type` text NOT NULL,
	`objective` text NOT NULL,
	`status` text NOT NULL,
	`phase` text NOT NULL,
	`current_objective` text,
	`failure_reason` text,
	`created_at` text NOT NULL,
	`started_at` text,
	`updated_at` text NOT NULL,
	`completed_at` text,
	`cancellation_reason` text
);
--> statement-breakpoint
PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cleaning_events` (
	`id` text PRIMARY KEY NOT NULL,
	`session_id` text,
	`task_id` text,
	`room_id` text,
	`event_type` text NOT NULL,
	`details` text DEFAULT '{}' NOT NULL,
	`occurred_at` text NOT NULL,
	FOREIGN KEY (`session_id`) REFERENCES `cleaning_sessions`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`room_id`) REFERENCES `rooms`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_cleaning_events`("id", "session_id", "task_id", "room_id", "event_type", "details", "occurred_at") SELECT "id", "session_id", NULL, "room_id", "event_type", COALESCE("details", '{}'), "occurred_at" FROM `cleaning_events`;--> statement-breakpoint
DROP TABLE `cleaning_events`;--> statement-breakpoint
ALTER TABLE `__new_cleaning_events` RENAME TO `cleaning_events`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `cleaning_events_task_idx` ON `cleaning_events` (`task_id`,`occurred_at`);--> statement-breakpoint
CREATE INDEX `cleaning_events_session_idx` ON `cleaning_events` (`session_id`,`occurred_at`);--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `task_id` text REFERENCES tasks(id);--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `initial_battery` integer NOT NULL;--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `final_battery` integer;--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `cells_cleaned` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `rooms_visited` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
ALTER TABLE `cleaning_sessions` ADD `interruption_reason` text;--> statement-breakpoint
CREATE INDEX `cleaning_sessions_started_at_idx` ON `cleaning_sessions` (`started_at`);--> statement-breakpoint
ALTER TABLE `robot_memory` ADD `updated_at` text NOT NULL;
