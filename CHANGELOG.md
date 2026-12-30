# 更新日志（CHANGELOG）

> 本文件汇总 `Muse Partner`（角色陪伴系统）开源发布及主要版本演进记录。

## v2.0.23（开源首发精简版）

- **开源发布整理**：
  - 采用 **MIT License** 开源，新增根目录 `LICENSE`；
  - 主仓移除 39 套成人分区服装（`mall/adult/`），保留 **51 套常规款**并支持用户自加商品扩展；
  - 清理内部审计报告、已执行施工单与一次性导入脚本；
  - 19 页手机版展示截图转为 WebP 格式压缩入仓，大幅降低克隆体积。
- **稳定性收口（`v2.0.23`）**：
  - `patchCharacterDoc` 移除 `UPDATE ... RETURNING` 依赖，改为复读 `[fresh]` 比对 `docSha256` 与 `sourceUpdatedAt` 判定 CAS 命中；
  - `voice.ts` / `gaps.ts` 7 天 TTL 清理调用点补全 `await`；
  - 备份 GC：删除与 `head` 抛错不再误判已删净，历史毒丸清单人工删除后可自愈退出；`backup_record_delete` 对 `head` 抛错不再放行；
  - `completeWithTimeout` 在预算耗尽时为已创建的 Promise 挂载 `.catch(() => null)`。

## v2.0.22

- **前端与体验**：相册大图层级调整为 `z-[45]` 并确保编辑表单在大图之后渲染（首次 `Esc` 关表单、二次关大图）；支线 3 处「再开一条旁聊」显式传 `force: true`；切角缓存清理统一抽取 `resetAfterCharacterSwitch`；声音页轮询补 `cancelled` 防串写；备份高级页去内部术语。
- **多角色与资料容量**：`character_section` `limit` 上限提升至 `200`；前端规则页读全（未读全拒绝保存），防第 51–60 条静默丢失；记忆/足迹/参考图改为 `offset` 累加分页。
- **安全、备份与出游**：`story_reply_lock` 改为单条条件 upsert 原子抢锁 + `try/finally` 按 holder 释放；单人证 / `singleUse` 证同证并发去重拦截；关房同步撤销通行证且拒入；`character_update` 先 `patchCharacterDoc` 成功再改实例行；新增 `drizzle/0017` 通行证状态索引迁移；`gcBackupMedia` 改先删独占媒体再删清单并隔离损坏 pending；`importSections` 复用跨进程共享锁并启用 `runId`；访客消息落库入队即返回、轮询异步生成（总预算 45s、防双回复）；`album_batch(op="purge")` 补服务端 `confirm="purge-photo"`；试衣间「满意留下」相册写入幂等；补图种图缺失文件单张跳过并设 24h 跳过标记。

## v2.0.21

- 修复 `visit_room_delete` SQL `ESCAPE` 转义错误，先收集消息 ID/状态键/blob 候选再删表行并补齐 `visit_vision_img` / `visit_voice_retry` 清理。
- 修复 `album_trash` 清单读取顺序、`fetchBlobBytes` 默认 etag 哈希校验、特权分片读多候选回退、备份 `uploading` 临时记录不截断。
- `withBackupGcLock` 升级为 360s TTL、60s 心跳续租与单条条件 upsert 原子抢锁，包裹恢复/自测 GC 与备注修改。
- 不可逆动作 `character_delete` / `backup_record_delete` / `album_purge` 补服务端 `confirm` 字面量校验；发图配额按通行证统计；`proactive` 独立按日计数与精确去重；语音与 Fish 搜索任务改用随机 UUID 并做 7 天 TTL 清理；`Lightbox` 接入统一弹层栈。

## v2.0.20

- 完成全库安全与性能优化：访客/主人发图 5MB 上限与防刷配额、迎客提示词不可信定界中和、叫回家幂等与关房拒写、Backup v4 恢复媒体回滚、清单作用域统一、换装单点化、试衣间删图引用计数、多角色 `queryKey` 补齐 `characterId`、播放器进度拆分、语音轮询收敛、删角批量引用判定、缩略图 8 路并发与 `base64` 分块原生编解码。
- 统一 4 条定时任务真源与 `SKILL.md` / `prompts/` 说明，Actions 导出共 188 个键名与清单一致。

## v2.0.0 – v2.0.15

- **v2.0.15**：角色相册海边度假补图幂等入库（不抢封面）。
- **v2.0.14**：迎客房间回复前先看图（最近 3 张非本人图片附模型，看不了如实说明）。
- **v2.0.10 – v2.0.13**：迎客服务端直生成自动回复、刷新保持原页签与房间号、取消访客发图数量开关限制。
- **v2.0.6 – v2.0.9**：出访全自动、房间彻底删除、冷却排队补回、房间语音与主人插话发图。
- **v2.0.4 – v2.0.5**：清单/核对引擎支持非 `default` 角色作用域；出访聊天记录增量同步回出发方。
- **v2.0.2 – v2.0.3**：主人身份卡全局唯一（所有角色共用）；41 张深度角色卡三视图补齐与实例彻底删除。
- **v2.0.0 – v2.0.1**：跨空间直访、多人互动与开放游玩一期（`AppGate` + `GuestPortal`、`participantToken` 防冒充、事件唤醒、主动提醒专属旁聊硬闸门）。
