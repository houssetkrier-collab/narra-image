import type {
  H3PromptDialogueMode,
  H3PromptOutputFormat,
  H3PromptPov,
  H3PromptStyleId,
} from "./prompt-assist-shared";

export type H3DirectorRecipeCategory =
  | "cinematic"
  | "short_drama"
  | "dialogue"
  | "commercial"
  | "action_vfx"
  | "animation"
  | "pov"
  | "multi_ref";

export type H3DirectorRecipe = {
  id: string;
  category: H3DirectorRecipeCategory;
  categoryLabel: string;
  title: string;
  badge: string;
  sourceNote: string;
  recommendedFormat: H3PromptOutputFormat;
  recommendedStyle: H3PromptStyleId;
  recommendedPov: H3PromptPov;
  recommendedDialogueMode: H3PromptDialogueMode;
  needsRefs?: string;
  idea: string;
  /** 可选：已通过 MiniMax H3 官方语法校验的即用完整成稿，适合一键直填试跑或学习结构 */
  readyPrompt?: string;
};

export const H3_DIRECTOR_RECIPE_CATEGORIES: Array<{
  id: "all" | H3DirectorRecipeCategory;
  label: string;
}> = [
  { id: "all", label: "全部" },
  { id: "cinematic", label: "电影叙事" },
  { id: "short_drama", label: "短剧反转" },
  { id: "dialogue", label: "对白口播" },
  { id: "commercial", label: "商业广告" },
  { id: "action_vfx", label: "动作特效" },
  { id: "animation", label: "3D/动漫" },
  { id: "pov", label: "第一视角" },
  { id: "multi_ref", label: "多参考范例" },
];

/**
 * 精选 MiniMax H3 导演配方库：
 * 提炼自 MiniMax-AI/MiniMax-H3 官方技能与 H3-Context-IR 规范、
 * flaqai/awesome-minimax-h3-video-prompts（MIT）与 ofoxai/awesome-ai-video-prompts（CC0）高口碑社区模式。
 */
