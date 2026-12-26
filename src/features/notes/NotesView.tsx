import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  AtSign,
  CalendarDays,
  CheckSquare,
  Clock,
  Code2,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Folder,
  FolderPlus,
  Globe,
  Heading1,
  Heading2,
  LayoutList,
  List,
  MessageSquareQuote,
  Minus,
  Plus,
  Search,
  Sparkles,
  Square,
  Star,
  Trash2,
  Upload,
  X,
} from "lucide-react";
import { DEFAULT_FOLDERS } from "@shared/api/seed";
import { clipWebpageUrl } from "@shared/api/tauriBridge";
import { MoreMenu } from "@shared/components/MoreMenu";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { BlockType, NavTab, NoteBlock } from "@shared/types/workspace";
import { createId, getTodayISO } from "@shared/utils/date";
import {
  blocksToMarkdown,
  detectMarkdownPrefix,
  markdownToBlocks,
  parseInlineMarkdown,
} from "./markdown";

interface NotesViewProps {
  store: WorkspaceStore;
  activeNoteId: string | null;
  onSelectNote: (id: string) => void;
  onNavigate: (tab: NavTab) => void;
}

type SidebarScope = "all" | "favorites" | "recents" | string; // string = folderId

const EMOJI_CHOICES = ["📝", "📐", "🚀", "📅", "💡", "🎯", "📚", "🌐"];

function InlineMarkdownText({
  text,
  className = "",
}: {
  text: string;
  className?: string;
}) {
  if (!text.trim()) {
    return (
      <span className={className} style={{ color: "var(--as-ink-muted)" }}>
        ...
      </span>
    );
  }
  const tokens = parseInlineMarkdown(text);
  return (
    <span className={className}>
      {tokens.map((tok, i) => {
        if (tok.kind === "bold") {
          return (
            <strong key={i} className="font-semibold">
              {tok.text}
            </strong>
          );
        }
        if (tok.kind === "italic") {
          return (
            <em key={i} className="italic">
              {tok.text}
            </em>
          );
        }
        if (tok.kind === "strike") {
          return (
            <del key={i} className="opacity-65">
              {tok.text}
            </del>
          );
        }
        if (tok.kind === "code") {
          return (
            <code
              key={i}
              className="rounded px-1.5 py-0.5 font-mono text-[0.88em]"
              style={{
                backgroundColor: "var(--as-accent-soft)",
                color: "var(--as-accent)",
              }}
            >
              {tok.text}
            </code>
          );
        }
        if (tok.kind === "link" && tok.href) {
          return (
            <a
              key={i}
              href={tok.href}
              target="_blank"
              rel="noreferrer"
              onClick={(e) => e.stopPropagation()}
              className="underline decoration-dotted underline-offset-4"
              style={{ color: "var(--as-accent)" }}
            >
              {tok.text}
            </a>
          );
        }
        return <span key={i}>{tok.text}</span>;
      })}
    </span>
  );
}

