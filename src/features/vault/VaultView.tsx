import { useMemo, useRef, useState } from "react";
import {
  Check,
  Copy,
  Download,
  ExternalLink,
  Globe,
  MessageSquareText,
  Pencil,
  Plus,
  Search,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS } from "@shared/api/seed";
import { MoreMenu } from "@shared/components/MoreMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { BookmarkItem, PromptSnippet } from "@shared/types/workspace";

interface VaultViewProps {
  store: WorkspaceStore;
}

type VaultTab = "bookmarks" | "prompts";

function extractVariables(content: string): string[] {
  const matches = content.matchAll(/\{\{([^{}]+)\}\}/g);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const m of matches) {
    const key = m[1].trim();
    if (key && !seen.has(key)) {
      seen.add(key);
      out.push(key);
    }
  }
  return out;
}

function getHostname(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return url.replace(/^https?:\/\//, "").split("/")[0];
  }
}

async function copyToClipboard(text: string): Promise<void> {
  try {
    await navigator.clipboard.writeText(text);
  } catch {
    const ta = document.createElement("textarea");
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand("copy");
    document.body.removeChild(ta);
  }
}

function parseBookmarksFile(
  raw: string
): { title: string; url: string; category?: string }[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.bookmarks)
          ? parsed.bookmarks
          : [];
      return list
        .filter((x: Record<string, unknown>) => typeof x?.url === "string")
        .map((x: Record<string, unknown>) => ({
          title: String(x.title ?? ""),
          url: String(x.url),
          category: typeof x.category === "string" ? x.category : "导入",
        }));
    } catch {
      // fall through
    }
  }

  // Standard Chrome / Edge / Firefox / Safari exported Netscape Bookmarks HTML
  const results: { title: string; url: string; category?: string }[] = [];
  const doc = new DOMParser().parseFromString(raw, "text/html");
  const links = doc.querySelectorAll("a[href]");
  if (links.length > 0) {
    links.forEach((a) => {
      const href = a.getAttribute("href") ?? "";
      if (/^https?:\/\//i.test(href)) {
        results.push({
          title: (a.textContent ?? "").trim() || getHostname(href),
          url: href,
          category: "浏览器书签",
        });
      }
    });
    return results;
  }

  // Plain text line-by-line URLs
  for (const line of raw.split(/\r?\n/)) {
    const l = line.trim();
    const m = l.match(/(https?:\/\/\S+)/i);
    if (m) {
      results.push({ title: getHostname(m[1]), url: m[1], category: "导入" });
    }
  }
  return results;
}

function parsePromptsFile(
  raw: string,
  fileName: string
): { title: string; content: string; category?: string }[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed)
        ? parsed
        : Array.isArray(parsed.prompts)
          ? parsed.prompts
          : [];
      return list
        .filter((x: Record<string, unknown>) => typeof x?.content === "string")
        .map((x: Record<string, unknown>) => ({
          title: String(x.title ?? ""),
          content: String(x.content),
          category: typeof x.category === "string" ? x.category : "导入",
        }));
    } catch {
      // fall through
    }
  }

  // Markdown sections split by ## Heading or ---
  if (trimmed.includes("\n## ") || trimmed.startsWith("## ")) {
    const sections = trimmed.split(/^##\s+/m).filter((s) => s.trim());
    return sections.map((sec) => {
      const [firstLine, ...rest] = sec.split(/\r?\n/);
      return {
        title: firstLine.trim(),
        content: rest.join("\n").trim() || firstLine.trim(),
        category: "导入",
      };
    });
  }

  return [
    {
      title: fileName.replace(/\.(md|txt|json)$/i, ""),
      content: trimmed,
      category: "导入",
    },
  ];
}

