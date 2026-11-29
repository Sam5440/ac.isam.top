/**
 * 主题注册表(node/浏览器同源,纯数据 + 浏览器侧 CRUD)。
 *
 * 三层主题:
 * 1. 内置 3 种(夜间/日间/墨水屏)——沿用 <html> class 驱动(dark / 无 / eink),
 *    变量定义在 app/globals.css;
 * 2. 模板 21 套(One Dark 8 套 + Neon 系列 2 套 + Claude UI 2 套 + Kimi UI 5 套 + Deepseek UI 4 套)——html[data-theme] 属性 +
 *    <style id="ac-theme-css"> 注入 css 字段驱动;base 决定同时挂的 Tailwind
 *    基类(dark = 保留 .dark 使 dark: 变体生效,light = 无类);
 * 3. 用户自定义主题——localStorage stmt-custom-themes-v1,机制同模板,
 *    可从任一模板复制 CSS 起步。family 仅用于主题库分组,不影响主题 id 与存量设置。
 *
 * 模板/自定义主题的 css 必须覆盖:标准 CSS 变量(html[data-theme=id] 选择器)+
 * 编译器周边硬编码暗色(.compiler-edge-tab / .compiler-launch / .compiler-toast /
 * .cp-kb*,参照 globals.css 里 .eink 的覆盖写法)。
 */

export const BUILTIN_THEMES = [
  { id: 'dark', label: '夜间', kind: 'builtin', family: 'deepseek', base: 'dark', swatch: ['#141417', '#1f1f24', '#e4e4e7', '#fafafa'] },
  { id: 'light', label: '日间', kind: 'builtin', family: 'deepseek', base: 'light', swatch: ['#ffffff', '#f4f4f5', '#18181b', '#18181b'] },
  { id: 'eink', label: '墨水屏', kind: 'builtin', family: 'deepseek', base: 'eink', swatch: ['#f9f8ef', '#fefdfa', '#5236c8', '#29293d'] },
];

/** 编译器周边(全局硬编码暗色)→ 主题变量的统一覆盖块,全部模板共用。 */
function compilerOverrides(id) {
  const s = `html[data-theme="${id}"]`;
  return `/* 编译器周边(globals 硬编码暗色)→ 主题配色 */
${s} .compiler-edge-tab { color: var(--primary); background: var(--card); border-color: var(--border); }
${s} .compiler-edge-tab:hover { background: var(--accent); }
${s} .compiler-launch { background: var(--secondary); color: var(--primary); border-color: var(--border); }
${s} .compiler-launch:hover { background: var(--accent); border-color: var(--ring); }
${s} .compiler-launch kbd { color: var(--muted-foreground); }
${s} .compiler-toast { background: var(--popover); color: var(--popover-foreground); }
${s} .cp-kb { background: var(--background); }
${s} .cp-kb-key { background: var(--secondary); color: var(--foreground); }
${s} .cp-kb-key-tool { background: var(--muted); color: var(--muted-foreground); }
${s} .cp-kb-key:active,
${s} .cp-kb-key[data-active] { background: color-mix(in srgb, var(--primary) 38%, transparent); transform: scale(0.96); }`;
}

const nordCss = `/* Nord 极夜 —— 冷蓝灰暗色,源自 nordtheme.com 官方 Polar Night / Frost / Aurora 色板 */
html[data-theme="nord"] {
  color-scheme: dark;
  --radius: 0.625rem;
  --background: #2e3440;
  --foreground: #eceff4;
  --card: #353c4a;
  --card-foreground: #eceff4;
  --popover: #3b4252;
  --popover-foreground: #eceff4;
  --primary: #88c0d0;
  --primary-foreground: #2e3440;
  --secondary: #3f4757;
  --secondary-foreground: #e5e9f0;
  --muted: #3b4252;
  --muted-foreground: #aeb7c6;
  --accent: #434c5e;
  --accent-foreground: #eceff4;
  --destructive: #bf616a;
  --border: #434c5e;
  --input: #4c566a;
  --ring: #88c0d0;
}

${compilerOverrides('nord')}`;

const draculaCss = `/* Dracula 魅影 —— 深紫霓虹暗色,源自 draculatheme.com 官方色板 */
html[data-theme="dracula"] {
  color-scheme: dark;
  --radius: 0.75rem;
  --background: #282a36;
  --foreground: #f8f8f2;
  --card: #2f3140;
  --card-foreground: #f8f8f2;
  --popover: #343746;
  --popover-foreground: #f8f8f2;
  --primary: #bd93f9;
  --primary-foreground: #1e2029;
  --secondary: #3a3d4d;
  --secondary-foreground: #f8f8f2;
  --muted: #343746;
  --muted-foreground: #9ca0b8;
  --accent: #44475a;
  --accent-foreground: #f8f8f2;
  --destructive: #ff5555;
  --border: #44475a;
  --input: #44475a;
  --ring: #bd93f9;
}

${compilerOverrides('dracula')}`;

const gruvboxCss = `/* Gruvbox 暖调 —— 复古暖棕暗色,源自 github.com/morhetz/gruvbox 官方色板 */
html[data-theme="gruvbox"] {
  color-scheme: dark;
  --radius: 0.5rem;
  --background: #282828;
  --foreground: #ebdbb2;
  --card: #32302f;
  --card-foreground: #ebdbb2;
  --popover: #3c3836;
  --popover-foreground: #ebdbb2;
  --primary: #fabd2f;
  --primary-foreground: #1d2021;
  --secondary: #3c3836;
  --secondary-foreground: #ebdbb2;
  --muted: #3c3836;
  --muted-foreground: #bdae93;
  --accent: #504945;
  --accent-foreground: #fbf1c7;
  --destructive: #fb4934;
  --border: #504945;
  --input: #504945;
  --ring: #fabd2f;
}

${compilerOverrides('gruvbox')}`;

