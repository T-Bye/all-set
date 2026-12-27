export type CodeTokenType =
  | "plain"
  | "keyword"
  | "string"
  | "number"
  | "comment"
  | "fn"
  | "type";

export interface CodeToken {
  type: CodeTokenType;
  text: string;
}

export type CodeLanguage =
  | "ts"
  | "js"
  | "rust"
  | "py"
  | "json"
  | "bash"
  | "sql"
  | "css"
  | "html"
  | "text";

const LANG_LABELS: Record<CodeLanguage, string> = {
  ts: "TypeScript",
  js: "JavaScript",
  rust: "Rust",
  py: "Python",
  json: "JSON",
  bash: "Shell",
  sql: "SQL",
  css: "CSS",
  html: "HTML",
  text: "Code",
};

const KEYWORDS: Record<CodeLanguage, Set<string>> = {
  ts: new Set([
    "as", "async", "await", "break", "case", "catch", "class", "const", "continue",
    "default", "delete", "do", "else", "enum", "export", "extends", "false", "finally",
    "for", "from", "function", "if", "implements", "import", "in", "instanceof",
    "interface", "keyof", "let", "new", "null", "of", "private", "protected", "public",
    "readonly", "return", "static", "super", "switch", "this", "throw", "true", "try",
    "type", "typeof", "undefined", "var", "void", "while", "yield",
  ]),
  js: new Set([
    "async", "await", "break", "case", "catch", "class", "const", "continue", "default",
    "delete", "do", "else", "export", "extends", "false", "finally", "for", "from",
    "function", "if", "import", "in", "instanceof", "let", "new", "null", "of",
    "return", "static", "super", "switch", "this", "throw", "true", "try", "typeof",
    "undefined", "var", "void", "while", "yield",
  ]),
  rust: new Set([
    "as", "async", "await", "break", "const", "continue", "crate", "dyn", "else", "enum",
    "extern", "false", "fn", "for", "if", "impl", "in", "let", "loop", "match", "mod",
    "move", "mut", "pub", "ref", "return", "self", "Self", "static", "struct", "super",
    "trait", "true", "type", "unsafe", "use", "where", "while",
  ]),
  py: new Set([
    "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del",
    "elif", "else", "except", "False", "finally", "for", "from", "global", "if",
    "import", "in", "is", "lambda", "None", "nonlocal", "not", "or", "pass", "raise",
    "return", "True", "try", "while", "with", "yield",
  ]),
  json: new Set(["true", "false", "null"]),
  bash: new Set([
    "case", "do", "done", "elif", "else", "esac", "export", "fi", "for", "function",
    "if", "in", "local", "return", "set", "then", "until", "while",
  ]),
  sql: new Set([
    "SELECT", "FROM", "WHERE", "INSERT", "INTO", "VALUES", "UPDATE", "SET", "DELETE",
    "CREATE", "TABLE", "INDEX", "IF", "NOT", "EXISTS", "DROP", "ALTER", "JOIN", "LEFT",
    "RIGHT", "INNER", "OUTER", "ON", "GROUP", "BY", "ORDER", "ASC", "DESC", "LIMIT",
    "OFFSET", "AND", "OR", "IN", "IS", "NULL", "AS", "DISTINCT", "UNION", "HAVING",
    "PRIMARY", "KEY", "DEFAULT", "CONFLICT", "DO", "NOTHING",
  ]),
  css: new Set([
    "important", "from", "to", "and", "not", "only", "screen", "media", "keyframes",
    "supports", "import", "root",
  ]),
  html: new Set([]),
  text: new Set([]),
};

const BUILTIN_TYPES: Record<CodeLanguage, Set<string>> = {
  ts: new Set([
    "string", "number", "boolean", "unknown", "never", "any", "object", "symbol",
    "bigint", "Promise", "Record", "Partial", "Pick", "Omit", "Array", "Map", "Set",
    "Date", "Error",
  ]),
  js: new Set(["Promise", "Array", "Map", "Set", "Date", "Error", "RegExp", "JSON"]),
  rust: new Set([
    "bool", "char", "str", "i8", "i16", "i32", "i64", "i128", "isize", "u8", "u16",
    "u32", "u64", "u128", "usize", "f32", "f64", "String", "Vec", "Option", "Result",
    "Box", "Arc", "Mutex", "HashMap", "Path", "PathBuf", "Some", "None", "Ok", "Err",
  ]),
  py: new Set(["int", "float", "str", "bool", "list", "dict", "set", "tuple", "bytes", "Any"]),
  json: new Set([]),
  bash: new Set([]),
  sql: new Set(["INTEGER", "TEXT", "REAL", "BLOB", "VARCHAR", "BOOLEAN", "TIMESTAMP", "JSON"]),
  css: new Set([]),
  html: new Set([]),
  text: new Set([]),
};

