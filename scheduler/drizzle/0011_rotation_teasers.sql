CREATE TABLE `segment_expired` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`segment_id` integer NOT NULL,
	`track_id` integer NOT NULL,
	`to_segment_id` integer,
	`added_at` integer NOT NULL,
	`at` integer NOT NULL,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`to_segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `segment_expired_segment` ON `segment_expired` (`segment_id`);--> statement-breakpoint
CREATE TABLE `segment_folders` (
	`segment_id` integer NOT NULL,
	`folder` text NOT NULL,
	`role` text NOT NULL,
	`created_at` integer NOT NULL,
	PRIMARY KEY(`segment_id`, `folder`, `role`),
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `teasers` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`stream` text NOT NULL,
	`name` text NOT NULL,
	`track_id` integer NOT NULL,
	`jingle_id` integer,
	`starts_at` integer,
	`ends_at` integer NOT NULL,
	`every_min` integer DEFAULT 60 NOT NULL,
	`enabled` integer DEFAULT true NOT NULL,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`stream`) REFERENCES `streams`(`name`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`jingle_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
ALTER TABLE `play_log` ADD `teaser_id` integer REFERENCES teasers(id) ON DELETE set null;--> statement-breakpoint
CREATE INDEX `play_log_teaser` ON `play_log` (`teaser_id`);--> statement-breakpoint
ALTER TABLE `segment_tracks` ADD `added_at` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
-- songs already in a segment count from now: when they were really added was never stored
UPDATE `segment_tracks` SET `added_at` = CAST(strftime('%s','now') AS integer) * 1000;--> statement-breakpoint
ALTER TABLE `segment_tracks` ADD `via_folder` text;--> statement-breakpoint
ALTER TABLE `segments` ADD `expire_days` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `segments` ADD `expire_to` integer REFERENCES segments(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `tracks` ADD `explicit` integer DEFAULT false NOT NULL;