const sakuraCss = `/* 樱花浅色 —— 柔和粉调浅色(樱白底 + 玫红主色),适合白天长时间阅读 */
html[data-theme="sakura"] {
  color-scheme: light;
  --radius: 0.75rem;
  --background: #fdf6f8;
  --foreground: #453640;
  --card: #fffdfd;
  --card-foreground: #453640;
  --popover: #fffdfd;
  --popover-foreground: #453640;
  --primary: #d5708f;
  --primary-foreground: #fff8fa;
  --secondary: #f7e8ed;
  --secondary-foreground: #6d5460;
  --muted: #f7e8ed;
  --muted-foreground: #9c8290;
  --accent: #f3dde5;
  --accent-foreground: #6d3a4d;
  --destructive: #d23f5c;
  --border: #ecd7e0;
  --input: #ecd7e0;
  --ring: #d5708f;
}

${compilerOverrides('sakura')}`;

function kimiCss(id, base, variables, extras = '') {
  const declarations = Object.entries(variables)
    .map(([name, value]) => `  --${name}: ${value};`)
    .join('\n');
  return `html[data-theme="${id}"] {\n  color-scheme: ${base};\n${declarations}\n}\n\n${compilerOverrides(id)}${extras ? `\n\n${extras}` : ''}`;
}

const glassExtras = `html[data-theme="kimi-glass"] body {
  background-color: #e9effa;
  background-image:
    radial-gradient(circle at 12% 8%, rgba(117, 190, 255, 0.58), transparent 34rem),
    radial-gradient(circle at 88% 18%, rgba(190, 166, 255, 0.42), transparent 32rem),
    radial-gradient(circle at 52% 92%, rgba(127, 224, 203, 0.38), transparent 36rem),
    linear-gradient(135deg, #edf5ff 0%, #f4f0fb 52%, #eaf7f4 100%);
  background-attachment: fixed;
}
html[data-theme="kimi-glass"] .site-shell > header {
  background: rgba(248, 251, 255, 0.58);
  border-color: rgba(255, 255, 255, 0.72);
  box-shadow: 0 1px 0 rgba(255, 255, 255, 0.64), 0 10px 34px rgba(60, 79, 120, 0.08);
  backdrop-filter: blur(24px) saturate(170%);
  -webkit-backdrop-filter: blur(24px) saturate(170%);
}
html[data-theme="kimi-glass"] .bg-card,
html[data-theme="kimi-glass"] .bg-popover {
  border-color: rgba(255, 255, 255, 0.7);
  box-shadow: inset 0 1px 0 rgba(255, 255, 255, 0.66), 0 10px 30px rgba(55, 72, 110, 0.09);
  backdrop-filter: blur(22px) saturate(165%);
  -webkit-backdrop-filter: blur(22px) saturate(165%);
}
html[data-theme="kimi-glass"] input,
html[data-theme="kimi-glass"] textarea,
html[data-theme="kimi-glass"] select {
  background-color: rgba(255, 255, 255, 0.48);
}
html[data-theme="kimi-glass"] .vsc {
  backdrop-filter: blur(20px) saturate(150%);
  -webkit-backdrop-filter: blur(20px) saturate(150%);
}`;

