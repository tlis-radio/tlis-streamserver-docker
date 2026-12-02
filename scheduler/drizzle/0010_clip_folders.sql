ALTER TABLE `clip_projects` ADD `folder` text DEFAULT '' NOT NULL;--> statement-breakpoint
ALTER TABLE `clip_projects` ADD `updated_by_agent` integer DEFAULT false NOT NULL;--> statement-breakpoint
CREATE INDEX `clip_projects_folder` ON `clip_projects` (`folder`);