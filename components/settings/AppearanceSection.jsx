'use client';

/**
 * 设置页外观相关块（v1.8 拆分）：
 *  - <ThemeGallery />        主题库（One Dark 8 + Neon 系列 2 + Claude UI 2 + Kimi UI 5 + Deepseek UI 7 + 自定义）+ 从模板新建 / 编辑 / 删除（实时预览）
 *  - <CustomCssBlock />      全局自定义 CSS
 *  - <IdeThemeBindingRow />  代码编辑器主题是否跟随网页外观
 */

import { useEffect, useState } from 'react';
import { Pencil, Plus, RotateCcw, Star, Trash2, X } from 'lucide-react';

import { useSettings } from '@/components/settings';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import {
  allThemes,
  DEFAULT_THEME_CANDIDATES,
  DEFAULT_THEME_ID,
  deleteCustomTheme,
  findTheme,
  mappedIdeTheme,
  normalizeThemeCandidates,
  saveCustomTheme,
  swatchOf,
  TEMPLATE_THEMES,
} from '@/lib/themes';
import { EDITOR_THEMES } from '@/lib/compiler/themes';
import { Field, inputCls, Pad, Row, SegButtons, SubBlock, textareaCls } from './controls';

const KIND_LABEL = { builtin: '内置', template: '模板', custom: '自定义' };
const THEME_FAMILIES = [
  ['onedark', 'One Dark'],
  ['neon', 'Neon 系列'],
  ['claude', 'Claude UI'],
  ['kimi', 'Kimi UI'],
  ['deepseek', 'Deepseek UI'],
];