export const KIMI_THEMES = [
  {
    id: 'kimi-glass',
    label: 'Kimi 玻璃',
    description: 'Apple 风拟态玻璃 · 浅色',
    kind: 'template',
    family: 'kimi',
    base: 'light',
    monaco: 'kimi-glass',
    swatch: ['#dfeafa', 'rgba(255,255,255,.72)', '#087ff5', '#182235'],
    css: kimiCss('kimi-glass', 'light', {
      radius: '1rem',
      background: '#e9effa',
      foreground: '#182235',
      card: 'rgba(255, 255, 255, 0.56)',
      'card-foreground': '#182235',
      popover: 'rgba(248, 251, 255, 0.76)',
      'popover-foreground': '#182235',
      primary: '#087ff5',
      'primary-foreground': '#ffffff',
      secondary: 'rgba(255, 255, 255, 0.46)',
      'secondary-foreground': '#30405a',
      muted: 'rgba(226, 234, 247, 0.58)',
      'muted-foreground': '#5c667d',
      accent: 'rgba(255, 255, 255, 0.74)',
      'accent-foreground': '#075db4',
      destructive: '#d93856',
      border: 'rgba(255, 255, 255, 0.68)',
      input: 'rgba(99, 116, 150, 0.24)',
      ring: '#087ff5',
    }, glassExtras),
  },
  {
    id: 'kimi-cloud',
    label: 'Kimi 云白',
    description: '纯净云白与靛蓝 · 浅色',
    kind: 'template',
    family: 'kimi',
    base: 'light',
    monaco: 'kimi-cloud',
    swatch: ['#f7f8fc', '#ffffff', '#635bff', '#1c2030'],
    css: kimiCss('kimi-cloud', 'light', {
      radius: '0.875rem',
      background: '#f7f8fc', foreground: '#1c2030', card: '#ffffff', 'card-foreground': '#1c2030',
      popover: '#ffffff', 'popover-foreground': '#1c2030', primary: '#635bff', 'primary-foreground': '#ffffff',
      secondary: '#eef0f7', 'secondary-foreground': '#343a52', muted: '#eef0f7', 'muted-foreground': '#687086',
      accent: '#ecebff', 'accent-foreground': '#4038b8', destructive: '#d94157', border: '#e1e4ee', input: '#d9ddea', ring: '#635bff',
    }),
  },
  {
    id: 'kimi-mint',
    label: 'Kimi 青野',
    description: '雾青纸感与深翠绿 · 浅色',
    kind: 'template',
    family: 'kimi',
    base: 'light',
    monaco: 'kimi-mint',
    swatch: ['#f2f8f5', '#fbfefc', '#087f5b', '#17372f'],
    css: kimiCss('kimi-mint', 'light', {
      radius: '0.75rem',
      background: '#f2f8f5', foreground: '#17372f', card: '#fbfefc', 'card-foreground': '#17372f',
      popover: '#fbfefc', 'popover-foreground': '#17372f', primary: '#087f5b', 'primary-foreground': '#f4fff9',
      secondary: '#e3f1e9', 'secondary-foreground': '#285446', muted: '#e7f1eb', 'muted-foreground': '#607c71',
      accent: '#d8ece1', 'accent-foreground': '#145c46', destructive: '#cc4250', border: '#cee0d6', input: '#c4d9cd', ring: '#3aa17e',
    }),
  },
  {
    id: 'kimi-midnight',
    label: 'Kimi 星夜',
    description: '深空海军蓝与星光蓝 · 暗色',
    kind: 'template',
    family: 'kimi',
    base: 'dark',
    monaco: 'kimi-midnight',
    swatch: ['#0b1220', '#111b2d', '#7aa7ff', '#e6edf8'],
    css: kimiCss('kimi-midnight', 'dark', {
      radius: '0.875rem',
      background: '#0b1220', foreground: '#e6edf8', card: '#111b2d', 'card-foreground': '#e6edf8',
      popover: '#162238', 'popover-foreground': '#e6edf8', primary: '#7aa7ff', 'primary-foreground': '#091426',
      secondary: '#1b2a42', 'secondary-foreground': '#dbe7f8', muted: '#17243a', 'muted-foreground': '#93a5bf',
      accent: '#203451', 'accent-foreground': '#dce9ff', destructive: '#ff7285', border: '#263853', input: '#314563', ring: '#7aa7ff',
    }),
  },
  {
    id: 'kimi-obsidian',
    label: 'Kimi 墨紫',
    description: '墨黑紫晶与柔和霓虹 · 暗色',
    kind: 'template',
    family: 'kimi',
    base: 'dark',
    monaco: 'kimi-obsidian',
    swatch: ['#121015', '#1b1720', '#c69cff', '#f0eaf5'],
    css: kimiCss('kimi-obsidian', 'dark', {
      radius: '0.625rem',
      background: '#121015', foreground: '#f0eaf5', card: '#1b1720', 'card-foreground': '#f0eaf5',
      popover: '#241d2b', 'popover-foreground': '#f0eaf5', primary: '#c69cff', 'primary-foreground': '#21132d',
      secondary: '#2a2232', 'secondary-foreground': '#eee5f4', muted: '#25202b', 'muted-foreground': '#aa9db5',
      accent: '#34273e', 'accent-foreground': '#eedbff', destructive: '#ff6f91', border: '#3a2e43', input: '#4a3857', ring: '#c69cff',
    }),
  },
];

/* Claude UI —— 参考 claude.ai 的视觉语言:象牙纸底 / 暖炭灰底 + 陶土橙(Crail)主色、
   低饱和暖灰中性色、细边框 + 柔和阴影、标题用衬线体营造「书卷感」。
   只覆盖标题与页头,正文 / 代码 / 公式仍走站点字体,不影响题面排版。 */
function claudeExtras(id, { headerBg, shadow, selection }) {
  const s = `html[data-theme="${id}"]`;
  return `${s} body { font-feature-settings: "kern", "liga"; }
${s} ::selection { background: ${selection}; }
${s} .site-shell > header {
  background: ${headerBg};
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
${s} main h1,
${s} main h2,
${s} main h3 {
  font-family: "Copernicus", "Tiempos Headline", ui-serif, Georgia, Cambria, "Songti SC", "Noto Serif SC", "Source Han Serif SC", serif;
  letter-spacing: -0.01em;
}
${s} .bg-card,
${s} .bg-popover { box-shadow: ${shadow}; }`;
}

export const CLAUDE_THEMES = [
  {
    id: 'claude-light',
    label: 'Claude 象牙',
    description: '象牙纸底与陶土橙 · 亮色',
    kind: 'template',
    family: 'claude',
    base: 'light',
    monaco: 'claude-light',
    swatch: ['#faf9f5', '#ffffff', '#c96442', '#3d3929'],
    css: kimiCss('claude-light', 'light', {
      radius: '0.75rem',
      background: '#faf9f5', foreground: '#3d3929', card: '#ffffff', 'card-foreground': '#3d3929',
      popover: '#ffffff', 'popover-foreground': '#3d3929', primary: '#c96442', 'primary-foreground': '#ffffff',
      secondary: '#f0eee6', 'secondary-foreground': '#4a4537', muted: '#f0eee6', 'muted-foreground': '#7b7466',
      accent: '#ede9de', 'accent-foreground': '#28261b', destructive: '#bf4d43', border: '#e5e1d6', input: '#dcd7ca', ring: '#d97757',
    }, claudeExtras('claude-light', {
      headerBg: 'rgba(250, 249, 245, 0.86)',
      shadow: '0 1px 2px rgba(61, 57, 41, 0.04), 0 4px 16px rgba(61, 57, 41, 0.04)',
      selection: 'rgba(217, 119, 87, 0.24)',
    })),
  },
  {
    id: 'claude-dark',
    label: 'Claude 暖炭',
    description: '暖炭灰底与珊瑚橙 · 暗色',
    kind: 'template',
    family: 'claude',
    base: 'dark',
    monaco: 'claude-dark',
    swatch: ['#262624', '#30302e', '#d97757', '#f5f4ef'],
    css: kimiCss('claude-dark', 'dark', {
      radius: '0.75rem',
      background: '#262624', foreground: '#f5f4ef', card: '#30302e', 'card-foreground': '#f5f4ef',
      popover: '#1f1e1d', 'popover-foreground': '#f5f4ef', primary: '#d97757', 'primary-foreground': '#1f1e1d',
      secondary: '#3a3935', 'secondary-foreground': '#e8e6dc', muted: '#2f2e2b', 'muted-foreground': '#a6a39a',
      accent: '#3d3b36', 'accent-foreground': '#faf9f5', destructive: '#e5735f', border: '#3e3d38', input: '#4a4842', ring: '#d97757',
    }, claudeExtras('claude-dark', {
      headerBg: 'rgba(38, 38, 36, 0.86)',
      shadow: '0 1px 2px rgba(0, 0, 0, 0.18), 0 4px 16px rgba(0, 0, 0, 0.12)',
      selection: 'rgba(217, 119, 87, 0.32)',
    })),
  },
];

