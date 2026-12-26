ALTER TABLE `ai_grading_draft` ADD `grade_scale` text DEFAULT 'ielts' NOT NULL;--> statement-breakpoint
ALTER TABLE `quiz_attempt` ADD `grade_scale` text DEFAULT 'ielts' NOT NULL;