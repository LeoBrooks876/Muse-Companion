import { defineAction, z } from "@hatch/space-sdk";
import { and, asc, eq, sql } from "drizzle-orm";
import * as schema from "./schema";
import {
  MIGRATION_ID, activeCharacterId, decodeBase64, deleteState, friendlyMediaError, generateMediaFriendly, getState, safeJsonParse,
  sanitizeUntrusted, setState, sha256Hex, shq, untrustedBlock,
} from "./shared";
import { loadScopedManifest, saveManifest } from "./manifest";
import { countBlobRefs, deleteRow, getRow, imageInput, insertRow, updateRow, uploadImage } from "./crud";
import {
  loadDoc, maleLeadLines, partnerLabelOf, partnerPronounOf, pronounOf,
} from "./role";
import { parseTags } from "./wardrobe";
import { storyOut } from "./story";
import { pregenerateVoiceSample, voiceSamplePrivileged } from "./voice";
import { buildProductCatalogPrompt, buildScenePhotoPrompt } from "./image-prompt";
import { okOut, registerMedia, stale } from "./gaps-shared";
import { attachThumb, thumbPrivileged } from "./thumbs";

// 对账缺口补齐（场景图/资产白底图/相册视频批量/声音搜索添加/
// 故事草稿复制）；主动找你已拆到 proactive.ts（v1.7.2）。
// 备份记录手动补录/删/改备注/移回收站见 autobackup.ts。

// v2.0.21 超 7 天 fish_search:* TTL 清理（进程内每小时最多扫一次）
let fishSweepAt = 0;
async function sweepStaleFishSearch(ctx: Parameters<typeof getState>[0]): Promise<void> {
  if (Date.now() - fishSweepAt < 3_600_000) return;
  try {
    // v2.0.22 SQL 按 updated_at 有界清理，成功后才刷新节流时间戳
    const cutoff = Date.now() - 7 * 86_400_000;
    const rows = await ctx.db<typeof schema>().all<{ key: string }>(sql`
      SELECT key FROM app_state
      WHERE key LIKE 'fish!_search:%' ESCAPE '!'
        AND updated_at < ${cutoff}
      LIMIT 200`);
    for (const r of rows) await deleteState(ctx, r.key).catch(() => null);
    fishSweepAt = Date.now();
  } catch { /* 清理失败不刷新时间戳，下次调用再扫 */ }
}

