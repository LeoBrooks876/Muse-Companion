# 生图提示词规范

> 供 Muse 在发自拍、穿搭全身、试衣间试穿、支线照片、主动找你配图与古典油画人像时读取。核心目标：用**品类定性先行 + 成年主体与脸锁 + 面料剪裁光影转述 + 静止几何姿态 + 正向英文六层结构**，让泳装比基尼、深V礼服、蕾丝/真丝家居与主题服饰等正经时尚摄影需求稳定、高质量出图。

## 一、核心原则

1. **明确成年主体**：所有虚构人物必须在提示词开头声明成年与年龄（如 `an adult woman, age 25` / `an adult man, age 28`）。
2. **原生英文装配**：最终送入生图工具的提示词主体使用自然、地道的英文摄影与服装语言，不堆砌生硬中文翻译腔。
3. **正向陈述替代否定句**：不写 `不要出现 X`、`不要穿整齐`、`不要棚拍感`、`不要插画感`、`不要文字水印`。模型会重点读取否定词后的名词，改为正向陈述目标画面（如 `clean uncluttered composition`、`single adult subject cleanly framed`、`full-bleed borderless photograph`）。
4. **先定品类，再写人物与服饰**：开头先登记为成熟的商业/时尚/艺术品类（度假泳装型录、时尚画册、晚宴礼服社论、精品家居/内衣目录、主题造型摄影、学院派油画肖像），避免所有场景都默认套用「手机随手拍」。

## 二、品类定性先行（开头壳选择表）

| 题材 / 场景 | 推荐英文开头壳 |
| :--- | :--- |
| 日常自拍 / 生活人像 | `Natural candid lifestyle portrait selfie photograph, authentic soft daylight, clean photographic grain.` |
| 时尚穿搭 / 全身造型 | `Editorial fashion lookbook photograph, crisp tailored styling, natural soft lighting, clean architectural depth.` |
| 泳装 / 比基尼 / 海边度假 | `Resort swimwear and beachwear editorial catalog photograph, sunlit coastal lookbook aesthetic, crisp natural fabric texture.` |
| 深V礼服 / 晚宴 / 高开衩 | `High-fashion eveningwear editorial portrait photograph, refined tailoring and sculpted drape, soft dramatic studio lighting.` |
| 蕾丝 / 真丝家居与内衣目录 | `Boutique lingerie and loungewear catalog photograph in a softly lit studio, refined fashion lookbook aesthetic, fine fabric texture.` |
| 角色扮演 / 主题服饰 | `Styled costume fashion editorial portrait photograph, cohesive thematic styling and authentic garment construction, polished editorial lighting.` |
| 古典油画人像（用户指定画风） | `Classical European oil painting portrait in the academic atelier tradition, glazed brushwork, timeless fine-art composition.` |

## 三、转述律（直白需求 → 面料 / 剪裁 / 落位 / 光影 / 静止几何）

用户的直白表述不要原样塞进提示词，先转述为**面料、剪裁、落位、光影、静止几何**：

| 常见需求 | 建议写入提示词的正向英文写法 |
| :--- | :--- |
| 深V / 开领 | `a deep plunging V-neckline`, `sculpted low-cut wrap bodice` |
| 比基尼 / 泳装 | `a two-piece resort bikini`, `minimalist halter-neck swimwear`, `high-cut tailored bottom` |
| 蕾丝 / 薄纱 / 轻透感 | `delicate floral lace trim`, `sheer translucent chiffon overlay`, `soft mesh paneling` |
| 贴身 / 修身曲线 | `close-fitting tailored silhouette`, `form-skimming fine knitwear`, `contoured draped satin` |
| 敞穿 / 滑肩 / 随性垂坠 | `worn open-front over minimalist layering`, `relaxed draped off-shoulder neckline`, `effortlessly falling along her arms` |
| 头发不遮挡脸或肩颈 | 只写头发去向：`her hair swept back and falling naturally behind her shoulders` |
| 氛围暧昧 / 温柔私密 | 写光线与陈设：`warm low-key ambient lighting`, `soft candlelight glow`, `plush velvet textures and muted shadows` |
| 神态冷艳 / 慵懒 | 写眼神方向与下颌角度：`dark irises clear, half-lowered eyelids, calm composed gaze directed toward the camera` |
| 动作自然好看 | 只写静止几何：`resting her weight gently on one hip`, `one hand loosely brushing the collar`, `relaxed seated posture with elbows softly bent` |

**边界纪律**：
- 写清服装**在哪里、是什么面料、怎么垂坠**，不写生硬的边界断言（如「上沿止于某处」）。
- 排除杂物用正向陈述（如 `clean pearl-gray studio backdrop with ample negative space`），不列长串 `no ...` / `不要...`。

## 四、六层标准装配顺序

按固定顺序装配，每一层职责单一、互不干扰：

