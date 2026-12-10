PRAGMA foreign_keys=OFF;--> statement-breakpoint
CREATE TABLE `__new_cleaning_sessions` (
	`id` text PRIMARY KEY NOT NULL,
	`task_id` text,
	`status` text NOT NULL,
	`started_at` text NOT NULL,
	`finished_at` text,
	`initial_battery` real NOT NULL,
	`final_battery` real,
	`cells_cleaned` integer DEFAULT 0 NOT NULL,
	`rooms_visited` text DEFAULT '[]' NOT NULL,
	`interruption_reason` text,
	`summary` text,
	FOREIGN KEY (`task_id`) REFERENCES `tasks`(`id`) ON UPDATE no action ON DELETE no action
);
--> statement-breakpoint
INSERT INTO `__new_cleaning_sessions`("id", "task_id", "status", "started_at", "finished_at", "initial_battery", "final_battery", "cells_cleaned", "rooms_visited", "interruption_reason", "summary") SELECT "id", "task_id", "status", "started_at", "finished_at", "initial_battery", "final_battery", "cells_cleaned", "rooms_visited", "interruption_reason", "summary" FROM `cleaning_sessions`;--> statement-breakpoint
DROP TABLE `cleaning_sessions`;--> statement-breakpoint
ALTER TABLE `__new_cleaning_sessions` RENAME TO `cleaning_sessions`;--> statement-breakpoint
PRAGMA foreign_keys=ON;--> statement-breakpoint
CREATE INDEX `cleaning_sessions_started_at_idx` ON `cleaning_sessions` (`started_at`);