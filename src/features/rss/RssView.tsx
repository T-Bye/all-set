import { useMemo, useRef, useState } from "react";
import { ArrowsClockwise, ArrowSquareOut, BookmarkSimple, Broadcast, Check, Checks, DownloadSimple, ListPlus, MagnifyingGlass, Notebook, Plus, Trash, UploadSimple, X } from "@phosphor-icons/react";
import { DEFAULT_RSS_FEEDS } from "@shared/api/seed";
import { MoreMenu } from "@shared/components/MoreMenu";
import { pillStyle } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { RssArticle } from "@shared/types/workspace";

export function RssView({
  store,
  onOpenNote,
  embedded = false,
}: {
  store: WorkspaceStore;
  onOpenNote: (id: string) => void;
  embedded?: boolean;
}) {
  const { workspace, locale } = store;
  const feeds = workspace.rssFeeds ?? DEFAULT_RSS_FEEDS;
  const isZh = locale === "zh-CN";

  const [selectedFeedId, setSelectedFeedId] = useState("all");
  const [unreadOnly, setUnreadOnly] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [showAddFeed, setShowAddFeed] = useState(false);
  const [feedUrl, setFeedUrl] = useState("");
  const [feedTitle, setFeedTitle] = useState("");
  const [loading, setLoading] = useState(false);
  const [refreshingId, setRefreshingId] = useState<string | null>(null);
  const [refreshingAll, setRefreshingAll] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [taskAddedIds, setTaskAddedIds] = useState<Set<string>>(() => new Set());
  const opmlInputRef = useRef<HTMLInputElement | null>(null);
  const flash = (msg: string) => { setNotice(msg); window.setTimeout(() => setNotice(null), 3200); };

  const handleImportOpml = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const r = new FileReader();
    r.onload = () => {
      const raw = String(r.result ?? "");
      const parsed: { title: string; url: string; category?: string }[] = [];
      if (raw.includes("<outline") || raw.includes("xmlUrl")) {
        new DOMParser().parseFromString(raw, "text/xml").querySelectorAll("outline[xmlUrl], outline[xmlurl]").forEach((el) => {
          const xmlUrl = el.getAttribute("xmlUrl") ?? el.getAttribute("xmlurl") ?? "";
          if (!xmlUrl.trim()) return;
          parsed.push({
            title: el.getAttribute("title") ?? el.getAttribute("text") ?? xmlUrl.replace(/^https?:\/\//, "").split("/")[0],
            url: xmlUrl,
            category: el.parentElement?.getAttribute("title") ?? el.parentElement?.getAttribute("text") ?? "OPML 导入",
          });
        });
      }
      if (!parsed.length && raw.trim().startsWith("[")) {
        try { for (const x of JSON.parse(raw) as { title?: string; url?: string; category?: string }[]) if (x.url) parsed.push({ title: x.title ?? "", url: x.url, category: x.category ?? "导入" }); } catch { /* ignore */ }
      }
      if (!parsed.length) {
        for (const line of raw.split(/\r?\n/)) { const m = line.match(/(https?:\/\/\S+)/i); if (m) parsed.push({ title: m[1].replace(/^https?:\/\//, "").split("/")[0], url: m[1], category: "导入" }); }
      }
      const added = store.importRssFeeds(parsed);
      flash(added > 0 ? (isZh ? `已一键导入 ${added} 个订阅源` : `Imported ${added} feeds`) : (isZh ? "未发现新的订阅源（可能已全部订阅）" : "No new feeds found"));
    };
    r.readAsText(file); e.target.value = "";
  };

  const handleExportOpml = () => {
    const esc = (s: string) => s.replaceAll("&", "&amp;").replaceAll('"', "&quot;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
    const opml = `<?xml version="1.0" encoding="UTF-8"?>\n<opml version="2.0">\n  <head><title>All Set Feeds</title></head>\n  <body>\n${feeds.map((f) => `    <outline type="rss" text="${esc(f.title)}" title="${esc(f.title)}" xmlUrl="${esc(f.url)}" category="${esc(f.category)}" />`).join("\n")}\n  </body>\n</opml>`;
    const url = URL.createObjectURL(new Blob([opml], { type: "text/xml;charset=utf-8" }));
    const a = document.createElement("a"); a.href = url; a.download = "all-set-feeds.opml"; a.click(); URL.revokeObjectURL(url);
  };

  const articles = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list: { feedId: string; feedTitle: string; article: RssArticle }[] = [];
    for (const f of feeds) {
      if (selectedFeedId !== "all" && f.id !== selectedFeedId) continue;
      for (const art of f.items) {
        if (unreadOnly && art.read) continue;
        if (q && !art.title.toLowerCase().includes(q) && !art.summary.toLowerCase().includes(q) && !f.title.toLowerCase().includes(q)) continue;
        list.push({ feedId: f.id, feedTitle: f.title, article: art });
      }
    }
    return list;
  }, [feeds, selectedFeedId, unreadOnly, searchQuery]);

  const totalUnread = useMemo(() => feeds.reduce((s, f) => s + f.items.filter((a) => !a.read).length, 0), [feeds]);
  const scopeUnread = useMemo(() => feeds.filter((f) => selectedFeedId === "all" || f.id === selectedFeedId).reduce((s, f) => s + f.items.filter((a) => !a.read).length, 0), [feeds, selectedFeedId]);

  const handleMarkAllRead = () => {
    if (!scopeUnread) return;
    store.replaceWorkspace({ ...workspace, rssFeeds: feeds.map((f) => (selectedFeedId === "all" || f.id === selectedFeedId ? { ...f, items: f.items.map((a) => (a.read ? a : { ...a, read: true })) } : f)) });
    flash(isZh ? "已全部标为已读" : "Marked all as read");
  };

  const handleAddFeed = async (e?: React.FormEvent) => {
    e?.preventDefault();
    if (!feedUrl.trim() || loading) return;
    setLoading(true);
    try {
      const res = await store.addRssFeed(feedUrl.trim(), feedTitle.trim() || undefined);
      setFeedUrl(""); setFeedTitle(""); setShowAddFeed(false); setSelectedFeedId(res.feed.id);
      flash(isZh ? `已订阅「${res.feed.title}」` : `Subscribed to ${res.feed.title}`);
    } finally { setLoading(false); }
  };

  const handleRefresh = async (feedId: string) => {
    setRefreshingId(feedId);
    try {
      const res = await store.refreshRssFeed(feedId);
      flash(res.fetchedLive ? (isZh ? "订阅源已刷新最新文章" : "Feed refreshed") : res.error ?? (isZh ? "刷新未获取到新内容" : "No new entries"));
    } finally { setRefreshingId(null); }
  };

  const handleRefreshAll = async () => {
    if (refreshingAll || !feeds.length) return;
    setRefreshingAll(true);
    try {
      const results = await Promise.allSettled(feeds.map((f) => store.refreshRssFeed(f.id)));
      const ok = results.filter((r) => r.status === "fulfilled" && r.value.fetchedLive).length;
      flash(ok > 0 ? (isZh ? `已刷新 ${ok}/${feeds.length} 个订阅源` : `Refreshed ${ok}/${feeds.length} feeds`) : (isZh ? "桌面端可直接拉取全部订阅源" : "Use desktop app for live fetch"));
    } finally { setRefreshingAll(false); }
  };

  const handleAddToTask = (feedId: string, article: RssArticle) => {
    if (taskAddedIds.has(article.id)) return;
    store.addTask({ title: `${isZh ? "阅读：" : "Read: "}${article.title}`, description: `${article.link}\n\n${article.summary}`, priority: "low", tags: ["RSS", isZh ? "稍后阅读" : "ReadLater"] });
    store.markRssArticleRead(feedId, article.id);
    setTaskAddedIds((prev) => new Set(prev).add(article.id));
    flash(isZh ? "已加入稍后阅读待办" : "Added to tasks");
  };

  return (
    <div className={`flex h-full flex-col lg:flex-row ${embedded ? "min-h-[520px] gap-4" : "min-h-[620px] gap-5"}`}>
      <aside className="as-card flex w-full shrink-0 flex-col rounded-2xl p-4 lg:w-72">
        <div className="mb-3 flex items-center justify-between">
          <div className="flex items-center gap-2"><Broadcast className="h-4 w-4" weight="duotone" style={{ color: "var(--as-warm)" }} /><h3 className="text-sm font-semibold">{isZh ? "订阅源" : "Subscriptions"}</h3></div>
          <button type="button" data-testid="rss-toggle-add-btn" onClick={() => setShowAddFeed((v) => !v)} title={isZh ? "添加订阅源" : "Add Feed"} className="as-icon-btn flex h-7 w-7 items-center justify-center rounded-lg border" style={{ borderColor: showAddFeed ? "var(--as-accent)" : "var(--as-hairline)", backgroundColor: showAddFeed ? "var(--as-nav-active-bg)" : "transparent" }}><Plus className="h-3.5 w-3.5" /></button>
        </div>
        {showAddFeed && (
          <form onSubmit={(e) => void handleAddFeed(e)} className="mb-3 space-y-2">
            <input autoFocus data-testid="rss-url-input" value={feedUrl} onChange={(e) => setFeedUrl(e.target.value)} placeholder={isZh ? "粘贴订阅链接..." : "Paste feed URL..."} className="as-input w-full rounded-xl px-3 py-1.5 text-xs" />
            <div className="flex gap-1.5">
              <input value={feedTitle} onChange={(e) => setFeedTitle(e.target.value)} placeholder={isZh ? "自定义名称（可选）" : "Title (optional)"} className="as-input min-w-0 flex-1 rounded-xl px-2.5 py-1.5 text-xs" />
              <button type="submit" data-testid="rss-add-btn" disabled={loading || !feedUrl.trim()} className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-45"><Plus className="h-3.5 w-3.5" /><span>{isZh ? "订阅" : "Add"}</span></button>
            </div>
          </form>
        )}
        <div className="flex-1 space-y-0.5 overflow-y-auto">
          <button type="button" onClick={() => setSelectedFeedId("all")} style={selectedFeedId === "all" ? pillStyle(true) : { borderColor: "transparent" }} className="flex w-full items-center justify-between rounded-xl border px-3 py-2 text-xs font-medium transition hover:bg-[var(--as-surface-subtle)]">
            <span>{isZh ? "全部文章" : "All Articles"}</span><span className="tabular-nums opacity-75">{totalUnread}</span>
          </button>
          {feeds.map((f) => {
            const unread = f.items.filter((i) => !i.read).length;
            return (
              <div key={f.id} onClick={() => setSelectedFeedId(f.id)} style={selectedFeedId === f.id ? pillStyle(true) : { borderColor: "transparent" }} className="group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-3 py-2 text-xs transition hover:bg-[var(--as-surface-subtle)]">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-medium">{f.title}</div>
                  <div className="truncate text-[10.5px]" style={{ color: "var(--as-ink-muted)" }}>{f.category} · {f.items.length ? `${f.items.length} ${isZh ? "篇" : "items"}` : (isZh ? "待刷新" : "Ready")}</div>
                </div>
                <div className="flex shrink-0 items-center gap-1">
                  <button type="button" title={isZh ? "刷新订阅源" : "Refresh"} onClick={(e) => { e.stopPropagation(); void handleRefresh(f.id); }} className="hidden rounded p-1 transition group-hover:inline-flex hover:bg-[var(--as-surface)]"><ArrowsClockwise className={`h-3 w-3 ${refreshingId === f.id ? "animate-spin" : ""}`} weight="bold" /></button>
                  <button type="button" onClick={(e) => { e.stopPropagation(); store.deleteRssFeed(f.id); if (selectedFeedId === f.id) setSelectedFeedId("all"); }} className="hidden rounded p-1 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3 w-3" /></button>
                  {unread > 0 && <span className="tabular-nums text-[11px] font-semibold">{unread}</span>}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      <section className="as-card flex min-w-0 flex-1 flex-col rounded-2xl p-5">
        <div className="mb-4 flex flex-wrap items-center justify-between gap-3 border-b pb-3.5" style={{ borderColor: "var(--as-border)" }}>
          <div className="flex items-center gap-2">
            <h3 className="text-sm font-semibold">{selectedFeedId === "all" ? (isZh ? "全部订阅文章" : "All Feed Articles") : feeds.find((f) => f.id === selectedFeedId)?.title}</h3>
            <span className="tabular-nums rounded-full px-2 py-0.5 text-[11px]" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-muted)" }}>{articles.length}</span>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {notice && <span className="rounded-lg px-2.5 py-1 text-xs font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>{notice}</span>}
            <div className="relative">
              <MagnifyingGlass className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
              <input data-testid="rss-search-input" value={searchQuery} onChange={(e) => setSearchQuery(e.target.value)} placeholder={isZh ? "搜索标题或摘要..." : "Search articles..."} className="as-input w-44 rounded-xl py-1.5 pr-7 pl-8 text-xs sm:w-52" />
              {searchQuery && <button type="button" onClick={() => setSearchQuery("")} className="absolute top-1.5 right-1.5 rounded p-0.5" style={{ color: "var(--as-ink-muted)" }}><X className="h-3 w-3" /></button>}
            </div>
            <input ref={opmlInputRef} type="file" accept=".opml,.xml,.json,.txt" onChange={handleImportOpml} className="hidden" />
            <button type="button" data-testid="rss-mark-all-read-btn" disabled={!scopeUnread} onClick={handleMarkAllRead} className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium disabled:opacity-45"><Checks className="h-3.5 w-3.5" weight="bold" /><span>{isZh ? "全部标为已读" : "Mark All Read"}</span></button>
            <button type="button" disabled={refreshingAll} onClick={() => void handleRefreshAll()} className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-xs font-medium disabled:opacity-50"><ArrowsClockwise className={`h-3 w-3 ${refreshingAll ? "animate-spin" : ""}`} weight="bold" /><span>{isZh ? "全部刷新" : "Refresh All"}</span></button>
            <label className="flex cursor-pointer items-center gap-1.5 text-xs"><input type="checkbox" checked={unreadOnly} onChange={(e) => setUnreadOnly(e.target.checked)} className="accent-[var(--as-accent)]" /><span>{isZh ? "仅看未读" : "Unread only"}</span></label>
            <MoreMenu testId="rss-more-menu" title={isZh ? "更多操作" : "More"} items={[{ id: "import-opml", label: isZh ? "导入订阅源 (OPML / 链接)" : "Import OPML / URLs", icon: UploadSimple, onClick: () => opmlInputRef.current?.click() }, { id: "export-opml", label: isZh ? "导出订阅源 (OPML)" : "Export OPML", icon: DownloadSimple, onClick: handleExportOpml }]} />
          </div>
        </div>

        <div className="flex-1 space-y-3 overflow-y-auto pr-1">
          {articles.length === 0 ? (
            <div className="flex flex-col items-center justify-center gap-3 py-16 text-center text-xs" style={{ color: "var(--as-ink-muted)" }}>
              <span>{searchQuery.trim() ? (isZh ? "没有找到匹配的文章" : "No matching articles") : (isZh ? "还没有拉取文章，点击下方刷新即可获取最新内容" : "No articles loaded yet")}</span>
              {!searchQuery.trim() && (
                <button type="button" disabled={refreshingAll || refreshingId !== null} onClick={() => (selectedFeedId === "all" ? void handleRefreshAll() : void handleRefresh(selectedFeedId))} className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-50">
                  <ArrowsClockwise className={`h-3.5 w-3.5 ${refreshingAll || refreshingId !== null ? "animate-spin" : ""}`} weight="bold" />
                  <span>{selectedFeedId === "all" ? (isZh ? "全部刷新" : "Refresh All") : (isZh ? "立即刷新该源" : "Refresh Feed")}</span>
                </button>
              )}
            </div>
          ) : articles.map(({ feedId, feedTitle, article }) => {
            const addedTask = taskAddedIds.has(article.id);
            return (
              <article key={`${feedId}-${article.id}`} className="rounded-2xl border p-4 transition hover:border-[var(--as-border-strong)]" style={{ borderColor: "var(--as-border)", backgroundColor: article.read ? "var(--as-surface-subtle)" : "var(--as-surface)" }}>
                <div className="flex flex-wrap items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2 text-[11px]">
                      {!article.read && <span className="h-2 w-2 rounded-full" style={{ backgroundColor: "var(--as-warm)" }} />}
                      <span className="font-medium" style={{ color: "var(--as-accent)" }}>{feedTitle}</span>
                      <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>{article.pubDate}</span>
                    </div>
                    <h4 className="mt-1 text-sm font-semibold">{article.title}</h4>
                  </div>
                  <a href={article.link} target="_blank" rel="noreferrer" onClick={() => store.markRssArticleRead(feedId, article.id)} className="as-btn-ghost inline-flex shrink-0 items-center gap-1 rounded-lg px-2.5 py-1 text-xs"><ArrowSquareOut className="h-3 w-3" weight="bold" /><span>{isZh ? "原文" : "Open"}</span></a>
                </div>
                <p className="mt-2 text-xs leading-relaxed" style={{ color: "var(--as-ink-secondary)" }}>{article.summary}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  {article.savedNoteId ? (
                    <button type="button" onClick={() => onOpenNote(article.savedNoteId!)} className="inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium" style={{ backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" }}><Notebook className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? "已存笔记 · 点击打开" : "Saved · Open Note"}</span></button>
                  ) : (
                    <button type="button" data-testid={`rss-save-note-${article.id}`} onClick={() => { store.saveRssArticleToNote(feedId, article); flash(isZh ? "已存为笔记" : "Saved to Notes"); }} className="as-btn-primary inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium"><BookmarkSimple className="h-3.5 w-3.5" weight="duotone" /><span>{isZh ? "存为笔记" : "Save Note"}</span></button>
                  )}
                  <button type="button" disabled={addedTask} onClick={() => handleAddToTask(feedId, article)} className="as-btn-ghost inline-flex items-center gap-1.5 rounded-xl px-3 py-1.5 text-xs font-medium disabled:opacity-60">
                    {addedTask ? <><Check className="h-3.5 w-3.5" /><span>{isZh ? "已加待办" : "Saved"}</span></> : <><ListPlus className="h-3.5 w-3.5" /><span>{isZh ? "稍后读" : "Read Later"}</span></>}
                  </button>
                </div>
              </article>
            );
          })}
        </div>
      </section>
    </div>
  );
}
