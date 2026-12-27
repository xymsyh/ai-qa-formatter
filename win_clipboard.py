from __future__ import annotations

import ctypes
import ctypes.wintypes as wt
import hashlib
import re
import threading
import time
from typing import Callable

user32 = ctypes.WinDLL("user32", use_last_error=True)
kernel32 = ctypes.WinDLL("kernel32", use_last_error=True)

WM_DESTROY = 0x0002
WM_CLIPBOARDUPDATE = 0x031D
WM_USER = 0x0400
WM_STOP_WATCH = WM_USER + 1

CF_BITMAP = 2
CF_DIB = 8
CF_UNICODETEXT = 13
CF_HDROP = 15
CF_DIBV5 = 17
GMEM_MOVEABLE = 0x0002
HWND_MESSAGE = ctypes.c_void_p(-3)
ERROR_CLASS_ALREADY_EXISTS = 1410

WNDPROC = ctypes.WINFUNCTYPE(ctypes.c_ssize_t, wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM)


class WNDCLASSEXW(ctypes.Structure):
    _fields_ = [
        ("cbSize", wt.UINT),
        ("style", wt.UINT),
        ("lpfnWndProc", WNDPROC),
        ("cbClsExtra", ctypes.c_int),
        ("cbWndExtra", ctypes.c_int),
        ("hInstance", wt.HINSTANCE),
        ("hIcon", wt.HICON),
        ("hCursor", wt.HANDLE),
        ("hbrBackground", wt.HBRUSH),
        ("lpszMenuName", wt.LPCWSTR),
        ("lpszClassName", wt.LPCWSTR),
        ("hIconSm", wt.HICON),
    ]


# Explicit Win32 x64 signatures prevent pointer truncation on 64-bit Python.
user32.DefWindowProcW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.DefWindowProcW.restype = ctypes.c_ssize_t
user32.RegisterClassExW.argtypes = [ctypes.POINTER(WNDCLASSEXW)]
user32.RegisterClassExW.restype = wt.ATOM
user32.CreateWindowExW.argtypes = [
    wt.DWORD, wt.LPCWSTR, wt.LPCWSTR, wt.DWORD,
    ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int,
    wt.HWND, wt.HMENU, wt.HINSTANCE, wt.LPVOID,
]
user32.CreateWindowExW.restype = wt.HWND
user32.DestroyWindow.argtypes = [wt.HWND]
user32.DestroyWindow.restype = wt.BOOL
user32.GetMessageW.argtypes = [ctypes.POINTER(wt.MSG), wt.HWND, wt.UINT, wt.UINT]
user32.GetMessageW.restype = wt.BOOL
user32.TranslateMessage.argtypes = [ctypes.POINTER(wt.MSG)]
user32.TranslateMessage.restype = wt.BOOL
user32.DispatchMessageW.argtypes = [ctypes.POINTER(wt.MSG)]
user32.DispatchMessageW.restype = ctypes.c_ssize_t
user32.PostMessageW.argtypes = [wt.HWND, wt.UINT, wt.WPARAM, wt.LPARAM]
user32.PostMessageW.restype = wt.BOOL
user32.PostQuitMessage.argtypes = [ctypes.c_int]
user32.PostQuitMessage.restype = None
user32.AddClipboardFormatListener.argtypes = [wt.HWND]
user32.AddClipboardFormatListener.restype = wt.BOOL
user32.RemoveClipboardFormatListener.argtypes = [wt.HWND]
user32.RemoveClipboardFormatListener.restype = wt.BOOL
user32.OpenClipboard.argtypes = [wt.HWND]
user32.OpenClipboard.restype = wt.BOOL
user32.CloseClipboard.argtypes = []
user32.CloseClipboard.restype = wt.BOOL
user32.EmptyClipboard.argtypes = []
user32.EmptyClipboard.restype = wt.BOOL
user32.GetClipboardData.argtypes = [wt.UINT]
user32.GetClipboardData.restype = wt.HANDLE
user32.SetClipboardData.argtypes = [wt.UINT, wt.HANDLE]
user32.SetClipboardData.restype = wt.HANDLE
user32.IsClipboardFormatAvailable.argtypes = [wt.UINT]
user32.IsClipboardFormatAvailable.restype = wt.BOOL
user32.RegisterClipboardFormatW.argtypes = [wt.LPCWSTR]
user32.RegisterClipboardFormatW.restype = wt.UINT
user32.GetClipboardSequenceNumber.argtypes = []
user32.GetClipboardSequenceNumber.restype = wt.DWORD

kernel32.GetModuleHandleW.argtypes = [wt.LPCWSTR]
kernel32.GetModuleHandleW.restype = wt.HMODULE
kernel32.GlobalAlloc.argtypes = [wt.UINT, ctypes.c_size_t]
kernel32.GlobalAlloc.restype = wt.HGLOBAL
kernel32.GlobalLock.argtypes = [wt.HGLOBAL]
kernel32.GlobalLock.restype = wt.LPVOID
kernel32.GlobalUnlock.argtypes = [wt.HGLOBAL]
kernel32.GlobalUnlock.restype = wt.BOOL
kernel32.GlobalSize.argtypes = [wt.HGLOBAL]
kernel32.GlobalSize.restype = ctypes.c_size_t

