'use client';

import { useEffect, useState } from 'react';
import { Check, ChevronRight, Download, Globe, MessageSquare, Pencil, Plus, Trash2, X } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { chatGroups, updateChatGroup } from '@/lib/chat-store';
import { DEEPSEEK_MODELS } from '@/lib/deepseek-web.mjs';
import { chatClient, readChatContext } from '@/lib/chat-worker-client';
import { IconButton } from './ChatWindow';

export const efforts = { off: '自动', low: '低', medium: '中', high: '高' };
export const contextOptions = [
  ['includeStatement', '题面'], ['includeSamples', '样例'], ['includeCode', '当前代码'], ['includeRunErrors', '运行结果'],
];

export function downloadContext(problem, chat) {
  const text = readChatContext(problem, chat);
  const file = new Blob([text], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(file);
  const link = document.createElement('a');
  link.href = url;
  link.download = `AC-${problem?.id || 'context'}.txt`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function ContextMenu({ problem, chat, patch, automatic = false }) {
  return <div className="min-h-0 overflow-auto p-3 text-xs">
    <div className="grid grid-cols-2 gap-2">
      {contextOptions.map(([key, label]) => {
        const disabled = (!problem && key !== 'includeCode') || (key === 'includeSamples' && chat.includeStatement === false);
        const enabled = chat[key] !== false && !disabled;
        return <Button size="sm" variant={enabled ? 'secondary' : 'outline'} disabled={disabled} aria-pressed={enabled} key={key} onClick={() => patch({ [key]: !enabled })}>
          <span className="flex-1 text-left">{label}</span>{enabled && <Check />}
        </Button>;
      })}
    </div>
    <p className="text-muted-foreground mt-3 leading-relaxed">发送时读取最新内容。样例随题面附带，最多 3 组；没有代码或运行记录时自动略过。</p>
    <div className="mt-3 flex items-center justify-between"><strong>本次上下文预览</strong>{!automatic && <Button variant="ghost" size="sm" onClick={() => downloadContext(problem, chat)}><Download />下载 TXT</Button>}</div>
    <pre className="bg-muted/60 mt-1 max-h-52 overflow-auto rounded-lg p-2 font-mono leading-relaxed whitespace-pre-wrap [overflow-wrap:anywhere]">{readChatContext(problem, chat)}</pre>
  </div>;
}

export function ModelMenu({ providers, providerId, current, pick }) {
  const [query, setQuery] = useState('');
  const options = providers.flatMap((provider) => provider.models.map((model) => ({ provider, model })))
    .filter(({ provider, model }) => `${provider.name} ${model}`.toLowerCase().includes(query.trim().toLowerCase()));
  return <>
    <div className="px-3 pt-3"><Input data-initial-focus aria-label="搜索模型" placeholder="搜索模型或服务商" value={query} onChange={(event) => setQuery(event.target.value)} /></div>
    <div className="min-h-0 overflow-auto p-2" role="listbox" aria-label="选择模型">
      {options.map(({ provider, model }) => {
        const active = provider.id === providerId && model === current;
        return <button type="button" role="option" aria-selected={active} className="hover:bg-accent flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm" key={`${provider.id}/${model}`} onClick={() => pick({ providerId: provider.id, model })}>
          <span className="min-w-0 flex-1"><span className="block truncate">{model}</span><span className="text-muted-foreground block truncate text-xs">{provider.name}</span></span>{active && <Check className="text-primary size-4" />}
        </button>;
      })}
      {!options.length && <p className="text-muted-foreground p-4 text-center text-xs">{query ? '没有匹配的模型' : '请先添加服务商和模型，或在顶部切换到 DeepSeek 网页版。'}</p>}
    </div>
    <a href="/settings#ai" className="hover:bg-accent flex items-center gap-2 border-t px-4 py-3 text-xs font-medium">管理 AI 服务商与模型<ChevronRight className="size-4" /></a>
  </>;
}

export function DeepSeekModelMenu({ current, pick }) {
  return <>
    <div className="min-h-0 overflow-auto p-2" role="listbox" aria-label="选择 DeepSeek 模型">
      {DEEPSEEK_MODELS.map((item) => {
        const active = item.id === current;
        return <button type="button" role="option" aria-selected={active} className="hover:bg-accent flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-sm" key={item.id} onClick={() => pick(item.id)}>
          <span className="min-w-0 flex-1"><span className="block truncate">{item.label}</span><span className="text-muted-foreground block truncate text-xs">{item.description}</span></span>{active && <Check className="text-primary size-4" />}
        </button>;
      })}
    </div>
    <a href="/settings#ai" className="hover:bg-accent flex items-center gap-2 border-t px-4 py-3 text-xs font-medium">配置默认对话来源<ChevronRight className="size-4" /></a>
  </>;
}

export function EffortMenu({ current, pick }) {
  return <div className="overflow-auto p-2">
    {Object.entries(efforts).map(([value, label]) => <Button key={value} variant="ghost" className="w-full justify-start" aria-pressed={current === value} onClick={() => pick({ thinking: value })}>
      <span className="w-10 text-left">{label}</span><span className="text-muted-foreground flex-1 text-left text-xs">{({ off: '使用模型默认设置', low: '快速提示', medium: '分析思路', high: '复杂推导与调试' })[value]}</span>{value === current && <Check />}
    </Button>)}
    <p className="text-muted-foreground px-3 py-2 text-xs">仅部分模型支持指定强度。请求不兼容时请选择自动。</p>
  </div>;
}

export function HistoryMenu({ scope, activeId, select, create, createAttributes, bookmarkAttributes, forgetDraft, sidebar = false }) {
  const [groups, setGroups] = useState(() => chatGroups(scope));
  const [query, setQuery] = useState('');
  const [edit, setEdit] = useState(null);
  const [title, setTitle] = useState('');
  useEffect(() => {
    const refresh = () => setGroups(chatGroups(scope));
    window.addEventListener('ysc-chat-saved', refresh);
    window.addEventListener('storage', refresh);
    return () => {
      window.removeEventListener('ysc-chat-saved', refresh);
      window.removeEventListener('storage', refresh);
    };
  }, [scope]);
  const filtered = groups.map((group) => ({ ...group, items: group.items.filter((item) =>
    `${group.scope} ${group.title || ''} ${item.title}`.toLowerCase().includes(query.trim().toLowerCase())) })).filter((group) => group.items.length);
  function confirm(group, item) {
    const remove = edit.action === 'delete';
    if (item.path) {
      updateChatGroup(group.scope, { path: item.path, title, remove });
      setGroups(chatGroups(scope));
    } else {
      if (remove) forgetDraft(group.scope, item.id);
      chatClient.session(group.scope, edit.action, { id: item.id, title });
    }
    setEdit(null);
  }
  return <>
    <div className={sidebar ? 'flex items-center gap-1.5 p-2' : 'flex items-center gap-2 p-3'}>
      <Input data-initial-focus={sidebar ? undefined : true} aria-label="搜索会话" className="min-w-0" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="搜索题号、题名或对话" />
      <Button size="sm" className={sidebar ? 'shrink-0 px-2' : undefined} {...createAttributes} onClick={create}><Plus />新对话</Button>
    </div>
    <div className={sidebar ? 'min-h-0 flex-1 overflow-auto px-1.5 pb-2' : 'min-h-0 overflow-auto px-2 pb-3'}>
      {filtered.map((group) => <section key={group.scope}>
        <h4 className="text-muted-foreground flex items-center gap-2 px-2 pt-2 pb-1 text-xs"><span className="truncate">{group.scope === 'global' ? '未绑定题目' : `${group.scope} ${group.title || ''}`}</span>{scope === group.scope && <span className="text-primary shrink-0">当前</span>}</h4>
        {group.items.map((item) => {
          const key = `${group.scope}/${item.id}`;
          const editing = edit?.key === key;
          const active = scope === group.scope && activeId === item.id;
          const Icon = item.path ? Globe : MessageSquare;
          return <div key={key} className={`flex items-center gap-1 rounded-lg pr-1 pl-2 ${sidebar ? 'min-h-11' : 'min-h-12'} ${active ? 'bg-primary/10' : 'hover:bg-accent/60'}`}>
            {editing ? <form className="flex min-w-0 flex-1 items-center gap-1" onSubmit={(event) => { event.preventDefault(); confirm(group, item); }}>
              {edit.action === 'rename' ? <Input autoFocus maxLength={80} aria-label="会话名称" className="min-w-0" value={title} onChange={(event) => setTitle(event.target.value)} /> : <span className="flex-1 text-xs">{item.path ? '仅移除本地书签？' : '永久删除这条对话？'}</span>}
              <Button size="sm" type="submit" disabled={edit.action === 'rename' && !title.trim()}>确认</Button><IconButton icon={X} label="取消" className={sidebar ? 'size-7' : ''} onClick={() => setEdit(null)} />
            </form> : <>
              <button type="button" className="flex min-w-0 flex-1 items-center gap-2 py-1 text-left" {...(item.path && scope === group.scope ? bookmarkAttributes?.(item.path) : {})} onClick={(event) => select(group, item, event)}>
                <Icon className="text-muted-foreground size-4 shrink-0" /><span className="min-w-0"><span className="block truncate text-[13px] font-medium">{item.title}</span>
                <span className="text-muted-foreground block truncate text-[11px]">{item.path ? 'DeepSeek 旧书签' : `${item.messages.filter((message) => !message.hidden).length} 条消息`} · {new Date(item.updatedAt).toLocaleDateString('zh-CN')}</span></span>
              </button>
              <IconButton icon={Pencil} label="重命名会话" className={sidebar ? 'size-7' : ''} onClick={() => { setTitle(item.title); setEdit({ key, action: 'rename' }); }} />
              <IconButton icon={Trash2} label="删除会话" className={sidebar ? 'size-7' : ''} disabled={!!item.messages?.at(-1)?.streaming && chatClient.viewOf(group.scope).running} onClick={() => setEdit({ key, action: 'delete' })} />
            </>}
          </div>;
        })}
      </section>)}
      {!filtered.length && <p className="text-muted-foreground p-4 text-center text-xs">暂无匹配的对话</p>}
    </div>
  </>;
}
