CREATE TABLE `archive_episodes` (
	`id` text PRIMARY KEY NOT NULL,
	`title` text NOT NULL,
	`show_title` text,
	`show_slug` text,
	`date` text,
	`audio_id` text NOT NULL,
	`duration_sec` integer DEFAULT 0 NOT NULL,
	`bytes` integer DEFAULT 0 NOT NULL,
	`highlights_at` integer,
	`highlights_by` text,
	`synced_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `highlights` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`episode_id` text NOT NULL,
	`start_ms` integer NOT NULL,
	`end_ms` integer NOT NULL,
	`text` text NOT NULL,
	`kind` text DEFAULT 'quote' NOT NULL,
	`status` text DEFAULT 'new' NOT NULL,
	`tags` text DEFAULT '[]' NOT NULL,
	`note` text,
	`created_by` text,
	`created_by_name` text,
	`created_at` integer NOT NULL
);
--> statement-breakpoint
CREATE INDEX `highlights_episode` ON `highlights` (`episode_id`);--> statement-breakpoint
CREATE TABLE `settings` (
	`key` text PRIMARY KEY NOT NULL,
	`value` text NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transcribe_queue` (
	`episode_id` text PRIMARY KEY NOT NULL,
	`position` integer NOT NULL,
	`auto` integer DEFAULT false NOT NULL,
	`added_by` text,
	`added_at` integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE `transcript_sentences` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`transcript_id` integer NOT NULL,
	`idx` integer NOT NULL,
	`start_ms` integer NOT NULL,
	`end_ms` integer NOT NULL,
	`text` text NOT NULL,
	`norm` text NOT NULL,
	`words` text NOT NULL,
	`speaker` text,
	FOREIGN KEY (`transcript_id`) REFERENCES `transcripts`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transcript_sentences_key` ON `transcript_sentences` (`transcript_id`,`idx`);--> statement-breakpoint
CREATE TABLE `transcripts` (
	`id` integer PRIMARY KEY AUTOINCREMENT NOT NULL,
	`episode_id` text NOT NULL,
	`status` text NOT NULL,
	`model` text NOT NULL,
	`language` text DEFAULT 'sk' NOT NULL,
	`duration_sec` integer DEFAULT 0 NOT NULL,
	`speech_sec` integer DEFAULT 0 NOT NULL,
	`progress_sec` integer DEFAULT 0 NOT NULL,
	`work_sec` integer DEFAULT 0 NOT NULL,
	`words` integer DEFAULT 0 NOT NULL,
	`worker` text,
	`error` text,
	`started_at` integer NOT NULL,
	`updated_at` integer NOT NULL,
	`finished_at` integer
);
--> statement-breakpoint
CREATE UNIQUE INDEX `transcripts_episode_id_unique` ON `transcripts` (`episode_id`);