export const H3_DIRECTOR_RECIPES: readonly H3DirectorRecipe[] = [
  {
    id: "starship-hyperspace-jump",
    category: "cinematic",
    categoryLabel: "电影叙事",
    title: "星舰舰桥 · 跃迁冲击",
    badge: "官方三段范例",
    sourceNote: "灵感源自 MiniMax-H3 官方 T2VA 样片",
    recommendedFormat: "h3_base",
    recommendedStyle: "cinematic",
    recommendedPov: "third",
    recommendedDialogueMode: "silent",
    idea: "昏暗星舰舰桥中，银发女舰长背对镜头凝视窗外深紫星云与严阵以待的战舰群；镜头缓慢推近，舰队引擎蓝光暴涨后切面部特写并剧烈震动，刺眼白光横扫舰桥完成跃迁，余震归于死寂，她咬紧下颌缓缓闭眼。声景从生命维持低鸣飙升至引擎高频啸叫、重低音爆震再骤然切回空旷静默。",
    readyPrompt: `integrated_multimodal_description: [Shot 1] Live-action, cinematic, a medium-wide shot frames the dimly lit bridge of a starship where dark metallic consoles with amber 2800K displays flank a vast curved observation window. A female captain in her late 40s with short silver-streaked black hair and a high-collared dark navy tunic with silver chest insignia stands center-midground, her back to the camera and hands clasped tightly behind her waist as cool 6500K starlight outlines her shoulders. The camera pushes in with small amplitude at slow speed while outside the thick glass an armada of jagged dark-grey dreadnoughts holds formation against a deep violet nebula, their rear thrusters flaring into an escalating electric-blue glow. [Shot 2] At 00:05.500, the shot cuts to a tight close-up of the captain's face as the camera shakes strongly. Brilliant blue-white thruster light reflects sharply in her dark eyes fixed straight ahead on the window. A blinding white hyperspace flash floods the cabin and washes out the backdrop while the shockwave jolts her shoulders forward; she braces her stance and clenches her jaw with her lips firmly closed. [Shot 3] At 00:10.500, the shot transitions to a quiet side medium close-up holding a static shot as the harsh white glare recedes into dim violet nebula light across her skin. The space outside the window is now completely empty; she exhales once through her nose and slowly closes her eyes as the frame settles.

overall_soundscape: A low resonant life-support hum anchors the cavernous bridge before a rising high-pitched electronic whine builds from the charging fleet outside. At the flash, a deep bass-heavy shockwave boom and metallic bulkhead creaks rattle the room, then snap abruptly into a hollow, echoing cabin silence with only the faint ventilation hum remaining.

non_diegetic_music: A solitary low French horn melody at a slow tempo over sustained dark cello chords that swell sharply in volume toward the flash, cutting immediately into complete silence as the light fades.`,
  },
  {
    id: "rain-platform-farewell",
    category: "cinematic",
    categoryLabel: "电影叙事",
    title: "雨夜站台 · 末班车告别",
    badge: "180°轴线锁",
    sourceNote: "提炼自 flaqai CIN-002 叙事连续性范式",
    recommendedFormat: "h3_official",
    recommendedStyle: "cinematic",
    recommendedPov: "third",
    recommendedDialogueMode: "silent",
    idea: "深夜小站雨中告别：穿墨绿雨衣的角色始终在画面左侧站台，戴灰围巾的角色始终在画面右侧车厢门口，严格保持 180 度视线轴线。开场中远景雨丝斜落、站台冷白灯在湿地面反光；中段正反打近景，左侧角色伸出半张纸车票却在指尖停住收手，双方克制凝视不张嘴；尾段侧面全景警示灯闪烁、车门闭合，列车向右平稳驶离，车厢暖光掠过墨绿雨衣。",
  },
  {
    id: "vintage-office-twist",
    category: "short_drama",
    categoryLabel: "短剧反转",
    title: "复古港风 · 办公室反杀局",
    badge: "3秒强钩子",
    sourceNote: "提炼自 ofoxai Case 44 与短剧高反转结构",
    recommendedFormat: "h3_official",
    recommendedStyle: "short_drama",
    recommendedPov: "third",
    recommendedDialogueMode: "keep",
    idea: "1980年代港风霓虹办公室强反转短剧：开场3秒冲突拉满，穿深色西装戴黑框眼镜的男上司按住穿米色套装女下属的肩膀逼问：「昨晚你到底去哪了？」女下属眼眶微红推开他转身低声说：「那是我的私事。」男上司上前一步拉近距离时，女下属背在身后的手指悄悄按下隐藏相机快门咔嚓一声；镜头切到次日街头报摊特写，报纸头版赫然印着昨夜抓拍与标题 \"OFFICE SCANDAL\"；尾镜女下属戴着丝巾拿走报纸，对着前方轻轻一笑比出嘘声手势。",
  },
  {
    id: "boardroom-dialogue-duel",
    category: "dialogue",
    categoryLabel: "对白口播",
    title: "董事会谈判 · 双人正反打对白",
    badge: "精准口型",
    sourceNote: "融合 ofoxai Case 5 与官方 Ref2VA 闭嘴规范",
    recommendedFormat: "h3_official",
    recommendedStyle: "cinematic",
    recommendedPov: "third",
    recommendedDialogueMode: "keep",
    idea: "落地窗高空会议室白天冷暖对光，两位穿剪裁西装的商界高管隔着深胡桃木长桌对峙。中近景镜头缓慢推近，左侧年长高管身体微前倾，沉稳压迫地说：「这次收购，今晚必须拍板。」说完嘴唇闭合稳稳注视对方；切右侧高管反打近景，对方先安静听完不张嘴，随后整理袖口冷淡回应：「现在动手太急，数字根本撑不住。」说完收回视线敲击桌面一声；尾镜双人中景静止定格，玻璃窗外云影缓移，室内空调底噪与指尖敲桌声清晰分层。",
  },
  {
    id: "apple-minimalist-product",
    category: "commercial",
    categoryLabel: "商业广告",
    title: "极简苹果风 · 新品材质发布",
    badge: "官方广告流",
    sourceNote: "提炼自官方 minimalist-product-ad-generator 与 MRF-002",
    recommendedFormat: "h3_official",
    recommendedStyle: "commercial",
    recommendedPov: "third",
    recommendedDialogueMode: "silent",
    needsRefs: "建议上传 1 张产品图并标为「关键道具」",
    idea: "极简暗调轮廓光新品广告（严守参考图产品本色与几何结构不改色）：开场3秒微距特写，一束干净的 5600K 边缘高光缓慢扫过金属拉丝倒角与细腻纹理；中段镜头做克制的 20 度慢速环绕，产品机械结构顺滑开启 30 度露出内部光泽，伴随清脆机械阻尼咔哒声；尾段镜头缓慢后拉定格在干净留白的英雄构图，画面右侧垂直居中区轻柔滑入单行白色与产品主色双色英文标题 \"Crafted For Silence\"，随后稳态定格 2 秒。配乐约 100 BPM 极简科技感清脆拨弦与低沉干净底鼓，结尾半秒干脆收束只留余韵。",
  },
  {
    id: "obsidian-mirror-sword-duel",
    category: "action_vfx",
    categoryLabel: "动作特效",
    title: "液态黑镜 · 双人剑舞对决",
    badge: "高燃零停顿",
    sourceNote: "提炼自 ofoxai Case 149 高赞打戏结构",
    recommendedFormat: "h3_official",
    recommendedStyle: "action",
    recommendedPov: "third",
    recommendedDialogueMode: "silent",
    idea: "无边纯白虚空中悬浮一面巨大液态黑曜石镜面，两位黑衣剑客在镜面展开无缝连贯的时尚暗黑武打对决（全程保持重心移动、起手→劈砍轨迹→金属格挡→受击卸力，绝不僵硬定格）。每记刀剑交锋都在黑曜石镜面激起一圈圈粘稠液态涟漪，镜中倒影短暂冲出水面反击又瞬间回弹；摄影机低机位连续环绕跟拍，金属碰撞火花、布料破风甩动与液面重拍回响精准同步。",
  },
  {
    id: "retro-diner-time-freeze",
    category: "action_vfx",
    categoryLabel: "动作特效",
    title: "复古餐厅 · 慢动作时间逆转",
    badge: "超现实物理",
    sourceNote: "提炼自 ofoxai Case 9 经典 VFX 爆款结构",
    recommendedFormat: "h3_base",
    recommendedStyle: "vfx_surreal",
    recommendedPov: "third",
    recommendedDialogueMode: "silent",
    idea: "1950年代胶片质感美式复古餐厅，红皮卡座、镀铬高脚凳与暖黄霓虹灯。开场中景年轻女子悠闲吸着奶昔，身后女服务员端着咖啡壶与餐盘走来却意外撞上起身的顾客；中段瞬间切高速慢动作并连续环绕跟拍，整壶深褐咖啡、瓷杯碎片与热气腾腾的早餐在空中凝结成剔透液带与悬空水珠；尾段物理时间骤然倒流，所有飞溅液体与瓷片沿原轨迹精准吸回咖啡壶与餐盘，女服务员稳稳站定，餐厅人声与杯碟撞击声由倒放吸气声切回正常环境声。",
  },
  {
    id: "stylized-3d-greenhouse",
    category: "animation",
    categoryLabel: "3D/动漫",
    title: "暴风雨温室 · 皮克斯 3D 微表演",
    badge: "官方3D风",
    sourceNote: "融合官方 3d-animation-short-generator 与 flaqai CHR-001",
    recommendedFormat: "h3_official",
    recommendedStyle: "3d_stylized",
    recommendedPov: "third",
    recommendedDialogueMode: "keep",
    idea: "皮克斯电影级 3D 卡通渲染（C4D + Octane 暖调次表面散射、雕塑感绒毛发束与生动挤压拉伸表演）。暴风雨夜暖光玻璃温室里，左侧蓝灰羽毛胖胖小鸟收紧翅膀守着木门，右侧明黄长尾小鸟焦急蹦跳；开场狂风吹响门栓，两只小鸟同时转头看门再互相交换眼神；近景左侧小鸟压低眉毛认真地说：「顶住门闩，温室不会塌。」说完闭紧鸟喙；反打右侧小鸟眼睛一亮，扯起麻绳利落回应：「我去绑绳子，你护好提灯！」尾镜双鸟协作拽起麻绳冲向门口，留温暖提灯在木桌轻晃。",
  },
  {
    id: "space-cruise-blackhole-pov",
    category: "pov",
    categoryLabel: "第一视角",
    title: "黑洞邮轮客房 · 手持 POV 奇观",
    badge: "沉浸 POV",
    sourceNote: "提炼自 ofoxai Case 16 真实手持第一视角范式",
    recommendedFormat: "h3_base",
    recommendedStyle: "documentary",
    recommendedPov: "pov",
    recommendedDialogueMode: "keep",
    idea: "极具真实感的手持第一人称 POV 手机实拍质感：旅客走在奢华太空邮轮柔和暖光的地毯客房里，缓步移向弧形全景巨窗，玻璃上隐约映出房间与手机微晃倒影，窗外是一颗散发炽热琥珀吸积盘的巨大旋转黑洞；中段一只手伸入画面按下墙边开关，室内灯光骤灭，玻璃反光消失，黑洞壮丽扭曲的光环瞬间清晰铺满视野；画外第一人称轻声惊叹：「天啊，快看那个光环！」尾段镜头微向右摇回望暗光客房，沉浸式舱内低频空调声与衣物摩擦声真实环绕。",
  },
  {
    id: "official-ref2va-starter",
    category: "multi_ref",
    categoryLabel: "多参考范例",
    title: "官方六区块多参考模板（含 @图片1 绑定）",
    badge: "官方六区块范例",
    sourceNote: "严格遵循 MiniMax-H3 ref-en.txt 六区块结构",
    recommendedFormat: "h3_official",
    recommendedStyle: "cinematic",
    recommendedPov: "third",
    recommendedDialogueMode: "keep",
    needsRefs: "上传 1 张人物参考图即可直接作为 @图片1 试跑",
    idea: "基于 @图片1 的主角在雨夜温暖咖啡馆窗边翻看折叠信纸，抬头望向窗外掠过的街灯后低声说出一句台词「下一站，我就下车了。」，随后合拢信纸嘴唇自然闭合，氛围克制细腻。",
    readyPrompt: `subject_definitions:
<Subject 1> is the young adult character in @图片1, preserving facial features, hairstyle, natural skin texture, adult proportions, and wardrobe details across every shot.

summary:
[reference generation] A 15-second live-action cinema sequence featuring <Subject 1> seated beside a rain-streaked café window at night. Across three restrained shots, <Subject 1> looks down at a folded paper letter, lifts their gaze toward passing street lights outside, delivers one quiet Chinese line, and folds the letter closed as the rain continues.

retention_analysis:
<Subject 1> (appears in [Shot 1], [Shot 2], [Shot 3]): fully_preserved - facial identity, hairstyle, proportions, wardrobe colors, and fabric texture from @图片1 remain consistent across all cuts under warm interior 3000K key light and cool 6000K window spill.

detailed_description:
The target video uses a live-action 35mm cinematic style with shallow depth of field, warm 3000K tungsten table lamp key light, cool 6000K rain-lit street reflections outside the glass, and fine organic film grain.
[Shot 1] A medium shot frames <Subject 1> seated on screen-left beside a rain-streaked glass window inside a quiet wooden café, eyes focused downward on a folded cream paper letter held between both hands on the dark oak table. A warm brass lamp sits on screen-right while soft bokeh city lights drift beyond the wet glass. The camera pushes in with small amplitude at slow speed as <Subject 1> exhales gently, fingers tracing the paper crease without glancing at the camera lens.
[Shot 2] At 00:05.200, the shot cuts to an intimate close-up of <Subject 1> from a three-quarter front angle as the camera holds a static shot. Raindrop shadows slide slowly across the cheek while <Subject 1> lifts their gaze toward the dark street outside the window. Speaking in a soft, steady, slightly breathy voice, <Subject 1> (S1) says: <d>[Chinese] 下一站，我就下车了。</d> Immediately after the final syllable finishes, <Subject 1>'s lips close naturally and the jaw settles completely still.
[Shot 3] At 00:10.400, the shot transitions to a side medium close-up as the camera trucks right with small amplitude at slow speed across the table edge. <Subject 1> lowers their gaze back to the letter, folds it neatly along the existing crease, rests one palm lightly on top of the paper, and remains still as passing headlights sweep warm amber reflections across the wet windowpane.

overall_soundscape:
Steady rain taps lightly against the café glass while a quiet indoor room tone and distant muffled traffic hum continue underneath. Soft paper rustles clearly as fingers trace and fold the letter, paired with one subtle natural exhale and the faint clink of porcelain far in the background.

non_diegetic_music:
Sparse solo piano notes at a slow tempo over a restrained low cello sustain that remains quiet beneath the dialogue and fades gently into the final second.`,
  },
];
