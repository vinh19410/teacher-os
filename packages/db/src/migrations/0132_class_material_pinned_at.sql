ALTER TABLE `class_material` ADD `pinned_at` integer;
--> statement-breakpoint
CREATE UNIQUE INDEX `class_material_class_pinned_uq` ON `class_material` (`class_id`) WHERE "class_material"."pinned_at" is not null;
