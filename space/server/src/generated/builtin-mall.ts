// 由 scripts/build-mall.py 从 mall/ 编译生成，勿手改。
// 商品按 rating 分目录存放（mall/general、mall/adult），
// 抽净版时整目录移除 adult 后重跑本脚本即可。
export const BUILTIN_MALL_HASH = "abc7bd98d5cb42a4aa92e697cfbd3c2e38d585273019ab470982fd81d038ad86";
export type BuiltinMallItem = {
  itemId: string; name: string; gender: string;
  ageGroups: string[]; traitTags: string[]; styleTags: string[];
  season: string; occasion: string; pieces: string; colors: string;
  description: string; rating: string; coverSha256: string | null;
};
export const BUILTIN_MALL_ITEMS: BuiltinMallItem[] = [
  {
    "itemId": "mall-04d19fd8",
    "name": "鼠尾草绿绗缝睡衣套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 鼠尾草绿菱格绗缝翻领睡衣上衣：纽扣门襟、白边滚边、贴袋\n2. 同色绗缝宽松长裤\n3. 象牙白短袜与鼠尾草绿家居拖鞋",
    "colors": "鼠尾草绿、象牙白",
    "description": "鼠尾草绿绗缝睡衣套装：菱格绗缝翻领纽扣上衣白边滚边，同色宽松长裤，家居拖鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "67bc42a49e4e8cef68cee7bb577746b4816c3a9826cc71dfe594c2f6e3e076be"
  },
  {
    "itemId": "mall-0731acfa",
    "name": "落肩开衫休日穿搭",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚"
    ],
    "styleTags": [
      "温柔",
      "知性",
      "慵懒",
      "居家"
    ],
    "season": "四季",
    "occasion": "日常",
    "pieces": "1. 丁香紫方领罗纹背心：宽肩带，短款露腰\n2. 象牙白开衫：滑落肩头堆在手臂上\n3. 奶油白阔腿长裤：抽绳腰，垂坠宽松",
    "colors": "丁香紫、象牙白、奶油白",
    "description": "落肩开衫休日穿搭：丁香紫方领宽肩带短款背心露腰，象牙白开衫滑落肩头，奶油白抽绳阔腿长裤，休闲日常感。",
    "rating": "general",
    "coverSha256": "0a1c1cba455ee6c63d33a5691f9ce9727c103ad34d9352989a9c631bf7ea1216"
  },
  {
    "itemId": "mall-0af6afdf",
    "name": "给食衣",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 白色给食罩衣：长袖，背面系带开襟，正面双口袋\n2. 白色给食帽、蓝白室内鞋",
    "colors": "全白、蓝",
    "description": "白色给食衣：23 岁成年女性穿着白色长袖给食罩衣、背面系带、正面双口袋，白色给食帽，蓝白室内鞋。",
    "rating": "general",
    "coverSha256": "306789ee36b664acfce14963479a6647ff95d8b546e4b0e4c65c3456615d261d"
  },
  {
    "itemId": "mall-12f2e5c1",
    "name": "体操服",
    "gender": "female",
    "ageGroups": [
      "18-22",
      "23-29"
    ],
    "traitTags": [
      "舒展防束缚"
    ],
    "styleTags": [
      "元气",
      "飒爽"
    ],
    "season": "四季",
    "occasion": "运动",
    "pieces": "1. 白色圆领短袖 T 恤：藏青领口袖口滚边\n2. 藏青运动短裤：松紧腰",
    "colors": "白、藏青",
    "description": "成人 cosplay 体操服：23 岁明确成年女性穿着白色圆领短袖 T 恤、藏青滚边，藏青运动短裤。",
    "rating": "general",
    "coverSha256": "cc190b7b8b346765b6a7008b7e674d3c6d7a6d8bfb79115528a4f3b18fb3d16c"
  },
  {
    "itemId": "mall-1472ddf3",
    "name": "迷你裙警察",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "利落重质感",
      "角色扮演趣味"
    ],
    "styleTags": [
      "元气",
      "飒爽",
      "角色扮演"
    ],
    "season": "春夏",
    "occasion": "角色扮演",
    "pieces": "1. 藏青警帽：银色星徽\n2. 藏青短袖警服上衣：收腰，银星徽\n3. 藏青迷你裙\n4. 黑色腰带：手铐、对讲机、腰包\n5. 黑色过膝长靴",
    "colors": "藏青、黑、银",
    "description": "美式迷你裙警察装：藏青警帽银星徽，藏青收腰短袖警服上衣，藏青迷你裙，黑色腰带挂手铐对讲机，黑色过膝长靴。",
    "rating": "general",
    "coverSha256": "4719a90b07686c520467debf2e04d9c6bf307473bca7ef117e398e524b91374f"
  },
  {
    "itemId": "mall-1b2d0a3e",
    "name": "学校泳装",
    "gender": "female",
    "ageGroups": [
      "18-22",
      "23-29"
    ],
    "traitTags": [
      "日常百搭"
    ],
    "styleTags": [
      "日常"
    ],
    "season": "春夏",
    "occasion": "运动",
    "pieces": "1. 藏青连体泳装：宽肩带，U 型领，背面大 U 露背",
    "colors": "藏青",
    "description": "成人 cosplay 学校泳装：23 岁明确成年女性穿着藏青宽肩带连体泳装、U 型领、背面大 U 露背。",
    "rating": "general",
    "coverSha256": "9065b63ffec79f24a4b16805081befffe370a35fb384d382f5efed1de106c8f2"
  },
  {
    "itemId": "mall-1d02e34f",
    "name": "男友大衬衫",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "宅家松弛"
    ],
    "styleTags": [
      "知性",
      "慵懒",
      "居家"
    ],
    "season": "四季",
    "occasion": "居家",
    "pieces": "1. 白色大号衬衫：落肩，长袖袖口余量大，领口敞开，圆弧下摆长至大腿，棉质府绸",
    "colors": "全白",
    "description": "男友大衬衫：白色大号落肩衬衫，领口敞开、长袖盖过手背、下摆长至大腿，棉质面料宽松垂坠，双腿裸露。",
    "rating": "general",
    "coverSha256": "a8151045be8d3949d69b69858539ccc988abe87027b298a412a9d673d7065069"
  },
  {
    "itemId": "mall-258951b2",
    "name": "纸箱裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "角色扮演"
    ],
    "season": "春夏",
    "occasion": "角色扮演",
    "pieces": "1. 棕色纸箱板连衣裙：吊带红蝴蝶结，束身，层叠纸板裙摆印易碎、雨伞、回收标志，红白警示胶带边，荷叶边裙底，背面红丝带绑带\n2. 红蝴蝶结发饰、纸箱手提包、荷叶边袖套",
    "colors": "纸箱棕、红、白",
    "description": "纸箱裙：棕色瓦楞纸箱板吊带连衣裙、红蝴蝶结肩带与腰带、层叠纸板裙摆印易碎雨伞标志、荷叶边裙底，纸箱手提包。",
    "rating": "general",
    "coverSha256": "fc66a3d1cfae1789a416348ecc882e62e7ab8345a7799b7feb482f7293fcf73e"
  },
  {
    "itemId": "mall-316c2b38",
    "name": "白色比基尼度假套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "天然亲肤透气"
    ],
    "styleTags": [
      "日常"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 白色挂脖三角比基尼\n2. 金色圆环金具连接肩带与裤侧\n3. 外搭白色透视宽松罩衫",
    "colors": "见部件",
    "description": "白色度假比基尼：白色挂脖三角比基尼、金色圆环金具连接肩带与裤侧，外搭白色透视宽松罩衫。",
    "rating": "general",
    "coverSha256": "d9a613966cac04fc857743b233d4cd4272ef6973bd608306bc543878e122379a"
  },
  {
    "itemId": "mall-33537fc3",
    "name": "青紫魔法使裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "节日氛围感"
    ],
    "styleTags": [
      "知性",
      "节日"
    ],
    "season": "四季",
    "occasion": "节日",
    "pieces": "1. 青紫渐变蓬蓬长裙：束身胸衣，层叠荷叶边裙摆，银线刺绣\n2. 半透明披肩斗篷：层叠荷叶边\n3. 淡紫大蝴蝶结发饰、星星魔法杖、淡蓝高跟鞋",
    "colors": "青紫、淡紫、淡蓝、银",
    "description": "青紫魔法使裙：青紫渐变束身蓬蓬长裙、层叠荷叶边裙摆银线刺绣，半透明层叠披肩斗篷，淡紫大蝴蝶结发饰，手持星星魔法杖。",
    "rating": "general",
    "coverSha256": "0549bc55445c5b4a307b3d16e08d33ed92009dea9e73919ae3452bb13bc5769a"
  },
  {
    "itemId": "mall-336d1f66",
    "name": "没电娘",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 黑黄电池主题连衣裙：抹胸，胸前低电量电池图标，荷叶边层叠短裙，黄黑警示条纹，充电线垂带\n2. 头饰：电池链发箍\n3. 颈圈：插头吊坠\n4. 荷叶边袖套、过膝袜、黑黄系带靴",
    "colors": "黑、黄、白、红（低电量）",
    "description": "没电娘电池裙：黑黄抹胸连衣裙、胸前低电量电池图标、黄黑警示条纹荷叶边层叠短裙、充电线垂带，电池发箍，插头吊坠颈圈，黑黄系带靴。",
    "rating": "general",
    "coverSha256": "f87ee61e5e844d718da846fab4969da98a340864d44b8e6aa439a7a16f516f3e"
  },
  {
    "itemId": "mall-40c366d1",
    "name": "圣诞连衣裙套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "节日氛围感"
    ],
    "styleTags": [
      "御姐",
      "节日"
    ],
    "season": "秋冬",
    "occasion": "节日",
    "pieces": "1. 红色丝绒连衣裙：V 领白色毛边，胸前两颗白色绒球，泡泡短袖袖口白毛边\n2. 收腰裙身：黑色皮腰带配金色方扣，百褶短裙，下摆一圈白色长毛边；背面中缝拉链\n3. 圣诞帽：红色丝绒，白毛边帽檐，帽尖垂白色绒球\n4. 黑色长靴：及膝，靴口一圈白色毛边，粗高跟，圆头\n5. 材质：裙身帽子红色丝绒、毛边白色仿毛、腰带长靴黑色合成皮革、扣件金色金属",
    "colors": "红（连衣裙、圣诞帽）、白（领口袖口裙摆毛边、绒球、靴口毛边）、黑（腰带、长靴）、金（腰带方扣）",
    "description": "圣诞连衣裙套装：红色丝绒连衣裙 V 领白毛边、胸前两颗白色绒球、泡泡短袖白毛边袖口，黑色皮腰带金色方扣收腰，百褶短裙白毛边下摆，红色圣诞帽白毛边垂绒球，黑色及膝长靴靴口白毛边粗高跟；23 岁成年女性穿着。",
    "rating": "general",
    "coverSha256": "9b7972d0ab4c733d570f8daaa241d99b0cfdbd68576b8d0eb864e447367c66d2"
  },
  {
    "itemId": "mall-435472a7",
    "name": "红裙特工",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "利落重质感",
      "天然亲肤透气",
      "保暖耐穿得体"
    ],
    "styleTags": [
      "温柔",
      "御姐",
      "知性",
      "飒爽"
    ],
    "season": "秋冬",
    "occasion": "角色扮演",
    "pieces": "1. 酒红高领长袖罗纹针织连衣裙：贴身包臀短裙\n2. 黑色战术背带：胸前交叉绑带\n3. 黑色腰带枪套：斜跨腰带，大腿绑带枪套\n4. 黑色手套、黑色大腿袜带",
    "colors": "酒红、深酒红、黑、金属灰",
    "description": "红裙特工装：酒红高领长袖罗纹针织贴身包臀短裙，黑色战术交叉背带，斜跨腰带配大腿枪套，黑色手套。",
    "rating": "general",
    "coverSha256": "319a10e85fd9309f0289af4eb4ce2bb9a934c1828016f74d6381558a77e3800e"
  },
  {
    "itemId": "mall-44011c10",
    "name": "巫女装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "复古",
      "新中式",
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 白色广袖上衣：红色滚边，袖口红绳流苏，露肩设计\n2. 红色绯袴短裙：腰间大蝴蝶结\n3. 白色足袋袜、黑色高底木屐红鼻绪",
    "colors": "白、红、黑",
    "description": "红白巫女装：白色露肩广袖上衣红色滚边、袖口红绳流苏，红色绯袴短裙腰间大蝴蝶结，白色足袋袜，黑色高底木屐。",
    "rating": "general",
    "coverSha256": "c385138829dcd6e3dd86790287f8fdde884f9a2088b7abc4ddf5e08263d375a6"
  },
  {
    "itemId": "mall-4b6dcede",
    "name": "粉色毛绒睡袍家居服套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 灰粉色毛绒长睡袍：青果领、腰带系结、两侧贴袋、长至小腿\n2. 象牙白华夫格长袖上衣\n3. 象牙白华夫格宽松长裤\n4. 灰粉色毛绒家居拖鞋",
    "colors": "灰粉、象牙白",
    "description": "粉色毛绒睡袍家居服套装：灰粉色毛绒长睡袍青果领腰带系结，内搭象牙白华夫格长袖上衣与宽松长裤，灰粉色毛绒拖鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "0284852facaccee369531914081656834fb38b30c9dd1ead8246d91fb7c57235"
  },
  {
    "itemId": "mall-540971d1",
    "name": "蓝灰毛绒家居连衣裙套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 蓝灰色毛绒长袖连衣裙：圆领、宽松直筒、长至小腿、两侧口袋\n2. 深灰色打底裤\n3. 奶油白毛绒家居鞋与短袜",
    "colors": "蓝灰、深灰、奶油白",
    "description": "蓝灰毛绒家居连衣裙套装：蓝灰色毛绒圆领长袖连衣裙宽松直筒长至小腿，深灰打底裤，奶油白毛绒家居鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "1cd09dd397b0a6ff5fa63df8676ac71fd357240be495ddbbbbf249d36137a6ef"
  },
  {
    "itemId": "mall-5cf8549b",
    "name": "僵尸娘",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "节日氛围感"
    ],
    "styleTags": [
      "节日"
    ],
    "season": "四季",
    "occasion": "节日",
    "pieces": "1. 深蓝清朝官服风短裙：立领胸口镂空，宽袖金纹刺绣，腰带，裙摆波浪金纹，背面刺绣方补\n2. 黑色官帽：红缨穗\n3. 黄色符纸：腰间垂挂\n4. 黑色短靴",
    "colors": "深蓝、黑、红、金、黄",
    "description": "僵尸娘装：深蓝清朝官服风短裙、立领胸口镂空、宽袖金纹刺绣、腰间垂挂黄色符纸，黑色官帽红缨穗，黑色短靴。",
    "rating": "general",
    "coverSha256": "f4a5ca973994243299ab5d2ee7e4c3f65b970893d4501ebea2e429b95c8d8701"
  },
  {
    "itemId": "mall-689335a4",
    "name": "南瓜小恶魔裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "节日氛围感"
    ],
    "styleTags": [
      "节日"
    ],
    "season": "春夏",
    "occasion": "节日",
    "pieces": "1. 黑色吊带裙：蕾丝边，橙色滚边，橙色南瓜蝴蝶结腰带，双层裙摆橙色衬裙\n2. 黑橙恶魔翅膀、橙色恶魔角发箍、恶魔尾巴、蕾丝袖套",
    "colors": "黑、南瓜橙、黑蕾丝",
    "description": "南瓜小恶魔裙：黑色蕾丝边吊带裙、橙色滚边与南瓜蝴蝶结腰带、双层裙摆橙色衬裙，黑橙恶魔翅膀，橙色恶魔角发箍与尾巴。",
    "rating": "general",
    "coverSha256": "51aa144f8edd267418081f3d2bf7a721f4d30f26382468e7badbfc1cc3481945"
  },
  {
    "itemId": "mall-6a24a571",
    "name": "黑翼堕天使",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "节日氛围感"
    ],
    "styleTags": [
      "节日"
    ],
    "season": "四季",
    "occasion": "节日",
    "pieces": "1. 黑蓝层叠蕾丝长礼服：露肩，银线刺绣，宝石点缀\n2. 黑色大翅膀、宝石王冠、耳饰、颈饰",
    "colors": "黑、深蓝、紫蓝、银灰",
    "description": "黑翼堕天使：黑蓝层叠蕾丝露肩长礼服、银线刺绣宝石点缀，黑色大翅膀，宝石王冠与颈饰。",
    "rating": "general",
    "coverSha256": "e882e3757cb984beb1a6b5487679ee5cac4fb442ad810b9fcbbb4719dcd701e4"
  },
  {
    "itemId": "mall-7598b720",
    "name": "罩衫迷你裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "天然亲肤透气"
    ],
    "styleTags": [
      "元气"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 浅蓝罩衫风迷你裙：圆领褶皱，泡泡长袖，双口袋，A 字裙摆\n2. 黄色圆帽、黄色斜挎包\n3. 白袜、蓝白玛丽珍鞋",
    "colors": "浅蓝、黄、白",
    "description": "成人罩衫迷你裙 cosplay：23 岁明确成年女性穿着浅蓝圆领泡泡袖罩衫迷你裙、双口袋 A 字裙摆，黄色圆帽与斜挎包，白袜蓝白玛丽珍鞋。",
    "rating": "general",
    "coverSha256": "faed79f6de40d927e089c9a1b30593e71e84807fc73abf5eca8ad62284665609"
  },
  {
    "itemId": "mall-7c5afec8",
    "name": "女仆装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 黑白女仆连衣裙：泡泡袖，白荷叶边方领，胸口小蝴蝶结\n2. 白色荷叶边围裙：正面，腰后大蝴蝶结\n3. 白色荷叶边头饰\n4. 黑白荷叶边颈圈：蝴蝶结\n5. 白色荷叶边手腕袖套",
    "colors": "黑、白",
    "description": "黑白女仆装：泡泡袖连衣裙白荷叶边方领、胸口小蝴蝶结，白色荷叶边围裙腰后大蝴蝶结，白色荷叶边头饰，黑白颈圈蝴蝶结，白色荷叶边袖套。",
    "rating": "general",
    "coverSha256": "2bfd4f8d53651688f06fba6a98d62187249cec12f72e428cbc2c0465a87f5485"
  },
  {
    "itemId": "mall-9864f06b",
    "name": "九尾狐巫女",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "节日氛围感",
      "角色扮演趣味"
    ],
    "styleTags": [
      "复古",
      "新中式",
      "节日",
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "节日",
    "pieces": "1. 白色宽袖巫女上衣\n2. 金色花纹袖口\n3. 红色长袴裙\n4. 红黑金花纹腰封配大蝴蝶结\n5. 狐耳与九条白尾金尖\n6. 手持狐面面具",
    "colors": "见部件",
    "description": "九尾狐巫女装：白色宽袖巫女上衣、金色花纹袖口，红色长袴裙，红黑金花纹腰封配大蝴蝶结，狐耳与九条白尾金尖，手持狐面面具。",
    "rating": "general",
    "coverSha256": "7b9e60e9c4eb167de037d4458ca3b4c64506416fa2a5dcee1a324cbf8af0f85e"
  },
  {
    "itemId": "mall-98e27816",
    "name": "水手服",
    "gender": "female",
    "ageGroups": [
      "18-22",
      "23-29"
    ],
    "traitTags": [
      "日常百搭"
    ],
    "styleTags": [
      "元气",
      "复古"
    ],
    "season": "四季",
    "occasion": "日常",
    "pieces": "1. 白色短袖水手服上衣：藏青水手领白条纹，胸前大红蝴蝶结\n2. 藏青百褶短裙",
    "colors": "白、藏青、红",
    "description": "成人 cosplay 水手服：23 岁明确成年女性穿着白色短袖水手服、藏青水手领、胸前大红蝴蝶结，藏青百褶短裙。",
    "rating": "general",
    "coverSha256": "182c6e6fef1640476f6b2ad056c32582f9e9b0ed38c57a79f34de4e29873f525"
  },
  {
    "itemId": "mall-9b4e53c3",
    "name": "红色长旗袍",
    "gender": "female",
    "ageGroups": [
      "23-29",
      "30-39",
      "40-49"
    ],
    "traitTags": [
      "利落重质感"
    ],
    "styleTags": [
      "御姐",
      "复古",
      "新中式"
    ],
    "season": "四季",
    "occasion": "约会",
    "pieces": "1. 深红无袖长旗袍：立领盘扣，胸口水滴镂空，金色花卉刺绣，两侧高开衩长裙，贴身曲线",
    "colors": "深红、金",
    "description": "红色长旗袍：深红无袖立领盘扣长旗袍、胸口水滴镂空、金色花卉刺绣、两侧高开衩、贴身曲线。",
    "rating": "general",
    "coverSha256": "623194b67d2cd9de94365bf8fe1bb7c63658aef6814b14cc3b482a43d731c31d"
  },
  {
    "itemId": "mall-9d15beb8",
    "name": "落肩开衫针织裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "知性",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "日常",
    "pieces": "1. 象牙白无袖高领罗纹针织连衣裙：贴身包臀，短裙\n2. 浅象牙白毛绒开衫：滑落肩头、堆在手臂上，蓬松毛绒面料",
    "colors": "象牙白、浅象牙白",
    "description": "落肩开衫针织裙：象牙白无袖高领罗纹针织贴身包臀短裙，浅色毛绒开衫滑落肩头堆在手臂上，肩颈线条裸露。",
    "rating": "general",
    "coverSha256": "ac4ad67d60d555975f114df67eb1feec91ac046208aca6e24c60e3f49b473a48"
  },
  {
    "itemId": "mall-ac92e813",
    "name": "蜜薯小恶魔裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "利落重质感",
      "节日氛围感"
    ],
    "styleTags": [
      "御姐",
      "节日"
    ],
    "season": "春夏",
    "occasion": "节日",
    "pieces": "1. 红紫缎面吊带裙：蕾丝边束身，金线刺绣，层叠金色缎面裙摆\n2. 金紫恶魔翅膀、恶魔角发箍、恶魔尾巴、蕾丝袖套",
    "colors": "红紫缎面、黄金缎面、李子色蕾丝",
    "description": "蜜薯小恶魔裙：红紫缎面蕾丝边吊带束身裙、金线刺绣、层叠金色缎面裙摆，金紫恶魔翅膀，恶魔角发箍与尾巴。",
    "rating": "general",
    "coverSha256": "dd2044b2f3eca053a5818078ab4ee2dfebd5bd91959b7728c536b5323d99fb59"
  },
  {
    "itemId": "mall-ad24add0",
    "name": "白色比基尼罩衫",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "天然亲肤透气"
    ],
    "styleTags": [
      "日常"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 白色三角比基尼：挂脖系带，金色圆环金具连接肩带与裤侧双带\n2. 白色透视罩衫：宽松开襟，轻薄透光面料",
    "colors": "白、金色金具",
    "description": "白色度假比基尼：白色挂脖三角比基尼、金色圆环金具连接肩带与裤侧，外搭白色透视宽松罩衫。",
    "rating": "general",
    "coverSha256": "4eccd2dbd9f9981cd32254afff63573bf9561ccf085d01170ecf908d31319ebd"
  },
  {
    "itemId": "mall-ad44dd53",
    "name": "给食当番女仆",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "角色扮演"
    ],
    "season": "春夏",
    "occasion": "角色扮演",
    "pieces": "1. 白蓝格纹荷叶边围裙裙：吊带，层叠荷叶边短裙，背面大蝴蝶结\n2. 白色荷叶边头巾：蓝格蝴蝶结\n3. 白色长筒袜蓝条纹、蓝白玛丽珍鞋",
    "colors": "白、蓝格纹",
    "description": "给食当番女仆装：白蓝格纹吊带荷叶边层叠短裙、白色围裙背面大蝴蝶结，白色荷叶边头巾蓝格蝴蝶结，白色长筒袜，蓝白玛丽珍鞋。",
    "rating": "general",
    "coverSha256": "f168658efc16016e9b080786012dc756716210c9575e155a254fedeba630280d"
  },
  {
    "itemId": "mall-adaa3408",
    "name": "白针织红格裙",
    "gender": "female",
    "ageGroups": [
      "18-22",
      "23-29"
    ],
    "traitTags": [
      "低调不张扬",
      "天然亲肤透气",
      "保暖耐穿得体"
    ],
    "styleTags": [
      "温柔",
      "元气",
      "知性"
    ],
    "season": "秋冬",
    "occasion": "日常",
    "pieces": "1. 白色无袖高领绞花针织背心\n2. 红白格纹百褶短裙",
    "colors": "白、红",
    "description": "白针织红格裙：白色无袖高领绞花针织背心，红白格纹百褶短裙。",
    "rating": "general",
    "coverSha256": "3d49966ddf89cd3f8a35cad0e429c0f33a9f7fc6513f57c5a6753a4e5da39bda"
  },
  {
    "itemId": "mall-b50e27af",
    "name": "燕麦开衫针织家居穿搭",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "知性",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 燕麦色粗针织长开衫：V领、纽扣、贴袋、长至大腿\n2. 薰衣草紫罗纹针织内搭\n3. 可可棕罗纹阔腿长裤\n4. 奶油白毛绒家居鞋",
    "colors": "燕麦、薰衣草紫、可可棕",
    "description": "燕麦开衫针织家居穿搭：燕麦色粗针织长开衫，薰衣草紫罗纹内搭，可可棕罗纹阔腿长裤，奶油白毛绒家居鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "42ba07ab9c404da2376e94f0834c57875c3a25671017775bcacf5248694122c0"
  },
  {
    "itemId": "mall-b53ede1c",
    "name": "秋日风衣穿搭",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "利落重质感",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体"
    ],
    "styleTags": [
      "温柔",
      "知性",
      "飒爽"
    ],
    "season": "秋冬",
    "occasion": "通勤",
    "pieces": "1. 米色长款风衣：双排扣，腰带，肩章，背面挡风片\n2. 奶油色针织上衣\n3. 靛蓝阔腿牛仔裤\n4. 深棕短靴\n5. 酒红斜挎包：金扣",
    "colors": "米色、奶油白、靛蓝、深棕、酒红",
    "description": "秋日风衣穿搭：米色长款双排扣风衣系腰带，内搭奶油色针织上衣，靛蓝阔腿牛仔裤，深棕短靴，酒红金扣斜挎包。",
    "rating": "general",
    "coverSha256": "f7e1ec7cbc6b7a4e47bc81f4129a01e80122a0b533d51278b3cc0da82bd21e64"
  },
  {
    "itemId": "mall-bb4362e3",
    "name": "米白灰条纹毛绒家居服套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 米白毛绒圆领长袖上衣：浅灰横条纹\n2. 同款米白灰条纹毛绒宽松长裤\n3. 浅灰家居拖鞋与象牙白短袜",
    "colors": "米白、浅灰",
    "description": "米白灰条纹毛绒家居服套装：米白毛绒圆领上衣浅灰横条纹，同款宽松长裤，浅灰家居拖鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "2cd257f714369aa24935843bdc14c2b717787b3b3a1ced2af58a80748f2b5368"
  },
  {
    "itemId": "mall-bddd593c",
    "name": "黑缎面迷你裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "利落重质感"
    ],
    "styleTags": [
      "御姐",
      "元气"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 黑色缎面吊带迷你裙：垂褶领口，细肩带，背面大开口露背，贴身包臀",
    "colors": "全黑缎面光泽",
    "description": "黑缎面迷你裙：黑色缎面细吊带垂褶领口贴身包臀迷你裙，背面大开口露背，缎面光泽。",
    "rating": "general",
    "coverSha256": "f809bff2d8f589673f7ca3436ac3f7ef56c89b5edd6f05a5ef13a1d2294c8dd9"
  },
  {
    "itemId": "mall-c05f61a0",
    "name": "女忍者",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "角色扮演趣味"
    ],
    "styleTags": [
      "飒爽",
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 黑红女忍者装：交叉领上衣，露肩臂套，红色腰带大蝴蝶结，不对称裙摆红黑花纹，流苏\n2. 大腿绑带、面罩、手套\n3. 黑色忍者靴：红绳系带",
    "colors": "黑、浓灰、红",
    "description": "黑红女忍者装：交叉领上衣露肩臂套，红色腰带大蝴蝶结，不对称红黑花纹裙摆流苏，大腿绑带，黑色忍者靴红绳系带。",
    "rating": "general",
    "coverSha256": "547852f9e2a58fbb9256cf2f598c4f4a7312da0c9290b0439b83f4ef96c4239f"
  },
  {
    "itemId": "mall-c47d24c0",
    "name": "兔子警察",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "利落重质感",
      "天然亲肤透气",
      "角色扮演趣味"
    ],
    "styleTags": [
      "元气",
      "知性",
      "飒爽",
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 粉内耳兔耳发箍\n2. 浅蓝长袖警服衬衫\n3. 黑色战术背心：金色警徽\n4. 藏青工装长裤：大腿绑带\n5. 黑色腰带多功能包、黑色手套、黑色战术靴",
    "colors": "浅蓝、藏青、黑、粉、金",
    "description": "兔子警察装：粉内耳兔耳发箍，浅蓝长袖警服衬衫，黑色战术背心金警徽，藏青工装长裤大腿绑带，黑色腰带包手套战术靴。",
    "rating": "general",
    "coverSha256": "cf0fa88d70010e4836cece5eb348ac250fe7f08157f691ab20cb6a3539549250"
  },
  {
    "itemId": "mall-dbb76f7e",
    "name": "灰粉卫衣家居服套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "舒展防束缚",
      "天然亲肤透气",
      "保暖耐穿得体",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "元气",
      "慵懒",
      "居家"
    ],
    "season": "秋冬",
    "occasion": "居家",
    "pieces": "1. 灰粉色宽松圆领卫衣：落肩、罗纹袖口下摆\n2. 炭灰色抓绒束脚长裤\n3. 象牙白短袜与炭灰家居拖鞋",
    "colors": "灰粉、炭灰、象牙白",
    "description": "灰粉卫衣家居服套装：灰粉色宽松圆领卫衣落肩，炭灰抓绒束脚长裤，炭灰家居拖鞋，冬日居家暖感。",
    "rating": "general",
    "coverSha256": "282212c1ff70b38408c05b323b956ba32485a427edf226cdd8585acf3ce2cde2"
  },
  {
    "itemId": "mall-dfe62bb2",
    "name": "粉色迷你旗袍",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "利落重质感"
    ],
    "styleTags": [
      "御姐",
      "复古",
      "新中式"
    ],
    "season": "四季",
    "occasion": "约会",
    "pieces": "1. 玫瑰粉无袖迷你旗袍：立领盘扣，胸口水滴镂空，金色花卉刺绣，金滚边，两侧小开衩，贴身包臀",
    "colors": "玫瑰粉、香槟金",
    "description": "粉色迷你旗袍：玫瑰粉无袖立领盘扣迷你旗袍、胸口水滴镂空、金色花卉刺绣金滚边、两侧小开衩、贴身包臀。",
    "rating": "general",
    "coverSha256": "9121436e547f5c34436adde5cac2369ab974dc79ad72d8781b9f112b6fd5bd7d"
  },
  {
    "itemId": "mall-e1c1b309",
    "name": "吸血鬼贵族",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "节日氛围感"
    ],
    "styleTags": [
      "知性",
      "节日"
    ],
    "season": "四季",
    "occasion": "节日",
    "pieces": "1. 黑红哥特贵族长裙\n2. 白色蕾丝高领配红宝石胸针\n3. 黑色蕾丝长袖\n4. 红里衬高领披风\n5. 层叠的红黑裙摆",
    "colors": "与标志物",
    "description": "吸血鬼贵族装：黑红哥特贵族长裙，白色蕾丝高领配红宝石胸针，黑色蕾丝长袖，红里衬高领披风，层叠的红黑裙摆。",
    "rating": "general",
    "coverSha256": "f2ad1ec4885e047d2c1d1d5538e30f297b3893dec3086b43ccc3746a777ef4cc"
  },
  {
    "itemId": "mall-f3f75099",
    "name": "蕾丝吊带热裤",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "舒展防束缚"
    ],
    "styleTags": [
      "元气"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 炭灰色蕾丝吊带背心：细肩带，胸口蕾丝花边，小蝴蝶结，罗纹面料贴身\n2. 象牙白热裤：松紧腰，宽松短裤",
    "colors": "炭灰、深灰、象牙白",
    "description": "居家蕾丝吊带热裤：炭灰色细肩带吊带背心、胸口蕾丝花边小蝴蝶结、罗纹面料贴身，象牙白宽松热裤。",
    "rating": "general",
    "coverSha256": "bb07141606d7ed0bf6d102726c85eae0a597b33f9de23ef9e6473d5d0f9f404a"
  },
  {
    "itemId": "mall-f7bdbf52",
    "name": "蓝碎花长裙",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "天然亲肤透气"
    ],
    "styleTags": [
      "温柔",
      "知性"
    ],
    "season": "春夏",
    "occasion": "日常",
    "pieces": "1. 白底蓝碎花吊带长裙：细肩带，胸口褶皱，收腰，层叠裙摆\n2. 草帽黑丝带、编织手提包",
    "colors": "白、蓝、草帽原色、黑",
    "description": "蓝碎花长裙：白底蓝色碎花细吊带收腰长裙、层叠裙摆，草帽黑丝带，编织手提包。",
    "rating": "general",
    "coverSha256": "69f0a2e3edacd9137159b1c50753ccf8ada9113c9d2f73073379efee0eae4d41"
  },
  {
    "itemId": "mall-fa6c11d1",
    "name": "深海邮便局员套装",
    "gender": "female",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬"
    ],
    "styleTags": [
      "知性",
      "角色扮演"
    ],
    "season": "四季",
    "occasion": "角色扮演",
    "pieces": "1. 深海军蓝双排扣制服外套：立领金锚扣、收腰、燕尾式下摆，金色滚边与锚纹纽扣，胸前盾形徽章\n2. 同色长裙：裙摆海浪纹印花（深蓝/海泡蓝/米白），裙面带水深刻度小字样（生成时可删刻度、只留海浪纹，避免文字乱码）\n3. 航空邮票纹围巾：米白底红蓝斜纹与邮戳纹，流苏边\n4. 棕色皮质斜挎邮差包：鲸鱼邮票贴布、怀表式挂件\n5. 深蓝系带长靴、白手套、深蓝裤袜\n6. 可选强造型件：黄铜深海潜水头盔帽（圆窗、格栅、侧边小灯）",
    "colors": "深海绀、真鍮金、茶革棕、海泡蓝、米白",
    "description": "深海邮便局员套装：深海军蓝双排扣立领制服外套，金色滚边与锚纹纽扣，收腰燕尾下摆，胸前盾形徽章；同色长裙，裙摆海浪纹印花；米白航空邮票纹围巾，棕色皮质斜挎邮差包，深蓝系带长靴，成年女性穿着。",
    "rating": "general",
    "coverSha256": "7739f3f3adbbea7979989348f35267ee0406bfbf7be0706d04385beaea8b4ab5"
  },
  {
    "itemId": "mall-m-001",
    "name": "极简羊绒大衣",
    "gender": "male",
    "ageGroups": [
      "23-29",
      "30-39",
      "40-49",
      "50+"
    ],
    "traitTags": [
      "低调不张扬",
      "利落重质感",
      "保暖耐穿得体"
    ],
    "styleTags": [
      "知性",
      "飒爽"
    ],
    "season": "秋冬",
    "occasion": "通勤",
    "pieces": "1. 炭灰色长款羊绒大衣：单排扣、平驳领、垂顺剪裁\n2. 米白色高领针织衫\n3. 深灰直筒西裤\n4. 黑色皮质短靴",
    "colors": "炭灰、米白",
    "description": "极简羊绒大衣：炭灰长款单排扣大衣，内搭米白高领针织，深灰直筒西裤，黑色短靴，克制有质感。",
    "rating": "general",
    "coverSha256": "a7c71038772ae8bbd34baee93e547ac89683bc163c86485f73183c1264c644f4"
  },
  {
    "itemId": "mall-m-002",
    "name": "宽松防风工装套装",
    "gender": "male",
    "ageGroups": [
      "18-22",
      "23-29",
      "30-39"
    ],
    "traitTags": [
      "舒展防束缚",
      "低调不张扬"
    ],
    "styleTags": [
      "元气",
      "飒爽"
    ],
    "season": "四季",
    "occasion": "日常",
    "pieces": "1. 军绿色宽松防风夹克：多口袋、抽绳下摆\n2. 白色纯棉T恤\n3. 卡其色宽松工装长裤\n4. 黑色运动鞋",
    "colors": "军绿、卡其、黑",
    "description": "宽松防风工装套装：军绿多口袋防风夹克，白T恤，卡其宽松工装裤，黑色运动鞋，活动自如。",
    "rating": "general",
    "coverSha256": "594506826f1481a2fdd683ebc022f05497376ba3c71456c15ea4652e96f7e539"
  },
  {
    "itemId": "mall-m-003",
    "name": "素雅棉麻开衫套装",
    "gender": "male",
    "ageGroups": [
      "30-39",
      "40-49",
      "50+"
    ],
    "traitTags": [
      "天然亲肤透气",
      "低调不张扬",
      "宅家松弛"
    ],
    "styleTags": [
      "温柔",
      "知性",
      "居家"
    ],
    "season": "春夏",
    "occasion": "居家",
    "pieces": "1. 米白色棉麻针织开衫：宽松版型、木扣\n2. 浅灰色棉质内搭\n3. 茶色棉麻直筒长裤\n4. 布面家居鞋",
    "colors": "米白、浅灰、茶色",
    "description": "素雅棉麻开衫套装：米白棉麻开衫，浅灰内搭，茶色直筒长裤，温润松弛。",
    "rating": "general",
    "coverSha256": "e0a80b0bf576f5f154319496642960b893aa54deec856dabcf7aa301cd870f41"
  },
  {
    "itemId": "mall-m-005",
    "name": "纯棉白衬衫通勤套装",
    "gender": "male",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "低调不张扬",
      "天然亲肤透气",
      "利落重质感"
    ],
    "styleTags": [
      "知性",
      "温柔"
    ],
    "season": "春夏",
    "occasion": "通勤",
    "pieces": "1. 白色纯棉衬衫：合身剪裁、袖口可挽\n2. 藏青色直筒休闲裤\n3. 棕色皮带\n4. 棕色乐福鞋",
    "colors": "白、藏青、棕",
    "description": "纯棉白衬衫通勤套装：白衬衫袖口微挽，藏青直筒裤，棕色乐福鞋，干净利落。",
    "rating": "general",
    "coverSha256": "fb49393f5d71728ff2bc7fa8f3dd831e345261e18cd54fcd35b93a6c8bf5a6e5"
  },
  {
    "itemId": "mall-m-006",
    "name": "深蓝西装套装",
    "gender": "male",
    "ageGroups": [
      "23-29",
      "30-39",
      "40-49"
    ],
    "traitTags": [
      "利落重质感",
      "低调不张扬"
    ],
    "styleTags": [
      "知性",
      "飒爽"
    ],
    "season": "四季",
    "occasion": "职场",
    "pieces": "1. 深蓝色修身西装外套：平驳领、两粒扣\n2. 白色衬衫\n3. 同色西裤\n4. 黑色皮鞋",
    "colors": "深蓝、白、黑",
    "description": "深蓝西装套装：深蓝修身西装，白衬衫，同色西裤，黑色皮鞋，沉稳专业。",
    "rating": "general",
    "coverSha256": "b70f0da1cebd2a7878727f2553ac9833b4c4cd16ecca1cbc000b7467c9dfde33"
  },
  {
    "itemId": "mall-m-008",
    "name": "新中式立领套装",
    "gender": "male",
    "ageGroups": [
      "23-29",
      "30-39",
      "40-49",
      "50+"
    ],
    "traitTags": [
      "低调不张扬",
      "天然亲肤透气"
    ],
    "styleTags": [
      "新中式",
      "知性",
      "复古"
    ],
    "season": "四季",
    "occasion": "日常",
    "pieces": "1. 黛蓝色立领盘扣上衣：棉麻面料\n2. 米白色直筒长裤\n3. 黑色布鞋",
    "colors": "黛蓝、米白",
    "description": "新中式立领套装：黛蓝立领盘扣棉麻上衣，米白直筒长裤，黑色布鞋，含蓄雅致。",
    "rating": "general",
    "coverSha256": "8102314ee0f117b448e64c07a0bfb2931e3ec190c6dc606b65df19005efac034"
  },
  {
    "itemId": "mall-m-010",
    "name": "得体长辈针织套装",
    "gender": "male",
    "ageGroups": [
      "40-49",
      "50+"
    ],
    "traitTags": [
      "保暖耐穿得体",
      "低调不张扬",
      "天然亲肤透气"
    ],
    "styleTags": [
      "温柔",
      "知性"
    ],
    "season": "秋冬",
    "occasion": "日常",
    "pieces": "1. 藏青色针织开衫：V领、纽扣\n2. 灰色衬衫内搭\n3. 深灰直筒长裤\n4. 棕色舒适皮鞋",
    "colors": "藏青、灰、棕",
    "description": "得体长辈针织套装：藏青针织开衫，灰衬衫内搭，深灰直筒裤，棕色皮鞋，稳重亲和。",
    "rating": "general",
    "coverSha256": "c343d2aca7d08a3c54186694e62bccdae4284e22ca51c0c8f04aa03742b526ed"
  },
  {
    "itemId": "mall-m-004",
    "name": "干净浅灰卫衣套装",
    "gender": "unisex",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "舒展防束缚",
      "宅家松弛",
      "日常百搭"
    ],
    "styleTags": [
      "元气",
      "慵懒",
      "居家"
    ],
    "season": "四季",
    "occasion": "日常",
    "pieces": "1. 浅灰色连帽卫衣：宽松落肩、袋鼠兜\n2. 白色内搭T恤\n3. 灰色束脚运动长裤\n4. 白色运动鞋",
    "colors": "浅灰、白",
    "description": "干净浅灰卫衣套装：浅灰连帽卫衣，白色内搭，灰色束脚运动裤，白色运动鞋，清爽日常。",
    "rating": "general",
    "coverSha256": "8237ffefb26fde72da2a72cf1e2f344b56bfc023b27801390984237ec751e3e8"
  },
  {
    "itemId": "mall-m-007",
    "name": "运动速干训练套装",
    "gender": "unisex",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "舒展防束缚",
      "天然亲肤透气"
    ],
    "styleTags": [
      "元气",
      "飒爽"
    ],
    "season": "春夏",
    "occasion": "运动",
    "pieces": "1. 黑色速干训练T恤\n2. 黑色运动短裤\n3. 荧光绿跑鞋\n4. 运动腕带",
    "colors": "黑、荧光绿",
    "description": "运动速干训练套装：黑色速干T恤与运动短裤，荧光绿跑鞋，利落有活力。",
    "rating": "general",
    "coverSha256": "2ff71de08775fe29d40ba9b3d826336deae4b3ee19dcc4c333b0d2910da4f540"
  },
  {
    "itemId": "mall-m-009",
    "name": "保暖羽绒冬日套装",
    "gender": "unisex",
    "ageGroups": [
      "all"
    ],
    "traitTags": [
      "保暖耐穿得体",
      "舒展防束缚"
    ],
    "styleTags": [
      "慵懒",
      "温柔"
    ],
    "season": "秋冬",
    "occasion": "日常",
    "pieces": "1. 燕麦色短款羽绒服：蓬松保暖、高领\n2. 深灰色针织毛衣\n3. 深色加绒长裤\n4. 保暖短靴与围巾",
    "colors": "燕麦、深灰",
    "description": "保暖羽绒冬日套装：燕麦色短款羽绒服，深灰针织毛衣，加绒长裤与围巾，冬日暖意。",
    "rating": "general",
    "coverSha256": "dfa538b7188ecbca8a838a740687a5bcd3f3bc923bb653c42b913f7ea3557ee1"
  }
];
