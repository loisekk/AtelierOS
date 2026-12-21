#!/usr/bin/env python3
"""
AtelierOS Windows Desktop Benchmark Harness (DevTools CLOSED + Headless CDP Telemetry).

Measures real packaged/release Windows Tauri + WebView2 performance across two cleanly
separated modes:
  1) Pass 1A & 1B (Pure production mode): launches `atelier-os.exe` with NO debugging flags
     and DevTools completely closed. Measures Win32 startup latency, HWND bounds, CPU% across
     the entire `atelier-os.exe` + `msedgewebview2.exe` process tree, RAM (working set & private),
     and Windows PDH `typeperf` GPU Engine utilization mapped via DXGI LUIDs to exact GPUs
     (Intel UHD vs NVIDIA RTX 3050 vs Microsoft Basic Render Driver).
  2) Pass 2 (Headless CDP WebSocket only, DevTools UI still closed): connects to WebView2
     via `--remote-debugging-port` to inspect startup hydration timeline, Three.js renderer.info
     (draw calls, triangles, geometries, textures), UNMASKED_RENDERER_WEBGL, Chromium DOM
     nodes / event listeners / JS heap / layouts, rAF FPS, and calibrated button coordinates.

Safety invariant: Never modifies or resets the user's SQLite database; verifies workspace row
counts before and after every benchmark session.
"""

from __future__ import annotations

import argparse
import asyncio
import base64
import csv
import ctypes
import ctypes.wintypes as wt
import hashlib
import io
import json
import os
import queue
import re
import shutil
import sqlite3
import statistics
import subprocess
import sys
import tempfile
import threading
import time
import urllib.request
from dataclasses import dataclass, field, asdict
from pathlib import Path
from typing import Any

import psutil
from PIL import Image, ImageGrab
import websockets


REPO_ROOT = Path(__file__).resolve().parent.parent
DEFAULT_EXE = REPO_ROOT / "client" / "atelier-planner" / "src-tauri" / "target" / "release" / "atelier-os.exe"
DEFAULT_DB = Path(os.environ.get("APPDATA", "")) / "com.atelieros.desktop" / "atelieros.db"

# Win32 constants
SW_HIDE = 0
SW_SHOWNORMAL = 1
SW_SHOWMINIMIZED = 2
SW_MINIMIZE = 6
SW_RESTORE = 9
DWMWA_EXTENDED_FRAME_BOUNDS = 9
INPUT_MOUSE = 0
MOUSEEVENTF_MOVE = 0x0001
MOUSEEVENTF_LEFTDOWN = 0x0002
MOUSEEVENTF_LEFTUP = 0x0004
MOUSEEVENTF_WHEEL = 0x0800
MOUSEEVENTF_ABSOLUTE = 0x8000
HWND_TOPMOST = -1
HWND_NOTOPMOST = -2
SWP_NOSIZE = 0x0001
SWP_NOMOVE = 0x0002
SWP_SHOWWINDOW = 0x0040
WM_MOUSEMOVE = 0x0200
WM_LBUTTONDOWN = 0x0201
WM_LBUTTONUP = 0x0202
WM_MOUSEWHEEL = 0x020A
MK_LBUTTON = 0x0001


# ---------------------------------------------------------------------------
# Win32 + DXGI ctypes bindings
# ---------------------------------------------------------------------------

user32 = ctypes.windll.user32
dwmapi = ctypes.windll.dwmapi


class POINT(ctypes.Structure):
    _fields_ = [("x", wt.LONG), ("y", wt.LONG)]


class RECT(ctypes.Structure):
    _fields_ = [("left", wt.LONG), ("top", wt.LONG), ("right", wt.LONG), ("bottom", wt.LONG)]


class MOUSEINPUT(ctypes.Structure):
    _fields_ = [
        ("dx", wt.LONG),
        ("dy", wt.LONG),
        ("mouseData", wt.DWORD),
        ("dwFlags", wt.DWORD),
        ("time", wt.DWORD),
        ("dwExtraInfo", ctypes.c_size_t),
    ]


class INPUT(ctypes.Structure):
    class _I(ctypes.Union):
        _fields_ = [("mi", MOUSEINPUT)]

    _anonymous_ = ("_i",)
    _fields_ = [("type", wt.DWORD), ("_i", _I)]


class LUID(ctypes.Structure):
    _fields_ = [("LowPart", wt.DWORD), ("HighPart", wt.LONG)]


class DXGI_ADAPTER_DESC1(ctypes.Structure):
    _fields_ = [
        ("Description", ctypes.c_wchar * 128),
        ("VendorId", wt.UINT),
        ("DeviceId", wt.UINT),
        ("SubSysId", wt.UINT),
        ("Revision", wt.UINT),
        ("DedicatedVideoMemory", ctypes.c_size_t),
        ("DedicatedSystemMemory", ctypes.c_size_t),
        ("SharedSystemMemory", ctypes.c_size_t),
        ("AdapterLuid", LUID),
        ("Flags", wt.UINT),
    ]


class GUID(ctypes.Structure):
    _fields_ = [
        ("Data1", ctypes.c_uint32),
        ("Data2", ctypes.c_uint16),
        ("Data3", ctypes.c_uint16),
        ("Data4", ctypes.c_ubyte * 8),
    ]


def get_dxgi_adapters() -> dict[str, dict[str, Any]]:
    """Map DXGI adapter LUID strings (matching typeperf counters) to GPU descriptions."""
    dxgi = ctypes.windll.dxgi
    iid_factory1 = GUID(
        0x770AAE78,
        0xF26F,
        0x4DBA,
        (ctypes.c_ubyte * 8)(0xA8, 0x29, 0x25, 0x3C, 0x83, 0xD1, 0xB3, 0x87),
    )
    factory = ctypes.c_void_p()
    hr = dxgi.CreateDXGIFactory1(ctypes.byref(iid_factory1), ctypes.byref(factory))
    if hr != 0:
        return {}

    vtable = ctypes.cast(
        ctypes.cast(factory, ctypes.POINTER(ctypes.c_void_p))[0],
        ctypes.POINTER(ctypes.c_void_p),
    )
    enum_adapters1 = ctypes.WINFUNCTYPE(
        ctypes.c_long, ctypes.c_void_p, wt.UINT, ctypes.POINTER(ctypes.c_void_p)
    )(vtable[12])

    adapters: dict[str, dict[str, Any]] = {}
    i = 0
    while True:
        adapter = ctypes.c_void_p()
        if enum_adapters1(factory, i, ctypes.byref(adapter)) != 0:
            break
        avt = ctypes.cast(
            ctypes.cast(adapter, ctypes.POINTER(ctypes.c_void_p))[0],
            ctypes.POINTER(ctypes.c_void_p),
        )
        get_desc1 = ctypes.WINFUNCTYPE(
            ctypes.c_long, ctypes.c_void_p, ctypes.POINTER(DXGI_ADAPTER_DESC1)
        )(avt[10])
        desc = DXGI_ADAPTER_DESC1()
        if get_desc1(adapter, ctypes.byref(desc)) == 0:
            luid_key = f"0x{desc.AdapterLuid.HighPart & 0xffffffff:08x}_0x{desc.AdapterLuid.LowPart & 0xffffffff:08x}".lower()
            adapters[luid_key] = {
                "description": desc.Description.strip(),
                "vendor_id": hex(desc.VendorId),
                "device_id": hex(desc.DeviceId),
                "vram_mb": round(desc.DedicatedVideoMemory / (1024 * 1024), 1),
                "is_software": bool(desc.Flags & 2),
            }
        ctypes.WINFUNCTYPE(wt.ULONG, ctypes.c_void_p)(avt[2])(adapter)
        i += 1
    ctypes.WINFUNCTYPE(wt.ULONG, ctypes.c_void_p)(vtable[2])(factory)
    return adapters


def find_main_hwnd_for_pid(root_pid: int) -> int | None:
    """Find main visible top-level window for the target process or its tree."""
    pids = {root_pid}
    try:
        proc = psutil.Process(root_pid)
        for ch in proc.children(recursive=True):
            pids.add(ch.pid)
    except psutil.Error:
        pass

    matches: list[tuple[int, int, str]] = []
    EnumWindowsProc = ctypes.WINFUNCTYPE(wt.BOOL, wt.HWND, wt.LPARAM)

    def cb(hwnd: int, _lparam: int) -> bool:
        if not user32.IsWindowVisible(hwnd):
            return True
        wpid = wt.DWORD()
        user32.GetWindowThreadProcessId(hwnd, ctypes.byref(wpid))
        if wpid.value not in pids:
            return True
        rect = RECT()
        user32.GetWindowRect(hwnd, ctypes.byref(rect))
        w = max(0, rect.right - rect.left)
        h = max(0, rect.bottom - rect.top)
        if w < 200 or h < 200:
            return True
        area = w * h
        buf = ctypes.create_unicode_buffer(256)
        user32.GetWindowTextW(hwnd, buf, 256)
        if not buf.value:
            return True
        matches.append((area, hwnd, buf.value))
        return True

    user32.EnumWindows(EnumWindowsProc(cb), 0)
    if not matches:
        return None
    matches.sort(reverse=True)
    return matches[0][1]


