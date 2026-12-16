'use client';

import Link from 'next/link';
import { createElement, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { LayoutDashboard, PencilLine } from 'lucide-react';

import { useSettings } from '@/components/settings';
import { DEFAULT_HOME_LAYOUT } from '@/lib/home-presets.mjs';
import { parseHomeLayout } from '@/lib/home-layout.mjs';
import { packMasonry, widgetTitle } from '@/lib/home-grid.mjs';
import { masonryCellStyle, useGridColumns } from './widget-grid';
import {
  HOME_DATA_CACHE_KEY, HOME_REFRESH_EVENT, isHomeData, isNewerHomeData,
  mergeHomeData, refreshHomeData,
} from '@/lib/home-refresh.mjs';
import {
  HomeCfRating, HomeClock, HomeContests, HomeFiles, HomeHero, HomeHistory,
  HomeHistoryContests, HomeProblems, HomeSection, HomeSiteUpdate, HomeStats, HomeWeather,
} from './HomeWidgets';

function DomNode({ node, data, now, config }) {
  const attrs = { ...node.attrs };
  const children = <LayoutNodes nodes={node.children} data={data} now={now} config={config} />;
  if (node.tag === 'a' && attrs.href) {
    const props = { ...attrs, className: attrs.class };
    delete props.class;
    return attrs.href.startsWith('/') ? <Link {...props} prefetch={false}>{children}</Link> : <a {...props}>{children}</a>;
  }
  const props = { ...attrs, className: attrs.class };
  delete props.class;
  if (['br', 'hr', 'img'].includes(node.tag)) return createElement(node.tag, props);
  return createElement(node.tag, props, children);
}

function previewAttrs(tag, attrs, config) {
  if (!config) return attrs;
  if (tag === 'ac-cf-rating' && !attrs.handle) return { ...attrs, handle: config.homeCfHandle || '' };
  if (tag !== 'ac-weather') return attrs;
  const weather = config.homeWeather;
  const next = { ...attrs };
  if (!attrs.city && weather) {
    next.city = weather.city;
    if (attrs.latitude == null && attrs.lat == null) next.latitude = weather.latitude;
    if (attrs.longitude == null && attrs.lon == null) next.longitude = weather.longitude;
  }
  if (!attrs.unit && weather) next.unit = weather.unit;
  return next;
}

function WidgetNode({ node, data, now, config }) {
  const attrs = previewAttrs(node.tag, node.attrs, config);
  const children = <LayoutNodes nodes={node.children} data={data} now={now} config={config} />;
  switch (node.tag) {
    case 'ac-hero': return <HomeHero attrs={attrs} />;
    case 'ac-stats': return <HomeStats attrs={attrs} data={data} />;
    case 'ac-contests': return <HomeContests attrs={attrs} data={data} now={now} />;
    case 'ac-problems': return <HomeProblems attrs={attrs} data={data} />;
    case 'ac-history': return <HomeHistory attrs={attrs} />;
    case 'ac-history-contests': return <HomeHistoryContests attrs={attrs} />;
    case 'ac-files': return <HomeFiles attrs={attrs} />;
    case 'ac-cf-rating': return <HomeCfRating attrs={attrs} />;
    case 'ac-weather': return <HomeWeather attrs={attrs} />;
    case 'ac-clock': return <HomeClock attrs={attrs} />;
    case 'ac-site-update': return <HomeSiteUpdate attrs={attrs} data={data} />;
    case 'ac-section': return <HomeSection attrs={attrs}>{children}</HomeSection>;
    default: return <div className="rounded-lg border border-amber-500/40 px-3 py-2 text-xs text-amber-500">未知首页组件：{node.tag}</div>;
  }
}

function LayoutNodes({ nodes, data, now, config }) {
  return nodes.map((node, index) => {
    if (node.type === 'text') return node.value;
    if (node.tag.startsWith('ac-')) return <WidgetNode key={`${node.tag}-${index}`} node={node} data={data} now={now} config={config} />;
    return <DomNode key={`${node.tag}-${index}`} node={node} data={data} now={now} config={config} />;
  });
}

export default function HomeDashboard({ data, config: override, preview = false }) {
  const { settings } = useSettings();
  const config = override ?? settings;
  const [isPreview] = useState(preview);
  const [homeData, setHomeData] = useState(data);
  const initialNow = new Date(data.renderedAt).getTime() || 0;
  const [now, setNow] = useState(initialNow);
  const layout = config.homeLayout ?? DEFAULT_HOME_LAYOUT;
  const visual = config.homeLayoutMode === 'visual';
  const nodes = useMemo(() => visual ? [] : parseHomeLayout(layout), [visual, layout]);
  const columns = useGridColumns();
  const widgets = config.homeWidgets;
  const grid = useRef(null);
  const [heights, setHeights] = useState({});
  useLayoutEffect(() => {
    if (isPreview || window.__AC_GUIDE_CAPTURE__) return undefined;

    setHomeData((current) => {
      let cached;
      try { cached = JSON.parse(window.localStorage.getItem(HOME_DATA_CACHE_KEY) || 'null'); } catch {}
      const initial = mergeHomeData(cached, current);
      try { window.localStorage.setItem(HOME_DATA_CACHE_KEY, JSON.stringify(initial)); } catch {}
      return initial;
    });
    return undefined;
  }, [isPreview]);

  useEffect(() => {
    if (isPreview || window.__AC_GUIDE_CAPTURE__) return undefined;

    let disposed = false;
    const refresh = async () => {
      try {
        const next = await refreshHomeData();
        if (disposed) return;
        setHomeData((current) => mergeHomeData(next, current));
        let cached;
        try { cached = JSON.parse(window.localStorage.getItem(HOME_DATA_CACHE_KEY) || 'null'); } catch {}
        if (!isHomeData(cached) || isNewerHomeData(next, cached)) {
          try { window.localStorage.setItem(HOME_DATA_CACHE_KEY, JSON.stringify(mergeHomeData(next, cached))); } catch {}
        }
      } catch {}
    };

    refresh();
    const onRefresh = () => refresh();
    window.addEventListener(HOME_REFRESH_EVENT, onRefresh);
    const onPageShow = (event) => { if (event.persisted) refresh(); };
    window.addEventListener('pageshow', onPageShow);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'visible') refresh();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    return () => {
      disposed = true;
      window.removeEventListener(HOME_REFRESH_EVENT, onRefresh);
      window.removeEventListener('pageshow', onPageShow);
      document.removeEventListener('visibilitychange', onVisibilityChange);
    };
  }, [isPreview]);
  const dashboardData = mergeHomeData(homeData, data);
  const masonry = useMemo(() => visual && columns > 1 ? packMasonry(widgets, columns, heights) : null, [visual, columns, widgets, heights]);
  useEffect(() => {
    if (!visual || columns === 1 || !grid.current) return undefined;
    const observer = new ResizeObserver((entries) => {
      setHeights((current) => {
        let next = current;
        for (const entry of entries) {
          const id = entry.target.dataset.widgetId;
          const height = entry.contentRect.height;
          if (id && Math.abs((current[id] ?? -1) - height) > 0.5) {
            if (next === current) next = { ...current };
            next[id] = height;
          }
        }
        return next;
      });
    });
    for (const element of grid.current.children) observer.observe(element);
    return () => observer.disconnect();
  }, [visual, columns, widgets]);
  useEffect(() => {
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(timer);
  }, []);
  return (
    <div className="pb-12" data-home-root={preview ? 'preview' : 'home'}>
      {!preview && <div className="flex justify-end pt-4">
        <Link href="/settings#home" prefetch={false} className="text-muted-foreground hover:text-foreground inline-flex items-center gap-1.5 rounded-md border bg-card px-2.5 py-1.5 text-xs transition-colors">
          <PencilLine className="size-3.5" />自定义首页
        </Link>
      </div>}
      {visual && widgets.length ? (
        <div ref={grid} aria-label="首页小组件" className="home-visual-grid mt-4 flex flex-col gap-3 sm:relative sm:block" style={masonry ? { height: masonry.height } : undefined}>
          {widgets.map((widget, index) => {
            const attrs = widget.type === 'contests' || widget.type === 'hero' ? { ...widget.params, compact: true } : widget.params;
            const content = <WidgetNode node={{ tag: `ac-${widget.type}`, attrs, children: [] }} data={dashboardData} now={now} config={override} />;
            const href = { contests: '/contests', problems: '/problems', history: '/history', files: '/ide', 'history-contests': '/history' }[widget.type];
            return <div key={widget.id} data-widget={widget.type} data-widget-id={widget.id} className="home-grid-cell min-w-0" style={masonry ? masonryCellStyle(masonry.cells[index], columns) : undefined}>
              {href ? <HomeSection attrs={{ title: widgetTitle(widget), href }}>{content}</HomeSection> : content}
            </div>;
          })}
        </div>
      ) : nodes.length ? <LayoutNodes nodes={nodes} data={dashboardData} now={now} config={override} /> : (
        <div className="py-20 text-center">
          <LayoutDashboard className="text-muted-foreground mx-auto size-10" />
          <h1 className="mt-4 text-2xl font-semibold">这个首页还是空白</h1>
          <p className="text-muted-foreground mt-2 text-sm">添加小组件，或在高级 HTML 模式中选择预设。</p>
          <Link href="/settings#home" prefetch={false} className="text-primary mt-4 inline-block text-sm underline underline-offset-4">开始布局</Link>
        </div>
      )}
    </div>
  );
}
