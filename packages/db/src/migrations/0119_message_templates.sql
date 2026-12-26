CREATE TABLE `message_template` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`category` text NOT NULL,
	`default_slug` text,
	`title` text NOT NULL,
	`description` text DEFAULT '' NOT NULL,
	`body` text NOT NULL,
	`sort_order` integer DEFAULT 0 NOT NULL,
	`created_by` text,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	CONSTRAINT "message_template_category_chk" CHECK("message_template"."category" IN ('tuition', 'feedback', 'daily_lesson'))
);
--> statement-breakpoint
CREATE INDEX `message_template_org_category_sort_idx` ON `message_template` (`org_id`,`category`,`sort_order`,`id`);--> statement-breakpoint
CREATE UNIQUE INDEX `message_template_org_default_slug_uq` ON `message_template` (`org_id`,`default_slug`);--> statement-breakpoint
CREATE TABLE `message_template_seed` (
	`org_id` text PRIMARY KEY NOT NULL,
	`seeded_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade
);