/* Neon 系列 —— 现代霓光美学:清透冷白配电光青蓝(亮色) / 深邃午夜配霓虹青紫(暗色),
   通过轻柔的霓光晕染、磨砂页头与精细高光边框营造通透的未来感,同时保持高对比度正文排版。 */
function neonExtras(id, { bodyBg, headerBg, headerBorder, headerShadow, cardBorder, cardShadow, selection }) {
  const s = `html[data-theme="${id}"]`;
  return `${s} body {
  background-image: ${bodyBg};
  background-attachment: fixed;
}
${s} ::selection { background: ${selection}; }
${s} .site-shell > header {
  background: ${headerBg};
  border-color: ${headerBorder};
  box-shadow: ${headerShadow};
  backdrop-filter: blur(18px) saturate(160%);
  -webkit-backdrop-filter: blur(18px) saturate(160%);
}
${s} .bg-card,
${s} .bg-popover {
  border-color: ${cardBorder};
  box-shadow: ${cardShadow};
}`;
}

export const NEON_THEMES = [
  {
    id: 'neon-light',
    label: 'Neon 霓光',
    description: '清透冷白与电光青蓝 · 亮色',
    kind: 'template',
    family: 'neon',
    base: 'light',
    monaco: 'neon-light',
    swatch: ['#f4f8fc', '#ffffff', '#0070e0', '#0f172a'],
    css: kimiCss('neon-light', 'light', {
      radius: '0.75rem',
      background: '#f4f8fc', foreground: '#0f172a', card: '#ffffff', 'card-foreground': '#0f172a',
      popover: '#ffffff', 'popover-foreground': '#0f172a', primary: '#0070e0', 'primary-foreground': '#ffffff',
      secondary: '#e8f1fa', 'secondary-foreground': '#1e324a', muted: '#ebf1f8', 'muted-foreground': '#52627a',
      accent: '#dff2ff', 'accent-foreground': '#0055b3', destructive: '#e11d48', border: '#d6e3f0', input: '#c5d7ea', ring: '#00b4d8',
    }, neonExtras('neon-light', {
      bodyBg: 'radial-gradient(circle at 12% 0%, rgba(0, 180, 216, 0.12), transparent 34rem), radial-gradient(circle at 88% 8%, rgba(124, 58, 237, 0.08), transparent 30rem)',
      headerBg: 'rgba(244, 248, 252, 0.82)',
      headerBorder: 'rgba(0, 148, 224, 0.18)',
      headerShadow: '0 1px 0 rgba(0, 180, 216, 0.12), 0 8px 24px rgba(15, 23, 42, 0.05)',
      cardBorder: 'rgba(0, 132, 224, 0.14)',
      cardShadow: '0 1px 2px rgba(15, 23, 42, 0.04), 0 6px 20px rgba(0, 112, 224, 0.06)',
      selection: 'rgba(0, 180, 216, 0.24)',
    })),
  },
  {
    id: 'neon-dark',
    label: 'Neon 赛博',
    description: '深邃午夜与霓虹青紫 · 暗色',
    kind: 'template',
    family: 'neon',
    base: 'dark',
    monaco: 'neon-dark',
    swatch: ['#090c14', '#101522', '#19e6ff', '#eef4ff'],
    css: kimiCss('neon-dark', 'dark', {
      radius: '0.75rem',
      background: '#090c14', foreground: '#eef4ff', card: '#101522', 'card-foreground': '#eef4ff',
      popover: '#141b2d', 'popover-foreground': '#eef4ff', primary: '#19e6ff', 'primary-foreground': '#04131c',
      secondary: '#172033', 'secondary-foreground': '#d7e5ff', muted: '#141c2d', 'muted-foreground': '#8b9db9',
      accent: '#1a2842', 'accent-foreground': '#7ceeff', destructive: '#ff4d79', border: '#202d46', input: '#283957', ring: '#19e6ff',
    }, neonExtras('neon-dark', {
      bodyBg: 'radial-gradient(circle at 14% 0%, rgba(25, 230, 255, 0.1), transparent 34rem), radial-gradient(circle at 86% 10%, rgba(168, 85, 247, 0.1), transparent 32rem)',
      headerBg: 'rgba(9, 12, 20, 0.8)',
      headerBorder: 'rgba(25, 230, 255, 0.2)',
      headerShadow: '0 1px 0 rgba(25, 230, 255, 0.14), 0 10px 28px rgba(0, 0, 0, 0.36)',
      cardBorder: 'rgba(25, 230, 255, 0.14)',
      cardShadow: 'inset 0 1px 0 rgba(124, 238, 255, 0.08), 0 8px 26px rgba(0, 0, 0, 0.34)',
      selection: 'rgba(25, 230, 255, 0.28)',
    })),
  },
];

