/// Kiosk / lockdown helpers.
///
/// Shared entry point is [`set_kiosk`], which always toggles fullscreen +
/// always-on-top + focus on desktop (and screen security + keep-awake on
/// mobile), then applies best-effort OS-specific hardening behind
/// `#[cfg(target_os = ...)]`.
///
/// Per-platform matrix (what IS / IS NOT blocked while locked):
/// - Windows: swallows the Start menu (Win alone), Alt+Tab, Alt+F4, Alt+Esc
///   and Ctrl+Esc via a `WH_KEYBOARD_LL` hook that never records keys.
///   Accessibility shortcuts (Win+U, Win+Ctrl+Enter Narrator, Win+Ctrl+O
///   on-screen keyboard, Win+Plus/Minus/Esc Magnifier) are forwarded, and
///   `Ctrl+Alt+Del` / `Ctrl+Shift+Esc` (Task Manager) stay available as the
///   emergency exit.
/// - macOS: hides the Dock and menu bar and disables Cmd+Tab process
///   switching via `NSApplication` presentationOptions while locked. Force
///   Quit (Cmd+Opt+Esc) and log out / shut down are left to the OS.
/// - Linux: fullscreen + always-on-top only. No keyboard grab: an X11 grab
///   from a second connection steals every key from the exam window itself
///   (see `apply_linux_lockdown`).
/// - Android: enforces `WindowManager.LayoutParams.FLAG_SECURE` (`0x00002000`)
///   to prevent screenshots, screen recording, and task-switcher previews,
///   plus `FLAG_KEEP_SCREEN_ON` (`0x00000080`) while locked.
pub fn set_kiosk(window: &tauri::WebviewWindow, locked: bool) -> Result<(), String> {
    // Keep window content protection active so screenshots/recording remain blocked.
    let _ = window.set_content_protected(true);

    #[cfg(desktop)]
    {
        window.set_fullscreen(locked).map_err(|e| e.to_string())?;
        window
            .set_always_on_top(locked)
            .map_err(|e| e.to_string())?;
    }

    if locked {
        // Best-effort: keep focus while locked; ignore errors (window may be closing).
        let _ = window.show();
        let _ = window.set_focus();
    }

    #[cfg(target_os = "windows")]
    apply_windows_lockdown(locked);

    #[cfg(target_os = "macos")]
    apply_macos_lockdown(locked);

    #[cfg(target_os = "linux")]
    apply_linux_lockdown(locked);

    #[cfg(target_os = "android")]
    apply_android_lockdown(window, locked);

    Ok(())
}

/// Enforces window-level screenshot/recording protection on startup across
/// desktop (`set_content_protected(true)`) and Android (`FLAG_SECURE`).
pub fn enable_content_protection(window: &tauri::WebviewWindow) {
    let _ = window.set_content_protected(true);

    #[cfg(target_os = "android")]
    apply_android_window_flags(window, true, false);
}

// ---------------------------------------------------------------------------
// Android: WindowManager.LayoutParams.FLAG_SECURE + FLAG_KEEP_SCREEN_ON
// ---------------------------------------------------------------------------
#[cfg(target_os = "android")]
const ANDROID_FLAG_SECURE: i32 = 0x00002000;
#[cfg(target_os = "android")]
const ANDROID_FLAG_KEEP_SCREEN_ON: i32 = 0x00000080;

#[cfg(target_os = "android")]
fn apply_android_lockdown(window: &tauri::WebviewWindow, locked: bool) {
    // Always keep FLAG_SECURE active; toggle FLAG_KEEP_SCREEN_ON with exam lock state.
    apply_android_window_flags(window, true, locked);
}

#[cfg(target_os = "android")]
fn apply_android_window_flags(window: &tauri::WebviewWindow, secure: bool, keep_screen_on: bool) {
    let _ = window.with_webview(move |webview| {
        webview.jni_handle().exec(move |env, activity, _webview| {
            let win_obj = match env
                .call_method(activity, "getWindow", "()Landroid/view/Window;", &[])
                .and_then(|v| v.l())
            {
                Ok(w) if !w.is_null() => w,
                _ => {
                    if env.exception_check().unwrap_or(false) {
                        let _ = env.exception_clear();
                    }
                    return;
                }
            };

            let mut add_mask: i32 = 0;
            let mut clear_mask: i32 = 0;

            if secure {
                add_mask |= ANDROID_FLAG_SECURE;
            } else {
                clear_mask |= ANDROID_FLAG_SECURE;
            }

            if keep_screen_on {
                add_mask |= ANDROID_FLAG_KEEP_SCREEN_ON;
            } else {
                clear_mask |= ANDROID_FLAG_KEEP_SCREEN_ON;
            }

            if add_mask != 0 {
                let _ = env.call_method(&win_obj, "addFlags", "(I)V", &[add_mask.into()]);
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                }
            }

            if clear_mask != 0 {
                let _ = env.call_method(&win_obj, "clearFlags", "(I)V", &[clear_mask.into()]);
                if env.exception_check().unwrap_or(false) {
                    let _ = env.exception_clear();
                }
            }
        });
    });
}

