/**
 * 「中国 XCPC」赛事判定与分级（纯函数，无 FS / 网络副作用，可单测）。
 *
 * 口径（2026-12-07 用户指定：仅中国 XCPC，时间线收窄到最近 10 年）：
 *
 *   tier `core`        —— XCPC 正赛，必收
 *     · ICPC Asia 中国站（Regional / Onsite / Online / Invitational / Site）
 *     · ICPC Asia East Continent Final（EC-Final）
 *     · ICPC China-Final
 *     · ICPC Asia 港澳台赛区（Taipei / Taiwan / Hong Kong / Macau）
 *     · CCPC 全系列（Final / Onsite / Online / Qualification / 女生专场 /
 *       National Invitational / 省赛冠名）
 *     · 中国大学生程序设计竞赛 / China Multi-Provincial / Chinese <区域>
 *
 *   tier `provincial`  —— 中国省赛 / 市级赛（无 CCPC 冠名的 Provincial Collegiate）
 *
 *   tier `school`      —— 高校校赛 / 新生赛 / 学院赛 / 队内选拔
 *                          （**不属于 XCPC 正赛**，`isCnXcpcContest()` 判 false，
 *                           仅在需要统计「库里有多少校赛」时才用得上）
 *
 * 判定顺序：FOREIGN 黑名单 → core → school → provincial → null。
 * 设计取向：**宁准勿滥**——校赛有几百场且不是 XCPC，混进来会让题库语义变味。
 *
 * 踩坑记录：
 *  - `Open Cup` / `Universal Cup` 常作为**后缀**挂在 CCPC 现场赛标题里
 *    （`The 2021 CCPC Guilin Onsite (XXII Open Cup, Grand Prix of EDG)`），
 *    因此不能把 `open cup` 当外国赛事关键词排除。
 *  - `\bCCPC\b` 匹配不到 `CCPC2026黑龙江省…`（C 与 2 都是词字符，无边界），
 *    所以判定前先把标题「标点归一化」成空格分隔的词流（见 `normalize()`），
 *    之后统一用 `\b` 边界，既修好 CCPC 粘连，也修好 `ACM-ICPC, Asia Nanjing`
 *    这种**逗号打断**的写法（2026-12-07 实测：旧实现漏判 14 场中国正赛）。
 *  - `cpc` 作为弱 token 会误命中 NCPC / GCPC / ACPC / DCPC，一律不用。
 *  - `Zhejiang University Collegiate Programming Contest` 这类**省名 + 校名**
 *    的校赛必须落到 school：因此 school 判定排在 provincial 之前，
 *    并且 provincial 要求「有省/市名 + 省赛语境 + 没有 University/College」。
 */

/** 标题归一化：小写 + 所有非字母数字（含中英文标点、连字符）压成单个空格。 */
function normalize(title) {
  return ` ${String(title ?? '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim()} `;
}

/** 非中国实体 / 赛区（命中即排除，优先于任何纳入规则）。
 *  注意：有 `country` 字段的场次不会走到这里（country 更权威）。 */
const FOREIGN = [
  // 亚洲其它赛区与国名
  'dhaka', 'jakarta', 'seoul', 'tehran', 'tabriz', 'shiraz', 'hanoi', 'ho chi minh', 'danang',
  'manila', 'bangkok', 'kuala lumpur', 'yangon', 'colombo', 'amritapuri', 'kanpur', 'kharagpur',
  'bangalore', 'yokohama', 'tokyo', 'tsukuba', 'japan', 'korea', 'indonesia', 'malaysia',
  'singapore', 'sri lanka', 'bangladesh', 'pakistan', 'nepal', 'myanmar', 'thailand', 'vietnam',
  'philippines', 'india', 'iran', 'syria', 'syrian', 'aleppo', 'idlib', 'homs', 'damascus',
  'shorouk', 'egypt', 'jordan', 'amman', 'saudi', 'gulf', 'arab', 'iraq', 'lebanon', 'beirut',
  'nakhon pathom', 'aizu', 'fukuoka', 'daejeon', 'hatyai', 'chiang mai', 'penang', 'hue',
  'pacific championship', 'asia pacific',
  // 欧洲
  'nerc', 'neerc', 'nwerc', 'cerc', 'swerc', 'seerc', 'ukiepc', 'germany', 'german', 'gcpc',
  'nordic', 'ncpc', 'poland', 'france', 'italy', 'spain', 'portugal', 'netherlands', 'belgium',
  'switzerland', 'austria', 'czech', 'slovakia', 'hungary', 'romania', 'bulgaria', 'serbia',
  'croatia', 'slovenia', 'bosnia', 'macedonia', 'albania', 'greece', 'turkey', 'israel', 'russia',
  'moscow', 'belarus', 'moldova', 'ukraine', 'armenia', 'georgia', 'azerbaijan', 'kazakhstan',
  'kyrgyz', 'uzbek', 'tajik', 'turkmen', 'lithuania', 'latvia', 'estonia', 'finland', 'sweden',
  'norway', 'denmark', 'iceland', 'ireland', 'british', 'united kingdom',
  // 美洲 / 非洲 / 大洋洲
  'north america', 'latin america', 'south america', 'brazil', 'argentina', 'mexico',
  'colombia', 'chile', 'peru', 'canada', 'africa', 'morocco', 'australia', 'new zealand',
  'world finals',
  // 非 XCPC 生态
  'kotlin heroes', 'technocup', 'технокубок', 'vk cup', 'petrozavodsk',
  'winter camp', 'summer camp', 'olympiad', 'egoi', 'baltic', 'ceoi',
];