/* One Dark 系列 —— Atom One Dark / One Light 经典色板的多风格全家桶:
   1. 亮色 / 暗色:经典 One Light / One Dark Pro 质感(柔和层次 + 磨砂顶栏);
   2. 亮色普通 / 暗色普通:纯净扁平,仅替换标准 shadcn CSS 变量,零额外特效;
   3. 拟态亮 / 拟态暗:Soft Neumorphism 柔和凹凸光影与内凹输入控件;
   4. 液态玻璃亮 / 液态玻璃暗:Liquid Glass 流动极光折射 + 高透亮内高光磨砂。 */
const ONE_LIGHT_VARS = {
  radius: '0.75rem',
  background: '#fafafa',
  foreground: '#383a42',
  card: '#ffffff',
  'card-foreground': '#383a42',
  popover: '#ffffff',
  'popover-foreground': '#383a42',
  primary: '#4078f2',
  'primary-foreground': '#ffffff',
  secondary: '#f0f0f2',
  'secondary-foreground': '#383a42',
  muted: '#eceef2',
  'muted-foreground': '#696c77',
  accent: '#e5ebf8',
  'accent-foreground': '#2d5bd1',
  destructive: '#e45649',
  border: '#dcdfe4',
  input: '#cfd4de',
  ring: '#4078f2',
};

const ONE_DARK_VARS = {
  radius: '0.75rem',
  background: '#282c34',
  foreground: '#abb2bf',
  card: '#21252b',
  'card-foreground': '#d7dae0',
  popover: '#2c313c',
  'popover-foreground': '#d7dae0',
  primary: '#61afef',
  'primary-foreground': '#181a1f',
  secondary: '#2c313c',
  'secondary-foreground': '#d7dae0',
  muted: '#2c313c',
  'muted-foreground': '#7f848e',
  accent: '#323844',
  'accent-foreground': '#e6edf7',
  destructive: '#e06c75',
  border: '#3b4048',
  input: '#4b5263',
  ring: '#61afef',
};

function oneDarkClassicExtras(id, { bodyBg, headerBg, headerBorder, headerShadow, cardShadow, selection }) {
  const s = `html[data-theme="${id}"]`;
  return `${s} body {
  background-image: ${bodyBg};
  background-attachment: fixed;
}
${s} ::selection { background: ${selection}; }
${s} .site-shell > header {
  background: ${headerBg};
  border-color: ${headerBorder};
  box-shadow: ${headerShadow};
  backdrop-filter: blur(14px) saturate(140%);
  -webkit-backdrop-filter: blur(14px) saturate(140%);
}
${s} .bg-card,
${s} .bg-popover {
  box-shadow: ${cardShadow};
}`;
}

function oneDarkNeumorphExtras(id, { headerBg, headerShadow, cardShadow, insetShadow, controlShadow, selection }) {
  const s = `html[data-theme="${id}"]`;
  return `${s} ::selection { background: ${selection}; }
${s} .site-shell > header {
  background: ${headerBg};
  border-color: transparent;
  box-shadow: ${headerShadow};
  backdrop-filter: blur(12px);
  -webkit-backdrop-filter: blur(12px);
}
${s} .bg-card,
${s} .bg-popover {
  border-color: transparent;
  box-shadow: ${cardShadow};
}
${s} input,
${s} textarea,
${s} select {
  border-color: transparent;
  box-shadow: ${insetShadow};
}
${s} button.border,
${s} a.border {
  box-shadow: ${controlShadow};
}`;
}

function oneDarkLiquidGlassExtras(id, { bodyBg, headerBg, headerBorder, headerShadow, cardBorder, cardShadow, inputBg, selection }) {
  const s = `html[data-theme="${id}"]`;
  return `${s} body {
  background-image: ${bodyBg};
  background-attachment: fixed;
}
${s} ::selection { background: ${selection}; }
${s} .site-shell > header {
  background: ${headerBg};
  border-color: ${headerBorder};
  box-shadow: ${headerShadow};
  backdrop-filter: blur(26px) saturate(185%);
  -webkit-backdrop-filter: blur(26px) saturate(185%);
}
${s} .bg-card,
${s} .bg-popover {
  border-color: ${cardBorder};
  box-shadow: ${cardShadow};
  backdrop-filter: blur(26px) saturate(180%);
  -webkit-backdrop-filter: blur(26px) saturate(180%);
}
${s} input,
${s} textarea,
${s} select {
  background-color: ${inputBg};
  backdrop-filter: blur(16px) saturate(150%);
  -webkit-backdrop-filter: blur(16px) saturate(150%);
}
${s} .vsc {
  backdrop-filter: blur(22px) saturate(160%);
  -webkit-backdrop-filter: blur(22px) saturate(160%);
}`;
}

