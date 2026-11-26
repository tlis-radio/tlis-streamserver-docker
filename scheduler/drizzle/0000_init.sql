CREATE TABLE `listener_samples` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`mount` text NOT NULL,
	`total` integer NOT NULL,
	`humans` integer NOT NULL,
	`segment` text
);
--> statement-breakpoint
CREATE INDEX `samples_at` ON `listener_samples` (`at`);--> statement-breakpoint
CREATE TABLE `listener_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`listener_id` integer NOT NULL,
	`icecast_id` text NOT NULL,
	`mount` text NOT NULL,
	`started_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`ended_at` integer,
	FOREIGN KEY (`listener_id`) REFERENCES `listeners`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sessions_open` ON `listener_sessions` (`ended_at`);--> statement-breakpoint
CREATE INDEX `sessions_listener` ON `listener_sessions` (`listener_id`);--> statement-breakpoint
CREATE INDEX `sessions_started` ON `listener_sessions` (`started_at`);--> statement-breakpoint
CREATE TABLE `listeners` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`fingerprint` text NOT NULL,
	`ip` text NOT NULL,
	`user_agent` text NOT NULL,
	`first_seen` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`total_sec` integer DEFAULT 0 NOT NULL,
	`sessions` integer DEFAULT 0 NOT NULL,
	`is_bot` integer DEFAULT false NOT NULL,
	`bot_reason` text,
	`override` text
);
--> statement-breakpoint
CREATE UNIQUE INDEX `listeners_fingerprint_unique` ON `listeners` (`fingerprint`);--> statement-breakpoint
CREATE INDEX `listeners_ip` ON `listeners` (`ip`);--> statement-breakpoint
CREATE TABLE `play_log` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`track_id` integer,
	`segment_id` integer,
	`rule_id` integer,
	`stream` text DEFAULT 'tlis' NOT NULL,
	`occurrence` text NOT NULL,
	`kind` text NOT NULL,
	`requested_at` integer NOT NULL,
	`expected_start` integer NOT NULL,
	`duration_sec` integer NOT NULL,
	`started_at` integer,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`rule_id`) REFERENCES `rules`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `play_log_occurrence` ON `play_log` (`occurrence`);--> statement-breakpoint
CREATE INDEX `play_log_stream` ON `play_log` (`stream`);--> statement-breakpoint
CREATE TABLE `role_permissions` (
	`role_id` text PRIMARY KEY NOT NULL,
	`role_name` text NOT NULL,
	`allowed` integer DEFAULT false NOT NULL,
	`manage_all` integer DEFAULT false NOT NULL
);
--> statement-breakpoint
CREATE TABLE `rules` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`segment_id` integer NOT NULL,
	`name` text NOT NULL,
	`stream` text DEFAULT 'tlis' NOT NULL,
	`days` text DEFAULT '[]' NOT NULL,
	`date` text,
	`start_minute` integer NOT NULL,
	`length_min` integer NOT NULL,
	`repeat` text DEFAULT 'weekly' NOT NULL,
	`priority` integer DEFAULT 1 NOT NULL,
	`expires_at` integer,
	`created_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`created_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `segment_tracks` (
	`segment_id` integer NOT NULL,
	`track_id` integer NOT NULL,
	`role` text NOT NULL,
	`position` integer DEFAULT 0 NOT NULL,
	PRIMARY KEY(`segment_id`, `track_id`, `role`),
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE TABLE `segments` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`name` text NOT NULL,
	`color` text DEFAULT '#96120f' NOT NULL,
	`owner_id` text,
	`is_default` integer DEFAULT false NOT NULL,
	`order_mode` text DEFAULT 'shuffle' NOT NULL,
	`jingle_every` integer DEFAULT 3 NOT NULL,
	`start_jingle_id` integer,
	`end_jingle_id` integer,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`owner_id`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`start_jingle_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`end_jingle_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE TABLE `tracks` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`kind` text DEFAULT 'song' NOT NULL,
	`title` text NOT NULL,
	`artist` text,
	`file` text NOT NULL,
	`duration_sec` integer DEFAULT 0 NOT NULL,
	`last_played_at` integer,
	`uploaded_by` text,
	`created_at` integer NOT NULL,
	FOREIGN KEY (`uploaded_by`) REFERENCES `users`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE UNIQUE INDEX `tracks_file_unique` ON `tracks` (`file`);--> statement-breakpoint
CREATE TABLE `users` (
	`id` text PRIMARY KEY NOT NULL,
	`name` text NOT NULL,
	`email` text,
	`role_id` text,
	`last_seen` integer NOT NULL
);