export function VaultView({ store }: VaultViewProps) {
  const { workspace, locale } = store;
  const isZh = locale === "zh-CN";
  const bookmarks = workspace.bookmarks ?? DEFAULT_BOOKMARKS;
  const prompts = workspace.prompts ?? DEFAULT_PROMPTS;

  const [tab, setTab] = useState<VaultTab>("bookmarks");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState<string>("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedBmId, setCopiedBmId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failedFavicons, setFailedFavicons] = useState<Set<string>>(() => new Set());

  // Add/edit bookmark states
  const [showAddBookmark, setShowAddBookmark] = useState(false);
  const [bmTitle, setBmTitle] = useState("");
  const [bmUrl, setBmUrl] = useState("");
  const [bmCat, setBmCat] = useState("常用");
  const [editingBookmark, setEditingBookmark] = useState<BookmarkItem | null>(null);
  const [editBmTitle, setEditBmTitle] = useState("");
  const [editBmUrl, setEditBmUrl] = useState("");
  const [editBmCat, setEditBmCat] = useState("");

  // Add/edit prompt states
  const [editingPrompt, setEditingPrompt] = useState<PromptSnippet | null>(null);
  const [showAddPrompt, setShowAddPrompt] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prContent, setPrContent] = useState("");
  const [prCat, setPrCat] = useState("常用");

  // Variable fill modal
  const [varPrompt, setVarPrompt] = useState<PromptSnippet | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const flash = (msg: string) => {
    setNotice(msg);
    window.setTimeout(() => setNotice(null), 2600);
  };

  const categoryCounts = useMemo(() => {
    const list = tab === "bookmarks" ? bookmarks : prompts;
    const map = new Map<string, number>();
    for (const item of list) {
      if (!item.category) continue;
      map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    return Array.from(map.entries()).map(([name, count]) => ({ name, count }));
  }, [tab, bookmarks, prompts]);

  const totalTabCount = tab === "bookmarks" ? bookmarks.length : prompts.length;

  const filteredBookmarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bookmarks]
      .filter((b) => {
        if (category !== "all" && b.category !== category) return false;
        if (!q) return true;
        return (
          b.title.toLowerCase().includes(q) ||
          b.url.toLowerCase().includes(q) ||
          b.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [bookmarks, search, category]);

  const filteredPrompts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...prompts]
      .filter((p) => {
        if (category !== "all" && p.category !== category) return false;
        if (!q) return true;
        return (
          p.title.toLowerCase().includes(q) ||
          p.content.toLowerCase().includes(q) ||
          p.category.toLowerCase().includes(q)
        );
      })
      .sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return (b.usageCount ?? 0) - (a.usageCount ?? 0);
      });
  }, [prompts, search, category]);

  const copyText = async (prompt: PromptSnippet, text: string) => {
    await copyToClipboard(text);
    store.bumpPromptUsage(prompt.id);
    setCopiedId(prompt.id);
    flash(isZh ? `已复制「${prompt.title}」` : `Copied "${prompt.title}"`);
    window.setTimeout(() => {
      setCopiedId((cur) => (cur === prompt.id ? null : cur));
    }, 1800);
  };

  const handleCopyBookmarkUrl = async (bm: BookmarkItem) => {
    await copyToClipboard(bm.url);
    setCopiedBmId(bm.id);
    flash(isZh ? `已复制「${bm.title}」链接` : `Copied link for "${bm.title}"`);
    window.setTimeout(() => {
      setCopiedBmId((cur) => (cur === bm.id ? null : cur));
    }, 1800);
  };

  const handlePromptClick = (prompt: PromptSnippet) => {
    const vars = extractVariables(prompt.content);
    if (vars.length > 0) {
      const init: Record<string, string> = {};
      for (const v of vars) init[v] = "";
      setVarValues(init);
      setVarPrompt(prompt);
      return;
    }
    void copyText(prompt, prompt.content);
  };

  const handleCopyWithVars = () => {
    if (!varPrompt) return;
    let filled = varPrompt.content;
    for (const [k, v] of Object.entries(varValues)) {
      if (v.trim()) {
        filled = filled.replaceAll(`{{${k}}}`, v.trim());
      }
    }
    void copyText(varPrompt, filled);
    setVarPrompt(null);
  };

  const handleCreateBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bmUrl.trim()) return;
    store.addBookmark({
      title: bmTitle.trim(),
      url: bmUrl.trim(),
      category: bmCat.trim() || "常用",
      pinned: true,
    });
    setBmTitle("");
    setBmUrl("");
    setShowAddBookmark(false);
    flash(isZh ? "已收藏网站" : "Bookmark saved");
  };

  const openEditBookmark = (bm: BookmarkItem) => {
    setEditingBookmark(bm);
    setEditBmTitle(bm.title);
    setEditBmUrl(bm.url);
    setEditBmCat(bm.category);
  };

  const handleSaveBookmarkEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBookmark || !editBmUrl.trim()) return;
    const rawUrl = editBmUrl.trim();
    const normalizedUrl = /^https?:\/\//i.test(rawUrl) ? rawUrl : `https://${rawUrl}`;
    store.updateBookmark(editingBookmark.id, {
      title: editBmTitle.trim() || getHostname(normalizedUrl),
      url: normalizedUrl,
      category: editBmCat.trim() || "常用",
    });
    setEditingBookmark(null);
    flash(isZh ? "已更新网站信息" : "Bookmark updated");
  };

  const handleSavePrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!prContent.trim()) return;
    if (editingPrompt) {
      store.updatePrompt(editingPrompt.id, {
        title: prTitle.trim() || editingPrompt.title,
        content: prContent.trim(),
        category: prCat.trim() || "常用",
      });
      setEditingPrompt(null);
      flash(isZh ? "已更新提示语" : "Prompt updated");
    } else {
      store.addPrompt({
        title: prTitle.trim() || prContent.trim().slice(0, 16),
        content: prContent.trim(),
        category: prCat.trim() || "常用",
        pinned: true,
      });
      setShowAddPrompt(false);
      flash(isZh ? "已保存提示语" : "Prompt saved");
    }
    setPrTitle("");
    setPrContent("");
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      if (tab === "bookmarks") {
        const items = parseBookmarksFile(text);
        const count = store.importBookmarks(items);
        flash(
          count > 0
            ? isZh
              ? `已一键导入 ${count} 个网站书签`
              : `Imported ${count} bookmarks`
            : isZh
              ? "未发现新的可导入书签"
              : "No new bookmarks found"
        );
      } else {
        const items = parsePromptsFile(text, file.name);
        const count = store.importPrompts(items);
        flash(
          count > 0
            ? isZh
              ? `已一键导入 ${count} 条提示语`
              : `Imported ${count} prompts`
            : isZh
              ? "未发现可导入的提示语"
              : "No prompts found"
        );
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleExport = () => {
    const payload = tab === "bookmarks" ? bookmarks : prompts;
    const blob = new Blob([JSON.stringify(payload, null, 2)], {
      type: "application/json;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download =
      tab === "bookmarks" ? "all-set-bookmarks.json" : "all-set-prompts.json";
    a.click();
    URL.revokeObjectURL(url);
  };

  return (
    <div className="mx-auto max-w-[1280px] space-y-4">
      {/* Top Toolbar + Horizontal Category Capsules */}
      <div className="as-sheet space-y-3 rounded-2xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {/* Segmented Switch */}
            <div
              className="flex rounded-xl p-1 text-xs"
              style={{ backgroundColor: "var(--as-surface-subtle)" }}
            >
              <button
                type="button"
                data-testid="vault-tab-bookmarks"
                onClick={() => {
                  setTab("bookmarks");
                  setCategory("all");
                }}
                style={
                  tab === "bookmarks"
                    ? {
                        backgroundColor: "var(--as-surface)",
                        color: "var(--as-ink)",
                      }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium shadow-2xs transition"
              >
                <Globe className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{isZh ? "常用网站" : "Bookmarks"}</span>
                <span className="tabular-nums opacity-60">{bookmarks.length}</span>
              </button>
              <button
                type="button"
                data-testid="vault-tab-prompts"
                onClick={() => {
                  setTab("prompts");
                  setCategory("all");
                }}
                style={
                  tab === "prompts"
                    ? {
                        backgroundColor: "var(--as-surface)",
                        color: "var(--as-ink)",
                      }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium shadow-2xs transition"
              >
                <MessageSquareText className="h-3.5 w-3.5" strokeWidth={1.75} />
                <span>{isZh ? "常用提示语" : "Prompts"}</span>
                <span className="tabular-nums opacity-60">{prompts.length}</span>
              </button>
            </div>

            <div className="relative">
              <Search
                className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
                style={{ color: "var(--as-ink-muted)" }}
              />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  tab === "bookmarks"
                    ? isZh
                      ? "搜索网站..."
                      : "Search bookmarks..."
                    : isZh
                      ? "搜索提示语..."
                      : "Search prompts..."
                }
                className="as-input w-48 rounded-xl py-1.5 pr-7 pl-8 text-xs"
              />
              {search && (
                <button
                  type="button"
                  onClick={() => setSearch("")}
                  className="absolute top-1.5 right-1.5 rounded p-0.5 hover:bg-[var(--as-surface-subtle)]"
                  style={{ color: "var(--as-ink-muted)" }}
                >
                  <X className="h-3 w-3" />
                </button>
              )}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {notice && (
              <span
                className="rounded-lg px-2.5 py-1 text-xs font-medium"
                style={{
                  backgroundColor: "var(--as-accent-soft)",
                  color: "var(--as-accent)",
                }}
              >
                {notice}
              </span>
            )}

            <input
              ref={importInputRef}
              type="file"
              accept={
                tab === "bookmarks"
                  ? ".html,.htm,.json,.txt"
                  : ".json,.md,.markdown,.txt"
              }
              onChange={handleImportFile}
              className="hidden"
            />

            <button
              type="button"
              data-testid="vault-add-btn"
              onClick={() => {
                if (tab === "bookmarks") {
                  setShowAddBookmark((v) => !v);
                } else {
                  setEditingPrompt(null);
                  setPrTitle("");
                  setPrContent("");
                  setPrCat(category !== "all" ? category : "常用");
                  setShowAddPrompt(true);
                }
              }}
              className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {tab === "bookmarks"
                  ? isZh
                    ? "收藏网站"
                    : "Add Site"
                  : isZh
                    ? "新建提示语"
                    : "New Prompt"}
              </span>
            </button>

            <MoreMenu
              testId="vault-more-menu"
              title={isZh ? "更多操作" : "More"}
              items={[
                {
                  id: "vault-import",
                  label:
                    tab === "bookmarks"
                      ? isZh
                        ? "导入浏览器书签 (HTML / JSON)"
                        : "Import Bookmarks"
                      : isZh
                        ? "导入提示语 (JSON / MD)"
                        : "Import Prompts",
                  icon: Upload,
                  onClick: () => importInputRef.current?.click(),
                },
                {
                  id: "vault-export",
                  label:
                    tab === "bookmarks"
                      ? isZh
                        ? "导出书签 (JSON)"
                        : "Export Bookmarks"
                      : isZh
                        ? "导出提示语 (JSON)"
                        : "Export Prompts",
                  icon: Download,
                  onClick: handleExport,
                },
              ]}
            />
          </div>
        </div>

        {/* 一键横向分类胶囊栏（全部 + 各分类 + 计数） */}
        <div
          className="flex items-center gap-1.5 overflow-x-auto border-t pt-2.5"
          style={{ borderColor: "var(--as-hairline)" }}
          role="tablist"
          aria-label={isZh ? "分类筛选" : "Filter by category"}
        >
          <button
            type="button"
            role="tab"
            aria-selected={category === "all"}
            data-testid="vault-category-all"
            onClick={() => setCategory("all")}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition"
            style={
              category === "all"
                ? {
                    backgroundColor: "var(--as-accent-soft)",
                    borderColor: "var(--as-accent-border)",
                    color: "var(--as-accent)",
                  }
                : {
                    backgroundColor: "transparent",
                    borderColor: "var(--as-hairline)",
                    color: "var(--as-ink-secondary)",
                  }
            }
          >
            <span>{isZh ? "全部" : "All"}</span>
            <span className="tabular-nums text-[11px] opacity-70">{totalTabCount}</span>
          </button>

          {categoryCounts.map((c) => {
            const active = category === c.name;
            return (
              <button
                key={c.name}
                type="button"
                role="tab"
                aria-selected={active}
                data-testid={`vault-category-${c.name}`}
                onClick={() => setCategory(active ? "all" : c.name)}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]"
                style={
                  active
                    ? {
                        backgroundColor: "var(--as-accent-soft)",
                        borderColor: "var(--as-accent-border)",
                        color: "var(--as-accent)",
                      }
                    : {
                        backgroundColor: "transparent",
                        borderColor: "var(--as-hairline)",
                        color: "var(--as-ink-secondary)",
                      }
                }
              >
                <span>{c.name}</span>
                <span className="tabular-nums text-[11px] opacity-70">{c.count}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Inline Add Bookmark Bar */}
      {tab === "bookmarks" && showAddBookmark && (
        <form
          onSubmit={handleCreateBookmark}
          className="as-sheet flex flex-wrap items-center gap-2.5 rounded-2xl p-4"
        >
          <input
            autoFocus
            value={bmUrl}
            onChange={(e) => setBmUrl(e.target.value)}
            placeholder={isZh ? "粘贴网址 (https://...)" : "Paste URL (https://...)"}
            className="as-input min-w-56 flex-1 rounded-xl px-3 py-1.5 text-xs"
          />
          <input
            value={bmTitle}
            onChange={(e) => setBmTitle(e.target.value)}
            placeholder={isZh ? "网站名称（可选）" : "Site name (optional)"}
            className="as-input w-40 rounded-xl px-3 py-1.5 text-xs"
          />
          <input
            value={bmCat}
            onChange={(e) => setBmCat(e.target.value)}
            placeholder={isZh ? "分类" : "Category"}
            className="as-input w-28 rounded-xl px-3 py-1.5 text-xs"
          />
          <button
            type="submit"
            className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium"
          >
            {isZh ? "保存" : "Save"}
          </button>
          <button
            type="button"
            onClick={() => setShowAddBookmark(false)}
            className="as-icon-btn rounded-lg p-1.5"
          >
            <X className="h-3.5 w-3.5" />
          </button>
        </form>
      )}

      {/* Bookmarks Grid */}
      {tab === "bookmarks" && (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredBookmarks.map((bm) => {
            const host = getHostname(bm.url);
            const showFallback = failedFavicons.has(bm.id);
            const justCopied = copiedBmId === bm.id;
            return (
              <div
                key={bm.id}
                onClick={() => window.open(bm.url, "_blank", "noopener,noreferrer")}
                className="as-sheet group flex cursor-pointer items-center justify-between gap-3 rounded-2xl p-4 transition hover:border-[var(--as-border-strong)]"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div
                    className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-sm font-semibold"
                    style={{
                      backgroundColor: "var(--as-surface-subtle)",
                      borderColor: "var(--as-hairline)",
                      color: "var(--as-accent)",
                    }}
                  >
                    {showFallback ? (
                      bm.title.slice(0, 1).toUpperCase()
                    ) : (
                      <img
                        src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`}
                        alt=""
                        className="h-5 w-5"
                        onError={() =>
                          setFailedFavicons((prev) => new Set(prev).add(bm.id))
                        }
                      />
                    )}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5">
                      <span className="truncate text-[13.5px] font-semibold">
                        {bm.title}
                      </span>
                      <ExternalLink
                        className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-60"
                        strokeWidth={1.8}
                      />
                    </div>
                    <div
                      className="mt-0.5 flex items-center gap-2 text-[11px]"
                      style={{ color: "var(--as-ink-muted)" }}
                    >
                      <span className="truncate">{host}</span>
                      <span>·</span>
                      <span className="shrink-0">{bm.category}</span>
                    </div>
                  </div>
                </div>

                <div
                  className="flex shrink-0 items-center gap-0.5"
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    data-testid={`bookmark-copy-${bm.id}`}
                    title={isZh ? "复制链接" : "Copy link"}
                    onClick={() => void handleCopyBookmarkUrl(bm)}
                    className={`rounded-lg p-1.5 transition hover:bg-[var(--as-nav-hover-bg)] ${
                      justCopied ? "opacity-100" : "opacity-0 group-hover:opacity-100"
                    }`}
                    style={{
                      color: justCopied ? "var(--as-sage)" : "var(--as-ink-muted)",
                    }}
                  >
                    {justCopied ? (
                      <Check className="h-3.5 w-3.5" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" />
                    )}
                  </button>
                  <button
                    type="button"
                    data-testid={`bookmark-edit-${bm.id}`}
                    title={isZh ? "编辑网站" : "Edit bookmark"}
                    onClick={() => openEditBookmark(bm)}
                    className="rounded-lg p-1.5 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--as-nav-hover-bg)]"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    <Pencil className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    title={isZh ? "置顶到快捷框" : "Pin"}
                    onClick={() =>
                      store.updateBookmark(bm.id, { pinned: !bm.pinned })
                    }
                    className={`rounded-lg p-1.5 transition ${
                      bm.pinned
                        ? "opacity-100"
                        : "opacity-0 group-hover:opacity-100 hover:bg-[var(--as-nav-hover-bg)]"
                    }`}
                    style={{
                      color: bm.pinned ? "var(--as-ochre)" : "var(--as-ink-muted)",
                    }}
                  >
                    <Star
                      className="h-3.5 w-3.5"
                      fill={bm.pinned ? "currentColor" : "none"}
                    />
                  </button>
                  <button
                    type="button"
                    title={isZh ? "删除" : "Delete"}
                    onClick={() => store.deleteBookmark(bm.id)}
                    className="rounded-lg p-1.5 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--as-warm-soft)]"
                    style={{ color: "var(--as-warm)" }}
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Prompts Grid */}
      {tab === "prompts" && (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredPrompts.map((pr) => {
            const vars = extractVariables(pr.content);
            const copied = copiedId === pr.id;
            return (
              <div
                key={pr.id}
                data-testid={`prompt-card-${pr.id}`}
                onClick={() => handlePromptClick(pr)}
                className="as-sheet group flex cursor-pointer flex-col justify-between rounded-2xl p-4 transition hover:border-[var(--as-border-strong)]"
              >
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <h4 className="truncate text-[13.5px] font-semibold">
                        {pr.title}
                      </h4>
                      <span
                        className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
                        style={{
                          backgroundColor: "var(--as-surface-subtle)",
                          color: "var(--as-ink-secondary)",
                        }}
                      >
                        {pr.category}
                      </span>
                      {vars.length > 0 && (
                        <span
                          className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium"
                          style={{
                            backgroundColor: "var(--as-accent-soft)",
                            color: "var(--as-accent)",
                          }}
                        >
                          {`{{${vars[0]}}}`}
                        </span>
                      )}
                    </div>

                    <div
                      className="flex shrink-0 items-center gap-1"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() =>
                          store.updatePrompt(pr.id, { pinned: !pr.pinned })
                        }
                        className={`rounded-lg p-1 transition ${
                          pr.pinned
                            ? "opacity-100"
                            : "opacity-0 group-hover:opacity-100"
                        }`}
                        style={{
                          color: pr.pinned
                            ? "var(--as-ochre)"
                            : "var(--as-ink-muted)",
                        }}
                      >
                        <Star
                          className="h-3.5 w-3.5"
                          fill={pr.pinned ? "currentColor" : "none"}
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setEditingPrompt(pr);
                          setPrTitle(pr.title);
                          setPrContent(pr.content);
                          setPrCat(pr.category);
                          setShowAddPrompt(true);
                        }}
                        className="rounded-lg p-1 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--as-nav-hover-bg)]"
                        style={{ color: "var(--as-ink-muted)" }}
                      >
                        <Pencil className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => store.deletePrompt(pr.id)}
                        className="rounded-lg p-1 opacity-0 transition group-hover:opacity-100 hover:bg-[var(--as-warm-soft)]"
                        style={{ color: "var(--as-warm)" }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  </div>

                  <p
                    className="mt-2 line-clamp-2 text-xs leading-relaxed"
                    style={{ color: "var(--as-ink-secondary)" }}
                  >
                    {pr.content}
                  </p>
                </div>

                <div className="mt-3 flex items-center justify-between text-[11px]">
                  <span
                    className="tabular-nums"
                    style={{ color: "var(--as-ink-muted)" }}
                  >
                    {(pr.usageCount ?? 0) > 0
                      ? isZh
                        ? `已用 ${pr.usageCount} 次`
                        : `Used ${pr.usageCount}×`
                      : isZh
                        ? "点击卡片即复制"
                        : "Click card to copy"}
                  </span>
                  <span
                    className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-medium transition"
                    style={
                      copied
                        ? {
                            backgroundColor: "var(--as-sage-soft)",
                            color: "var(--as-sage)",
                          }
                        : {
                            backgroundColor: "var(--as-nav-active-bg)",
                            color: "var(--as-ink-secondary)",
                          }
                    }
                  >
                    {copied ? (
                      <>
                        <Check className="h-3 w-3" />
                        <span>{isZh ? "已复制" : "Copied"}</span>
                      </>
                    ) : (
                      <>
                        <Copy className="h-3 w-3" />
                        <span>{isZh ? "复制" : "Copy"}</span>
                      </>
                    )}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Edit Bookmark Modal */}
      {editingBookmark && (
        <div
          onClick={() => setEditingBookmark(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSaveBookmarkEdit}
            className="as-sheet w-full max-w-md space-y-3 rounded-2xl p-5"
            style={{ boxShadow: "var(--as-shadow-float)" }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {isZh ? "编辑常用网站" : "Edit Bookmark"}
              </h3>
              <button
                type="button"
                onClick={() => setEditingBookmark(null)}
                className="as-icon-btn rounded-lg p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2.5 text-xs">
              <label className="block space-y-1">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "网站名称" : "Title"}
                </span>
                <input
                  autoFocus
                  data-testid="edit-bookmark-title"
                  value={editBmTitle}
                  onChange={(e) => setEditBmTitle(e.target.value)}
                  placeholder={isZh ? "网站名称" : "Site title"}
                  className="as-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "网址" : "URL"}
                </span>
                <input
                  required
                  data-testid="edit-bookmark-url"
                  value={editBmUrl}
                  onChange={(e) => setEditBmUrl(e.target.value)}
                  placeholder="https://..."
                  className="as-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
              <label className="block space-y-1">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "分类" : "Category"}
                </span>
                <input
                  data-testid="edit-bookmark-category"
                  value={editBmCat}
                  onChange={(e) => setEditBmCat(e.target.value)}
                  placeholder={isZh ? "分类" : "Category"}
                  className="as-input w-full rounded-xl px-3 py-2 text-xs"
                />
              </label>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditingBookmark(null)}
                className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="submit"
                data-testid="edit-bookmark-save"
                className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium"
              >
                {isZh ? "保存" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Create / Edit Prompt Modal */}
      {showAddPrompt && (
        <div
          onClick={() => setShowAddPrompt(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={handleSavePrompt}
            className="as-sheet w-full max-w-lg space-y-3 rounded-2xl p-5"
            style={{ boxShadow: "var(--as-shadow-float)" }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {editingPrompt
                  ? isZh
                    ? "编辑提示语"
                    : "Edit Prompt"
                  : isZh
                    ? "新建常用提示语"
                    : "New Prompt"}
              </h3>
              <button
                type="button"
                onClick={() => setShowAddPrompt(false)}
                className="as-icon-btn rounded-lg p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <input
                autoFocus
                value={prTitle}
                onChange={(e) => setPrTitle(e.target.value)}
                placeholder={isZh ? "标题" : "Title"}
                className="as-input col-span-2 rounded-xl px-3 py-2 text-xs"
              />
              <input
                value={prCat}
                onChange={(e) => setPrCat(e.target.value)}
                placeholder={isZh ? "分类" : "Category"}
                className="as-input rounded-xl px-3 py-2 text-xs"
              />
            </div>
            <textarea
              rows={5}
              value={prContent}
              onChange={(e) => setPrContent(e.target.value)}
              placeholder={
                isZh
                  ? "输入提示语正文（可用 {{主题}} 作为快速填词占位符）..."
                  : "Enter prompt text (use {{topic}} for quick variables)..."
              }
              className="as-input w-full resize-none rounded-xl p-3 text-xs leading-relaxed"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowAddPrompt(false)}
                className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs"
              >
                {isZh ? "取消" : "Cancel"}
              </button>
              <button
                type="submit"
                className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium"
              >
                {isZh ? "保存" : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Quick Variable Fill Modal */}
      {varPrompt && (
        <div
          onClick={() => setVarPrompt(null)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/35 p-4 backdrop-blur-[1px]"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="as-sheet w-full max-w-md space-y-3 rounded-2xl p-5"
            style={{ boxShadow: "var(--as-shadow-float)" }}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">{varPrompt.title}</h3>
              <button
                type="button"
                onClick={() => setVarPrompt(null)}
                className="as-icon-btn rounded-lg p-1"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-2">
              {Object.keys(varValues).map((key) => (
                <input
                  key={key}
                  autoFocus
                  value={varValues[key]}
                  onChange={(e) =>
                    setVarValues((prev) => ({ ...prev, [key]: e.target.value }))
                  }
                  onKeyDown={(e) => e.key === "Enter" && handleCopyWithVars()}
                  placeholder={isZh ? `填入「${key}」...` : `Fill ${key}...`}
                  className="as-input w-full rounded-xl px-3 py-2 text-xs"
                />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => {
                  void copyText(varPrompt, varPrompt.content);
                  setVarPrompt(null);
                }}
                className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs"
              >
                {isZh ? "复制原文" : "Copy Raw"}
              </button>
              <button
                type="button"
                onClick={handleCopyWithVars}
                className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium"
              >
                {isZh ? "填入并复制" : "Fill & Copy"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