export const ONE_DARK_THEMES = [
  {
    id: 'onedark-light',
    label: 'One Dark 亮色',
    shortLabel: '亮色',
    description: 'One Light 精致质感 · 亮色',
    styleTag: '质感',
    kind: 'template',
    family: 'onedark',
    base: 'light',
    monaco: 'onedark-light',
    swatch: ['#fafafa', '#ffffff', '#4078f2', '#383a42'],
    css: kimiCss('onedark-light', 'light', ONE_LIGHT_VARS, oneDarkClassicExtras('onedark-light', {
      bodyBg: 'radial-gradient(circle at 10% 0%, rgba(64, 120, 242, 0.08), transparent 32rem), radial-gradient(circle at 90% 8%, rgba(166, 38, 164, 0.05), transparent 28rem)',
      headerBg: 'rgba(250, 250, 250, 0.84)',
      headerBorder: 'rgba(207, 212, 222, 0.85)',
      headerShadow: '0 1px 0 rgba(255, 255, 255, 0.8), 0 6px 20px rgba(56, 58, 66, 0.05)',
      cardShadow: '0 1px 2px rgba(56, 58, 66, 0.05), 0 6px 18px rgba(64, 120, 242, 0.04)',
      selection: 'rgba(64, 120, 242, 0.2)',
    })),
  },
  {
    id: 'onedark-dark',
    label: 'One Dark 暗色',
    shortLabel: '暗色',
    description: 'One Dark Pro 精致质感 · 暗色',
    styleTag: '质感',
    kind: 'template',
    family: 'onedark',
    base: 'dark',
    monaco: 'onedark-dark',
    swatch: ['#282c34', '#21252b', '#61afef', '#abb2bf'],
    css: kimiCss('onedark-dark', 'dark', ONE_DARK_VARS, oneDarkClassicExtras('onedark-dark', {
      bodyBg: 'radial-gradient(circle at 12% 0%, rgba(97, 175, 239, 0.09), transparent 34rem), radial-gradient(circle at 88% 10%, rgba(198, 120, 221, 0.08), transparent 30rem)',
      headerBg: 'rgba(33, 37, 43, 0.84)',
      headerBorder: 'rgba(75, 82, 99, 0.65)',
      headerShadow: '0 1px 0 rgba(97, 175, 239, 0.1), 0 10px 26px rgba(0, 0, 0, 0.28)',
      cardShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.04), 0 8px 24px rgba(0, 0, 0, 0.24)',
      selection: 'rgba(97, 175, 239, 0.28)',
    })),
  },
  {
    id: 'onedark-light-plain',
    label: 'One Dark 亮色普通',
    shortLabel: '亮色普通',
    description: '原 UI 扁平逻辑 · One Light',
    styleTag: '普通',
    kind: 'template',
    family: 'onedark',
    base: 'light',
    monaco: 'onedark-light',
    swatch: ['#fafafa', '#f0f0f2', '#4078f2', '#383a42'],
    css: kimiCss('onedark-light-plain', 'light', ONE_LIGHT_VARS),
  },
  {
    id: 'onedark-dark-plain',
    label: 'One Dark 暗色普通',
    shortLabel: '暗色普通',
    description: '原 UI 扁平逻辑 · One Dark',
    styleTag: '普通',
    kind: 'template',
    family: 'onedark',
    base: 'dark',
    monaco: 'onedark-dark',
    swatch: ['#282c34', '#2c313c', '#61afef', '#abb2bf'],
    css: kimiCss('onedark-dark-plain', 'dark', ONE_DARK_VARS),
  },
  {
    id: 'onedark-neumorph-light',
    label: 'One Dark 拟态亮',
    shortLabel: '拟态亮',
    description: '柔和凹凸新拟态光影 · 亮色',
    styleTag: '拟态',
    kind: 'template',
    family: 'onedark',
    base: 'light',
    monaco: 'onedark-light',
    swatch: ['#e7ebf1', '#eef2f7', '#4078f2', '#383a42'],
    css: kimiCss('onedark-neumorph-light', 'light', {
      ...ONE_LIGHT_VARS,
      radius: '0.9rem',
      background: '#e7ebf1',
      card: '#eaeef4',
      popover: '#eef1f6',
      secondary: '#dfe4ec',
      muted: '#dfe4ec',
      accent: '#dce4f4',
      border: '#d6dce6',
      input: '#e2e7ef',
    }, oneDarkNeumorphExtras('onedark-neumorph-light', {
      headerBg: 'rgba(231, 235, 241, 0.88)',
      headerShadow: '0 6px 16px rgba(163, 174, 194, 0.36), inset 0 -1px 0 rgba(255, 255, 255, 0.72)',
      cardShadow: '7px 7px 16px rgba(163, 174, 194, 0.42), -7px -7px 16px rgba(255, 255, 255, 0.92)',
      insetShadow: 'inset 3px 3px 7px rgba(163, 174, 194, 0.38), inset -3px -3px 7px rgba(255, 255, 255, 0.88)',
      controlShadow: '3px 3px 7px rgba(163, 174, 194, 0.32), -3px -3px 7px rgba(255, 255, 255, 0.85)',
      selection: 'rgba(64, 120, 242, 0.22)',
    })),
  },
  {
    id: 'onedark-neumorph-dark',
    label: 'One Dark 拟态暗',
    shortLabel: '拟态暗',
    description: '深邃暗色新拟态凹凸 · 暗色',
    styleTag: '拟态',
    kind: 'template',
    family: 'onedark',
    base: 'dark',
    monaco: 'onedark-dark',
    swatch: ['#282c34', '#2b303a', '#61afef', '#d7dae0'],
    css: kimiCss('onedark-neumorph-dark', 'dark', {
      ...ONE_DARK_VARS,
      radius: '0.9rem',
      background: '#282c34',
      card: '#2a2f38',
      popover: '#2d323c',
      secondary: '#242830',
      muted: '#242830',
      accent: '#323846',
      border: '#343a46',
      input: '#23272f',
    }, oneDarkNeumorphExtras('onedark-neumorph-dark', {
      headerBg: 'rgba(40, 44, 52, 0.88)',
      headerShadow: '0 8px 18px rgba(12, 14, 18, 0.56), inset 0 -1px 0 rgba(255, 255, 255, 0.05)',
      cardShadow: '8px 8px 18px rgba(13, 15, 20, 0.62), -6px -6px 14px rgba(62, 68, 82, 0.28)',
      insetShadow: 'inset 3px 3px 7px rgba(13, 15, 20, 0.64), inset -2px -2px 6px rgba(66, 73, 88, 0.24)',
      controlShadow: '4px 4px 9px rgba(13, 15, 20, 0.5), -3px -3px 7px rgba(62, 68, 82, 0.24)',
      selection: 'rgba(97, 175, 239, 0.28)',
    })),
  },
  {
    id: 'onedark-glass-light',
    label: 'One Dark 液态玻璃亮',
    shortLabel: '液态玻璃亮',
    description: '流动高光折射液态玻璃 · 亮色',
    styleTag: '液态玻璃',
    kind: 'template',
    family: 'onedark',
    base: 'light',
    monaco: 'onedark-light',
    swatch: ['#e6eefc', 'rgba(255,255,255,.72)', '#4078f2', '#383a42'],
    css: kimiCss('onedark-glass-light', 'light', {
      ...ONE_LIGHT_VARS,
      radius: '1rem',
      background: '#eaeff9',
      card: 'rgba(255, 255, 255, 0.54)',
      popover: 'rgba(250, 252, 255, 0.78)',
      secondary: 'rgba(255, 255, 255, 0.44)',
      muted: 'rgba(226, 234, 248, 0.56)',
      accent: 'rgba(255, 255, 255, 0.76)',
      border: 'rgba(255, 255, 255, 0.74)',
      input: 'rgba(64, 120, 242, 0.22)',
    }, oneDarkLiquidGlassExtras('onedark-glass-light', {
      bodyBg: 'radial-gradient(circle at 12% 8%, rgba(64, 120, 242, 0.34), transparent 34rem), radial-gradient(circle at 86% 16%, rgba(166, 38, 164, 0.22), transparent 32rem), radial-gradient(circle at 52% 92%, rgba(1, 132, 188, 0.26), transparent 36rem), linear-gradient(135deg, #eef4ff 0%, #f5effb 52%, #eaf6fa 100%)',
      headerBg: 'rgba(250, 252, 255, 0.58)',
      headerBorder: 'rgba(255, 255, 255, 0.8)',
      headerShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.9), 0 10px 32px rgba(56, 74, 118, 0.09)',
      cardBorder: 'rgba(255, 255, 255, 0.76)',
      cardShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.88), inset 0 -1px 0 rgba(64, 120, 242, 0.08), 0 12px 32px rgba(56, 74, 118, 0.1)',
      inputBg: 'rgba(255, 255, 255, 0.5)',
      selection: 'rgba(64, 120, 242, 0.22)',
    })),
  },
  {
    id: 'onedark-glass-dark',
    label: 'One Dark 液态玻璃暗',
    shortLabel: '液态玻璃暗',
    description: '深空极光折射液态玻璃 · 暗色',
    styleTag: '液态玻璃',
    kind: 'template',
    family: 'onedark',
    base: 'dark',
    monaco: 'onedark-dark',
    swatch: ['#1e222a', 'rgba(40,44,52,.64)', '#61afef', '#e5e9f0'],
    css: kimiCss('onedark-glass-dark', 'dark', {
      ...ONE_DARK_VARS,
      radius: '1rem',
      background: '#1e222a',
      foreground: '#d7dae0',
      card: 'rgba(38, 43, 53, 0.56)',
      'card-foreground': '#e6eaf2',
      popover: 'rgba(33, 37, 46, 0.78)',
      'popover-foreground': '#e6eaf2',
      secondary: 'rgba(54, 61, 74, 0.5)',
      muted: 'rgba(48, 54, 66, 0.54)',
      accent: 'rgba(97, 175, 239, 0.18)',
      'accent-foreground': '#e6f2ff',
      border: 'rgba(255, 255, 255, 0.14)',
      input: 'rgba(97, 175, 239, 0.24)',
    }, oneDarkLiquidGlassExtras('onedark-glass-dark', {
      bodyBg: 'radial-gradient(circle at 14% 6%, rgba(97, 175, 239, 0.24), transparent 34rem), radial-gradient(circle at 86% 14%, rgba(198, 120, 221, 0.22), transparent 32rem), radial-gradient(circle at 48% 92%, rgba(86, 182, 194, 0.18), transparent 36rem), linear-gradient(140deg, #1b1f27 0%, #222633 52%, #1a222b 100%)',
      headerBg: 'rgba(30, 34, 42, 0.58)',
      headerBorder: 'rgba(255, 255, 255, 0.16)',
      headerShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16), 0 12px 34px rgba(0, 0, 0, 0.38)',
      cardBorder: 'rgba(255, 255, 255, 0.15)',
      cardShadow: 'inset 0 1px 0 rgba(255, 255, 255, 0.16), inset 0 -1px 0 rgba(97, 175, 239, 0.12), 0 14px 36px rgba(0, 0, 0, 0.36)',
      inputBg: 'rgba(28, 32, 40, 0.52)',
      selection: 'rgba(97, 175, 239, 0.3)',
    })),
  },
];