// ---------------------------------------------------------------------------
// Locked-exam key policy (pure, unit-tested on every platform)
// ---------------------------------------------------------------------------

/// One physical key event as the Windows hook sees it.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy)]
pub(crate) struct KeyEvent {
    pub vk: u32,
    pub down: bool,
    pub alt: bool,
    pub ctrl: bool,
    pub shift: bool,
    /// A physical Win key is currently held (its own events were swallowed).
    pub win_held: bool,
}

#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(crate) enum LockKeyAction {
    Pass,
    Swallow,
    /// Swallow the physical key and replay it together with Win.
    ForwardWithWin,
}

/// Win chords that start or drive assistive technology. These must keep
/// working during an exam (Settings > Accessibility, Narrator, on-screen
/// keyboard, Magnifier zoom in/out/exit).
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
fn is_accessibility_chord(vk: u32, ctrl: bool) -> bool {
    const VK_RETURN: u32 = 0x0D;
    const VK_ESCAPE: u32 = 0x1B;
    const VK_ADD: u32 = 0x6B;
    const VK_SUBTRACT: u32 = 0x6D;
    const VK_OEM_PLUS: u32 = 0xBB;
    const VK_OEM_MINUS: u32 = 0xBD;
    const VK_O: u32 = 0x4F;
    const VK_U: u32 = 0x55;
    match vk {
        VK_U | VK_ADD | VK_SUBTRACT | VK_OEM_PLUS | VK_OEM_MINUS | VK_ESCAPE => true,
        VK_RETURN | VK_O => ctrl,
        _ => false,
    }
}

/// What the locked-exam keyboard hook does with one physical key event.
#[cfg_attr(not(target_os = "windows"), allow(dead_code))]
pub(crate) fn lock_key_action(key: &KeyEvent) -> LockKeyAction {
    const VK_LWIN: u32 = 0x5B;
    const VK_RWIN: u32 = 0x5C;
    const VK_TAB: u32 = 0x09;
    const VK_F4: u32 = 0x73;
    const VK_ESCAPE: u32 = 0x1B;
    if key.vk == VK_LWIN || key.vk == VK_RWIN {
        return LockKeyAction::Swallow;
    }
    if key.win_held {
        if is_accessibility_chord(key.vk, key.ctrl) {
            return if key.down {
                LockKeyAction::ForwardWithWin
            } else {
                // The forwarded chord already sent its own key-up.
                LockKeyAction::Swallow
            };
        }
        // Win is invisible to the OS here, so other chords would type the
        // bare letter into an answer; drop them instead.
        return LockKeyAction::Swallow;
    }
    let task_switch = (key.vk == VK_TAB && key.alt)
        || (key.vk == VK_F4 && key.alt)
        || (key.vk == VK_ESCAPE && key.alt)
        // Ctrl+Esc opens Start; Ctrl+Shift+Esc (Task Manager) stays available.
        || (key.vk == VK_ESCAPE && key.ctrl && !key.shift);
    if task_switch {
        LockKeyAction::Swallow
    } else {
        LockKeyAction::Pass
    }
}

// ---------------------------------------------------------------------------
// Windows: WH_KEYBOARD_LL low-level hook
// ---------------------------------------------------------------------------
/// Windows hardening.
///
/// Installs a `WH_KEYBOARD_LL` hook while `locked` that swallows Win keys,
/// Alt+Tab, Alt+F4, and Ctrl+Shift+Esc. Hook install failure never errors
/// `set_kiosk` — the caller keeps the fullscreen + always-on-top fallback.
///
/// NOTE (best-effort only): `Ctrl+Alt+Del` (Secure Attention Sequence) is
/// handled by Winlogon at a higher privilege level and **cannot** be blocked
/// from userspace. Full lockdown requires Group Policy / Assigned Access /
/// kiosk mode, not just this hook. The hook also dies with the process
/// (admin Task-Manager kill still works).
#[cfg(target_os = "windows")]
mod windows_hook {
    use std::sync::{
        atomic::{AtomicBool, AtomicIsize, AtomicU32, Ordering},
        Mutex,
    };
    use windows::Win32::Foundation::{LPARAM, LRESULT, WPARAM};
    use windows::Win32::System::LibraryLoader::GetModuleHandleW;
    use windows::Win32::UI::WindowsAndMessaging::{
        CallNextHookEx, DispatchMessageW, GetMessageW, PostThreadMessageW, SetWindowsHookExW,
        TranslateMessage, UnhookWindowsHookEx, HC_ACTION, HHOOK, KBDLLHOOKSTRUCT, LLKHF_ALTDOWN,
        MSG, WH_KEYBOARD_LL, WM_KEYDOWN, WM_KEYUP, WM_QUIT, WM_SYSKEYDOWN, WM_SYSKEYUP,
    };

