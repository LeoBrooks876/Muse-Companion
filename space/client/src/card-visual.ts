// v1.8.0-P2 角色卡视觉封面：8 套柔和双色渐变 + 衬线大字/MBTI/关系
// 定位水印，消灭人物库灰底单字方块。按 cardId 哈希稳定映射，
// 同一张卡每次打开颜色一致；gender/ageGroup 微调色相分组。
export type CardVisualInput = {
  cardId: string;
  name: string;
  gender?: string;
  ageGroup?: string;
  relationMode?: string;
  mbti?: string;
};
export type CardVisual = {
  background: string;
  ink: string;
  watermark: string;
  initial: string;
};

// [起色, 止色, 深字色]：暖陶/雾蓝/玫瑰/鼠尾草/琥珀/紫藤/青瓷/砖红
const PALETTES: [string, string, string][] = [
  ["#f3d9c8", "#e3a583", "#6d3a24"],
  ["#cfdfeb", "#8fb3cc", "#274b63"],
  ["#f6d3dd", "#e79db2", "#6e2a3e"],
  ["#d8e4cf", "#a7bf97", "#3d5231"],
  ["#f3e3bc", "#dfc07e", "#66501c"],
  ["#ddd4ee", "#b3a1d6", "#453466"],
  ["#c9e4dd", "#8fbfb2", "#27544a"],
  ["#eccfc4", "#cf9a86", "#66392a"],
];

function hashOf(s: string): number {
  let h = 0;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
}

export function cardVisual(card: CardVisualInput): CardVisual {
  const h = hashOf(card.cardId || card.name);
  // 性别/年龄段只做分组偏移，不把颜色和性别强绑
  const offset = (card.gender === "male" ? 1 : card.gender === "custom" ? 3 : 0)
    + (card.ageGroup === "40-49" || card.ageGroup === "50+" ? 2 : 0);
  const pal = PALETTES[(h + offset) % PALETTES.length]
    ?? ["#f3d9c8", "#e3a583", "#6d3a24"] as [string, string, string];
  const relation = card.relationMode === "companion" ? "知己搭子"
    : card.relationMode === "romantic" ? "浪漫陪伴" : "";
  const watermark = [card.mbti, relation, card.ageGroup].filter(Boolean).join(" · ");
  return {
    background: `linear-gradient(135deg, ${pal[0]} 0%, ${pal[1]} 100%)`,
    ink: pal[2],
    watermark,
    initial: card.name.slice(0, 1) || "角",
  };
}
