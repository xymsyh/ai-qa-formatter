(function (global) {
  "use strict";

  const NOISE_LINE_RE = /^(?:copy\s*code|copy|copied!?|复制代码|复制|已复制|已复制代码)$/i;
  const LANG_TOKEN_RE = /^[a-zA-Z0-9_+#.-]{1,20}$/;
  const KNOWN_LANGS = new Set([
    "python", "py", "javascript", "js", "typescript", "ts", "jsx", "tsx",
    "java", "c", "cpp", "c++", "csharp", "cs", "go", "golang", "rust", "rs",
    "ruby", "rb", "php", "swift", "kotlin", "kt", "scala", "r", "lua", "perl",
    "bash", "sh", "shell", "zsh", "powershell", "ps1", "cmd", "bat",
    "html", "xml", "css", "scss", "sass", "less", "json", "yaml", "yml",
    "toml", "ini", "sql", "graphql", "markdown", "md", "latex", "tex",
    "dockerfile", "docker", "makefile", "nginx", "diff", "plaintext", "text", "txt",
    "mermaid", "vue", "svelte", "prisma", "proto", "csv", "http",
  ]);
  const RICH_TAG_RE = /<(?:h[1-6]|pre|table|ul|ol|blockquote|strong|b|em|i|del|s|a|code|hr|math|mjx-container)\b|class=["'][^"']*(?:katex|math-block|math-inline)|data-(?:math|latex)=/i;
  const RAW_MD_SIGNAL_RE = /(?:^|\n)(?:```|#{1,6}\s+\S|[-*+]\s+\S|\d+\.\s+\S|>\s+\S|\|.+\|)/;

  function normalizeLineEndings(text) {
    return String(text || "").replace(/\r\n?/g, "\n").replace(/\u00a0/g, " ");
  }

  function cleanTextLines(rawText) {
    const normalized = normalizeLineEndings(rawText);
    const lines = normalized.split("\n");
    const out = [];
    let inFence = false;
    let fenceChar = "";
    let fenceLen = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        if (!inFence) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
          inFence = false;
        }
        out.push(line.replace(/[ \t]+$/g, ""));
        continue;
      }

      if (inFence) {
        out.push(line);
        continue;
      }

      const trimmed = line.trim();
      if (NOISE_LINE_RE.test(trimmed)) {
        // Drop standalone AI copy button labels; also drop a lone language header line immediately before it.
        if (out.length > 0 && KNOWN_LANGS.has(out[out.length - 1].trim().toLowerCase())) {
          const prevNonEmpty = out.length >= 2 ? out[out.length - 2].trim() : "";
          if (prevNonEmpty === "") {
            out.pop();
          }
        }
        continue;
      }

      out.push(line.replace(/[ \t]+$/g, ""));
    }

    return collapseBlankLinesOutsideFences(out.join("\n")).trim();
  }

  function collapseBlankLinesOutsideFences(text) {
    const lines = text.split("\n");
    const out = [];
    let inFence = false;
    let fenceChar = "";
    let fenceLen = 0;
    let blankRun = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const fenceMatch = line.match(/^\s*(`{3,}|~{3,})/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        if (!inFence) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
          inFence = false;
        }
        blankRun = 0;
        out.push(line);
        continue;
      }

      if (!inFence && line.trim() === "") {
        blankRun += 1;
        if (blankRun <= 1) {
          out.push("");
        }
        continue;
      }

      blankRun = 0;
      out.push(line);
    }

    return out.join("\n");
  }

  function extractLanguageFromElement(el) {
    if (!el || !el.getAttribute) {
      return "";
    }
    const candidates = [
      el.getAttribute("data-lang"),
      el.getAttribute("data-language"),
      el.getAttribute("class"),
    ];
    for (let i = 0; i < candidates.length; i += 1) {
      const val = candidates[i] || "";
      const match = val.match(/(?:^|\s)(?:language|lang|hljs-language)-([a-zA-Z0-9_+#.-]+)/i);
      if (match) {
        return match[1].toLowerCase();
      }
      if (i < 2 && LANG_TOKEN_RE.test(val.trim())) {
        return val.trim().toLowerCase();
      }
    }
    return "";
  }

  function findNearbyCodeLanguage(preEl) {
    const codeEl = preEl.querySelector("code");
    const direct = extractLanguageFromElement(codeEl) || extractLanguageFromElement(preEl);
    if (direct) {
      return direct;
    }

    const parent = preEl.parentElement;
    if (!parent) {
      return "";
    }

    const header = preEl.previousElementSibling || parent.firstElementChild;
    if (header && header !== preEl && header.tagName !== "PRE") {
      const text = (header.textContent || "").trim().toLowerCase().replace(/copy\s*code|copy|copied|复制代码|复制|已复制/gi, "").trim();
      if (text && KNOWN_LANGS.has(text)) {
        return text;
      }
    }

    const internalHeader = preEl.querySelector("div");
    if (internalHeader && codeEl && !internalHeader.contains(codeEl)) {
      const text = (internalHeader.textContent || "").trim().toLowerCase().replace(/copy\s*code|copy|copied|复制代码|复制|已复制/gi, "").trim();
      if (text && KNOWN_LANGS.has(text)) {
        return text;
      }
    }

    return "";
  }

  function stripUiNoise(root) {
    const selectors = [
      "button",
      "[role='button']",
      "svg",
      "script:not([type^='math/tex'])",
      "style",
      "noscript",
      ".sr-only",
      ".visually-hidden",
      "[data-testid*='copy']",
      "[aria-label*='Copy code']",
      "[aria-label*='复制代码']",
    ];
    root.querySelectorAll(selectors.join(",")).forEach((node) => {
      node.remove();
    });
  }

  function extractMathTex(el) {
    const dataTex = el.getAttribute("data-tex") || el.getAttribute("data-latex") || el.getAttribute("data-math");
    if (dataTex && dataTex.trim()) {
      const isDisplay =
        el.classList.contains("katex-display") ||
        el.classList.contains("math-block") ||
        el.getAttribute("display") === "true" ||
        el.getAttribute("display") === "block" ||
        el.tagName === "DIV";
      return { tex: dataTex.trim(), display: isDisplay };
    }

    if (el.classList && (el.classList.contains("katex-display") || el.classList.contains("katex"))) {
      const ann = el.querySelector("annotation[encoding='application/x-tex'], annotation");
      if (ann && ann.textContent && ann.textContent.trim()) {
        const display =
          el.classList.contains("katex-display") ||
          Boolean(el.closest && el.closest(".katex-display"));
        return { tex: ann.textContent.trim(), display: display };
      }
    }

    if (el.tagName && el.tagName.toLowerCase() === "mjx-container") {
      const display = el.getAttribute("display") === "true" || el.getAttribute("display") === "block";
      const ann = el.querySelector("annotation[encoding='application/x-tex'], annotation");
      if (ann && ann.textContent && ann.textContent.trim()) {
        return { tex: ann.textContent.trim(), display: display };
      }
      const script = el.querySelector("script[type^='math/tex']");
      if (script && script.textContent && script.textContent.trim()) {
        return { tex: script.textContent.trim(), display: display || /mode=display/i.test(script.getAttribute("type") || "") };
      }
    }

    if (el.tagName && el.tagName.toLowerCase() === "math") {
      const display = el.getAttribute("display") === "block";
      const ann = el.querySelector("annotation[encoding='application/x-tex'], annotation");
      if (ann && ann.textContent && ann.textContent.trim()) {
        return { tex: ann.textContent.trim(), display: display };
      }
      const alt = el.getAttribute("alttext");
      if (alt && alt.trim()) {
        return { tex: alt.trim(), display: display };
      }
    }

    if (el.tagName && el.tagName.toLowerCase() === "script" && /^math\/tex/i.test(el.getAttribute("type") || "")) {
      const tex = (el.textContent || "").trim();
      if (tex) {
        return { tex: tex, display: /mode=display/i.test(el.getAttribute("type") || "") };
      }
    }

    return null;
  }

  function makeFence(codeText) {
    const matches = codeText.match(/`{3,}/g);
    let maxRun = 2;
    if (matches) {
      for (let i = 0; i < matches.length; i += 1) {
        if (matches[i].length > maxRun) {
          maxRun = matches[i].length;
        }
      }
    }
    return "`".repeat(Math.max(3, maxRun + 1));
  }

  function makeInlineCode(codeText) {
    const normalized = codeText.replace(/\n+/g, " ");
    const matches = normalized.match(/`+/g);
    let maxRun = 0;
    if (matches) {
      for (let i = 0; i < matches.length; i += 1) {
        if (matches[i].length > maxRun) {
          maxRun = matches[i].length;
        }
      }
    }
    const tick = "`".repeat(maxRun + 1);
    const pad = normalized.startsWith("`") || normalized.endsWith("`") ? " " : "";
    return tick + pad + normalized + pad + tick;
  }

  function convertTable(tableEl) {
    const rows = Array.from(tableEl.querySelectorAll("tr"));
    if (rows.length === 0) {
      return "";
    }

    const matrix = [];
    const aligns = [];
    for (let r = 0; r < rows.length; r += 1) {
      const cells = Array.from(rows[r].querySelectorAll("th, td"));
      if (cells.length === 0) {
        continue;
      }
      const rowValues = [];
      for (let c = 0; c < cells.length; c += 1) {
        const cell = cells[c];
        const md = convertChildren(cell)
          .replace(/\s*\n+\s*/g, "<br>")
          .replace(/\|/g, "\\|")
          .trim();
        rowValues.push(md);
        if (r === 0) {
          const align = (cell.getAttribute("align") || cell.style.textAlign || "").toLowerCase();
          if (align === "center") {
            aligns.push(":---:");
          } else if (align === "right") {
            aligns.push("---:");
          } else if (align === "left") {
            aligns.push(":---");
          } else {
            aligns.push("---");
          }
        }
      }
      matrix.push(rowValues);
    }

    if (matrix.length === 0) {
      return "";
    }

    const colCount = Math.max(...matrix.map((row) => row.length));
    const padRow = (row) => {
      const copy = row.slice();
      while (copy.length < colCount) {
        copy.push("");
      }
      return "| " + copy.join(" | ") + " |";
    };
    while (aligns.length < colCount) {
      aligns.push("---");
    }

    const lines = [
      padRow(matrix[0]),
      "| " + aligns.slice(0, colCount).join(" | ") + " |",
    ];
    for (let r = 1; r < matrix.length; r += 1) {
      lines.push(padRow(matrix[r]));
    }
    return "\n\n" + lines.join("\n") + "\n\n";
  }

  function convertList(listEl, ordered, depth) {
    const items = Array.from(listEl.children).filter((child) => child.tagName && child.tagName.toLowerCase() === "li");
    if (items.length === 0) {
      return "";
    }

    const indent = "  ".repeat(depth);
    const startAttr = ordered ? parseInt(listEl.getAttribute("start") || "1", 10) : 1;
    const lines = [];

    for (let i = 0; i < items.length; i += 1) {
      const li = items[i];
      const checkbox = li.querySelector(":scope > input[type='checkbox']");
      const prefix = ordered ? `${startAttr + i}. ` : "- ";
      const checkPrefix = checkbox ? (checkbox.checked ? "[x] " : "[ ] ") : "";

      const nestedBlocks = [];
      let inlineParts = "";
      li.childNodes.forEach((child) => {
        if (child.nodeType === 1) {
          const childTag = child.tagName.toLowerCase();
          if (childTag === "ul") {
            nestedBlocks.push(convertList(child, false, depth + 1));
            return;
          }
          if (childTag === "ol") {
            nestedBlocks.push(convertList(child, true, depth + 1));
            return;
          }
          if (childTag === "input" && child.getAttribute("type") === "checkbox") {
            return;
          }
        }
        inlineParts += convertNode(child, depth);
      });

      const bodyLines = inlineParts.trim().split("\n");
      const firstLine = bodyLines[0] ? bodyLines[0].trim() : "";
      lines.push(`${indent}${prefix}${checkPrefix}${firstLine}`);
      for (let b = 1; b < bodyLines.length; b += 1) {
        if (bodyLines[b].trim() === "") {
          lines.push("");
        } else {
          lines.push(`${indent}${" ".repeat(prefix.length)}${bodyLines[b]}`);
        }
      }
      for (let n = 0; n < nestedBlocks.length; n += 1) {
        if (nestedBlocks[n].trim()) {
          lines.push(nestedBlocks[n].replace(/^\n+|\n+$/g, ""));
        }
      }
    }

    const joined = lines.join("\n");
    return depth === 0 ? `\n\n${joined}\n\n` : `\n${joined}`;
  }

  function convertPre(preEl) {
    const lang = findNearbyCodeLanguage(preEl);
    const codeEl = preEl.querySelector("code") || preEl;
    const clone = codeEl.cloneNode(true);
    clone.querySelectorAll("br").forEach((br) => br.replaceWith("\n"));
    let code = normalizeLineEndings(clone.textContent || "");
    code = code.replace(/^\n+|\n+$/g, "");
    const fence = makeFence(code);
    return `\n\n${fence}${lang}\n${code}\n${fence}\n\n`;
  }

  function isCodeBlockHeaderDiv(el) {
    if (!el.nextElementSibling) {
      return false;
    }
    const nextTag = el.nextElementSibling.tagName ? el.nextElementSibling.tagName.toLowerCase() : "";
    if (nextTag !== "pre") {
      return false;
    }
    const txt = (el.textContent || "").trim().toLowerCase();
    return txt === "" || KNOWN_LANGS.has(txt) || NOISE_LINE_RE.test(txt);
  }

  function convertChildren(node, depth = 0) {
    let out = "";
    node.childNodes.forEach((child) => {
      out += convertNode(child, depth);
    });
    return out;
  }

  function convertNode(node, depth = 0) {
    if (node.nodeType === 3) {
      return node.nodeValue.replace(/\u00a0/g, " ");
    }
    if (node.nodeType !== 1) {
      return "";
    }

    const math = extractMathTex(node);
    if (math) {
      return math.display ? `\n\n$$\n${math.tex}\n$$\n\n` : `$${math.tex}$`;
    }

    const tag = node.tagName.toLowerCase();

    if (tag === "br") {
      return "\n";
    }
    if (tag === "hr") {
      return "\n\n---\n\n";
    }
    if (tag === "pre") {
      return convertPre(node);
    }
    if (tag === "table") {
      return convertTable(node);
    }
    if (tag === "ul") {
      return convertList(node, false, depth);
    }
    if (tag === "ol") {
      return convertList(node, true, depth);
    }
    if (tag === "blockquote") {
      const inner = convertChildren(node, depth).trim();
      if (!inner) {
        return "";
      }
      const quoted = inner.split("\n").map((line) => (line.trim() === "" ? ">" : `> ${line}`)).join("\n");
      return `\n\n${quoted}\n\n`;
    }
    if (/^h[1-6]$/.test(tag)) {
      const level = parseInt(tag[1], 10);
      const inner = convertChildren(node, depth).replace(/\n+/g, " ").trim();
      return inner ? `\n\n${"#".repeat(level)} ${inner}\n\n` : "";
    }
    if (tag === "p") {
      const inner = convertChildren(node, depth).trim();
      return inner ? `\n\n${inner}\n\n` : "";
    }
    if (tag === "div" || tag === "section" || tag === "article" || tag === "header" || tag === "main") {
      if (isCodeBlockHeaderDiv(node)) {
        return "";
      }
      const inner = convertChildren(node, depth);
      if (!inner.trim()) {
        return "";
      }
      return `\n${inner.replace(/^\n+|\n+$/g, "")}\n`;
    }
    if (tag === "code") {
      const text = node.textContent || "";
      return text ? makeInlineCode(text) : "";
    }
    if (tag === "strong" || tag === "b") {
      const inner = convertChildren(node, depth);
      return inner.trim() ? wrapInline(inner, "**") : inner;
    }
    if (tag === "em" || tag === "i") {
      const inner = convertChildren(node, depth);
      return inner.trim() ? wrapInline(inner, "*") : inner;
    }
    if (tag === "del" || tag === "s" || tag === "strike") {
      const inner = convertChildren(node, depth);
      return inner.trim() ? wrapInline(inner, "~~") : inner;
    }
    if (tag === "a") {
      const href = (node.getAttribute("href") || "").trim();
      const label = convertChildren(node, depth).trim();
      if (!href || /^javascript:/i.test(href)) {
        return label;
      }
      if (!label || label === href) {
        return href;
      }
      return `[${label}](${href})`;
    }
    if (tag === "img") {
      const alt = (node.getAttribute("alt") || "").trim();
      const src = (node.getAttribute("src") || "").trim();
      if (!src || src.startsWith("data:image/")) {
        return alt ? `[图片: ${alt}]` : "";
      }
      return `![${alt}](${src})`;
    }

    return convertChildren(node, depth);
  }

  function wrapInline(text, marker) {
    const leading = (text.match(/^\s*/) || [""])[0];
    const trailing = (text.match(/\s*$/) || [""])[0];
    const core = text.trim();
    if (!core) {
      return text;
    }
    return `${leading}${marker}${core}${marker}${trailing}`;
  }

  function htmlToMarkdown(html) {
    const parser = new DOMParser();
    const doc = parser.parseFromString(html, "text/html");
    stripUiNoise(doc.body);
    const rawMd = convertChildren(doc.body, 0);
    return cleanTextLines(rawMd);
  }

  function parseClipboardPayload(payload) {
    const rawText = String(payload && payload.text ? payload.text : "");
    const rawHtml = String(payload && payload.html ? payload.html : "");
    const cleanedText = cleanTextLines(rawText);

    if (!rawHtml) {
      return { content: cleanedText, source: "text" };
    }

    const hasRichHtml = RICH_TAG_RE.test(rawHtml);
    if (!hasRichHtml) {
      return { content: cleanedText, source: "text" };
    }

    // Avoid re-wrapping raw Markdown copied via an app's copy button inside a minimal <pre>/<span> wrapper.
    const hasPlainMd = RAW_MD_SIGNAL_RE.test(cleanedText);
    const hasComplexHtml = /<(?:h[1-6]|table|ul|ol|blockquote|math|mjx-container)\b|class=["'][^"']*katex/i.test(rawHtml);
    if (hasPlainMd && !hasComplexHtml) {
      return { content: cleanedText, source: "text" };
    }

    const converted = htmlToMarkdown(rawHtml);
    if (!converted && cleanedText) {
      return { content: cleanedText, source: "text" };
    }

    return { content: converted, source: "html" };
  }

  global.AIQAHtmlToMd = {
    parseClipboardPayload: parseClipboardPayload,
    htmlToMarkdown: htmlToMarkdown,
    cleanTextLines: cleanTextLines,
  };
})(window);
