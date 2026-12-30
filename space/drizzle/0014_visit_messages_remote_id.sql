ALTER TABLE visit_messages ADD COLUMN remote_id TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
CREATE INDEX idx_visit_messages_room_remote ON visit_messages (room_id, remote_id);
