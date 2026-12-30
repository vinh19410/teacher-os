CREATE TABLE `maintenance_setting` (
	`id` text PRIMARY KEY NOT NULL,
	`enabled` integer NOT NULL,
	`starts_at` integer,
	`ends_at` integer,
	`updated_by` text,
	`updated_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`updated_by`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE set null
);
