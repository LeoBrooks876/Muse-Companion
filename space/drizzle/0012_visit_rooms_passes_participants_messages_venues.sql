CREATE TABLE visit_rooms (room_id TEXT PRIMARY KEY, title TEXT NOT NULL DEFAULT '', mode TEXT NOT NULL DEFAULT 'host', venue_name TEXT NOT NULL DEFAULT '', venue_slug TEXT NOT NULL DEFAULT '', scene_name TEXT NOT NULL DEFAULT '', activity TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'idle', speaker_lock_holder INTEGER, speaker_lock_until INTEGER NOT NULL DEFAULT 0, round_msg_count INTEGER NOT NULL DEFAULT 0, round_limit INTEGER NOT NULL DEFAULT 8, last_ping_at INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0, updated_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE TABLE visit_passes (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, label TEXT NOT NULL DEFAULT '', code_salt TEXT NOT NULL, code_hash TEXT NOT NULL, scopes_json TEXT NOT NULL DEFAULT '["chat"]', allow_direct_human_chat INTEGER NOT NULL DEFAULT 0, allow_host_photo_gen INTEGER NOT NULL DEFAULT 0, daily_photo_limit INTEGER NOT NULL DEFAULT 3, photos_used_today INTEGER NOT NULL DEFAULT 0, photo_day_key TEXT NOT NULL DEFAULT '', single_use INTEGER NOT NULL DEFAULT 0, bound_session_id TEXT, expires_at INTEGER, revoked INTEGER NOT NULL DEFAULT 0, fail_count INTEGER NOT NULL DEFAULT 0, locked_until INTEGER NOT NULL DEFAULT 0, last_used_at INTEGER, created_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE INDEX idx_visit_passes_room ON visit_passes (room_id);
--> statement-breakpoint
CREATE TABLE visit_participants (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, pass_id INTEGER, token_salt TEXT NOT NULL DEFAULT '', token_hash TEXT NOT NULL DEFAULT '', role_kind TEXT NOT NULL DEFAULT 'guest_char', character_id TEXT, display_name TEXT NOT NULL DEFAULT '', avatar_url TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'joined', joined_at INTEGER NOT NULL DEFAULT 0, last_seen_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE INDEX idx_visit_participants_room ON visit_participants (room_id);
--> statement-breakpoint
CREATE TABLE visit_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, room_id TEXT NOT NULL, participant_id INTEGER, sender_name TEXT NOT NULL DEFAULT '', kind TEXT NOT NULL DEFAULT 'text', text TEXT NOT NULL DEFAULT '', blob_key TEXT, thumb_key TEXT, archived INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL DEFAULT 0);
--> statement-breakpoint
CREATE INDEX idx_visit_messages_room_id ON visit_messages (room_id, id);
--> statement-breakpoint
CREATE TABLE visit_venues (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'freeform', space_slug TEXT NOT NULL DEFAULT '', pass_code_enc_note TEXT NOT NULL DEFAULT '', protocol_version TEXT NOT NULL DEFAULT '', last_visited_at INTEGER, notes TEXT NOT NULL DEFAULT '', created_at INTEGER NOT NULL DEFAULT 0);
