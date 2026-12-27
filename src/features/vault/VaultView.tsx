import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowSquareOut, Broadcast, ChatText, Check, Copy, DownloadSimple, Globe, HardDrives,
  MagnifyingGlass, PencilSimple, PlugsConnected, Plus, Star, Terminal, Trash, UploadSimple, X,
} from "@phosphor-icons/react";
import { RssView } from "@features/rss/RssView";
import { DEFAULT_BOOKMARKS, DEFAULT_PROMPTS, DEFAULT_RSS_FEEDS, DEFAULT_SAVED_TOOLS } from "@shared/api/seed";
import { MoreMenu } from "@shared/components/MoreMenu";
import { ModalShell, pillStyle, SegmentGroup } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { BookmarkItem, PromptSnippet, SavedToolItem, SavedToolKind } from "@shared/types/workspace";
import { createId } from "@shared/utils/date";

export type VaultTab = "bookmarks" | "prompts" | "mcp" | "skill" | "rss";

interface VaultViewProps {
  store: WorkspaceStore;
  initialTab?: VaultTab;
  onTabChange?: (tab: VaultTab) => void;
  onOpenNote: (noteId: string) => void;
}

const extractVariables = (content: string) => [...new Set([...content.matchAll(/\{\{([^{}]+)\}\}/g)].map((m) => m[1].trim()).filter(Boolean))];
const getHostname = (url: string) => { try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return url.replace(/^https?:\/\//, "").split("/")[0]; } };

async function copyToClipboard(text: string): Promise<void> {
  try { await navigator.clipboard.writeText(text); } catch {
    const ta = document.createElement("textarea");
    ta.value = text; document.body.appendChild(ta); ta.select(); document.execCommand("copy"); document.body.removeChild(ta);
  }
}

function formatToolCopyPayload(item: SavedToolItem): string {
  const cmd = item.command.trim();
  if (item.kind === "skill") return cmd || item.description;
  const slug = item.name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "mcp-server";
  if (/^https?:\/\//i.test(cmd)) {
    return JSON.stringify({ mcpServers: { [slug]: { url: cmd } } }, null, 2);
  }
  const parts = cmd.split(/\s+/).filter(Boolean);
  if (parts.length === 0) return cmd;
  return JSON.stringify({ mcpServers: { [slug]: { command: parts[0], args: parts.slice(1) } } }, null, 2);
}

function parseBookmarksFile(raw: string): { title: string; url: string; category?: string }[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.bookmarks) ? parsed.bookmarks : [];
      return list.filter((x: Record<string, unknown>) => typeof x?.url === "string").map((x: Record<string, unknown>) => ({ title: String(x.title ?? ""), url: String(x.url), category: typeof x.category === "string" ? x.category : "导入" }));
    } catch { /* fall through */ }
  }
  const links = new DOMParser().parseFromString(raw, "text/html").querySelectorAll("a[href]");
  if (links.length > 0) {
    return Array.from(links)
      .map((a) => ({ href: a.getAttribute("href") ?? "", text: (a.textContent ?? "").trim() }))
      .filter((x) => /^https?:\/\//i.test(x.href))
      .map((x) => ({ title: x.text || getHostname(x.href), url: x.href, category: "浏览器书签" }));
  }
  return raw.split(/\r?\n/).flatMap((line) => {
    const m = line.trim().match(/(https?:\/\/\S+)/i);
    return m ? [{ title: getHostname(m[1]), url: m[1], category: "导入" }] : [];
  });
}

function parsePromptsFile(raw: string, fileName: string): { title: string; content: string; category?: string }[] {
  const trimmed = raw.trim();
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.prompts) ? parsed.prompts : [];
      return list.filter((x: Record<string, unknown>) => typeof x?.content === "string").map((x: Record<string, unknown>) => ({ title: String(x.title ?? ""), content: String(x.content), category: typeof x.category === "string" ? x.category : "导入" }));
    } catch { /* fall through */ }
  }
  if (trimmed.includes("\n## ") || trimmed.startsWith("## ")) {
    return trimmed.split(/^##\s+/m).filter((s) => s.trim()).map((sec) => {
      const [first, ...rest] = sec.split(/\r?\n/);
      return { title: first.trim(), content: rest.join("\n").trim() || first.trim(), category: "导入" };
    });
  }
  return [{ title: fileName.replace(/\.(md|txt|json)$/i, ""), content: trimmed, category: "导入" }];
}

function parseMcpFile(raw: string): { kind: SavedToolKind; name: string; description?: string; command: string; url?: string; category?: string }[] {
  const trimmed = raw.trim();
  if (!trimmed.startsWith("[") && !trimmed.startsWith("{")) return [];
  try {
    const parsed = JSON.parse(trimmed);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed) && parsed.mcpServers && typeof parsed.mcpServers === "object") {
      return Object.entries(parsed.mcpServers as Record<string, { command?: string; args?: string[]; url?: string; description?: string }>).map(([name, cfg]) => ({
        kind: "mcp" as const,
        name,
        description: cfg.description ?? "",
        command: cfg.url ?? [cfg.command ?? "", ...(cfg.args ?? [])].join(" ").trim(),
        category: "MCP",
      }));
    }
    const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.savedTools) ? parsed.savedTools : [];
    return list
      .filter((x: Record<string, unknown>) => (typeof x?.name === "string" || typeof x?.command === "string") && x?.kind !== "skill")
      .map((x: Record<string, unknown>) => ({
        kind: "mcp" as const,
        name: String(x.name ?? ""),
        description: typeof x.description === "string" ? x.description : "",
        command: String(x.command ?? ""),
        url: typeof x.url === "string" ? x.url : undefined,
        category: typeof x.category === "string" ? x.category : "MCP",
      }));
  } catch {
    return [];
  }
}