def get_window_metrics(hwnd: int) -> dict[str, Any]:
    """Return Win32 outer rect, extended DWM frame bounds, client rect, title, and maximized state."""
    outer = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(outer))
    dwm = RECT()
    dwmapi.DwmGetWindowAttribute(
        hwnd, DWMWA_EXTENDED_FRAME_BOUNDS, ctypes.byref(dwm), ctypes.sizeof(dwm)
    )
    client = RECT()
    user32.GetClientRect(hwnd, ctypes.byref(client))
    origin = POINT(0, 0)
    user32.ClientToScreen(hwnd, ctypes.byref(origin))
    buf = ctypes.create_unicode_buffer(256)
    user32.GetWindowTextW(hwnd, buf, 256)
    screen_w = user32.GetSystemMetrics(0)
    screen_h = user32.GetSystemMetrics(1)
    work = RECT()
    user32.SystemParametersInfoW(48, 0, ctypes.byref(work), 0)  # SPI_GETWORKAREA
    return {
        "title": buf.value,
        "is_maximized": bool(user32.IsZoomed(hwnd)),
        "is_minimized": bool(user32.IsIconic(hwnd)),
        "outer_rect": {"l": outer.left, "t": outer.top, "r": outer.right, "b": outer.bottom, "w": outer.right - outer.left, "h": outer.bottom - outer.top},
        "dwm_rect": {"l": dwm.left, "t": dwm.top, "r": dwm.right, "b": dwm.bottom, "w": dwm.right - dwm.left, "h": dwm.bottom - dwm.top},
        "client_rect_screen": {"l": origin.x, "t": origin.y, "w": client.right, "h": client.bottom},
        "screen": {"w": screen_w, "h": screen_h},
        "work_area": {"l": work.left, "t": work.top, "r": work.right, "b": work.bottom, "w": work.right - work.left, "h": work.bottom - work.top},
    }


class BITMAPINFOHEADER(ctypes.Structure):
    _fields_ = [
        ("biSize", wt.DWORD),
        ("biWidth", wt.LONG),
        ("biHeight", wt.LONG),
        ("biPlanes", wt.WORD),
        ("biBitCount", wt.WORD),
        ("biCompression", wt.DWORD),
        ("biSizeImage", wt.DWORD),
        ("biXPelsPerMeter", wt.LONG),
        ("biYPelsPerMeter", wt.LONG),
        ("biClrUsed", wt.DWORD),
        ("biClrImportant", wt.DWORD),
    ]


class BITMAPINFO(ctypes.Structure):
    _fields_ = [("bmiHeader", BITMAPINFOHEADER), ("bmiColors", wt.DWORD * 3)]


def _capture_via_print_window(hwnd: int, dest: Path) -> bool:
    """Capture HWND bitmap via PrintWindow(PW_RENDERFULLCONTENT=2), safe even if desktop BitBlt is unavailable."""
    gdi32 = ctypes.windll.gdi32
    rect = RECT()
    user32.GetWindowRect(hwnd, ctypes.byref(rect))
    w = max(1, rect.right - rect.left)
    h = max(1, rect.bottom - rect.top)
    hdc_win = user32.GetWindowDC(hwnd)
    hdc_mem = gdi32.CreateCompatibleDC(hdc_win)
    hbmp = gdi32.CreateCompatibleBitmap(hdc_win, w, h)
    old = gdi32.SelectObject(hdc_mem, hbmp)
    ok = bool(user32.PrintWindow(hwnd, hdc_mem, 2))  # PW_RENDERFULLCONTENT
    bmi = BITMAPINFO()
    bmi.bmiHeader.biSize = ctypes.sizeof(BITMAPINFOHEADER)
    bmi.bmiHeader.biWidth = w
    bmi.bmiHeader.biHeight = -h  # top-down DIB
    bmi.bmiHeader.biPlanes = 1
    bmi.bmiHeader.biBitCount = 32
    bmi.bmiHeader.biCompression = 0  # BI_RGB
    buf = ctypes.create_string_buffer(w * h * 4)
    lines = gdi32.GetDIBits(hdc_mem, hbmp, 0, h, buf, ctypes.byref(bmi), 0)
    gdi32.SelectObject(hdc_mem, old)
    gdi32.DeleteObject(hbmp)
    gdi32.DeleteDC(hdc_mem)
    user32.ReleaseDC(hwnd, hdc_win)
    if not ok or lines != h:
        return False
    img = Image.frombuffer("RGBA", (w, h), buf, "raw", "BGRA", 0, 1).convert("RGB")
    img.save(dest)
    return True


def capture_window_png(hwnd: int, dest: Path) -> str | None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    try:
        m = get_window_metrics(hwnd)
        r = m["dwm_rect"] if m["dwm_rect"]["w"] > 0 else m["outer_rect"]
        bbox = (max(0, r["l"]), max(0, r["t"]), max(1, r["r"]), max(1, r["b"]))
        img = ImageGrab.grab(bbox=bbox)
        img.save(dest)
        return str(dest)
    except Exception:
        try:
            if _capture_via_print_window(hwnd, dest):
                return str(dest)
        except Exception:
            pass
    return None


def bring_to_front(hwnd: int) -> bool:
    if user32.IsIconic(hwnd):
        user32.ShowWindow(hwnd, SW_RESTORE)
    fg = user32.GetForegroundWindow()
    kernel32 = ctypes.windll.kernel32
    cur_tid = kernel32.GetCurrentThreadId()
    fg_tid = user32.GetWindowThreadProcessId(fg, None) if fg else 0
    tgt_tid = user32.GetWindowThreadProcessId(hwnd, None)
    attached_fg = False
    attached_tgt = False
    try:
        if fg_tid and fg_tid != cur_tid:
            attached_fg = bool(user32.AttachThreadInput(cur_tid, fg_tid, True))
        if tgt_tid and tgt_tid != cur_tid:
            attached_tgt = bool(user32.AttachThreadInput(cur_tid, tgt_tid, True))
        user32.SetWindowPos(hwnd, HWND_TOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.SetWindowPos(hwnd, HWND_NOTOPMOST, 0, 0, 0, 0, SWP_NOMOVE | SWP_NOSIZE | SWP_SHOWWINDOW)
        user32.BringWindowToTop(hwnd)
        user32.SetForegroundWindow(hwnd)
    finally:
        if attached_tgt:
            user32.AttachThreadInput(cur_tid, tgt_tid, False)
        if attached_fg:
            user32.AttachThreadInput(cur_tid, fg_tid, False)
    time.sleep(0.15)
    return user32.GetForegroundWindow() == hwnd


def _find_input_hwnd_at_screen(screen_x: int, screen_y: int, fallback_hwnd: int) -> tuple[int, int, int]:
    pt = POINT(screen_x, screen_y)
    target = user32.WindowFromPoint(pt) or fallback_hwnd
    c_pt = POINT(screen_x, screen_y)
    user32.ScreenToClient(target, ctypes.byref(c_pt))
    return target, c_pt.x, c_pt.y


def _lparam(x: int, y: int) -> int:
    return ((y & 0xFFFF) << 16) | (x & 0xFFFF)


def send_client_click(hwnd: int, client_x: float, client_y: float) -> None:
    focused = bring_to_front(hwnd)
    pt = POINT(int(round(client_x)), int(round(client_y)))
    user32.ClientToScreen(hwnd, ctypes.byref(pt))
    user32.SetCursorPos(pt.x, pt.y)
    time.sleep(0.05)
    if focused:
        down = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTDOWN))
        up = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTUP))
        user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
        time.sleep(0.05)
        user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))
    else:
        target, lx, ly = _find_input_hwnd_at_screen(pt.x, pt.y, hwnd)
        lp = _lparam(lx, ly)
        user32.PostMessageW(target, WM_MOUSEMOVE, 0, lp)
        user32.PostMessageW(target, WM_LBUTTONDOWN, MK_LBUTTON, lp)
        time.sleep(0.05)
        user32.PostMessageW(target, WM_LBUTTONUP, 0, lp)


