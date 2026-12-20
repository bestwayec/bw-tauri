# Bestway All Devices 2.0 — Backend Compatibility & Blockers Report

- **Target Client Version:** `2.0.0` (Branch: `feat/bestway-all-devices-2-0`, Version Files: `1.0.12`)
- **Backend Contract Reference (Read-Only):** `../bestway/backend-django`
- **Production Backend Policy:** Never modified or deployed by this mission.

---

## 1. Verified Compatible Contracts (Read-Only Alignment)

Inspected directly in `../bestway/backend-django/apps/core/`:

| Client Feature / Path | Client Implementation | Django Route & Handler (`apps/core/urls.py`) | Status |
| --- | --- | --- | --- |
| Mock Answer Batch Sync & Stale Receipts | `src/lib/mocks.ts` (`bulkMockAnswers`, sends optional `editedAt`, validates `saved === answers.length`, reads `stale` map) | `mock/attempts/<attempt_id>/answers` (`mock_attempts.py`) | **COMPATIBLE** |
| Single Mock Answer Receipt | `src/lib/mocks.ts` (`saveMockAnswer`, checks explicit `saved === true`) | `mock/attempts/<attempt_id>/answer` (`mock_attempts.py`) | **COMPATIBLE** |
| Legacy Test Submission | `src/lib/tests.ts` (`saveAnswer`, checks explicit `saved === true`) | Legacy test save route (`legacy_tests.py`) | **COMPATIBLE** |
| Live Exam Telemetry | `src/hooks/useAntiCheatGuard.ts` (`POST /v1/live-room/telemetry`, normalized by `api.ts` against `API_BASE_URL`) | `v1/live-room/telemetry` (`exam_mode_views.live_room_telemetry_view`) | **COMPATIBLE** |
| Desktop Updater Feed | `src/lib/version.ts` (`GET /desktop-version`) & `tauri.conf.json` | `desktop-version`, `desktop/version`, `desktop/updates.json` | **COMPATIBLE** |
| Student Classroom Assignments | `src/lib/assignments.ts` | `v1/student/my-assignments` (`teacher_views.student_my_assignments_view`) | **COMPATIBLE** |

---

## 2. Identified Backend Compatibility Gaps & Blockers

1. **Missing Center Labs Telemetry Endpoint (`/v1/admin/labs`):**
   - `src/pages/CenterOverview.tsx` queries `GET /v1/admin/labs`.
   - No `admin/labs` route exists in `../bestway/backend-django/apps/core/urls.py`.
   - **Client Mitigation Applied:** Removed all hardcoded placeholder KPIs (`"Across 3 active labs"`, `"114"`, `"98.2%"`, `"3"`, `"4 total computer labs"`). UI now displays computed counts (`0 computer labs reported`, `"—"`, `"Awaiting lab telemetry"`) without fabricating lab data.
2. **Center Broadcast Route Mismatch (`/v1/admin/broadcast` vs `/notifications/broadcast`):**
   - `src/pages/CenterOverview.tsx` posts broadcasts to `/v1/admin/broadcast`, whereas `../bestway/backend-django/apps/core/urls.py:130` exposes `notifications/broadcast` (`notifications.broadcast_view`).
   - Left backend contract unchanged per non-negotiable rules; flagged for future backend/client alignment if Center Overview live lab telemetry is enabled in production.
3. **Real-Backend Live Execution Status:**
   - Local live Django + PostgreSQL E2E (`e2e/real-backend/vocabulary-cross-client.cjs`) was **not** executed in this session (`UNVERIFIED` on this branch head); real-backend contract alignment is verified statically against `../bestway/backend-django` and dynamically against `tools/mock-server/server.mjs`.
