# Báo cáo Kiểm định Chất lượng (QA Gate Luồng A) — CLI & Workflow `sync-class-sessions-prod`

- **Worktree & Nhánh:** `/data/projects/teacher-os-chore-sync-class-sessions-prod` — `chore/sync-class-sessions-prod` @ `8fa37ed93500fb7f8c0d157304c843073dfb4e92` (nền `origin/develop @ 87f91720`, tổng nhánh `5 files changed, 7133 insertions(+)`, **0 DB migration**)
- **Người kiểm định:** Trang (Test Architect) — Independent QA Gate
- **Lịch sử vòng kiểm định:**
  - **Vòng 1 (`2026-12-20 06:15–06:22 UTC`, commit `b753abd8`):** **`FAIL`** (`1 P0 · 2 P1 · 4 P2`)
  - **Vòng 2 (`2026-12-20 06:56–06:59 UTC`, commit `8fa37ed9`):** **`PASS`** (`0 P0 · 0 P1 · 0 P2`)
- **Phạm vi 5 file kiểm định độc lập (3 file sửa trong `8fa37ed9` + 2 file giữ nguyên từ `b753abd8`):**
  1. `packages/db/src/audit/sync-class-sessions.ts` (3,449 dòng; `+147/-29` trong `8fa37ed9`)
  2. `packages/db/scripts/sync-class-sessions-prod.ts` (541 dòng; `+9` trong `8fa37ed9`)
  3. `packages/db/src/audit/sync-class-sessions.test.ts` (2,914 dòng; `+1,196/-5` trong `8fa37ed9`)
  4. `.github/workflows/sync-class-sessions-prod.yml` (148 dòng; không đổi từ `b753abd8`)
  5. `scripts/ci-workflow.test.mjs` (+81 dòng test contract; không đổi từ `b753abd8`)
- **Quyết định Quality Gate (Verdict):** **`PASS`**
- **Tổng hợp lỗi tồn đọng:** **0 P0 (Blocker) · 0 P1 (Major) · 0 P2 (Minor / Hardening)**
- **Kết quả chạy tuần tự 4 lệnh kiểm chứng trên `8fa37ed9`:** **4/4 lệnh exit code `0`** (Biome 4 files, `@teacher-os/db check-types`, Vitest `11/11` tests với `createStrictD1LikeRunner`, `ci-workflow.test.mjs` `23/23` tests).

---

## 1. Bảng đối chiếu Checklist Trọng tâm (Re-verify `8fa37ed9`)