    static HOOK: AtomicIsize = AtomicIsize::new(0);
    static LOCKED: AtomicBool = AtomicBool::new(false);
    static THREAD_ID: AtomicU32 = AtomicU32::new(0);
    static THREAD_HANDLE: Mutex<Option<std::thread::JoinHandle<()>>> = Mutex::new(None);

    const VK_LWIN: u32 = 0x5B;
    const VK_RWIN: u32 = 0x5C;
    const VK_TAB: u32 = 0x09;
    const VK_F4: u32 = 0x73;
    const VK_ESCAPE: u32 = 0x1B;
    const VK_CONTROL: i32 = 0x11;
    const VK_SHIFT: i32 = 0x10;
    /// Set on events produced by `SendInput` (including the on-screen keyboard).
    const LLKHF_INJECTED: u32 = 0x10;

    /// True while a physical Win key is held (its own events are swallowed).
    static WIN_HELD: AtomicBool = AtomicBool::new(false);

    unsafe extern "system" fn ll_hook(ncode: i32, wparam: WPARAM, lparam: LPARAM) -> LRESULT {
        if ncode == HC_ACTION as i32 && LOCKED.load(Ordering::SeqCst) {
            let msg = wparam.0 as u32;
            if msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN || msg == WM_KEYUP || msg == WM_SYSKEYUP {
                let info = *(lparam.0 as *const KBDLLHOOKSTRUCT);
                // Injected input (assistive software, our own forwarded
                // accessibility chords) is never blocked.
                if info.flags.0 & LLKHF_INJECTED == 0 {
                    let down = msg == WM_KEYDOWN || msg == WM_SYSKEYDOWN;
                    let key = KeyEvent {
                        vk: info.vkCode,
                        down,
                        alt: (info.flags.0 & LLKHF_ALTDOWN.0) != 0,
                        ctrl: key_held(VK_CONTROL),
                        shift: key_held(VK_SHIFT),
                        win_held: WIN_HELD.load(Ordering::SeqCst),
                    };
                    match super::lock_key_action(&key) {
                        super::LockKeyAction::Pass => {}
                        super::LockKeyAction::Swallow => {
                            if key.vk == VK_LWIN || key.vk == VK_RWIN {
                                WIN_HELD.store(down, Ordering::SeqCst);
                            }
                            return LRESULT(1);
                        }
                        super::LockKeyAction::ForwardWithWin => {
                            forward_with_win(key.vk);
                            return LRESULT(1);
                        }
                    }
                }
            }
        }
        unsafe { CallNextHookEx(None, ncode, wparam, lparam) }
    }

    use super::KeyEvent;

    fn key_held(vk: i32) -> bool {
        (unsafe { windows::Win32::UI::Input::KeyboardAndMouse::GetAsyncKeyState(vk) } as u16
            & 0x8000)
            != 0
    }

    /// Replays Win+`vk` as injected input so Windows runs the accessibility
    /// shortcut. Ctrl is still physically held, so the OS sees Win+Ctrl+key.
    fn forward_with_win(vk: u32) {
        use windows::Win32::UI::Input::KeyboardAndMouse::{
            SendInput, INPUT, INPUT_0, INPUT_KEYBOARD, KEYBDINPUT, KEYBD_EVENT_FLAGS,
            KEYEVENTF_KEYUP, VIRTUAL_KEY,
        };
        let key = |vk: u32, up: bool| INPUT {
            r#type: INPUT_KEYBOARD,
            Anonymous: INPUT_0 {
                ki: KEYBDINPUT {
                    wVk: VIRTUAL_KEY(vk as u16),
                    wScan: 0,
                    dwFlags: if up {
                        KEYEVENTF_KEYUP
                    } else {
                        KEYBD_EVENT_FLAGS(0)
                    },
                    time: 0,
                    dwExtraInfo: 0,
                },
            },
        };
        let inputs = [
            key(VK_LWIN, false),
            key(vk, false),
            key(vk, true),
            key(VK_LWIN, true),
        ];
        unsafe {
            SendInput(&inputs, std::mem::size_of::<INPUT>() as i32);
        }
    }

