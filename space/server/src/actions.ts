import type { ActionsModule } from "@hatch/space-sdk";
import { scenesActions } from "./scenes";
import { albumActions } from "./album";
import { roleActions } from "./role";
import { wardrobeActions } from "./wardrobe";
import { storyActions } from "./story";
import { voiceActions } from "./voice";
import { backupActions } from "./backup";
import { thumbActions } from "./thumbs";
import { manageActions } from "./manage";
import { autoBackupActions } from "./autobackup";
import { gapActions } from "./gaps";
import { proactiveActions } from "./proactive";
import { multiActions } from "./multi";
import { mallActions } from "./mall";
import { guestActions } from "./visit-guest";
import { visitActions } from "./visit-owner";

// 动作入口：按域拆文件，此处只合并各域动作表。
// 平台分享静态检查要求 plain object 直接展开（不再用包裹器函数），
// 且每个非 guest_*/venue_* 动作的 handler 第一行都显式写
// `if (ctx.viewer?.isOwner !== true) throw ...` 主人校验，
// 平台可逐个静态识别；新增动作必须照此在 handler 首行加校验。
// 4 个语音窄回调（voice_clip_save/fail、voice_search_save/fail）
// 例外：空间自己启动的后台任务回调无 viewer，只拒绝已认证非主人
// （`ctx.viewer && ctx.viewer?.isOwner !== true`），回存内部再按
// jobId 校验待处理任务存在，伪造 jobId 无效。
export const Actions = {
  ...scenesActions,
  ...albumActions,
  ...roleActions,
  ...wardrobeActions,
  ...storyActions,
  ...voiceActions,
  ...backupActions,
  ...thumbActions,
  ...manageActions,
  ...autoBackupActions,
  ...gapActions,
  ...proactiveActions,
  ...multiActions,
  ...mallActions,
  ...visitActions,
  ...guestActions,
} satisfies ActionsModule;
