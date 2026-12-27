from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import json
import queue
import threading
import time
from pathlib import Path

import webview

from storage import Storage
from win_clipboard import ClipboardWatcher

_user32 = ctypes.WinDLL("user32", use_last_error=True)
_user32.SetWindowPos.argtypes = [
    wt.HWND, wt.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, wt.UINT
]
_user32.SetWindowPos.restype = wt.BOOL

_HWND_TOPMOST = ctypes.c_void_p(-1)
_HWND_NOTOPMOST = ctypes.c_void_p(-2)
_SWP_NOSIZE = 0x0001
_SWP_NOMOVE = 0x0002
_SWP_NOACTIVATE = 0x0010
_SWP_ASYNCWINDOWPOS = 0x4000


def _set_window_topmost(window: webview.Window, enabled: bool) -> bool:
    # pywebview's winforms set_on_top mutates Form.TopMost from the JS API worker thread,
    # which can deadlock with EdgeChromium's UI message loop. SetWindowPos with
    # SWP_ASYNCWINDOWPOS avoids cross-thread SendMessage hangs.
    native = getattr(window, "native", None)
    if native is None:
        return False
    hwnd = int(native.Handle.ToInt64())
    insert_after = _HWND_TOPMOST if enabled else _HWND_NOTOPMOST
    flags = _SWP_NOMOVE | _SWP_NOSIZE | _SWP_NOACTIVATE | _SWP_ASYNCWINDOWPOS
    return bool(_user32.SetWindowPos(hwnd, insert_after, 0, 0, 0, 0, flags))

BASE_DIR = Path(__file__).resolve().parent
DATA_PATH = BASE_DIR / "data" / "store.json"
UI_INDEX = BASE_DIR / "ui" / "index.html"

FULL_SIZE = (1140, 740)
MINI_SIZE = (368, 224)


class BridgeApi:
    def __init__(self, storage: Storage, watcher: ClipboardWatcher) -> None:
        self._storage = storage
        self._watcher = watcher
        self._window: webview.Window | None = None
        self._lock = threading.Lock()
        self._frontend_ready = False
        self._listening = True
        self._mini_mode = False
        self._saved_full_bounds: tuple[int, int, int, int] | None = None
        self._event_queue: queue.Queue[dict[str, object] | None] = queue.Queue()
        self._dispatcher = threading.Thread(target=self._dispatch_loop, name="clipboard-dispatch", daemon=True)
        self._dispatcher.start()

    def attach_window(self, window: webview.Window) -> None:
        self._window = window

    def load_state(self) -> dict[str, object]:
        state = self._storage.load()
        with self._lock:
            listening = self._listening
        return {"state": state, "listening": listening}

    def frontend_ready(self) -> dict[str, object]:
        with self._lock:
            self._frontend_ready = True
            listening = self._listening
        return {"ok": True, "listening": listening}

    def save_state(self, state: dict[str, object]) -> dict[str, object]:
        self._storage.save(state)
        return {"ok": True}

    def set_listening(self, enabled: bool) -> dict[str, object]:
        with self._lock:
            self._listening = bool(enabled)
            listening = self._listening
        return {"ok": True, "listening": listening}

    def copy_text(self, text: str, pause_after: bool) -> dict[str, object]:
        ok = self._watcher.write_text_suppressed(str(text))
        if ok and pause_after:
            with self._lock:
                self._listening = False
        with self._lock:
            listening = self._listening
        return {"ok": ok, "listening": listening}

    def set_always_on_top(self, enabled: bool) -> dict[str, object]:
        target = bool(enabled)
        if self._window is None:
            return {"ok": False, "alwaysOnTop": target}
        ok = _set_window_topmost(self._window, target)
        return {"ok": ok, "alwaysOnTop": target}

    def set_mini_mode(self, enabled: bool) -> dict[str, object]:
        win = self._window
        if win is None:
            return {"ok": False, "miniMode": self._mini_mode}

        target = bool(enabled)
        if target and not self._mini_mode:
            self._saved_full_bounds = (win.x, win.y, win.width, win.height)
            win.resize(MINI_SIZE[0], MINI_SIZE[1])
            self._mini_mode = True
        elif not target and self._mini_mode:
            if self._saved_full_bounds is not None:
                x, y, w, h = self._saved_full_bounds
                win.resize(max(w, 720), max(h, 480))
                win.move(x, y)
            else:
                win.resize(FULL_SIZE[0], FULL_SIZE[1])
            self._mini_mode = False
        return {"ok": True, "miniMode": self._mini_mode}

    def export_markdown(self, suggested_name: str, content: str) -> dict[str, object]:
        win = self._window
        if win is None:
            return {"ok": False, "cancelled": True, "path": ""}

        safe_name = "".join(ch for ch in suggested_name if ch not in '\\/:*?"<>|').strip() or "AI问答整理"
        if not safe_name.lower().endswith(".md"):
            safe_name += ".md"

        result = win.create_file_dialog(
            webview.FileDialog.SAVE,
            save_filename=safe_name,
            file_types=("Markdown 文件 (*.md)", "所有文件 (*.*)"),
        )
        if not result:
            return {"ok": False, "cancelled": True, "path": ""}

        target_path = Path(result[0] if isinstance(result, (list, tuple)) else result)
        target_path.write_text(str(content), encoding="utf-8")
        return {"ok": True, "cancelled": False, "path": str(target_path)}

    def dispatch_clipboard_event(self, payload: dict[str, object]) -> None:
        self._event_queue.put(payload)

    def stop_dispatcher(self) -> None:
        self._event_queue.put(None)

    def _dispatch_loop(self) -> None:
        # Dispatch off the Win32 message-pump thread while preserving capture order.
        while True:
            payload = self._event_queue.get()
            if payload is None:
                return
            win = self._window
            with self._lock:
                ready = self._frontend_ready
                listening = self._listening
            if win is None or not ready or not listening:
                continue
            encoded = json.dumps(payload, ensure_ascii=True)
            js_call = f"window.__onClipboardEvent({encoded})"
            for attempt in range(2):
                try:
                    win.evaluate_js(js_call)
                    break
                except Exception:
                    if attempt == 0:
                        time.sleep(0.08)


def main() -> None:
    storage = Storage(DATA_PATH)
    initial_state = storage.load()
    settings = initial_state.get("settings", {})
    on_top = bool(settings.get("alwaysOnTop", False)) if isinstance(settings, dict) else False

    bridge_holder: dict[str, BridgeApi] = {}

    def on_clipboard_change(payload: dict[str, object]) -> None:
        bridge = bridge_holder.get("api")
        if bridge is not None:
            bridge.dispatch_clipboard_event(payload)

    watcher = ClipboardWatcher(on_clipboard_change)
    api = BridgeApi(storage, watcher)
    bridge_holder["api"] = api

    window = webview.create_window(
        title="AI 问答整理器",
        url=UI_INDEX.as_uri(),
        js_api=api,
        width=FULL_SIZE[0],
        height=FULL_SIZE[1],
        min_size=(320, 190),
        background_color="#0B0D12",
        text_select=True,
        on_top=on_top,
    )
    api.attach_window(window)

    def on_started() -> None:
        watcher.start()

    def on_closed() -> None:
        watcher.stop()
        api.stop_dispatcher()

    window.events.closed += on_closed
    webview.start(func=on_started, gui="edgechromium", debug=False)


if __name__ == "__main__":
    main()
