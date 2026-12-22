ALTER TABLE `rules` ADD `share` integer DEFAULT 100 NOT NULL;--> statement-breakpoint
ALTER TABLE `segments` ADD `dup_hidden` integer DEFAULT false NOT NULL;--> statement-breakpoint
UPDATE `segments` SET `dup_hidden` = 1 WHERE `name` LIKE 'FALLBACK%';
