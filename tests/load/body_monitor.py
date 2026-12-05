"""Memory guard and k6 process telemetry for the isolated body experiments."""

import ctypes
from pathlib import Path
import sys


if sys.platform == "win32":
    from ctypes import wintypes

    class ProcessMemory(ctypes.Structure):
        _fields_ = [("cb", wintypes.DWORD), ("faults", wintypes.DWORD)] + [
            (name, ctypes.c_size_t) for name in
            ("peak", "rss", "peak_paged", "paged", "peak_nonpaged", "nonpaged", "pagefile", "peak_pagefile")
        ]

    kernel = ctypes.WinDLL("kernel32", use_last_error=True)
    kernel.OpenProcess.argtypes = [wintypes.DWORD, wintypes.BOOL, wintypes.DWORD]
    kernel.OpenProcess.restype = wintypes.HANDLE
    kernel.CloseHandle.argtypes = [wintypes.HANDLE]
    get_memory = ctypes.WinDLL("psapi", use_last_error=True).GetProcessMemoryInfo
    get_memory.argtypes = [wintypes.HANDLE, ctypes.POINTER(ProcessMemory), wintypes.DWORD]
    get_memory.restype = wintypes.BOOL


def generator_memory(pid):
    if sys.platform.startswith("linux"):
        status = Path(f"/proc/{pid}/status").read_text(encoding="ascii")
        fields = {}
        for line in status.splitlines():
            name, _, value = line.partition(":")
            if name in ("VmRSS", "VmHWM"):
                fields[name] = int(value.split()[0]) * 1024
        if len(fields) != 2:
            raise OSError("k6 exited before RSS became available")
        return {"rss_bytes": fields["VmRSS"], "peak_rss_bytes": fields["VmHWM"]}

    if sys.platform != "win32":
        raise OSError("Run the body profile with a Linux or Windows k6 generator")
    handle = kernel.OpenProcess(0x1010, False, pid)
    if not handle:
        raise OSError("Could not open the k6 process for memory sampling")
    try:
        counters = ProcessMemory()
        counters.cb = ctypes.sizeof(counters)
        if not get_memory(handle, ctypes.byref(counters), counters.cb):
            raise OSError("Could not read the k6 working set")
        return {"rss_bytes": counters.rss, "peak_rss_bytes": counters.peak}
    finally:
        kernel.CloseHandle(handle)


def memory_guard_reason(previous, current):
    available = current["available"]
    floor = current["floor"]
    if available <= floor:
        return f"MemAvailable {available:.0f} bytes is below the safety floor {floor:.0f}"
    if previous and available - max(0, previous["available"] - available) <= floor:
        return f"MemAvailable is falling towards the safety floor ({available:.0f} bytes available)"
    return None
