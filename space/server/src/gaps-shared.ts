import { z, type Ctx } from "@hatch/space-sdk";
import { activeCharacterId } from "./shared";
import { registerManifestMedia } from "./crud";
import { characterDocOut, patchCharacterDoc } from "./role";

// gaps/proactive 共用小工具（v1.7.2 拆分 gaps.ts 时抽出，单一出处）。

export type Doc = z.infer<typeof characterDocOut>;
export const okOut = z.object({ ok: z.literal(true) });

export { stale } from "./shared";

export async function saveDocPatch(ctx: Ctx, patch: Partial<Doc>, characterId?: string): Promise<Doc> {
  const cid = characterId ?? await activeCharacterId(ctx);
  return patchCharacterDoc(ctx, cid, () => patch);
}

export async function registerMedia(
  ctx: Ctx, key: string, sha256: string, contentType: string,
) {
  await registerManifestMedia(ctx, await activeCharacterId(ctx), key, sha256, contentType);
}