export function ThemeGallery() {
  const { settings, setSettings, customThemes, reloadCustomThemes } = useSettings();
  const themes = allThemes(customThemes);
  const groups = [
    {
      id: 'onedark',
      title: 'One Dark',
      desc: 'Atom One Dark / One Light 经典色板：亮暗质感、原 UI 普通扁平、新拟态与液态玻璃共 8 套，配套 One Dark 亮/暗 IDE 配色。',
      themes: themes.filter((t) => t.family === 'onedark'),
    },
    {
      id: 'neon',
      title: 'Neon 系列',
      desc: '清透冷白电光青蓝与深邃午夜霓虹青紫，亮色 + 暗色两套，均带同名 IDE 配色。',
      themes: themes.filter((t) => t.family === 'neon'),
    },
    {
      id: 'claude',
      title: 'Claude UI',
      desc: '参考 Claude 的象牙纸感与陶土橙，亮色 + 暗色两套，均带同名 IDE 配色。',
      themes: themes.filter((t) => t.family === 'claude'),
    },
    {
      id: 'kimi',
      title: 'Kimi UI',
      desc: '5 套新设计，每套均带同名 IDE 配色：拟态玻璃、两套亮色与两套暗色。',
      themes: themes.filter((t) => t.family === 'kimi'),
    },
    {
      id: 'deepseek',
      title: 'Deepseek UI',
      desc: '保留原有的内置与模板主题，主题 id 和已保存的选择不变。',
      themes: themes.filter((t) => t.family === 'deepseek'),
    },
    {
      id: 'custom',
      title: '自定义',
      desc: '你从模板复制并保存的本机主题。',
      themes: themes.filter((t) => t.kind === 'custom'),
    },
  ].filter((group) => group.themes.length > 0);
  const [tplId, setTplId] = useState(TEMPLATE_THEMES[0].id);
  // 编辑态：{ id, name, base, css }；id 存在且在 customThemes 中 = 编辑，否则新建
  const [editing, setEditing] = useState(null);

  // 实时预览：防抖注入 ac-theme-preview-css（置于 ac-theme-css 之后生效），
  // 同时临时把 data-theme/base 类切到编辑中的主题
  useEffect(() => {
    if (!editing) return undefined;
    const root = document.documentElement;
    const apply = () => {
      root.setAttribute('data-theme', editing.id);
      root.classList.toggle('dark', editing.base === 'dark');
      root.classList.remove('eink');
      let el = document.getElementById('ac-theme-preview-css');
      if (!el) {
        el = document.createElement('style');
        el.id = 'ac-theme-preview-css';
        document.head.appendChild(el);
      }
      el.textContent = editing.css || '';
    };
    const t = setTimeout(apply, 250);
    return () => clearTimeout(t);
  }, [editing]);

  const stopPreview = () => {
    document.getElementById('ac-theme-preview-css')?.remove();
    // 让 Provider 的主题 effect 重放，恢复当前主题的 data-theme/类名/样式
    reloadCustomThemes();
  };

  const startNew = () => {
    const tpl = TEMPLATE_THEMES.find((t) => t.id === tplId) || TEMPLATE_THEMES[0];
    const id = `custom-${Date.now().toString(36)}`;
    setEditing({
      id,
      name: `${tpl.label} · 我的主题`,
      base: tpl.base,
      // 模板 CSS 的选择器带着模板自身 id，复制时改写为新主题 id 才能生效
      css: tpl.css.replaceAll(`html[data-theme="${tpl.id}"]`, `html[data-theme="${id}"]`),
    });
  };

  const startEdit = (t) => setEditing({ id: t.id, name: t.name, base: t.base, css: t.css });

  const cancel = () => {
    setEditing(null);
    stopPreview();
  };

  const save = () => {
    const name = (editing.name || '').trim() || '我的主题';
    const { id, base, css } = editing;
    saveCustomTheme({ id, name, base, css });
    setEditing(null);
    document.getElementById('ac-theme-preview-css')?.remove();
    setSettings({ theme: id }); // 保存即应用
    reloadCustomThemes();
  };

  const remove = (t) => {
    if (!window.confirm(`删除自定义主题「${t.name}」？`)) return;
    const next = deleteCustomTheme(t.id);
    const nextCandidates = normalizeThemeCandidates(
      (settings.themeCandidates || DEFAULT_THEME_CANDIDATES).filter((id) => id !== t.id),
      next,
    );
    const patch = { themeCandidates: nextCandidates };
    if (settings.theme === t.id) patch.theme = DEFAULT_THEME_ID;
    setSettings(patch);
    reloadCustomThemes();
    if (editing?.id === t.id) setEditing(null);
    return next;
  };

  const candidates = normalizeThemeCandidates(settings.themeCandidates, customThemes);
  const candidateSet = new Set(candidates);
  const isDefaultCandidates =
    candidates.length === DEFAULT_THEME_CANDIDATES.length &&
    candidates.every((id, idx) => id === DEFAULT_THEME_CANDIDATES[idx]);

  const toggleCandidate = (id) => {
    if (candidateSet.has(id)) {
      if (candidates.length <= 1) return; // 至少保留 1 个候选主题
      setSettings({ themeCandidates: candidates.filter((x) => x !== id) });
    } else {
      setSettings({ themeCandidates: [...candidates, id] });
    }
  };

  return (
    <>
      <Row
        stack
        label="右上角切换候选列表"
        hint="只有加入候选列表的主题才会在顶部右上角按钮中循环切换；默认包含 One Dark 暗色（默认主题）、One Dark 亮色与墨水屏。点击下方任意主题卡片右上角的星标可加入或移出。"
      >
        <div className="flex flex-wrap items-center gap-1.5" aria-label="顶栏切换候选列表">
          {candidates.map((id) => {
            const item = findTheme(id, customThemes);
            if (!item) return null;
            const sw = swatchOf(item);
            return (
              <Badge
                key={id}
                variant={settings.theme === id ? 'default' : 'secondary'}
                className="h-6 gap-1.5 rounded-md px-2 text-[11px] font-normal"
              >
                <span
                  aria-hidden
                  className="inline-block size-2.5 shrink-0 rounded-full border border-black/15"
                  style={{ background: `linear-gradient(135deg, ${sw[0]} 50%, ${sw[2]} 50%)` }}
                />
                <span>{item.label}</span>
                {candidates.length > 1 && (
                  <button
                    type="button"
                    onClick={() => toggleCandidate(id)}
                    aria-label={`从候选列表移出 ${item.label}`}
                    title={`移出 ${item.label}`}
                    className="hover:opacity-75"
                  >
                    <X className="size-3" />
                  </button>
                )}
              </Badge>
            );
          })}
          {!isDefaultCandidates && (
            <Button
              type="button"
              variant="outline"
              size="sm"
              className="h-6 gap-1 px-2 text-[11px]"
              onClick={() => setSettings({ themeCandidates: [...DEFAULT_THEME_CANDIDATES] })}
            >
              <RotateCcw className="size-3" />
              恢复默认候选
            </Button>
          )}
        </div>
      </Row>

      <Pad>
        <div className="space-y-5">
          {groups.map((group) => (
            <section key={group.id} aria-labelledby={`theme-family-${group.id}`} className="space-y-2">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-0.5 px-0.5">
                <h3 id={`theme-family-${group.id}`} className="flex items-center gap-1.5 text-xs font-semibold tracking-wide">
                  {group.title}
                  <Badge variant="secondary" className="h-4 rounded px-1.5 py-0 text-[10px] font-normal">
                    {group.themes.length}
                  </Badge>
                </h3>
                <p className="text-muted-foreground text-[10px] leading-relaxed">{group.desc}</p>
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
                {group.themes.map((t) => {
                  const active = settings.theme === t.id;
                  const sw = swatchOf(t);
                  return (
                    <Card
                      key={t.id}
                      className={`group relative overflow-hidden rounded-lg shadow-none transition-all ${
                        active ? 'border-primary ring-2 ring-primary/40' : 'hover:border-primary/50'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => setSettings({ theme: t.id })}
                        aria-pressed={active}
                        title={t.label}
                        className="block w-full text-left"
                      >
                        <span className="flex h-9">
                          {sw.slice(0, 4).map((c, i) => (
                            <span key={i} className="flex-1" style={{ background: c }} />
                          ))}
                        </span>
                        <span className="block px-2.5 py-1.5">
                          <span className="flex items-center justify-between gap-1">
                            <span className="truncate text-xs font-medium">{t.shortLabel || t.label}</span>
                            <Badge variant="outline" className="text-muted-foreground h-4 shrink-0 rounded px-1 py-0 text-[9px] font-normal">
                              {t.styleTag || KIND_LABEL[t.kind] || t.kind}
                            </Badge>
                          </span>
                          {t.description && (
                            <span className="text-muted-foreground mt-0.5 block truncate text-[9px]">{t.description}</span>
                          )}
                        </span>
                      </button>
                      <span className="absolute right-1 top-1 flex gap-0.5">
                        <Button
                          type="button"
                          variant="outline"
                          size="icon"
                          onClick={() => toggleCandidate(t.id)}
                          aria-pressed={candidateSet.has(t.id)}
                          aria-label={candidateSet.has(t.id) ? `从候选列表移出 ${t.label}` : `加入候选列表 ${t.label}`}
                          title={
                            candidateSet.has(t.id)
                              ? candidates.length <= 1
                                ? '候选列表至少保留 1 个主题'
                                : '已在右上角切换候选列表中（点击移出）'
                              : '加入右上角切换候选列表'
                          }
                          disabled={candidateSet.has(t.id) && candidates.length <= 1}
                          className={`bg-background/90 size-6 rounded shadow transition-opacity ${
                            candidateSet.has(t.id)
                              ? 'text-primary opacity-100'
                              : 'text-muted-foreground opacity-0 group-hover:opacity-100 focus-visible:opacity-100'
                          }`}
                        >
                          <Star className={`size-3 ${candidateSet.has(t.id) ? 'fill-current' : ''}`} />
                        </Button>
                        {t.kind === 'custom' && (
                          <span className="flex gap-0.5 opacity-0 transition-opacity group-hover:opacity-100 focus-within:opacity-100">
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={() => startEdit(t)}
                              aria-label={`编辑 ${t.name}`}
                              className="bg-background/90 size-6 rounded shadow"
                            >
                              <Pencil className="size-3" />
                            </Button>
                            <Button
                              type="button"
                              variant="outline"
                              size="icon"
                              onClick={() => remove(t)}
                              aria-label={`删除 ${t.name}`}
                              className="bg-background/90 size-6 rounded shadow"
                            >
                              <Trash2 className="size-3" />
                            </Button>
                          </span>
                        )}
                      </span>
                    </Card>
                  );
                })}
              </div>
            </section>
          ))}
        </div>
        <p className="text-muted-foreground/70 text-[11px] leading-relaxed">
          点击卡片即应用；点卡片右上角星标可将其加入或移出右上角快捷切换候选列表。
        </p>
      </Pad>

      <Row label="自定义主题" hint="以模板为起点复制一份主题 CSS 编辑，保存前整个页面即为实时预览；自定义主题卡片悬停可编辑 / 删除。">
        <select
          value={tplId}
          onChange={(e) => setTplId(e.target.value)}
          aria-label="选择模板"
          className={`${inputCls} w-auto py-1 text-xs`}
        >
          {THEME_FAMILIES.map(([family, familyLabel]) => (
            <optgroup key={family} label={familyLabel}>
              {TEMPLATE_THEMES.filter((t) => t.family === family).map((t) => (
                <option key={t.id} value={t.id}>
                  模板：{t.label}
                </option>
              ))}
            </optgroup>
          ))}
        </select>
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={startNew} disabled={!!editing}>
          <Plus className="size-3.5" />
          新建
        </Button>
      </Row>

      {editing && (
        <Pad>
          <SubBlock
            title={`编辑自定义主题：${editing.name || '未命名'}`}
            hint={'CSS 须以 html[data-theme="主题id"] 为选择器覆盖标准变量；保存前界面即为实时预览。'}
            right={
              <div className="flex shrink-0 items-center gap-1.5">
                <Button type="button" variant="outline" size="sm" className="h-7 px-2.5 text-xs" onClick={cancel}>
                  取消
                </Button>
                <Button type="button" size="sm" className="h-7 px-2.5 text-xs" onClick={save}>
                  保存并应用
                </Button>
              </div>
            }
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <Field label="主题名称">
                <Input
                  value={editing.name}
                  onChange={(e) => setEditing((p) => ({ ...p, name: e.target.value }))}
                  placeholder="我的主题"
                />
              </Field>
              <div className="space-y-1">
                <span className="text-muted-foreground text-xs font-medium">明暗基准（决定 dark: 样式变体与原生控件配色）</span>
                <SegButtons
                  options={[
                    { id: 'dark', label: '暗色基准' },
                    { id: 'light', label: '浅色基准' },
                  ]}
                  value={editing.base}
                  onChange={(v) => setEditing((p) => ({ ...p, base: v }))}
                />
              </div>
            </div>
            <Field label="主题 CSS">
              <textarea
                className={`${textareaCls} min-h-56`}
                spellCheck={false}
                value={editing.css}
                onChange={(e) => setEditing((p) => ({ ...p, css: e.target.value }))}
              />
            </Field>
          </SubBlock>
        </Pad>
      )}
    </>
  );
}

/** 代码编辑器（Monaco）主题与网页外观的绑定：跟随 / 手动。 */
export function IdeThemeBindingRow() {
  const { settings, setSettings, customThemes } = useSettings();
  const mapped =
    EDITOR_THEMES.find((t) => t.id === mappedIdeTheme(settings.theme, customThemes))?.label || '站点暗色（默认）';
  const manual = settings.ideThemeBinding === 'manual';
  return (
    <Row
      label="编辑器配色跟随网页外观"
      hint={
        manual
          ? '已改为手动：在下方「编辑器主题」或 /ide 编辑器设置中自选，切换网页主题不再联动。'
          : `切换网页主题时自动映射为最接近的编辑器配色（当前：${mapped}）。`
      }
    >
      <SegButtons
        options={[
          { id: 'auto', label: '跟随网页' },
          { id: 'manual', label: '手动' },
        ]}
        value={settings.ideThemeBinding || 'auto'}
        onChange={(v) => setSettings({ ideThemeBinding: v })}
      />
    </Row>
  );
}

/** 全局自定义 CSS：叠加在任意主题之上，所有页面生效。 */
export function CustomCssBlock() {
  const { settings, setSettings } = useSettings();
  const empty = !(settings.customCss || '').trim();
  return (
    <Row
      stack
      label="全局自定义 CSS"
      hint="叠加在任意主题之上，所有页面生效（适合微调间距、隐藏元素、覆盖个别组件样式）。"
    >
      <textarea
        className={textareaCls}
        spellCheck={false}
        aria-label="全局自定义 CSS"
        placeholder={'/* 例如：题面卡片更大圆角 */\n.rounded-xl { border-radius: 1rem; }'}
        value={settings.customCss || ''}
        onChange={(e) => setSettings({ customCss: e.target.value })}
      />
      {!empty && (
        <Button type="button" variant="outline" size="sm" className="h-7 gap-1.5 px-2.5 text-xs" onClick={() => setSettings({ customCss: '' })}>
          <RotateCcw className="size-3" />
          清空
        </Button>
      )}
    </Row>
  );
}