export const TEMPLATE_THEMES = [
  {
    id: 'nord',
    label: 'Nord 极夜',
    kind: 'template',
    family: 'deepseek',
    base: 'dark',
    monaco: 'one-dark',
    swatch: ['#2e3440', '#353c4a', '#88c0d0', '#eceff4'],
    css: nordCss,
  },
  {
    id: 'dracula',
    label: 'Dracula 魅影',
    kind: 'template',
    family: 'deepseek',
    base: 'dark',
    monaco: 'dracula',
    swatch: ['#282a36', '#2f3140', '#bd93f9', '#f8f8f2'],
    css: draculaCss,
  },
  {
    id: 'gruvbox',
    label: 'Gruvbox 暖调',
    kind: 'template',
    family: 'deepseek',
    base: 'dark',
    monaco: 'monokai',
    swatch: ['#282828', '#32302f', '#fabd2f', '#ebdbb2'],
    css: gruvboxCss,
  },
  {
    id: 'sakura',
    label: '樱花浅色',
    kind: 'template',
    family: 'deepseek',
    base: 'light',
    monaco: 'solarized-light',
    swatch: ['#fdf6f8', '#fffdfd', '#d5708f', '#453640'],
    css: sakuraCss,
  },
  ...KIMI_THEMES,
  ...CLAUDE_THEMES,
  ...NEON_THEMES,
  ...ONE_DARK_THEMES,
];

