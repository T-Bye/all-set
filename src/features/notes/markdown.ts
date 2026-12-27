import type { BlockType, NoteBlock } from "@shared/types/workspace";
import { createId } from "@shared/utils/date";
import { extractCodeLanguageHeader, normalizeCodeLanguage } from "./codeHighlight";

const ALLOWED_IMAGE_SRC_RE = /^(attachments\/[^\s)]+|data:image\/[a-zA-Z0-9.+-]+;base64,[^\s)]+|https?:\/\/[^\s)]+)$/i;

/**
 * 将结构化 NoteBlock[] 序列化为标准 Markdown 文本。
 */
export function blocksToMarkdown(blocks: NoteBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.blockType) {
        case "h1":
          return `# ${block.content}`;
        case "h2":
          return `## ${block.content}`;
        case "todo":
          return `- [${block.checked ? "x" : " "}] ${block.content}`;
        case "bullet":
          return `- ${block.content}`;
        case "quote":
          return block.content
            .split("\n")
            .map((l) => `> ${l}`)
            .join("\n");
        case "callout":
          return `> [!NOTE]\n> ${block.content.replaceAll("\n", "\n> ")}`;
        case "code": {
          const parsed = extractCodeLanguageHeader(block.content);
          const fenceLang = parsed.hasExplicitHeader && parsed.lang ? parsed.lang : "";
          return `\`\`\`${fenceLang}\n${parsed.hasExplicitHeader ? parsed.body : block.content}\n\`\`\``;
        }
        case "image":
          return `![image](${block.content.trim()})`;
        case "divider":
          return "---";
        default:
          return block.content;
      }
    })
    .join("\n\n");
}

/**
 * 将标准 Markdown 文本解析为结构化 NoteBlock[]，支持代码块、标题、列表、待办、引用、提示框与分割线。
 */
export function markdownToBlocks(md: string): NoteBlock[] {
  const lines = md.replace(/\r\n/g, "\n").split("\n");
  const blocks: NoteBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    if (!trimmed) {
      i++;
      continue;
    }

    // Fenced code block ```
    if (trimmed.startsWith("```")) {
      const fenceLang = normalizeCodeLanguage(trimmed.slice(3).trim());
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith("```")) {
        codeLines.push(lines[i]);
        i++;
      }
      i++; // skip closing ```
      const rawBody = codeLines.join("\n");
      const content =
        fenceLang && !extractCodeLanguageHeader(rawBody).hasExplicitHeader
          ? `// lang: ${fenceLang}\n${rawBody}`
          : rawBody;
      blocks.push({
        id: createId("b"),
        blockType: "code",
        content,
      });
      continue;
    }

    // Standalone image block ![caption](path)
    const imageMatch = trimmed.match(/^!\[[^\]]*\]\(([^)]+)\)$/);
    if (imageMatch) {
      const src = imageMatch[1].trim();
      if (ALLOWED_IMAGE_SRC_RE.test(src)) {
        blocks.push({
          id: createId("b"),
          blockType: "image",
          content: src,
        });
        i++;
        continue;
      }
    }

    // Divider
    if (/^(-{3,}|\*{3,}|_{3,})$/.test(trimmed)) {
      blocks.push({ id: createId("b"), blockType: "divider", content: "" });
      i++;
      continue;
    }

    // Callout (> [!NOTE] ...)
    if (/^>\s*\[!(NOTE|TIP|IMPORTANT|WARNING)\]/i.test(trimmed)) {
      const calloutLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        calloutLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({
        id: createId("b"),
        blockType: "callout",
        content: calloutLines.join("\n").trim(),
      });
      continue;
    }

    // Headings
    if (trimmed.startsWith("## ")) {
      blocks.push({ id: createId("b"), blockType: "h2", content: trimmed.slice(3).trim() });
      i++;
      continue;
    }
    if (trimmed.startsWith("# ")) {
      blocks.push({ id: createId("b"), blockType: "h1", content: trimmed.slice(2).trim() });
      i++;
      continue;
    }

    // Todo checkbox
    const todoMatch = trimmed.match(/^[-*]\s+\[([ xX])\]\s*(.*)$/);
    if (todoMatch) {
      blocks.push({
        id: createId("b"),
        blockType: "todo",
        checked: todoMatch[1].toLowerCase() === "x",
        content: todoMatch[2],
      });
      i++;
      continue;
    }

    // Bullet
    const bulletMatch = trimmed.match(/^[-*+]\s+(.*)$/);
    if (bulletMatch) {
      blocks.push({
        id: createId("b"),
        blockType: "bullet",
        content: bulletMatch[1],
      });
      i++;
      continue;
    }

    // Quote
    if (trimmed.startsWith(">")) {
      const qLines: string[] = [];
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        qLines.push(lines[i].replace(/^>\s?/, ""));
        i++;
      }
      blocks.push({
        id: createId("b"),
        blockType: "quote",
        content: qLines.join("\n").trim(),
      });
      continue;
    }

    // Default paragraph
    blocks.push({
      id: createId("b"),
      blockType: "paragraph",
      content: line,
    });
    i++;
  }

  return blocks.length > 0
    ? blocks
    : [{ id: createId("b"), blockType: "paragraph", content: "" }];
}

