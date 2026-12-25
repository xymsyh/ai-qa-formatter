(function (global) {
  "use strict";

  const TEMPLATES = [
    { id: "heading", label: "通用标题" },
    { id: "compact", label: "紧凑问答" },
    { id: "callout", label: "Callout" },
    { id: "collapsible", label: "折叠问答" },
  ];

  function pad2(n) {
    return String(n).padStart(2, "0");
  }

  function formatDisplayTimestamp(iso) {
    const d = iso ? new Date(iso) : new Date();
    if (Number.isNaN(d.getTime())) {
      return "";
    }
    return `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())} ${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
  }

  function quoteBlock(text) {
    return String(text || "")
      .split("\n")
      .map((line) => (line === "" ? ">" : `> ${line}`))
      .join("\n");
  }

  function computeNumberedItems(items) {
    const numbered = [];
    let qCount = 0;
    let openQIndex = 0;
    let aCount = 0;

    for (let i = 0; i < items.length; i += 1) {
      const item = items[i];
      if (item.role === "q") {
        qCount += 1;
        openQIndex = qCount;
        numbered.push({ item: item, number: qCount });
      } else {
        let num;
        if (openQIndex > 0) {
          num = openQIndex;
          aCount = Math.max(aCount, openQIndex);
          openQIndex = 0;
        } else {
          aCount += 1;
          num = aCount;
        }
        numbered.push({ item: item, number: num });
      }
    }

    const completePairs = Math.min(
      items.filter((x) => x.role === "q").length,
      items.filter((x) => x.role === "a").length
    );

    return {
      numbered: numbered,
      qTotal: qCount,
      aTotal: items.length - qCount,
      completePairs: completePairs,
    };
  }

  const FENCE_OPEN_RE = /^\s*(`{3,}|~{3,})/;
  // Require whitespace after '#' so hashtags like #Obsidian or #TODO are not shifted.
  const ATX_HEADING_RE = /^([ \t]{0,3})(#+)([ \t]+.*)$/;

  function resolveHeadingTargetBase(templateId, role, includeHeader) {
    if (templateId === "heading") {
      return role === "q" ? 3 : 4;
    }
    return includeHeader ? 2 : 1;
  }

  function shiftHeadings(content, targetBase) {
    const text = String(content || "");
    if (targetBase <= 1 || !text.includes("#")) {
      return text;
    }

    const lines = text.split("\n");
    const headingLineIndices = new Set();
    let minLevel = Infinity;
    let inFence = false;
    let fenceChar = "";
    let fenceLen = 0;

    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      const fenceMatch = line.match(FENCE_OPEN_RE);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        if (!inFence) {
          inFence = true;
          fenceChar = marker[0];
          fenceLen = marker.length;
        } else if (marker[0] === fenceChar && marker.length >= fenceLen && line.trim() === marker) {
          inFence = false;
        }
        continue;
      }
      if (inFence) {
        continue;
      }
      const match = line.match(ATX_HEADING_RE);
      if (match) {
        const level = match[2].length;
        headingLineIndices.add(i);
        if (level < minLevel) {
          minLevel = level;
        }
      }
    }

    const delta = targetBase - minLevel;
    if (headingLineIndices.size === 0 || delta <= 0) {
      return text;
    }

    const prefix = "#".repeat(delta);
    // Keep unlimited '#' count without clamping at 6 or converting to bold.
    return lines
      .map((line, idx) => {
        if (!headingLineIndices.has(idx)) {
          return line;
        }
        const match = line.match(ATX_HEADING_RE);
        return `${match[1]}${prefix}${match[2]}${match[3]}`;
      })
      .join("\n");
  }

  function formatItemBlock(entry, templateId, includeHeader, enableShift) {
    const role = entry.item.role;
    const num = entry.number;
    let content = String(entry.item.content || "").trim();
    if (enableShift) {
      const targetBase = resolveHeadingTargetBase(templateId, role, includeHeader);
      content = shiftHeadings(content, targetBase);
    }

    if (templateId === "compact") {
      if (role === "q") {
        if (content.includes("\n")) {
          return `**问 ${num}：**\n\n${content}`;
        }
        return `**问 ${num}：** ${content}`;
      }
      return `**答 ${num}：**\n\n${content}`;
    }

    if (templateId === "callout") {
      if (role === "q") {
        return `> [!question] Q${num}\n${quoteBlock(content)}`;
      }
      return `> [!note] A${num}\n${quoteBlock(content)}`;
    }

    if (templateId === "collapsible") {
      if (role === "q") {
        return `> [!question] Q${num}\n${quoteBlock(content)}`;
      }
      return `> [!abstract]- A${num}\n${quoteBlock(content)}`;
    }

    // Default: "heading"
    if (role === "q") {
      return `## Q${num}\n\n${quoteBlock(content)}`;
    }
    return `### A${num}\n\n${content}`;
  }

  function formatSessionMarkdown(session, settings) {
    const items = session && Array.isArray(session.items) ? session.items : [];
    const templateId = settings && settings.template ? settings.template : "heading";
    const includeHeader = settings ? Boolean(settings.includeHeader) : true;
    const includeSeparator = settings ? Boolean(settings.includeSeparator) : true;
    const enableShift = settings && typeof settings.shiftHeadings === "boolean" ? settings.shiftHeadings : true;

    const info = computeNumberedItems(items);
    const chunks = [];

    if (includeHeader && session) {
      const title = (session.title || "未命名问答").trim();
      const ts = formatDisplayTimestamp(session.updatedAt || session.createdAt);
      const header = ts ? `# ${title}\n\n> 整理时间：${ts}` : `# ${title}`;
      chunks.push(header);
    }

    // Group Q followed by A into pairs so separators appear cleanly between pairs.
    const groups = [];
    let currentGroup = [];
    for (let i = 0; i < info.numbered.length; i += 1) {
      const entry = info.numbered[i];
      if (entry.item.role === "q" && currentGroup.length > 0) {
        groups.push(currentGroup);
        currentGroup = [entry];
      } else {
        currentGroup.push(entry);
      }
    }
    if (currentGroup.length > 0) {
      groups.push(currentGroup);
    }

    const groupTexts = groups.map((group) =>
      group.map((entry) => formatItemBlock(entry, templateId, includeHeader, enableShift)).join("\n\n")
    );

    if (groupTexts.length > 0) {
      const sep = includeSeparator ? "\n\n---\n\n" : "\n\n";
      chunks.push(groupTexts.join(sep));
    }

    const markdown = chunks.join("\n\n").trim();
    return {
      markdown: markdown,
      stats: {
        items: items.length,
        qTotal: info.qTotal,
        aTotal: info.aTotal,
        completePairs: info.completePairs,
        chars: markdown.length,
      },
      numbered: info.numbered,
    };
  }

  function escapeHtml(str) {
    return String(str || "")
      .replace(/&/g, "&amp;")
      .replace(/</g, "&lt;")
      .replace(/>/g, "&gt;")
      .replace(/"/g, "&quot;");
  }

  function renderInline(raw) {
    const tokens = [];
    const stash = (html) => {
      const key = `\u0000${tokens.length}\u0000`;
      tokens.push(html);
      return key;
    };

    let s = escapeHtml(raw);
    // Inline code first so markdown inside backticks stays literal.
    s = s.replace(/(`+)([^`]+?)\1/g, (_, _ticks, code) => stash(`<code>${code}</code>`));
    // Inline math
    s = s.replace(/\$([^\n$]+?)\$/g, (_, tex) => stash(`<span class="md-math-inline">$${tex}$</span>`));
    // Links (only safe schemes)
    s = s.replace(/\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g, (_, label, url) =>
      stash(`<a href="${url}" target="_blank" rel="noopener noreferrer">${label}</a>`)
    );
    s = s.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    s = s.replace(/~~([^~]+)~~/g, "<del>$1</del>");
    s = s.replace(/(^|[^*])\*([^*\n]+)\*/g, "$1<em>$2</em>");

    s = s.replace(/\u0000(\d+)\u0000/g, (_, idx) => tokens[Number(idx)] || "");
    return s;
  }

  function renderTableLines(lines) {
    if (lines.length < 2) {
      return `<p>${lines.map(renderInline).join("<br>")}</p>`;
    }
    const splitRow = (line) => {
      let row = line.trim();
      if (row.startsWith("|")) row = row.slice(1);
      if (row.endsWith("|")) row = row.slice(0, -1);
      return row.split(/(?<!\\)\|/).map((cell) => cell.trim().replace(/\\\|/g, "|"));
    };

    const headers = splitRow(lines[0]);
    const headHtml = `<thead><tr>${headers.map((h) => `<th>${renderInline(h)}</th>`).join("")}</tr></thead>`;
    const bodyRows = [];
    for (let i = 2; i < lines.length; i += 1) {
      const cells = splitRow(lines[i]);
      bodyRows.push(`<tr>${cells.map((c) => `<td>${renderInline(c)}</td>`).join("")}</tr>`);
    }
    return `<div class="md-table-wrap"><table>${headHtml}<tbody>${bodyRows.join("")}</tbody></table></div>`;
  }

  function renderBlockquoteLines(lines) {
    const stripped = lines.map((line) => line.replace(/^>\s?/, ""));
    const first = stripped[0] || "";
    const calloutMatch = first.match(/^\[!([a-zA-Z]+)\]([-+]?)\s*(.*)$/);
    if (calloutMatch) {
      const type = calloutMatch[1].toLowerCase();
      const fold = calloutMatch[2];
      const title = calloutMatch[3] || type.toUpperCase();
      const bodyMd = stripped.slice(1).join("\n");
      const bodyHtml = renderMarkdownPreview(bodyMd);
      const cls = `md-callout md-callout-${escapeHtml(type)}`;
      if (fold === "-") {
        return `<details class="${cls}"><summary>${renderInline(title)}</summary><div class="md-callout-body">${bodyHtml}</div></details>`;
      }
      return `<div class="${cls}"><div class="md-callout-title">${renderInline(title)}</div><div class="md-callout-body">${bodyHtml}</div></div>`;
    }
    return `<blockquote>${renderMarkdownPreview(stripped.join("\n"))}</blockquote>`;
  }

  function renderMarkdownPreview(markdown) {
    const text = String(markdown || "").replace(/\r\n?/g, "\n");
    if (!text.trim()) {
      return `<div class="preview-empty">暂无内容，开始复制 AI 问答后这里将实时生成 Markdown</div>`;
    }

    const lines = text.split("\n");
    const html = [];
    let i = 0;

    while (i < lines.length) {
      const line = lines[i];

      if (!line.trim()) {
        i += 1;
        continue;
      }

      // Fenced code block
      const fenceMatch = line.match(/^(`{3,}|~{3,})([^\s`]*)\s*$/);
      if (fenceMatch) {
        const marker = fenceMatch[1];
        const lang = fenceMatch[2] || "";
        const codeLines = [];
        i += 1;
        while (i < lines.length) {
          if (lines[i].trim() === marker || (lines[i].startsWith(marker) && lines[i].trim().length >= marker.length && /^`+$|^~+$/.test(lines[i].trim()))) {
            i += 1;
            break;
          }
          codeLines.push(lines[i]);
          i += 1;
        }
        const badge = lang ? `<span class="md-code-lang">${escapeHtml(lang)}</span>` : "";
        html.push(`<div class="md-code-block">${badge}<pre><code>${escapeHtml(codeLines.join("\n"))}</code></pre></div>`);
        continue;
      }

      // Block math $$ ... $$
      if (line.trim() === "$$") {
        const mathLines = [];
        i += 1;
        while (i < lines.length && lines[i].trim() !== "$$") {
          mathLines.push(lines[i]);
          i += 1;
        }
        if (i < lines.length) i += 1;
        html.push(`<div class="md-math-block">$$${escapeHtml(mathLines.join("\n"))}$$</div>`);
        continue;
      }

      // Horizontal rule
      if (/^---+$|^\*\*\*+$/.test(line.trim())) {
        html.push("<hr>");
        i += 1;
        continue;
      }

      // Heading (supports unlimited '#' depth; HTML tags clamp at h6 with data-level badge)
      const headingMatch = line.match(/^(#+)\s+(.+)$/);
      if (headingMatch) {
        const lvl = headingMatch[1].length;
        const tagLvl = Math.min(lvl, 6);
        const attr = lvl > 6 ? ` data-level="${lvl}" class="md-deep-heading"` : "";
        html.push(`<h${tagLvl}${attr}>${renderInline(headingMatch[2])}</h${tagLvl}>`);
        i += 1;
        continue;
      }

      // Blockquote / Obsidian Callout
      if (line.startsWith(">")) {
        const bqLines = [];
        while (i < lines.length && lines[i].startsWith(">")) {
          bqLines.push(lines[i]);
          i += 1;
        }
        html.push(renderBlockquoteLines(bqLines));
        continue;
      }

      // Table
      if (line.includes("|") && i + 1 < lines.length && /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)+\|?$/.test(lines[i + 1].trim())) {
        const tblLines = [];
        while (i < lines.length && lines[i].trim() && lines[i].includes("|")) {
          tblLines.push(lines[i]);
          i += 1;
        }
        html.push(renderTableLines(tblLines));
        continue;
      }

      // Unordered list
      if (/^\s*[-*+]\s+/.test(line)) {
        const listItems = [];
        while (i < lines.length && /^\s*[-*+]\s+/.test(lines[i])) {
          const itemText = lines[i].replace(/^\s*[-*+]\s+/, "");
          const cb = itemText.match(/^\[([ xX])\]\s+(.*)$/);
          if (cb) {
            const checked = cb[1].toLowerCase() === "x" ? "checked" : "";
            listItems.push(`<li class="md-task"><input type="checkbox" disabled ${checked}> ${renderInline(cb[2])}</li>`);
          } else {
            listItems.push(`<li>${renderInline(itemText)}</li>`);
          }
          i += 1;
        }
        html.push(`<ul>${listItems.join("")}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\s*\d+\.\s+/.test(line)) {
        const listItems = [];
        while (i < lines.length && /^\s*\d+\.\s+/.test(lines[i])) {
          listItems.push(`<li>${renderInline(lines[i].replace(/^\s*\d+\.\s+/, ""))}</li>`);
          i += 1;
        }
        html.push(`<ol>${listItems.join("")}</ol>`);
        continue;
      }

      // Paragraph
      const pLines = [];
      while (
        i < lines.length &&
        lines[i].trim() &&
        !/^(#+\s|>|`{3,}|~{3,}|---+$|\*\*\*+$|\$\$$|\s*[-*+]\s+|\s*\d+\.\s+)/.test(lines[i])
      ) {
        pLines.push(lines[i]);
        i += 1;
      }
      if (pLines.length > 0) {
        html.push(`<p>${pLines.map(renderInline).join("<br>")}</p>`);
      } else {
        html.push(`<p>${renderInline(line)}</p>`);
        i += 1;
      }
    }

    return html.join("\n");
  }

  global.AIQAFormatter = {
    TEMPLATES: TEMPLATES,
    computeNumberedItems: computeNumberedItems,
    shiftHeadings: shiftHeadings,
    formatSessionMarkdown: formatSessionMarkdown,
    renderMarkdownPreview: renderMarkdownPreview,
    formatDisplayTimestamp: formatDisplayTimestamp,
  };
})(window);