    fn unhook_raw() {
        let raw = HOOK.swap(0, Ordering::SeqCst);
        if raw != 0 {
            unsafe {
                let _ = UnhookWindowsHookEx(HHOOK(raw as *mut std::ffi::c_void));
            }
        }
    }

    /// Install the hook on its OWN thread with its own message loop, so the
    /// kiosk never depends on (or blocks) the Tauri main loop.
    pub(super) fn install() {
        LOCKED.store(true, Ordering::SeqCst);
        if THREAD_HANDLE.lock().map(|g| g.is_some()).unwrap_or(false) {
            return; // already installed
        }
        let handle = std::thread::spawn(|| unsafe {
            let module = GetModuleHandleW(None).unwrap_or_default();
            match SetWindowsHookExW(WH_KEYBOARD_LL, Some(ll_hook), Some(module.into()), 0) {
                Ok(h) => HOOK.store(h.0 as isize, Ordering::SeqCst),
                Err(e) => {
                    eprintln!("[lockdown] Windows keyboard hook install failed: {e} (fallback: fullscreen+top)");
                    return;
                }
            }
            THREAD_ID.store(current_thread_id(), Ordering::SeqCst);
            let mut msg = MSG::default();
            // Pump until WM_QUIT (posted by `uninstall`). The return value is
            // intentionally ignored: exit path always unhooks below.
            while GetMessageW(&mut msg, None, 0, 0).0 > 0 {
                let _ = TranslateMessage(&msg);
                DispatchMessageW(&msg);
            }
            // Belt and suspenders: the thread that installed the hook removes it.
            unhook_raw();
        });
        if let Ok(mut g) = THREAD_HANDLE.lock() {
            *g = Some(handle);
        }
    }

    /// Stop the pump thread, join it, and guarantee the hook is gone.
    /// Safe to call when nothing is installed.
    pub(super) fn uninstall() {
        LOCKED.store(false, Ordering::SeqCst);
        WIN_HELD.store(false, Ordering::SeqCst);
        let tid = THREAD_ID.swap(0, Ordering::SeqCst);
        if tid != 0 {
            unsafe {
                // Wake GetMessageW so it observes WM_QUIT and exits.
                let _ = PostThreadMessageW(tid, WM_QUIT, WPARAM(0), LPARAM(0));
            }
        }
        let handle = THREAD_HANDLE.lock().ok().and_then(|mut g| g.take());
        if let Some(h) = handle {
            let _ = h.join();
        }
        // Join or not, the handle must be gone (covers install failure races).
        unhook_raw();
    }

    // GetCurrentThreadId lives in the kernel32 export table; declared
    // directly to avoid pulling a new `windows` feature module.
    unsafe extern "system" {
        fn GetCurrentThreadId() -> u32;
    }

    fn current_thread_id() -> u32 {
        unsafe { GetCurrentThreadId() }
    }
}

#[cfg(target_os = "windows")]
fn apply_windows_lockdown(locked: bool) {
    if locked {
        windows_hook::install();
    } else {
        windows_hook::uninstall();
    }
}

/// Release every OS-level lockdown primitive. Called on unlock, window
/// destroy, and process exit so a crash can never leave a PC keyboard-locked
/// (the OS also drops hooks of dead processes — this covers graceful paths).
pub fn release_all() {
    #[cfg(target_os = "windows")]
    windows_hook::uninstall();
}

// ---------------------------------------------------------------------------
// macOS: NSApplication presentationOptions
// ---------------------------------------------------------------------------
/// macOS hardening.
///
/// Sets `NSApplication` presentation options to hide the Dock + menu bar and
/// disable process switching while locked, restoring defaults on unlock.
/// Force Quit and log out / shut down are deliberately left enabled: they are
/// the student's emergency exit if the app ever stops responding. Must run on the main thread; when the main
/// thread marker is unavailable we keep the fullscreen + always-on-top
/// fallback and log instead of failing.
#[cfg(target_os = "macos")]
fn apply_macos_lockdown(locked: bool) {
    use objc2_app_kit::{NSApplication, NSApplicationPresentationOptions};
    use objc2_foundation::MainThreadMarker;

    let Some(mtm) = MainThreadMarker::new() else {
        eprintln!("[lockdown] macOS: not on main thread, keeping fullscreen fallback");
        return;
    };
    let app = NSApplication::sharedApplication(mtm);
    if locked {
        let opts = NSApplicationPresentationOptions::HideDock
            | NSApplicationPresentationOptions::HideMenuBar
            | NSApplicationPresentationOptions::DisableProcessSwitching
            | NSApplicationPresentationOptions::AutoHideToolbar
            | NSApplicationPresentationOptions::FullScreen;
        app.setPresentationOptions(opts);
    } else {
        app.setPresentationOptions(NSApplicationPresentationOptions::empty());
    }
}