/**
 * 行首 Markdown 快捷触发检测（例如输入 "# " 自动转为 h1）。
 */
export function detectMarkdownPrefix(
  value: string,
  currentType: BlockType
): { blockType: BlockType; content: string; checked?: boolean } | null {
  if (currentType !== "paragraph") return null;

  if (value.startsWith("## ")) {
    return { blockType: "h2", content: value.slice(3) };
  }
  if (value.startsWith("# ")) {
    return { blockType: "h1", content: value.slice(2) };
  }
  if (/^(\[\s?\]\s|-\s\[\s?\]\s)/.test(value)) {
    return {
      blockType: "todo",
      content: value.replace(/^(\[\s?\]\s|-\s\[\s?\]\s)/, ""),
      checked: false,
    };
  }
  if (/^[-*]\s/.test(value)) {
    return { blockType: "bullet", content: value.slice(2) };
  }
  if (value.startsWith("> ")) {
    return { blockType: "quote", content: value.slice(2) };
  }
  if (value === "---" || value === "--- ") {
    return { blockType: "divider", content: "" };
  }
  if (value === "```" || value === "``` ") {
    return { blockType: "code", content: "" };
  }
  return null;
}

export interface InlineToken {
  kind: "text" | "bold" | "italic" | "code" | "strike" | "link";
  text: string;
  href?: string;
}

/**
 * 安全行内 Markdown 解析器（无 innerHTML，防止 XSS）：
 * 支持 **粗体**、*斜体*、`行内代码`、~~删除线~~、[文本](https://...)
 */
export function parseInlineMarkdown(input: string): InlineToken[] {
  const tokens: InlineToken[] = [];
  const regex =
    /(\*\*[^*]+\*\*|`[^`]+`|~~[^~]+~~|\[[^\]]+\]\(https?:\/\/[^)]+\)|\*[^*\s][^*]*\*)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(input)) !== null) {
    if (match.index > lastIndex) {
      tokens.push({ kind: "text", text: input.slice(lastIndex, match.index) });
    }
    const raw = match[0];
    if (raw.startsWith("**") && raw.endsWith("**")) {
      tokens.push({ kind: "bold", text: raw.slice(2, -2) });
    } else if (raw.startsWith("`") && raw.endsWith("`")) {
      tokens.push({ kind: "code", text: raw.slice(1, -1) });
    } else if (raw.startsWith("~~") && raw.endsWith("~~")) {
      tokens.push({ kind: "strike", text: raw.slice(2, -2) });
    } else if (raw.startsWith("[")) {
      const m = raw.match(/^\[([^\]]+)\]\((https?:\/\/[^)]+)\)$/);
      if (m) {
        tokens.push({ kind: "link", text: m[1], href: m[2] });
      } else {
        tokens.push({ kind: "text", text: raw });
      }
    } else if (raw.startsWith("*") && raw.endsWith("*")) {
      tokens.push({ kind: "italic", text: raw.slice(1, -1) });
    }
    lastIndex = match.index + raw.length;
  }

  if (lastIndex < input.length) {
    tokens.push({ kind: "text", text: input.slice(lastIndex) });
  }
  return tokens;
}
