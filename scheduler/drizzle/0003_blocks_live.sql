ALTER TABLE `tracks` ADD `episode_id` text;--> statement-breakpoint
ALTER TABLE `segments` ADD `kind` text DEFAULT 'playlist' NOT NULL;--> statement-breakpoint
ALTER TABLE `segments` ADD `track_id` integer REFERENCES tracks(id) ON DELETE set null;--> statement-breakpoint
ALTER TABLE `segments` ADD `episode_id` text;--> statement-breakpoint
ALTER TABLE `rules` ADD `punctual` integer DEFAULT true NOT NULL;--> statement-breakpoint
CREATE TABLE `live_sessions` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`input` text NOT NULL,
	`started_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`ended_at` integer
);--> statement-breakpoint
CREATE INDEX `live_sessions_started` ON `live_sessions` (`started_at`);--> statement-breakpoint
CREATE TABLE `broadcast_windows` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`day` integer NOT NULL,
	`start_minute` integer NOT NULL,
	`end_minute` integer NOT NULL
);--> statement-breakpoint
INSERT INTO `broadcast_windows` (`day`, `start_minute`, `end_minute`) VALUES (2, 1200, 1260), (3, 1200, 1320), (4, 1200, 1320);
