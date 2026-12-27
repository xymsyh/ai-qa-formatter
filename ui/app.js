(function () {
  "use strict";

  const HtmlToMd = window.AIQAHtmlToMd;
  const Formatter = window.AIQAFormatter;

  const state = {
    store: null,
    listening: true,
    miniMode: false,
    drawerOpen: false,
    viewMode: "source", // "source" | "preview"
    editingItemId: null,
    undoStack: [],
    lastCapturedHash: "",
    flashItemId: null,
    clearConfirmTimer: null,
    clearConfirming: false,
    saveTimer: null,
    toastTimer: null,
    dragItemId: null,
    audioCtx: null,
  };

  const dom = {};

  function qs(id) {
    return document.getElementById(id);
  }

  function bindDom() {
    const ids = [
      "fullShell", "miniShell", "btnHistoryToggle", "sessionTitleInput",
      "statusPill", "statusPillText", "btnPin", "btnSound", "iconSoundOff", "iconSoundOn",
      "btnEnterMini", "historyDrawer", "btnNewSession", "sessionList",
      "leftPane", "rightPane", "splitter", "btnListenToggle", "btnListenText",
      "segNextQ", "segNextA", "btnUndo", "btnClear", "cardList",
      "templateTabs", "btnToggleHeader", "btnToggleSep", "btnToggleShift", "btnViewSource", "btnViewPreview",
      "btnExport", "mdSource", "mdPreview", "statsText", "btnCopyAll", "btnCopyAllText",
      "miniStatusDot", "btnMiniNewSession", "btnMiniPin", "btnExitMini", "miniRoleCard", "miniRoleHint",
      "miniRoleTarget", "miniStats", "miniLastSnippet", "btnMiniListen", "btnMiniCopy",
      "toast",
    ];
    for (let i = 0; i < ids.length; i += 1) {
      dom[ids[i]] = qs(ids[i]);
    }
  }

  function uid() {
    return Math.random().toString(16).slice(2, 10) + Date.now().toString(16).slice(-4);
  }

  function nowIso() {
    return new Date().toISOString().slice(0, 19);
  }

  function formatShortTime(iso) {
    if (!iso) return "";
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return "";
    const hh = String(d.getHours()).padStart(2, "0");
    const mm = String(d.getMinutes()).padStart(2, "0");
    return `${hh}:${mm}`;
  }

  function simpleHash(str) {
    let h = 5381;
    for (let i = 0; i < str.length; i += 1) {
      h = ((h << 5) + h) ^ str.charCodeAt(i);
    }
    return `${str.length}:${(h >>> 0).toString(16)}`;
  }

  function getActiveSession() {
    const sessions = state.store.sessions;
    const found = sessions.find((s) => s.id === state.store.activeSessionId);
    if (found) return found;
    state.store.activeSessionId = sessions[0].id;
    return sessions[0];
  }

  function api() {
    return window.pywebview && window.pywebview.api ? window.pywebview.api : null;
  }

  function scheduleSave() {
    if (!state.store) return;
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(() => {
      const bridge = api();
      if (bridge) {
        bridge.save_state(state.store);
      }
    }, 220);
  }

  function saveNow() {
    if (!state.store) return;
    clearTimeout(state.saveTimer);
    const bridge = api();
    if (bridge) {
      bridge.save_state(state.store);
    }
  }

  function showToast(message, tone) {
    dom.toast.textContent = message;
    dom.toast.className = "toast is-visible" + (tone ? ` is-${tone}` : "");
    clearTimeout(state.toastTimer);
    state.toastTimer = setTimeout(() => {
      dom.toast.classList.remove("is-visible");
    }, 2100);
  }

  function playTone(kind) {
    if (!state.store || !state.store.settings.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      const ctx = state.audioCtx;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.connect(gain);
      gain.connect(ctx.destination);

      const now = ctx.currentTime;
      osc.type = kind === "skip" ? "triangle" : "sine";
      const freq = kind === "q" ? 660 : kind === "a" ? 520 : 280;
      osc.frequency.setValueAtTime(freq, now);
      if (kind !== "skip") {
        osc.frequency.exponentialRampToValueAtTime(freq * 1.16, now + 0.08);
      }
      gain.gain.setValueAtTime(0.0001, now);
      gain.gain.exponentialRampToValueAtTime(kind === "skip" ? 0.03 : 0.06, now + 0.015);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + 0.14);
      osc.start(now);
      osc.stop(now + 0.15);
    } catch (_err) {
      // Audio feedback is optional; ignore browser audio policy errors.
    }
  }

  function pushUndo(snapshot) {
    state.undoStack.push(snapshot);
    if (state.undoStack.length > 25) {
      state.undoStack.shift();
    }
  }

  function cloneSessionSnapshot(session) {
    return {
      sessionId: session.id,
      nextRole: session.nextRole,
      items: session.items.map((item) => Object.assign({}, item)),
    };
  }

  function nextTargetLabel(session) {
    const info = Formatter.computeNumberedItems(session.items);
    if (session.nextRole === "q") {
      return `问 · Q${info.qTotal + 1}`;
    }
    const openQ = info.qTotal > info.aTotal ? info.qTotal : info.aTotal + 1;
    return `答 · A${openQ}`;
  }

  function renderTopbar() {
    const session = getActiveSession();
    const settings = state.store.settings;

    if (document.activeElement !== dom.sessionTitleInput) {
      dom.sessionTitleInput.value = session.title;
    }

    dom.statusPill.className = "status-pill";
    dom.miniStatusDot.className = "status-dot";
    dom.miniRoleCard.className = "mini-role-card";

    if (!state.listening) {
      dom.statusPill.classList.add("is-paused");
      dom.statusPillText.textContent = "已暂停监听 · 点击继续";
      dom.btnListenToggle.classList.add("is-paused");
      dom.btnListenText.textContent = "继续监听";
      dom.btnMiniListen.textContent = "继续";
      dom.miniStatusDot.classList.add("is-paused");
      dom.miniRoleCard.classList.add("is-paused");
      dom.miniRoleHint.textContent = "监听已暂停";
      dom.miniRoleTarget.textContent = nextTargetLabel(session);
    } else if (session.nextRole === "q") {
      dom.statusPill.classList.add("is-q");
      dom.statusPillText.textContent = "监听中 · 等待「问」";
      dom.btnListenToggle.classList.remove("is-paused");
      dom.btnListenText.textContent = "暂停监听";
      dom.btnMiniListen.textContent = "暂停";
      dom.miniStatusDot.classList.add("is-q");
      dom.miniRoleCard.classList.add("is-q");
      dom.miniRoleHint.textContent = "等待复制";
      dom.miniRoleTarget.textContent = nextTargetLabel(session);
    } else {
      dom.statusPill.classList.add("is-a");
      dom.statusPillText.textContent = "监听中 · 等待「答」";
      dom.btnListenToggle.classList.remove("is-paused");
      dom.btnListenText.textContent = "暂停监听";
      dom.btnMiniListen.textContent = "暂停";
      dom.miniStatusDot.classList.add("is-a");
      dom.miniRoleCard.classList.add("is-a");
      dom.miniRoleHint.textContent = "等待复制";
      dom.miniRoleTarget.textContent = nextTargetLabel(session);
    }

    dom.segNextQ.classList.toggle("is-selected", session.nextRole === "q");
    dom.segNextA.classList.toggle("is-selected", session.nextRole === "a");

    dom.btnPin.classList.toggle("is-active", settings.alwaysOnTop);
    dom.btnMiniPin.classList.toggle("is-active", settings.alwaysOnTop);

    dom.btnSound.classList.toggle("is-active", settings.soundEnabled);
    dom.btnSound.title = settings.soundEnabled ? "提示音效：开" : "提示音效：关";
    dom.iconSoundOn.classList.toggle("hidden", !settings.soundEnabled);
    dom.iconSoundOff.classList.toggle("hidden", settings.soundEnabled);

    dom.btnHistoryToggle.classList.toggle("is-active", state.drawerOpen);
    dom.historyDrawer.classList.toggle("hidden", !state.drawerOpen);

    dom.btnUndo.disabled = state.undoStack.length === 0;
    dom.btnClear.disabled = session.items.length === 0;
    dom.btnClear.textContent = state.clearConfirming ? "确认清空？" : "清空";
    dom.btnClear.classList.toggle("is-confirming", state.clearConfirming);
  }

  function renderHistory() {
    if (!state.drawerOpen) return;
    const list = dom.sessionList;
    list.innerHTML = "";
    const sorted = state.store.sessions.slice().sort((a, b) => (b.updatedAt || "").localeCompare(a.updatedAt || ""));

    for (let i = 0; i < sorted.length; i += 1) {
      const s = sorted[i];
      const el = document.createElement("div");
      el.className = "session-item" + (s.id === state.store.activeSessionId ? " is-active" : "");

      const titleDiv = document.createElement("div");
      titleDiv.className = "session-item-title";
      titleDiv.textContent = s.title || "未命名问答";

      const metaDiv = document.createElement("div");
      metaDiv.className = "session-item-meta";
      const info = Formatter.computeNumberedItems(s.items);
      metaDiv.textContent = `${info.completePairs} 组 · ${s.items.length} 条 · ${Formatter.formatDisplayTimestamp(s.updatedAt)}`;

      const actions = document.createElement("div");
      actions.className = "session-item-actions";

      const delBtn = document.createElement("button");
      delBtn.className = "tiny-icon-btn is-danger";
      delBtn.title = "删除会话";
      delBtn.textContent = "×";
      delBtn.addEventListener("click", (ev) => {
        ev.stopPropagation();
        deleteSession(s.id);
      });

      actions.appendChild(delBtn);
      el.appendChild(titleDiv);
      el.appendChild(metaDiv);
      el.appendChild(actions);

      el.addEventListener("click", () => {
        switchSession(s.id);
      });
      list.appendChild(el);
    }
  }

  function renderTemplates() {
    const activeTpl = state.store.settings.template;
    dom.templateTabs.innerHTML = "";
    Formatter.TEMPLATES.forEach((tpl) => {
      const btn = document.createElement("button");
      btn.className = "tpl-tab" + (tpl.id === activeTpl ? " is-active" : "");
      btn.textContent = tpl.label;
      btn.addEventListener("click", () => {
        state.store.settings.template = tpl.id;
        scheduleSave();
        renderTemplates();
        renderOutput();
      });
      dom.templateTabs.appendChild(btn);
    });

    dom.btnToggleHeader.classList.toggle("is-on", state.store.settings.includeHeader);
    dom.btnToggleSep.classList.toggle("is-on", state.store.settings.includeSeparator);
    dom.btnToggleShift.classList.toggle("is-on", Boolean(state.store.settings.shiftHeadings));
    dom.btnViewSource.classList.toggle("is-selected", state.viewMode === "source");
    dom.btnViewPreview.classList.toggle("is-selected", state.viewMode === "preview");
  }

  function renderCards(numberedEntries) {
    const container = dom.cardList;
    const session = getActiveSession();
    container.innerHTML = "";

    if (session.items.length === 0) {
      const empty = document.createElement("div");
      empty.className = "empty-state";
      const pausedCls = state.listening ? "" : " is-paused";
      const coreText = state.listening ? (session.nextRole === "q" ? "Q" : "A") : "Ⅱ";
      const titleText = state.listening
        ? `已开启监听，等待复制「${session.nextRole === "q" ? "问" : "答"}」`
        : "剪贴板监听已暂停";
      const descText = state.listening
        ? "去 AI 对话页面按「问 → 答 → 问 → 答」顺序复制内容，软件会自动抓取并保留 Markdown、代码块、表格和数学公式。"
        : "点击上方「继续监听」即可恢复自动捕获。启动时剪贴板已有内容不会被误抓。";

      empty.innerHTML = `
        <div class="radar-ring${pausedCls}"><span class="radar-core">${coreText}</span></div>
        <div class="empty-title">${titleText}</div>
        <div class="empty-desc">${descText}</div>
      `;
      container.appendChild(empty);
      return;
    }

    for (let i = 0; i < numberedEntries.length; i += 1) {
      const entry = numberedEntries[i];
      const item = entry.item;
      const num = entry.number;
      const isEditing = state.editingItemId === item.id;

      const card = document.createElement("article");
      card.className = `qa-card is-${item.role}` + (state.flashItemId === item.id ? " is-flash" : "");
      card.dataset.id = item.id;
      card.draggable = !isEditing;

      // Drag and drop reordering
      card.addEventListener("dragstart", (ev) => {
        state.dragItemId = item.id;
        card.classList.add("is-dragging");
        ev.dataTransfer.effectAllowed = "move";
        ev.dataTransfer.setData("text/plain", item.id);
      });
      card.addEventListener("dragend", () => {
        state.dragItemId = null;
        card.classList.remove("is-dragging");
        container.querySelectorAll(".drop-before, .drop-after").forEach((n) => {
          n.classList.remove("drop-before", "drop-after");
        });
      });
      card.addEventListener("dragover", (ev) => {
        if (!state.dragItemId || state.dragItemId === item.id) return;
        ev.preventDefault();
        const rect = card.getBoundingClientRect();
        const before = ev.clientY < rect.top + rect.height / 2;
        card.classList.toggle("drop-before", before);
        card.classList.toggle("drop-after", !before);
      });
      card.addEventListener("dragleave", () => {
        card.classList.remove("drop-before", "drop-after");
      });
      card.addEventListener("drop", (ev) => {
        if (!state.dragItemId || state.dragItemId === item.id) return;
        ev.preventDefault();
        const rect = card.getBoundingClientRect();
        const before = ev.clientY < rect.top + rect.height / 2;
        reorderItem(state.dragItemId, item.id, before);
      });

      const header = document.createElement("div");
      header.className = "card-header";

      const hLeft = document.createElement("div");
      hLeft.className = "card-header-left";

      const handle = document.createElement("span");
      handle.className = "drag-handle";
      handle.title = "拖动排序";
      handle.textContent = "⋮⋮";

      const roleBtn = document.createElement("button");
      roleBtn.className = `role-badge is-${item.role}`;
      roleBtn.title = "点击切换 问 / 答";
      roleBtn.textContent = item.role === "q" ? `Q${num} 问` : `A${num} 答`;
      roleBtn.addEventListener("click", () => toggleItemRole(item.id));

      const sourceTag = document.createElement("span");
      sourceTag.className = "source-tag";
      sourceTag.textContent = item.source === "html" ? "HTML→MD" : item.source === "manual" ? "编辑" : "MD";

      const timeSpan = document.createElement("span");
      timeSpan.className = "card-time";
      timeSpan.textContent = formatShortTime(item.createdAt);

      hLeft.appendChild(handle);
      hLeft.appendChild(roleBtn);
      hLeft.appendChild(sourceTag);
      hLeft.appendChild(timeSpan);

      const actions = document.createElement("div");
      actions.className = "card-actions";

      if (i > 0) {
        const mergeBtn = document.createElement("button");
        mergeBtn.className = "card-btn";
        mergeBtn.title = "合并到上一条末尾";
        mergeBtn.textContent = "合并↑";
        mergeBtn.addEventListener("click", () => mergeWithPrevious(item.id));
        actions.appendChild(mergeBtn);
      }

      const editBtn = document.createElement("button");
      editBtn.className = "card-btn";
      editBtn.textContent = isEditing ? "完成" : "编辑";
      editBtn.addEventListener("click", () => {
        if (isEditing) {
          const ta = card.querySelector("textarea.card-editor");
          if (ta) commitEdit(item.id, ta.value);
        } else {
          state.editingItemId = item.id;
          renderAll();
        }
      });
      actions.appendChild(editBtn);

      const delBtn = document.createElement("button");
      delBtn.className = "card-btn is-danger";
      delBtn.textContent = "删除";
      delBtn.addEventListener("click", () => deleteItem(item.id));
      actions.appendChild(delBtn);

      header.appendChild(hLeft);
      header.appendChild(actions);
      card.appendChild(header);

      if (isEditing) {
        const wrap = document.createElement("div");
        wrap.className = "card-editor-wrap";
        const ta = document.createElement("textarea");
        ta.className = "card-editor";
        ta.value = item.content;
        ta.spellcheck = false;
        ta.addEventListener("keydown", (ev) => {
          if ((ev.ctrlKey || ev.metaKey) && ev.key === "Enter") {
            ev.preventDefault();
            commitEdit(item.id, ta.value);
          } else if (ev.key === "Escape") {
            state.editingItemId = null;
            renderAll();
          }
        });

        const edActions = document.createElement("div");
        edActions.className = "card-editor-actions";
        const hint = document.createElement("span");
        hint.className = "editor-hint";
        hint.textContent = "Ctrl+Enter 保存 · Esc 取消";

        const btnGroup = document.createElement("div");
        btnGroup.className = "toolbar-group";
        const cancelBtn = document.createElement("button");
        cancelBtn.className = "ghost-btn";
        cancelBtn.textContent = "取消";
        cancelBtn.addEventListener("click", () => {
          state.editingItemId = null;
          renderAll();
        });
        const saveBtn = document.createElement("button");
        saveBtn.className = "mini-action-btn is-accent";
        saveBtn.textContent = "保存";
        saveBtn.addEventListener("click", () => commitEdit(item.id, ta.value));

        btnGroup.appendChild(cancelBtn);
        btnGroup.appendChild(saveBtn);
        edActions.appendChild(hint);
        edActions.appendChild(btnGroup);
        wrap.appendChild(ta);
        wrap.appendChild(edActions);
        card.appendChild(wrap);

        requestAnimationFrame(() => {
          ta.focus();
          ta.setSelectionRange(ta.value.length, ta.value.length);
        });
      } else {
        const body = document.createElement("div");
        const isShort = item.content.length < 240 && item.content.split("\n").length <= 6;
        body.className = "card-body" + (isShort ? " is-short" : "");
        body.textContent = item.content;
        body.title = "双击直接编辑";
        body.addEventListener("dblclick", () => {
          state.editingItemId = item.id;
          renderAll();
        });
        card.appendChild(body);
      }

      container.appendChild(card);
    }

    if (state.flashItemId) {
      const flashed = state.flashItemId;
      setTimeout(() => {
        if (state.flashItemId === flashed) state.flashItemId = null;
      }, 700);
    }
  }

  function renderOutput() {
    const session = getActiveSession();
    const formatted = Formatter.formatSessionMarkdown(session, state.store.settings);
    const md = formatted.markdown;
    const stats = formatted.stats;

    dom.mdSource.value = md;
    dom.mdSource.classList.toggle("hidden", state.viewMode !== "source");
    dom.mdPreview.classList.toggle("hidden", state.viewMode !== "preview");
    if (state.viewMode === "preview") {
      dom.mdPreview.innerHTML = Formatter.renderMarkdownPreview(md);
    }

    dom.statsText.textContent = `${stats.completePairs} 组问答 · ${stats.items} 条 · ${stats.chars} 字`;
    dom.miniStats.textContent = `已收 ${stats.items} 条 · ${stats.completePairs} 组完整`;

    if (session.items.length > 0) {
      const last = session.items[session.items.length - 1];
      const prefix = last.role === "q" ? "刚收[问]：" : "刚收[答]：";
      dom.miniLastSnippet.textContent = prefix + last.content.replace(/\s+/g, " ").slice(0, 48);
    } else {
      dom.miniLastSnippet.textContent = "复制第一个问题即可自动捕获";
    }

    const canCopy = md.length > 0 && session.items.length > 0;
    dom.btnCopyAll.disabled = !canCopy;
    dom.btnMiniCopy.disabled = !canCopy;
    return formatted;
  }

  function renderAll() {
    if (!state.store) return;
    renderTopbar();
    renderTemplates();
    renderHistory();
    const formatted = renderOutput();
    renderCards(formatted.numbered);
  }

  // ---- Session & Item Actions ----
  function switchSession(sessionId) {
    state.store.activeSessionId = sessionId;
    state.editingItemId = null;
    state.undoStack = [];
    state.clearConfirming = false;
    state.lastCapturedHash = "";
    saveNow();
    renderAll();
  }

  async function ensureListeningActive() {
    if (state.listening) return false;
    const bridge = api();
    if (bridge) {
      const res = await bridge.set_listening(true);
      state.listening = Boolean(res.listening);
    } else {
      state.listening = true;
    }
    return state.listening;
  }

  async function createSession() {
    const current = getActiveSession();
    if (current.items.length === 0 && current.title === "未命名问答") {
      current.nextRole = "q";
      const resumed = await ensureListeningActive();
      renderAll();
      showToast(resumed ? "当前已是新会话，已恢复监听" : "当前已是新会话", "");
      return;
    }

    const now = nowIso();
    const session = {
      id: uid(),
      title: "未命名问答",
      createdAt: now,
      updatedAt: now,
      nextRole: "q",
      items: [],
    };
    state.store.sessions.unshift(session);
    state.store.activeSessionId = session.id;
    state.editingItemId = null;
    state.undoStack = [];
    state.clearConfirming = false;
    state.lastCapturedHash = "";
    const resumed = await ensureListeningActive();
    saveNow();
    renderAll();
    showToast(resumed ? "已新建会话并恢复监听" : "已新建会话", "");
  }

  function deleteSession(sessionId) {
    if (state.store.sessions.length <= 1) {
      const s = state.store.sessions[0];
      pushUndo(cloneSessionSnapshot(s));
      s.items = [];
      s.nextRole = "q";
      s.title = "未命名问答";
      s.updatedAt = nowIso();
      state.lastCapturedHash = "";
      saveNow();
      renderAll();
      showToast("已重置唯一会话", "warn");
      return;
    }
    state.store.sessions = state.store.sessions.filter((s) => s.id !== sessionId);
    if (state.store.activeSessionId === sessionId) {
      state.store.activeSessionId = state.store.sessions[0].id;
      state.undoStack = [];
      state.lastCapturedHash = "";
    }
    saveNow();
    renderAll();
    showToast("已删除会话", "warn");
  }

  function setNextRole(role) {
    const session = getActiveSession();
    session.nextRole = role === "a" ? "a" : "q";
    scheduleSave();
    renderAll();
  }

  function toggleItemRole(itemId) {
    const session = getActiveSession();
    const item = session.items.find((x) => x.id === itemId);
    if (!item) return;
    pushUndo(cloneSessionSnapshot(session));
    item.role = item.role === "q" ? "a" : "q";
    session.updatedAt = nowIso();
    scheduleSave();
    renderAll();
  }

  function mergeWithPrevious(itemId) {
    const session = getActiveSession();
    const idx = session.items.findIndex((x) => x.id === itemId);
    if (idx <= 0) return;
    pushUndo(cloneSessionSnapshot(session));
    const prev = session.items[idx - 1];
    const curr = session.items[idx];
    prev.content = `${prev.content}\n\n${curr.content}`.trim();
    session.items.splice(idx, 1);
    session.updatedAt = nowIso();
    scheduleSave();
    renderAll();
    showToast("已合并到上一条", "");
  }

  function commitEdit(itemId, newContent) {
    const session = getActiveSession();
    const item = session.items.find((x) => x.id === itemId);
    state.editingItemId = null;
    if (!item) {
      renderAll();
      return;
    }
    const trimmed = String(newContent || "").trim();
    if (!trimmed) {
      deleteItem(itemId);
      return;
    }
    if (trimmed !== item.content) {
      pushUndo(cloneSessionSnapshot(session));
      item.content = trimmed;
      item.source = "manual";
      session.updatedAt = nowIso();
      scheduleSave();
    }
    renderAll();
  }

  function deleteItem(itemId) {
    const session = getActiveSession();
    const idx = session.items.findIndex((x) => x.id === itemId);
    if (idx === -1) return;
    pushUndo(cloneSessionSnapshot(session));
    session.items.splice(idx, 1);
    if (session.items.length === 0) {
      session.nextRole = "q";
      state.lastCapturedHash = "";
    }
    session.updatedAt = nowIso();
    scheduleSave();
    renderAll();
    showToast("已删除，可点「撤销」恢复", "");
  }

  function reorderItem(dragId, targetId, insertBefore) {
    const session = getActiveSession();
    const fromIdx = session.items.findIndex((x) => x.id === dragId);
    const toIdx = session.items.findIndex((x) => x.id === targetId);
    if (fromIdx === -1 || toIdx === -1 || fromIdx === toIdx) return;

    pushUndo(cloneSessionSnapshot(session));
    const moved = session.items.splice(fromIdx, 1)[0];
    let targetAfter = session.items.findIndex((x) => x.id === targetId);
    if (!insertBefore) targetAfter += 1;
    session.items.splice(targetAfter, 0, moved);
    session.updatedAt = nowIso();
    scheduleSave();
    renderAll();
  }

  function undoLastAction() {
    if (state.undoStack.length === 0) return;
    const snap = state.undoStack.pop();
    const session = state.store.sessions.find((s) => s.id === snap.sessionId);
    if (!session) return;
    session.items = snap.items;
    session.nextRole = snap.nextRole;
    session.updatedAt = nowIso();
    state.editingItemId = null;
    state.lastCapturedHash = session.items.length > 0
      ? simpleHash(session.items[session.items.length - 1].content)
      : "";
    scheduleSave();
    renderAll();
    showToast("已撤销上一步操作", "");
  }

  function clearCurrentSession() {
    const session = getActiveSession();
    if (session.items.length === 0) return;
    if (!state.clearConfirming) {
      state.clearConfirming = true;
      renderTopbar();
      clearTimeout(state.clearConfirmTimer);
      state.clearConfirmTimer = setTimeout(() => {
        state.clearConfirming = false;
        renderTopbar();
      }, 2800);
      return;
    }
    clearTimeout(state.clearConfirmTimer);
    state.clearConfirming = false;
    pushUndo(cloneSessionSnapshot(session));
    session.items = [];
    session.nextRole = "q";
    session.updatedAt = nowIso();
    state.lastCapturedHash = "";
    saveNow();
    renderAll();
    showToast("已清空当前会话", "warn");
  }

  // ---- Controls ----
  async function toggleListening() {
    const target = !state.listening;
    const bridge = api();
    if (bridge) {
      const res = await bridge.set_listening(target);
      state.listening = Boolean(res.listening);
    } else {
      state.listening = target;
    }
    renderAll();
    showToast(state.listening ? "已继续监听剪贴板" : "已暂停监听", state.listening ? "" : "warn");
  }

  async function togglePin() {
    const target = !state.store.settings.alwaysOnTop;
    state.store.settings.alwaysOnTop = target;
    const bridge = api();
    if (bridge) {
      await bridge.set_always_on_top(target);
    }
    scheduleSave();
    renderTopbar();
    showToast(target ? "已置顶窗口" : "已取消置顶", "");
  }

  function toggleSound() {
    state.store.settings.soundEnabled = !state.store.settings.soundEnabled;
    scheduleSave();
    renderTopbar();
    if (state.store.settings.soundEnabled) {
      playTone("q");
      showToast("已开启捕获提示音", "");
    } else {
      showToast("已关闭捕获提示音", "");
    }
  }

  async function setMiniMode(enabled) {
    state.miniMode = Boolean(enabled);
    const bridge = api();
    if (bridge) {
      await bridge.set_mini_mode(state.miniMode);
    }
    document.body.classList.toggle("is-mini", state.miniMode);
    dom.fullShell.classList.toggle("hidden", state.miniMode);
    dom.miniShell.classList.toggle("hidden", !state.miniMode);
    renderAll();
  }

  async function copyAllMarkdown() {
    const session = getActiveSession();
    const formatted = Formatter.formatSessionMarkdown(session, state.store.settings);
    const md = formatted.markdown;
    if (!md) return;

    const bridge = api();
    let ok = false;
    if (bridge) {
      const res = await bridge.copy_text(md, true);
      ok = Boolean(res.ok);
      state.listening = Boolean(res.listening);
    } else if (navigator.clipboard) {
      await navigator.clipboard.writeText(md);
      state.listening = false;
      ok = true;
    }

    if (!ok) {
      showToast("写入剪贴板失败，请重试", "warn");
      return;
    }

    renderAll();
    const btns = [dom.btnCopyAll, dom.btnMiniCopy];
    btns.forEach((b) => b.classList.add("is-copied"));
    dom.btnCopyAllText.textContent = "已复制并暂停监听";
    dom.btnMiniCopy.textContent = "已复制 ✓";
    playTone("q");
    showToast("全文已复制并自动暂停监听", "a");

    setTimeout(() => {
      btns.forEach((b) => b.classList.remove("is-copied"));
      dom.btnCopyAllText.textContent = "一键复制全文";
      dom.btnMiniCopy.textContent = "一键复制全文";
    }, 1800);
  }

  async function exportMarkdown() {
    const session = getActiveSession();
    const formatted = Formatter.formatSessionMarkdown(session, state.store.settings);
    if (!formatted.markdown) {
      showToast("当前没有可导出的内容", "warn");
      return;
    }
    const bridge = api();
    if (!bridge) return;
    const res = await bridge.export_markdown(session.title || "AI问答整理", formatted.markdown);
    if (res && res.ok) {
      showToast("已导出 Markdown 文件", "a");
    }
  }

  // ---- Clipboard Event Ingestion ----
  function handleClipboardPayload(payload) {
    if (!state.store || !state.listening) return;

    const hasText = Boolean(payload && String(payload.text || "").trim());
    const hasHtml = Boolean(payload && String(payload.html || "").trim());
    const hasImage = Boolean(payload && payload.hasImage);
    const hasFiles = Boolean(payload && payload.hasFiles);

    if (!hasText && !hasHtml) {
      if (hasImage) {
        playTone("skip");
        showToast("已跳过纯图片复制", "warn");
      } else if (hasFiles) {
        playTone("skip");
        showToast("已跳过文件复制", "warn");
      }
      return;
    }

    const parsed = HtmlToMd.parseClipboardPayload(payload);
    const content = (parsed.content || "").trim();
    if (!content) return;

    const session = getActiveSession();
    const contentHash = simpleHash(content);
    const lastItem = session.items.length > 0 ? session.items[session.items.length - 1] : null;
    if ((lastItem && simpleHash(lastItem.content) === contentHash) || state.lastCapturedHash === contentHash) {
      playTone("skip");
      showToast("内容与上一条重复，已忽略", "warn");
      return;
    }

    pushUndo(cloneSessionSnapshot(session));
    const role = session.nextRole === "a" ? "a" : "q";
    const item = {
      id: uid(),
      role: role,
      content: content,
      source: parsed.source,
      createdAt: nowIso(),
    };
    session.items.push(item);
    session.nextRole = role === "q" ? "a" : "q";
    session.updatedAt = nowIso();
    state.lastCapturedHash = contentHash;
    state.flashItemId = item.id;

    // Auto-title session from the first question if still unnamed.
    if (role === "q" && session.items.length === 1 && session.title === "未命名问答") {
      const firstLine = content.replace(/[#>*`\[\]]/g, "").split("\n")[0].trim();
      if (firstLine) {
        session.title = firstLine.length > 26 ? firstLine.slice(0, 26) + "…" : firstLine;
      }
    }

    scheduleSave();
    renderAll();

    const info = Formatter.computeNumberedItems(session.items);
    const lastNum = info.numbered[info.numbered.length - 1].number;
    const roleLabel = role === "q" ? `问 Q${lastNum}` : `答 A${lastNum}`;
    const srcLabel = parsed.source === "html" ? "（HTML→MD）" : "";
    playTone(role);
    showToast(`已捕获 ${roleLabel}${srcLabel}`, role);

    requestAnimationFrame(() => {
      dom.cardList.scrollTop = dom.cardList.scrollHeight;
    });
  }

  window.__onClipboardEvent = handleClipboardPayload;

  // ---- Splitter Drag ----
  function initSplitter() {
    let dragging = false;
    dom.splitter.addEventListener("mousedown", (ev) => {
      ev.preventDefault();
      dragging = true;
      dom.splitter.classList.add("is-dragging");
      document.body.style.cursor = "col-resize";
    });
    window.addEventListener("mousemove", (ev) => {
      if (!dragging) return;
      const wsRect = dom.leftPane.parentElement.getBoundingClientRect();
      const drawerOffset = state.drawerOpen ? dom.historyDrawer.getBoundingClientRect().width : 0;
      const available = wsRect.width - drawerOffset;
      const rawLeft = ev.clientX - wsRect.left - drawerOffset;
      const clamped = Math.max(290, Math.min(available - 290, rawLeft));
      const pct = (clamped / available) * 100;
      dom.leftPane.style.flex = `0 0 ${pct}%`;
    });
    window.addEventListener("mouseup", () => {
      if (!dragging) return;
      dragging = false;
      dom.splitter.classList.remove("is-dragging");
      document.body.style.cursor = "";
    });
  }

  function bindEvents() {
    dom.btnHistoryToggle.addEventListener("click", () => {
      state.drawerOpen = !state.drawerOpen;
      renderTopbar();
      renderHistory();
    });
    dom.btnNewSession.addEventListener("click", createSession);
    dom.btnMiniNewSession.addEventListener("click", createSession);

    dom.sessionTitleInput.addEventListener("input", () => {
      const s = getActiveSession();
      s.title = dom.sessionTitleInput.value.trim() || "未命名问答";
      s.updatedAt = nowIso();
      scheduleSave();
      renderOutput();
      renderHistory();
    });

    dom.statusPill.addEventListener("click", toggleListening);
    dom.btnListenToggle.addEventListener("click", toggleListening);
    dom.btnMiniListen.addEventListener("click", toggleListening);

    dom.segNextQ.addEventListener("click", () => setNextRole("q"));
    dom.segNextA.addEventListener("click", () => setNextRole("a"));
    dom.miniRoleCard.addEventListener("click", () => {
      const s = getActiveSession();
      setNextRole(s.nextRole === "q" ? "a" : "q");
    });

    dom.btnUndo.addEventListener("click", undoLastAction);
    dom.btnClear.addEventListener("click", clearCurrentSession);

    dom.btnPin.addEventListener("click", togglePin);
    dom.btnMiniPin.addEventListener("click", togglePin);
    dom.btnSound.addEventListener("click", toggleSound);

    dom.btnEnterMini.addEventListener("click", () => setMiniMode(true));
    dom.btnExitMini.addEventListener("click", () => setMiniMode(false));

    dom.btnToggleHeader.addEventListener("click", () => {
      state.store.settings.includeHeader = !state.store.settings.includeHeader;
      scheduleSave();
      renderTemplates();
      renderOutput();
    });
    dom.btnToggleSep.addEventListener("click", () => {
      state.store.settings.includeSeparator = !state.store.settings.includeSeparator;
      scheduleSave();
      renderTemplates();
      renderOutput();
    });
    dom.btnToggleShift.addEventListener("click", () => {
      state.store.settings.shiftHeadings = !state.store.settings.shiftHeadings;
      scheduleSave();
      renderTemplates();
      renderOutput();
    });

    dom.btnViewSource.addEventListener("click", () => {
      state.viewMode = "source";
      renderTemplates();
      renderOutput();
    });
    dom.btnViewPreview.addEventListener("click", () => {
      state.viewMode = "preview";
      renderTemplates();
      renderOutput();
    });

    dom.btnExport.addEventListener("click", exportMarkdown);
    dom.btnCopyAll.addEventListener("click", copyAllMarkdown);
    dom.btnMiniCopy.addEventListener("click", copyAllMarkdown);

    initSplitter();
  }

  let domInitialized = false;
  let bridgeConnected = false;

  function ensureInitialized() {
    if (domInitialized) return;
    domInitialized = true;
    bindDom();
    bindEvents();
  }

  async function bootstrap() {
    ensureInitialized();
    const bridge = api();
    if (bridge) {
      if (bridgeConnected) return;
      bridgeConnected = true;
      const loaded = await bridge.load_state();
      state.store = loaded.state;
      state.listening = Boolean(loaded.listening);
      renderAll();
      await bridge.frontend_ready();
      return;
    }

    if (!state.store) {
      state.store = {
        version: 1,
        activeSessionId: "local",
        settings: {
          template: "heading",
          includeHeader: true,
          includeSeparator: true,
          shiftHeadings: true,
          soundEnabled: false,
          alwaysOnTop: false,
        },
        sessions: [{
          id: "local",
          title: "未命名问答",
          createdAt: nowIso(),
          updatedAt: nowIso(),
          nextRole: "q",
          items: [],
        }],
      };
      renderAll();
    }
  }

  window.addEventListener("pywebviewready", bootstrap);
  document.addEventListener("DOMContentLoaded", () => {
    ensureInitialized();
    if (window.pywebview && window.pywebview.api) {
      bootstrap();
    }
  });
})();
