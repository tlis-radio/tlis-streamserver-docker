CREATE TABLE `sequence_slots` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`sequence_id` integer NOT NULL,
	`position` integer NOT NULL,
	`type` text NOT NULL,
	`segment_id` integer,
	`pick` text DEFAULT 'song' NOT NULL,
	`count` integer DEFAULT 1 NOT NULL,
	`track_id` integer,
	FOREIGN KEY (`sequence_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`segment_id`) REFERENCES `segments`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`track_id`) REFERENCES `tracks`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE INDEX `sequence_slots_seq` ON `sequence_slots` (`sequence_id`);--> statement-breakpoint
ALTER TABLE `segments` ADD `seq_loop` integer DEFAULT true NOT NULL;--> statement-breakpoint
ALTER TABLE `segments` ADD `seq_state` text;