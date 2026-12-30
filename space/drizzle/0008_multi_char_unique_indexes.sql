DROP INDEX IF EXISTS scenes_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX scenes_migration_char_source_uq ON scenes (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS photos_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX photos_migration_char_source_uq ON photos (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS character_profile_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX character_profile_migration_char_source_uq ON character_profile (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS character_memories_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX character_memories_migration_char_source_uq ON character_memories (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS character_history_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX character_history_migration_char_source_uq ON character_history (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS character_ref_images_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX character_ref_images_migration_char_source_uq ON character_ref_images (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS outfits_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX outfits_migration_char_source_uq ON outfits (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS wardrobe_library_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX wardrobe_library_migration_char_source_uq ON wardrobe_library (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS stories_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX stories_migration_char_source_uq ON stories (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS voices_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX voices_migration_char_source_uq ON voices (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS voice_settings_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX voice_settings_migration_char_source_uq ON voice_settings (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS voice_presets_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX voice_presets_migration_char_source_uq ON voice_presets (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS voice_clips_migration_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX voice_clips_migration_char_source_uq ON voice_clips (migration_id, character_id, source_id);
--> statement-breakpoint
DROP INDEX IF EXISTS photos_migration_photo_key_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX photos_migration_char_photo_key_uq ON photos (migration_id, character_id, source_photo_key);
--> statement-breakpoint
DROP INDEX IF EXISTS id_map_migration_domain_source_uq;
--> statement-breakpoint
CREATE UNIQUE INDEX id_map_migration_char_domain_source_uq ON id_map (migration_id, character_id, domain, source_id);
--> statement-breakpoint
ALTER TABLE characters ADD COLUMN companion_chat_id TEXT;