function parseSkillFile(raw: string, fileName: string): { kind: SavedToolKind; name: string; description?: string; command: string; url?: string; category?: string }[] {
  const trimmed = raw.trim();
  if (!trimmed) return [];
  if (trimmed.startsWith("[") || trimmed.startsWith("{")) {
    try {
      const parsed = JSON.parse(trimmed);
      const list = Array.isArray(parsed) ? parsed : Array.isArray(parsed.savedTools) ? parsed.savedTools : [];
      const items = list
        .filter((x: Record<string, unknown>) => (typeof x?.name === "string" || typeof x?.command === "string") && x?.kind !== "mcp")
        .map((x: Record<string, unknown>) => ({
          kind: "skill" as const,
          name: String(x.name ?? ""),
          description: typeof x.description === "string" ? x.description : "",
          command: String(x.command ?? ""),
          url: typeof x.url === "string" ? x.url : undefined,
          category: typeof x.category === "string" ? x.category : "Skill",
        }));
      if (items.length > 0) return items;
    } catch { /* fall through to SKILL.md parsing */ }
  }
  const name = trimmed.match(/^name:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? fileName.replace(/\.(md|markdown|txt|json)$/i, "");
  const description = trimmed.match(/^description:\s*(.+)$/m)?.[1].trim().replace(/^["']|["']$/g, "") ?? "";
  return [{ kind: "skill", name, description, command: trimmed, category: "Skill" }];
}

export function VaultView({ store, initialTab, onTabChange, onOpenNote }: VaultViewProps) {
  const { workspace, settings, locale } = store;
  const isZh = locale === "zh-CN";
  const bookmarks = workspace.bookmarks ?? DEFAULT_BOOKMARKS;
  const prompts = workspace.prompts ?? DEFAULT_PROMPTS;
  const savedTools = workspace.savedTools ?? DEFAULT_SAVED_TOOLS;
  const rssFeeds = workspace.rssFeeds ?? DEFAULT_RSS_FEEDS;

  const [tab, setTab] = useState<VaultTab>(initialTab ?? "bookmarks");
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("all");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [copiedBmId, setCopiedBmId] = useState<string | null>(null);
  const [copiedToolId, setCopiedToolId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [failedFavicons, setFailedFavicons] = useState<Set<string>>(() => new Set());

  const [showAddBookmark, setShowAddBookmark] = useState(false);
  const [bmTitle, setBmTitle] = useState("");
  const [bmUrl, setBmUrl] = useState("");
  const [bmCat, setBmCat] = useState("常用");
  const [editingBookmark, setEditingBookmark] = useState<BookmarkItem | null>(null);
  const [editBmTitle, setEditBmTitle] = useState("");
  const [editBmUrl, setEditBmUrl] = useState("");
  const [editBmCat, setEditBmCat] = useState("");

  const [editingPrompt, setEditingPrompt] = useState<PromptSnippet | null>(null);
  const [showAddPrompt, setShowAddPrompt] = useState(false);
  const [prTitle, setPrTitle] = useState("");
  const [prContent, setPrContent] = useState("");
  const [prCat, setPrCat] = useState("常用");
  const [varPrompt, setVarPrompt] = useState<PromptSnippet | null>(null);
  const [varValues, setVarValues] = useState<Record<string, string>>({});

  const [showAddTool, setShowAddTool] = useState(false);
  const [editingTool, setEditingTool] = useState<SavedToolItem | null>(null);
  const [toolKind, setToolKind] = useState<SavedToolKind>("mcp");
  const [toolName, setToolName] = useState("");
  const [toolDesc, setToolDesc] = useState("");
  const [toolCmd, setToolCmd] = useState("");
  const [toolUrl, setToolUrl] = useState("");
  const [toolCat, setToolCat] = useState("开发");

  const importInputRef = useRef<HTMLInputElement | null>(null);
  const flash = (msg: string) => { setNotice(msg); window.setTimeout(() => setNotice(null), 2600); };

  useEffect(() => {
    if (initialTab) {
      setTab(initialTab);
      setCategory("all");
    }
  }, [initialTab]);

  const switchTab = (next: VaultTab) => {
    setTab(next);
    setCategory("all");
    setSearch("");
    onTabChange?.(next);
  };

  const mcpTools = useMemo(() => savedTools.filter((x) => x.kind === "mcp"), [savedTools]);
  const skillTools = useMemo(() => savedTools.filter((x) => x.kind === "skill"), [savedTools]);
  const unreadRssCount = useMemo(
    () => rssFeeds.reduce((sum, f) => sum + f.items.filter((i) => !i.read).length, 0),
    [rssFeeds]
  );

  const categoryCounts = useMemo(() => {
    if (tab === "rss") return [];
    const map = new Map<string, number>();
    const list =
      tab === "bookmarks"
        ? bookmarks
        : tab === "prompts"
          ? prompts
          : tab === "mcp"
            ? mcpTools
            : skillTools;
    for (const item of list) {
      if (item.category) map.set(item.category, (map.get(item.category) ?? 0) + 1);
    }
    return [...map.entries()].map(([name, count]) => ({ name, count }));
  }, [tab, bookmarks, prompts, mcpTools, skillTools]);

  const filteredBookmarks = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...bookmarks]
      .filter((b) => (category === "all" || b.category === category) && (!q || b.title.toLowerCase().includes(q) || b.url.toLowerCase().includes(q) || b.category.toLowerCase().includes(q)))
      .sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  }, [bookmarks, search, category]);

  const filteredPrompts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return [...prompts]
      .filter((p) => (category === "all" || p.category === category) && (!q || p.title.toLowerCase().includes(q) || p.content.toLowerCase().includes(q) || p.category.toLowerCase().includes(q)))
      .sort((a, b) => (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) || (b.usageCount ?? 0) - (a.usageCount ?? 0));
  }, [prompts, search, category]);

  const filteredTools = useMemo(() => {
    const source = tab === "skill" ? skillTools : mcpTools;
    const q = search.trim().toLowerCase();
    return [...source]
      .filter((s) => (category === "all" || s.category === category) && (!q || s.name.toLowerCase().includes(q) || s.description.toLowerCase().includes(q) || s.command.toLowerCase().includes(q) || s.category.toLowerCase().includes(q)))
      .sort((a, b) => (Number(Boolean(b.pinned)) - Number(Boolean(a.pinned))) || (b.usageCount ?? 0) - (a.usageCount ?? 0));
  }, [tab, mcpTools, skillTools, search, category]);

  const connectedToolKeys = useMemo(
    () => new Set(settings.mcpServers.flatMap((m) => [m.name.trim().toLowerCase(), m.command.trim().toLowerCase()].filter(Boolean))),
    [settings.mcpServers]
  );

  const copyPromptText = async (prompt: PromptSnippet, text: string) => {
    await copyToClipboard(text);
    store.bumpPromptUsage(prompt.id);
    setCopiedId(prompt.id);
    flash(isZh ? `已复制「${prompt.title}」` : `Copied "${prompt.title}"`);
    window.setTimeout(() => setCopiedId((cur) => (cur === prompt.id ? null : cur)), 1800);
  };

  const handleCopyBookmarkUrl = async (bm: BookmarkItem) => {
    await copyToClipboard(bm.url);
    setCopiedBmId(bm.id);
    flash(isZh ? `已复制「${bm.title}」链接` : `Copied link for "${bm.title}"`);
    window.setTimeout(() => setCopiedBmId((cur) => (cur === bm.id ? null : cur)), 1800);
  };

  const handleCopyTool = async (item: SavedToolItem) => {
    await copyToClipboard(formatToolCopyPayload(item));
    store.bumpSavedToolUsage(item.id);
    setCopiedToolId(item.id);
    flash(item.kind === "mcp" ? (isZh ? `已复制「${item.name}」MCP 配置` : `Copied MCP JSON for "${item.name}"`) : (isZh ? `已复制「${item.name}」内容` : `Copied "${item.name}"`));
    window.setTimeout(() => setCopiedToolId((cur) => (cur === item.id ? null : cur)), 1800);
  };

  const handleConnectTool = (item: SavedToolItem) => {
    const already = connectedToolKeys.has(item.name.trim().toLowerCase()) || (item.command.trim() && connectedToolKeys.has(item.command.trim().toLowerCase()));
    if (already) {
      flash(isZh ? `「${item.name}」已接入外部工具` : `"${item.name}" is already connected`);
      return;
    }
    store.updateSettings({
      mcpServers: [
        ...settings.mcpServers,
        {
          id: createId("ext"),
          name: item.name,
          kind: item.kind === "mcp" ? "mcp" : "cli_skill",
          command: item.command,
          description: item.description,
          permission: "readonly",
          enabled: true,
        },
      ],
    });
    store.bumpSavedToolUsage(item.id);
    flash(isZh ? `已接入「${item.name}」到设置 → AI 与工具` : `Connected "${item.name}" in Settings`);
  };

  const handlePromptClick = (prompt: PromptSnippet) => {
    const vars = extractVariables(prompt.content);
    if (vars.length > 0) {
      setVarValues(Object.fromEntries(vars.map((v) => [v, ""])));
      setVarPrompt(prompt);
    } else void copyPromptText(prompt, prompt.content);
  };

  const handleCopyWithVars = () => {
    if (!varPrompt) return;
    let filled = varPrompt.content;
    for (const [k, v] of Object.entries(varValues)) if (v.trim()) filled = filled.replaceAll(`{{${k}}}`, v.trim());
    void copyPromptText(varPrompt, filled);
    setVarPrompt(null);
  };

  const handleCreateBookmark = (e: React.FormEvent) => {
    e.preventDefault();
    if (!bmUrl.trim()) return;
    store.addBookmark({ title: bmTitle.trim(), url: bmUrl.trim(), category: bmCat.trim() || "常用", pinned: true });
    setBmTitle(""); setBmUrl(""); setShowAddBookmark(false);
    flash(isZh ? "已收藏网站" : "Bookmark saved");
  };

  const handleSaveBookmarkEdit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingBookmark || !editBmUrl.trim()) return;
    const raw = editBmUrl.trim();
    const url = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;
    store.updateBookmark(editingBookmark.id, { title: editBmTitle.trim() || getHostname(url), url, category: editBmCat.trim() || "常用" });
    setEditingBookmark(null);
    flash(isZh ? "已更新网站信息" : "Bookmark updated");
  };

  const handleSavePrompt = (e: React.FormEvent) => {
    e.preventDefault();
    if (!prContent.trim()) return;
    if (editingPrompt) {
      store.updatePrompt(editingPrompt.id, { title: prTitle.trim() || editingPrompt.title, content: prContent.trim(), category: prCat.trim() || "常用" });
      setEditingPrompt(null);
      flash(isZh ? "已更新提示语" : "Prompt updated");
    } else {
      store.addPrompt({ title: prTitle.trim() || prContent.trim().slice(0, 16), content: prContent.trim(), category: prCat.trim() || "常用", pinned: true });
      setShowAddPrompt(false);
      flash(isZh ? "已保存提示语" : "Prompt saved");
    }
    setPrTitle(""); setPrContent("");
  };

  const handleSaveTool = (e: React.FormEvent) => {
    e.preventDefault();
    if (!toolName.trim() && !toolCmd.trim()) return;
    const kindLabel = toolKind === "mcp" ? "MCP" : "Skill";
    if (editingTool) {
      store.updateSavedTool(editingTool.id, {
        kind: toolKind,
        name: toolName.trim() || editingTool.name,
        description: toolDesc.trim(),
        command: toolCmd.trim(),
        url: toolUrl.trim() || undefined,
        category: toolCat.trim() || kindLabel,
      });
      setEditingTool(null);
      flash(isZh ? `已更新 ${kindLabel}` : `Updated ${kindLabel}`);
    } else {
      store.addSavedTool({
        kind: toolKind,
        name: toolName.trim() || toolCmd.trim().slice(0, 20),
        description: toolDesc.trim(),
        command: toolCmd.trim(),
        url: toolUrl.trim() || undefined,
        category: toolCat.trim() || kindLabel,
        pinned: true,
      });
      flash(isZh ? `已收藏 ${kindLabel}` : `Saved ${kindLabel}`);
    }
    setShowAddTool(false);
    setToolName(""); setToolDesc(""); setToolCmd(""); setToolUrl("");
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const text = String(reader.result ?? "");
      if (tab === "bookmarks") {
        const count = store.importBookmarks(parseBookmarksFile(text));
        flash(count > 0 ? (isZh ? `已导入 ${count} 个网站书签` : `Imported ${count} bookmarks`) : isZh ? "未发现新的可导入书签" : "No new bookmarks found");
      } else if (tab === "prompts") {
        const count = store.importPrompts(parsePromptsFile(text, file.name));
        flash(count > 0 ? (isZh ? `已导入 ${count} 条提示语` : `Imported ${count} prompts`) : isZh ? "未发现可导入的提示语" : "No prompts found");
      } else if (tab === "mcp") {
        const count = store.importSavedTools(parseMcpFile(text));
        flash(count > 0 ? (isZh ? `已导入 ${count} 个 MCP` : `Imported ${count} MCP configs`) : isZh ? "未发现新的 MCP 配置" : "No new MCP configs found");
      } else if (tab === "skill") {
        const count = store.importSavedTools(parseSkillFile(text, file.name));
        flash(count > 0 ? (isZh ? `已导入 ${count} 个 Skill` : `Imported ${count} skills`) : isZh ? "未发现新的 Skill" : "No new skills found");
      }
    };
    reader.readAsText(file);
    e.target.value = "";
  };

  const handleExport = () => {
    const data = tab === "bookmarks" ? bookmarks : tab === "prompts" ? prompts : tab === "mcp" ? mcpTools : skillTools;
    const name =
      tab === "bookmarks"
        ? "all-set-bookmarks.json"
        : tab === "prompts"
          ? "all-set-prompts.json"
          : tab === "mcp"
            ? "all-set-mcp.json"
            : "all-set-skills.json";
    const blob = new Blob([JSON.stringify(data, null, 2)], { type: "application/json;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = name; a.click();
    URL.revokeObjectURL(url);
  };

  const totalTabCount =
    tab === "bookmarks"
      ? bookmarks.length
      : tab === "prompts"
        ? prompts.length
        : tab === "mcp"
          ? mcpTools.length
          : skillTools.length;

  const tabs = [
    { id: "bookmarks" as const, label: isZh ? "网站" : "Sites", icon: Globe, count: bookmarks.length },
    { id: "prompts" as const, label: isZh ? "提示语" : "Prompts", icon: ChatText, count: prompts.length },
    { id: "mcp" as const, label: "MCP", icon: PlugsConnected, count: mcpTools.length },
    { id: "skill" as const, label: "Skill", icon: Terminal, count: skillTools.length },
    { id: "rss" as const, label: isZh ? "订阅" : "Feeds", icon: Broadcast, count: unreadRssCount },
  ];

  const tabSwitcher = (
    <div className="flex flex-wrap items-center rounded-xl p-1 text-xs" style={{ backgroundColor: "var(--as-surface-subtle)" }}>
      {tabs.map(({ id, label, icon: Icon, count }) => (
        <button
          key={id}
          type="button"
          data-testid={`vault-tab-${id}`}
          onClick={() => switchTab(id)}
          style={tab === id ? { backgroundColor: "var(--as-surface)", color: "var(--as-ink)" } : { color: "var(--as-ink-secondary)" }}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium shadow-2xs transition"
        >
          <Icon className="h-3.5 w-3.5" weight={tab === id ? "fill" : "duotone"} />
          <span>{label}</span>
          {id === "rss" ? (
            count > 0 && (
              <span
                data-testid="vault-rss-unread-badge"
                className="tabular-nums rounded-full px-1.5 py-0.2 text-[10.5px] font-semibold"
                style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}
              >
                {count}
              </span>
            )
          ) : (
            <span className="tabular-nums opacity-60">{count}</span>
          )}
        </button>
      ))}
    </div>
  );

  if (tab === "rss") {
    return (
      <div className="flex h-full flex-col gap-4">
        <div className="as-sheet flex flex-wrap items-center justify-between gap-3 rounded-2xl px-4 py-2.5">
          {tabSwitcher}
        </div>
        <div className="min-h-0 flex-1">
          <RssView store={store} onOpenNote={onOpenNote} embedded />
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <div className="as-sheet space-y-3 rounded-2xl px-4 py-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2.5">
            {tabSwitcher}

            <div className="relative">
              <MagnifyingGlass className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder={
                  tab === "bookmarks"
                    ? (isZh ? "搜索网站..." : "Search sites...")
                    : tab === "prompts"
                      ? (isZh ? "搜索提示语..." : "Search prompts...")
                      : tab === "mcp"
                        ? (isZh ? "搜索 MCP..." : "Search MCP...")
                        : (isZh ? "搜索 Skill..." : "Search Skill...")
                }
                className="as-input w-48 rounded-xl py-1.5 pr-7 pl-8 text-xs"
              />
              {search && <button type="button" onClick={() => setSearch("")} className="absolute top-1.5 right-1.5 rounded p-0.5 hover:bg-[var(--as-surface-subtle)]" style={{ color: "var(--as-ink-muted)" }}><X className="h-3 w-3" /></button>}
            </div>
          </div>

          <div className="flex items-center gap-2">
            {notice && <span className="rounded-lg px-2.5 py-1 text-xs font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>{notice}</span>}
            <input
              ref={importInputRef}
              type="file"
              accept={tab === "bookmarks" ? ".html,.htm,.json,.txt" : tab === "mcp" ? ".json" : ".json,.md,.markdown,.txt"}
              onChange={handleImportFile}
              className="hidden"
            />
            <button
              type="button"
              data-testid="vault-add-btn"
              onClick={() => {
                if (tab === "bookmarks") setShowAddBookmark((v) => !v);
                else if (tab === "prompts") { setEditingPrompt(null); setPrTitle(""); setPrContent(""); setPrCat(category !== "all" ? category : "常用"); setShowAddPrompt(true); }
                else if (tab === "mcp") { setEditingTool(null); setToolKind("mcp"); setToolName(""); setToolDesc(""); setToolCmd(""); setToolUrl(""); setToolCat(category !== "all" ? category : "开发"); setShowAddTool(true); }
                else { setEditingTool(null); setToolKind("skill"); setToolName(""); setToolDesc(""); setToolCmd(""); setToolUrl(""); setToolCat(category !== "all" ? category : "工程"); setShowAddTool(true); }
              }}
              className="as-btn-primary flex items-center gap-1 rounded-xl px-3 py-1.5 text-xs font-medium"
            >
              <Plus className="h-3.5 w-3.5" />
              <span>
                {tab === "bookmarks"
                  ? (isZh ? "收藏网站" : "Add Site")
                  : tab === "prompts"
                    ? (isZh ? "新建提示语" : "New Prompt")
                    : tab === "mcp"
                      ? (isZh ? "添加 MCP" : "Add MCP")
                      : (isZh ? "添加 Skill" : "Add Skill")}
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
                      ? (isZh ? "导入浏览器书签 (HTML / JSON)" : "Import Bookmarks")
                      : tab === "prompts"
                        ? (isZh ? "导入提示语 (JSON / MD)" : "Import Prompts")
                        : tab === "mcp"
                          ? (isZh ? "导入 MCP (mcp.json / JSON)" : "Import MCP (JSON)")
                          : (isZh ? "导入 Skill (SKILL.md / JSON)" : "Import Skill (MD / JSON)"),
                  icon: UploadSimple,
                  onClick: () => importInputRef.current?.click(),
                },
                {
                  id: "vault-export",
                  label:
                    tab === "bookmarks"
                      ? (isZh ? "导出书签 (JSON)" : "Export Bookmarks")
                      : tab === "prompts"
                        ? (isZh ? "导出提示语 (JSON)" : "Export Prompts")
                        : tab === "mcp"
                          ? (isZh ? "导出 MCP (JSON)" : "Export MCP")
                          : (isZh ? "导出 Skill (JSON)" : "Export Skills"),
                  icon: DownloadSimple,
                  onClick: handleExport,
                },
              ]}
            />
          </div>
        </div>

        <div className="flex items-center gap-1.5 overflow-x-auto border-t pt-2.5" style={{ borderColor: "var(--as-hairline)" }} role="tablist" aria-label={isZh ? "分类筛选" : "Filter by category"}>
          <button type="button" role="tab" aria-selected={category === "all"} data-testid="vault-category-all" onClick={() => setCategory("all")} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition" style={pillStyle(category === "all")}>
            <span>{isZh ? "全部" : "All"}</span><span className="tabular-nums text-[11px] opacity-70">{totalTabCount}</span>
          </button>
          {categoryCounts.map((c) => (
            <button key={c.name} type="button" role="tab" aria-selected={category === c.name} data-testid={`vault-category-${c.name}`} onClick={() => setCategory(category === c.name ? "all" : c.name)} className="inline-flex shrink-0 items-center gap-1.5 rounded-full border px-3 py-1 text-xs font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]" style={pillStyle(category === c.name)}>
              <span>{c.name}</span><span className="tabular-nums text-[11px] opacity-70">{c.count}</span>
            </button>
          ))}
        </div>
      </div>

      {tab === "bookmarks" && showAddBookmark && (
        <form onSubmit={handleCreateBookmark} className="as-sheet flex flex-wrap items-center gap-2.5 rounded-2xl p-4">
          <input autoFocus value={bmUrl} onChange={(e) => setBmUrl(e.target.value)} placeholder={isZh ? "粘贴网址 (https://...)" : "Paste URL (https://...)"} className="as-input min-w-56 flex-1 rounded-xl px-3 py-1.5 text-xs" />
          <input value={bmTitle} onChange={(e) => setBmTitle(e.target.value)} placeholder={isZh ? "网站名称（可选）" : "Site name (optional)"} className="as-input w-40 rounded-xl px-3 py-1.5 text-xs" />
          <input value={bmCat} onChange={(e) => setBmCat(e.target.value)} placeholder={isZh ? "分类" : "Category"} className="as-input w-28 rounded-xl px-3 py-1.5 text-xs" />
          <button type="submit" className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium">{isZh ? "保存" : "Save"}</button>
          <button type="button" onClick={() => setShowAddBookmark(false)} className="as-icon-btn rounded-lg p-1.5"><X className="h-3.5 w-3.5" /></button>
        </form>
      )}

      {tab === "bookmarks" ? (
        <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2 lg:grid-cols-3">
          {filteredBookmarks.map((bm) => {
            const host = getHostname(bm.url);
            const justCopied = copiedBmId === bm.id;
            return (
              <div key={bm.id} onClick={() => window.open(bm.url, "_blank", "noopener,noreferrer")} className="as-sheet group flex cursor-pointer items-center justify-between gap-3 rounded-2xl p-4 transition hover:border-[var(--as-border-strong)]">
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl border text-sm font-semibold" style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)", color: "var(--as-accent)" }}>
                    {failedFavicons.has(bm.id) ? bm.title.slice(0, 1).toUpperCase() : <img src={`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=64`} alt="" className="h-5 w-5" onError={() => setFailedFavicons((p) => new Set(p).add(bm.id))} />}
                  </div>
                  <div className="min-w-0">
                    <div className="flex items-center gap-1.5"><span className="truncate text-[13.5px] font-semibold">{bm.title}</span><ArrowSquareOut className="h-3 w-3 shrink-0 opacity-0 transition group-hover:opacity-60" weight="bold" /></div>
                    <div className="mt-0.5 flex items-center gap-2 text-[11px]" style={{ color: "var(--as-ink-muted)" }}><span className="truncate">{host}</span><span>·</span><span className="shrink-0">{bm.category}</span></div>
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                  <button type="button" data-testid={`bookmark-copy-${bm.id}`} title={isZh ? "复制链接" : "Copy link"} onClick={() => void handleCopyBookmarkUrl(bm)} className={`rounded-lg p-1.5 transition hover:bg-[var(--as-nav-hover-bg)] ${justCopied ? "inline-flex" : "hidden group-hover:inline-flex"}`} style={{ color: justCopied ? "var(--as-sage)" : "var(--as-ink-muted)" }}>
                    {justCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}
                  </button>
                  <button type="button" data-testid={`bookmark-edit-${bm.id}`} title={isZh ? "编辑网站" : "Edit bookmark"} onClick={() => { setEditingBookmark(bm); setEditBmTitle(bm.title); setEditBmUrl(bm.url); setEditBmCat(bm.category); }} className="hidden rounded-lg p-1.5 transition group-hover:inline-flex hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-ink-muted)" }}><PencilSimple className="h-3.5 w-3.5" /></button>
                  <button type="button" title={isZh ? "删除" : "Delete"} onClick={() => store.deleteBookmark(bm.id)} className="hidden rounded-lg p-1.5 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" /></button>
                  <button type="button" title={isZh ? "置顶到快捷框" : "Pin"} onClick={() => store.updateBookmark(bm.id, { pinned: !bm.pinned })} className={`rounded-lg p-1.5 transition hover:bg-[var(--as-nav-hover-bg)] ${bm.pinned ? "inline-flex" : "hidden group-hover:inline-flex"}`} style={{ color: bm.pinned ? "var(--as-ochre)" : "var(--as-ink-muted)" }}><Star className="h-3.5 w-3.5" weight={bm.pinned ? "fill" : "regular"} /></button>
                </div>
              </div>
            );
          })}
        </div>
      ) : tab === "prompts" ? (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredPrompts.map((pr) => {
            const vars = extractVariables(pr.content);
            const copied = copiedId === pr.id;
            return (
              <div key={pr.id} data-testid={`prompt-card-${pr.id}`} onClick={() => handlePromptClick(pr)} className="as-sheet group flex cursor-pointer flex-col justify-between rounded-2xl p-4 transition hover:border-[var(--as-border-strong)]">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 items-center gap-2">
                      <h4 className="truncate text-[13.5px] font-semibold">{pr.title}</h4>
                      <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{pr.category}</span>
                      {vars.length > 0 && <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>{`{{${vars[0]}}}`}</span>}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5" onClick={(e) => e.stopPropagation()}>
                      <button type="button" onClick={() => { setEditingPrompt(pr); setPrTitle(pr.title); setPrContent(pr.content); setPrCat(pr.category); setShowAddPrompt(true); }} className="hidden rounded-lg p-1 transition group-hover:inline-flex hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-ink-muted)" }}><PencilSimple className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => store.deletePrompt(pr.id)} className="hidden rounded-lg p-1 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => store.updatePrompt(pr.id, { pinned: !pr.pinned })} className={`rounded-lg p-1 transition ${pr.pinned ? "inline-flex" : "hidden group-hover:inline-flex"}`} style={{ color: pr.pinned ? "var(--as-ochre)" : "var(--as-ink-muted)" }}><Star className="h-3.5 w-3.5" weight={pr.pinned ? "fill" : "regular"} /></button>
                    </div>
                  </div>
                  <p className="mt-2 line-clamp-2 text-xs leading-relaxed" style={{ color: "var(--as-ink-secondary)" }}>{pr.content}</p>
                </div>
                <div className="mt-3 flex items-center justify-between text-[11px]">
                  <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>{(pr.usageCount ?? 0) > 0 ? (isZh ? `已用 ${pr.usageCount} 次` : `Used ${pr.usageCount}×`) : isZh ? "点击卡片即复制" : "Click card to copy"}</span>
                  <span className="inline-flex items-center gap-1 rounded-lg px-2 py-0.5 font-medium transition" style={copied ? { backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" } : { backgroundColor: "var(--as-nav-active-bg)", color: "var(--as-ink-secondary)" }}>
                    {copied ? <><Check className="h-3 w-3" /><span>{isZh ? "已复制" : "Copied"}</span></> : <><Copy className="h-3 w-3" /><span>{isZh ? "复制" : "Copy"}</span></>}
                  </span>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2">
          {filteredTools.length === 0 ? (
            <div className="as-sheet col-span-full flex flex-col items-center justify-center gap-2 rounded-2xl py-12 text-center text-xs" style={{ color: "var(--as-ink-muted)" }}>
              <span>
                {search.trim()
                  ? (isZh ? "没有找到匹配的收藏项" : "No matching items")
                  : tab === "mcp"
                    ? (isZh ? "暂无 MCP 收藏，点击右上角「添加 MCP」或导入 mcp.json" : "No MCP configs saved yet")
                    : (isZh ? "暂无 Skill 收藏，点击右上角「添加 Skill」或导入 SKILL.md" : "No Skills saved yet")}
              </span>
            </div>
          ) : filteredTools.map((tool) => {
            const isMcp = tool.kind === "mcp";
            const copied = copiedToolId === tool.id;
            const connected = connectedToolKeys.has(tool.name.trim().toLowerCase()) || (tool.command.trim().length > 0 && connectedToolKeys.has(tool.command.trim().toLowerCase()));
            return (
              <div key={tool.id} data-testid={`tool-card-${tool.id}`} className="as-sheet group flex flex-col justify-between rounded-2xl p-4 transition hover:border-[var(--as-border-strong)]">
                <div>
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex min-w-0 flex-wrap items-center gap-1.5">
                      <span
                        className="inline-flex shrink-0 items-center justify-center rounded-lg p-1"
                        style={isMcp ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" } : { backgroundColor: "var(--as-ochre-soft)", color: "var(--as-ochre)" }}
                      >
                        {isMcp ? <HardDrives className="h-3.5 w-3.5" weight="duotone" /> : <Terminal className="h-3.5 w-3.5" weight="duotone" />}
                      </span>
                      <h4 className="truncate text-[13.5px] font-semibold">{tool.name}</h4>
                      <span className="shrink-0 rounded-md px-1.5 py-0.5 text-[10.5px] font-medium" style={{ backgroundColor: "var(--as-surface-subtle)", color: "var(--as-ink-secondary)" }}>{tool.category}</span>
                      {connected && (
                        <span className="shrink-0 rounded-full px-1.5 py-0.5 text-[10px] font-medium" style={{ backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" }}>
                          {isZh ? "已接入" : "Connected"}
                        </span>
                      )}
                    </div>
                    <div className="flex shrink-0 items-center gap-0.5">
                      {tool.url && (
                        <a href={tool.url} target="_blank" rel="noreferrer" title={isZh ? "打开文档 / 仓库" : "Open docs"} className="hidden rounded-lg p-1 transition group-hover:inline-flex hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-ink-muted)" }}>
                          <ArrowSquareOut className="h-3.5 w-3.5" weight="bold" />
                        </a>
                      )}
                      <button type="button" onClick={() => { setEditingTool(tool); setToolKind(tool.kind); setToolName(tool.name); setToolDesc(tool.description); setToolCmd(tool.command); setToolUrl(tool.url ?? ""); setToolCat(tool.category); setShowAddTool(true); }} className="hidden rounded-lg p-1 transition group-hover:inline-flex hover:bg-[var(--as-nav-hover-bg)]" style={{ color: "var(--as-ink-muted)" }}><PencilSimple className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => store.deleteSavedTool(tool.id)} className="hidden rounded-lg p-1 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" /></button>
                      <button type="button" onClick={() => store.updateSavedTool(tool.id, { pinned: !tool.pinned })} className={`rounded-lg p-1 transition ${tool.pinned ? "inline-flex" : "hidden group-hover:inline-flex"}`} style={{ color: tool.pinned ? "var(--as-ochre)" : "var(--as-ink-muted)" }}><Star className="h-3.5 w-3.5" weight={tool.pinned ? "fill" : "regular"} /></button>
                    </div>
                  </div>
                  {tool.description && <p className="mt-1.5 line-clamp-2 text-xs leading-relaxed" style={{ color: "var(--as-ink-secondary)" }}>{tool.description}</p>}
                  {tool.command && (
                    <pre className="mt-2 line-clamp-2 overflow-hidden rounded-xl border px-2.5 py-1.5 font-mono text-[11px] whitespace-pre-wrap" style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)", color: "var(--as-ink-secondary)" }}>
                      {tool.command}
                    </pre>
                  )}
                </div>
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  <span className="tabular-nums" style={{ color: "var(--as-ink-muted)" }}>{(tool.usageCount ?? 0) > 0 ? (isZh ? `已用 ${tool.usageCount} 次` : `Used ${tool.usageCount}×`) : (isMcp ? (isZh ? "一键复制标准 MCP 配置" : "Copy MCP JSON") : (isZh ? "一键复制 Skill 规则" : "Copy Skill"))}</span>
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      data-testid={`tool-copy-${tool.id}`}
                      onClick={() => void handleCopyTool(tool)}
                      className="inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium transition hover:opacity-90"
                      style={copied ? { backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" } : { backgroundColor: "var(--as-nav-active-bg)", color: "var(--as-ink-secondary)" }}
                    >
                      {copied ? <><Check className="h-3 w-3" weight="bold" /><span>{isZh ? "已复制" : "Copied"}</span></> : <><Copy className="h-3 w-3" /><span>{isMcp ? (isZh ? "复制 JSON" : "Copy JSON") : (isZh ? "复制内容" : "Copy")}</span></>}
                    </button>
                    {tool.id !== "st-allset-mcp" && (
                      <button
                        type="button"
                        data-testid={`tool-connect-${tool.id}`}
                        onClick={() => handleConnectTool(tool)}
                        className="as-btn-ghost inline-flex items-center gap-1 rounded-lg px-2.5 py-1 font-medium"
                      >
                        <PlugsConnected className="h-3 w-3" weight="duotone" />
                        <span>{connected ? (isZh ? "已接入" : "Connected") : (isZh ? "接入本应用" : "Connect")}</span>
                      </button>
                    )}
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {editingBookmark && (
        <ModalShell onClose={() => setEditingBookmark(null)} maxWidth="max-w-md">
          <form onSubmit={handleSaveBookmarkEdit} className="space-y-3 p-5">
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{isZh ? "编辑收藏网站" : "Edit Bookmark"}</h3><button type="button" onClick={() => setEditingBookmark(null)} className="as-icon-btn rounded-lg p-1"><X className="h-4 w-4" /></button></div>
            <div className="space-y-2.5 text-xs">
              <label className="block space-y-1"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "网站名称" : "Title"}</span><input autoFocus data-testid="edit-bookmark-title" value={editBmTitle} onChange={(e) => setEditBmTitle(e.target.value)} placeholder={isZh ? "网站名称" : "Site title"} className="as-input w-full rounded-xl px-3 py-2 text-xs" /></label>
              <label className="block space-y-1"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "网址" : "URL"}</span><input required data-testid="edit-bookmark-url" value={editBmUrl} onChange={(e) => setEditBmUrl(e.target.value)} placeholder="https://..." className="as-input w-full rounded-xl px-3 py-2 text-xs" /></label>
              <label className="block space-y-1"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "分类" : "Category"}</span><input data-testid="edit-bookmark-category" value={editBmCat} onChange={(e) => setEditBmCat(e.target.value)} placeholder={isZh ? "分类" : "Category"} className="as-input w-full rounded-xl px-3 py-2 text-xs" /></label>
            </div>
            <div className="flex justify-end gap-2 pt-1">
              <button type="button" onClick={() => setEditingBookmark(null)} className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs">{isZh ? "取消" : "Cancel"}</button>
              <button type="submit" data-testid="edit-bookmark-save" className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium">{isZh ? "保存" : "Save"}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {showAddPrompt && (
        <ModalShell onClose={() => setShowAddPrompt(false)}>
          <form onSubmit={handleSavePrompt} className="space-y-3 p-5">
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{editingPrompt ? (isZh ? "编辑提示语" : "Edit Prompt") : isZh ? "新建提示语" : "New Prompt"}</h3><button type="button" onClick={() => setShowAddPrompt(false)} className="as-icon-btn rounded-lg p-1"><X className="h-4 w-4" /></button></div>
            <div className="grid grid-cols-3 gap-2">
              <input autoFocus value={prTitle} onChange={(e) => setPrTitle(e.target.value)} placeholder={isZh ? "标题" : "Title"} className="as-input col-span-2 rounded-xl px-3 py-2 text-xs" />
              <input value={prCat} onChange={(e) => setPrCat(e.target.value)} placeholder={isZh ? "分类" : "Category"} className="as-input rounded-xl px-3 py-2 text-xs" />
            </div>
            <textarea rows={5} value={prContent} onChange={(e) => setPrContent(e.target.value)} placeholder={isZh ? "输入提示语正文（可用 {{主题}} 作为快速填词占位符）..." : "Enter prompt text (use {{topic}} for quick variables)..."} className="as-input w-full resize-none rounded-xl p-3 text-xs leading-relaxed" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddPrompt(false)} className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs">{isZh ? "取消" : "Cancel"}</button>
              <button type="submit" className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium">{isZh ? "保存" : "Save"}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {showAddTool && (
        <ModalShell onClose={() => setShowAddTool(false)}>
          <form onSubmit={handleSaveTool} className="space-y-3 p-5">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-semibold">
                {editingTool
                  ? (toolKind === "mcp" ? (isZh ? "编辑 MCP" : "Edit MCP") : (isZh ? "编辑 Skill" : "Edit Skill"))
                  : (toolKind === "mcp" ? (isZh ? "添加 MCP" : "Add MCP") : (isZh ? "添加 Skill" : "Add Skill"))}
              </h3>
              <button type="button" onClick={() => setShowAddTool(false)} className="as-icon-btn rounded-lg p-1"><X className="h-4 w-4" /></button>
            </div>
            <div className="flex flex-wrap items-center gap-2">
              {editingTool && (
                <SegmentGroup<SavedToolKind> value={toolKind} onChange={setToolKind} options={[{ value: "mcp", label: "MCP" }, { value: "skill", label: "Skill" }]} />
              )}
              <input
                autoFocus
                data-testid="tool-form-name"
                value={toolName}
                onChange={(e) => setToolName(e.target.value)}
                placeholder={toolKind === "mcp" ? (isZh ? "MCP 名称（如 Context7 MCP）" : "MCP name") : (isZh ? "Skill 名称（如 第一性原则排障 Skill）" : "Skill name")}
                className="as-input min-w-44 flex-1 rounded-xl px-3 py-1.5 text-xs"
              />
              <input value={toolCat} onChange={(e) => setToolCat(e.target.value)} placeholder={isZh ? "分类" : "Category"} className="as-input w-24 rounded-xl px-3 py-1.5 text-xs" />
            </div>
            <input value={toolDesc} onChange={(e) => setToolDesc(e.target.value)} placeholder={isZh ? "一句话说明用途..." : "Short description..."} className="as-input w-full rounded-xl px-3 py-2 text-xs" />
            <textarea
              rows={4}
              data-testid="tool-form-command"
              value={toolCmd}
              onChange={(e) => setToolCmd(e.target.value)}
              placeholder={toolKind === "mcp" ? (isZh ? "MCP 启动命令或 HTTP 地址（如 npx -y @modelcontextprotocol/server-github 或 https://...）" : "MCP command or HTTP URL") : (isZh ? "粘贴 SKILL.md 规则正文或 CLI 命令..." : "Paste SKILL.md rules or CLI command...")}
              className="as-input w-full resize-none rounded-xl p-3 font-mono text-xs leading-relaxed"
            />
            <input value={toolUrl} onChange={(e) => setToolUrl(e.target.value)} placeholder={isZh ? "仓库或文档链接（可选，https://...）" : "Docs / Repo URL (optional)"} className="as-input w-full rounded-xl px-3 py-2 text-xs" />
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowAddTool(false)} className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs">{isZh ? "取消" : "Cancel"}</button>
              <button type="submit" data-testid="tool-form-save" className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium">{isZh ? "保存" : "Save"}</button>
            </div>
          </form>
        </ModalShell>
      )}

      {varPrompt && (
        <ModalShell onClose={() => setVarPrompt(null)} maxWidth="max-w-md">
          <div className="space-y-3 p-5">
            <div className="flex items-center justify-between"><h3 className="text-sm font-semibold">{varPrompt.title}</h3><button type="button" onClick={() => setVarPrompt(null)} className="as-icon-btn rounded-lg p-1"><X className="h-4 w-4" /></button></div>
            <div className="space-y-2">
              {Object.keys(varValues).map((key) => (
                <input key={key} autoFocus value={varValues[key]} onChange={(e) => setVarValues((p) => ({ ...p, [key]: e.target.value }))} onKeyDown={(e) => e.key === "Enter" && handleCopyWithVars()} placeholder={isZh ? `填入「${key}」...` : `Fill ${key}...`} className="as-input w-full rounded-xl px-3 py-2 text-xs" />
              ))}
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => { void copyPromptText(varPrompt, varPrompt.content); setVarPrompt(null); }} className="as-btn-ghost rounded-xl px-3 py-1.5 text-xs">{isZh ? "复制原文" : "Copy Raw"}</button>
              <button type="button" onClick={handleCopyWithVars} className="as-btn-primary rounded-xl px-3.5 py-1.5 text-xs font-medium">{isZh ? "填入并复制" : "Fill & Copy"}</button>
            </div>
          </div>
        </ModalShell>
      )}
    </div>
  );
}
