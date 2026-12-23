"""Windows of the Studio browser only. That browser is a normal Edge or Chrome with a profile of its own.
keep   its windows stay off the screen and off the taskbar for as long as this runs
show   bring them to the front, for signing in
close  ask them to close, the same as pressing X
alive  is it running
The browser is found by its own profile folder, so no other browser window is ever touched."""
import ctypes
import json
import os
import sys
import time
from ctypes import wintypes as w

u = ctypes.WinDLL("user32", use_last_error=True)
u.FindWindowExW.restype = w.HWND
u.FindWindowExW.argtypes = [w.HWND, w.HWND, w.LPCWSTR, w.LPCWSTR]
u.GetWindowLongPtrW.restype = ctypes.c_ssize_t
u.GetWindowLongPtrW.argtypes = [w.HWND, ctypes.c_int]
u.SetWindowLongPtrW.restype = ctypes.c_ssize_t
u.SetWindowLongPtrW.argtypes = [w.HWND, ctypes.c_int, ctypes.c_ssize_t]
u.SetWindowPos.argtypes = [w.HWND, w.HWND, ctypes.c_int, ctypes.c_int, ctypes.c_int, ctypes.c_int, w.UINT]
u.ShowWindow.argtypes = [w.HWND, ctypes.c_int]
u.IsWindowVisible.argtypes = [w.HWND]
u.IsIconic.argtypes = [w.HWND]
u.GetWindowRect.argtypes = [w.HWND, ctypes.POINTER(w.RECT)]
u.GetWindowThreadProcessId.argtypes = [w.HWND, ctypes.POINTER(w.DWORD)]
u.GetClassNameW.argtypes = [w.HWND, w.LPWSTR, ctypes.c_int]
u.GetWindow.restype = w.HWND
u.GetWindow.argtypes = [w.HWND, w.UINT]
u.PostMessageW.argtypes = [w.HWND, w.UINT, w.WPARAM, w.LPARAM]
u.SetForegroundWindow.argtypes = [w.HWND]
u.GetForegroundWindow.restype = w.HWND
EnumProc = ctypes.WINFUNCTYPE(w.BOOL, w.HWND, w.LPARAM)

EXSTYLE, TOOL, APP = -20, 0x80, 0x40000
FAR = -32000
NOACTIVATE, NOZORDER, NOSIZE = 0x10, 0x4, 0x1


def owner(profile):
    """Chromium keeps one hidden message window per profile folder, named after the folder."""
    h = u.FindWindowExW(w.HWND(-3), None, "Chrome_MessageWindow", profile)
    if not h:
        return 0
    p = w.DWORD()
    u.GetWindowThreadProcessId(h, ctypes.byref(p))
    return p.value


def windows(pid):
    out = []

    @EnumProc
    def each(h, _):
        p = w.DWORD()
        u.GetWindowThreadProcessId(h, ctypes.byref(p))
        if p.value == pid and u.IsWindowVisible(h):
            name = ctypes.create_unicode_buffer(64)
            u.GetClassNameW(h, name, 64)
            if name.value.startswith("Chrome_WidgetWin"):
                out.append(h)
        return True

    u.EnumWindows(each, 0)
    return out


def rect(h):
    r = w.RECT()
    u.GetWindowRect(h, ctypes.byref(r))
    return r


def tuck(h):
    style = u.GetWindowLongPtrW(h, EXSTYLE)
    on_screen = rect(h).left > FAR // 2 or u.IsIconic(h)
    if u.GetWindow(h, 4):  # a bubble that belongs to a window: just out of the way
        if on_screen:
            u.SetWindowPos(h, None, FAR, FAR, 0, 0, NOACTIVATE | NOZORDER | NOSIZE)
        return
    if style & TOOL and not style & APP and not on_screen:
        return
    u.ShowWindow(h, 0)  # the taskbar button only goes away while the window is hidden
    u.SetWindowLongPtrW(h, EXSTYLE, (style | TOOL) & ~APP)
    u.SetWindowPos(h, None, FAR, FAR, 1280, 900, NOACTIVATE | NOZORDER)
    u.ShowWindow(h, 8)  # shown, without taking the keyboard


def main():
    cmd, profile = sys.argv[1], os.path.abspath(sys.argv[2])
    if cmd == "keep":
        front, parent, gone = u.GetForegroundWindow(), int(sys.argv[3]) if len(sys.argv) > 3 else 0, 0
        k = ctypes.WinDLL("kernel32")
        k.OpenProcess.restype = w.HANDLE
        watch = k.OpenProcess(0x100000, False, parent) if parent else None  # stop together with the panel
        begun = time.time()
        while True:
            pid = owner(profile)
            if pid:
                gone = 0
                for h in windows(pid):
                    tuck(h)
                now = u.GetForegroundWindow()
                if now and now != front:
                    p = w.DWORD()
                    u.GetWindowThreadProcessId(now, ctypes.byref(p))
                    if p.value != pid:
                        front = now
                    elif front:
                        u.SetForegroundWindow(front)  # the keyboard goes back to where the user was
            elif time.time() - begun > 60:
                gone += 1
                if gone > 40:
                    return
            if watch and k.WaitForSingleObject(w.HANDLE(watch), 0) == 0:
                return
            time.sleep(0.04 if time.time() - begun < 12 else 0.25)
    pid = owner(profile)
    found = windows(pid) if pid else []
    if cmd == "show":
        for h in found:
            if u.GetWindow(h, 4):
                continue
            style = u.GetWindowLongPtrW(h, EXSTYLE)
            u.ShowWindow(h, 0)
            u.SetWindowLongPtrW(h, EXSTYLE, (style & ~TOOL) | APP)
            u.SetWindowPos(h, None, 140, 70, 1100, 820, NOZORDER)
            u.ShowWindow(h, 9)
            u.SetForegroundWindow(h)
    elif cmd == "close":
        for h in found:
            u.PostMessageW(h, 0x10, 0, 0)
        end = time.time() + 8
        while pid and time.time() < end and owner(profile):
            time.sleep(0.1)
    print(json.dumps(dict(ok=True, running=bool(owner(profile)), windows=len(found))))


if __name__ == "__main__":
    main()
