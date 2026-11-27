CREATE TABLE `diag_heartbeats` (
	`container` text PRIMARY KEY NOT NULL,
	`started_at` integer NOT NULL,
	`last_seen` integer NOT NULL,
	`rss_mb` integer NOT NULL,
	`cpu_pct` integer NOT NULL,
	`lag_ms` integer NOT NULL,
	`last_call` text DEFAULT '{}' NOT NULL
);
--> statement-breakpoint
CREATE TABLE `diag_problems` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`container` text NOT NULL,
	`link` text NOT NULL,
	`message` text NOT NULL,
	`detail` text,
	`count` integer DEFAULT 1 NOT NULL,
	`first_at` integer NOT NULL,
	`last_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `diag_problems_last` ON `diag_problems` (`last_at`);--> statement-breakpoint
CREATE TABLE `diag_traffic` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`hour` integer NOT NULL,
	`container` text NOT NULL,
	`link` text NOT NULL,
	`endpoint` text NOT NULL,
	`user` text DEFAULT '' NOT NULL,
	`count` integer DEFAULT 0 NOT NULL,
	`errors` integer DEFAULT 0 NOT NULL,
	`total_ms` integer DEFAULT 0 NOT NULL,
	`max_ms` integer DEFAULT 0 NOT NULL
);
--> statement-breakpoint
CREATE UNIQUE INDEX `diag_traffic_key` ON `diag_traffic` (`hour`,`container`,`link`,`endpoint`,`user`);--> statement-breakpoint
CREATE INDEX `diag_traffic_hour` ON `diag_traffic` (`hour`);