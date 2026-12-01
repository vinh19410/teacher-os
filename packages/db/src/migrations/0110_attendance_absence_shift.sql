CREATE TABLE `attendance_absence_shift` (
	`id` text PRIMARY KEY NOT NULL,
	`org_id` text NOT NULL,
	`class_id` text NOT NULL,
	`enrollment_id` text NOT NULL,
	`source_lesson_id` text NOT NULL,
	`makeup_lesson_id` text NOT NULL,
	`original_date` text NOT NULL,
	`makeup_date` text NOT NULL,
	`created_at` integer DEFAULT (cast(unixepoch('subsecond') * 1000 as integer)) NOT NULL,
	FOREIGN KEY (`org_id`) REFERENCES `organization`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`class_id`) REFERENCES `class`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`enrollment_id`) REFERENCES `enrollment`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`source_lesson_id`) REFERENCES `lesson`(`id`) ON UPDATE no action ON DELETE cascade,
	FOREIGN KEY (`makeup_lesson_id`) REFERENCES `lesson`(`id`) ON UPDATE no action ON DELETE cascade
);
--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_absence_shift_source_uq` ON `attendance_absence_shift` (`source_lesson_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_absence_shift_makeup_uq` ON `attendance_absence_shift` (`makeup_lesson_id`);--> statement-breakpoint
CREATE UNIQUE INDEX `attendance_absence_shift_enrollment_makeup_uq` ON `attendance_absence_shift` (`enrollment_id`,`makeup_date`);--> statement-breakpoint
CREATE INDEX `attendance_absence_shift_org_idx` ON `attendance_absence_shift` (`org_id`);--> statement-breakpoint
CREATE INDEX `attendance_absence_shift_enrollment_idx` ON `attendance_absence_shift` (`org_id`,`enrollment_id`);--> statement-breakpoint
CREATE INDEX `attendance_absence_shift_class_idx` ON `attendance_absence_shift` (`org_id`,`class_id`);