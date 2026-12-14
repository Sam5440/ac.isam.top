/**
 * 站内分级图文教程数据（/guide 与 /guide/[slug] 的单一事实来源）。
 * 每次功能变更时需同步更新本文件与 docs/GUIDE.md，并运行 node scripts/capture-guide.mjs 刷新截图。
 */

export const GUIDE_LEVELS = [
  {
    id: 'beginner',
    label: 'Level 1 · 入门基础',
    shortLabel: '入门基础',
    badge: '入门',
    description: '3 分钟了解站点核心工作流，学会快速找题、看比赛与使用全站导航。',
  },
  {
    id: 'core',
    label: 'Level 2 · 核心刷题',
    shortLabel: '核心刷题',
    badge: '核心',
    description: '掌握逐段中英对照读题、内嵌 IDE 编译对拍与 AI 助手上下文提问。',
  },
  {
    id: 'intermediate',
    label: 'Level 3 · 进阶效率',
    shortLabel: '进阶效率',
    badge: '进阶',
    description: '用独立 IDE 工作台管理多文件工程，组卷打自定义模拟赛并追踪刷题历史。',
  },
  {
    id: 'advanced',
    label: 'Level 4 · 定制与运维',
    shortLabel: '定制与运维',
    badge: '高级',
    description: '深度定制译文样式、首页模块网格、主题与 AI 服务商，开启 PWA 离线与私有题库。',
  },
];

