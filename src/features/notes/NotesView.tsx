import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown, ArrowSquareOut, ArrowUp, At, CalendarDots, Check, CheckSquare, Clock, Code, Copy, DownloadSimple,
  FileCode, Folder, FolderPlus, Globe, Image as ImageIcon, ListBullets, MagnifyingGlass, MagnifyingGlassPlus,
  Minus, Notebook, Plus, Quotes, Rows, Sparkle, Square, Star, TextHOne, TextHTwo, Trash, UploadSimple, X,
} from "@phosphor-icons/react";
import { DEFAULT_FOLDERS } from "@shared/api/seed";
import { clipWebpageUrl, copyTextNative, readNoteAttachment, saveNoteAttachment } from "@shared/api/tauriBridge";
import { MoreMenu } from "@shared/components/MoreMenu";
import { ModalShell, pillStyle } from "@shared/components/UiPrimitives";
import type { WorkspaceStore } from "@shared/stores/useWorkspace";
import type { BlockType, NavTab, NoteBlock } from "@shared/types/workspace";
import { getEntityRelations, resolveWikilinkTarget } from "@shared/utils/brain";
import { createId, getTodayISO } from "@shared/utils/date";
import { tokenizeCode } from "./codeHighlight";
import { blocksToMarkdown, detectMarkdownPrefix, markdownToBlocks, parseInlineMarkdown } from "./markdown";

interface NotesViewProps {
  store: WorkspaceStore;
  activeNoteId: string | null;
  onSelectNote: (id: string) => void;
  onNavigate: (tab: NavTab) => void;
}

const EMOJI_CHOICES = ["📝", "📐", "🚀", "📅", "💡", "🎯", "📚", "🌐"];
const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
const ALLOWED_IMAGE_MIME = new Set(["image/png", "image/jpeg", "image/jpg", "image/webp", "image/gif"]);

function readFileAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = String(reader.result ?? "");
      const idx = result.indexOf(",");
      resolve(idx >= 0 ? result.slice(idx + 1) : result);
    };
    reader.onerror = () => reject(new Error("读取图片文件失败"));
    reader.readAsDataURL(file);
  });
}

function NoteImageBlock({
  path,
  isZh,
  onPreview,
  onDelete,
}: {
  path: string;
  isZh: boolean;
  onPreview: (src: string) => void;
  onDelete: () => void;
}) {
  const [src, setSrc] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFailed(false);
    void readNoteAttachment(path)
      .then((resolved) => {
        if (!active) return;
        if (resolved) setSrc(resolved);
        else setFailed(true);
      })
      .catch(() => {
        if (active) setFailed(true);
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => { active = false; };
  }, [path]);

  if (loading) {
    return (
      <div className="as-note-img-frame flex h-36 items-center justify-center rounded-xl text-xs" style={{ color: "var(--as-ink-muted)" }}>
        {isZh ? "正在加载图片..." : "Loading image..."}
      </div>
    );
  }

  if (failed || !src) {
    return (
      <div className="as-note-img-frame flex items-center justify-between gap-3 rounded-xl px-3.5 py-3 text-xs" style={{ color: "var(--as-ink-muted)" }}>
        <span className="flex items-center gap-2 truncate">
          <ImageIcon className="h-4 w-4 shrink-0" />
          <span className="truncate">{isZh ? `无法加载本地图片（${path}）` : `Unable to load image (${path})`}</span>
        </span>
        <button type="button" onClick={onDelete} className="as-btn-ghost shrink-0 rounded-lg px-2 py-1 text-[11px]">{isZh ? "移除" : "Remove"}</button>
      </div>
    );
  }

  return (
    <div className="as-note-img-frame group/img relative inline-block max-w-full overflow-hidden rounded-xl">
      <img
        src={src}
        alt={isZh ? "笔记图片" : "Note attachment"}
        loading="lazy"
        onClick={() => onPreview(src)}
        className="block max-h-[420px] max-w-full cursor-zoom-in rounded-xl object-contain"
      />
      <div className="pointer-events-none absolute top-2 right-2 flex items-center gap-1 opacity-0 transition group-hover/img:pointer-events-auto group-hover/img:opacity-100">
        <button
          type="button"
          title={isZh ? "放大查看" : "Zoom"}
          onClick={(e) => { e.stopPropagation(); onPreview(src); }}
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-white backdrop-blur-xs transition hover:bg-black/80"
        >
          <MagnifyingGlassPlus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          title={isZh ? "删除图片" : "Delete image"}
          onClick={(e) => { e.stopPropagation(); onDelete(); }}
          className="flex h-7 w-7 items-center justify-center rounded-lg bg-black/65 text-white backdrop-blur-xs transition hover:bg-red-600/90"
        >
          <Trash className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

function NoteCodeBlock({
  block,
  isEditing,
  isZh,
  onStartEdit,
  onEndEdit,
  onChange,
}: {
  block: NoteBlock;
  isEditing: boolean;
  isZh: boolean;
  onStartEdit: () => void;
  onEndEdit: () => void;
  onChange: (value: string) => void;
}) {
  const [copied, setCopied] = useState(false);
  const highlighted = useMemo(() => tokenizeCode(block.content), [block.content]);
  const showEditor = isEditing || !block.content.trim();

  const handleCopy = () => {
    void copyTextNative(highlighted.body || block.content).then((ok) => {
      if (!ok) return;
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    });
  };

  return (
    <div className="as-code-block overflow-hidden rounded-xl border">
      <div className="as-code-header flex items-center justify-between px-3 py-1.5 text-[11px]">
        <span className="font-mono font-medium tracking-wide uppercase" style={{ color: "var(--as-ink-muted)" }}>
          {highlighted.label}
        </span>
        <button
          type="button"
          onMouseDown={(e) => e.preventDefault()}
          onClick={handleCopy}
          className="as-btn-ghost inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[11px] font-medium"
        >
          {copied ? <Check className="h-3 w-3" weight="bold" style={{ color: "var(--as-sage)" }} /> : <Copy className="h-3 w-3" />}
          <span>{copied ? (isZh ? "已复制" : "Copied") : (isZh ? "复制代码" : "Copy")}</span>
        </button>
      </div>
      {showEditor ? (
        <textarea
          autoFocus={isEditing}
          value={block.content}
          rows={Math.max(3, block.content.split("\n").length)}
          spellCheck={false}
          onFocus={onStartEdit}
          onBlur={onEndEdit}
          onChange={(e) => onChange(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Tab") {
              e.preventDefault();
              const el = e.currentTarget;
              const start = el.selectionStart;
              const end = el.selectionEnd;
              const next = `${block.content.slice(0, start)}  ${block.content.slice(end)}`;
              onChange(next);
              window.requestAnimationFrame(() => {
                el.selectionStart = el.selectionEnd = start + 2;
              });
            }
          }}
          placeholder={isZh ? "// 输入代码（首行可写 // lang: ts 指定语言）" : "// Write code (optional first line: // lang: ts)"}
          className="w-full resize-none bg-transparent px-3.5 py-3 font-mono text-xs leading-relaxed outline-none"
        />
      ) : (
        <pre
          onClick={onStartEdit}
          className="as-code-pre cursor-text overflow-x-auto px-3.5 py-3 font-mono text-xs leading-relaxed"
        >
          <code>
            {highlighted.tokens.map((tok, idx) => (
              <span key={idx} className={`code-tok-${tok.type}`}>{tok.text}</span>
            ))}
          </code>
        </pre>
      )}
    </div>
  );
}

function InlineMarkdownText({ text, className = "", onWikilink }: { text: string; className?: string; onWikilink?: (target: string) => void }) {
  if (!text.trim()) return <span className={className} style={{ color: "var(--as-ink-muted)" }}>...</span>;
  const renderWithWiki = (raw: string, keyPrefix: string) => {
    if (!raw.includes("[[")) return <span key={keyPrefix}>{raw}</span>;
    const parts = raw.split(/(\[\[[^\[\]\n]+?\]\])/g);
    return (
      <span key={keyPrefix}>
        {parts.map((part, idx) => {
          const m = part.match(/^\[\[([^\[\]\n]+?)\]\]$/);
          if (!m) return <span key={idx}>{part}</span>;
          const [target, alias] = m[1].split("|");
          return (
            <button
              key={idx}
              type="button"
              onClick={(e) => { e.stopPropagation(); onWikilink?.(target.trim()); }}
              className="mx-0.5 inline-flex items-center rounded px-1.5 py-0.2 text-[0.9em] font-medium underline decoration-dotted underline-offset-4 transition hover:opacity-85"
              style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}
            >
              {alias?.trim() || target.trim()}
            </button>
          );
        })}
      </span>
    );
  };
  return (
    <span className={className}>
      {parseInlineMarkdown(text).map((tok, i) => {
        if (tok.kind === "bold") return <strong key={i} className="font-semibold">{tok.text}</strong>;
        if (tok.kind === "italic") return <em key={i} className="italic">{tok.text}</em>;
        if (tok.kind === "strike") return <del key={i} className="opacity-65">{tok.text}</del>;
        if (tok.kind === "code") {
          return (
            <code key={i} className="rounded px-1.5 py-0.5 font-mono text-[0.88em]" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
              {tok.text}
            </code>
          );
        }
        if (tok.kind === "link" && tok.href) {
          return (
            <a key={i} href={tok.href} target="_blank" rel="noreferrer" onClick={(e) => e.stopPropagation()} className="underline decoration-dotted underline-offset-4" style={{ color: "var(--as-accent-text, var(--as-accent))" }}>
              {tok.text}
            </a>
          );
        }
        return renderWithWiki(tok.text, `t-${i}`);
      })}
    </span>
  );
}

