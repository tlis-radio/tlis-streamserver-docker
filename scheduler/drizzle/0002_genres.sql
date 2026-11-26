ALTER TABLE `tracks` ADD `genres` text DEFAULT '[]' NOT NULL;--> statement-breakpoint
UPDATE `tracks` SET `genres` = json_array(`genre`) WHERE `genre` IS NOT NULL AND `genre` != '';--> statement-breakpoint
ALTER TABLE `tracks` DROP COLUMN `genre`;