| # | Hạng mục kiểm tra | Trạng thái | Ghi chú & Bằng chứng kiểm định |
|---|---|---|---|
| 1 | **Trần D1 bind parameters (`<= 100`/statement) & khớp số placeholder** | **PASS** | `assertBindLimit` (`sync-class-sessions.ts:499-514`) kiểm tra khớp `(sql.match(/\?/g)?.length ?? 0) === count` và `count <= MAX_D1_BIND_PARAMS` (`100`). `queryRowsInIdChunks` (`L525-543`) gọi `assertBindLimit` trước mọi `runner.queryRows`. Live pre-`DELETE` guard (`L3093-3110`) dùng đúng 2 bind params (`org_id = ? AND class_id = ?`) và lọc JS theo `deletedIdSet` cho cả `source_lesson_id` và `makeup_lesson_id`. Đã xác minh trên kịch bản cắt/thêm 84 dòng (`> ID_CHUNK_SIZE=70`) với `createStrictD1LikeRunner` (`maxBindParamsSeen <= 100`). |
| 2 | **`--public-logs` redaction (stdout & error)** | **PASS** | `sync-class-sessions-prod.ts` đã đưa đầy đủ `explicitDbId` (trước `resolveVocabD1Database`, `L359`), `audit.syllabus.name` (`L437`), `m.zoomAccountId`, `m.recordingPassword`, `m.recordingZoomMeetingUuid` (`L457-461`), `audit.applicableHolidays[].id`/`.name` (`L463-466`) cùng toàn bộ token/account/org/class/enrollment/lesson/Zoom/recording secrets vào `secrets` và che ở cả `stdout` lẫn nhánh `catch`. Đã kiểm chứng trên 2 kịch bản lỗi `--d1` giả lập (403 và 400 khi write). |
| 3 | **Fail-closed guards, bảo toàn dữ liệu & idempotent rollback** | **PASS** | Không chạm `syllabus.class_id IS NULL`, `invoice`, `payment_transaction`, `enrollment.status = 'removed'`; live pre-`DELETE` guard chặn cả `source_lesson_id` lẫn `makeup_lesson_id` tiêm đồng thời trước khi `DELETE lesson`; `classifyAbsenceMakeupBucket` (`L576-620`, `L1534-1582`, `L1930-1937`, `L2497-2513`) tách sạch ngày bù cá nhân (`MKP`) khỏi `teachingDatesCount` / `doneCount` và fail-closed khi bucket pha trộn (`ambiguous-absence-makeup`); rollback `lessonsToDelete` dùng `INSERT OR IGNORE` (`L1732-1768`, `L2845-2847`) đã kiểm chứng chạy lại 2 lần khôi phục nguyên trạng `stateHash`. |
| 4 | **`lesson.completed_at` khi `upcoming → completed` & rollback** | **PASS** | `PlannedPastLessonUpdate.newCompletedAt` (`L360`) có kiểu `number | null`; cả Step B (`L1977`) lẫn nhánh expand-into-past (`L2448`) dùng `endMs ?? null` (tuyệt đối không ghi `nowMs`). Rollback (`L2889-2901`) khôi phục đúng `oldStatus` và `oldCompletedAt` (`null`). Đã kiểm chứng với mốc `asOfMs` và `explicitNowMs` tách biệt khỏi `sessionEndMs` cùng 2 mẫu `time` bất thường (`"9:00"`, `""`). |
| 5 | **Bất biến `session_package.total`, 3VL SQL & tương thích `priorDates`** | **PASS** | `verifySyncedClassSessions` (`L3219-3226`) dùng `AND NOT (status = 'absent' AND COALESCE(attendance, '') = 'excused_shift')`, không còn loại nhầm dòng legacy `(absent, NULL)` và khớp 1:1 với công thức JS `billableCountByEnrollmentId`. `markPastStatements` (`L2608-2620`) bổ sung `AND (attendance_note IS NULL OR trim(attendance_note) = '')` đồng bộ với bộ lọc JS và hậu kiểm. Đã kiểm chứng lớp tái ghi danh có `priorDates` + dòng `(absent, NULL)` với `mismatchedPackages = 0`. |
| 6 | **An toàn repo PUBLIC, DB & Workflow GitHub Actions** | **PASS** | `0` DB migration; quét regex trên toàn bộ diff `origin/develop..HEAD` cho `0` UUID thật, `0` PII/email thật (chỉ có email tổng hợp `teacher@example.test` trong unit test); `.github/workflows/sync-class-sessions-prod.yml` chỉ `workflow_dispatch`, mặc định `dry-run`, `permissions: contents: read`, shared concurrency `deploy-staging`/`deploy-production` với `cancel-in-progress: false`, bắt buộc `--allow-prod --confirm-prod "$CONFIRM_PROD"` khi `stage=prod` & `mode=apply`, không `actions/upload-artifact`, chỉ dùng 2 secret Cloudflare (`CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN`). |

---

## 2. Xác minh đóng toàn bộ lỗi Vòng 1 (`P0` / `P1` / `P2`)

| Mã lỗi | Mức độ | Trạng thái trên `8fa37ed9` | Bằng chứng mã nguồn & kiểm thử |
|---|---|---|---|
| **`P0-1`** | P0 (Blocker) | **CLOSED** | `sync-class-sessions.ts:499-514` (`assertBindLimit` kiểm tra `placeholders === count` và `<= 100`), `L525-543` (`queryRowsInIdChunks` gọi `assertBindLimit`), `L3093-3110` (live pre-`DELETE` guard dùng 2 bind params cố định + lọc JS cả `source_lesson_id` & `makeup_lesson_id`). Test `enforces D1 bind parity and <=100 cap on >70-row chunked trim/expand...` và `aborts live pre-DELETE guard when concurrent attendance_absence_shift references makeup_lesson_id or source_lesson_id` đều PASS. |
| **`P1-1`** | P1 (Major) | **CLOSED** | `sync-class-sessions.ts:3219-3226` (`COALESCE(attendance, '') = 'excused_shift'`) và `L2608-2620` (`markPastStatements` thêm guard `attendance_note IS NULL OR trim(attendance_note) = ''`). Test `preserves priorDates package totals with legacy (absent, NULL) rows...` xác nhận `enr-active-1 = 6`, `enr-active-2 = 4`, `mismatchedPackages = 0`. |
| **`P1-2`** | P1 (Major) | **CLOSED** | `sync-class-sessions.ts:360` (`newCompletedAt: number | null`), `L1977` & `L2448` (`endMs ?? null`), `L2889-2901` (rollback khôi phục `oldCompletedAt`). Test `sets completedAt to sessionEndMs (distinct from nowMs/asOfMs) or null when time is malformed, including expand-into-past and rollback` PASS. |
| **`P2-1`** | P2 (Minor) | **CLOSED** | `sync-class-sessions-prod.ts:359, 437, 457-466` thêm `explicitDbId`, `audit.syllabus.name`, `zoomAccountId`, `recordingPassword`, `recordingZoomMeetingUuid`, `applicableHolidays[].id`/`.name` vào `secrets`. Test `redacts Cloudflare credentials, D1 DB ID, syllabus.name, holiday name, and Zoom secrets in mocked --d1 error paths with --public-logs` PASS (cả lỗi 403 trước audit lẫn lỗi 400 lúc write). |
| **`P2-2`** | P2 (Minor) | **CLOSED** | `sync-class-sessions.ts:1732-1768, 2706-2709, 2845-2847` (`buildLessonInsertStatements` hỗ trợ `orIgnore = true` cho rollback). Test phát lại rollback SQL 2 lần liên tiếp trên 84 dòng bị xóa khớp `before.stateHash`. |
| **`P2-3`** | P2 (Minor) | **CLOSED** | `sync-class-sessions.ts:576-620` (`resolveRootAbsenceShiftOrigin` có chống vòng lặp `visited` + `classifyAbsenceMakeupBucket`), `L1534-1582`, `L1930-1937`, `L2497-2513`, `L3363-3368` (`MKP`). Test kiểm chứng đủ 4 nhánh `keep`, `trim`, `expand`, và fail-closed `mixed-ambiguous`. |
| **`P2-4`** | P2 (Minor) | **CLOSED** | `sync-class-sessions.test.ts` chuyển toàn bộ test dùng DB sang `createStrictD1LikeRunner` (`placeholders === argsCount && argsCount <= 100`) và bổ sung đủ 5 nhóm test mới (tổng `11/11` test PASS). |

