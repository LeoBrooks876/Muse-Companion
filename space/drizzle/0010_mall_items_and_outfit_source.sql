CREATE TABLE mall_items (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  item_id TEXT NOT NULL UNIQUE,
  name TEXT NOT NULL,
  gender TEXT NOT NULL DEFAULT 'female',
  age_groups_json TEXT NOT NULL DEFAULT '["all"]',
  trait_tags_json TEXT NOT NULL DEFAULT '[]',
  style_tags_json TEXT NOT NULL DEFAULT '[]',
  season TEXT NOT NULL DEFAULT '四季',
  occasion TEXT NOT NULL DEFAULT '日常',
  pieces TEXT NOT NULL DEFAULT '',
  colors TEXT NOT NULL DEFAULT '',
  description TEXT NOT NULL DEFAULT '',
  rating TEXT NOT NULL DEFAULT 'general',
  image_blob_key TEXT,
  image_sha256 TEXT,
  gen_prompt TEXT,
  source TEXT NOT NULL DEFAULT 'builtin',
  hidden INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL DEFAULT 0,
  updated_at INTEGER NOT NULL DEFAULT 0
);
--> statement-breakpoint
ALTER TABLE outfits ADD COLUMN mall_item_id TEXT;
--> statement-breakpoint
ALTER TABLE outfits ADD COLUMN acquired_via TEXT NOT NULL DEFAULT 'manual';
--> statement-breakpoint
CREATE INDEX idx_mall_items_rating_gender ON mall_items (rating, gender, hidden);
--> statement-breakpoint
CREATE INDEX idx_outfits_mall_item ON outfits (character_id, mall_item_id);
