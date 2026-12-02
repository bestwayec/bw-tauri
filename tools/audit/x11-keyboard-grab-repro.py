#!/usr/bin/env python3
# Evidence for docs/DESKTOP_2_AUDIT.md F-01. Run under Xvfb with python-xlib:
#   Xvfb :77 & DISPLAY=:77 python3 tools/audit/x11-keyboard-grab-repro.py
# Exit 0 = the old root-window grab starves the focused exam window of keys.
# Reproduces src-tauri/src/lockdown.rs apply_linux_lockdown: a SEPARATE X
# connection grabs the keyboard on the root window with owner_events=False.
# Question: does the focused application window still receive key presses?
import sys, time
from Xlib import X, display, XK
from Xlib.ext import xtest

def run(grab):
    app = display.Display()            # the exam window's connection (GTK/WebKit)
    scr = app.screen()
    win = scr.root.create_window(0, 0, 200, 200, 0, scr.root_depth, event_mask=X.KeyPressMask)
    win.map(); app.sync(); time.sleep(0.2)
    win.set_input_focus(X.RevertToParent, X.CurrentTime); app.sync()
    grabber = display.Display()        # lockdown.rs: x11rb::connect(None)
    if grab:
        st = grabber.screen().root.grab_keyboard(False, X.GrabModeAsync, X.GrabModeAsync, X.CurrentTime)
        print("grab status:", "Success" if st == 0 else st)
    typist = display.Display()         # simulates the student's keyboard
    kc = typist.keysym_to_keycode(XK.string_to_keysym("a"))
    xtest.fake_input(typist, X.KeyPress, kc); xtest.fake_input(typist, X.KeyRelease, kc); typist.sync()
    time.sleep(0.3)
    got = 0
    while app.pending_events():
        if app.next_event().type == X.KeyPress: got += 1
    print(f"grab={grab}: exam window received {got} KeyPress event(s)")
    return got

a = run(False); b = run(True)
sys.exit(0 if (a > 0 and b == 0) else 1)