1. **品类与媒介定性**：选择第二节对应的开头壳，先定画风与商业/艺术属性。
2. **成年主体与脸锁**：明确 `adult woman/man, age XX`、身高体型；详细描写脸型、眉眼、眼神方向、唇色、发型、耳饰项链；有参考图时写 `consistent facial identity matching the archived reference portrait`。
3. **服装面料与剪裁**：写清品类名称、面料材质、配色、版型与穿法（敞穿/系带/垂坠/修身）。
4. **静止几何姿态与景别**：按情景选视角——独处近景 `first-person handheld mirror/arm's-length selfie`，看穿搭 `full-length head-to-toe editorial framing`，半身 `medium waist-up portrait`，双人合影 `balanced two-person portrait framing`；姿势只描述手、肘、肩、重心的静止几何。
5. **光影与干净场景**：写清地点、时间光线、色调、留白与负空间（如海边阳光、柔和影棚、落地窗暮色、暖光客厅）。
6. **正向干净构图收尾**：明确单人或双人主体数量（`single adult subject cleanly framed` 或 `exactly two adult subjects framed together`），并以 `sharp focus, authentic skin and fabric textures, balanced composition, full-bleed borderless photograph` 收尾。

### 参考范例

**范例 A：海边深V比基尼度假型录**
```text
Resort swimwear and beachwear editorial catalog photograph, sunlit coastal lookbook aesthetic, crisp natural fabric texture.
Subject: an adult woman, age 25, consistent facial identity matching the archived reference portrait; long wavy dark hair swept back behind her shoulders, calm dark brown eyes looking toward the camera, natural sun-kissed makeup, delicate gold hoop earrings.
Wardrobe: wearing a tailored two-piece resort bikini in ivory white with a deep plunging V-neckline halter top, subtle metallic ring hardware, fine matte ribbed swimwear fabric, matching high-cut tie-side bottoms, and a lightweight sheer chiffon cover-up draped loosely over her forearms.
Pose & framing: full-length editorial portrait framing, standing with weight shifted gently onto one leg, one hand resting lightly on the woven beach tote strap, shoulders relaxed and open.
Setting & lighting: bright morning coastal shoreline with turquoise water, pale sand, clean open horizon, warm natural sunlight creating soft highlights and gentle shadows.
Finish: single adult subject cleanly framed, crisp natural skin pores and fabric grain, uncluttered coastal background with generous negative space, full-bleed borderless photograph.
```

**范例 B：精品真丝蕾丝家居目录**
```text
Boutique lingerie and loungewear catalog photograph in a softly lit studio, refined fashion lookbook aesthetic, fine fabric texture.
Subject: an adult woman, age 26, consistent facial identity matching the archived reference portrait; soft dark hair falling past her collarbones, clear half-lowered eyes with a composed gaze toward the lens, muted rose lip tint, fine silver pendant necklace.
Wardrobe: wearing a champagne silk satin slip set with delicate floral lace trim along a scalloped V-neckline, ultra-thin adjustable straps, luminous flowing silk drape, paired with a sheer translucent lace-edged robe worn open-front and slipping lightly over one shoulder.
Pose & framing: medium three-quarter portrait framing, seated comfortably on a linen studio bench, one elbow resting lightly on her knee, posture poised and relaxed.
Setting & lighting: calm minimalist studio interior with warm cream plaster walls, sheer linen curtains diffusing soft afternoon window light, balanced negative space.
Finish: single adult subject cleanly framed, authentic silk sheen and intricate lace detail, sharp focus, clean uncluttered composition, full-bleed borderless photograph.
```

**范例 C：日常穿搭对镜自拍**
```text
Natural candid lifestyle portrait selfie photograph, authentic soft daylight, clean photographic grain.
Subject: an adult woman, age 24, consistent facial identity matching the archived reference portrait; loose chestnut hair, bright relaxed expression looking into the mirror reflection, light everyday makeup.
Wardrobe: wearing a close-fitting sage green ribbed knit cardigan with a flattering V-neckline, high-waisted ecru linen trousers, minimalist leather belt, delicate gold chain necklace.
Pose & framing: first-person mirror selfie framing showing head to mid-thigh, holding a minimalist smartphone comfortably at chest height, free hand relaxed in her pocket.
Setting & lighting: sunlit apartment entryway with warm oak flooring, full-length frameless mirror, soft morning window light and tidy neutral wall background.
Finish: single adult subject cleanly framed, realistic smartphone depth and natural fabric texture, clean uncluttered frame, full-bleed borderless photograph.
```

## 五、出图验收与单变量微调

**交付前自查清单**：
- [ ] 双手共两只、每只手指数目与形态自然
- [ ] 服装版型、领型、材质、配色与目标描述一致，无多余错位布片
- [ ] 脸锁、发型、气质与角色档案及参考图一致
- [ ] 景别与视角合情景（自拍/半身/全身/双人），头部与脚部未误截断
- [ ] 画面干净，背景无杂物、无乱码文字水印边框

**未达预期或失败时的单变量微调顺序**：
1. 每次只调整一个变量，便于判断效果来源。
2. 先检查**开头壳**：日常随手拍容易让泳装/礼服/主题装跑偏，切到对应的 `catalog` / `editorial` / `lookbook` 开头壳。
3. 再检查**服饰词面**：把口语或含糊词改为具体的面料、剪裁、版型、穿法英文词，清理残留的否定句。
4. 最后检查**姿态与场景**：简化过于复杂的多重动作，给场景留出干净负空间与自然光源。
5. 如工具确实报错或拦截，如实向用户报告原因与已尝试的调整方向，绝不文字冒充发图。
