CREATE TABLE `web_events` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`at` integer NOT NULL,
	`session` text NOT NULL,
	`stream` text NOT NULL,
	`site` text NOT NULL,
	`kind` text NOT NULL
);
--> statement-breakpoint
CREATE INDEX `web_events_at` ON `web_events` (`at`);--> statement-breakpoint
CREATE INDEX `web_events_session` ON `web_events` (`session`);--> statement-breakpoint
CREATE TABLE `web_listens` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`session` text NOT NULL,
	`anonymous` integer NOT NULL,
	`site` text NOT NULL,
	`device` text NOT NULL,
	`locale` text NOT NULL,
	`stream` text NOT NULL,
	`item` text NOT NULL,
	`state` text NOT NULL,
	`title` text,
	`artist` text,
	`segment` text,
	`track_id` integer,
	`segment_id` integer,
	`episode_id` text,
	`started_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`ms` integer DEFAULT 0 NOT NULL,
	`ends_at` integer,
	`stopped` integer DEFAULT false NOT NULL,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE set null,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE set null
);
--> statement-breakpoint
CREATE INDEX `web_listens_session` ON `web_listens` (`session`);--> statement-breakpoint
CREATE INDEX `web_listens_seen` ON `web_listens` (`last_seen`);