/** tier core：XCPC 正赛（ICPC Asia 中国站 / EC-Final / China-Final / CCPC）。 */
const CORE = [
  /\bicpc\s+asia\b/,
  /\bacm\s+icpc\s+asia\b/,
  /\bicpc\s+china\b/,
  /\bchina\s+final\b/,
  /\bacm\s+icpc\s+china\s+final\b/,
  /\bec\s+final\b/,
  /\beast\s+continent\s+final\b/,
  /\bccpc\b|ccpc(?=\d)/,
  /\bchina\s+collegiate\b/,
  /\bchina\s+multi\s+provincial\b/,
  /\bchinese\s+(?:northeast|northwest|southwest|southeast|north|south|east|west)\b/,
  /中国大学生程序设计竞赛/,
];

/** tier school：高校自办赛 / 新生赛 / 学院赛 / 队内选拔（不属于 XCPC 正赛）。 */
const SCHOOL = [
  /\bfreshman\b|\bfreshmen\b/,
  /\b(?:university|college|institute|academy|polytechnic)\b/,
  /\bclass\s+preliminary\b/,
  /\bteam\s+selection\b/,
  /\btrials?\b/,
  // 中文校赛：`西华师范大学程序设计竞赛`、`华南师范大学…`、`哈尔滨工程大学…`
  // 注意 `(?!生)`：`大学生程序设计竞赛` 的「大学」是「大学生」，不是校名
  /(?:大学|学院)(?!生)|校赛|新生赛|院赛|学院赛|选拔赛|校内赛/,
];

/** 中国省级行政区 + 直辖市。 */
const CN_PROVINCES = [
  'anhui', 'fujian', 'gansu', 'guangdong', 'guangxi', 'guizhou', 'hainan', 'hebei', 'heilongjiang',
  'henan', 'hubei', 'hunan', 'jiangsu', 'jiangxi', 'jilin', 'liaoning', 'ningxia', 'qinghai',
  'shaanxi', 'shandong', 'shanxi', 'sichuan', 'yunnan', 'zhejiang', 'xinjiang', 'tibet',
  'inner mongolia', 'hong kong', 'macau', 'macao', 'taiwan',
  'beijing', 'shanghai', 'tianjin', 'chongqing',
];

