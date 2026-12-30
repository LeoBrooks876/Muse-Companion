ALTER TABLE visit_messages ADD COLUMN audio_blob_key TEXT;
--> statement-breakpoint
ALTER TABLE visit_messages ADD COLUMN voice_status TEXT NOT NULL DEFAULT '';
--> statement-breakpoint
ALTER TABLE visit_messages ADD COLUMN voice_error TEXT NOT NULL DEFAULT '';
