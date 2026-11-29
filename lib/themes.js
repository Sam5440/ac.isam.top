/**
 * 主题注册表(node/浏览器同源,纯数据 + 浏览器侧 CRUD)。
 *
 * 三层主题:
 * 1. 内置 3 种(夜间/日间/墨水屏)——沿用 <html> class 驱动(dark / 无 / eink),
 *    变量定义在 app/globals.css;
 * 2. 模板 13 套(Deepseek UI 4 套 + Kimi UI 5 套 + Claude UI 2 套 + Neon 系列 2 套)——html[data-theme] 属性 +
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
];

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