// ---------------------------------------------------------------------------
// Linux: window-level lockdown only
// ---------------------------------------------------------------------------
/// Linux hardening: fullscreen + always-on-top (applied by `set_kiosk`).
///
/// Earlier builds called `XGrabKeyboard` on the root window from a second X
/// connection. An X server delivers a grabbed keyboard ONLY to the grabbing
/// connection, so the exam window itself stopped receiving key presses on
/// X11 sessions and students could not type answers (reproduced under Xvfb,
/// see docs/DESKTOP_2_AUDIT.md F-01). Wayland ignored the grab entirely.
/// Focus loss is still detected and reported by the window event handler.
#[cfg(target_os = "linux")]
fn apply_linux_lockdown(_locked: bool) {}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(vk: u32) -> KeyEvent {
        KeyEvent {
            vk,
            down: true,
            alt: false,
            ctrl: false,
            shift: false,
            win_held: false,
        }
    }

    #[test]
    fn task_switching_and_start_menu_are_swallowed() {
        assert_eq!(lock_key_action(&key(0x5B)), LockKeyAction::Swallow);
        assert_eq!(lock_key_action(&key(0x5C)), LockKeyAction::Swallow);
        assert_eq!(
            lock_key_action(&KeyEvent {
                alt: true,
                ..key(0x09)
            }),
            LockKeyAction::Swallow
        );
        assert_eq!(
            lock_key_action(&KeyEvent {
                alt: true,
                ..key(0x73)
            }),
            LockKeyAction::Swallow
        );
        assert_eq!(
            lock_key_action(&KeyEvent {
                alt: true,
                ..key(0x1B)
            }),
            LockKeyAction::Swallow
        );
        assert_eq!(
            lock_key_action(&KeyEvent {
                ctrl: true,
                ..key(0x1B)
            }),
            LockKeyAction::Swallow
        );
    }

    #[test]
    fn typing_and_emergency_task_manager_pass_through() {
        for vk in [0x41, 0x5A, 0x20, 0x0D, 0x08, 0x09, 0x1B, 0x73] {
            assert_eq!(lock_key_action(&key(vk)), LockKeyAction::Pass, "vk {vk:#x}");
        }
        assert_eq!(
            lock_key_action(&KeyEvent {
                shift: true,
                ..key(0x41)
            }),
            LockKeyAction::Pass
        );
        // Ctrl+Shift+Esc opens Task Manager: the emergency exit stays.
        assert_eq!(
            lock_key_action(&KeyEvent {
                ctrl: true,
                shift: true,
                ..key(0x1B)
            }),
            LockKeyAction::Pass
        );
    }

    #[test]
    fn accessibility_chords_are_forwarded_with_win() {
        let win = |vk: u32, ctrl: bool| KeyEvent {
            win_held: true,
            ctrl,
            ..key(vk)
        };
        // Win+U, Win+Ctrl+Enter, Win+Ctrl+O, Win+Plus/Minus (both rows), Win+Esc.
        for (vk, ctrl) in [
            (0x55, false),
            (0x0D, true),
            (0x4F, true),
            (0xBB, false),
            (0x6B, false),
            (0xBD, false),
            (0x6D, false),
            (0x1B, false),
        ] {
            assert_eq!(
                lock_key_action(&win(vk, ctrl)),
                LockKeyAction::ForwardWithWin,
                "vk {vk:#x}"
            );
            assert_eq!(
                lock_key_action(&KeyEvent {
                    down: false,
                    ..win(vk, ctrl)
                }),
                LockKeyAction::Swallow,
                "key-up of forwarded vk {vk:#x}"
            );
        }
    }

    #[test]
    fn other_win_chords_never_leak_into_answers_or_the_shell() {
        let win = |vk: u32| KeyEvent {
            win_held: true,
            ..key(vk)
        };
        // Win+D (desktop), Win+R (run), Win+Tab, Win+E, Win+Enter without Ctrl.
        for vk in [0x44, 0x52, 0x09, 0x45, 0x0D, 0x4F] {
            assert_eq!(
                lock_key_action(&win(vk)),
                LockKeyAction::Swallow,
                "vk {vk:#x}"
            );
        }
    }
}