export function NotesView({
  store,
  activeNoteId,
  onSelectNote,
  onNavigate,
}: NotesViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const folders = workspace.folders ?? DEFAULT_FOLDERS;

  const [scope, setScope] = useState<SidebarScope>("all");
  const [search, setSearch] = useState("");
  const [newFolderName, setNewFolderName] = useState("");
  const [addingFolder, setAddingFolder] = useState(false);

  const [editorMode, setEditorMode] = useState<"blocks" | "markdown">("blocks");
  const [rawMarkdown, setRawMarkdown] = useState("");
  const [editingBlockId, setEditingBlockId] = useState<string | null>(null);
  const [slashBlockId, setSlashBlockId] = useState<string | null>(null);
  const [linkBlockId, setLinkBlockId] = useState<string | null>(null);
  const [insertMenuOpen, setInsertMenuOpen] = useState(false);
  const [emojiMenuOpen, setEmojiMenuOpen] = useState(false);

  // Web Clipper modal state
  const [clipModalOpen, setClipModalOpen] = useState(false);
  const [clipUrl, setClipUrl] = useState("");
  const [clipTitleOverride, setClipTitleOverride] = useState("");
  const [clipMemo, setClipMemo] = useState("");
  const [clipping, setClipping] = useState(false);
  const [clipFeedback, setClipFeedback] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const blockDefs: {
    type: BlockType;
    label: string;
    shortcut: string;
    icon: typeof FileText;
  }[] = [
    { type: "h1", label: t("blockH1"), shortcut: "# ", icon: Heading1 },
    { type: "h2", label: t("blockH2"), shortcut: "## ", icon: Heading2 },
    { type: "paragraph", label: t("blockParagraph"), shortcut: "Text", icon: FileText },
    { type: "todo", label: t("blockTodo"), shortcut: "[ ] ", icon: CheckSquare },
    { type: "bullet", label: t("blockBullet"), shortcut: "- ", icon: List },
    { type: "quote", label: t("blockQuote"), shortcut: "> ", icon: MessageSquareQuote },
    { type: "callout", label: t("blockCallout"), shortcut: "!Note", icon: Sparkles },
    { type: "code", label: t("blockCode"), shortcut: "```", icon: Code2 },
    { type: "divider", label: t("blockDivider"), shortcut: "---", icon: Minus },
  ];

  const favoriteCount = useMemo(
    () => workspace.notes.filter((n) => n.isFavorite).length,
    [workspace.notes]
  );

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = [...workspace.notes];

    if (scope === "favorites") {
      list = list.filter((n) => n.isFavorite);
    } else if (scope === "recents") {
      list = list
        .sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0))
        .slice(0, 6);
    } else if (scope !== "all") {
      list = list.filter((n) => n.folderId === scope);
    }

    if (q) {
      list = list.filter(
        (n) =>
          n.title.toLowerCase().includes(q) ||
          n.blocks.some((b) => b.content.toLowerCase().includes(q))
      );
    }
    return list;
  }, [workspace.notes, scope, search]);

  const currentNote = useMemo(() => {
    if (activeNoteId) {
      const found = workspace.notes.find((n) => n.id === activeNoteId);
      if (found) return found;
    }
    return filteredNotes[0] ?? workspace.notes[0] ?? null;
  }, [workspace.notes, filteredNotes, activeNoteId]);

  const noteStats = useMemo(() => {
    if (!currentNote) return { words: 0, readMinutes: 0 };
    const text =
      editorMode === "markdown"
        ? rawMarkdown
        : currentNote.blocks.map((b) => b.content).join("\n");
    const cjkCount = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
    const latinWords = (
      text
        .replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ")
        .match(/[A-Za-z0-9_'-]+/g) ?? []
    ).length;
    const words = cjkCount + latinWords;
    const readMinutes =
      words === 0 ? 0 : Math.max(1, Math.ceil(cjkCount / 350 + latinWords / 220));
    return { words, readMinutes };
  }, [currentNote, editorMode, rawMarkdown]);

  useEffect(() => {
    if (currentNote && editorMode === "markdown") {
      setRawMarkdown(blocksToMarkdown(currentNote.blocks));
    }
  }, [currentNote?.id, editorMode]);

  const selectAndTouchNote = (id: string) => {
    onSelectNote(id);
    store.touchNoteOpened(id);
  };

  const mergePreservedLinks = (parsed: NoteBlock[], existing: NoteBlock[]) => {
    const linkByContent = new Map<string, string>();
    for (const b of existing) {
      if (b.linkedEntityId && b.content.trim()) {
        linkByContent.set(b.content.trim(), b.linkedEntityId);
      }
    }
    return parsed.map((b) => {
      const preserved = linkByContent.get(b.content.trim());
      return preserved ? { ...b, linkedEntityId: preserved } : b;
    });
  };

  const switchMode = (nextMode: "blocks" | "markdown") => {
    if (!currentNote || nextMode === editorMode) return;
    if (nextMode === "markdown") {
      setRawMarkdown(blocksToMarkdown(currentNote.blocks));
    } else {
      const parsed = mergePreservedLinks(
        markdownToBlocks(rawMarkdown),
        currentNote.blocks
      );
      store.updateNotePage(currentNote.id, { blocks: parsed });
    }
    setEditorMode(nextMode);
  };

  const handleRawMarkdownChange = (val: string) => {
    setRawMarkdown(val);
    if (!currentNote) return;
    const parsed = mergePreservedLinks(
      markdownToBlocks(val),
      currentNote.blocks
    );
    store.updateNotePage(currentNote.id, { blocks: parsed });
  };

  const handleCreateNote = () => {
    const targetFolder =
      scope !== "all" && scope !== "favorites" && scope !== "recents"
        ? scope
        : "f-work";
    const created = store.addNotePage(t("newNote"), "📝", undefined, {
      folderId: targetFolder,
      isFavorite: scope === "favorites",
    });
    selectAndTouchNote(created.id);
    setEditorMode("blocks");
  };

  const handleAddFolder = () => {
    if (!newFolderName.trim()) return;
    const created = store.addFolder(newFolderName.trim(), "📁");
    setNewFolderName("");
    setAddingFolder(false);
    setScope(created.id);
  };

  const handleWebClipSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!clipUrl.trim() || clipping) return;
    setClipping(true);
    try {
      const { page, fetchedLive } = await clipWebpageUrl(clipUrl.trim());
      const finalTitle = clipTitleOverride.trim() || page.title;
      const blocks: NoteBlock[] = [
        { id: createId("b"), blockType: "h1", content: finalTitle },
        {
          id: createId("b"),
          blockType: "callout",
          content: `${isZh ? "网页来源" : "Source"}：[${page.url}](${page.url}) · ${getTodayISO()}`,
        },
        ...(page.description
          ? [{ id: createId("b"), blockType: "quote" as BlockType, content: page.description }]
          : []),
        ...page.paragraphs.map((p) => ({
          id: createId("b"),
          blockType: "paragraph" as BlockType,
          content: p,
        })),
        ...(clipMemo.trim()
          ? [
              {
                id: createId("b"),
                blockType: "h2" as BlockType,
                content: isZh ? "个人批注与速记" : "Quick Notes",
              },
              ...markdownToBlocks(clipMemo.trim()),
            ]
          : []),
        {
          id: createId("b"),
          blockType: "todo",
          content: isZh ? "整理网页重点并跟进下一步行动" : "Review clipped highlights",
          checked: false,
        },
      ];
      const created = store.addNotePage(finalTitle, "🌐", blocks, {
        folderId: "f-clips",
        sourceUrl: page.url,
      });
      selectAndTouchNote(created.id);
      setScope("f-clips");
      setEditorMode("blocks");
      setClipUrl("");
      setClipTitleOverride("");
      setClipMemo("");
      setClipModalOpen(false);
      setClipFeedback(
        fetchedLive
          ? isZh
            ? "已收藏到网页剪藏"
            : "Saved to Web Clips"
          : isZh
            ? "已收藏到网页剪藏"
            : "Saved to Web Clips"
      );
      window.setTimeout(() => setClipFeedback(null), 3000);
    } finally {
      setClipping(false);
    }
  };

  const handleDeleteNote = (id: string) => {
    store.deleteNotePage(id);
    const remaining = workspace.notes.filter((n) => n.id !== id);
    if (remaining[0]) onSelectNote(remaining[0].id);
  };

  const handleDuplicateNote = () => {
    if (!currentNote) return;
    const copyTitle = `${currentNote.title}${isZh ? "（副本）" : " (Copy)"}`;
    const now = Date.now();
    const copiedBlocks = currentNote.blocks.map((b) => ({
      ...b,
      id: createId("b"),
      updatedAt: now,
    }));
    const created = store.addNotePage(copyTitle, currentNote.icon, copiedBlocks, {
      folderId: currentNote.folderId ?? "f-work",
      isFavorite: false,
      sourceUrl: currentNote.sourceUrl,
    });
    selectAndTouchNote(created.id);
    setEditorMode("blocks");
    setClipFeedback(isZh ? "已复制一份笔记" : "Note duplicated");
    window.setTimeout(() => setClipFeedback(null), 2600);
  };

  const handleExportMd = () => {
    if (!currentNote) return;
    const md =
      editorMode === "markdown" ? rawMarkdown : blocksToMarkdown(currentNote.blocks);
    const blob = new Blob([md], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${currentNote.title || "note"}.md`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportMdFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (files.length === 0) return;
    let lastPageId: string | null = null;
    for (const file of files) {
      const text = await file.text();
      const blocks = markdownToBlocks(text);
      const title = file.name.replace(/\.(md|markdown|txt)$/i, "");
      const page = store.addNotePage(title, "📄", blocks, { folderId: "f-work" });
      lastPageId = page.id;
    }
    if (lastPageId) {
      selectAndTouchNote(lastPageId);
      setEditorMode("blocks");
    }
    setClipFeedback(
      isZh
        ? `已一键导入 ${files.length} 篇笔记`
        : `Imported ${files.length} ${files.length === 1 ? "note" : "notes"}`
    );
    window.setTimeout(() => setClipFeedback(null), 3000);
    e.target.value = "";
  };

  const updateBlocks = (blocks: NoteBlock[]) => {
    if (!currentNote) return;
    store.updateNotePage(currentNote.id, { blocks });
  };

  const handleInsertBlock = (type: BlockType, afterIndex?: number) => {
    if (!currentNote) return;
    const newBlock: NoteBlock = {
      id: createId("b"),
      blockType: type,
      content: "",
      checked: type === "todo" ? false : undefined,
    };
    const next = [...currentNote.blocks];
    if (afterIndex !== undefined) next.splice(afterIndex + 1, 0, newBlock);
    else next.push(newBlock);
    updateBlocks(next);
    setEditingBlockId(newBlock.id);
    setInsertMenuOpen(false);
  };

  const handleBlockContentChange = (block: NoteBlock, value: string) => {
    if (!currentNote) return;
    const prefixHit = detectMarkdownPrefix(value, block.blockType);
    if (prefixHit) {
      const next = currentNote.blocks.map((b) =>
        b.id === block.id
          ? {
              ...b,
              blockType: prefixHit.blockType,
              content: prefixHit.content,
              checked: prefixHit.checked ?? b.checked,
            }
          : b
      );
      updateBlocks(next);
      return;
    }

    if (value === "/") setSlashBlockId(block.id);
    else if (slashBlockId === block.id && !value.startsWith("/")) setSlashBlockId(null);

    const next = currentNote.blocks.map((b) =>
      b.id === block.id ? { ...b, content: value } : b
    );
    updateBlocks(next);
  };

  const handleChangeBlockType = (blockId: string, nextType: BlockType) => {
    if (!currentNote) return;
    const next = currentNote.blocks.map((b) =>
      b.id === blockId
        ? {
            ...b,
            blockType: nextType,
            content: b.content.startsWith("/") ? "" : b.content,
            checked: nextType === "todo" ? Boolean(b.checked) : undefined,
          }
        : b
    );
    updateBlocks(next);
    setSlashBlockId(null);
  };

  const handleMoveBlock = (index: number, delta: -1 | 1) => {
    if (!currentNote) return;
    const target = index + delta;
    if (target < 0 || target >= currentNote.blocks.length) return;
    const next = [...currentNote.blocks];
    const [moved] = next.splice(index, 1);
    next.splice(target, 0, moved);
    updateBlocks(next);
  };

  const handleDeleteBlock = (blockId: string) => {
    if (!currentNote) return;
    const remaining = currentNote.blocks.filter((b) => b.id !== blockId);
    updateBlocks(
      remaining.length > 0
        ? remaining
        : [{ id: createId("b"), blockType: "paragraph", content: "" }]
    );
  };

  const handleConvertTodoToTask = (block: NoteBlock) => {
    if (!currentNote || !block.content.trim()) return;
    const task = store.addTask({
      title: block.content.trim(),
      priority: "medium",
      linkedNoteId: currentNote.id,
      tags: ["笔记转化"],
    });
    const next = currentNote.blocks.map((b) =>
      b.id === block.id ? { ...b, linkedEntityId: task.id } : b
    );
    updateBlocks(next);
  };

  const resolveLinkedEntity = (entityId?: string) => {
    if (!entityId) return null;
    const task = workspace.tasks.find((item) => item.id === entityId);
    if (task) return { kind: "task" as const, label: task.title, sub: task.dueDate };
    const ev = workspace.events.find((item) => item.id === entityId);
    if (ev) return { kind: "event" as const, label: ev.title, sub: `${ev.date} ${ev.startTime}` };
    return null;
  };

  return (
    <div className="flex h-full min-h-[620px] gap-5">
      {/* 左侧 Woday 式四层导航栏：最爱 / 最近 / 文件夹 / 笔记列表 */}
      <aside className="as-card flex w-72 shrink-0 flex-col rounded-2xl p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5">
          <div className="relative flex-1">
            <Search
              className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5"
              style={{ color: "var(--as-ink-muted)" }}
            />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t("notesSearchPlaceholder")}
              className="as-input w-full rounded-xl py-1.5 pr-2.5 pl-8 text-xs"
            />
          </div>
          <button
            type="button"
            data-testid="notes-new-page-btn"
            onClick={handleCreateNote}
            title={t("newNote")}
            className="as-btn-primary rounded-xl p-1.5"
          >
            <Plus className="h-4 w-4" />
          </button>
          <MoreMenu
            testId="notes-sidebar-more"
            title={isZh ? "更多操作" : "More"}
            items={[
              {
                id: "import-md",
                label: isZh ? "导入 Markdown (.md)" : "Import Markdown",
                icon: Upload,
                onClick: () => fileInputRef.current?.click(),
              },
              {
                id: "new-folder",
                label: isZh ? "新建文件夹" : "New Folder",
                icon: FolderPlus,
                onClick: () => setAddingFolder(true),
              },
            ]}
          />
        </div>

        {/* 网页剪藏（高频快捷入口）；导入 .md 已收纳至顶部「⋯」菜单 */}
        <input
          ref={fileInputRef}
          type="file"
          multiple
          accept=".md,.markdown,.txt"
          onChange={(e) => void handleImportMdFile(e)}
          className="hidden"
        />
        <button
          type="button"
          data-testid="notes-web-clip-btn"
          onClick={() => setClipModalOpen(true)}
          style={{
            backgroundColor: "var(--as-warm-soft)",
            borderColor: "var(--as-warm-border)",
            color: "var(--as-warm)",
          }}
          className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-xl border py-1.5 text-xs font-medium transition hover:opacity-90"
        >
          <Globe className="h-3.5 w-3.5" />
          <span>{isZh ? "收藏网页" : "Save Web"}</span>
        </button>

        {/* 快捷智能分组：全部 / 最爱 / 最近 */}
        <div className="mb-3 space-y-0.5">
          {(
            [
              {
                id: "all",
                label: isZh ? "全部" : "All",
                icon: FileText,
                count: workspace.notes.length,
              },
              {
                id: "favorites",
                label: isZh ? "最爱" : "Favorites",
                icon: Star,
                count: favoriteCount,
              },
              {
                id: "recents",
                label: isZh ? "最近" : "Recents",
                icon: Clock,
                count: Math.min(6, workspace.notes.length),
              },
            ] as const
          ).map((item) => {
            const Icon = item.icon;
            const active = scope === item.id;
            return (
              <button
                key={item.id}
                type="button"
                data-testid={`notes-scope-${item.id}`}
                onClick={() => setScope(item.id)}
                style={
                  active
                    ? {
                        backgroundColor: "var(--as-accent-soft)",
                        color: "var(--as-accent)",
                      }
                    : { color: "var(--as-ink-secondary)" }
                }
                className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition hover:bg-[var(--as-surface-subtle)]"
              >
                <span className="flex items-center gap-2">
                  <Icon className="h-3.5 w-3.5" />
                  <span>{item.label}</span>
                </span>
                <span className="tabular-nums text-[11px] opacity-70">{item.count}</span>
              </button>
            );
          })}
        </div>

        {/* 文件夹分类 */}
        <div
          className="mb-3 border-t pt-2.5"
          style={{ borderColor: "var(--as-border)" }}
        >
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span
              className="text-[11px] font-semibold"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {isZh ? "文件夹" : "Folders"}
            </span>
            <button
              type="button"
              data-testid="notes-add-folder-toggle"
              onClick={() => setAddingFolder((v) => !v)}
              title={isZh ? "新建文件夹" : "New Folder"}
              className="rounded p-0.5 hover:bg-[var(--as-surface-subtle)]"
              style={{ color: "var(--as-ink-muted)" }}
            >
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>

          {addingFolder && (
            <div className="mb-2 flex gap-1">
              <input
                autoFocus
                data-testid="notes-new-folder-input"
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => e.key === "Enter" && handleAddFolder()}
                placeholder={isZh ? "文件夹名称..." : "Folder name..."}
                className="as-input min-w-0 flex-1 rounded-lg px-2 py-1 text-xs"
              />
              <button
                type="button"
                data-testid="notes-new-folder-confirm"
                onClick={handleAddFolder}
                className="as-btn-primary rounded-lg px-2 py-1 text-xs"
              >
                {t("add")}
              </button>
            </div>
          )}

          <div className="space-y-0.5">
            {folders.map((folder) => {
              const active = scope === folder.id;
              const cnt = workspace.notes.filter((n) => n.folderId === folder.id).length;
              return (
                <div
                  key={folder.id}
                  data-testid={`notes-folder-${folder.id}`}
                  onClick={() => setScope(folder.id)}
                  style={
                    active
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                        }
                      : { color: "var(--as-ink-secondary)" }
                  }
                  className="group flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition hover:bg-[var(--as-surface-subtle)]"
                >
                  <span className="flex min-w-0 items-center gap-2">
                    <span>{folder.icon}</span>
                    <span className="truncate">{folder.name}</span>
                  </span>
                  <div className="flex items-center gap-1">
                    <span className="tabular-nums text-[11px] opacity-70">{cnt}</span>
                    {!["f-work", "f-clips", "f-rss"].includes(folder.id) && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          store.deleteFolder(folder.id);
                          if (scope === folder.id) setScope("all");
                        }}
                        className="hidden rounded p-0.5 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]"
                        style={{ color: "var(--as-warm)" }}
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* 筛选后的笔记列表 */}
        <div
          className="flex-1 space-y-1 overflow-y-auto border-t pt-2.5"
          style={{ borderColor: "var(--as-border)" }}
        >
          {filteredNotes.length === 0 ? (
            <div
              className="py-6 text-center text-xs"
              style={{ color: "var(--as-ink-muted)" }}
            >
              {isZh ? "该分类暂无笔记" : "No notes in this view"}
            </div>
          ) : (
            filteredNotes.map((page) => {
              const selected = currentNote?.id === page.id;
              return (
                <div
                  key={page.id}
                  onClick={() => selectAndTouchNote(page.id)}
                  style={
                    selected
                      ? {
                          backgroundColor: "var(--as-accent-soft)",
                          color: "var(--as-accent)",
                          borderColor: "var(--as-accent-border)",
                        }
                      : { borderColor: "transparent" }
                  }
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${
                    selected ? "font-semibold" : "hover:bg-[var(--as-surface-subtle)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-1.5">
                    <span>{page.icon}</span>
                    <span className="truncate">{page.title}</span>
                  </div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button
                      type="button"
                      title={isZh ? "收藏/取消最爱" : "Toggle Favorite"}
                      onClick={(e) => {
                        e.stopPropagation();
                        store.toggleNoteFavorite(page.id);
                      }}
                      className={`rounded p-0.5 transition ${
                        page.isFavorite
                          ? "opacity-100"
                          : "opacity-0 group-hover:opacity-100"
                      }`}
                      style={{
                        color: page.isFavorite
                          ? "var(--as-warm)"
                          : "var(--as-ink-muted)",
                      }}
                    >
                      <Star
                        className="h-3.5 w-3.5"
                        fill={page.isFavorite ? "currentColor" : "none"}
                      />
                    </button>
                    {workspace.notes.length > 1 && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          handleDeleteNote(page.id);
                        }}
                        className="hidden rounded p-0.5 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]"
                        style={{ color: "var(--as-warm)" }}
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* 右侧混合 Markdown 编辑器 */}
      <section className="as-card flex min-w-0 flex-1 flex-col rounded-2xl p-6">
        {!currentNote ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <p className="text-sm" style={{ color: "var(--as-ink-muted)" }}>
              {t("newNote")}
            </p>
            <button
              type="button"
              onClick={handleCreateNote}
              className="as-btn-primary rounded-xl px-4 py-2 text-sm font-medium"
            >
              + {t("newNote")}
            </button>
          </div>
        ) : (
          <>
            {/* 顶栏：第一行标题 + 星标；第二行文件夹归属 + 模式切换 + 操作 */}
            <div
              className="mb-4 flex flex-col gap-3 border-b pb-4"
              style={{ borderColor: "var(--as-border)" }}
            >
              <div className="relative flex min-w-0 items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setEmojiMenuOpen((v) => !v)}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xl transition hover:bg-[var(--as-surface-subtle)]"
                >
                  {currentNote.icon}
                </button>
                {emojiMenuOpen && (
                  <div className="as-card absolute top-11 left-0 z-20 flex gap-1 rounded-xl p-1.5 shadow-lg">
                    {EMOJI_CHOICES.map((em) => (
                      <button
                        key={em}
                        type="button"
                        onClick={() => {
                          store.updateNotePage(currentNote.id, { icon: em });
                          setEmojiMenuOpen(false);
                        }}
                        className="rounded-lg p-1.5 text-lg hover:bg-[var(--as-surface-subtle)]"
                      >
                        {em}
                      </button>
                    ))}
                  </div>
                )}
                <input
                  value={currentNote.title}
                  onChange={(e) =>
                    store.updateNotePage(currentNote.id, { title: e.target.value })
                  }
                  className="min-w-0 flex-1 bg-transparent text-xl font-bold outline-none"
                />
                <button
                  type="button"
                  data-testid="notes-favorite-btn"
                  onClick={() => store.toggleNoteFavorite(currentNote.id)}
                  title={isZh ? "加入/取消最爱" : "Toggle Favorite"}
                  className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                  style={
                    currentNote.isFavorite
                      ? {
                          color: "var(--as-warm)",
                          borderColor: "var(--as-warm-border)",
                          backgroundColor: "var(--as-warm-soft)",
                        }
                      : undefined
                  }
                >
                  <Star
                    className="h-3.5 w-3.5"
                    fill={currentNote.isFavorite ? "currentColor" : "none"}
                  />
                  <span>{isZh ? "最爱" : "Star"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  {/* 轻量一键文件夹切换胶囊 */}
                  <div
                    className="flex min-w-0 items-center gap-1 overflow-x-auto py-0.5 text-xs"
                    role="group"
                    aria-label={isZh ? "切换笔记文件夹" : "Move note to folder"}
                  >
                    <Folder
                      className="mr-0.5 h-3.5 w-3.5 shrink-0"
                      style={{ color: "var(--as-ink-muted)" }}
                    />
                    {folders.map((f) => {
                      const active = currentNote.folderId === f.id;
                      return (
                        <button
                          key={f.id}
                          type="button"
                          data-testid={`notes-move-folder-${f.id}`}
                          onClick={() => store.moveNoteToFolder(currentNote.id, f.id)}
                          className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]"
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
                          <span>{f.icon}</span>
                          <span>{f.name}</span>
                        </button>
                      );
                    })}
                    <button
                      type="button"
                      data-testid="notes-move-folder-unfiled"
                      onClick={() => store.moveNoteToFolder(currentNote.id, null)}
                      className="inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]"
                      style={
                        !currentNote.folderId
                          ? {
                              backgroundColor: "var(--as-accent-soft)",
                              borderColor: "var(--as-accent-border)",
                              color: "var(--as-accent)",
                            }
                          : {
                              backgroundColor: "transparent",
                              borderColor: "var(--as-hairline)",
                              color: "var(--as-ink-muted)",
                            }
                      }
                    >
                      {isZh ? "未分类" : "Unfiled"}
                    </button>
                  </div>

                  {/* 外部工具来源徽章 */}
                  {currentNote.external && (
                    <a
                      href={currentNote.external.url || "#"}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => {
                        if (!currentNote.external?.url) e.preventDefault();
                      }}
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:underline"
                      style={{
                        backgroundColor: "var(--as-accent-soft)",
                        color: "var(--as-accent)",
                      }}
                    >
                      <span>
                        {currentNote.external.label ?? currentNote.external.provider}
                      </span>
                      {currentNote.external.url && <span>↗</span>}
                    </a>
                  )}

                  {/* 来源网页徽章 */}
                  {currentNote.sourceUrl && (
                    <a
                      href={currentNote.sourceUrl}
                      target="_blank"
                      rel="noreferrer"
                      className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:underline"
                      style={{
                        backgroundColor: "var(--as-warm-soft)",
                        color: "var(--as-warm)",
                      }}
                    >
                      <ExternalLink className="h-3 w-3" />
                      <span className="max-w-44 truncate">
                        {currentNote.sourceUrl}
                      </span>
                    </a>
                  )}

                  {clipFeedback && (
                    <span
                      className="rounded-lg px-2 py-1 text-xs font-medium"
                      style={{
                        backgroundColor: "var(--as-sage-soft)",
                        color: "var(--as-sage)",
                      }}
                    >
                      {clipFeedback}
                    </span>
                  )}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div
                    className="inline-flex rounded-xl p-0.5"
                    style={{
                      backgroundColor: "var(--as-surface-subtle)",
                      border: "1px solid var(--as-border)",
                    }}
                  >
                    <button
                      type="button"
                      data-testid="notes-mode-blocks"
                      onClick={() => switchMode("blocks")}
                      style={
                        editorMode === "blocks"
                          ? {
                              backgroundColor: "var(--as-surface)",
                              color: "var(--as-accent)",
                            }
                          : { color: "var(--as-ink-secondary)" }
                      }
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                    >
                      <LayoutList className="h-3.5 w-3.5" />
                      <span>{t("modeBlocks")}</span>
                    </button>
                    <button
                      type="button"
                      data-testid="notes-mode-markdown"
                      onClick={() => switchMode("markdown")}
                      style={
                        editorMode === "markdown"
                          ? {
                              backgroundColor: "var(--as-surface)",
                              color: "var(--as-accent)",
                            }
                          : { color: "var(--as-ink-secondary)" }
                      }
                      className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition"
                    >
                      <FileCode2 className="h-3.5 w-3.5" />
                      <span>{t("modeMarkdown")}</span>
                    </button>
                  </div>

                  {editorMode === "blocks" && (
                    <div className="relative">
                      <button
                        type="button"
                        data-testid="notes-insert-block-btn"
                        onClick={() => setInsertMenuOpen((v) => !v)}
                        className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        <span>{t("insertBlock")}</span>
                      </button>
                      {insertMenuOpen && (
                        <div className="as-card absolute right-0 top-9 z-30 w-52 rounded-xl p-1.5 shadow-xl">
                          {blockDefs.map((def) => {
                            const Icon = def.icon;
                            return (
                              <button
                                key={def.type}
                                type="button"
                                onClick={() => handleInsertBlock(def.type)}
                                className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-[var(--as-surface-subtle)]"
                              >
                                <span className="flex items-center gap-2">
                                  <Icon className="h-3.5 w-3.5" />
                                  <span>{def.label}</span>
                                </span>
                                <span
                                  className="font-mono text-[10px]"
                                  style={{ color: "var(--as-ink-muted)" }}
                                >
                                  {def.shortcut}
                                </span>
                              </button>
                            );
                          })}
                        </div>
                      )}
                    </div>
                  )}

                  <MoreMenu
                    testId="notes-editor-more"
                    title={isZh ? "更多操作" : "More"}
                    items={[
                      {
                        id: "duplicate-note",
                        label: isZh ? "复制一份笔记" : "Duplicate Note",
                        icon: Copy,
                        onClick: handleDuplicateNote,
                      },
                      {
                        id: "export-md",
                        label: isZh ? "导出 Markdown (.md)" : "Export Markdown",
                        icon: Download,
                        onClick: handleExportMd,
                      },
                      ...(workspace.notes.length > 1
                        ? [
                            {
                              id: "delete-note",
                              label: isZh ? "删除当前笔记" : "Delete Note",
                              icon: Trash2,
                              danger: true,
                              onClick: () => handleDeleteNote(currentNote.id),
                            },
                          ]
                        : []),
                    ]}
                  />
                </div>
              </div>
            </div>

            {editorMode === "markdown" ? (
              <textarea
                data-testid="notes-markdown-textarea"
                value={rawMarkdown}
                onChange={(e) => handleRawMarkdownChange(e.target.value)}
                spellCheck={false}
                className="as-input min-h-[420px] flex-1 resize-none rounded-xl p-4 font-mono text-sm leading-relaxed"
              />
            ) : (
              <div className="flex-1 space-y-2 overflow-y-auto pr-1">
                {currentNote.blocks.map((block, index) => {
                  const isEditing = editingBlockId === block.id;
                  const linked = resolveLinkedEntity(block.linkedEntityId);

                  return (
                    <div
                      key={block.id}
                      className="group relative rounded-xl px-2 py-1.5 transition hover:bg-[var(--as-surface-subtle)]/60"
                    >
                      <div className="flex items-start gap-2">
                        <div className="mt-1 flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                          <button
                            type="button"
                            onClick={() => handleMoveBlock(index, -1)}
                            disabled={index === 0}
                            className="rounded p-0.5 hover:bg-[var(--as-surface-hover)] disabled:opacity-30"
                          >
                            <ArrowUp className="h-3 w-3" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleMoveBlock(index, 1)}
                            disabled={index === currentNote.blocks.length - 1}
                            className="rounded p-0.5 hover:bg-[var(--as-surface-hover)] disabled:opacity-30"
                          >
                            <ArrowDown className="h-3 w-3" />
                          </button>
                        </div>

                        <div className="min-w-0 flex-1">
                          {block.blockType === "divider" ? (
                            <hr
                              className="my-2 border-t"
                              style={{ borderColor: "var(--as-border-strong)" }}
                            />
                          ) : block.blockType === "code" ? (
                            <div
                              className="rounded-xl border p-3 font-mono text-xs"
                              style={{
                                backgroundColor: "var(--as-surface-subtle)",
                                borderColor: "var(--as-border-strong)",
                              }}
                            >
                              <textarea
                                value={block.content}
                                rows={Math.max(2, block.content.split("\n").length)}
                                onChange={(e) =>
                                  handleBlockContentChange(block, e.target.value)
                                }
                                placeholder="// Code block..."
                                className="w-full resize-none bg-transparent font-mono text-xs leading-relaxed outline-none"
                              />
                            </div>
                          ) : (
                            <div
                              className={`flex items-start gap-2 ${
                                block.blockType === "quote"
                                  ? "border-l-3 pl-3 italic"
                                  : block.blockType === "callout"
                                    ? "rounded-xl border p-3"
                                    : ""
                              }`}
                              style={
                                block.blockType === "quote"
                                  ? {
                                      borderColor: "var(--as-accent)",
                                      color: "var(--as-ink-secondary)",
                                    }
                                  : block.blockType === "callout"
                                    ? {
                                        backgroundColor: "var(--as-accent-soft)",
                                        borderColor: "var(--as-accent-border)",
                                      }
                                    : undefined
                              }
                            >
                              {block.blockType === "todo" && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    const next = currentNote.blocks.map((b) =>
                                      b.id === block.id
                                        ? { ...b, checked: !b.checked }
                                        : b
                                    );
                                    updateBlocks(next);
                                  }}
                                  className="mt-1 shrink-0"
                                  style={{
                                    color: block.checked
                                      ? "var(--as-sage)"
                                      : "var(--as-ink-muted)",
                                  }}
                                >
                                  {block.checked ? (
                                    <CheckSquare className="h-4 w-4" />
                                  ) : (
                                    <Square className="h-4 w-4" />
                                  )}
                                </button>
                              )}

                              {block.blockType === "bullet" && (
                                <span
                                  className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full"
                                  style={{ backgroundColor: "var(--as-accent)" }}
                                />
                              )}

                              <div className="min-w-0 flex-1">
                                {isEditing || !block.content ? (
                                  <input
                                    autoFocus={isEditing}
                                    value={block.content}
                                    onFocus={() => setEditingBlockId(block.id)}
                                    onBlur={() => setEditingBlockId(null)}
                                    onChange={(e) =>
                                      handleBlockContentChange(block, e.target.value)
                                    }
                                    onKeyDown={(e) => {
                                      if (e.key === "Enter") {
                                        e.preventDefault();
                                        handleInsertBlock("paragraph", index);
                                      }
                                    }}
                                    placeholder={
                                      block.blockType === "h1"
                                        ? t("blockH1")
                                        : block.blockType === "h2"
                                          ? t("blockH2")
                                          : isZh
                                            ? "写点什么..."
                                            : "Write something..."
                                    }
                                    className={`w-full bg-transparent outline-none ${
                                      block.blockType === "h1"
                                        ? "text-xl font-bold"
                                        : block.blockType === "h2"
                                          ? "text-base font-semibold"
                                          : "text-sm leading-relaxed"
                                    } ${block.checked ? "line-through opacity-55" : ""}`}
                                  />
                                ) : (
                                  <div
                                    onClick={() => setEditingBlockId(block.id)}
                                    className={`cursor-text ${
                                      block.blockType === "h1"
                                        ? "text-xl font-bold"
                                        : block.blockType === "h2"
                                          ? "text-base font-semibold"
                                          : "text-sm leading-relaxed"
                                    } ${block.checked ? "line-through opacity-55" : ""}`}
                                  >
                                    <InlineMarkdownText text={block.content} />
                                  </div>
                                )}

                                {linked && (
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onNavigate(
                                        linked.kind === "task" ? "tasks" : "calendar"
                                      )
                                    }
                                    className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-medium"
                                    style={{
                                      backgroundColor: "var(--as-accent-soft)",
                                      color: "var(--as-accent)",
                                    }}
                                  >
                                    {linked.kind === "task" ? (
                                      <CheckSquare className="h-3 w-3" />
                                    ) : (
                                      <CalendarDays className="h-3 w-3" />
                                    )}
                                    <span>{linked.label}</span>
                                    {linked.sub && (
                                      <span className="opacity-70">{linked.sub}</span>
                                    )}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {slashBlockId === block.id && (
                            <div className="as-card mt-1 grid grid-cols-3 gap-1 rounded-xl p-1.5 shadow-lg">
                              {blockDefs.map((def) => {
                                const Icon = def.icon;
                                return (
                                  <button
                                    key={def.type}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handleChangeBlockType(block.id, def.type);
                                    }}
                                    className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--as-surface-subtle)]"
                                  >
                                    <Icon className="h-3.5 w-3.5" />
                                    <span>{def.label}</span>
                                  </button>
                                );
                              })}
                            </div>
                          )}

                          {linkBlockId === block.id && (
                            <div className="as-card mt-1.5 max-h-44 overflow-y-auto rounded-xl p-2 shadow-lg">
                              <div
                                className="mb-1 text-[11px] font-semibold"
                                style={{ color: "var(--as-ink-muted)" }}
                              >
                                {t("linkEntity")}
                              </div>
                              {workspace.tasks.slice(0, 6).map((task) => (
                                <button
                                  key={task.id}
                                  type="button"
                                  onClick={() => {
                                    const next = currentNote.blocks.map((b) =>
                                      b.id === block.id
                                        ? { ...b, linkedEntityId: task.id }
                                        : b
                                    );
                                    updateBlocks(next);
                                    setLinkBlockId(null);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-[var(--as-surface-subtle)]"
                                >
                                  <CheckSquare className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">{task.title}</span>
                                </button>
                              ))}
                              {workspace.events.slice(0, 4).map((ev) => (
                                <button
                                  key={ev.id}
                                  type="button"
                                  onClick={() => {
                                    const next = currentNote.blocks.map((b) =>
                                      b.id === block.id
                                        ? { ...b, linkedEntityId: ev.id }
                                        : b
                                    );
                                    updateBlocks(next);
                                    setLinkBlockId(null);
                                  }}
                                  className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-[var(--as-surface-subtle)]"
                                >
                                  <CalendarDays className="h-3.5 w-3.5 shrink-0" />
                                  <span className="truncate">
                                    {ev.title} ({ev.startTime})
                                  </span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          {block.blockType === "todo" && !block.linkedEntityId && (
                            <button
                              type="button"
                              onClick={() => handleConvertTodoToTask(block)}
                              className="rounded-lg px-2 py-1 text-[11px] font-medium"
                              style={{
                                backgroundColor: "var(--as-accent-soft)",
                                color: "var(--as-accent)",
                              }}
                            >
                              {t("convertToTask")}
                            </button>
                          )}
                          <button
                            type="button"
                            title={t("linkEntity")}
                            onClick={() =>
                              setLinkBlockId((cur) =>
                                cur === block.id ? null : block.id
                              )
                            }
                            className="rounded-lg p-1 hover:bg-[var(--as-surface-hover)]"
                            style={{ color: "var(--as-ink-muted)" }}
                          >
                            <AtSign className="h-3.5 w-3.5" />
                          </button>
                          <button
                            type="button"
                            onClick={() => handleDeleteBlock(block.id)}
                            className="rounded-lg p-1 hover:bg-[var(--as-warm-soft)]"
                            style={{ color: "var(--as-warm)" }}
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {/* 底部轻量字数统计与预计阅读时间 */}
            <div
              data-testid="notes-word-count"
              className="mt-3 flex items-center justify-between border-t pt-2.5 text-[11px] tabular-nums"
              style={{
                borderColor: "var(--as-hairline)",
                color: "var(--as-ink-muted)",
              }}
            >
              <div className="flex items-center gap-2">
                <span>
                  {isZh ? `${noteStats.words} 字` : `${noteStats.words} words`}
                </span>
                <span>·</span>
                <span>
                  {noteStats.words === 0
                    ? isZh
                      ? "预计阅读 < 1 分钟"
                      : "< 1 min read"
                    : isZh
                      ? `预计阅读 ${noteStats.readMinutes} 分钟`
                      : `~${noteStats.readMinutes} min read`}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span>
                  {currentNote.blocks.length} {isZh ? "段" : "blocks"}
                </span>
                {currentNote.updatedAt && (
                  <>
                    <span>·</span>
                    <span>{currentNote.updatedAt}</span>
                  </>
                )}
              </div>
            </div>
          </>
        )}
      </section>

      {/* 网页快速剪藏弹窗 */}
      {clipModalOpen && (
        <div
          onClick={() => setClipModalOpen(false)}
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4 backdrop-blur-[1px]"
        >
          <form
            onClick={(e) => e.stopPropagation()}
            onSubmit={(e) => void handleWebClipSubmit(e)}
            className="as-card w-full max-w-lg rounded-2xl p-6 shadow-2xl"
          >
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4" style={{ color: "var(--as-warm)" }} />
                <h3 className="text-base font-semibold">
                  {isZh ? "收藏网页" : "Save Web"}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setClipModalOpen(false)}
                className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="space-y-3 text-xs">
              <label className="block">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "网址" : "URL"}
                </span>
                <input
                  autoFocus
                  required
                  data-testid="web-clip-url-input"
                  value={clipUrl}
                  onChange={(e) => setClipUrl(e.target.value)}
                  placeholder="https://example.com"
                  className="as-input mt-1 w-full rounded-xl px-3 py-2 text-sm"
                />
              </label>

              <label className="block">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "标题（可留空）" : "Title (optional)"}
                </span>
                <input
                  data-testid="web-clip-title-input"
                  value={clipTitleOverride}
                  onChange={(e) => setClipTitleOverride(e.target.value)}
                  placeholder={isZh ? "留空自动获取" : "Auto-detected if empty"}
                  className="as-input mt-1 w-full rounded-xl px-3 py-2"
                />
              </label>

              <label className="block">
                <span style={{ color: "var(--as-ink-muted)" }}>
                  {isZh ? "备注（可选）" : "Notes (optional)"}
                </span>
                <textarea
                  rows={4}
                  data-testid="web-clip-memo-input"
                  value={clipMemo}
                  onChange={(e) => setClipMemo(e.target.value)}
                  placeholder={
                    isZh ? "写下想法或摘录..." : "Write notes or highlights..."
                  }
                  className="as-input mt-1 w-full resize-none rounded-xl px-3 py-2"
                />
              </label>
            </div>

            <div className="mt-5 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setClipModalOpen(false)}
                className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs"
              >
                {t("cancel")}
              </button>
              <button
                type="submit"
                data-testid="web-clip-submit-btn"
                disabled={clipping || !clipUrl.trim()}
                className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-45"
              >
                {clipping
                  ? isZh
                    ? "保存中..."
                    : "Saving..."
                  : isZh
                    ? "保存"
                    : "Save"}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
