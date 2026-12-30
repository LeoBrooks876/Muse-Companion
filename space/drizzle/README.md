# 数据库迁移说明

- **已执行的迁移不改**：改了新装与旧装的库结构就分叉。新增结构
  一律新开下一个编号的迁移文件，并同步 `server/src/schema.ts`。
- `0001_initial.sql`：脚手架初始表（`entries`），随后被 `0002` 删除，
  只作历史保留。
- `0002_pilot_scenes_album_idmap.sql`：试点期场景/相册/ID 映射表
  （`scenes`、`photos`、`id_map`，含历史命名 `pilot_state` 状态表）。
- `0003_step3_core_domains.sql`：核心域表（角色档案/记忆/足迹/参考图、
  衣橱与资产库、故事、声线/声音设置/预设）。
- `0004_step4_album_media_and_voice_clips.sql`：相册媒体与语音生成
  记录表（`voice_clips`）。
- `0005_audit_p0_migration_id_thumbs.sql`：全表补 `migration_id` 与
  复合唯一键、照片 400px 缩略图字段（审计 P0 修复）。
- `0006_app_state_table.sql`（v1.3.0）：新增正式状态表 `app_state`。
  状态 KV 新写只写 `app_state`，旧表 `pilot_state` 只做兼容读，
  键被新写时迁移并从旧表删除，自然淘汰（见
  `server/src/shared.ts`、`server/src/schema.ts`）。空间级主人身份卡
  （v2.0.1，键 `owner_default_partner`）也存这里，零表迁移。
- `0007_owner_and_character_library.sql`（v1.4.0 多角色）：全业务表
  补 `character_id`（旧数据回填 `default`）；新增主人身份
  `owner_profile`、人物库角色卡 `character_library`、角色实例
  `characters` 三表与各表 `character_id` 索引。
- `0008_multi_char_unique_indexes.sql`：唯一键升级为
  `(migration_id, character_id, source_id)`（照片另有
  `(migration_id, character_id, source_photo_key)`），多角色隔离。
- `0009_character_library_persona.sql`：人物库补年龄段/关系定位/
  深度人格画像字段（`age_group`、`relation_mode`、`persona_json`）。
- `0010_mall_items_and_outfit_source.sql`（v1.6.0 服装商城）：新增
  公共商品表 `mall_items`；衣橱补来源字段（`mall_item_id`、
  `acquired_via`）。
- `0011_v1_9_0_thumb_columns.sql`（v1.9.0）：衣橱/资产库/场景/
  参考图/商城五表补 `thumb_blob_key`（480px 缩略图）。
- `0012_visit_rooms_passes_participants_messages_venues.sql`
  （v2.0.0 跨空间直访）：新增 `visit_rooms`、`visit_passes`、
  `visit_participants`、`visit_messages`、`visit_venues` 五表；
  不进本体 Backup v4，社交记忆复用 `character_memories`
  （`category="social"`）。
- `0013_visit_messages_blob_sha256.sql`：`visit_messages` 补
  `blob_sha256`（访客图片哈希核对）。
- 清单字段 `pilotPhotoSourceId` 已改名 `coverPhotoSourceId`，
  旧清单兼容读、新写新名（见 `server/src/manifest.ts`）。
- 全仓搜索 `pilot` 应只剩：本说明、早期迁移 SQL、兼容读代码与
  审计文档历史记录。
- `0014_visit_messages_remote_id.sql`（v2.0.5 出访同步）：
  `visit_messages` 补 `remote_id` 去重键。
- `0015_visit_rooms_auto.sql`（v2.0.6 出访全自动）：`visit_rooms`
  补 auto 开关/状态/游标/计数列。
- `0016_visit_messages_voice.sql`（v2.0.9 角色语音条）：
  `visit_messages` 补 `audio_blob_key`/`voice_status`/`voice_error`。
- ⚠️ journal `when` 必须严格递增：drizzle 按 `when` 大于库里最后
  一条 `__drizzle_migrations.created_at` 才执行。0014/0015 的
  `when` 是手写未来值（…300000000/…400000000），0016 原
  `when` 更早被跳过、语音三列没进库，房间详情/删除全崩
  （v2.0.10 把 0016 `when` 改为 1798400000001 补齐）。
  新迁移 `when` 必须大于 1798400000001，手写时别再用
  小于它的真实时间戳。
