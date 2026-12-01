# BESTWAY Desktop 2.0 — Release Notes (draft)

Status: **draft for a future 2.0.0 candidate.** The source version is still `1.0.12`; no tag or release was
created. See `docs/DESKTOP_2_RELEASE_CHECKLIST.md` for the gates that must pass first.

## For students

- **Linux:** you can type answers again during a locked exam on X11 desktops.
- **Writing:** if you delete your whole essay to start again, it stays deleted.
- **Saving:** answers and speaking recordings are written to disk with a flush before they count as stored, so
  they survive a power cut, not only an app crash. Typing fast writes less to disk, which helps older PCs.
- **Updates:** an update that finishes downloading while you are in an exam waits until the exam ends; the app
  never restarts mid-exam. If the automatic update fails, the "download the installer" link now opens.
- **Accessibility:** on Windows, Narrator (Win+Ctrl+Enter), the on-screen keyboard (Win+Ctrl+O), Magnifier
  (Win+Plus/Minus/Esc) and accessibility settings (Win+U) work during exams. Ctrl+Shift+Esc still opens Task
  Manager. On macOS, Force Quit and log out are no longer disabled.

## For teachers and administrators

- Student results and lab status pages now say when the server does not provide that data, instead of showing
  an empty list.

## Installation (Windows)

- Installs for the current user, with no administrator prompt.
- The installer carries the WebView2 bootstrapper. If WebView2 is missing, it is installed silently (needs
  internet once).
- Installing over 1.0.12 and into folders with spaces or Uzbek letters is tested in CI; uninstalling keeps your local exam data.

## Security

- The production content security policy only allows the BestWay servers for data and media.
- Links the app may open in your browser are limited to BestWay pages and the official release downloads.
