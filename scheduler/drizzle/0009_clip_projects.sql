CREATE TABLE `clip_projects` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`episode_id` text,
	`template` text NOT NULL,
	`doc` text NOT NULL,
	`owner_id` text,
	`owner_name` text,
	`updated_by_name` text,
	`created_at` integer NOT NULL,
	`updated_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `clip_projects_episode` ON `clip_projects` (`episode_id`);