ALTER TABLE visit_rooms ADD COLUMN auto_enabled INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_state TEXT NOT NULL DEFAULT 'off';
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_since_id INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_last_poll_at INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_last_reply_at INTEGER NOT NULL DEFAULT 0;
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_reply_day_key TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE visit_rooms ADD COLUMN auto_reply_count INTEGER NOT NULL DEFAULT 0;
