ALTER TABLE `class_session_meeting` ADD `recording_reup_attempts` integer DEFAULT 0 NOT NULL;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `recording_reup_lease_until` integer;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `recording_next_retry_at` integer;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `recording_partial` integer DEFAULT false NOT NULL;--> statement-breakpoint
ALTER TABLE `class_session_meeting` ADD `recording_zoom_meeting_uuid` text;