/** 中国主要赛事举办城市（ICPC/CCPC 站点名常只写城市，不写 Asia）。 */
const CN_CITIES = [
  'nanjing', 'shenyang', 'xuzhou', 'jinan', 'jiaozuo', 'kunming', 'wuhan', 'guangzhou',
  'guilin', 'harbin', 'changchun', 'mianyang', 'qinhuangdao', 'weihai', 'xian', 'chengdu',
  'hangzhou', 'nanchang', 'zhuhai', 'nanning', 'shenzhen', 'dalian', 'qingdao', 'yantai',
  'luoyang', 'zhengzhou', 'changsha', 'hefei', 'fuzhou', 'xiamen', 'suzhou', 'wuxi', 'ningbo',
  'wenzhou', 'shijiazhuang', 'taiyuan', 'lanzhou', 'urumqi', 'hohhot', 'guiyang', 'kunshan',
  'xiangtan', 'baotou', 'tangshan', 'shantou', 'zhanjiang', 'haikou', 'sanya', 'xianyang',
  'baoding', 'jinhua', 'shaoxing', 'huzhou', 'jiaxing', 'taizhou', 'zhoushan', 'yangzhou',
  'changzhou', 'nantong', 'linyi', 'weifang', 'jining', 'dezhou', 'liaocheng', 'zibo',
  'anshan', 'fushun', 'qiqihar', 'daqing', 'mudanjiang', 'yichang', 'xiangyang', 'jingzhou',
  'huangshi', 'shiyan', 'zhuzhou', 'hengyang', 'yueyang', 'changde', 'ganzhou', 'jiujiang',
  'shangrao', 'putian', 'quanzhou', 'zhangzhou', 'longyan', 'sanming', 'nanping', 'ningde',
  'meizhou', 'shaoguan', 'huizhou', 'zhongshan', 'jiangmen', 'yangjiang', 'maoming', 'zhaoqing',
  'qingyuan', 'chaozhou', 'jieyang', 'liuzhou', 'guigang', 'yulin', 'baise', 'hechi', 'laibin',
  'chongzuo', 'fangchenggang', 'qinzhou', 'beihai', 'wuzhou', 'taipei', 'taiwan', 'taoyuan',
  'yinchuan', 'shizuishan', 'xining', 'hulunbuir', 'ordos', 'jiamusi', 'suihua', 'hegang',
  'xi an',
];

/** CF API `country` 字段里属于「中国 + 港澳台」的取值（权威归属判定）。 */
const CN_COUNTRIES = new Set(['China', 'Taiwan', 'Hong Kong', 'Macao', 'Macau']);

/** 省赛 / 市赛语境词。 */
const PROVINCIAL_CONTEXT =
  /\bprovincial\b|\bcollegiate\s+programming\s+contest\b|\bmunicipal\b|省(?:级)?大学生程序设计竞赛|市大学生程序设计竞赛|省赛/;

/** 是否含中国城市 / 省份名（用于「ICPC + 中国城市 + 站点词」这类标题）。 */
function hasCnPlace(norm) {
  return CN_PROVINCES.some((p) => norm.includes(` ${p} `)) || CN_CITIES.some((c) => norm.includes(` ${c} `));
}

/** ICPC 系列的站点词（Regional / Site / Onsite / Invitational / Final）。 */
const ICPC_SITE_WORD = /\b(?:regional|onsite|site|invitational|final|preliminary)\b/;

/** 中文城市/省份名（无 ASCII 写法，需单独识别）。 */
const CN_CJK_PLACE =
  /北京|上海|天津|重庆|南京|杭州|广州|深圳|成都|武汉|长沙|合肥|济南|青岛|沈阳|大连|哈尔滨|长春|苏州|宁波|温州|昆明|桂林|南宁|南昌|福州|厦门|郑州|太原|石家庄|乌鲁木齐|兰州|银川|西宁|贵阳|海口|烟台|威海|洛阳|徐州|扬州|金华|焦作|湘潭|珠海|东莞|佛山|泉州|漳州|绍兴|湖州|嘉兴|台州|舟山|绵阳|宜宾|南充|香港|澳门|台北|台湾|新竹|高雄|河北|山西|辽宁|吉林|黑龙江|江苏|浙江|安徽|福建|江西|山东|河南|湖北|湖南|广东|广西|海南|四川|贵州|云南|陕西|甘肃|青海|宁夏|新疆|西藏|内蒙古/;

/**
 * 判定一场比赛的中国 XCPC 归属与层级。
 *
 * **归属判定优先级（2026-12-07 修正）**：
 *   1. CF API 的权威 `country` 字段（gym 有 1666/2023 场带此字段）——
 *      非中国/港澳台直接排除，中国/港澳台直接进入档位判定；
 *   2. 没有 `country` 时回退到标题启发式（`FOREIGN` 黑名单 + 中国地点）。
 *
 * 踩坑记录：旧实现把 `/\bicpc\s+asia\b/` 直接当 core，导致
 * `ICPC Asia Nakhon Pathom`（泰国）/ `Aizu` `Fukuoka`（日本）/
 * `Daejeon`（韩国）/ `Hatyai`（泰国）被误收——只要标题里有 "ICPC Asia"
 * 就中招。现在先看 `country`，无 country 才走标题规则。
 *
 * @param {{title?: string, id?: number|string, country?: string|null, city?: string|null}} contest
 * @returns {{tier: 'core'|'provincial'|'school'|null, reason: string}}
 */