export const gapActions = {
  scene_generate_image: defineAction({
    privileged: thumbPrivileged,
    description: "按场景名称/分类/描述自动生成场景图（已有图则重新生成替换，旧图 blob 保留），生成提示词一并保存。",
    request: z.object({
      id: z.number().int(),
      description: z.string().trim().max(1000).optional(),
    }),
    response: z.object({ ok: z.literal(true), imageUrl: z.string().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; imageUrl: string | null }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      await getRow(ctx, "scenes", args.id);
      const [scene] = await db.select().from(schema.scenes)
        .where(eq(schema.scenes.id, args.id));
      if (!scene) throw new Error("场景不存在");
      const description = args.description?.trim() || scene.description;
      if (!description) throw new Error("先给场景写描述/氛围，再按描述生成场景图");
      const prompt = buildScenePhotoPrompt({
        name: scene.name, category: scene.category, description,
      });
      const media = await generateMediaFriendly(ctx, prompt, {
        orientation: description.includes("竖屏") ? "portrait" : "landscape",
        key: `scenes/scene-${scene.id}-${Date.now().toString(36)}.jpg`,
      });
      const head = await ctx.blobs.head(media.blobKey).catch(() => null);
      if (!head) throw new Error("场景图生成后落盘核实失败，未替换原图");
      await registerMedia(ctx, media.blobKey, head.etag, media.contentType);
      await updateRow(ctx, "scenes", args.id, {
        imageBlobKey: media.blobKey, imageSha256: head.etag,
        genPrompt: prompt, description,
      });
      await attachThumb(ctx, "scenes", args.id, media.blobKey, head.etag);
      await stale(ctx, ["core"]);
      return {
        ok: true,
        imageUrl: await ctx.blobs.getUrl(media.blobKey).catch(() => null),
      };
    },
  }),

  // ---- 3 资产自动生成白底图 ----
  library_generate_image: defineAction({
    privileged: thumbPrivileged,
    description: "为资产库单品自动生成白底图（按类型/名称/备注/标签，纯白背景单品居中完整），已有图则重新生成替换。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.literal(true), imageUrl: z.string().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; imageUrl: string | null }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      await getRow(ctx, "library", args.id);
      const [item] = await db.select().from(schema.wardrobeLibrary)
        .where(eq(schema.wardrobeLibrary.id, args.id));
      if (!item) throw new Error("单品不存在");
      const prompt = buildProductCatalogPrompt({
        kind: "library", name: item.name, itemType: item.type,
        description: item.note, tags: parseTags(item.tagsJson),
      });
      const media = await generateMediaFriendly(ctx, prompt, {
        orientation: "portrait",
        key: `wardrobe-library/item-${item.id}-${Date.now().toString(36)}.jpg`,
      });
      const head = await ctx.blobs.head(media.blobKey).catch(() => null);
      if (!head) throw new Error("白底图生成后落盘核实失败，未替换原图");
      await registerMedia(ctx, media.blobKey, head.etag, media.contentType);
      await updateRow(ctx, "library", args.id, {
        blobKey: media.blobKey, blobSha256: head.etag, genPrompt: prompt,
      });
      await attachThumb(ctx, "wardrobe_library", args.id, media.blobKey, head.etag);
      await stale(ctx, ["core"]);
      return {
        ok: true,
        imageUrl: await ctx.blobs.getUrl(media.blobKey).catch(() => null),
      };
    },
  }),

  // ---- 4 相册收视频 / 批量 / 整理 ----
  album_save_video: defineAction({
    description: "上传一个视频收进相册（MP4/WebM/MOV，标题/备注/分类，可带封面帧图作缩略图），相册里可直接播放。",
    request: z.object({
      title: z.string().trim().min(1, "标题不能为空").max(120),
      note: z.string().trim().max(500).default(""),
      category: z.enum(["work", "daily", "out"]).default("daily"),
      video: z.object({
        dataBase64: z.string().min(1000).max(36_000_000),
        mimeType: z.string().max(60),
      }),
      poster: imageInput.optional(),
    }),
    response: z.object({ id: z.number() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const ext: Record<string, string> = {
        "video/mp4": "mp4", "video/webm": "webm", "video/quicktime": "mov",
      };
      const e = ext[args.video.mimeType];
      if (!e) throw new Error("只支持 MP4 / WebM / MOV 视频");
      const bytes = decodeBase64(args.video.dataBase64);
      if (bytes.length === 0 || bytes.length > 26_000_000) {
        throw new Error("视频太大（上限约 25MB），换一个小一点的");
      }
      const sha = await sha256Hex(bytes);
      const key = `album/video-${sha.slice(0, 16)}-${Date.now()}.${e}`;
      await ctx.blobs.put(key, bytes, { contentType: args.video.mimeType });
      const head = await ctx.blobs.head(key).catch(() => null);
      if (!head || head.etag !== sha) throw new Error("视频落盘后哈希不一致，未保存");
      await registerMedia(ctx, key, sha, args.video.mimeType);
      let thumbBlobKey: string | null = null;
      if (args.poster) {
        const up = await uploadImage(ctx, "thumbs", args.poster);
        thumbBlobKey = up.key;
      }
      const r = await insertRow(ctx, "photos", {
        sourcePhotoKey: `video-${Date.now()}`,
        title: args.title, note: args.note, category: args.category,
        mediaType: "video", mimeType: args.video.mimeType,
        blobKey: key, blobSha256: sha,
        trashed: 0, isFavorite: false, isCover: false,
        sourceCreatedAt: Date.now(),
      });
      if (thumbBlobKey) {
        await ctx.db<typeof schema>().update(schema.photos)
          .set({ thumbBlobKey, thumbWidth: 400 })
          .where(eq(schema.photos.id, r.id));
      }
      await stale(ctx, ["core", "media"]);
      return { id: r.id };
    },
  }),
  album_batch: defineAction({
    description: "相册批量操作：批量标最爱/取消最爱/移回收站/从回收站恢复/回收站彻底删除，逐张处理并报成功与跳过原因。",
    request: z.object({
      ids: z.array(z.number().int()).min(1, "先勾选照片").max(60),
      op: z.enum(["favorite", "unfavorite", "trash", "restore", "purge"]),
      // v2.0.22 批量彻底删除服务端 confirm 字面量（同单张 purge）
      confirm: z.string().optional(),
    }),
    response: z.object({
      done: z.number(), skipped: z.number(), messages: z.array(z.string()),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      if (args.op === "purge" && args.confirm !== "purge-photo") {
        throw new Error("批量彻底删除须传 confirm=\"purge-photo\" 二次确认");
      }
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const messages: string[] = [];
      let done = 0;
      let skipped = 0;
      for (const id of [...new Set(args.ids)]) {
        const [photo] = await db.select().from(schema.photos)
          .where(and(eq(schema.photos.id, id), eq(schema.photos.characterId, cid)));
        if (!photo || photo.migrationId !== MIGRATION_ID) {
          skipped += 1; messages.push(`#${id} 不存在，跳过`); continue;
        }
        try {
          if (args.op === "favorite" || args.op === "unfavorite") {
            if (photo.trashed !== 0) throw new Error("在回收站，先恢复再标最爱");
            await updateRow(ctx, "photos", id, { isFavorite: args.op === "favorite" });
          } else if (args.op === "trash") {
            if (photo.trashed !== 0) throw new Error("已在回收站");
            await updateRow(ctx, "photos", id, { trashed: 1, isCover: false });
          } else if (args.op === "restore") {
            if (photo.trashed === 0) throw new Error("不在回收站");
            await updateRow(ctx, "photos", id, { trashed: 0 });
          } else {
            if (photo.trashed === 0) throw new Error("不在回收站，先移回收站再彻底删除");
            const keys = [...new Set(
              [photo.blobKey, photo.thumbBlobKey].filter((k): k is string => !!k))];
            await deleteRow(ctx, "photos", id);
            for (const key of keys) {
              const refCount = await countBlobRefs(ctx, key);
              if (refCount === 0) {
                await ctx.blobs.delete(key);
                const head = await ctx.blobs.head(key).catch(() => null);
                if (head) throw new Error(`图片文件 ${key} 删除后仍在`);
                const manifest = await loadScopedManifest(ctx, cid);
                if (manifest) {
                  manifest.media = manifest.media.filter((m) => m.key !== key);
                  await saveManifest(ctx, manifest);
                }
              }
            }
          }
          done += 1;
        } catch (err) {
          skipped += 1;
          messages.push(`「${photo.title}」${err instanceof Error ? err.message : "操作失败"}，跳过`);
        }
      }
      // 批量移走封面后自动顺延封面（只选照片不选视频）
      const live = (await db.select().from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.characterId, cid)))
        .orderBy(asc(schema.photos.sourceId)))
        .filter((p) => p.trashed === 0);
      if (live.length > 0 && !live.some((p) => p.isCover)) {
        const next = live.find((p) => p.mediaType !== "video");
        if (next) {
          await updateRow(ctx, "photos", next.id, { isCover: true });
          messages.push(`封面自动换成「${next.title}」`);
          const manifest = await loadScopedManifest(ctx, cid);
          if (manifest) {
            manifest.coverPhotoSourceId = next.sourceId;
            await saveManifest(ctx, manifest);
          }
        }
      }
      await stale(ctx, ["core", "media"]);
      return { done, skipped, messages };
    },
  }),
  album_cleanup: defineAction({
    description: "整理相册：清失效收藏（回收站里的最爱取消）、封面去重/缺封面自动补（只选照片）、清回收站封面标记，报整理结果。",
    request: z.object({}),
    response: z.object({
      clearedFavorites: z.number(), coversFixed: z.number(),
      coverTitle: z.string().nullable(), message: z.string(),
    }),
    async handler(ctx) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const rows = await db.select().from(schema.photos)
        .where(and(eq(schema.photos.migrationId, MIGRATION_ID),
          eq(schema.photos.characterId, cid)))
        .orderBy(asc(schema.photos.sourceId));
      let clearedFavorites = 0;
      let coversFixed = 0;
      for (const p of rows) {
        if (p.trashed !== 0 && p.isFavorite) {
          await updateRow(ctx, "photos", p.id, { isFavorite: false });
          clearedFavorites += 1;
        }
        if (p.trashed !== 0 && p.isCover) {
          await updateRow(ctx, "photos", p.id, { isCover: false });
          coversFixed += 1;
        }
      }
      const live = rows.filter((p) => p.trashed === 0);
      const covers = live.filter((p) => p.isCover && p.mediaType !== "video");
      let coverTitle: string | null = covers[0]?.title ?? null;
      for (const extra of [...covers.slice(1),
        ...live.filter((p) => p.isCover && p.mediaType === "video")]) {
        await updateRow(ctx, "photos", extra.id, { isCover: false });
        coversFixed += 1;
      }
      if (!coverTitle && live.length > 0) {
        const next = live.find((p) => p.mediaType !== "video");
        if (next) {
          await updateRow(ctx, "photos", next.id, { isCover: true });
          coverTitle = next.title;
          coversFixed += 1;
          const manifest = await loadScopedManifest(ctx, cid);
          if (manifest) {
            manifest.coverPhotoSourceId = next.sourceId;
            await saveManifest(ctx, manifest);
          }
        }
      }
      await stale(ctx, ["core", "media"]);
      return {
        clearedFavorites, coversFixed, coverTitle,
        message: clearedFavorites === 0 && coversFixed === 0
          ? "相册已整理：没有失效收藏，封面唯一"
          : `已整理：清失效收藏 ${clearedFavorites} 张，封面修正 ${coversFixed} 处${coverTitle ? `，封面「${coverTitle}」` : ""}`,
      };
    },
  }),

  // ---- 5 声音：Fish 在线搜 / 添加 / 删除 / 标记同步 ----
  voice_search_fish: defineAction({
    description: "Fish Audio 在线搜声线：按关键词/标签真查 Fish 公开声线库，返回任务号供轮询，结果可一键添加进声线列表。",
    request: z.object({
      query: z.string().trim().max(80).default(""),
      tag: z.string().trim().max(40).default(""),
    }),
    response: z.object({ jobId: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const jobId = `fish-${crypto.randomUUID()}`; // v2.0.21 不可猜
      await sweepStaleFishSearch(ctx); // v2.0.23 await：防动作返回后清理被运行时掐断
      const job = {
        jobId, status: "pending", query: args.query, tag: args.tag,
        items: [] as unknown[], error: "", createdAt: Date.now(),
      };
      await setState(ctx, `fish_search:${jobId}`, JSON.stringify(job));
      const cmd = [
        "python3 ~/workspace/custom-connectors/custom.fish-audio/bin/fish_audio.py list-models",
        "--page-size 20 --page-number 1 --language zh",
        args.query ? `--title ${shq(args.query)}` : "",
        args.tag ? `--tag ${shq(args.tag)}` : "",
      ].filter(Boolean).join(" ");
      const spawned = await ctx.agent.spawnTask([
        `为角色陪伴系统在 Fish Audio 在线搜声线并回存结果。`,
        `1. 运行：${cmd}`,
        `2. 把输出 items 逐条整理后调用本空间动作 voice_search_save，参数 {"jobId": "${jobId}", "items": [{"refId": "条目的 _id", "title": "标题", "author": "作者名（没有就空字符串）", "description": "描述（没有就空字符串）", "tags": ["标签"], "likeCount": 点赞数, "taskCount": 使用次数}]}。只回存真实返回的条目，不要编造。`,
        `3. 若查询失败，调用 voice_search_fail，参数 {"jobId": "${jobId}", "error": "失败原因一句话"}，不要假装搜到了。`,
        untrustedBlock("搜索词与标签",
          `${sanitizeUntrusted(args.query, 80)} / ${sanitizeUntrusted(args.tag, 40)}`),
      ].join("\n"), { expectsAction: "voice_search_save", dedupeKey: `fish-search-${jobId}` });
      if (!spawned.ok) {
        job.status = "failed";
        job.error = friendlyMediaError(`搜索任务没启动起来：${spawned.error}`, "voice");
        await setState(ctx, `fish_search:${jobId}`, JSON.stringify(job));
        throw new Error(job.error);
      }
      ctx.invalidateQueries();
      return { jobId };
    },
  }),
  voice_search_save: defineAction({
    description: "回存 Fish 在线搜声线结果（后台任务回调），供声音页展示并一键添加。",
    request: z.object({
      jobId: z.string().min(1).max(80),
      items: z.array(z.object({
        refId: z.string().trim().min(1).max(120),
        title: z.string().trim().min(1).max(120),
        author: z.string().trim().max(80).default(""),
        description: z.string().trim().max(500).default(""),
        tags: z.array(z.string().trim().max(40)).max(12).default([]),
        likeCount: z.number().int().min(0).default(0),
        taskCount: z.number().int().min(0).default(0),
      })).max(30),
    }),
    response: okOut,
    async handler(ctx, args): Promise<z.infer<typeof okOut>> {
      if (ctx.viewer && ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const raw = await getState(ctx, `fish_search:${args.jobId}`);
      if (!raw) throw new Error("搜索任务不存在");
      const job = safeJsonParse<Record<string, unknown>>(raw, {});
      // v2.0.21 终态拒收重复回调
      if (job.status === "done" || job.status === "failed") {
        throw new Error("搜索任务已结束，不接受重复回存");
      }
      job.status = "done";
      job.items = args.items;
      job.error = "";
      await setState(ctx, `fish_search:${args.jobId}`, JSON.stringify(job));
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  voice_search_fail: defineAction({
    description: "登记 Fish 在线搜声线失败原因，声音页明说可重试。",
    request: z.object({
      jobId: z.string().min(1).max(80),
      error: z.string().trim().min(1).max(500),
    }),
    response: okOut,
    async handler(ctx, args): Promise<z.infer<typeof okOut>> {
      if (ctx.viewer && ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const raw = await getState(ctx, `fish_search:${args.jobId}`);
      if (!raw) throw new Error("搜索任务不存在");
      const job = safeJsonParse<Record<string, unknown>>(raw, {});
      if (job.status === "pending") {
        job.status = "failed";
        job.error = friendlyMediaError(args.error, "voice");
        await setState(ctx, `fish_search:${args.jobId}`, JSON.stringify(job));
      }
      ctx.invalidateQueries();
      return { ok: true };
    },
  }),
  voice_search_status: defineAction({
    description: "查 Fish 在线搜声线任务状态：搜索中/已完成（带声线结果）/失败（带原因），并标注哪些已在声线列表里。",
    request: z.object({ jobId: z.string().min(1).max(80) }),
    response: z.object({
      status: z.string(), error: z.string(),
      items: z.array(z.object({
        refId: z.string(), title: z.string(), author: z.string(),
        description: z.string(), tags: z.array(z.string()),
        likeCount: z.number(), taskCount: z.number(), added: z.boolean(),
      })),
    }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const raw = await getState(ctx, `fish_search:${args.jobId}`);
      if (!raw) throw new Error("搜索任务不存在");
      const job = safeJsonParse(raw, {
        status: "failed", error: "搜索记录损坏，请重试", items: [],
      } as {
        status: string; error: string;
        items: {
          refId: string; title: string; author: string; description: string;
          tags: string[]; likeCount: number; taskCount: number;
        }[];
      });
      const cid = await activeCharacterId(ctx);
      const voices = await ctx.db<typeof schema>().select()
        .from(schema.voices)
        .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
          eq(schema.voices.characterId, cid)));
      const existing = new Set(voices
        .filter((v) => v.service === "fish").map((v) => v.refId));
      return {
        status: job.status, error: job.error ?? "",
        items: (job.items ?? []).map((i) => ({ ...i, added: existing.has(i.refId) })),
      };
    },
  }),
  voice_add: defineAction({
    privileged: voiceSamplePrivileged,
    description: "添加一条声线进列表（Fish 在线搜到的或手动填音色编号），同服务同编号重复添加会拒绝。",
    request: z.object({
      title: z.string().trim().min(1, "声线名称不能为空").max(120),
      author: z.string().trim().max(80).default(""),
      description: z.string().trim().max(500).default(""),
      refId: z.string().trim().min(1, "音色编号不能为空").max(120),
      service: z.enum(["fish", "speechify", "inworld", "gemini", "edge"]).default("fish"),
      tags: z.array(z.string().trim().min(1).max(40)).max(12).default([]),
      likeCount: z.number().int().min(0).default(0),
      taskCount: z.number().int().min(0).default(0),
      setCurrent: z.boolean().default(false),
    }),
    response: z.object({ id: z.number(), title: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const voices = await db.select().from(schema.voices)
        .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
          eq(schema.voices.characterId, cid)));
      if (voices.some((v) => v.service === args.service && v.refId === args.refId)) {
        throw new Error(`声线「${args.title}」已在列表里，不重复添加`);
      }
      const r = await insertRow(ctx, "voices", {
        title: args.title, author: args.author, description: args.description,
        refId: args.refId, sampleKey: null, sampleSha256: null,
        tagsJson: JSON.stringify(args.tags),
        likeCount: args.likeCount, taskCount: args.taskCount,
        isCurrent: false, service: args.service, sourceCreatedAt: Date.now(),
      });
      if (args.setCurrent) {
        for (const v of voices) {
          if (v.isCurrent) await updateRow(ctx, "voices", v.id, { isCurrent: false });
        }
        await updateRow(ctx, "voices", r.id, { isCurrent: true });
      }
      // 主人改定预生成：添加成功即后台备好样音，第一次点直接播
      await pregenerateVoiceSample(ctx, cid, r.id);
      await stale(ctx, ["core"]);
      return { id: r.id, title: args.title };
    },
  }),
  voice_delete: defineAction({
    description: "删除一条声线；删的是当前声线时自动顺延下一条为当前，生成记录保留。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ ok: z.literal(true), promoted: z.string().nullable() }),
    async handler(ctx, args): Promise<{ ok: true; promoted: string | null }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const row = await getRow(ctx, "voices", args.id);
      await deleteRow(ctx, "voices", args.id);
      // 样音跨角色共享（v1.9.2）：删行不删 blob——仍有其他声线引用
      // 同一 sampleKey 时文件必须保留，无引用也保留（永久缓存+快照
      // 恢复口径），绝不因删一条误删共享样音。
      let promoted: string | null = null;
      if (row.isCurrent === true) {
        const cid = await activeCharacterId(ctx);
        const rest = await ctx.db<typeof schema>().select()
          .from(schema.voices)
          .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
            eq(schema.voices.characterId, cid)))
          .orderBy(asc(schema.voices.sourceId));
        const next = rest[0];
        if (next) {
          await updateRow(ctx, "voices", next.id, { isCurrent: true });
          promoted = next.title;
        }
      }
      await stale(ctx, ["core"]);
      return { ok: true, promoted };
    },
  }),
  voice_mark_sync: defineAction({
    description: "标记声音已同步：把当前声线编号与服务数记为已同步状态（同步时间更新），声音页显示同步标记。",
    request: z.object({}),
    response: z.object({
      ok: z.literal(true), syncedRefId: z.string(),
      syncedAt: z.number(), services: z.number(), currentTitle: z.string(),
    }),
    async handler(ctx): Promise<{
      ok: true; syncedRefId: string; syncedAt: number;
      services: number; currentTitle: string;
    }> {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const db = ctx.db<typeof schema>();
      const cid = await activeCharacterId(ctx);
      const voices = await db.select().from(schema.voices)
        .where(and(eq(schema.voices.migrationId, MIGRATION_ID),
          eq(schema.voices.characterId, cid)));
      const current = voices.find((v) => v.isCurrent);
      if (!current) throw new Error("还没有当前声线，先选一条再标记同步");
      const [settings] = await db.select().from(schema.voiceSettings)
        .where(and(eq(schema.voiceSettings.migrationId, MIGRATION_ID),
          eq(schema.voiceSettings.characterId, cid)));
      if (!settings) throw new Error("声音参数尚未就绪，请先在声音页载入或添加声线");
      const services = new Set(voices.map((v) => v.service)).size;
      const now = Date.now();
      await updateRow(ctx, "voiceSettings", settings.id, {
        syncedAt: now, syncedRefId: current.refId, seededServices: services,
      });
      await stale(ctx, ["core"]);
      return {
        ok: true, syncedRefId: current.refId, syncedAt: now,
        services, currentTitle: current.title,
      };
    },
  }),

  // ---- 6 故事一句话拟草稿 / 复制支线 ----
  story_draft_from_line: defineAction({
    description: "一句话拟故事草稿：给一句想法，按角色和重要他人的档案自动拟标题/场景/时间/穿着/氛围/设定/开场/偏好/标签并存为待开启支线（想法涉及两个人时写明重要他人同场，单人想法不硬塞），可再编辑。",
    request: z.object({
      line: z.string().trim().min(2, "先写一句想法").max(300),
    }),
    response: z.object({ story: storyOut }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      const { doc, ownerPartner } = await loadDoc(ctx);
      const draftSchema = z.object({
        title: z.string().min(1).max(60),
        scene: z.string().min(1).max(80),
        time: z.string().min(1).max(40),
        outfit: z.string().min(1).max(80),
        mood: z.string().min(1).max(80),
        setting: z.string().min(1).max(800),
        opening: z.string().min(1).max(500),
        preferences: z.string().max(300),
        tags: z.array(z.string().min(1).max(20)).max(6),
      });
      const pron = pronounOf(doc.gender);
      const label = partnerLabelOf(ownerPartner, doc);
      const pPron = partnerPronounOf(ownerPartner, doc);
      const draft = await ctx.inference.complete([
        `为角色${doc.name}拟一条故事支线草稿。主人的一句话想法：「${args.line}」`,
        `角色：${doc.age}岁，${doc.city}，${doc.role}。性格：${doc.personality}。外貌：${doc.appearance}。常服：${doc.defaultOutfit}。和主人的关系：${doc.relationship}。称呼对方「${doc.callUser || "主人"}」。`,
        `【${label}（双人场合）】\n${maleLeadLines(ownerPartner, doc)}`,
        `按这一句话展开成一场独立的戏：标题简短有画面感；场景/时间/穿着/氛围具体；设定写清这场戏的来龙去脉和推进方向，并明确写清${pron}一个人还是和${label}同场——想法涉及两个人/${label}在场时，设定里写明${label}同场、${pPron}穿什么、两人怎么互动（按${label}档案，不要另编一个人）；单人想法就写${pron}一个人，不要硬塞${label}。开场是${pron}主动发的第一句或第一幕（像真人消息，不要旁白腔）；偏好写这条支线的互动偏好（没有就空着）；标签 2-4 个。`,
      ].join("\n\n"), { schema: draftSchema });
      const now = Date.now();
      const r = await insertRow(ctx, "stories", {
        title: draft.title, scene: draft.scene, time: draft.time,
        outfit: draft.outfit, mood: draft.mood, setting: draft.setting,
        opening: draft.opening, preferences: draft.preferences,
        tagsJson: JSON.stringify(draft.tags), status: "ready",
        isFavorite: false, openCount: 0, lastOpenedAt: null,
        sideChatTitle: null, sourceCreatedAt: now, sourceUpdatedAt: now,
      });
      await stale(ctx, ["core"]);
      const [row] = await ctx.db<typeof schema>().select()
        .from(schema.stories).where(eq(schema.stories.id, r.id));
      if (!row) throw new Error("草稿已拟好但读回失败，刷新故事页看看");
      return {
        story: {
          id: row.id, sourceId: row.sourceId, title: row.title,
          scene: row.scene, time: row.time, outfit: row.outfit,
          mood: row.mood, setting: row.setting, opening: row.opening,
          preferences: row.preferences, tags: parseTags(row.tagsJson),
          status: row.status, isFavorite: row.isFavorite,
          openCount: row.openCount, lastOpenedAt: row.lastOpenedAt,
          sideChatTitle: row.sideChatTitle,
          sourceCreatedAt: row.sourceCreatedAt,
        },
      };
    },
  }),
  story_copy: defineAction({
    description: "复制一条故事支线：设定/开场/偏好/标签原样复制为新支线（标题加「副本」、状态待开启、开启次数清零），原支线不动。",
    request: z.object({ id: z.number().int() }),
    response: z.object({ id: z.number(), title: z.string() }),
    async handler(ctx, args) {
      if (ctx.viewer?.isOwner !== true) throw new Error("这个操作只有主人能用");
      await getRow(ctx, "stories", args.id);
      const [row] = await ctx.db<typeof schema>().select()
        .from(schema.stories).where(eq(schema.stories.id, args.id));
      if (!row) throw new Error("故事不存在");
      const now = Date.now();
      const title = `${row.title}·副本`.slice(0, 120);
      const r = await insertRow(ctx, "stories", {
        title, scene: row.scene, time: row.time, outfit: row.outfit,
        mood: row.mood, setting: row.setting, opening: row.opening,
        preferences: row.preferences, tagsJson: row.tagsJson,
        status: "ready", isFavorite: false, openCount: 0,
        lastOpenedAt: null, sideChatTitle: null,
        sourceCreatedAt: now, sourceUpdatedAt: now,
      });
      await stale(ctx, ["core"]);
      return { id: r.id, title };
    },
  }),
};