export const GUIDE_ARTICLES = [
  {
    slug: 'quick-start',
    level: 'beginner',
    order: 1,
    title: '3 分钟快速上手与首页总览',
    summary: '了解 AC 题库的核心使用流程、顶栏自适应导航与默认首页统计模块。',
    readTime: '3 分钟',
    routeHint: { href: '/', label: '前往首页' },
    updatedAt: '2026-12-12',
    sections: [
      {
        heading: '五步开启高效刷题',
        paragraphs: [
          'AC 题库自动抓取 AtCoder、Codeforces、Codeforces Gyms、牛客竞赛与洛谷的题目并附带简体中文译文（洛谷与牛客本身即中文官方题面），无需注册登录即可在浏览器内完成「读题 → 写代码 → 样例对拍 → AI 提问」全流程。',
        ],
        bullets: [
          '找题与看比赛：通过顶栏「题库」或「比赛」按平台、难度与关键词快速检索。',
          '双语对照读题：进入题目页默认以中英逐段对照展示，左下角「译」浮标可随时切换语言。',
          '在线编译对拍：按 ⌘J（或点击顶栏 IDE 按钮）展开右侧分栏，支持 C++ 与 Python 本地运行及样例一键对拍。',
          'AI 辅助解题：在「设置 → AI 助手」填入你的 OpenAI 兼容 API Key，即可携带当前题面、代码与报错向 AI 提问。',
          '组卷模拟赛：前往「模拟赛」挑选跨平台题目组卷，支持独立计时与链接分享。',
        ],
      },
      {
        heading: '首页与顶栏导航',
        paragraphs: [
          '首页默认展示即将开始和近期的比赛、最近做过的题、最近编辑的文件与题库统计。个人记录来自本机浏览器。顶栏提供首页、题库、比赛等入口，窄屏下其余功能收纳至「更多」菜单。',
          '跨页加载时，顶部细条提示导航状态。在同一页内跳转或返回锚点时不会出现进度条。启用系统「减少动态效果」后，加载提示保持静止。',
          '在题库或比赛列表中，再点一次顶栏的同名入口即可清空筛选并回到第一页。用浏览器后退可恢复上一次已显示在地址栏的筛选条件。',
        ],
        image: {
          src: '/images/guide/01-home.png',
          alt: '首页与顶栏导航总览',
          caption: '首页展示比赛、个人记录与题库统计，可在设置中拖拽编排模块',
        },
      },
    ],
  },
  {
    slug: 'problems-and-contests',
    level: 'beginner',
    order: 2,
    title: '题库检索与比赛浏览',
    summary: '使用多维筛选器定位目标题目，浏览五大平台历届比赛并导出整场 PDF。',
    readTime: '4 分钟',
    routeHint: { href: '/problems', label: '打开题库' },
    updatedAt: '2026-12-12',
    sections: [
      {
        heading: '题库多维筛选（/problems）',
        paragraphs: [
          '题库汇集 AtCoder、Codeforces、CF Gyms、牛客和洛谷的题目。可以组合选择平台、难度区间和关键词，每页最多显示 50 题。宽屏上还能查看平台和翻译状态。',
          '选择「全部」平台和「全部难度」，再清空关键词，即可回到完整题库的第一页。用键盘激活「清除搜索」后，可以直接输入新关键词。',
          '平台、难度和翻页会立即更新，可以用浏览器前进或后退恢复。打开超出范围的页码时，地址栏会自动改为实际页码。',
        ],
        bullets: [
          '关键词匹配题号（如 abc380_a、1000A、P1000）、比赛编号或中英文题名。',
          '题名下方会列出与译名不同的原题名和所属比赛编号。独立题目没有比赛编号。',
          '显示「没有匹配的题目」时，可放宽条件。若显示「题目加载失败」，点击「重试」即可按当前条件重新加载。',
          '洛谷题面本身就是服务端中文原文，抓取时直接入库，来源芯片显示「官方中文」，不消耗 AI 翻译额度；少数带英文原版的题目仍会走 AI 翻译。',
        ],
        image: {
          src: '/images/guide/02-problems-list.png',
          alt: '题库浏览与多维筛选',
          caption: '按平台、难度带与关键词组合检索全站题目',
        },
      },
      {
        heading: '洛谷平台能看什么',
        paragraphs: [
          '洛谷（平台标识 luogu）是第五个公开平台，由独立工作流按 P1000 起递增补库，题库与比赛数据都随 CI 自动增长。',
        ],
        bullets: [
          '题面：中文官方原文，含题干、输入输出格式、样例与说明，无需等待翻译即可阅读。',
          '样例与标签：样例可一键复制（支持 LaTeX 公式），算法标签以中文展示。',
          '比赛：洛谷已结束公开赛收录在场次列表里，可进入比赛详情查看题单，也能在模拟赛里跨平台选题组卷。',
        ],
        image: {
          src: '/images/guide/23-luogu-problems.png',
          alt: '洛谷题库与五平台筛选',
          caption: '选择「洛谷」后查看题目、难度和翻译状态',
        },
      },
      {
        heading: 'CF Gym 的中国 XCPC 真题与牛客历史场次',
        paragraphs: [
          '除了新赛增量，站内还有两批历史存量在由每日工作流持续补齐，你可以直接把它们当作训练题库使用。',
        ],
        bullets: [
          'CF Gym：**2016-12 起的十年中国 XCPC 真题已完整入库**（182 场 2248 题），覆盖 ICPC Asia 中国站 / EC-Final / China-Final / CCPC 全系列与各省赛，题面全部经多模态 AI 整理并翻译为中文。判定口径以 Codeforces 官方 country 字段为准（中国大陆 + 港澳台），不含全球总决赛、亚太其他赛区与校赛/新生赛。',
          '牛客历史：每日工作流枚举牛客历史官方赛、补开始时间并按比赛时间倒序补题面，早年的周赛/月赛场次会被陆续补全。',
        ],
      },
      {
        heading: '比赛列表分组筛选（/contests）',
        paragraphs: [
          '比赛列表按站点与赛事系列分组（如 AtCoder ABC/ARC/AGC、Codeforces Div. 1–4 / Div. 1+2、CF Gym、牛客周赛/小白月赛/练习赛/挑战赛、洛谷公开赛），每页展示 50 场比赛。筛选、搜索和页码保存在地址栏，可刷新、分享链接或用浏览器返回恢复；搜索支持中文、编号与多词标题，打开比赛后可回到原筛选结果。',
          '洛谷的「入门赛」包括带 LGR 编号的基础赛。从列表进入私有化比赛，也能点「全部比赛」回到此前的筛选结果。直接打开私有化比赛链接时，返回入口指向「私有化」。',
        ],
        image: {
          src: '/images/guide/03-contests-list.png',
          alt: '比赛列表分组筛选',
          caption: '按站点与比赛类型快速定位目标场次',
        },
      },
      {
        heading: '单场比赛详情与 PDF 导出',
        paragraphs: [
          '点击任意比赛进入详情页，可查看本场完整题目清单、每题难度评级与翻译进度。点击右上角「导出题目」可直接生成并下载 ICPC 版式的 A4 PDF（含封面、目录书签与页码）或自包含 HTML，支持纯中文、纯英文与中英对照三种排版。',
        ],
        image: {
          src: '/images/guide/04-contest-detail.png',
          alt: '单场比赛详情页',
          caption: '单场比赛题目清单与整场题目一键导出入口',
        },
      },
    ],
  },
  {
    slug: 'problem-reading',
    level: 'core',
    order: 3,
    title: '题目详情与逐段对照翻译',
    summary: '掌握比赛内切题导航、逐段中英对照、来源芯片、公式渲染与样例说明翻译。',
    readTime: '5 分钟',
    routeHint: { href: '/problems/atcoder/arc233_a', label: '查看示例题目' },
    updatedAt: '2026-12-13',
    sections: [
      {
        heading: '比赛内快速切题与双语对照',
        paragraphs: [
          '进入题目详情页后，顶部「比赛题目切换条」和视口左侧「题号竖条」可让你在本场比赛各题间一键跳转，长题面下无需滚回顶部。',
          '按显示顺序切到下一题时，题面从右侧轻移进来，上一题从左侧进入。点比赛名返回题单，或后退到列表，页面会直接恢复全宽并淡入。开启系统「减少动态效果」或使用墨水屏主题时直接切换。',
          '长题单会让当前题号保持可见。点竖条上的 × 后，切题仍保持隐藏，刷新后恢复。要长期关闭，可在设置中关闭题号竖条。',
          '题面正文采用英文原段与中文译段逐段精确配对，内置 KaTeX 公式渲染与重复图片自动去重；每段译文旁带有来源芯片（如 AI CI翻译、官方中文、机器翻译、外置 AI）。左下角「译 / N」浮标可随时对当前题目临时切换语言模式或翻译渠道。',
        ],
        image: {
          src: '/images/guide/05-problem-bilingual.png',
          alt: '题目详情页逐段对照模式',
          caption: '顶部切题条、左侧题号竖条、KaTeX 公式与逐段来源芯片',
        },
      },
      {
        heading: '样例数据与样例说明翻译',
        paragraphs: [
          '向下滚动至样例区块，每组输入输出均支持一键复制原始文本（不被公式渲染干扰）。对于 AtCoder 等附带交互过程或边界解释的样例说明，系统会独立翻译并与原文对照呈现。',
        ],
        image: {
          src: '/images/guide/06-problem-samples.png',
          alt: '题目样例与样例说明对照',
          caption: '样例交互表格与样例说明中英逐段对照',
        },
      },
      {
        heading: 'PDF 原生题面 AI 整理与矢量配图',
        paragraphs: [
          '针对 CF Gym 等原始题面为 PDF 的题目，数据流水线会在翻译前先结合 PDF 提取文本与页面截图，通过多模态 AI 自动整理为标准 Codeforces 格式（还原公式上下标、提取结构化样例，并将原题插图、几何图或流程图绘制为适配亮暗主题的 SVG 矢量图）。',
          '由于 PDF 识别、配图重绘与 AI 翻译均可能存在误差，PDF 题面顶部会显示醒目提示，提醒以原题 PDF 题面为准；你可随时点击「查看 PDF 原件」展开内嵌预览或「新窗口打开 PDF」直接核对原题。',
        ],
      },
    ],
  },
  {
    slug: 'problem-ide',
    level: 'core',
    order: 4,
    title: '题目页内嵌 IDE 与在线编译对拍',
    summary: '在题目页右侧分栏直接写代码、跑样例对拍与交互测试，全部编译均在浏览器本地完成。',
    readTime: '5 分钟',
    routeHint: { href: '/problems/atcoder/arc233_a', label: '前往题目页体验' },
    updatedAt: '2026-12-13',
    sections: [
      {
        heading: '左右分栏沉浸式写题',
        paragraphs: [
          '在题目页点击顶栏「>_ IDE ⌘J」或页面右缘「{ } IDE」舌片，即可在右侧展开内嵌 IDE 分栏，中间分隔条支持拖动调整左右比例（双击恢复对半）。',
          '切题时 IDE 保持开合状态和宽度，同时载入新题的代码与样例。切换文件或返回比赛会立即保存刚才的修改。手动点击旧文件标签，IDE 内的题面会跟随该文件。',
          '样例对拍和底部终端是两条独立编译通道，可以同时运行，互不清空输出、诊断或结果。编译、运行或等待输入时，再次运行只会终止同一入口的旧任务：终端按钮/F5 只重启终端，样例按钮只重启样例；停止按钮也只结束对应入口。样例编译错误留在样例面板，不会覆盖终端输出。模拟赛编译器也支持重新运行和重新检查。',
          '聚焦分隔条后，用左右方向键移动，按住 Shift 可加大步幅。手机模拟赛的上下分屏会随屏幕旋转调整高度，收起后题面恢复整屏。开启系统「减少动态效果」后，面板直接展开或收起。',
          '首次打开某道题时，系统会自动在工作区创建「比赛-题目」目录与对应代码/Markdown 题面文件，并将官方样例自动载入右侧测试面板。',
        ],
        bullets: [
          'C++ 运行时：基于 Clang/LLVM 22 WASM，支持 C++11–C++26 与 <bits/stdc++.h>，下载一次后离线秒级编译。',
          'Python 运行时：基于 Pyodide WASM，支持离线缓存。',
          '样例一键对拍：自动对比标准输出并高亮差异行，返回 AC / WA / TLE / RE 状态。',
          '交互运行与代码模板：支持阻塞式标准输入喂入，新建代码文件自动填入你在设置中配置的默认模板。',
        ],
        image: {
          src: '/images/guide/07-problem-compiler.png',
          alt: '题目页内嵌 IDE 与编译器分栏',
          caption: '左题面右代码分栏，自动载入当前题目工作区与官方样例',
        },
      },
      {
        heading: '题目信息双栏与原站完整网页内嵌（浏览器扩展）',
        paragraphs: [
          '每道题目与模拟赛题面页的样例区下方依次展示「题目信息」（宽屏双栏：题号与所属比赛一行、时间限制与内存限制一行，窄容器自动缩为一栏）和「原站完整网页与站内提交」面板，统一覆盖全部公开平台（AtCoder / Codeforces / CF Gym / 牛客竞赛 / 洛谷）。',
          '下载扩展包并解压（或直接使用仓库中的 extensions/ac-bridge 目录），在 Chrome / Edge 的 chrome://extensions 开启开发者模式后点击「加载已解压的扩展程序」安装（商店版可通过 `npm run ext:pack:store` 生成），隐私政策详见 /privacy/extension。',
        ],
        bullets: [
          '扩展 v2.0.1 只保留受白名单约束的本地操作（FETCH / 填码 / DOM 快照 / Cookie 同步），不执行远程代码。五个平台的解析与验证判定均在网页端完成。',
          '原站请求超过 20 秒或响应超过 4 MiB 时，扩展会停止读取。提交结果未知时，请先查看原站提交记录，避免重复提交。设置已保存但同步失败时，请按提示重新保存或重新加载扩展。',
          '自动比对当前已装插件版本与站点最新版本的差异：一致时显示「最新」，有更新时列出具体版本差异与下载入口。',
          '仅对本站发起的 sub_frame 放行响应头，不干扰直接访问各 OJ 原站。',
          '默认隐藏原题网页：进入题目页不加载原站页面，只有点击「一键提交」或「打开原题网页」时才真正开始加载。',
          '支持在扩展弹窗或选项页按平台开启 Cookie SameSite 兼容同步，保持内嵌网页登录态。',
          '自动记住每个平台的常用提交语言。',
          '人机验证状态外显：AtCoder / Codeforces / CF Gym 的 Cloudflare 验证与 reCAPTCHA / hCaptcha / 极验会在面板标题显示「待完成 / 已通过」徽章；未通过时面板自动展开内嵌网页让你手动完成（绝不自动绕过验证码），通过后自动变为「已通过」。',
        ],
        image: {
          src: '/images/guide/26-problem-origin-embed.png',
          alt: '题目信息双栏布局与原站完整网页内嵌',
          caption: '双栏题目信息下方直接嵌入原站完整网页，支持版本差异检测、填码进原站与一键提交',
        },
      },
    ],
  },
  {
    slug: 'ai-assistant',
    level: 'core',
    order: 5,
    title: 'AI 对话与 Agent 助手',
    summary: '携带当前题面、样例、代码与编译报错上下文向 AI 提问，支持多会话与 Agent 模式。',
    readTime: '4 分钟',
    routeHint: { href: '/settings#ai', label: '配置 AI 服务商' },
    updatedAt: '2026-12-07',
    sections: [
      {
        heading: '携带完整做题上下文提问',
        paragraphs: [
          '收起右侧 IDE 时点击右下角机器人悬浮按钮，或在 IDE 右侧栏切换至「AI 对话」标签，即可打开 AI 助手。你可以自由勾选附带「题面」「样例」「当前代码」「运行结果」，让 AI 直接基于你的最新 WA/CE 报错进行诊断，无需手动复制粘贴。',
        ],
        bullets: [
          '多会话管理：支持新建、重命名与切换历史对话，记录保存在本机浏览器。',
          '对话 / Agent 双模式：普通对话用于思路点拨与代码解释；Agent 模式让 AI 在浏览器沙盒（C++ / Python，wasm）里真实运行代码，用任意输入与期望输出自检后迭代，最多自动验证 4 轮。',
          '沙盒支持任意数据：模型可用 <stdin> 指定任意标准输入、<stdout> 指定期望输出（不写则只回报实际输出），同一段代码能跟多组输入批量试，一次回复还能给多段代码（如暴力 + 正解）互相对拍，不再局限于题目自带样例。',
          '后台生成、切页不中断：提问后可以切到别的题目或关闭面板，回复会在后台线程继续生成并自动保存；悬浮按钮上的绿点会提示「另有 N 个对话在后台生成」。',
          '支持思考深度调节（关 / 低 / 中 / 高）与思考过程折叠显示。',
        ],
        image: {
          src: '/images/guide/08-problem-ai-chat.png',
          alt: '题目页 AI 对话助手面板',
          caption: '支持勾选题面/样例/代码/运行结果上下文，并提供对话与 Agent 双模式',
        },
      },
    ],
  },
  {
    slug: 'ide-workbench',
    level: 'intermediate',
    order: 6,
    title: '独立 IDE 编程工作台',
    summary: '类 VS Code 与 CPH 的全功能多文件竞赛工作台，支持 zip 打包、Markdown 分屏与终端。',
    readTime: '5 分钟',
    routeHint: { href: '/ide', label: '打开 IDE 工作台' },
    updatedAt: '2026-12-14',
    sections: [
      {
        heading: '工作区、编辑器与测试面板',
        paragraphs: [
          '通过顶栏「IDE 编程台」（/ide）可进入独立全屏工作台，与题目页内嵌 IDE 共享同一份浏览器工作区数据与编译客户端。工作台会铺满顶栏以下的整个窗口（超宽屏与带鱼屏同样到边到角），需要彻底隐藏顶栏时可用右上角的伪全屏按钮。',
          '独立 IDE、题目页和模拟赛优先补全光标前可见的函数名与变量名，包括 dp 这样的短变量。C++ 常见容器按类型提示，复杂成员可按 Ctrl+Space 或 ⌘Space 请求 Clang 补全，无需开启 AI。',
          '停止输入约 1.5 秒后检查当前文件，大文件约 3 秒。点击 IDE 底部错误计数，再点「问题」中的条目跳到对应位置。C++ 单次检查最多报告 100 个错误。Python 需先在设置中下载所选运行时，按 CPython 的行为报告首个编译错误，不检查未定义变量。模拟赛也可选「编译检查」手动检查。',
          '在「设置 → 编程 → 编辑与运行」或 IDE 设置的「编辑器」中关闭「自动检查代码」，即可停用自动检查和后台 Clang 成员补全，仍可使用本地补全、手动补全和运行。',
        ],
        bullets: [
          '左侧栏：文件树（支持多文件管理、上传/下载 .zip 工程包）、题面速览与代码结构（Outline）。',
          '重命名、剪切移动或删除前会先保存相关文件，期间这些文件暂时只读。如果保存失败，操作会中止，草稿仍在编辑器中。请先按 ⌘S 或 Ctrl+S 重试保存。',
          '中间编辑区：Monaco Editor 支持多标签页（含固定标签）、AI 代码补全，以及 .md 文件的「左原文 / 右渲染」分屏预览与导出。',
          '右侧测试面板：类 CPH 样例管理，支持直接搜索站内题号导入样例或手动新建测试点，右侧还内嵌「活动标签」与设置。',
          '底部终端区：展示编译诊断、stdout/stderr、自定义 STDIN 与 GitHub Actions 作业日志。',
          '常用快捷键（默认接管，可在 设置 → 编程 → 快捷键 关闭）：⌘P 快速打开、⌘B 左侧栏、⌥⌘B 右侧栏、⌘` 终端、F5 运行当前文件、⌘Enter 运行全部样例、⇧⌘E 文件树、Alt+N 新建文件、⌃W 关闭当前标签（Windows 为 Alt+W）、⌥⌘= / ⌥⌘- 调整字号、F11 页面全屏。',
        ],
        image: {
          src: '/images/guide/12-ide.png',
          alt: '独立 IDE 编程工作台',
          caption: '点击底部「问题」中的报错，跳到第 7 行拼错的变量名 secnod。',
        },
      },
      {
        heading: '接管 VS Code 快捷键与一览面板',
        paragraphs: [
          '焦点位于 IDE 内（/ide 整页、题目页内嵌 IDE、模拟赛编译器分栏）时，页面会接管一批 VS Code 风格的快捷键；焦点离开 IDE 或落在聊天 / 样例输入框、集成终端里时不会误触。按 ⇧⌘/（Windows 为 Ctrl+Shift+/）可随时打开快捷键一览，支持按功能名或按键搜索。',
        ],
        bullets: [
          '文件与标签：⌘S 保存、⇧⌘S 下载当前文件、⌘P 快速打开、Alt+N 新建文件、Alt+Shift+N 新建文件夹、⌃W（Windows Alt+W）关闭标签、⌃⌥←/→ 切换标签、Alt+P 置顶标签。',
          '视图：⌘B 左侧栏、⌥⌘B 右侧栏、⌘` 终端、⇧⌘E 文件树、⇧⌘M 样例面板、Alt+Z 自动换行、⌥⌘= / ⌥⌘- / ⌥⌘0 字号缩放、F11 全屏。',
          '运行：F5（Windows 建议 Ctrl+Alt+Enter）运行当前文件、⌘Enter 运行全部样例、⌃⌥Backspace 停止运行。',
          '被浏览器抢走的按键（⌘W、⌘T、⌃Tab、⌘1–9、⌘=、F5 等）无法在网页内拦截，一览面板底部会单独列出并给出替代键，避免按了没反应。',
          '关闭方式：设置 → 编程 → 快捷键 关闭「接管 IDE 快捷键」；关闭后浏览器默认行为回归，编辑器自身的撤销 / 查找 / 注释 / 格式化不受影响。',
        ],
      },
    ],
  },
  {
    slug: 'simulator',
    level: 'intermediate',
    order: 7,
    title: '自定义模拟赛与链接分享',
    summary: '自由挑选跨平台题目组卷训练，支持独立计时、排序、PDF 导出与链接分享。',
    readTime: '5 分钟',
    routeHint: { href: '/simulator', label: '创建模拟赛' },
    updatedAt: '2026-12-13',
    sections: [
      {
        heading: '创建与管理模拟赛（/simulator）',
        paragraphs: [
          '在模拟赛页面，你可以粘贴跨平台题单（AtCoder / Codeforces / CF Gyms / 牛客 / 洛谷）快速核验题目并创建模拟赛，支持设置比赛时长、每题分值与自定义别名，也可批量导入或导出赛题列表与训练日志。',
          '长别名在核验结果里会自动换行。手机上点「管理比赛」后，可根据标题勾选场次。',
        ],
        image: {
          src: '/images/guide/10-simulator-list.png',
          alt: '模拟赛列表与管理页',
          caption: '管理本机保存的多场模拟赛，支持搜索、批量导入导出与新建比赛',
        },
      },
      {
        heading: '模拟赛详情、计时与分享（/contests/sim/[id]）',
        paragraphs: [
          '进入模拟赛详情页后，可启动比赛总计时并追踪每道题的独立用时与完成状态。题目按显示位置自动编号为 1A、2B…，支持按「原始顺序 / 原比赛出现时间 / 难度」正反排序，底层计时与代码草稿始终绑定原题。',
          '切题时保留桌面分栏或手机分屏。离开当前题前会保存代码和自定义样例，切换到另一道题会停止正在运行的程序。',
          '手机进入题面时默认收起编译器，不会改变桌面偏好。首次展开时加载编辑器，收起后再展开会保留代码。在编译器中单独选了另一题时，当前题目的 AI 对话和提交面板不会自动读取那道题的代码。',
          '点击「复制当场链接」会将整套题单编码到 URL 的 #data= 中（支持普通与 Base64 兼容短链格式），队友打开链接即可开始独立计时。',
        ],
        image: {
          src: '/images/guide/11-simulator-contest.png',
          alt: '模拟赛详情与计时面板',
          caption: '实时总计时器、1A/2B 题单排序、平均评级统计与一键链接分享',
        },
      },
    ],
  },
  {
    slug: 'calendar-and-history',
    level: 'intermediate',
    order: 8,
    title: '比赛日历与浏览历史',
    summary: '查看近期各大 OJ 赛程日历，自动记录做题停留时长与最近对拍结果。',
    readTime: '3 分钟',
    routeHint: { href: '/calendar', label: '查看比赛日历' },
    updatedAt: '2026-12-15',
    sections: [
      {
        heading: '比赛日历（/calendar）',
        paragraphs: [
          '赛程来自定时同步的 Clist 快照，开赛时间按本地时区显示。勾选站点即可筛选，点击「更多站点」可选 CF Gym 等其他来源。站点旁的数字是当前范围内的比赛数。',
          '拖动站点下方的滑条可逐日调整起始日。「上一周」「下一周」移动 7 天，「上个月」「下个月」按自然月移动。目标月没有对应日期时，取该月最后一天。',
          '「今天」回到默认范围（今天前 3 天至后 15 天）。点击「调整范围」可修改前后天数。移动起始日时展示天数保持不变，超出快照覆盖时间时会显示提示。',
          '已收录的比赛直接打开本站详情。时间旁带 ↗ 的比赛尚未收录，点击后在新标签页打开官网。',
        ],
        image: {
          src: '/images/guide/09-calendar.png',
          alt: '比赛日历周网格视图',
          caption: '勾选站点，再拖动滑条或按周、按月切换赛程',
        },
      },
      {
        heading: '浏览历史与做题状态（/history）',
        paragraphs: [
          '题面在前台累计停留满 1 分钟后会出现在列表中。切换浏览器标签时暂停计时，站内切题会计入最后几秒。记录保存在本机，可按平台、最近判题状态或关键词查找。',
          '确认「清空历史」会删除全部记录，包括筛选隐藏和未满 1 分钟的记录，无法撤销。清空失败时保留列表，可重试。',
        ],
        image: {
          src: '/images/guide/14-history.png',
          alt: '浏览历史记录表',
          caption: '自动追踪停留时长与最近编译器对拍结果，支持关键词检索',
        },
      },
    ],
  },
  {
    slug: 'settings-reading-home',
    level: 'advanced',
    order: 9,
    title: '阅读偏好与首页布局定制',
    summary: '自定义题面默认语言、24 种译文视觉效果组合，以及可视化的首页模块网格。',
    readTime: '4 分钟',
    routeHint: { href: '/settings#reading', label: '前往阅读设置' },
    updatedAt: '2026-12-07',
    sections: [
      {
        heading: '题面与翻译设置（/settings#reading）',
        paragraphs: [
          '可设置默认题面语言（中英对照 / 原文 / 仅中文）、默认翻译渠道优先级、牛客题面是否默认开启翻译、比赛切题条与左侧竖条开关。',
          '「译文样式库」提供 24 种可组合效果（虚线/波浪下划线、边框、高亮、引用、模糊学习模式等）及字号、行高、段间距调节，修改后即时预览且不破坏原文公式与代码块。',
        ],
        image: {
          src: '/images/guide/16-settings-reading.png',
          alt: '设置页 - 题面与翻译',
          caption: '配置默认阅读语言、翻译渠道、首页展示赛制与译文视觉样式',
        },
      },
      {
        heading: '首页可视化布局编辑器（/settings#home）',
        paragraphs: [
          '首页布局提供「小组件布局」（10 套可视化预设）与「高级 HTML」（12 套 HTML 预设）双模式。你可以从模块库拖入新组件、调整宽高（列表条数自动随高度匹配），并在下方通过真实首页数据实时预览，确认后点击「保存布局」生效。',
          '「比赛列表」与「题目列表」组件都带平台参数，可选全部平台或单独锁定 AtCoder / Codeforces / CF Gyms / 牛客 / 洛谷；例如把两个组件都设成洛谷，就得到一个只展示洛谷题目与比赛的首页。',
        ],
        image: {
          src: '/images/guide/17-settings-home.png',
          alt: '设置页 - 首页布局编辑器',
          caption: '10 套可视化预设与模块网格编辑器，下方支持真实数据实时预览',
        },
      },
    ],
  },
  {
    slug: 'settings-appearance-coding-ai',
    level: 'advanced',
    order: 10,
    title: '外观主题、编程与 AI 服务商配置',
    summary: '切换 Kimi/Deepseek UI 主题、配置 C++ 编译标准与模板，并按功能指派 AI 模型。',
    readTime: '4 分钟',
    routeHint: { href: '/settings#appearance', label: '前往外观设置' },
    updatedAt: '2026-12-08',
    sections: [
      {
        heading: '外观与主题系统（/settings#appearance）',
        paragraphs: [
          '内置夜间、日间、墨水屏三种模式，并提供 Kimi UI（Apple 风拟态玻璃、云白、青野、星夜、墨紫）与 Deepseek UI 主题库，网页外观可自动联动 Monaco 编辑器语法配色；还支持编写自定义主题与全局 CSS。',
          '将 IDE 主题联动改为「手动」后，刷新页面或切换网页主题都会保留你选择的编辑器配色。',
        ],
        image: {
          src: '/images/guide/18-settings-appearance.png',
          alt: '设置页 - 外观与主题',
          caption: '内置模式、模板主题库、IDE 主题联动与自定义 CSS',
        },
      },
      {
        heading: '编程与原站联动设置（/settings#coding · #origin）',
        paragraphs: [
          '顶部提供「原站内嵌与一键提交」扩展连接检测、插件版本差异比对、本地扩展包下载，以及默认标签页、内嵌高度、自动加载与提交前确认开关；下方配置默认语言（C++ / Python）、C++ 标准（C++11–C++26）、新建文件的默认代码模板、编辑器字号与运行超时时间，也可调整手机端编译器布局与专用编程键盘。',
          '手机端的原站内嵌窗口高度分两行显示。键盘操作时用 Tab 进入选项组，方向键切换，Home 和 End 选择第一项或最后一项。',
        ],
        image: {
          src: '/images/guide/19-settings-coding.png',
          alt: '设置页 - 编程与原站联动设置',
          caption: '配置原站扩展内嵌、编译器默认语言、C++ 标准、代码模板与编辑器交互偏好',
        },
      },
      {
        heading: 'AI 服务商与代码补全（/settings#ai）',
        paragraphs: [
          '顶部能力总览实时呈现实时翻译、AI 对话与 AI 代码补全的就绪状态，点击卡片可快速跳转。添加服务商支持 DeepSeek、OpenAI、SiliconFlow、Anthropic、Ollama 等一键模板填充与模型拉取，本地服务自动豁免 API Key 并锁定浏览器直连；功能模块支持搜索挑选模型、设置思考深度与独立控制是否经本站代理转发。',
          'AI 代码补全支持「在线模型 / 本地服务（DeepSeek FIM / OpenAI 兼容 / Ollama）」与「WebGPU 本地（WebLLM）」双模式隔离配置，无需新建方案即可直接启用并实时同步端点预览；支持自动/手动（Alt+\\）触发、0–3000ms 额外防抖、流式输出（收齐完整首行或短段即渲染幽灵文本，避免半词截断）、采样温度 0 保留与自定义停止词。编辑或取消时会即时中止旧请求，超时在 IDE 状态栏明确提示「AI 超时」，并在折叠区提供缓存命中统计与记录各阶段耗时的可检索诊断日志。',
        ],
        image: {
          src: '/images/guide/20-settings-ai.png',
          alt: '设置页 - AI 助手配置',
          caption: '统一管理 AI 服务商、各功能模型指派、AI 对话与在线/WebGPU 代码补全设置',
        },
      },
    ],
  },
  {
    slug: 'offline-pwa-mobile',
    level: 'advanced',
    order: 11,
    title: 'PWA 离线题库与移动端适配',
    summary: '一键缓存近期比赛与 C++ 编译器实现断网刷题，了解手机端分屏与专用编程键盘。',
    readTime: '4 分钟',
    routeHint: { href: '/settings#data', label: '前往离线与数据' },
    updatedAt: '2026-12-12',
    sections: [
      {
        heading: '离线题库与分级数据清理（/settings#data）',
        paragraphs: [
          '在「离线与数据」分区，可一键同步最近 30–200 场比赛的全部页面与静态资源，并可下载约 139 MiB 的 C++ 离线编译器运行时，在无网络环境下依然可以完整阅读题面、渲染公式与编译对拍。',
          '同步完成状态会显示失败数量；停止同步与清理缓存会等待在途下载真正取消，避免清理过程中缓存又被后台任务写回。',
          '可导出或导入 JSON 格式的设置备份。备份不含草稿和对话记录，但可能含 AI 服务商密钥，请勿公开分享。导出会跳过无法读取的设置，并保留无法解析的原始文本。',
          '清理本机数据前请核对范围，可选择「清理页面缓存」「清空 IDE 文件」或「清空全部本机数据」。',
        ],
        image: {
          src: '/images/guide/21-settings-data.png',
          alt: '设置页 - 离线与数据管理',
          caption: 'PWA 离线同步、C++ 编译器下载、设置导入导出与分级缓存清理',
        },
      },
      {
        heading: '移动端响应式与编程键盘',
        paragraphs: [
          '针对 320px–430px 手机屏幕深度适配：首页自动收拢为单列紧凑流式布局；题目页支持「上下分屏（上题面、下编译器）」与站内编程键盘（快捷输入括号、分号、# 等高频符号）。网站可安装为 PWA 应用，并自带构建版本门卫自动处理发版更新。',
        ],
        image: {
          src: '/images/guide/22-mobile-home.png',
          alt: '移动端首页响应式布局',
          caption: '390px 手机视口下的单列紧凑首页与自适应顶栏',
        },
      },
    ],
  },
  {
    slug: 'private-vault-and-ci',
    level: 'advanced',
    order: 12,
    title: '私有化加密题库与抓取日志',
    summary: '使用 AES-GCM 加密存放内部训练赛，并通过抓取日志看板实时追踪题库同步状态。',
    readTime: '3 分钟',
    routeHint: { href: '/contests/private', label: '访问私有化平台' },
    updatedAt: '2026-12-13',
    sections: [
      {
        heading: '私有化加密题库（/contests/private）',
        paragraphs: [
          '私有化平台用于发布需要密码解锁的内部比赛或私有题单。题面通过脚本以 AES-GCM 加密打包进仓库，服务端不保存任何明文；访客在浏览器内输入密码后于本机实时解密渲染，支持勾选「记住密码 30 天」。',
          '私有题的代码保存在 private-比赛编号 目录。首次创建时会沿用原比赛目录中同题号、同语言的代码。题面与样例只在解锁期间使用，自定义样例不会永久保存。旧版题面存档和其他文件仍在原目录，分享工作区前请检查内容。',
          '聚焦「添加提示词」或「加密代码用法」后，可用 Enter 或空格展开和收起。旁边的复制按钮可独立使用。',
        ],
        image: {
          src: '/images/guide/13-private-hub.png',
          alt: '私有化加密题库入口',
          caption: '私有化加密比赛列表、解锁入口与 CLI 打包指引',
        },
      },
      {
        heading: '抓取日志看板（/ci）',
        paragraphs: [
          '抓取日志页实时同步仓库近 60 天的 GitHub Actions 运行状态，展示每小时主抓取、CF Gyms 每日补扫、洛谷与牛客历史补齐以及构建检查的成功率与单轮产出，并支持展开查看每个作业与步骤的完整运行日志。',
        ],
        image: {
          src: '/images/guide/15-ci-dashboard.png',
          alt: '抓取日志看板',
          caption: 'GitHub Actions 运行状态、活动柱状图与明细日志同步',
        },
      },
    ],
  },
];

export function getGuideArticle(slug) {
  return GUIDE_ARTICLES.find((a) => a.slug === slug) || null;
}

export function getGuideLevel(levelId) {
  return GUIDE_LEVELS.find((l) => l.id === levelId) || null;
}