CF_HTML = user32.RegisterClipboardFormatW("HTML Format")

_CF_HTML_HEADER_RE = re.compile(rb"^(StartHTML|EndHTML|StartFragment|EndFragment):(-?\d+)", re.MULTILINE)


def _hash_text(text: str) -> str:
    return hashlib.sha1(text.encode("utf-8", errors="replace")).hexdigest()


def parse_cf_html(raw: bytes) -> str:
    # CF_HTML offsets are byte offsets into the UTF-8 buffer, not character indices.
    headers: dict[str, int] = {}
    for match in _CF_HTML_HEADER_RE.finditer(raw[:1024]):
        key = match.group(1).decode("ascii")
        headers[key] = int(match.group(2))

    start = headers.get("StartFragment", -1)
    end = headers.get("EndFragment", -1)
    if 0 <= start < end <= len(raw):
        return raw[start:end].decode("utf-8", errors="replace").strip()

    start = headers.get("StartHTML", -1)
    end = headers.get("EndHTML", -1)
    if 0 <= start < end <= len(raw):
        return raw[start:end].decode("utf-8", errors="replace").strip()

    decoded = raw.rstrip(b"\x00").decode("utf-8", errors="replace")
    frag_match = re.search(r"<!--StartFragment-->(.*?)<!--EndFragment-->", decoded, re.DOTALL)
    if frag_match:
        return frag_match.group(1).strip()
    return decoded.strip()


def _open_clipboard_with_retry(retries: int = 25, delay_s: float = 0.02) -> bool:
    for _ in range(retries):
        if user32.OpenClipboard(None):
            return True
        time.sleep(delay_s)
    return False


def read_clipboard_payload() -> dict[str, object]:
    if not _open_clipboard_with_retry():
        return {"ok": False, "text": "", "html": "", "hasImage": False, "hasFiles": False}

    try:
        has_text = bool(user32.IsClipboardFormatAvailable(CF_UNICODETEXT))
        has_html = bool(CF_HTML and user32.IsClipboardFormatAvailable(CF_HTML))
        has_image = bool(
            user32.IsClipboardFormatAvailable(CF_BITMAP)
            or user32.IsClipboardFormatAvailable(CF_DIB)
            or user32.IsClipboardFormatAvailable(CF_DIBV5)
        )
        has_files = bool(user32.IsClipboardFormatAvailable(CF_HDROP))

        text = ""
        if has_text:
            handle = user32.GetClipboardData(CF_UNICODETEXT)
            if handle:
                ptr = kernel32.GlobalLock(handle)
                if ptr:
                    try:
                        text = ctypes.wstring_at(ptr)
                    finally:
                        kernel32.GlobalUnlock(handle)

        html = ""
        if has_html:
            handle = user32.GetClipboardData(CF_HTML)
            if handle:
                size = kernel32.GlobalSize(handle)
                ptr = kernel32.GlobalLock(handle)
                if ptr and size:
                    try:
                        raw = ctypes.string_at(ptr, size)
                        nul_idx = raw.find(b"\x00")
                        if nul_idx != -1:
                            raw = raw[:nul_idx]
                        html = parse_cf_html(raw)
                    finally:
                        kernel32.GlobalUnlock(handle)

        return {
            "ok": True,
            "text": text,
            "html": html,
            "hasImage": has_image,
            "hasFiles": has_files,
        }
    finally:
        user32.CloseClipboard()


def write_clipboard_text(text: str) -> bool:
    if not _open_clipboard_with_retry():
        return False

    try:
        if not user32.EmptyClipboard():
            return False
        encoded = text.encode("utf-16-le") + b"\x00\x00"
        hmem = kernel32.GlobalAlloc(GMEM_MOVEABLE, len(encoded))
        if not hmem:
            return False
        ptr = kernel32.GlobalLock(hmem)
        if not ptr:
            return False
        try:
            ctypes.memmove(ptr, encoded, len(encoded))
        finally:
            kernel32.GlobalUnlock(hmem)
        # On success, Windows owns hmem and frees it on the next clipboard update.
        return bool(user32.SetClipboardData(CF_UNICODETEXT, hmem))
    finally:
        user32.CloseClipboard()