export function normalizeCodeLanguage(raw?: string | null): CodeLanguage | null {
  if (!raw) return null;
  const clean = raw.trim().toLowerCase();
  if (!clean) return null;
  if (clean === "ts" || clean === "tsx" || clean === "typescript") return "ts";
  if (clean === "js" || clean === "jsx" || clean === "javascript" || clean === "mjs" || clean === "cjs") return "js";
  if (clean === "rs" || clean === "rust") return "rust";
  if (clean === "py" || clean === "python") return "py";
  if (clean === "json" || clean === "jsonc") return "json";
  if (clean === "sh" || clean === "bash" || clean === "shell" || clean === "zsh") return "bash";
  if (clean === "sql" || clean === "sqlite" || clean === "postgres" || clean === "mysql") return "sql";
  if (clean === "css" || clean === "scss") return "css";
  if (clean === "html" || clean === "xml" || clean === "svg") return "html";
  if (clean === "text" || clean === "txt" || clean === "plain") return "text";
  return null;
}

export function extractCodeLanguageHeader(code: string): {
  lang: CodeLanguage | null;
  body: string;
  hasExplicitHeader: boolean;
} {
  const firstBreak = code.indexOf("\n");
  const firstLine = (firstBreak === -1 ? code : code.slice(0, firstBreak)).trim();
  const match = firstLine.match(/^(?:\/\/|#|--|\/\*)\s*lang:\s*([a-zA-Z0-9_-]+)\s*(?:\*\/)?$/i);
  if (match) {
    const parsed = normalizeCodeLanguage(match[1]);
    if (parsed) {
      return {
        lang: parsed,
        body: firstBreak === -1 ? "" : code.slice(firstBreak + 1),
        hasExplicitHeader: true,
      };
    }
  }
  return { lang: null, body: code, hasExplicitHeader: false };
}

export function detectCodeLanguage(code: string): CodeLanguage {
  const trimmed = code.trim();
  if (!trimmed) return "text";

  if (
    (trimmed.startsWith("{") || trimmed.startsWith("[")) &&
    /"[^"\n]+"\s*:/.test(trimmed) &&
    !/\b(function|const|let|fn|def)\b/.test(trimmed)
  ) {
    return "json";
  }
  if (/<[a-zA-Z][\w-]*(\s|>|\/)/.test(trimmed) && /<\/[a-zA-Z][\w-]*>/.test(trimmed)) {
    return "html";
  }
  if (/\b(fn\s+\w+|let\s+mut\b|impl\b|pub\s+(fn|struct|enum)|match\s+.+\{|Result<|Option<)/.test(trimmed)) {
    return "rust";
  }
  if (/\b(interface\s+\w+|type\s+\w+\s*=|:\s*(string|number|boolean|Promise<))/.test(trimmed)) {
    return "ts";
  }
  if (/\b(def\s+\w+\s*\(|elif\b|from\s+\w+\s+import\b|print\s*\()/.test(trimmed)) {
    return "py";
  }
  if (/\b(SELECT\s+.+\s+FROM|CREATE\s+TABLE|INSERT\s+INTO|UPDATE\s+\w+\s+SET)\b/i.test(trimmed)) {
    return "sql";
  }
  if (/^(#!\/bin\/|#!\/usr\/bin\/env\s+(ba)?sh|\s*(export\s+\w+=|npm\s+|cargo\s+|git\s+|curl\s+|echo\s+))/m.test(trimmed)) {
    return "bash";
  }
  if (/[.#@][a-zA-Z_-][\w-]*\s*\{[^}]*:[^}]+\}/.test(trimmed) || /--[a-zA-Z-]+:\s*[^;]+;/.test(trimmed)) {
    return "css";
  }
  if (/\b(const|let|function|export|import)\b/.test(trimmed) || trimmed.includes("=>")) {
    return "js";
  }
  return "text";
}

function pushToken(tokens: CodeToken[], type: CodeTokenType, text: string) {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === type) {
    last.text += text;
  } else {
    tokens.push({ type, text });
  }
}

function isIdentStart(ch: string): boolean {
  return (ch >= "a" && ch <= "z") || (ch >= "A" && ch <= "Z") || ch === "_" || ch === "$";
}

function isIdentPart(ch: string): boolean {
  return isIdentStart(ch) || (ch >= "0" && ch <= "9");
}

function scanString(src: string, start: number, quote: string): number {
  let i = start + 1;
  while (i < src.length) {
    const ch = src[i];
    if (ch === "\\" && i + 1 < src.length) {
      i += 2;
      continue;
    }
    if (ch === quote) return i + 1;
    if (ch === "\n" && quote !== "`") return i;
    i++;
  }
  return src.length;
}

function scanHtml(src: string): CodeToken[] {
  const tokens: CodeToken[] = [];
  let i = 0;
  while (i < src.length) {
    if (src.startsWith("<!--", i)) {
      const end = src.indexOf("-->", i + 4);
      const stop = end === -1 ? src.length : end + 3;
      pushToken(tokens, "comment", src.slice(i, stop));
      i = stop;
      continue;
    }
    if (src[i] === "<") {
      const close = src.indexOf(">", i + 1);
      if (close === -1) {
        pushToken(tokens, "plain", src.slice(i));
        break;
      }
      const tagBody = src.slice(i, close + 1);
      const tagMatch = tagBody.match(/^(<\/?)([a-zA-Z][\w:-]*)/);
      if (!tagMatch) {
        pushToken(tokens, "plain", tagBody);
        i = close + 1;
        continue;
      }
      pushToken(tokens, "plain", tagMatch[1]);
      pushToken(tokens, "keyword", tagMatch[2]);
      let j = tagMatch[0].length;
      while (j < tagBody.length) {
        const c = tagBody[j];
        if (c === '"' || c === "'") {
          const endStr = scanString(tagBody, j, c);
          pushToken(tokens, "string", tagBody.slice(j, endStr));
          j = endStr;
        } else if (isIdentStart(c)) {
          let k = j + 1;
          while (k < tagBody.length && (isIdentPart(tagBody[k]) || tagBody[k] === "-")) k++;
          pushToken(tokens, "type", tagBody.slice(j, k));
          j = k;
        } else {
          pushToken(tokens, "plain", c);
          j++;
        }
      }
      i = close + 1;
      continue;
    }
    const nextLt = src.indexOf("<", i + 1);
    const stop = nextLt === -1 ? src.length : nextLt;
    pushToken(tokens, "plain", src.slice(i, stop));
    i = stop;
  }
  return tokens;
}

export function tokenizeCode(
  code: string,
  explicitLang?: string | null
): { lang: CodeLanguage; label: string; body: string; tokens: CodeToken[] } {
  const header = extractCodeLanguageHeader(code);
  const lang =
    normalizeCodeLanguage(explicitLang) ??
    header.lang ??
    detectCodeLanguage(header.body);
  const src = header.body;

  if (lang === "text" || !src) {
    return {
      lang,
      label: LANG_LABELS[lang],
      body: src,
      tokens: src ? [{ type: "plain", text: src }] : [],
    };
  }

  if (lang === "html") {
    return { lang, label: LANG_LABELS[lang], body: src, tokens: scanHtml(src) };
  }

  const tokens: CodeToken[] = [];
  const kwSet = KEYWORDS[lang];
  const typeSet = BUILTIN_TYPES[lang];
  const hashComment = lang === "py" || lang === "bash";
  const dashComment = lang === "sql";
  const slashComment = lang === "ts" || lang === "js" || lang === "rust" || lang === "css" || lang === "json";

  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    const next = src[i + 1] ?? "";

    // Line comments
    if (
      (slashComment && ch === "/" && next === "/") ||
      (hashComment && ch === "#") ||
      (dashComment && ch === "-" && next === "-")
    ) {
      const nl = src.indexOf("\n", i);
      const stop = nl === -1 ? src.length : nl;
      pushToken(tokens, "comment", src.slice(i, stop));
      i = stop;
      continue;
    }

    // Block comments /* ... */
    if ((slashComment || dashComment) && ch === "/" && next === "*") {
      const end = src.indexOf("*/", i + 2);
      const stop = end === -1 ? src.length : end + 2;
      pushToken(tokens, "comment", src.slice(i, stop));
      i = stop;
      continue;
    }

    // Python triple quotes
    if (lang === "py" && (src.startsWith('"""', i) || src.startsWith("'''", i))) {
      const delim = src.slice(i, i + 3);
      const end = src.indexOf(delim, i + 3);
      const stop = end === -1 ? src.length : end + 3;
      pushToken(tokens, "string", src.slice(i, stop));
      i = stop;
      continue;
    }

    // Strings
    if (ch === '"' || ch === "'" || (ch === "`" && (lang === "ts" || lang === "js" || lang === "bash"))) {
      // Rust lifetimes like 'a or 'static shouldn't consume the rest of the line as a string
      if (lang === "rust" && ch === "'") {
        let k = i + 1;
        while (k < src.length && isIdentPart(src[k])) k++;
        if (k > i + 1 && src[k] !== "'") {
          pushToken(tokens, "type", src.slice(i, k));
          i = k;
          continue;
        }
      }
      const stop = scanString(src, i, ch);
      const strText = src.slice(i, stop);
      if (lang === "json") {
        // Distinguish JSON object keys ("key":) from string values
        let look = stop;
        while (look < src.length && (src[look] === " " || src[look] === "\t")) look++;
        pushToken(tokens, src[look] === ":" ? "type" : "string", strText);
      } else {
        pushToken(tokens, "string", strText);
      }
      i = stop;
      continue;
    }

    // CSS hex colors / custom properties
    if (lang === "css" && ch === "#") {
      let k = i + 1;
      while (k < src.length && /[0-9a-fA-F]/.test(src[k])) k++;
      if (k > i + 1) {
        pushToken(tokens, "number", src.slice(i, k));
        i = k;
        continue;
      }
    }

    // Numbers
    if (ch >= "0" && ch <= "9") {
      let k = i + 1;
      while (
        k < src.length &&
        ((src[k] >= "0" && src[k] <= "9") ||
          src[k] === "." ||
          src[k] === "_" ||
          src[k] === "x" ||
          src[k] === "X" ||
          (src[k] >= "a" && src[k] <= "f") ||
          (src[k] >= "A" && src[k] <= "F"))
      ) {
        k++;
      }
      pushToken(tokens, "number", src.slice(i, k));
      i = k;
      continue;
    }

    // Identifiers, keywords, types, function calls
    if (isIdentStart(ch) || (lang === "css" && ch === "-" && next === "-")) {
      let k = i + 1;
      while (k < src.length && (isIdentPart(src[k]) || (lang === "css" && src[k] === "-"))) {
        k++;
      }
      const word = src.slice(i, k);
      const lookup = lang === "sql" ? word.toUpperCase() : word;

      if (kwSet.has(lookup)) {
        pushToken(tokens, "keyword", word);
      } else if (typeSet.has(lookup)) {
        pushToken(tokens, "type", word);
      } else if (lang === "css" && word.startsWith("--")) {
        pushToken(tokens, "type", word);
      } else {
        let look = k;
        while (look < src.length && src[look] === " ") look++;
        if (src[look] === "(" || (lang === "rust" && src[look] === "!")) {
          pushToken(tokens, "fn", word);
        } else if (
          word.length > 1 &&
          word[0] >= "A" &&
          word[0] <= "Z" &&
          /[a-z]/.test(word) &&
          (lang === "ts" || lang === "js" || lang === "rust" || lang === "py")
        ) {
          pushToken(tokens, "type", word);
        } else {
          pushToken(tokens, "plain", word);
        }
      }
      i = k;
      continue;
    }

    pushToken(tokens, "plain", ch);
    i++;
  }

  return { lang, label: LANG_LABELS[lang], body: src, tokens };
}
