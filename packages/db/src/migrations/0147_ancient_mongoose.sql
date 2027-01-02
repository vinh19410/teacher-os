ALTER TABLE `class_assignment` ADD `test_delivery_key` text;--> statement-breakpoint
ALTER TABLE `class_assignment` ADD `test_title` text;--> statement-breakpoint
ALTER TABLE `class_assignment` ADD `test_position` integer;--> statement-breakpoint
CREATE INDEX `class_assignment_class_delivery_idx` ON `class_assignment` (`class_id`,`test_delivery_key`);