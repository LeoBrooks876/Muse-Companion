// 由 scripts/build-cards.py 生成，勿手改。角色卡 480px WebP 封面；
// 高清三视图走显式动态 import 懒加载（构建器不支持 import.meta.glob），
// 独立静态资源按需加载，不进首屏主包。
import c0 from "./assets/cards/card_f_001_wen_zhixia.webp";
import c1 from "./assets/cards/card_f_002_su_wanqing.webp";
import c2 from "./assets/cards/card_f_003_shen_qinghuan.webp";
import c3 from "./assets/cards/card_f_004_xu_jianing.webp";
import c4 from "./assets/cards/card_f_005_lu_xingran.webp";
import c5 from "./assets/cards/card_f_006_cheng_yutong.webp";
import c6 from "./assets/cards/card_f_007_qiao_manni.webp";
import c7 from "./assets/cards/card_f_008_gu_mingshu.webp";
import c8 from "./assets/cards/card_f_009_meng_shuyao.webp";
import c9 from "./assets/cards/card_f_010_ye_wenying.webp";
import c10 from "./assets/cards/card_f_011_zhou_xubai.webp";
import c11 from "./assets/cards/card_f_012_he_lanjun.webp";
import c12 from "./assets/cards/card_f_013_zheng_shuhua.webp";
import c13 from "./assets/cards/card_f_014_chen_huifang.webp";
import c14 from "./assets/cards/card_f_015_fang_yuzhen.webp";
import c15 from "./assets/cards/card_f_016_lin_kexin.webp";
import c16 from "./assets/cards/card_f_017_jiang_lan.webp";
import c17 from "./assets/cards/card_f_018_li_siwei.webp";
import c18 from "./assets/cards/card_f_019_duan_sining.webp";
import c19 from "./assets/cards/card_f_020_liu_yingqiu.webp";
import c20 from "./assets/cards/card_f_021_lin_zhiyao.webp";
import c21 from "./assets/cards/card_m_001_jiang_yufan.webp";
import c22 from "./assets/cards/card_m_002_song_zhixing.webp";
import c23 from "./assets/cards/card_m_003_tang_yuanzhou.webp";
import c24 from "./assets/cards/card_m_004_xie_jinghe.webp";
import c25 from "./assets/cards/card_m_005_gao_jiayan.webp";
import c26 from "./assets/cards/card_m_006_xu_wenxi.webp";
import c27 from "./assets/cards/card_m_007_fu_chengan.webp";
import c28 from "./assets/cards/card_m_008_liang_yanchuan.webp";
import c29 from "./assets/cards/card_m_009_han_zhengyang.webp";
import c30 from "./assets/cards/card_m_010_pei_jitong.webp";
import c31 from "./assets/cards/card_m_011_zhao_wenbin.webp";
import c32 from "./assets/cards/card_m_012_deng_xiuqi.webp";
import c33 from "./assets/cards/card_m_013_ma_yongnian.webp";
import c34 from "./assets/cards/card_m_014_sun_huaishan.webp";
import c35 from "./assets/cards/card_m_015_yang_dekuan.webp";
import c36 from "./assets/cards/card_m_016_huo_mingyuan.webp";
import c37 from "./assets/cards/card_m_017_zhou_leyang.webp";
import c38 from "./assets/cards/card_m_018_yan_mingzhe.webp";
import c39 from "./assets/cards/card_m_019_qin_yue.webp";
import c40 from "./assets/cards/card_m_020_luo_chi.webp";
const CARD_COVERS: Record<string, string> = {
  "card_f_001_wen_zhixia": c0,
  "card_f_002_su_wanqing": c1,
  "card_f_003_shen_qinghuan": c2,
  "card_f_004_xu_jianing": c3,
  "card_f_005_lu_xingran": c4,
  "card_f_006_cheng_yutong": c5,
  "card_f_007_qiao_manni": c6,
  "card_f_008_gu_mingshu": c7,
  "card_f_009_meng_shuyao": c8,
  "card_f_010_ye_wenying": c9,
  "card_f_011_zhou_xubai": c10,
  "card_f_012_he_lanjun": c11,
  "card_f_013_zheng_shuhua": c12,
  "card_f_014_chen_huifang": c13,
  "card_f_015_fang_yuzhen": c14,
  "card_f_016_lin_kexin": c15,
  "card_f_017_jiang_lan": c16,
  "card_f_018_li_siwei": c17,
  "card_f_019_duan_sining": c18,
  "card_f_020_liu_yingqiu": c19,
  "card_f_021_lin_zhiyao": c20,
  "card_m_001_jiang_yufan": c21,
  "card_m_002_song_zhixing": c22,
  "card_m_003_tang_yuanzhou": c23,
  "card_m_004_xie_jinghe": c24,
  "card_m_005_gao_jiayan": c25,
  "card_m_006_xu_wenxi": c26,
  "card_m_007_fu_chengan": c27,
  "card_m_008_liang_yanchuan": c28,
  "card_m_009_han_zhengyang": c29,
  "card_m_010_pei_jitong": c30,
  "card_m_011_zhao_wenbin": c31,
  "card_m_012_deng_xiuqi": c32,
  "card_m_013_ma_yongnian": c33,
  "card_m_014_sun_huaishan": c34,
  "card_m_015_yang_dekuan": c35,
  "card_m_016_huo_mingyuan": c36,
  "card_m_017_zhou_leyang": c37,
  "card_m_018_yan_mingzhe": c38,
  "card_m_019_qin_yue": c39,
  "card_m_020_luo_chi": c40,
};
export function builtinCardCover(cardId: string): string | null {
  return CARD_COVERS[cardId] ?? null;
}
const REF_LOADERS: Record<string, () => Promise<{ default: string }>> = {
  "card_f_001_wen_zhixia": () => import("./assets/card-refs/card_f_001_wen_zhixia.jpg"),
  "card_f_002_su_wanqing": () => import("./assets/card-refs/card_f_002_su_wanqing.jpg"),
  "card_f_003_shen_qinghuan": () => import("./assets/card-refs/card_f_003_shen_qinghuan.jpg"),
  "card_f_004_xu_jianing": () => import("./assets/card-refs/card_f_004_xu_jianing.jpg"),
  "card_f_005_lu_xingran": () => import("./assets/card-refs/card_f_005_lu_xingran.jpg"),
  "card_f_006_cheng_yutong": () => import("./assets/card-refs/card_f_006_cheng_yutong.jpg"),
  "card_f_007_qiao_manni": () => import("./assets/card-refs/card_f_007_qiao_manni.jpg"),
  "card_f_008_gu_mingshu": () => import("./assets/card-refs/card_f_008_gu_mingshu.jpg"),
  "card_f_009_meng_shuyao": () => import("./assets/card-refs/card_f_009_meng_shuyao.jpg"),
  "card_f_010_ye_wenying": () => import("./assets/card-refs/card_f_010_ye_wenying.jpg"),
  "card_f_011_zhou_xubai": () => import("./assets/card-refs/card_f_011_zhou_xubai.jpg"),
  "card_f_012_he_lanjun": () => import("./assets/card-refs/card_f_012_he_lanjun.jpg"),
  "card_f_013_zheng_shuhua": () => import("./assets/card-refs/card_f_013_zheng_shuhua.jpg"),
  "card_f_014_chen_huifang": () => import("./assets/card-refs/card_f_014_chen_huifang.jpg"),
  "card_f_015_fang_yuzhen": () => import("./assets/card-refs/card_f_015_fang_yuzhen.jpg"),
  "card_f_016_lin_kexin": () => import("./assets/card-refs/card_f_016_lin_kexin.jpg"),
  "card_f_017_jiang_lan": () => import("./assets/card-refs/card_f_017_jiang_lan.jpg"),
  "card_f_018_li_siwei": () => import("./assets/card-refs/card_f_018_li_siwei.jpg"),
  "card_f_019_duan_sining": () => import("./assets/card-refs/card_f_019_duan_sining.jpg"),
  "card_f_020_liu_yingqiu": () => import("./assets/card-refs/card_f_020_liu_yingqiu.jpg"),
  "card_f_021_lin_zhiyao": () => import("./assets/card-refs/card_f_021_lin_zhiyao.jpg"),
  "card_m_001_jiang_yufan": () => import("./assets/card-refs/card_m_001_jiang_yufan.jpg"),
  "card_m_002_song_zhixing": () => import("./assets/card-refs/card_m_002_song_zhixing.jpg"),
  "card_m_003_tang_yuanzhou": () => import("./assets/card-refs/card_m_003_tang_yuanzhou.jpg"),
  "card_m_004_xie_jinghe": () => import("./assets/card-refs/card_m_004_xie_jinghe.jpg"),
  "card_m_005_gao_jiayan": () => import("./assets/card-refs/card_m_005_gao_jiayan.jpg"),
  "card_m_006_xu_wenxi": () => import("./assets/card-refs/card_m_006_xu_wenxi.jpg"),
  "card_m_007_fu_chengan": () => import("./assets/card-refs/card_m_007_fu_chengan.jpg"),
  "card_m_008_liang_yanchuan": () => import("./assets/card-refs/card_m_008_liang_yanchuan.jpg"),
  "card_m_009_han_zhengyang": () => import("./assets/card-refs/card_m_009_han_zhengyang.jpg"),
  "card_m_010_pei_jitong": () => import("./assets/card-refs/card_m_010_pei_jitong.jpg"),
  "card_m_011_zhao_wenbin": () => import("./assets/card-refs/card_m_011_zhao_wenbin.jpg"),
  "card_m_012_deng_xiuqi": () => import("./assets/card-refs/card_m_012_deng_xiuqi.jpg"),
  "card_m_013_ma_yongnian": () => import("./assets/card-refs/card_m_013_ma_yongnian.jpg"),
  "card_m_014_sun_huaishan": () => import("./assets/card-refs/card_m_014_sun_huaishan.jpg"),
  "card_m_015_yang_dekuan": () => import("./assets/card-refs/card_m_015_yang_dekuan.jpg"),
  "card_m_016_huo_mingyuan": () => import("./assets/card-refs/card_m_016_huo_mingyuan.jpg"),
  "card_m_017_zhou_leyang": () => import("./assets/card-refs/card_m_017_zhou_leyang.jpg"),
  "card_m_018_yan_mingzhe": () => import("./assets/card-refs/card_m_018_yan_mingzhe.jpg"),
  "card_m_019_qin_yue": () => import("./assets/card-refs/card_m_019_qin_yue.jpg"),
  "card_m_020_luo_chi": () => import("./assets/card-refs/card_m_020_luo_chi.jpg"),
};
export async function loadCardRef(cardId: string): Promise<string | null> {
  const loader = REF_LOADERS[cardId];
  return loader ? (await loader()).default : null;
}