class ClipboardWatcher:
    def __init__(self, on_change: Callable[[dict[str, object]], None]) -> None:
        self._on_change = on_change
        self._thread: threading.Thread | None = None
        self._poll_thread: threading.Thread | None = None
        self._hwnd: wt.HWND | None = None
        self._ready = threading.Event()
        self._stop_event = threading.Event()
        self._wake_event = threading.Event()
        self._lock = threading.Lock()
        self._last_seq: int = int(user32.GetClipboardSequenceNumber())
        self._suppress_hash: str = ""
        self._suppress_until: float = 0.0
        self._wndproc_ref: WNDPROC | None = None

    def start(self) -> None:
        if self._thread and self._thread.is_alive():
            return
        self._ready.clear()
        self._stop_event.clear()
        self._wake_event.clear()
        self._last_seq = int(user32.GetClipboardSequenceNumber())
        self._thread = threading.Thread(target=self._run_loop, name="win-clipboard-watcher", daemon=True)
        self._thread.start()
        self._ready.wait(timeout=3.0)
        self._poll_thread = threading.Thread(target=self._poll_loop, name="win-clipboard-reader", daemon=True)
        self._poll_thread.start()

    def stop(self) -> None:
        self._stop_event.set()
        self._wake_event.set()
        hwnd = self._hwnd
        if hwnd:
            user32.PostMessageW(hwnd, WM_STOP_WATCH, 0, 0)
        if self._thread and self._thread.is_alive():
            self._thread.join(timeout=2.0)
        if self._poll_thread and self._poll_thread.is_alive():
            self._poll_thread.join(timeout=2.0)
        self._hwnd = None

    def write_text_suppressed(self, text: str) -> bool:
        with self._lock:
            self._suppress_hash = _hash_text(text)
            self._suppress_until = time.monotonic() + 1.5
        ok = write_clipboard_text(text)
        if ok:
            with self._lock:
                self._last_seq = int(user32.GetClipboardSequenceNumber())
        return ok

    def _run_loop(self) -> None:
        hinstance = kernel32.GetModuleHandleW(None)
        class_name = "AIQAClipboardWatcherClass"

        def wnd_proc(hwnd: wt.HWND, msg: int, wparam: int, lparam: int) -> int:
            if msg == WM_CLIPBOARDUPDATE:
                # Never block the Win32 message pump; wake the reader thread immediately.
                self._wake_event.set()
                return 0
            if msg == WM_STOP_WATCH:
                user32.RemoveClipboardFormatListener(hwnd)
                user32.DestroyWindow(hwnd)
                return 0
            if msg == WM_DESTROY:
                user32.PostQuitMessage(0)
                return 0
            return user32.DefWindowProcW(hwnd, msg, wparam, lparam)

        self._wndproc_ref = WNDPROC(wnd_proc)
        wc = WNDCLASSEXW()
        wc.cbSize = ctypes.sizeof(WNDCLASSEXW)
        wc.lpfnWndProc = self._wndproc_ref
        wc.hInstance = hinstance
        wc.lpszClassName = class_name

        atom = user32.RegisterClassExW(ctypes.byref(wc))
        if not atom and ctypes.get_last_error() != ERROR_CLASS_ALREADY_EXISTS:
            self._ready.set()
            return

        hwnd = user32.CreateWindowExW(
            0, class_name, "AIQAClipboardWatcher", 0,
            0, 0, 0, 0, HWND_MESSAGE, None, hinstance, None,
        )
        if not hwnd:
            self._ready.set()
            return

        self._hwnd = hwnd
        user32.AddClipboardFormatListener(hwnd)
        self._ready.set()

        msg = wt.MSG()
        while user32.GetMessageW(ctypes.byref(msg), None, 0, 0) > 0:
            user32.TranslateMessage(ctypes.byref(msg))
            user32.DispatchMessageW(ctypes.byref(msg))

    def _poll_loop(self) -> None:
        # Wakes instantly on WM_CLIPBOARDUPDATE and falls back to lock-free sequence polling
        # every 120ms so missed notifications or transient clipboard locks never drop copies.
        failed_seq = -1
        failed_attempts = 0
        while not self._stop_event.is_set():
            woke_by_event = self._wake_event.wait(timeout=0.12)
            self._wake_event.clear()
            if self._stop_event.is_set():
                return

            seq = int(user32.GetClipboardSequenceNumber())
            with self._lock:
                last_seq = self._last_seq
            if seq == last_seq:
                continue

            # Brief settle for multi-step writers (EmptyClipboard -> SetClipboardData TEXT/HTML).
            if woke_by_event:
                for _ in range(2):
                    time.sleep(0.025)
                    next_seq = int(user32.GetClipboardSequenceNumber())
                    if next_seq == seq:
                        break
                    seq = next_seq

            payload = read_clipboard_payload()
            if not payload.get("ok"):
                if seq == failed_seq:
                    failed_attempts += 1
                else:
                    failed_seq = seq
                    failed_attempts = 1
                if failed_attempts >= 8:
                    with self._lock:
                        self._last_seq = seq
                    failed_seq = -1
                    failed_attempts = 0
                else:
                    time.sleep(0.04)
                    self._wake_event.set()
                continue

            failed_seq = -1
            failed_attempts = 0

            # If we caught the transient empty state right after EmptyClipboard, wait briefly and re-check.
            if (
                not str(payload.get("text", "")).strip()
                and not str(payload.get("html", "")).strip()
                and not payload.get("hasImage")
                and not payload.get("hasFiles")
            ):
                time.sleep(0.04)
                if int(user32.GetClipboardSequenceNumber()) != seq:
                    self._wake_event.set()
                    continue

            with self._lock:
                self._last_seq = seq
                suppress_hash = self._suppress_hash
                suppress_until = self._suppress_until

            text = str(payload.get("text", ""))
            if suppress_hash and time.monotonic() <= suppress_until and _hash_text(text) == suppress_hash:
                continue

            payload["seq"] = seq
            self._on_change(payload)