*(Lưu ý vận hành repo PUBLIC đối với `.github/workflows/sync-class-sessions-prod.yml`: tương tự `restructure-class-syllabus-prod.yml`, giá trị `workflow_dispatch` inputs `class_id`/`class_name` và repository/environment `vars` vẫn hiển thị trong metadata GitHub Actions UI; `--public-logs` chỉ che stdout/stderr của CLI. Khi cần bảo mật tuyệt đối tên lớp thật, ưu tiên truyền `class_id` hoặc chạy CLI cục bộ.)*

---

## 3. Bằng chứng Chạy Kiểm chứng Độc lập (Tuần tự trên `8fa37ed9`)

Chạy độc lập và tuần tự từng lệnh tại `/data/projects/teacher-os-chore-sync-class-sessions-prod` (`HEAD = 8fa37ed93500fb7f8c0d157304c843073dfb4e92`):

| # | Lệnh thực thi | Exit | Kết quả thực tế |
|---|---|---|---|
| 1 | `pnpm exec biome check packages/db/src/audit/sync-class-sessions.ts packages/db/src/audit/sync-class-sessions.test.ts packages/db/scripts/sync-class-sessions-prod.ts scripts/ci-workflow.test.mjs` | `0` | `Checked 4 files in 138ms. No fixes applied.` (0 errors, 0 warnings) |
| 2 | `pnpm --filter @teacher-os/db check-types` | `0` | `tsc --noEmit` — 0 lỗi kiểu |
| 3 | `pnpm --filter @teacher-os/db test src/audit/sync-class-sessions.test.ts` | `0` | `Test Files 1 passed (1)`, `Tests 11 passed (11)`, `Duration 5.19s` |
| 4 | `node --test scripts/ci-workflow.test.mjs` | `0` | `tests 23`, `pass 23`, `fail 0`, `duration_ms 160.68ms` |

### Kiểm chứng tĩnh bổ sung trên toàn nhánh (`origin/develop..HEAD`)
- **Kiểm tra query & bind params:** rà soát toàn bộ `queryRows` và mệnh đề `IN (` trong `sync-class-sessions.ts` — mọi `queryRowsInIdChunks` đều chỉ có 1 `(${ph})` với `assertBindLimit`; mọi câu `INSERT`/`UPDATE`/`DELETE` đều qua `assertBindLimit`.
- **Quét PII/UUID trên `origin/develop..HEAD`:** 0 UUID thật, 0 tên lớp/học viên thật, 0 email thật (chỉ có email tổng hợp `teacher@example.test` trong test).
- **DB migration:** `0` file migration (`5 files changed` chỉ trong `.github/workflows/`, `packages/db/scripts/`, `packages/db/src/audit/`, `scripts/`).

---

## 4. Kết luận Quality Gate & Hạng mục chưa kiểm chứng

- **VERDICT: `PASS`** (**0 P0 · 0 P1 · 0 P2**).
- **Hành động của QA:** Không sửa code của dev; cập nhật báo cáo này và commit duy nhất `plans/261220-sync-class-sessions-prod/qa-gate.md` lên nhánh `chore/sync-class-sessions-prod` (chưa push, chưa mở PR) để Chief of Staff điều phối bước PR/Release tiếp theo.
- **Chưa kiểm chứng trong lượt này:** Chưa chạy `--d1 --d1-stage staging` / `prod` trực tiếp trên hạ tầng Cloudflare D1 thực (đã kiểm chứng đường `--d1` bằng `fetchImpl` mock và toàn bộ SQL qua `createStrictD1LikeRunner` cục bộ).