def send_camera_pan_and_zoom(hwnd: int, duration_s: float = 5.0) -> None:
    """Exercise 3D orbit drag and zoom wheel across the canvas center."""
    focused = bring_to_front(hwnd)
    m = get_window_metrics(hwnd)
    cr = m["client_rect_screen"]
    cx = cr["l"] + cr["w"] // 2
    cy = cr["t"] + cr["h"] // 2
    user32.SetCursorPos(cx, cy)
    time.sleep(0.05)

    if focused:
        down = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTDOWN))
        up = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dwFlags=MOUSEEVENTF_LEFTUP))
        user32.SendInput(1, ctypes.byref(down), ctypes.sizeof(INPUT))
        end_t = time.perf_counter() + duration_s * 0.7
        step = 0
        while time.perf_counter() < end_t:
            dx = 16 if (step // 10) % 2 == 0 else -16
            dy = 3 if (step // 20) % 2 == 0 else -3
            mv = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(dx=dx, dy=dy, dwFlags=MOUSEEVENTF_MOVE))
            user32.SendInput(1, ctypes.byref(mv), ctypes.sizeof(INPUT))
            step += 1
            time.sleep(0.03)
        user32.SendInput(1, ctypes.byref(up), ctypes.sizeof(INPUT))

        for delta in (120, 120, -120, -120):
            wh = INPUT(type=INPUT_MOUSE, mi=MOUSEINPUT(mouseData=delta & 0xFFFFFFFF, dwFlags=MOUSEEVENTF_WHEEL))
            user32.SendInput(1, ctypes.byref(wh), ctypes.sizeof(INPUT))
            time.sleep(0.25)
    else:
        target, lx, ly = _find_input_hwnd_at_screen(cx, cy, hwnd)
        user32.PostMessageW(target, WM_MOUSEMOVE, 0, _lparam(lx, ly))
        user32.PostMessageW(target, WM_LBUTTONDOWN, MK_LBUTTON, _lparam(lx, ly))
        end_t = time.perf_counter() + duration_s * 0.7
        step = 0
        cur_x, cur_y = lx, ly
        while time.perf_counter() < end_t:
            cur_x += 12 if (step // 10) % 2 == 0 else -12
            cur_y += 2 if (step // 20) % 2 == 0 else -2
            user32.PostMessageW(target, WM_MOUSEMOVE, MK_LBUTTON, _lparam(cur_x, cur_y))
            step += 1
            time.sleep(0.03)
        user32.PostMessageW(target, WM_LBUTTONUP, 0, _lparam(cur_x, cur_y))

        for delta in (120, 120, -120, -120):
            wp = ((delta & 0xFFFF) << 16)
            user32.PostMessageW(target, WM_MOUSEWHEEL, wp, _lparam(cx, cy))
            time.sleep(0.25)


# ---------------------------------------------------------------------------
# Process tree + typeperf GPU monitoring
# ---------------------------------------------------------------------------

def classify_proc(proc: psutil.Process) -> str:
    try:
        name = (proc.name() or "").lower()
        if "atelier-os" in name:
            return "main_rust"
        cmd = " ".join(proc.cmdline()).lower()
        if "--type=gpu-process" in cmd:
            return "webview_gpu"
        if "--type=renderer" in cmd:
            return "webview_renderer"
        if "--type=utility" in cmd:
            return "webview_utility"
        if "--type=crashpad" in cmd:
            return "webview_crashpad"
        if "msedgewebview2" in name:
            return "webview_browser"
        return name
    except (psutil.Error, IndexError):
        return "unknown"


def sample_gpu_window(
    adapters: dict[str, dict[str, Any]],
    duration_s: float,
    tree_pids_fn: Any,
) -> dict[str, Any]:
    """Capture live Windows PDH GPU Engine utilization for already-running target PIDs."""
    header_re = re.compile(
        r"pid_(\d+)_luid_(0x[0-9a-f]+_0x[0-9a-f]+)_phys_\d+_eng_\d+_engtype_([A-Za-z0-9_]+)",
        re.I,
    )
    sc = max(2, int(round(duration_s)))
    proc = subprocess.Popen(
        ["typeperf", r"\GPU Engine(*)\Utilization Percentage", "-sc", str(sc), "-si", "1"],
        stdout=subprocess.PIPE,
        stderr=subprocess.DEVNULL,
        text=True,
        creationflags=subprocess.CREATE_NO_WINDOW,
    )
    out, _ = proc.communicate(timeout=max(15.0, sc * 2.5))
    tree_pids = set(tree_pids_fn())
    col_meta: list[tuple[int, str, str] | None] = []
    by_adapter_max: dict[str, list[float]] = {}
    by_adapter_3d: dict[str, list[float]] = {}
    sample_count = 0

    for line in out.splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            fields = next(csv.reader([line]))
        except Exception:
            continue
        if not col_meta:
            if fields[0].startswith("(PDH-CSV"):
                for col in fields[1:]:
                    m = header_re.search(col)
                    if m:
                        pid = int(m.group(1))
                        luid = m.group(2).lower()
                        eng = m.group(3)
                        adapter = adapters.get(luid, {}).get("description", luid)
                        col_meta.append((pid, adapter, eng))
                    else:
                        col_meta.append(None)
            continue
        if len(fields) < 2 or fields[0].startswith("Exiting") or fields[0].startswith("The command"):
            continue
        sample_count += 1
        sample_adapter_max: dict[str, float] = {}
        sample_adapter_3d: dict[str, float] = {}
        for idx, val_str in enumerate(fields[1:]):
            if idx >= len(col_meta) or col_meta[idx] is None:
                continue
            pid, adapter, eng = col_meta[idx]  # type: ignore[misc]
            if pid not in tree_pids:
                continue
            try:
                val = float(val_str)
            except ValueError:
                continue
            sample_adapter_max[adapter] = max(sample_adapter_max.get(adapter, 0.0), val)
            if eng.upper() == "3D":
                sample_adapter_3d[adapter] = max(sample_adapter_3d.get(adapter, 0.0), val)
        for adapter, mx in sample_adapter_max.items():
            by_adapter_max.setdefault(adapter, []).append(mx)
        for adapter, v3d in sample_adapter_3d.items():
            by_adapter_3d.setdefault(adapter, []).append(v3d)

    summary: dict[str, Any] = {"sample_count": sample_count, "adapters": {}}
    for adapter in sorted(set(by_adapter_max) | set(by_adapter_3d)):
        mvals = by_adapter_max.get(adapter, [0.0])
        dvals = by_adapter_3d.get(adapter, [0.0])
        summary["adapters"][adapter] = {
            "max_engine_pct_median": round(statistics.median(mvals), 2),
            "max_engine_pct_peak": round(max(mvals), 2),
            "eng_3d_pct_median": round(statistics.median(dvals), 2),
            "eng_3d_pct_peak": round(max(dvals), 2),
        }
    return summary


@dataclass
class ProcessSampleSummary:
    duration_s: float
    samples: int
    cpu_machine_pct_median: float
    cpu_machine_pct_p95: float
    cpu_machine_pct_max: float
    cpu_1core_pct_median: float
    ram_ws_mb_median: float
    ram_ws_mb_max: float
    ram_private_mb_median: float
    process_count_median: int
    role_breakdown_median: dict[str, dict[str, float]] = field(default_factory=dict)
    gpu: dict[str, Any] = field(default_factory=dict)
    observed_pids: set[int] = field(default_factory=set)


def sample_process_tree(
    root_pid: int,
    duration_s: float,
    adapters: dict[str, dict[str, Any]] | None = None,
    interval_s: float = 0.5,
) -> ProcessSampleSummary:
    """Sample CPU%, RAM, process counts, and live PDH GPU utilization over `duration_s`."""
    logical_cores = psutil.cpu_count(logical=True) or 1
    tracked: dict[int, tuple[psutil.Process, str]] = {}
    all_pids: set[int] = set()

    def refresh_tracked() -> set[int]:
        cur: set[int] = set()
        try:
            root = psutil.Process(root_pid)
            procs = [root] + root.children(recursive=True)
        except psutil.Error:
            procs = []
        for p in procs:
            cur.add(p.pid)
            all_pids.add(p.pid)
            if p.pid not in tracked:
                role = classify_proc(p)
                try:
                    p.cpu_percent(None)
                except psutil.Error:
                    pass
                tracked[p.pid] = (p, role)
        return cur

    refresh_tracked()
    gpu_holder: list[dict[str, Any]] = []
    gpu_thread: threading.Thread | None = None
    if adapters:
        gpu_thread = threading.Thread(
            target=lambda: gpu_holder.append(sample_gpu_window(adapters, duration_s, lambda: all_pids)),
            daemon=True,
        )
        gpu_thread.start()

    time.sleep(interval_s)

    t0 = time.perf_counter()
    t_end = t0 + duration_s
    machine_cpu_samples: list[float] = []
    onecore_cpu_samples: list[float] = []
    ws_samples: list[float] = []
    priv_samples: list[float] = []
    pcount_samples: list[int] = []
    role_cpu_samples: dict[str, list[float]] = {}
    role_ws_samples: dict[str, list[float]] = {}

    while time.perf_counter() < t_end:
        time.sleep(interval_s)
        cur_pids = refresh_tracked()
        total_1core = 0.0
        total_ws = 0.0
        total_priv = 0.0
        per_role_cpu: dict[str, float] = {}
        per_role_ws: dict[str, float] = {}
        alive_cnt = 0
        for pid in list(cur_pids):
            p, role = tracked[pid]
            try:
                c = p.cpu_percent(None)
                mi = p.memory_info()
                ws_mb = mi.rss / (1024 * 1024)
                priv_mb = getattr(mi, "private", mi.rss) / (1024 * 1024)
            except psutil.Error:
                continue
            alive_cnt += 1
            total_1core += c
            total_ws += ws_mb
            total_priv += priv_mb
            per_role_cpu[role] = per_role_cpu.get(role, 0.0) + c / logical_cores
            per_role_ws[role] = per_role_ws.get(role, 0.0) + ws_mb

        machine_cpu = total_1core / logical_cores
        machine_cpu_samples.append(machine_cpu)
        onecore_cpu_samples.append(total_1core)
        ws_samples.append(total_ws)
        priv_samples.append(total_priv)
        pcount_samples.append(alive_cnt)
        for r, v in per_role_cpu.items():
            role_cpu_samples.setdefault(r, []).append(v)
        for r, v in per_role_ws.items():
            role_ws_samples.setdefault(r, []).append(v)

    t1 = time.perf_counter()
    if not machine_cpu_samples:
        machine_cpu_samples = [0.0]
        onecore_cpu_samples = [0.0]
        ws_samples = [0.0]
        priv_samples = [0.0]
        pcount_samples = [0]

    sorted_cpu = sorted(machine_cpu_samples)
    p95_idx = min(len(sorted_cpu) - 1, int(0.95 * (len(sorted_cpu) - 1)))
    roles_summary: dict[str, dict[str, float]] = {}
    for r in sorted(role_cpu_samples):
        roles_summary[r] = {
            "cpu_machine_pct_median": round(statistics.median(role_cpu_samples[r]), 2),
            "ram_ws_mb_median": round(statistics.median(role_ws_samples.get(r, [0.0])), 1),
        }

    if gpu_thread is not None:
        gpu_thread.join(timeout=max(5.0, duration_s + 5.0))
    gpu_summary = gpu_holder[0] if gpu_holder else {}
    return ProcessSampleSummary(
        duration_s=round(t1 - t0, 2),
        samples=len(machine_cpu_samples),
        cpu_machine_pct_median=round(statistics.median(machine_cpu_samples), 2),
        cpu_machine_pct_p95=round(sorted_cpu[p95_idx], 2),
        cpu_machine_pct_max=round(max(machine_cpu_samples), 2),
        cpu_1core_pct_median=round(statistics.median(onecore_cpu_samples), 2),
        ram_ws_mb_median=round(statistics.median(ws_samples), 1),
        ram_ws_mb_max=round(max(ws_samples), 1),
        ram_private_mb_median=round(statistics.median(priv_samples), 1),
        process_count_median=int(round(statistics.median(pcount_samples))),
        role_breakdown_median=roles_summary,
        gpu=gpu_summary,
        observed_pids=all_pids,
    )


def compact_proc_summary(s: ProcessSampleSummary) -> dict[str, Any]:
    d = asdict(s)
    d.pop("observed_pids", None)
    return d


# ---------------------------------------------------------------------------
# Process lifecycle & SQLite integrity guard
# ---------------------------------------------------------------------------

def kill_existing_atelier() -> None:
    for p in psutil.process_iter(["name", "pid"]):
        try:
            name = (p.info["name"] or "").lower()
            if "atelier-os" in name:
                for ch in p.children(recursive=True):
                    try:
                        ch.kill()
                    except psutil.Error:
                        pass
                p.kill()
        except psutil.Error:
            pass
    time.sleep(0.5)


def terminate_tree(proc: subprocess.Popen[Any]) -> None:
    try:
        root = psutil.Process(proc.pid)
        for ch in root.children(recursive=True):
            try:
                ch.terminate()
            except psutil.Error:
                pass
        root.terminate()
        psutil.wait_procs([root] + root.children(recursive=True), timeout=4)
    except psutil.Error:
        pass
    try:
        proc.kill()
    except Exception:
        pass


def read_db_snapshot(db_path: Path) -> dict[str, Any]:
    if not db_path.exists():
        return {"exists": False}
    uri = f"file:{db_path.as_posix()}?mode=ro"
    conn = sqlite3.connect(uri, uri=True)
    try:
        cur = conn.cursor()
        tables = {r[0] for r in cur.execute("SELECT name FROM sqlite_master WHERE type='table'")}
        info: dict[str, Any] = {"exists": True, "size_bytes": db_path.stat().st_size, "tables": sorted(tables)}
        if "workspaces" in tables:
            rows = cur.execute("SELECT * FROM workspaces").fetchall()
            col_names = [d[0] for d in cur.description]
            ws_list = []
            total_items = 0
            total_employees = 0
            total_seats = 0
            for row in rows:
                rd = dict(zip(col_names, row))
                payload = json.loads(rd.get("payload_json") or "{}")
                items = payload.get("items", []) if isinstance(payload, dict) else []
                total_items += len(items)
                total_employees += sum(1 for i in items if isinstance(i, dict) and (i.get("empName") or i.get("role")))
                total_seats += sum(int(i.get("seats") or 0) for i in items if isinstance(i, dict))
                ws_list.append({
                    "workspace_id": rd.get("workspace_id"),
                    "starter_preset_id": rd.get("starter_preset_id"),
                    "items_count": len(items),
                })
            info["workspaces"] = ws_list
            info["workspace_items_count"] = total_items
            info["employees_count"] = total_employees
            info["seats_sum"] = total_seats
        return info
    finally:
        conn.close()


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        while True:
            chunk = f.read(65536)
            if not chunk:
                break
            h.update(chunk)
    return h.hexdigest().upper()


def assert_isolated_dirs(data_dir: Path, webview_dir: Path) -> None:
    """Fail closed unless both SQLite data dir and WebView2 profile dir are disjoint from host user profile."""
    if not data_dir.is_absolute() or not webview_dir.is_absolute():
        raise RuntimeError(f"Isolation requires absolute dirs: data={data_dir}, wv2={webview_dir}")
    protected_roots = []
    for env_key in ("APPDATA", "LOCALAPPDATA"):
        val = os.environ.get(env_key, "").strip()
        if val:
            protected_roots.append((Path(val) / "com.atelieros.desktop").resolve())
    resolved_data = data_dir.resolve()
    resolved_wv2 = webview_dir.resolve()
    for root in protected_roots:
        for label, target in (("ATELIEROS_DATA_DIR", resolved_data), ("WEBVIEW2_USER_DATA_FOLDER", resolved_wv2)):
            if target == root or root in target.parents:
                raise RuntimeError(f"Refusing launch: {label} ({target}) overlaps host profile ({root})")


def launch_atelier(
    exe_path: Path,
    user_data_dir: Path,
    data_dir: Path | None = None,
    cdp_port: int | None = None,
) -> tuple[subprocess.Popen[Any], float, int, dict[str, Any]]:
    """Launch exe with strictly isolated SQLite + WebView2 user-data dirs, fail closed if unisolated."""
    if data_dir is None:
        raise RuntimeError("Fail-closed isolation guard: launch_atelier requires an explicit isolated data_dir")
    data_dir.mkdir(parents=True, exist_ok=True)
    user_data_dir.mkdir(parents=True, exist_ok=True)
    assert_isolated_dirs(data_dir, user_data_dir)
    kill_existing_atelier()
    env = os.environ.copy()
    env["ATELIEROS_DATA_DIR"] = str(data_dir)
    env["WEBVIEW2_USER_DATA_FOLDER"] = str(user_data_dir)
    env["ATELIEROS_REQUIRE_ISOLATED_DATA_DIR"] = "1"
    if cdp_port is not None:
        env["WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS"] = f"--remote-debugging-port={cdp_port}"
    else:
        env.pop("WEBVIEW2_ADDITIONAL_BROWSER_ARGUMENTS", None)

    t0 = time.perf_counter()
    proc = subprocess.Popen([str(exe_path)], env=env)
    hwnd: int | None = None
    while time.perf_counter() - t0 < 25.0:
        rc = proc.poll()
        if rc is not None:
            raise RuntimeError(
                f"AtelierOS exited early (code={rc}) before window creation — ensure binary was built with `--features test-isolation`"
            )
        hwnd = find_main_hwnd_for_pid(proc.pid)
        if hwnd is not None:
            break
        time.sleep(0.05)
    t_visible_ms = round((time.perf_counter() - t0) * 1000.0, 1)
    if hwnd is None:
        terminate_tree(proc)
        raise RuntimeError(f"Timed out waiting for AtelierOS main window (pid={proc.pid})")
    time.sleep(0.25)
    win_metrics = get_window_metrics(hwnd)
    return proc, t_visible_ms, hwnd, win_metrics


# ---------------------------------------------------------------------------
# Pass 1: Pure Production Benchmarks (DevTools CLOSED)
# ---------------------------------------------------------------------------

def run_pass1a(
    exe_path: Path,
    runs: int,
    adapters: dict[str, dict[str, Any]],
    screenshots_dir: Path,
) -> dict[str, Any]:
    """Cold start, warm start, static 3D idle, camera pan/zoom, minimize/restore."""
    results: dict[str, list[Any]] = {
        "cold_startup": [],
        "warm_startup": [],
        "static_3d_idle": [],
        "camera_pan_zoom_3d": [],
        "minimized": [],
        "restored_idle": [],
    }
    temp_root = Path(tempfile.mkdtemp(prefix="atelier_bench_p1a_"))
    try:
        for run_idx in range(runs):
            cold_dir = temp_root / f"cold_{run_idx}_wv2"
            cold_data = temp_root / f"cold_{run_idx}_data"
            cold_dir.mkdir(parents=True, exist_ok=True)
            cold_data.mkdir(parents=True, exist_ok=True)
            # A. Cold startup
            proc, t_vis_ms, hwnd, win_m = launch_atelier(exe_path, cold_dir, data_dir=cold_data, cdp_port=None)
            try:
                time.sleep(2.0)
                if run_idx == 0:
                    capture_window_png(hwnd, screenshots_dir / "pass1a_cold_t2s.png")
                boot_sample = sample_process_tree(proc.pid, 10.0, adapters, interval_s=0.5)
                win_settled = get_window_metrics(hwnd)
                if run_idx == 0:
                    capture_window_png(hwnd, screenshots_dir / "pass1a_cold_settled_3d.png")
                results["cold_startup"].append({
                    "run": run_idx + 1,
                    "t_window_visible_ms": t_vis_ms,
                    "initial_window": win_m,
                    "settled_window": win_settled,
                    "boot_10s": compact_proc_summary(boot_sample),
                })

                # C. Static 3D idle (after initial 12s settle)
                idle_s = sample_process_tree(proc.pid, 10.0, adapters, interval_s=0.5)
                if run_idx == 0:
                    capture_window_png(hwnd, screenshots_dir / "pass1a_cold_idle22s_3d.png")
                results["static_3d_idle"].append({"run": run_idx + 1, **compact_proc_summary(idle_s)})

                # D. Camera pan/zoom (3D)
                cam_holder: list[ProcessSampleSummary] = []

                def _cam_worker() -> None:
                    cam_holder.append(sample_process_tree(proc.pid, 6.0, adapters, interval_s=0.5))

                t_sampler = threading.Thread(target=_cam_worker)
                t_sampler.start()
                send_camera_pan_and_zoom(hwnd, duration_s=5.5)
                t_sampler.join()
                results["camera_pan_zoom_3d"].append({"run": run_idx + 1, **compact_proc_summary(cam_holder[0])})

                # I. Minimize & restore
                user32.ShowWindow(hwnd, SW_MINIMIZE)
                time.sleep(2.0)
                min_s = sample_process_tree(proc.pid, 8.0, adapters, interval_s=0.5)
                results["minimized"].append({"run": run_idx + 1, **compact_proc_summary(min_s)})

                user32.ShowWindow(hwnd, SW_RESTORE)
                time.sleep(2.0)
                rest_s = sample_process_tree(proc.pid, 6.0, adapters, interval_s=0.5)
                results["restored_idle"].append({"run": run_idx + 1, **compact_proc_summary(rest_s)})
            finally:
                terminate_tree(proc)

            # B. Warm startup (reuse same isolated WebView2 + SQLite dirs)
            proc, w_vis_ms, hwnd, w_win_m = launch_atelier(exe_path, cold_dir, data_dir=cold_data, cdp_port=None)
            try:
                warm_boot = sample_process_tree(proc.pid, 10.0, adapters, interval_s=0.5)
                results["warm_startup"].append({
                    "run": run_idx + 1,
                    "t_window_visible_ms": w_vis_ms,
                    "initial_window": w_win_m,
                    "boot_10s": compact_proc_summary(warm_boot),
                })
            finally:
                terminate_tree(proc)
    finally:
        shutil.rmtree(temp_root, ignore_errors=True)
    return results


# ---------------------------------------------------------------------------
# Pass 2: Headless CDP Telemetry (DevTools Inspector Window CLOSED)
# ---------------------------------------------------------------------------

async def _cdp_rpc(ws: Any, msg_id: int, method: str, params: dict[str, Any] | None = None) -> dict[str, Any]:
    await ws.send(json.dumps({"id": msg_id, "method": method, "params": params or {}}))
    while True:
        raw = await ws.recv()
        data = json.loads(raw)
        if data.get("id") == msg_id:
            if "error" in data:
                raise RuntimeError(f"CDP error for {method}: {data['error']}")
            return data.get("result", {})


async def _cdp_screenshot(ws: Any, msg_id: int, dest: Path) -> None:
    dest.parent.mkdir(parents=True, exist_ok=True)
    res = await _cdp_rpc(ws, msg_id, "Page.captureScreenshot", {"format": "png"})
    data = res.get("data")
    if data:
        dest.write_bytes(base64.b64decode(data))
async def _cdp_eval(ws: Any, msg_id: int, expr: str) -> Any:
    res = await _cdp_rpc(
        ws,
        msg_id,
        "Runtime.evaluate",
        {"expression": expr, "returnByValue": True, "awaitPromise": True},
    )
    if "exceptionDetails" in res:
        return {"__eval_error": res["exceptionDetails"]}
    return res.get("result", {}).get("value")


async def run_pass2_async(exe_path: Path, port: int, screenshots_dir: Path) -> dict[str, Any]:
    temp_dir = Path(tempfile.mkdtemp(prefix="atelier_bench_p2_"))
    wv2_dir = temp_dir / "wv2"
    data_dir = temp_dir / "data"
    proc: subprocess.Popen[Any] | None = None
    try:
        proc, t_vis_ms, hwnd, _ = launch_atelier(exe_path, wv2_dir, data_dir=data_dir, cdp_port=port)
        # Wait for CDP HTTP target list
        page_ws_url: str | None = None
        t_wait = time.perf_counter()
        while time.perf_counter() - t_wait < 20.0:
            try:
                with urllib.request.urlopen(f"http://127.0.0.1:{port}/json/list", timeout=1.0) as resp:
                    targets = json.loads(resp.read().decode("utf-8"))
                    for t in targets:
                        if t.get("type") == "page" and t.get("webSocketDebuggerUrl"):
                            page_ws_url = t["webSocketDebuggerUrl"]
                            break
                    if page_ws_url:
                        break
            except Exception:
                await asyncio.sleep(0.1)
        if not page_ws_url:
            raise RuntimeError("Could not locate WebView2 page target on CDP port")

        mid = 0

        def next_id() -> int:
            nonlocal mid
            mid += 1
            return mid

        hydration_timeline: list[dict[str, Any]] = []
        async with websockets.connect(page_ws_url, max_size=None) as ws:
            await _cdp_rpc(ws, next_id(), "Performance.enable")

            # Poll startup hydration for up to 18s (stop once items >= 1 and settled for 1.5s, or min 12s)
            t_cdp_start = time.perf_counter()
            while time.perf_counter() - t_cdp_start < 16.0:
                snap = await _cdp_eval(
                    ws,
                    next_id(),
                    """(() => {
                      const eng = window.atelierEngine;
                      const cvs = Array.from(document.querySelectorAll('canvas')).map(c => {
                        const r = c.getBoundingClientRect();
                        return { id: c.id || c.className, w: Math.round(r.width), h: Math.round(r.height), pw: c.width, ph: c.height };
                      });
                      return {
                        readyState: document.readyState,
                        hasEngine: !!eng,
                        buildingLoaded: !!(eng && eng.buildingRoot),
                        placedCount: eng && eng.placedItems ? eng.placedItems.length : null,
                        seatCount: eng && eng.placedItems ? eng.placedItems.reduce((s, i) => s + (i.seats || 0), 0) : null,
                        employeesCount: eng && eng.placedItems ? eng.placedItems.filter(i => i.role || i.empName).length : null,
                        innerW: window.innerWidth,
                        innerH: window.innerHeight,
                        dpr: window.devicePixelRatio,
                        canvases: cvs
                      };
                    })()""",
                )
                elapsed_ms = round((time.perf_counter() - t_cdp_start) * 1000.0, 1)
                hydration_timeline.append({"t_since_cdp_ms": elapsed_ms, **(snap if isinstance(snap, dict) else {"raw": snap})})
                await asyncio.sleep(0.35)

            # Chrome Performance monitor equivalent metrics
            perf_raw = await _cdp_rpc(ws, next_id(), "Performance.getMetrics")
            perf_metrics = {m["name"]: m["value"] for m in perf_raw.get("metrics", [])}

            # WebGL + Three.js scene telemetry + button bounding boxes
            telemetry_3d = await _cdp_eval(
                ws,
                next_id(),
                """(() => {
                  const eng = window.atelierEngine;
                  const gl = eng && eng.renderer ? eng.renderer.getContext() : null;
                  const dbg = gl ? gl.getExtension('WEBGL_debug_renderer_info') : null;
                  const unmaskedRenderer = dbg ? gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : (gl ? gl.getParameter(gl.RENDERER) : null);
                  const unmaskedVendor = dbg ? gl.getParameter(dbg.UNMASKED_VENDOR_WEBGL) : (gl ? gl.getParameter(gl.VENDOR) : null);
                  let pointLights = 0, dirLights = 0, spotLights = 0, hemiLights = 0, meshes = 0, instancedMeshes = 0;
                  if (eng && eng.scene) {
                    eng.scene.traverse(obj => {
                      if (obj.isPointLight) pointLights++;
                      else if (obj.isDirectionalLight) dirLights++;
                      else if (obj.isSpotLight) spotLights++;
                      else if (obj.isHemisphereLight) hemiLights++;
                      if (obj.isInstancedMesh) instancedMeshes++;
                      else if (obj.isMesh) meshes++;
                    });
                  }
                  const btnRect = (sel) => {
                    const el = document.querySelector(sel);
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return { cx: Math.round(r.left + r.width / 2), cy: Math.round(r.top + r.height / 2), w: Math.round(r.width), h: Math.round(r.height), text: (el.textContent || '').trim() };
                  };
                  const statsEls = Array.from(document.querySelectorAll('.stat-val, [data-testid*="stat"]')).map(e => e.textContent);
                  let mainPassRender = null;
                  if (eng && eng.renderer && eng.scene && eng.activeCamera) {
                    const prevReset = eng.renderer.info.autoReset;
                    eng.renderer.info.autoReset = false;
                    eng.renderer.info.reset();
                    eng.renderer.render(eng.scene, eng.activeCamera);
                    mainPassRender = { ...eng.renderer.info.render };
                    eng.renderer.info.autoReset = prevReset;
                  }
                  const stageEl = document.querySelector('.workspace-full');
                  const rootEl = document.getElementById('root');
                  const bodyEl = document.body;
                  const rectObj = (el) => {
                    if (!el) return null;
                    const r = el.getBoundingClientRect();
                    return { x: Math.round(r.left), y: Math.round(r.top), w: Math.round(r.width), h: Math.round(r.height) };
                  };
                  return {
                    isSoftwareRenderer: eng ? !!eng.isSoftwareRenderer : null,
                    qualityTier: eng ? eng.qualityTier : null,
                    pixelRatio: eng && eng.renderer ? eng.renderer.getPixelRatio() : null,
                    unmaskedVendor,
                    unmaskedRenderer,
                    rendererInfo: eng && eng.renderer ? {
                      mainSceneRenderPass: mainPassRender,
                      composerFinalPass: eng.renderer.info.render,
                      memory: eng.renderer.info.memory,
                      programs: eng.renderer.info.programs ? eng.renderer.info.programs.length : null
                    } : null,
                    sceneCounts: { pointLights, dirLights, spotLights, hemiLights, meshes, instancedMeshes },
                    placedItemsCount: eng && eng.placedItems ? eng.placedItems.length : null,
                    seatSum: eng && eng.placedItems ? eng.placedItems.reduce((s, i) => s + (i.seats || 0), 0) : null,
                    employeeCount: eng && eng.placedItems ? eng.placedItems.filter(i => i.role || i.empName).length : null,
                    layoutBounds: {
                      inner: { w: window.innerWidth, h: window.innerHeight },
                      body: rectObj(bodyEl),
                      root: rectObj(rootEl),
                      workspace: rectObj(stageEl),
                    },
                    resourceEntriesCount: performance.getEntriesByType('resource').length,
                    buttons: {
                      mode2d: btnRect('[data-testid="mode-2d-btn"]'),
                      mode3d: btnRect('[data-testid="mode-3d-btn"]'),
                      meeting: btnRect('[data-testid="topbar-standup-btn"]'),
                      fullscreen: btnRect('[data-testid="fullscreen-toggle-btn"]'),
                      labels: btnRect('[data-testid="labels-toggle-btn"]'),
                    },
                    statTexts: statsEls,
                  };
                })()""",
            )

            async def measure_raf_window(seconds: float) -> dict[str, Any]:
                return await _cdp_eval(
                    ws,
                    next_id(),
                    f"""new Promise(resolve => {{
                      const times = [];
                      const t0 = performance.now();
                      const eng = window.atelierEngine;
                      const startGlFrame = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
                      function tick(now) {{
                        times.push(now);
                        if (now - t0 >= {int(seconds * 1000)}) {{
                          const endGlFrame = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
                          const deltas = [];
                          for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
                          deltas.sort((a, b) => a - b);
                          const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
                          const p95 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] : 0;
                          const p99 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.99))] : 0;
                          const mx = deltas.length ? deltas[deltas.length - 1] : 0;
                          const slowCount = Math.max(1, Math.ceil(deltas.length * 0.01));
                          const slowSlice = deltas.slice(Math.max(0, deltas.length - slowCount));
                          const slowMean = slowSlice.length ? slowSlice.reduce((a, b) => a + b, 0) / slowSlice.length : 0;
                          const fps1Low = slowMean > 0 ? 1000.0 / slowMean : 0;
                          const totalS = (times[times.length - 1] - times[0]) / 1000;
                          const fps = totalS > 0 ? (times.length - 1) / totalS : 0;
                          resolve({{
                            frames: times.length - 1,
                            elapsed_s: Number(totalS.toFixed(2)),
                            fps: Number(fps.toFixed(2)),
                            fps_1pct_low: Number(fps1Low.toFixed(2)),
                            frame_p50_ms: Number(p50.toFixed(2)),
                            frame_p95_ms: Number(p95.toFixed(2)),
                            frame_p99_ms: Number(p99.toFixed(2)),
                            frame_max_ms: Number(mx.toFixed(2)),
                            jank_gt_16ms: deltas.filter(d => d > 16.7).length,
                            jank_gt_33ms: deltas.filter(d => d > 33.4).length,
                            webgl_frames_rendered: (startGlFrame !== null && endGlFrame !== null) ? (endGlFrame - startGlFrame) : null
                          }});
                          return;
                        }}
                        requestAnimationFrame(tick);
                      }}
                      requestAnimationFrame(tick);
                    }})""",
                )

            fps_3d_idle = await measure_raf_window(4.0)
            await _cdp_screenshot(ws, next_id(), screenshots_dir / "pass2_cdp_3d.png")

            # Active camera orbit FPS via CDP Input.dispatchMouseEvent (sequential over single websocket to avoid recv() overlap)
            async def _drag_cdp() -> None:
                await asyncio.sleep(0.25)
                cx, cy = 720, 460
                await _cdp_rpc(ws, next_id(), "Input.dispatchMouseEvent", {
                    "type": "mouseMoved", "x": cx, "y": cy, "button": "none", "buttons": 0,
                })
                await _cdp_rpc(ws, next_id(), "Input.dispatchMouseEvent", {
                    "type": "mousePressed", "x": cx, "y": cy, "button": "left", "buttons": 1, "clickCount": 1,
                })
                for step_idx in range(8):
                    dx = 120 if step_idx % 2 == 0 else -120
                    dy = 24 if (step_idx // 2) % 2 == 0 else -24
                    await _cdp_rpc(ws, next_id(), "Input.dispatchMouseEvent", {
                        "type": "mouseMoved", "x": cx + dx, "y": cy + dy, "button": "left", "buttons": 1,
                    })
                    await asyncio.sleep(0.16)
                await _cdp_rpc(ws, next_id(), "Input.dispatchMouseEvent", {
                    "type": "mouseReleased", "x": cx, "y": cy, "button": "left", "buttons": 0, "clickCount": 1,
                })

            await _cdp_eval(
                ws,
                next_id(),
                """(() => {
                  window.__dragRafDone = null;
                  const times = [];
                  const t0 = performance.now();
                  const eng = window.atelierEngine;
                  const startGlFrame = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
                  function tick(now) {
                    times.push(now);
                    if (now - t0 >= 4000) {
                      const endGlFrame = eng && eng.renderer && eng.renderer.info ? eng.renderer.info.render.frame : null;
                      const deltas = [];
                      for (let i = 1; i < times.length; i++) deltas.push(times[i] - times[i - 1]);
                      deltas.sort((a, b) => a - b);
                      const p50 = deltas.length ? deltas[Math.floor(deltas.length * 0.5)] : 0;
                      const p95 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.95))] : 0;
                      const p99 = deltas.length ? deltas[Math.min(deltas.length - 1, Math.floor(deltas.length * 0.99))] : 0;
                      const mx = deltas.length ? deltas[deltas.length - 1] : 0;
                      const slowCount = Math.max(1, Math.ceil(deltas.length * 0.01));
                      const slowSlice = deltas.slice(Math.max(0, deltas.length - slowCount));
                      const slowMean = slowSlice.length ? slowSlice.reduce((a, b) => a + b, 0) / slowSlice.length : 0;
                      const fps1Low = slowMean > 0 ? 1000.0 / slowMean : 0;
                      const totalS = (times[times.length - 1] - times[0]) / 1000;
                      const fps = totalS > 0 ? (times.length - 1) / totalS : 0;
                      window.__dragRafDone = {
                        frames: times.length - 1,
                        elapsed_s: Number(totalS.toFixed(2)),
                        fps: Number(fps.toFixed(2)),
                        fps_1pct_low: Number(fps1Low.toFixed(2)),
                        frame_p50_ms: Number(p50.toFixed(2)),
                        frame_p95_ms: Number(p95.toFixed(2)),
                        frame_p99_ms: Number(p99.toFixed(2)),
                        frame_max_ms: Number(mx.toFixed(2)),
                        jank_gt_16ms: deltas.filter(d => d > 16.7).length,
                        jank_gt_33ms: deltas.filter(d => d > 33.4).length,
                        webgl_frames_rendered: (startGlFrame !== null && endGlFrame !== null) ? (endGlFrame - startGlFrame) : null
                      };
                      return;
                    }
                    requestAnimationFrame(tick);
                  }
                  requestAnimationFrame(tick);
                })()""",
            )
            await _drag_cdp()
            fps_3d_drag = None
            for _ in range(80):
                done_val = await _cdp_eval(ws, next_id(), "window.__dragRafDone")
                if done_val:
                    fps_3d_drag = done_val
                    break
                await asyncio.sleep(0.15)

            # Active agents walking / door animations (Start Standup)
            meeting_btn = (telemetry_3d or {}).get("buttons", {}).get("meeting")
            fps_3d_active_agents: Any = None
            if meeting_btn:
                await _cdp_eval(ws, next_id(), "document.querySelector('[data-testid=\"topbar-standup-btn\"]')?.click()")
                await asyncio.sleep(0.25)
                fps_3d_active_agents = await measure_raf_window(4.0)

            # Minimized FPS (checks whether rAF pauses when minimized)
            user32.ShowWindow(hwnd, SW_MINIMIZE)
            await asyncio.sleep(1.0)
            fps_3d_minimized = await measure_raf_window(3.0)
            user32.ShowWindow(hwnd, SW_RESTORE)
            await asyncio.sleep(0.8)

            # Switch to 2D view via DOM click so 2D FPS + 2D metrics can be measured
            mode2d_btn = (telemetry_3d or {}).get("buttons", {}).get("mode2d")
            fps_2d_idle: Any = None
            perf_metrics_2d: dict[str, Any] = {}
            switch_stress_10x: list[dict[str, Any]] = []
            switch_stress_post_gc: dict[str, Any] = {}
            if mode2d_btn:
                await _cdp_eval(ws, next_id(), "document.querySelector('[data-testid=\"mode-2d-btn\"]').click()")
                # Wait for cold Phaser 2D mount + transition overlay dismissal + 2 steady rAF frames before timing steady-state idle.
                for _ in range(80):
                    ready_2d = await _cdp_eval(
                        ws,
                        next_id(),
                        "Boolean(document.querySelector('.office2d-root canvas') && !document.querySelector('.pixel-transition-overlay'))",
                    )
                    if ready_2d:
                        break
                    await asyncio.sleep(0.15)
                await _cdp_eval(ws, next_id(), "new Promise(r => requestAnimationFrame(() => requestAnimationFrame(r)))")
                await asyncio.sleep(1.5)
                capture_window_png(hwnd, screenshots_dir / "pass2_2d_view.png")
                await _cdp_screenshot(ws, next_id(), screenshots_dir / "pass2_cdp_2d.png")
                fps_2d_idle = await measure_raf_window(4.0)
                perf_2d_raw = await _cdp_rpc(ws, next_id(), "Performance.getMetrics")
                perf_metrics_2d = {m["name"]: m["value"] for m in perf_2d_raw.get("metrics", [])}

                # Return to 3D then stress-test 10 consecutive 2D <-> 3D switches
                await _cdp_eval(ws, next_id(), "document.querySelector('[data-testid=\"mode-3d-btn\"]')?.click()")
                await asyncio.sleep(1.2)
                for sw_idx in range(1, 11):
                    target_mode = "2d" if sw_idx % 2 == 1 else "3d"
                    btn_sel = '[data-testid="mode-2d-btn"]' if target_mode == "2d" else '[data-testid="mode-3d-btn"]'
                    t_sw0 = time.perf_counter()
                    await _cdp_eval(ws, next_id(), f"document.querySelector('{btn_sel}')?.click()")
                    # Wait for PixelTransitionOverlay midpoint + scene mount/resume
                    for _ in range(40):
                        await asyncio.sleep(0.1)
                        ready_state = await _cdp_eval(
                            ws,
                            next_id(),
                            f"""(() => {{
                              const canvases = document.querySelectorAll('canvas').length;
                              const overlay = document.querySelector('.pixel-transition-overlay');
                              if ('{target_mode}' === '2d') {{
                                const host = document.querySelector('.office2d-root canvas');
                                return {{ ok: Boolean(host && !overlay), canvases }};
                              }}
                              return {{ ok: Boolean(!overlay), canvases }};
                            }})()""",
                        )
                        if isinstance(ready_state, dict) and ready_state.get("ok"):
                            break
                    sw_ms = round((time.perf_counter() - t_sw0) * 1000.0, 1)
                    m_raw = await _cdp_rpc(ws, next_id(), "Performance.getMetrics")
                    m_map = {m["name"]: m["value"] for m in m_raw.get("metrics", [])}
                    dom_info = await _cdp_eval(
                        ws,
                        next_id(),
                        "({ canvases: document.querySelectorAll('canvas').length, resources: performance.getEntriesByType('resource').length })",
                    )
                    switch_stress_10x.append({
                        "switch_index": sw_idx,
                        "target_mode": target_mode,
                        "transition_ms": sw_ms,
                        "nodes": int(m_map.get("Nodes", 0)),
                        "js_event_listeners": int(m_map.get("JSEventListeners", 0)),
                        "js_heap_used_mb": round(m_map.get("JSHeapUsedSize", 0) / (1024 * 1024), 2),
                        "js_heap_total_mb": round(m_map.get("JSHeapTotalSize", 0) / (1024 * 1024), 2),
                        "canvases": (dom_info or {}).get("canvases"),
                        "resources": (dom_info or {}).get("resources"),
                    })

                await _cdp_rpc(ws, next_id(), "HeapProfiler.enable")
                await _cdp_rpc(ws, next_id(), "HeapProfiler.collectGarbage")
                await asyncio.sleep(0.4)
                gc_raw = await _cdp_rpc(ws, next_id(), "Performance.getMetrics")
                gc_map = {m["name"]: m["value"] for m in gc_raw.get("metrics", [])}
                switch_stress_post_gc = {
                    "nodes": int(gc_map.get("Nodes", 0)),
                    "js_event_listeners": int(gc_map.get("JSEventListeners", 0)),
                    "js_heap_used_mb": round(gc_map.get("JSHeapUsedSize", 0) / (1024 * 1024), 2),
                    "js_heap_total_mb": round(gc_map.get("JSHeapTotalSize", 0) / (1024 * 1024), 2),
                }

            perf_stages = await _cdp_eval(
                ws,
                next_id(),
                """(() => ({
                  atelierPerf: window.__atelierPerf || null,
                  marks: performance.getEntriesByType('mark').map(m => ({ name: m.name, startTime: Number(m.startTime.toFixed(1)) })),
                  measures: performance.getEntriesByType('measure').map(m => ({ name: m.name, duration: Number(m.duration.toFixed(1)) }))
                }))()""",
            )

        return {
            "t_window_visible_ms": t_vis_ms,
            "hydration_timeline_first": hydration_timeline[0] if hydration_timeline else None,
            "hydration_first_nonempty": next((x for x in hydration_timeline if (x.get("placedCount") or 0) > 0), None),
            "hydration_final": hydration_timeline[-1] if hydration_timeline else None,
            "perf_stages": perf_stages,
            "perf_metrics_3d": perf_metrics,
            "perf_metrics_2d": perf_metrics_2d,
            "telemetry_3d": telemetry_3d,
            "fps_3d_idle": fps_3d_idle,
            "fps_3d_drag": fps_3d_drag,
            "fps_3d_active_agents": fps_3d_active_agents,
            "fps_3d_minimized": fps_3d_minimized,
            "fps_2d_idle": fps_2d_idle,
            "switch_stress_10x": switch_stress_10x,
            "switch_stress_post_gc": switch_stress_post_gc,
        }
    finally:
        if proc is not None:
            terminate_tree(proc)
        shutil.rmtree(temp_dir, ignore_errors=True)


# ---------------------------------------------------------------------------
# Pass 1B: 2D Idle, View Switching, Employee Walk/Meeting (DevTools CLOSED)
# ---------------------------------------------------------------------------

def run_pass1b(
    exe_path: Path,
    runs: int,
    buttons: dict[str, Any],
    adapters: dict[str, dict[str, Any]],
    screenshots_dir: Path,
) -> dict[str, Any]:
    results: dict[str, list[Any]] = {
        "switch_3d_to_2d": [],
        "static_2d_idle": [],
        "switch_2d_to_3d": [],
        "employee_meeting_3d": [],
    }
    b2d = buttons.get("mode2d")
    b3d = buttons.get("mode3d")
    bmeet = buttons.get("meeting")
    if not (b2d and b3d and bmeet):
        return {"skipped_reason": f"Missing calibrated button coordinates: {buttons}"}

    temp_dir = Path(tempfile.mkdtemp(prefix="atelier_bench_p1b_"))
    wv2_dir = temp_dir / "wv2"
    data_dir = temp_dir / "data"
    try:
        for run_idx in range(runs):
            proc, _, hwnd, _ = launch_atelier(exe_path, wv2_dir, data_dir=data_dir, cdp_port=None)
            try:
                time.sleep(11.0)
                # E. Switch 3D -> 2D
                send_client_click(hwnd, b2d["cx"], b2d["cy"])
                sw_2d = sample_process_tree(proc.pid, 4.0, adapters, interval_s=0.5)
                results["switch_3d_to_2d"].append({"run": run_idx + 1, **compact_proc_summary(sw_2d)})

                # F. Static 2D idle
                idle_2d = sample_process_tree(proc.pid, 10.0, adapters, interval_s=0.5)
                if run_idx == 0:
                    capture_window_png(hwnd, screenshots_dir / "pass1b_static_2d_idle.png")
                results["static_2d_idle"].append({"run": run_idx + 1, **compact_proc_summary(idle_2d)})

                # E2. Switch 2D -> 3D
                send_client_click(hwnd, b3d["cx"], b3d["cy"])
                sw_3d = sample_process_tree(proc.pid, 4.0, adapters, interval_s=0.5)
                results["switch_2d_to_3d"].append({"run": run_idx + 1, **compact_proc_summary(sw_3d)})

                # G. Active employee walk / meeting in 3D
                send_client_click(hwnd, bmeet["cx"], bmeet["cy"])
                time.sleep(0.5)
                meet_s = sample_process_tree(proc.pid, 10.0, adapters, interval_s=0.5)
                if run_idx == 0:
                    capture_window_png(hwnd, screenshots_dir / "pass1b_meeting_3d.png")
                results["employee_meeting_3d"].append({"run": run_idx + 1, **compact_proc_summary(meet_s)})
            finally:
                terminate_tree(proc)
    finally:
        shutil.rmtree(temp_dir, ignore_errors=True)
    return results


def aggregate_scenario(runs_list: list[dict[str, Any]], key: str) -> dict[str, Any] | None:
    vals = [r[key] for r in runs_list if isinstance(r.get(key), (int, float))]
    if not vals:
        return None
    return {
        "median": round(statistics.median(vals), 2),
        "worst_case": round(max(vals), 2),
        "min": round(min(vals), 2),
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Benchmark AtelierOS desktop executable cleanly")
    parser.add_argument("--exe", type=Path, default=DEFAULT_EXE, help="Path to atelier-os.exe")
    parser.add_argument("--db", type=Path, default=DEFAULT_DB, help="Path to user SQLite DB (read-only guard)")
    parser.add_argument("--runs", type=int, default=3, help="Number of runs per DevTools-closed scenario")
    parser.add_argument("--pass2-only", action="store_true", help="Run only Pass 2 headless CDP telemetry")
    parser.add_argument("--cdp-port", type=int, default=9229, help="CDP port for Pass 2 headless telemetry")
    parser.add_argument("--out-json", type=Path, required=True, help="Output JSON report path")
    parser.add_argument("--out-screenshots", type=Path, required=True, help="Directory for captured screenshots")
    args = parser.parse_args()

    if not args.exe.exists():
        print(f"ERROR: executable not found: {args.exe}", file=sys.stderr)
        return 1

    db_before = read_db_snapshot(args.db)
    host_sha_before = sha256_file(args.db) if args.db.exists() else None
    adapters = get_dxgi_adapters()

    report: dict[str, Any] = {
        "exe": str(args.exe),
        "exe_size_bytes": args.exe.stat().st_size,
        "runs": args.runs,
        "dxgi_adapters": adapters,
        "db_before": db_before,
        "host_db_sha256_before": host_sha_before,
    }
    try:
        if not args.pass2_only:
            print("[1/3] Running Pass 1A (DevTools CLOSED: cold/warm start, 3D idle, camera orbit, minimize)...")
            report["pass1a"] = run_pass1a(args.exe, args.runs, adapters, args.out_screenshots)

        print("[2/3] Running Pass 2 (Headless CDP WebSocket, DevTools UI closed: WebGL/Three/DOM/hydration)...")
        report["pass2"] = asyncio.run(run_pass2_async(args.exe, args.cdp_port, args.out_screenshots))

        if not args.pass2_only:
            buttons = (report["pass2"].get("telemetry_3d") or {}).get("buttons") or {}
            print("[3/3] Running Pass 1B (DevTools CLOSED: 3D<->2D switch, 2D idle, meeting walk)...")
            report["pass1b"] = run_pass1b(args.exe, args.runs, buttons, adapters, args.out_screenshots)
    finally:
        kill_existing_atelier()

    report["db_after"] = read_db_snapshot(args.db)
    host_sha_after = sha256_file(args.db) if args.db.exists() else None
    report["host_db_sha256_after"] = host_sha_after

    # Compact summary medians & worst-cases across runs
    summary: dict[str, Any] = {}
    for section in ("pass1a", "pass1b"):
        sec_data = report.get(section)
        if not isinstance(sec_data, dict):
            continue
        for scen, items in sec_data.items():
            if not isinstance(items, list) or not items:
                continue
            target_rows = [i.get("boot_10s", i) for i in items]
            gpu_agg: dict[str, Any] = {}
            adapter_names: set[str] = set()
            for r in target_rows:
                adapter_names.update((r.get("gpu") or {}).get("adapters", {}).keys())
            for ad in sorted(adapter_names):
                vals_3d = [
                    r["gpu"]["adapters"][ad]["eng_3d_pct_median"]
                    for r in target_rows
                    if ad in (r.get("gpu") or {}).get("adapters", {})
                ]
                vals_mx = [
                    r["gpu"]["adapters"][ad]["max_engine_pct_median"]
                    for r in target_rows
                    if ad in (r.get("gpu") or {}).get("adapters", {})
                ]
                gpu_agg[ad] = {
                    "eng_3d_pct_median": round(statistics.median(vals_3d), 2) if vals_3d else 0.0,
                    "eng_3d_pct_worst": round(max(vals_3d), 2) if vals_3d else 0.0,
                    "max_engine_pct_median": round(statistics.median(vals_mx), 2) if vals_mx else 0.0,
                }
            roles_agg: dict[str, Any] = {}
            role_names: set[str] = set()
            for r in target_rows:
                role_names.update((r.get("role_breakdown_median") or {}).keys())
            for rn in sorted(role_names):
                rcpu = [
                    r["role_breakdown_median"][rn]["cpu_machine_pct_median"]
                    for r in target_rows
                    if rn in (r.get("role_breakdown_median") or {})
                ]
                rram = [
                    r["role_breakdown_median"][rn]["ram_ws_mb_median"]
                    for r in target_rows
                    if rn in (r.get("role_breakdown_median") or {})
                ]
                roles_agg[rn] = {
                    "cpu_machine_pct_median": round(statistics.median(rcpu), 2) if rcpu else 0.0,
                    "ram_ws_mb_median": round(statistics.median(rram), 1) if rram else 0.0,
                }
            summary[scen] = {
                "t_window_visible_ms": aggregate_scenario(items, "t_window_visible_ms"),
                "cpu_machine_pct": aggregate_scenario(target_rows, "cpu_machine_pct_median"),
                "cpu_1core_pct": aggregate_scenario(target_rows, "cpu_1core_pct_median"),
                "ram_ws_mb": aggregate_scenario(target_rows, "ram_ws_mb_max"),
                "ram_private_mb": aggregate_scenario(target_rows, "ram_private_mb_median"),
                "process_count": aggregate_scenario(target_rows, "process_count_median"),
                "gpu_adapters": gpu_agg,
                "roles": roles_agg,
            }
    report["summary"] = summary

    args.out_json.parent.mkdir(parents=True, exist_ok=True)
    args.out_json.write_text(json.dumps(report, indent=2), encoding="utf-8")
    print(f"Benchmark report saved to {args.out_json}")

    # Verify DB integrity (item & employee counts never decreased)
    if host_sha_before and host_sha_after and host_sha_before != host_sha_after:
        print(f"CRITICAL: Host DB mutated during isolated benchmark! {host_sha_before} -> {host_sha_after}", file=sys.stderr)
        return 3
    if db_before.get("exists") and report["db_after"].get("exists"):
        before_items = db_before.get("workspace_items_count", 0)
        after_items = report["db_after"].get("workspace_items_count", 0)
        if after_items < before_items:
            print(f"WARNING: DB item count decreased! {before_items} -> {after_items}", file=sys.stderr)
            return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
