ALTER TABLE `transcript_sentences` ADD `edited_at` integer;--> statement-breakpoint
ALTER TABLE `transcript_sentences` ADD `edited_by` text;--> statement-breakpoint
ALTER TABLE `transcripts` ADD `revision` integer DEFAULT 0 NOT NULL;