/** 默认主题：暗色 One Dark；默认顶栏快速切换候选：暗色 One Dark + 亮色 One Dark + 墨水屏。 */
export const DEFAULT_THEME_ID = 'onedark-dark';
export const DEFAULT_THEME_CANDIDATES = ['onedark-dark', 'onedark-light', 'eink'];

/* ---------------- 用户自定义主题 CRUD(localStorage)---------------- */

const CUSTOM_KEY = 'stmt-custom-themes-v1';

function isValidTheme(t) {
  return t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.css === 'string';
}

export function loadCustomThemes() {
  if (typeof window === 'undefined') return [];
  try {
    const list = JSON.parse(window.localStorage.getItem(CUSTOM_KEY) || '[]');
    return Array.isArray(list) ? list.filter(isValidTheme) : [];
  } catch {
    return [];
  }
}

/** 新建或更新(按 id upsert),返回保存后的完整列表。 */
export function saveCustomTheme(theme) {
  const list = loadCustomThemes();
  const next = { ...theme, kind: 'custom' };
  const i = list.findIndex((t) => t.id === theme.id);
  if (i >= 0) list[i] = next;
  else list.push(next);
  try {
    window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
  } catch {}
  return list;
}

export function deleteCustomTheme(id) {
  const list = loadCustomThemes().filter((t) => t.id !== id);
  try {
    window.localStorage.setItem(CUSTOM_KEY, JSON.stringify(list));
  } catch {}
  return list;
}

/* ---------------- 查询与预览辅助 ---------------- */

/** 全部主题:内置 + 模板 + 自定义。customs 缺省时从 localStorage 读取。 */
export function allThemes(customs) {
  const list = customs ?? loadCustomThemes();
  return [...BUILTIN_THEMES, ...TEMPLATE_THEMES, ...list.map((t) => ({ ...t, kind: 'custom' }))];
}

export function findTheme(id, customs) {
  if (!id) return null;
  return allThemes(customs).find((t) => t.id === id) || null;
}

/** 归一化顶栏快速切换候选列表：去重、剔除失效 id；非法或全空时回退默认候选。 */
export function normalizeThemeCandidates(ids, customs) {
  const valid = new Set(allThemes(customs).map((t) => t.id));
  if (Array.isArray(ids)) {
    const cleaned = [...new Set(ids.filter((id) => typeof id === 'string' && valid.has(id)))];
    if (cleaned.length > 0) return cleaned;
  }
  return DEFAULT_THEME_CANDIDATES.filter((id) => valid.has(id));
}

/** 计算右上角快捷按钮的下一个候选主题（仅在候选列表内切换）。 */
export function nextCandidateTheme(currentId, candidateIds, customs) {
  const ids = normalizeThemeCandidates(candidateIds, customs);
  const i = ids.indexOf(currentId);
  const nextId = i >= 0 ? ids[(i + 1) % ids.length] : ids[0];
  return findTheme(nextId, customs) || findTheme(DEFAULT_THEME_ID, customs);
}

/* ---------------- 网页主题 → IDE（Monaco）主题映射 ---------------- */

// 内置主题的映射目标限定在 lib/compiler/themes.js 的 EDITOR_THEMES 里
// （没有 ys-light / ys-nord）：墨水屏取纸感最接近的浅色主题。
const BUILTIN_IDE_MAP = { dark: 'ys-dark', light: 'github-light', eink: 'solarized-light' };
// 自定义主题无自带 Monaco 配色，按明暗基准回退。
const BASE_IDE_MAP = { dark: 'ys-dark', light: 'github-light' };

/**
 * 网页主题 id → Monaco 编辑器主题 id（纯函数，node 可测）。
 * 模板主题用自带 monaco 字段；内置按映射表；自定义按 base 回退；
 * 未知 id / 无匹配一律回退站点暗色 ys-dark。
 */
export function mappedIdeTheme(webThemeId, customs) {
  const t = findTheme(webThemeId, customs);
  if (!t) return 'ys-dark';
  if (t.kind === 'template' && t.monaco) return t.monaco;
  if (BUILTIN_IDE_MAP[t.id]) return BUILTIN_IDE_MAP[t.id];
  return BASE_IDE_MAP[t.base] || 'ys-dark';
}

/** 主题卡片的四色预览条 [背景, 卡片, 主色, 文字]。自定义主题从 CSS 文本解析。 */
export function swatchOf(theme) {
  if (Array.isArray(theme.swatch) && theme.swatch.length >= 4) return theme.swatch;
  const pick = (name, fallback) => {
    const m = theme.css?.match(new RegExp(`--${name}\\s*:\\s*([^;]+);`));
    return m ? m[1].trim() : fallback;
  };
  return [
    pick('background', '#1f1f24'),
    pick('card', '#2a2a31'),
    pick('primary', '#8b8bff'),
    pick('foreground', '#fafafa'),
  ];
}