export function classifyCnXcpc(contest) {
  const title = String(contest?.title ?? '');
  if (!title.trim()) return { tier: null, reason: 'empty-title' };
  const norm = normalize(title);

  // —— 1. 权威 country 字段优先 ——
  const country = String(contest?.country ?? '').trim();
  if (country) {
    if (!CN_COUNTRIES.has(country)) return { tier: null, reason: `foreign-country:${country}` };
    // 中国/港澳台：country 已确认，剩下只判档位（不再走 FOREIGN 黑名单，
    // 因为标题里可能出现 "Open Cup" 等非地理词）。
    return classifyTier(title, norm, true);
  }

  // —— 2. 无 country：标题启发式 ——
  for (const kw of FOREIGN) {
    if (norm.includes(` ${kw} `) || norm.includes(` ${kw}s `)) {
      return { tier: null, reason: `foreign:${kw}` };
    }
  }
  return classifyTier(title, norm, false);
}

/** 档位判定（country 已确认或未知时共用；`trusted` 表示地区已确认）。 */
function classifyTier(title, norm, trusted) {
  for (const re of CORE) {
    if (re.test(norm) || re.test(title)) return { tier: 'core', reason: trusted ? 'core:country' : 'core' };
  }

  // 「ICPC/ACM/国际大学生程序设计竞赛 + 中国城市 + 站点词」：
  //   `2020 ICPC Shanghai Site`、`2024 ICPC National Invitational ..., Wuhan Site`、
  //   `2022 International Collegiate Programming Contest, Jinan Site`
  if (hasCnPlace(norm) && ICPC_SITE_WORD.test(norm) && /\b(?:icpc|acm|international collegiate programming contest)\b/.test(norm)) {
    return { tier: 'core', reason: 'icpc-cn-site' };
  }

  for (const re of SCHOOL) {
    if (re.test(norm) || re.test(title)) return { tier: 'school', reason: 'school' };
  }

  // 中文直辖市/省赛：「北京市大学生程序设计竞赛」「重庆市大学生程序设计竞赛」
  if (/[省市]大学生程序设计竞赛/.test(title)) {
    return { tier: 'provincial', reason: 'provincial-cjk' };
  }
  if (CN_CJK_PLACE.test(title) && /程序设计竞赛|算法竞赛/.test(title)) {
    return { tier: 'provincial', reason: 'provincial-cjk' };
  }
  // 「ICPC/ACM + 中文赛事名（无国名）」：大陆/港澳台的地区邀请赛、省赛冠名赛。
  if (/\b(?:icpc|acm)\b/.test(norm) && CN_CJK_PLACE.test(title)) {
    return { tier: 'core', reason: 'icpc-cn-cjk' };
  }
  if (hasCnPlace(norm) && PROVINCIAL_CONTEXT.test(norm)) {
    return { tier: 'provincial', reason: 'provincial' };
  }

  return { tier: null, reason: 'no-signal' };
}

/**
 * 是否属于中国 XCPC **正赛**（core 或 provincial）。
 * 校赛 / 新生赛（school）不算。
 */
export function isCnXcpcContest(contest) {
  const { tier, reason } = classifyCnXcpc(contest);
  return { cn: tier === 'core' || tier === 'provincial', tier, reason };
}

/** 档位是否满足要求（`all` 全收；否则只收该档）。 */
export function tierMatches(tier, want) {
  if (!want || want === 'all') return Boolean(tier);
  return tier === want;
}

/**
 * 是否落在「最近 N 年」窗口内（含边界）。
 * @param {string|null|undefined} startTime ISO 时间字符串
 * @param {Date} since 起始时刻
 */
export function isWithinYears(startTime, since) {
  if (!startTime) return false;
  const ms = new Date(startTime).getTime();
  return Number.isFinite(ms) && ms >= since.getTime();
}

/** 默认窗口起点：当前时刻往前 N 年（UTC，按整年回退）。 */
export function yearsAgo(years, now = new Date()) {
  const d = new Date(now.getTime());
  d.setUTCFullYear(d.getUTCFullYear() - years);
  return d;
}
