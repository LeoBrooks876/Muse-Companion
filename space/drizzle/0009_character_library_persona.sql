ALTER TABLE character_library ADD COLUMN age_group TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE character_library ADD COLUMN relation_mode TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE character_library ADD COLUMN persona_json TEXT NOT NULL DEFAULT '{}';
