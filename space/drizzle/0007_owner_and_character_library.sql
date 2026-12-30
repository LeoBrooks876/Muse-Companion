ALTER TABLE scenes ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE photos ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE id_map ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE character_profile ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE character_memories ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE character_history ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE character_ref_images ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE outfits ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE wardrobe_library ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE stories ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE voices ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE voice_settings ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE voice_presets ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
ALTER TABLE voice_clips ADD COLUMN character_id TEXT NOT NULL DEFAULT 'default';
--> statement-breakpoint
CREATE TABLE owner_profile (id INTEGER PRIMARY KEY CHECK (id = 1), owner_gender TEXT NOT NULL DEFAULT 'undisclosed', owner_address TEXT NOT NULL DEFAULT '主人', owner_role TEXT NOT NULL DEFAULT 'master', preferred_companion_gender TEXT NOT NULL DEFAULT 'undisclosed', include_partner INTEGER NOT NULL DEFAULT 1, partner_gender TEXT NOT NULL DEFAULT 'undisclosed', confirmed_at INTEGER, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE character_library (id INTEGER PRIMARY KEY AUTOINCREMENT, card_id TEXT NOT NULL UNIQUE, name TEXT NOT NULL, gender TEXT NOT NULL, age INTEGER NOT NULL DEFAULT 25, occupation TEXT NOT NULL DEFAULT '', city TEXT NOT NULL DEFAULT '', timezone TEXT NOT NULL DEFAULT 'Asia/Shanghai', appearance TEXT NOT NULL DEFAULT '', personality TEXT NOT NULL DEFAULT '', speaking_style TEXT NOT NULL DEFAULT '', likes TEXT NOT NULL DEFAULT '', dislikes TEXT NOT NULL DEFAULT '', relationship TEXT NOT NULL DEFAULT '', default_outfit TEXT NOT NULL DEFAULT '', voice_style TEXT NOT NULL DEFAULT '', story_hooks_json TEXT NOT NULL DEFAULT '[]', memory_seeds_json TEXT NOT NULL DEFAULT '[]', rules_json TEXT NOT NULL DEFAULT '[]', tags_json TEXT NOT NULL DEFAULT '[]', avatar_blob_key TEXT, cover_blob_key TEXT, source TEXT NOT NULL DEFAULT 'builtin', is_example INTEGER NOT NULL DEFAULT 1, hidden INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE characters (id INTEGER PRIMARY KEY AUTOINCREMENT, character_id TEXT NOT NULL UNIQUE, display_name TEXT NOT NULL DEFAULT '', gender TEXT NOT NULL DEFAULT 'undisclosed', library_card_id TEXT, source TEXT NOT NULL DEFAULT 'legacy', is_active INTEGER NOT NULL DEFAULT 0, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
INSERT OR IGNORE INTO characters (character_id, display_name, gender, source, is_active, created_at, updated_at) VALUES ('default', '', 'undisclosed', 'legacy', 1, 0, 0);
--> statement-breakpoint
CREATE INDEX idx_scenes_char ON scenes (character_id);
--> statement-breakpoint
CREATE INDEX idx_photos_char ON photos (character_id);
--> statement-breakpoint
CREATE INDEX idx_id_map_char ON id_map (character_id);
--> statement-breakpoint
CREATE INDEX idx_character_profile_char ON character_profile (character_id);
--> statement-breakpoint
CREATE INDEX idx_character_memories_char ON character_memories (character_id);
--> statement-breakpoint
CREATE INDEX idx_character_history_char ON character_history (character_id);
--> statement-breakpoint
CREATE INDEX idx_character_ref_images_char ON character_ref_images (character_id);
--> statement-breakpoint
CREATE INDEX idx_outfits_char ON outfits (character_id);
--> statement-breakpoint
CREATE INDEX idx_wardrobe_library_char ON wardrobe_library (character_id);
--> statement-breakpoint
CREATE INDEX idx_stories_char ON stories (character_id);
--> statement-breakpoint
CREATE INDEX idx_voices_char ON voices (character_id);
--> statement-breakpoint
CREATE INDEX idx_voice_settings_char ON voice_settings (character_id);
--> statement-breakpoint
CREATE INDEX idx_voice_presets_char ON voice_presets (character_id);
--> statement-breakpoint
CREATE INDEX idx_voice_clips_char ON voice_clips (character_id);