const mergePreservedLinks = (parsed: NoteBlock[], existing: NoteBlock[]) => {
  const linkByContent = new Map(existing.filter((b) => b.linkedEntityId && b.content.trim()).map((b) => [b.content.trim(), b.linkedEntityId!]));
  return parsed.map((b) => {
    const linkedEntityId = linkByContent.get(b.content.trim());
    return linkedEntityId ? { ...b, linkedEntityId } : b;
  });
};

export function NotesView({ store, activeNoteId, onSelectNote, onNavigate }: NotesViewProps) {
  const { workspace, locale, t } = store;
  const isZh = locale === "zh-CN";
  const folders = workspace.folders ?? DEFAULT_FOLDERS;

  const [scope, setScope] = useState<string>("all");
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
  const [clipModalOpen, setClipModalOpen] = useState(false);
  const [clipUrl, setClipUrl] = useState("");
  const [clipTitleOverride, setClipTitleOverride] = useState("");
  const [clipMemo, setClipMemo] = useState("");
  const [clipping, setClipping] = useState(false);
  const [clipFeedback, setClipFeedback] = useState<string | null>(null);
  const [isDraggingImage, setIsDraggingImage] = useState(false);
  const [previewImageSrc, setPreviewImageSrc] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const imageFileInputRef = useRef<HTMLInputElement | null>(null);
  const pendingImageInsertIndexRef = useRef<number | undefined>(undefined);

  useEffect(() => {
    if (!previewImageSrc) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setPreviewImageSrc(null);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [previewImageSrc]);

  const flash = (msg: string) => {
    setClipFeedback(msg);
    window.setTimeout(() => setClipFeedback(null), 2800);
  };

  const blockDefs: { type: BlockType; label: string; shortcut: string; icon: typeof Notebook }[] = [
    { type: "h1", label: t("blockH1"), shortcut: "# ", icon: TextHOne },
    { type: "h2", label: t("blockH2"), shortcut: "## ", icon: TextHTwo },
    { type: "paragraph", label: t("blockParagraph"), shortcut: "Text", icon: Notebook },
    { type: "todo", label: t("blockTodo"), shortcut: "[ ] ", icon: CheckSquare },
    { type: "bullet", label: t("blockBullet"), shortcut: "- ", icon: ListBullets },
    { type: "quote", label: t("blockQuote"), shortcut: "> ", icon: Quotes },
    { type: "callout", label: t("blockCallout"), shortcut: "!Note", icon: Sparkle },
    { type: "code", label: t("blockCode"), shortcut: "```", icon: Code },
    { type: "image", label: t("blockImage"), shortcut: "Ctrl+V", icon: ImageIcon },
    { type: "divider", label: t("blockDivider"), shortcut: "---", icon: Minus },
  ];

  const favoriteCount = useMemo(() => workspace.notes.filter((n) => n.isFavorite).length, [workspace.notes]);

  const filteredNotes = useMemo(() => {
    const q = search.trim().toLowerCase();
    let list = [...workspace.notes];
    if (scope === "favorites") list = list.filter((n) => n.isFavorite);
    else if (scope === "recents") list = list.sort((a, b) => (b.lastOpenedAt ?? 0) - (a.lastOpenedAt ?? 0)).slice(0, 6);
    else if (scope !== "all") list = list.filter((n) => n.folderId === scope);
    if (q) list = list.filter((n) => n.title.toLowerCase().includes(q) || n.blocks.some((b) => b.content.toLowerCase().includes(q)));
    return list;
  }, [workspace.notes, scope, search]);

  const currentNote = useMemo(
    () => (activeNoteId ? workspace.notes.find((n) => n.id === activeNoteId) : undefined) ?? filteredNotes[0] ?? workspace.notes[0] ?? null,
    [workspace.notes, filteredNotes, activeNoteId]
  );

  const noteRelations = useMemo(
    () => (currentNote ? getEntityRelations(workspace, currentNote.id) : []),
    [workspace, currentNote?.id]
  );

  const handleOpenWikilink = (target: string) => {
    const resolved = resolveWikilinkTarget(workspace, target);
    if (!resolved) {
      const created = store.addNotePage(target, "📝", undefined, { folderId: currentNote?.folderId ?? "f-work" });
      selectAndTouchNote(created.id);
      return;
    }
    if (resolved.kind === "note") selectAndTouchNote(resolved.id);
    else if (resolved.kind === "task") onNavigate("tasks");
    else if (resolved.kind === "event") onNavigate("calendar");
  };

  const noteStats = useMemo(() => {
    if (!currentNote) return { words: 0, readMinutes: 0 };
    const text =
      editorMode === "markdown"
        ? rawMarkdown
        : currentNote.blocks
            .filter((b) => b.blockType !== "image")
            .map((b) => b.content)
            .join("\n");
    const cjk = (text.match(/[\u4e00-\u9fff\u3400-\u4dbf]/g) ?? []).length;
    const latin = (text.replace(/[\u4e00-\u9fff\u3400-\u4dbf]/g, " ").match(/[A-Za-z0-9_'-]+/g) ?? []).length;
    const words = cjk + latin;
    return { words, readMinutes: words === 0 ? 0 : Math.max(1, Math.ceil(cjk / 350 + latin / 220)) };
  }, [currentNote, editorMode, rawMarkdown]);

  useEffect(() => {
    if (currentNote && editorMode === "markdown") setRawMarkdown(blocksToMarkdown(currentNote.blocks));
  }, [currentNote?.id, editorMode]);

  const selectAndTouchNote = (id: string) => { onSelectNote(id); store.touchNoteOpened(id); };
  const updateBlocks = (blocks: NoteBlock[]) => currentNote && store.updateNotePage(currentNote.id, { blocks });

  const switchMode = (nextMode: "blocks" | "markdown") => {
    if (!currentNote || nextMode === editorMode) return;
    if (nextMode === "markdown") setRawMarkdown(blocksToMarkdown(currentNote.blocks));
    else updateBlocks(mergePreservedLinks(markdownToBlocks(rawMarkdown), currentNote.blocks));
    setEditorMode(nextMode);
  };

  const handleCreateNote = () => {
    const folderId = !["all", "favorites", "recents"].includes(scope) ? scope : "f-work";
    const created = store.addNotePage(t("newNote"), "📝", undefined, { folderId, isFavorite: scope === "favorites" });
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
      const { page } = await clipWebpageUrl(clipUrl.trim());
      const finalTitle = clipTitleOverride.trim() || page.title;
      const blocks: NoteBlock[] = [
        { id: createId("b"), blockType: "h1", content: finalTitle },
        { id: createId("b"), blockType: "callout", content: `${isZh ? "网页来源" : "Source"}：[${page.url}](${page.url}) · ${getTodayISO()}` },
        ...(page.description ? [{ id: createId("b"), blockType: "quote" as BlockType, content: page.description }] : []),
        ...page.paragraphs.map((p) => ({ id: createId("b"), blockType: "paragraph" as BlockType, content: p })),
        ...(clipMemo.trim() ? [{ id: createId("b"), blockType: "h2" as BlockType, content: isZh ? "个人批注与速记" : "Quick Notes" }, ...markdownToBlocks(clipMemo.trim())] : []),
        { id: createId("b"), blockType: "todo", content: isZh ? "整理网页重点并跟进下一步行动" : "Review clipped highlights", checked: false },
      ];
      const created = store.addNotePage(finalTitle, "🌐", blocks, { folderId: "f-clips", sourceUrl: page.url });
      selectAndTouchNote(created.id);
      setScope("f-clips");
      setEditorMode("blocks");
      setClipUrl(""); setClipTitleOverride(""); setClipMemo(""); setClipModalOpen(false);
      flash(isZh ? "已收藏到网页剪藏" : "Saved to Web Clips");
    } finally {
      setClipping(false);
    }
  };

  const handleDeleteNote = (id: string) => {
    store.deleteNotePage(id);
    const remaining = workspace.notes.find((n) => n.id !== id);
    if (remaining) onSelectNote(remaining.id);
  };

  const handleDuplicateNote = () => {
    if (!currentNote) return;
    const now = Date.now();
    const created = store.addNotePage(
      `${currentNote.title}${isZh ? "（副本）" : " (Copy)"}`,
      currentNote.icon,
      currentNote.blocks.map((b) => ({ ...b, id: createId("b"), updatedAt: now })),
      { folderId: currentNote.folderId ?? "f-work", isFavorite: false, sourceUrl: currentNote.sourceUrl }
    );
    selectAndTouchNote(created.id);
    setEditorMode("blocks");
    flash(isZh ? "已复制一份笔记" : "Note duplicated");
  };

  const handleExportMd = () => {
    if (!currentNote) return;
    const blob = new Blob([editorMode === "markdown" ? rawMarkdown : blocksToMarkdown(currentNote.blocks)], { type: "text/markdown;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url; a.download = `${currentNote.title || "note"}.md`; a.click();
    URL.revokeObjectURL(url);
  };

  const handleImportMdFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    if (!files.length) return;
    let lastId: string | null = null;
    for (const file of files) {
      const page = store.addNotePage(file.name.replace(/\.(md|markdown|txt)$/i, ""), "📄", markdownToBlocks(await file.text()), { folderId: "f-work" });
      lastId = page.id;
    }
    if (lastId) { selectAndTouchNote(lastId); setEditorMode("blocks"); }
    flash(isZh ? `已一键导入 ${files.length} 篇笔记` : `Imported ${files.length} ${files.length === 1 ? "note" : "notes"}`);
    e.target.value = "";
  };

  const handleAttachImageFiles = async (files: File[], afterIndex?: number) => {
    if (!currentNote || !files.length) return;
    const valid = files.filter((f) => {
      const mime = (f.type || "").toLowerCase();
      if (!ALLOWED_IMAGE_MIME.has(mime)) {
        flash(isZh ? "仅支持 PNG / JPG / WebP / GIF 图片" : "Only PNG, JPG, WebP, or GIF supported");
        return false;
      }
      if (f.size > MAX_IMAGE_BYTES) {
        flash(isZh ? "单张图片不能超过 10MB" : "Image exceeds 10MB limit");
        return false;
      }
      return true;
    });
    if (!valid.length) return;

    const insertedBlocks: NoteBlock[] = [];
    for (const file of valid) {
      try {
        const b64 = await readFileAsBase64(file);
        const saved = await saveNoteAttachment(b64, file.type || "image/png", file.name);
        insertedBlocks.push({
          id: createId("b"),
          blockType: "image",
          content: saved.relativePath,
        });
      } catch (err) {
        flash(
          isZh
            ? `保存图片失败：${err instanceof Error ? err.message : String(err)}`
            : `Failed to save image: ${err instanceof Error ? err.message : String(err)}`
        );
      }
    }
    if (!insertedBlocks.length) return;

    const activeIdx =
      afterIndex !== undefined
        ? afterIndex
        : editingBlockId
          ? currentNote.blocks.findIndex((b) => b.id === editingBlockId)
          : -1;
    const next = [...currentNote.blocks];
    const insertAt = activeIdx >= 0 ? activeIdx + 1 : next.length;
    next.splice(insertAt, 0, ...insertedBlocks);
    updateBlocks(next);
    flash(
      isZh
        ? insertedBlocks.length === 1 ? "已插入本地图片" : `已插入 ${insertedBlocks.length} 张本地图片`
        : insertedBlocks.length === 1 ? "Image attached" : `${insertedBlocks.length} images attached`
    );
  };

  const handleImageFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files ?? []);
    const afterIdx = pendingImageInsertIndexRef.current;
    pendingImageInsertIndexRef.current = undefined;
    e.target.value = "";
    if (files.length) await handleAttachImageFiles(files, afterIdx);
  };

  const handleEditorPaste = (e: React.ClipboardEvent) => {
    if (!currentNote || editorMode !== "blocks") return;
    const items = Array.from(e.clipboardData?.items ?? []);
    const imageFiles = items
      .filter((it) => it.kind === "file" && it.type.startsWith("image/"))
      .map((it) => it.getAsFile())
      .filter((f): f is File => Boolean(f));
    if (!imageFiles.length) return;
    e.preventDefault();
    void handleAttachImageFiles(imageFiles);
  };

  const handleEditorDrop = (e: React.DragEvent) => {
    setIsDraggingImage(false);
    if (!currentNote || editorMode !== "blocks") return;
    const files = Array.from(e.dataTransfer?.files ?? []).filter((f) => f.type.startsWith("image/"));
    if (!files.length) return;
    e.preventDefault();
    void handleAttachImageFiles(files);
  };

  const handleInsertBlock = (type: BlockType, afterIndex?: number) => {
    if (!currentNote) return;
    if (type === "image") {
      pendingImageInsertIndexRef.current = afterIndex;
      setInsertMenuOpen(false);
      imageFileInputRef.current?.click();
      return;
    }
    const newBlock: NoteBlock = { id: createId("b"), blockType: type, content: "", checked: type === "todo" ? false : undefined };
    const next = [...currentNote.blocks];
    if (afterIndex !== undefined) next.splice(afterIndex + 1, 0, newBlock); else next.push(newBlock);
    updateBlocks(next);
    setEditingBlockId(newBlock.id);
    setInsertMenuOpen(false);
  };

  const handleBlockContentChange = (block: NoteBlock, value: string) => {
    if (!currentNote) return;
    const prefixHit = detectMarkdownPrefix(value, block.blockType);
    if (prefixHit) {
      updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, blockType: prefixHit.blockType, content: prefixHit.content, checked: prefixHit.checked ?? b.checked } : b)));
      return;
    }
    if (value === "/") setSlashBlockId(block.id);
    else if (slashBlockId === block.id && !value.startsWith("/")) setSlashBlockId(null);
    updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, content: value } : b)));
  };

  const handleChangeBlockType = (blockId: string, nextType: BlockType) => {
    if (!currentNote) return;
    if (nextType === "image") {
      const idx = currentNote.blocks.findIndex((b) => b.id === blockId);
      updateBlocks(currentNote.blocks.map((b) => (b.id === blockId && b.content.startsWith("/") ? { ...b, content: "" } : b)));
      setSlashBlockId(null);
      pendingImageInsertIndexRef.current = idx >= 0 ? idx : undefined;
      imageFileInputRef.current?.click();
      return;
    }
    updateBlocks(currentNote.blocks.map((b) => (b.id === blockId ? { ...b, blockType: nextType, content: b.content.startsWith("/") ? "" : b.content, checked: nextType === "todo" ? Boolean(b.checked) : undefined } : b)));
    setSlashBlockId(null);
  };

  const handleMoveBlock = (index: number, delta: -1 | 1) => {
    if (!currentNote) return;
    const target = index + delta;
    if (target < 0 || target >= currentNote.blocks.length) return;
    const next = [...currentNote.blocks];
    next.splice(target, 0, next.splice(index, 1)[0]);
    updateBlocks(next);
  };

  const handleDeleteBlock = (blockId: string) => {
    if (!currentNote) return;
    const remaining = currentNote.blocks.filter((b) => b.id !== blockId);
    updateBlocks(remaining.length > 0 ? remaining : [{ id: createId("b"), blockType: "paragraph", content: "" }]);
  };

  const handleConvertTodoToTask = (block: NoteBlock) => {
    if (!currentNote || !block.content.trim()) return;
    const task = store.addTask({ title: block.content.trim(), priority: "medium", linkedNoteId: currentNote.id, tags: ["笔记转化"] });
    updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, linkedEntityId: task.id } : b)));
  };

  const resolveLinkedEntity = (entityId?: string) => {
    if (!entityId) return null;
    const task = workspace.tasks.find((item) => item.id === entityId);
    if (task) return { kind: "task" as const, label: task.title, sub: task.dueDate };
    const ev = workspace.events.find((item) => item.id === entityId);
    return ev ? { kind: "event" as const, label: ev.title, sub: `${ev.date} ${ev.startTime}` } : null;
  };

  const blockTextClass = (b: NoteBlock) =>
    `${b.blockType === "h1" ? "text-xl font-bold" : b.blockType === "h2" ? "text-base font-semibold" : "text-sm leading-relaxed"} ${b.checked ? "line-through opacity-55" : ""}`;

  return (
    <div className="flex h-full min-h-[620px] gap-5">
      {/* Left Navigation Sidebar */}
      <aside className="as-card flex w-72 shrink-0 flex-col rounded-2xl p-3.5">
        <div className="mb-2.5 flex items-center gap-1.5">
          <div className="relative flex-1">
            <MagnifyingGlass className="pointer-events-none absolute top-2 left-2.5 h-3.5 w-3.5" weight="bold" style={{ color: "var(--as-ink-muted)" }} />
            <input value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t("notesSearchPlaceholder")} className="as-input w-full rounded-xl py-1.5 pr-2.5 pl-8 text-xs" />
          </div>
          <button type="button" data-testid="notes-new-page-btn" onClick={handleCreateNote} title={t("newNote")} className="as-btn-primary rounded-xl p-1.5"><Plus className="h-4 w-4" weight="bold" /></button>
          <MoreMenu
            testId="notes-sidebar-more"
            title={isZh ? "更多操作" : "More"}
            items={[
              { id: "import-md", label: isZh ? "导入 Markdown (.md)" : "Import Markdown", icon: UploadSimple, onClick: () => fileInputRef.current?.click() },
              { id: "new-folder", label: isZh ? "新建文件夹" : "New Folder", icon: FolderPlus, onClick: () => setAddingFolder(true) },
            ]}
          />
        </div>

        <input ref={fileInputRef} type="file" multiple accept=".md,.markdown,.txt" onChange={(e) => void handleImportMdFile(e)} className="hidden" />
        <input ref={imageFileInputRef} type="file" multiple accept="image/png,image/jpeg,image/webp,image/gif" onChange={(e) => void handleImageFileInputChange(e)} className="hidden" />
        <button
          type="button"
          data-testid="notes-web-clip-btn"
          onClick={() => setClipModalOpen(true)}
          style={{ backgroundColor: "var(--as-warm-soft)", borderColor: "var(--as-warm-border)", color: "var(--as-warm)" }}
          className="mb-3 flex w-full items-center justify-center gap-1.5 rounded-xl border py-1.5 text-xs font-medium transition hover:opacity-90"
        >
          <Globe className="h-3.5 w-3.5" />
          <span>{isZh ? "收藏网页" : "Save Web"}</span>
        </button>

        {/* Smart Scopes */}
        <div className="mb-3 space-y-0.5">
          {([
            { id: "all", label: isZh ? "全部" : "All", icon: Notebook, count: workspace.notes.length },
            { id: "favorites", label: isZh ? "最爱" : "Favorites", icon: Star, count: favoriteCount },
            { id: "recents", label: isZh ? "最近" : "Recents", icon: Clock, count: Math.min(6, workspace.notes.length) },
          ] as const).map(({ id, label, icon: Icon, count }) => (
            <button
              key={id}
              type="button"
              data-testid={`notes-scope-${id}`}
              onClick={() => setScope(id)}
              style={scope === id ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : { color: "var(--as-ink-secondary)" }}
              className="flex w-full items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition hover:bg-[var(--as-surface-subtle)]"
            >
              <span className="flex items-center gap-2"><Icon className="h-3.5 w-3.5" weight={scope === id ? "fill" : "duotone"} /><span>{label}</span></span>
              <span className="tabular-nums text-[11px] opacity-70">{count}</span>
            </button>
          ))}
        </div>

        {/* Folders */}
        <div className="mb-3 border-t pt-2.5" style={{ borderColor: "var(--as-border)" }}>
          <div className="mb-1.5 flex items-center justify-between px-1">
            <span className="text-[11px] font-semibold" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "文件夹" : "Folders"}</span>
            <button type="button" data-testid="notes-add-folder-toggle" onClick={() => setAddingFolder((v) => !v)} title={isZh ? "新建文件夹" : "New Folder"} className="rounded p-0.5 hover:bg-[var(--as-surface-subtle)]" style={{ color: "var(--as-ink-muted)" }}>
              <FolderPlus className="h-3.5 w-3.5" />
            </button>
          </div>
          {addingFolder && (
            <div className="mb-2 flex gap-1">
              <input autoFocus data-testid="notes-new-folder-input" value={newFolderName} onChange={(e) => setNewFolderName(e.target.value)} onKeyDown={(e) => e.key === "Enter" && handleAddFolder()} placeholder={isZh ? "文件夹名称..." : "Folder name..."} className="as-input min-w-0 flex-1 rounded-lg px-2 py-1 text-xs" />
              <button type="button" data-testid="notes-new-folder-confirm" onClick={handleAddFolder} className="as-btn-primary rounded-lg px-2 py-1 text-xs">{t("add")}</button>
            </div>
          )}
          <div className="space-y-0.5">
            {folders.map((folder) => {
              const cnt = workspace.notes.filter((n) => n.folderId === folder.id).length;
              return (
                <div
                  key={folder.id}
                  data-testid={`notes-folder-${folder.id}`}
                  onClick={() => setScope(folder.id)}
                  style={scope === folder.id ? { backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" } : { color: "var(--as-ink-secondary)" }}
                  className="group flex cursor-pointer items-center justify-between rounded-xl px-2.5 py-1.5 text-xs font-medium transition hover:bg-[var(--as-surface-subtle)]"
                >
                  <span className="flex min-w-0 items-center gap-2"><span>{folder.icon}</span><span className="truncate">{folder.name}</span></span>
                  <div className="flex items-center gap-1">
                    <span className="tabular-nums text-[11px] opacity-70">{cnt}</span>
                    {!["f-work", "f-clips", "f-rss"].includes(folder.id) && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); store.deleteFolder(folder.id); if (scope === folder.id) setScope("all"); }} className="hidden rounded p-0.5 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}>
                        <Trash className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        {/* Filtered Notes */}
        <div className="flex-1 space-y-1 overflow-y-auto border-t pt-2.5" style={{ borderColor: "var(--as-border)" }}>
          {filteredNotes.length === 0 ? (
            <div className="py-6 text-center text-xs" style={{ color: "var(--as-ink-muted)" }}>{isZh ? "该分类暂无笔记" : "No notes in this view"}</div>
          ) : (
            filteredNotes.map((page) => {
              const selected = currentNote?.id === page.id;
              return (
                <div
                  key={page.id}
                  onClick={() => selectAndTouchNote(page.id)}
                  style={selected ? pillStyle(true) : { borderColor: "transparent" }}
                  className={`group flex cursor-pointer items-center justify-between gap-2 rounded-xl border px-2.5 py-2 text-xs transition ${selected ? "font-semibold" : "hover:bg-[var(--as-surface-subtle)]"}`}
                >
                  <div className="flex min-w-0 items-center gap-1.5"><span>{page.icon}</span><span className="truncate">{page.title}</span></div>
                  <div className="flex shrink-0 items-center gap-0.5">
                    <button type="button" title={isZh ? "收藏/取消最爱" : "Toggle Favorite"} onClick={(e) => { e.stopPropagation(); store.toggleNoteFavorite(page.id); }} className={`rounded p-0.5 transition ${page.isFavorite ? "opacity-100" : "opacity-0 group-hover:opacity-100"}`} style={{ color: page.isFavorite ? "var(--as-warm)" : "var(--as-ink-muted)" }}>
                      <Star className="h-3.5 w-3.5" weight={page.isFavorite ? "fill" : "regular"} />
                    </button>
                    {workspace.notes.length > 1 && (
                      <button type="button" onClick={(e) => { e.stopPropagation(); handleDeleteNote(page.id); }} className="hidden rounded p-0.5 transition group-hover:inline-flex hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}>
                        <Trash className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Editor */}
      <section className="as-card flex min-w-0 flex-1 flex-col rounded-2xl p-6">
        {!currentNote ? (
          <div className="flex flex-1 flex-col items-center justify-center gap-3">
            <p className="text-sm" style={{ color: "var(--as-ink-muted)" }}>{t("newNote")}</p>
            <button type="button" onClick={handleCreateNote} className="as-btn-primary rounded-xl px-4 py-2 text-sm font-medium">+ {t("newNote")}</button>
          </div>
        ) : (
          <>
            <div className="mb-4 flex flex-col gap-3 border-b pb-4" style={{ borderColor: "var(--as-border)" }}>
              <div className="relative flex min-w-0 items-center gap-2.5">
                <button type="button" onClick={() => setEmojiMenuOpen((v) => !v)} className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl text-xl transition hover:bg-[var(--as-surface-subtle)]">{currentNote.icon}</button>
                {emojiMenuOpen && (
                  <div className="as-card absolute top-11 left-0 z-20 flex gap-1 rounded-xl p-1.5 shadow-lg">
                    {EMOJI_CHOICES.map((em) => (
                      <button key={em} type="button" onClick={() => { store.updateNotePage(currentNote.id, { icon: em }); setEmojiMenuOpen(false); }} className="rounded-lg p-1.5 text-lg hover:bg-[var(--as-surface-subtle)]">{em}</button>
                    ))}
                  </div>
                )}
                <input value={currentNote.title} onChange={(e) => store.updateNotePage(currentNote.id, { title: e.target.value })} className="min-w-0 flex-1 bg-transparent text-xl font-bold outline-none" />
                <button
                  type="button"
                  data-testid="notes-favorite-btn"
                  onClick={() => store.toggleNoteFavorite(currentNote.id)}
                  title={isZh ? "加入/取消最爱" : "Toggle Favorite"}
                  className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                  style={currentNote.isFavorite ? { color: "var(--as-warm)", borderColor: "var(--as-warm-border)", backgroundColor: "var(--as-warm-soft)" } : undefined}
                >
                  <Star className="h-3.5 w-3.5" weight={currentNote.isFavorite ? "fill" : "regular"} />
                  <span>{isZh ? "最爱" : "Star"}</span>
                </button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2">
                  <div className="flex min-w-0 flex-wrap items-center gap-1 py-0.5 text-xs" role="group" aria-label={isZh ? "切换笔记文件夹" : "Move note to folder"}>
                    <Folder className="mr-0.5 h-3.5 w-3.5 shrink-0" style={{ color: "var(--as-ink-muted)" }} />
                    {folders.map((f) => (
                      <button key={f.id} type="button" data-testid={`notes-move-folder-${f.id}`} onClick={() => store.moveNoteToFolder(currentNote.id, f.id)} className="inline-flex shrink-0 items-center gap-1 rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]" style={pillStyle(currentNote.folderId === f.id)}>
                        <span>{f.icon}</span><span>{f.name}</span>
                      </button>
                    ))}
                    <button type="button" data-testid="notes-move-folder-unfiled" onClick={() => store.moveNoteToFolder(currentNote.id, null)} className="inline-flex shrink-0 items-center rounded-full border px-2.5 py-0.5 text-[11.5px] font-medium whitespace-nowrap transition hover:border-[var(--as-border-strong)]" style={pillStyle(!currentNote.folderId)}>
                      {isZh ? "未分类" : "Unfiled"}
                    </button>
                  </div>

                  {currentNote.external && (
                    <a href={currentNote.external.url || "#"} target="_blank" rel="noreferrer" onClick={(e) => { if (!currentNote.external?.url) e.preventDefault(); }} className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:underline" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>
                      <span>{currentNote.external.label ?? currentNote.external.provider}</span>
                      {currentNote.external.url && <span>↗</span>}
                    </a>
                  )}
                  {currentNote.sourceUrl && (
                    <a href={currentNote.sourceUrl} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-[11px] font-medium hover:underline" style={{ backgroundColor: "var(--as-warm-soft)", color: "var(--as-warm)" }}>
                      <ArrowSquareOut className="h-3 w-3" weight="bold" /><span className="max-w-44 truncate">{currentNote.sourceUrl}</span>
                    </a>
                  )}
                  {clipFeedback && <span className="rounded-lg px-2 py-1 text-xs font-medium" style={{ backgroundColor: "var(--as-sage-soft)", color: "var(--as-sage)" }}>{clipFeedback}</span>}
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <div className="inline-flex rounded-xl p-0.5" style={{ backgroundColor: "var(--as-surface-subtle)", border: "1px solid var(--as-border)" }}>
                    {([
                      { id: "blocks", label: t("modeBlocks"), icon: Rows },
                      { id: "markdown", label: t("modeMarkdown"), icon: FileCode },
                    ] as const).map(({ id, label, icon: Icon }) => (
                      <button key={id} type="button" data-testid={`notes-mode-${id}`} onClick={() => switchMode(id)} style={editorMode === id ? { backgroundColor: "var(--as-surface)", color: "var(--as-accent)" } : { color: "var(--as-ink-secondary)" }} className="flex items-center gap-1.5 rounded-lg px-2.5 py-1 text-xs font-medium transition">
                        <Icon className="h-3.5 w-3.5" weight={editorMode === id ? "fill" : "duotone"} /><span>{label}</span>
                      </button>
                    ))}
                  </div>

                  {editorMode === "blocks" && (
                    <button
                      type="button"
                      data-testid="notes-insert-image-btn"
                      onClick={() => handleInsertBlock("image")}
                      title={isZh ? "插入图片（或直接 Ctrl+V 粘贴截图）" : "Insert image (or paste with Ctrl+V)"}
                      className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>{t("blockImage")}</span>
                    </button>
                  )}

                  {editorMode === "blocks" && (
                    <div className="relative">
                      <button type="button" data-testid="notes-insert-block-btn" onClick={() => setInsertMenuOpen((v) => !v)} className="as-btn-ghost flex items-center gap-1 rounded-xl px-2.5 py-1.5 text-xs font-medium">
                        <Plus className="h-3.5 w-3.5" /><span>{t("insertBlock")}</span>
                      </button>
                      {insertMenuOpen && (
                        <div className="as-card absolute right-0 top-9 z-30 w-52 rounded-xl p-1.5 shadow-xl">
                          {blockDefs.map(({ type, label, shortcut, icon: Icon }) => (
                            <button key={type} type="button" onClick={() => handleInsertBlock(type)} className="flex w-full items-center justify-between rounded-lg px-2.5 py-1.5 text-xs transition hover:bg-[var(--as-surface-subtle)]">
                              <span className="flex items-center gap-2"><Icon className="h-3.5 w-3.5" /><span>{label}</span></span>
                              <span className="font-mono text-[10px]" style={{ color: "var(--as-ink-muted)" }}>{shortcut}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </div>
                  )}

                  <MoreMenu
                    testId="notes-editor-more"
                    title={isZh ? "更多操作" : "More"}
                    items={[
                      { id: "duplicate-note", label: isZh ? "复制一份笔记" : "Duplicate Note", icon: Copy, onClick: handleDuplicateNote },
                      { id: "export-md", label: isZh ? "导出 Markdown (.md)" : "Export Markdown", icon: DownloadSimple, onClick: handleExportMd },
                      ...(workspace.notes.length > 1 ? [{ id: "delete-note", label: isZh ? "删除当前笔记" : "Delete Note", icon: Trash, danger: true, onClick: () => handleDeleteNote(currentNote.id) }] : []),
                    ]}
                  />
                </div>
              </div>
            </div>

            {editorMode === "markdown" ? (
              <textarea
                data-testid="notes-markdown-textarea"
                value={rawMarkdown}
                onChange={(e) => { setRawMarkdown(e.target.value); updateBlocks(mergePreservedLinks(markdownToBlocks(e.target.value), currentNote.blocks)); }}
                spellCheck={false}
                className="as-input min-h-[420px] flex-1 resize-none rounded-xl p-4 font-mono text-sm leading-relaxed"
              />
            ) : (
              <div
                onPaste={handleEditorPaste}
                onDragOver={(e) => {
                  if (Array.from(e.dataTransfer?.items ?? []).some((it) => it.kind === "file" && it.type.startsWith("image/"))) {
                    e.preventDefault();
                    setIsDraggingImage(true);
                  }
                }}
                onDragLeave={(e) => {
                  if (e.currentTarget === e.target) setIsDraggingImage(false);
                }}
                onDrop={handleEditorDrop}
                className={`flex-1 space-y-2 overflow-y-auto rounded-xl pr-1 transition ${isDraggingImage ? "ring-2 ring-dashed ring-[var(--as-accent)]" : ""}`}
              >
                {currentNote.blocks.map((block, index) => {
                  const isEditing = editingBlockId === block.id;
                  const linked = resolveLinkedEntity(block.linkedEntityId);
                  return (
                    <div key={block.id} className="group relative rounded-xl px-2 py-1.5 transition hover:bg-[var(--as-surface-subtle)]/60">
                      <div className="flex items-start gap-2">
                        <div className="mt-1 flex shrink-0 items-center gap-0.5 opacity-0 transition group-hover:opacity-100">
                          <button type="button" onClick={() => handleMoveBlock(index, -1)} disabled={index === 0} className="rounded p-0.5 hover:bg-[var(--as-surface-hover)] disabled:opacity-30"><ArrowUp className="h-3 w-3" /></button>
                          <button type="button" onClick={() => handleMoveBlock(index, 1)} disabled={index === currentNote.blocks.length - 1} className="rounded p-0.5 hover:bg-[var(--as-surface-hover)] disabled:opacity-30"><ArrowDown className="h-3 w-3" /></button>
                        </div>

                        <div className="min-w-0 flex-1">
                          {block.blockType === "divider" ? (
                            <hr className="my-2 border-t" style={{ borderColor: "var(--as-border-strong)" }} />
                          ) : block.blockType === "image" ? (
                            <NoteImageBlock
                              path={block.content}
                              isZh={isZh}
                              onPreview={(src) => setPreviewImageSrc(src)}
                              onDelete={() => handleDeleteBlock(block.id)}
                            />
                          ) : block.blockType === "code" ? (
                            <NoteCodeBlock
                              block={block}
                              isEditing={isEditing}
                              isZh={isZh}
                              onStartEdit={() => setEditingBlockId(block.id)}
                              onEndEdit={() => setEditingBlockId((cur) => (cur === block.id ? null : cur))}
                              onChange={(val) => handleBlockContentChange(block, val)}
                            />
                          ) : (
                            <div
                              className={`flex items-start gap-2 ${block.blockType === "quote" ? "border-l-3 pl-3 italic" : block.blockType === "callout" ? "rounded-xl border p-3" : ""}`}
                              style={block.blockType === "quote" ? { borderColor: "var(--as-accent)", color: "var(--as-ink-secondary)" } : block.blockType === "callout" ? { backgroundColor: "var(--as-accent-soft)", borderColor: "var(--as-accent-border)" } : undefined}
                            >
                              {block.blockType === "todo" && (
                                <button type="button" onClick={() => updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, checked: !b.checked } : b)))} className="mt-1 shrink-0" style={{ color: block.checked ? "var(--as-sage)" : "var(--as-ink-muted)" }}>
                                  {block.checked ? <CheckSquare className="h-4 w-4" weight="fill" /> : <Square className="h-4 w-4" />}
                                </button>
                              )}
                              {block.blockType === "bullet" && <span className="mt-2 h-1.5 w-1.5 shrink-0 rounded-full" style={{ backgroundColor: "var(--as-accent)" }} />}

                              <div className="min-w-0 flex-1">
                                {isEditing || !block.content ? (
                                  <input
                                    autoFocus={isEditing}
                                    value={block.content}
                                    onFocus={() => setEditingBlockId(block.id)}
                                    onBlur={() => setEditingBlockId(null)}
                                    onChange={(e) => handleBlockContentChange(block, e.target.value)}
                                    onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); handleInsertBlock("paragraph", index); } }}
                                    placeholder={block.blockType === "h1" ? t("blockH1") : block.blockType === "h2" ? t("blockH2") : isZh ? "写点什么..." : "Write something..."}
                                    className={`w-full bg-transparent outline-none ${blockTextClass(block)}`}
                                  />
                                ) : (
                                  <div onClick={() => setEditingBlockId(block.id)} className={`cursor-text ${blockTextClass(block)}`}>
                                    <InlineMarkdownText text={block.content} onWikilink={handleOpenWikilink} />
                                  </div>
                                )}

                                {linked && (
                                  <button type="button" onClick={() => onNavigate(linked.kind === "task" ? "tasks" : "calendar")} className="mt-1.5 inline-flex items-center gap-1.5 rounded-lg px-2 py-0.5 text-[11px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent-text, var(--as-accent))" }}>
                                    {linked.kind === "task" ? <CheckSquare className="h-3 w-3" weight="duotone" /> : <CalendarDots className="h-3 w-3" weight="duotone" />}
                                    <span>{linked.label}</span>
                                    {linked.sub && <span className="opacity-70">{linked.sub}</span>}
                                  </button>
                                )}
                              </div>
                            </div>
                          )}

                          {slashBlockId === block.id && (
                            <div className="as-card mt-1 grid grid-cols-3 gap-1 rounded-xl p-1.5 shadow-lg">
                              {blockDefs.map(({ type, label, icon: Icon }) => (
                                <button key={type} type="button" onMouseDown={(e) => { e.preventDefault(); handleChangeBlockType(block.id, type); }} className="flex items-center gap-1.5 rounded-lg px-2 py-1.5 text-xs hover:bg-[var(--as-surface-subtle)]">
                                  <Icon className="h-3.5 w-3.5" /><span>{label}</span>
                                </button>
                              ))}
                            </div>
                          )}

                          {linkBlockId === block.id && (
                            <div className="as-card mt-1.5 max-h-44 overflow-y-auto rounded-xl p-2 shadow-lg">
                              <div className="mb-1 text-[11px] font-semibold" style={{ color: "var(--as-ink-muted)" }}>{t("linkEntity")}</div>
                              {workspace.tasks.slice(0, 6).map((task) => (
                                <button key={task.id} type="button" onClick={() => { updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, linkedEntityId: task.id } : b))); setLinkBlockId(null); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-[var(--as-surface-subtle)]">
                                  <CheckSquare className="h-3.5 w-3.5 shrink-0" /><span className="truncate">{task.title}</span>
                                </button>
                              ))}
                              {workspace.events.slice(0, 4).map((ev) => (
                                <button key={ev.id} type="button" onClick={() => { updateBlocks(currentNote.blocks.map((b) => (b.id === block.id ? { ...b, linkedEntityId: ev.id } : b))); setLinkBlockId(null); }} className="flex w-full items-center gap-2 rounded-lg px-2 py-1 text-left text-xs hover:bg-[var(--as-surface-subtle)]">
                                  <CalendarDots className="h-3.5 w-3.5 shrink-0" weight="duotone" /><span className="truncate">{ev.title} ({ev.startTime})</span>
                                </button>
                              ))}
                            </div>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-1 opacity-0 transition group-hover:opacity-100">
                          {block.blockType === "todo" && !block.linkedEntityId && (
                            <button type="button" onClick={() => handleConvertTodoToTask(block)} className="rounded-lg px-2 py-1 text-[11px] font-medium" style={{ backgroundColor: "var(--as-accent-soft)", color: "var(--as-accent)" }}>
                              {t("convertToTask")}
                            </button>
                          )}
                          <button type="button" title={t("linkEntity")} onClick={() => setLinkBlockId((cur) => (cur === block.id ? null : block.id))} className="rounded-lg p-1 hover:bg-[var(--as-surface-hover)]" style={{ color: "var(--as-ink-muted)" }}><At className="h-3.5 w-3.5" /></button>
                          <button type="button" onClick={() => handleDeleteBlock(block.id)} className="rounded-lg p-1 hover:bg-[var(--as-warm-soft)]" style={{ color: "var(--as-warm)" }}><Trash className="h-3.5 w-3.5" /></button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}

            {noteRelations.length > 0 && (
              <div data-testid="notes-backlinks-bar" className="mt-3 flex flex-wrap items-center gap-1.5 border-t pt-2.5 text-[11px]" style={{ borderColor: "var(--as-hairline)" }}>
                <span className="font-medium" style={{ color: "var(--as-ink-muted)" }}>{isZh ? `关联与反向链接 (${noteRelations.length})` : `Links & Backlinks (${noteRelations.length})`}</span>
                {noteRelations.slice(0, 8).map((rel) => (
                  <button
                    key={`${rel.kind}-${rel.entityId}`}
                    type="button"
                    onClick={() => { if (rel.kind === "note") selectAndTouchNote(rel.entityId); else if (rel.kind === "task") onNavigate("tasks"); else if (rel.kind === "event") onNavigate("calendar"); else if (rel.kind === "rss") onNavigate("rss"); }}
                    className="inline-flex items-center gap-1 rounded-full border px-2 py-0.5 font-medium transition hover:border-[var(--as-accent)]"
                    style={{ backgroundColor: "var(--as-surface-subtle)", borderColor: "var(--as-hairline)", color: "var(--as-ink-secondary)" }}
                  >
                    {rel.kind === "task" ? <CheckSquare className="h-2.5 w-2.5" weight="duotone" /> : rel.kind === "event" ? <CalendarDots className="h-2.5 w-2.5" weight="duotone" /> : <Notebook className="h-2.5 w-2.5" weight="duotone" />}
                    <span className="max-w-36 truncate">{rel.title}</span>
                  </button>
                ))}
              </div>
            )}

            <div data-testid="notes-word-count" className="mt-3 flex items-center justify-between border-t pt-2.5 text-[11px] tabular-nums" style={{ borderColor: "var(--as-hairline)", color: "var(--as-ink-muted)" }}>
              <div className="flex items-center gap-2">
                <span>{isZh ? `${noteStats.words} 字` : `${noteStats.words} words`}</span><span>·</span>
                <span>{noteStats.words === 0 ? (isZh ? "预计阅读 < 1 分钟" : "< 1 min read") : isZh ? `预计阅读 ${noteStats.readMinutes} 分钟` : `~${noteStats.readMinutes} min read`}</span>
              </div>
              <div className="flex items-center gap-2">
                <span>{currentNote.blocks.length} {isZh ? "段" : "blocks"}</span>
                {currentNote.updatedAt && <><span>·</span><span>{currentNote.updatedAt}</span></>}
              </div>
            </div>
          </>
        )}
      </section>

      {previewImageSrc && (
        <div
          role="dialog"
          aria-modal="true"
          onClick={() => setPreviewImageSrc(null)}
          className="as-note-img-lightbox fixed inset-0 z-50 flex items-center justify-center p-6"
        >
          <button
            type="button"
            aria-label={isZh ? "关闭预览" : "Close preview"}
            onClick={() => setPreviewImageSrc(null)}
            className="absolute top-4 right-4 flex h-9 w-9 items-center justify-center rounded-full bg-white/15 text-white backdrop-blur-sm transition hover:bg-white/25"
          >
            <X className="h-4 w-4" weight="bold" />
          </button>
          <img
            src={previewImageSrc}
            alt={isZh ? "放大预览" : "Image preview"}
            onClick={(e) => e.stopPropagation()}
            className="max-h-[88vh] max-w-[90vw] rounded-2xl object-contain shadow-2xl"
          />
        </div>
      )}

      {clipModalOpen && (
        <ModalShell onClose={() => setClipModalOpen(false)}>
          <form onSubmit={(e) => void handleWebClipSubmit(e)} className="p-6">
            <div className="mb-4 flex items-center justify-between">
              <div className="flex items-center gap-2"><Globe className="h-4 w-4" style={{ color: "var(--as-warm)" }} /><h3 className="text-base font-semibold">{isZh ? "收藏网页" : "Save Web"}</h3></div>
              <button type="button" onClick={() => setClipModalOpen(false)} className="rounded-lg p-1 hover:bg-[var(--as-surface-subtle)]"><X className="h-4 w-4" /></button>
            </div>
            <div className="space-y-3 text-xs">
              <label className="block"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "网址" : "URL"}</span><input autoFocus required data-testid="web-clip-url-input" value={clipUrl} onChange={(e) => setClipUrl(e.target.value)} placeholder="https://example.com" className="as-input mt-1 w-full rounded-xl px-3 py-2 text-sm" /></label>
              <label className="block"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "标题（可留空）" : "Title (optional)"}</span><input data-testid="web-clip-title-input" value={clipTitleOverride} onChange={(e) => setClipTitleOverride(e.target.value)} placeholder={isZh ? "留空自动获取" : "Auto-detected if empty"} className="as-input mt-1 w-full rounded-xl px-3 py-2" /></label>
              <label className="block"><span style={{ color: "var(--as-ink-muted)" }}>{isZh ? "备注（可选）" : "Notes (optional)"}</span><textarea rows={4} data-testid="web-clip-memo-input" value={clipMemo} onChange={(e) => setClipMemo(e.target.value)} placeholder={isZh ? "写下想法或摘录..." : "Write notes or highlights..."} className="as-input mt-1 w-full resize-none rounded-xl px-3 py-2" /></label>
            </div>
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setClipModalOpen(false)} className="as-btn-ghost rounded-xl px-3.5 py-1.5 text-xs">{t("cancel")}</button>
              <button type="submit" data-testid="web-clip-submit-btn" disabled={clipping || !clipUrl.trim()} className="as-btn-primary rounded-xl px-4 py-1.5 text-xs font-medium disabled:opacity-45">{clipping ? (isZh ? "保存中..." : "Saving...") : isZh ? "保存" : "Save"}</button>
            </div>
          </form>
        </ModalShell>
      )}
    </div>
  );
}
