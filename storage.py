from __future__ import annotations

import json
import os
import tempfile
import uuid
from datetime import datetime
from pathlib import Path

DEFAULT_SETTINGS = {
    "template": "heading",
    "includeHeader": True,
    "includeSeparator": True,
    "shiftHeadings": True,
    "soundEnabled": False,
    "alwaysOnTop": False,
}

VALID_TEMPLATES = {"heading", "compact", "callout", "collapsible"}


def _now_iso() -> str:
    return datetime.now().isoformat(timespec="seconds")


def new_session(title: str) -> dict[str, object]:
    now = _now_iso()
    return {
        "id": uuid.uuid4().hex[:12],
        "title": title,
        "createdAt": now,
        "updatedAt": now,
        "nextRole": "q",
        "items": [],
    }


def default_store() -> dict[str, object]:
    session = new_session("未命名问答")
    return {
        "version": 1,
        "activeSessionId": session["id"],
        "settings": dict(DEFAULT_SETTINGS),
        "sessions": [session],
    }


def _sanitize_settings(raw: object) -> dict[str, object]:
    data = raw if isinstance(raw, dict) else {}
    template = data.get("template", DEFAULT_SETTINGS["template"])
    if template not in VALID_TEMPLATES:
        template = DEFAULT_SETTINGS["template"]
    return {
        "template": template,
        "includeHeader": bool(data.get("includeHeader", DEFAULT_SETTINGS["includeHeader"])),
        "includeSeparator": bool(data.get("includeSeparator", DEFAULT_SETTINGS["includeSeparator"])),
        "shiftHeadings": bool(data.get("shiftHeadings", DEFAULT_SETTINGS["shiftHeadings"])),
        "soundEnabled": bool(data.get("soundEnabled", DEFAULT_SETTINGS["soundEnabled"])),
        "alwaysOnTop": bool(data.get("alwaysOnTop", DEFAULT_SETTINGS["alwaysOnTop"])),
    }


def _sanitize_item(raw: object) -> dict[str, object] | None:
    if not isinstance(raw, dict):
        return None
    role = raw.get("role")
    if role not in ("q", "a"):
        return None
    content = str(raw.get("content", ""))
    item_id = str(raw.get("id") or uuid.uuid4().hex[:12])
    source = str(raw.get("source") or "text")
    if source not in ("text", "html", "manual"):
        source = "text"
    return {
        "id": item_id,
        "role": role,
        "content": content,
        "source": source,
        "createdAt": str(raw.get("createdAt") or _now_iso()),
    }


def _sanitize_session(raw: object) -> dict[str, object] | None:
    if not isinstance(raw, dict):
        return None
    items_raw = raw.get("items")
    items: list[dict[str, object]] = []
    if isinstance(items_raw, list):
        for entry in items_raw:
            item = _sanitize_item(entry)
            if item is not None:
                items.append(item)
    next_role = raw.get("nextRole")
    if next_role not in ("q", "a"):
        next_role = "a" if items and items[-1]["role"] == "q" else "q"
    now = _now_iso()
    return {
        "id": str(raw.get("id") or uuid.uuid4().hex[:12]),
        "title": str(raw.get("title") or "未命名问答").strip() or "未命名问答",
        "createdAt": str(raw.get("createdAt") or now),
        "updatedAt": str(raw.get("updatedAt") or now),
        "nextRole": next_role,
        "items": items,
    }


def sanitize_store(raw: object) -> dict[str, object]:
    if not isinstance(raw, dict):
        return default_store()
    sessions_raw = raw.get("sessions")
    sessions: list[dict[str, object]] = []
    if isinstance(sessions_raw, list):
        for entry in sessions_raw:
            session = _sanitize_session(entry)
            if session is not None:
                sessions.append(session)
    if not sessions:
        sessions = [new_session("未命名问答")]
    active_id = str(raw.get("activeSessionId") or sessions[0]["id"])
    if not any(s["id"] == active_id for s in sessions):
        active_id = str(sessions[0]["id"])
    return {
        "version": 1,
        "activeSessionId": active_id,
        "settings": _sanitize_settings(raw.get("settings")),
        "sessions": sessions,
    }


class Storage:
    def __init__(self, path: Path) -> None:
        self._path = path

    def load(self) -> dict[str, object]:
        if not self._path.exists():
            return default_store()
        try:
            raw = json.loads(self._path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return default_store()
        return sanitize_store(raw)

    def save(self, state: dict[str, object]) -> dict[str, object]:
        clean = sanitize_store(state)
        self._path.parent.mkdir(parents=True, exist_ok=True)
        encoded = json.dumps(clean, ensure_ascii=False, indent=2)
        fd, tmp_name = tempfile.mkstemp(prefix="store_", suffix=".tmp", dir=str(self._path.parent))
        try:
            with os.fdopen(fd, "w", encoding="utf-8") as fh:
                fh.write(encoded)
            os.replace(tmp_name, self._path)
        except OSError:
            if os.path.exists(tmp_name):
                os.unlink(tmp_name)
            raise
        return clean
