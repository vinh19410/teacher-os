ALTER TABLE `notification_record` ADD `queued_at` integer;--> statement-breakpoint
CREATE INDEX `notification_record_status_queued_idx` ON `notification_record` (`status`,`queued_at`,`created_at`);