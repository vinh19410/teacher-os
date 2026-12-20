# Báo cáo Quality Gate QA (Final Verify — Luồng B) — Đồng bộ buổi học thực tế theo giáo trình mới

- **Người đánh giá:** Quinn / Trang (Test Architect — BMAD Method)
- **Ngày đánh giá:** `2026-12-20`
- **Worktree & Nhánh:** `/data/projects/teacher-os-feat-sync-class-sessions-syllabus` (`feat/sync-class-sessions-syllabus`)
- **Commit kiểm định:** `7ce0c881` (dải đối chiếu `0f775e87..7ce0c881`)
  - `06c88ef2` — `feat(api): add pure curriculum session sync planner and contracts`
  - `064a881d` — `feat(server): add atomic curriculum session sync endpoints and D1 CAS batch`
  - `f1af5b0e` — `feat(web): add curriculum session sync preview modal, banners, and template switching`
  - `f6b85edc` — `fix(api,server,web): resolve Wave 2A static QA findings for session sync`
  - `7ce0c881` — `test(e2e): add targeted Playwright spec for ongoing class session sync`
- **Quyết định Quality Gate:** **`PASS`** (**`0 P0 · 0 P1 · 0 P2`** còn mở)

---

## 1. Kiểm định ràng buộc Repo PUBLIC & DB Migration (`0f775e87..7ce0c881`)

| Kiểm tra | Kết quả | Trạng thái |
|---|---|:---:|
| `git diff --name-only 0f775e87..HEAD -- packages/db/` | Rỗng (**0 file**, **0 DB migration**) | **PASS** |
| Quét regex UUID trên toàn bộ diff `0f775e87..HEAD` | **0 UUID thật** | **PASS** |
| Quét regex email / tên miền thật / PII trên toàn bộ diff `0f775e87..HEAD` | **0 PII thật** (chỉ có dữ liệu giả lập trung tính trong fixture test: email miền giả lập `.local`, tên lớp/học viên giả lập `E2E Sync...`, `Học viên Luồng 1/2/Guardrail`, tên lớp mẫu unit test) | **PASS** |
| Mã nguồn dev không bị chỉnh sửa bởi QA | Chỉ xóa file nháp `qa-wave2a-review.md` và thêm báo cáo `qa-gate.md` | **PASS** |
| Cổng `8100..8105` | Trống (`PORTS_CLEAN`) trước lệnh #9, giữa lệnh #9 và #10, và sau lệnh #10 | **PASS** |

---

## 2. Đối chiếu đóng `13/13` phát hiện từ `qa-wave2a-review.md` (commit `f6b85edc`)

Tất cả **`2 P0 · 4 P1 · 7 P2`** phát hiện tại vòng Static QA Wave 2A đã được sửa đúng gốc và khóa bằng test hồi quy chạy pass trực tiếp:

| Mã | Mức | File & bằng chứng sửa trên `f6b85edc` | Test hồi quy bổ sung (đã pass) | Trạng thái |
|---|:---:|---|---|:---:|
| **`P0-1`** | P0 | `apps/server/src/lib/curriculum-session-sync-service.ts:1217` đổi sang `NOT (${lesson.status} = 'absent' AND COALESCE(${lesson.attendance}, '') = 'excused_shift')` — khớp 100% JS `isCountsTowardPackage` trên dòng legacy `(absent, NULL)`. | `apps/server/src/sync-class-sessions.test.ts` (`P0-1: counts legacy (absent, NULL) rows...`) | **ĐÃ ĐÓNG** |
| **`P0-2`** | P0 | `packages/api/src/curriculum-session-sync.ts:453-510` tách `classifyGroupPersonalMakeupDates` (Kuhn maximum bipartite matching ưu tiên `makeupDate` sớm nhất), dùng chung tại `planCurriculumSessionSync` (`:664`) và `computeSessionSyncDrift` (`:1477`). | `packages/api/src/curriculum-session-sync.test.ts` (`P0-2`) & `apps/server/src/sync-class-sessions.test.ts` (`P0-2`) | **ĐÃ ĐÓNG** |
| **`P1-1`** | P1 | `apps/web/src/lib/repos/curriculum-session-sync.ts:70-92` thêm `filterActiveClassAbsenceShifts`; `apps/web/src/routes/_auth/classes/$classId.tsx:803, 855` truyền `absenceShifts={data.absenceShifts}` vào `CurriculumManagementSection` & `ClassSessionsManageModal`; cả hai truyền `absenceShifts: activeAbsenceShifts` vào `computeSessionSyncDrift`. | `apps/web/src/routes/_auth/classes/$classId.test.tsx` (`P1-1`) | **ĐÃ ĐÓNG** |
| **`P1-2`** | P1 | `apps/server/src/lib/curriculum-session-sync-service.ts:423-430` (`loadSyncState`), `:827` (`Stmt 0b`), `:907` (`Stmt 0c-4`) bổ sung `INNER JOIN enrollment` lọc `org_id = orgId AND status = 'active'`; giữ nguyên `NOT EXISTS` FK guard ở `Group 3`. | `apps/server/src/sync-class-sessions.test.ts` (`P1-2`) | **ĐÃ ĐÓNG** |
| **`P1-3`** | P1 | `apps/web/src/components/modals/session-sync-preview-panel.tsx:39-96` tách `mapSessionSyncHttpError` (nhánh `default` trả `undefined`), giữ fallback Preview ở `formatSessionSyncErrorMessage`; `sync-class-sessions-modal.tsx:161-164` & `sync-curriculum-modal.tsx:460-463` chỉ gọi `setError` khi `mapped !== undefined`, bảo toàn `GENERIC_FAILURE_MESSAGE` và khôi phục fallback `syncCurriculumErrorMessage`. | `sync-class-sessions-modal.test.tsx` (`P1-3`) & `sync-curriculum-modal.test.tsx` (`P1-3 & P2-3`) | **ĐÃ ĐÓNG** |
| **`P1-4`** | P1 | `apps/web/src/components/modals/sync-curriculum-modal.tsx:321-323` đặt `previewTargetTemplateId = isReplaceMode ? templateId || undefined : undefined`; xử lý `CURRICULUM_SOURCE_TEMPLATE_MISSING` tại cả Preview (`:281-296`), Apply `#700` (`:382-389`), Apply kèm buổi (`:445-459`) → chuyển `sourceMode = "replace"`, `pickDefaultReplacementId()`, gọi `void refresh()`. | `sync-curriculum-modal.test.tsx` (`P1-4`) | **ĐÃ ĐÓNG** |
| **`P2-1`** | P2 | `apps/web/src/lib/mock-data.ts:71`, `apps/web/src/lib/class-sessions.ts:67`, `apps/web/src/lib/repos/lessons.ts:69` giữ `enrollmentId`; `apps/web/src/lib/repos/curriculum-session-sync.ts:38-67` tách `filterActiveClassLessons` lọc theo `activeEnrollmentIds` / `nonActiveEnrollmentIds`, dùng chung tại `CurriculumManagementSection`, `ClassSessionsManageModal`, `SyncCurriculumModal`. | `apps/web/src/routes/_auth/classes/$classId.test.tsx` (`P2-1`) | **ĐÃ ĐÓNG** |
| **`P2-2`** | P2 | `apps/web/src/components/modals/session-sync-preview-panel.tsx:223-254, 514-525` tách rạch ròi các bộ đếm không giao nhau (`keptCompletedCount` trừ `markDoneDateSet` & `pastKeptUpcomingDateSet`; thêm dòng `"Quá khứ giữ Sắp tới (được bảo vệ)"` với `pastKeptUpcomingCount`). | `sync-class-sessions-modal.test.tsx` (`P2-2`) | **ĐÃ ĐÓNG** |
| **`P2-3`** | P2 | `apps/web/src/components/modals/sync-curriculum-modal.tsx:396-403` thêm `|| previewData.preview.isNoOp` vào `confirmWithSessionsDisabled`; dòng `678` & `716` chỉ render `<SyncBullets>` khi `!effectiveSyncSessions`. | `sync-curriculum-modal.test.tsx` (`P1-3 & P2-3`) | **ĐÃ ĐÓNG** |
| **`P2-4`** | P2 | `packages/api/src/curriculum-session-sync.ts:197, 587` dùng `SyllabusLessonStatus` giữ `lesson.currentStatus` cho nhánh `isZeroLessonClass`; `curriculum-session-sync-service.ts:944-946` map về `"done" | "upcoming"` khi `!plan.isZeroLessonClass`. | `packages/api/src/curriculum-session-sync.test.ts` (`P2-4`) & `apps/server/src/sync-class-sessions.test.ts` (`P2-4`) | **ĐÃ ĐÓNG** |
| **`P2-5`** | P2 | `apps/web/src/components/class-detail/class-sessions-manage-modal.tsx:77, 175-179, 298-312` bổ sung `syncReasonId = useId()`, `ctaDisabledReason`, `<p id={syncReasonId}>` và `aria-describedby` trên nút CTA. | `apps/web/src/routes/_auth/classes/$classId.test.tsx` (`P2-5`) | **ĐÃ ĐÓNG** |
| **`P2-6`** | P2 | `apps/server/src/lib/curriculum-session-sync-service.ts:804-806, 827` thêm đếm `recording_status = 'pending'` vào `Stmt 0b` (tổng 35 binds `<= 100`); cập nhật comment `:897` thành `<= 87` (khớp `5 × 15 + 12 = 87 <= 100`); `session-sync-preview-panel.tsx:604` cập nhật copy `sync-preview-zoom-warning`. | `apps/server/src/sync-class-sessions.test.ts` (`P2-6`) | **ĐÃ ĐÓNG** |
| **`P2-7`** | P2 | `packages/api/src/curriculum-session-sync.ts:713-741, 1511` cho ngày bù cá nhân quá khứ (`groupPersonalMakeupDates`, `endMs <= nowMs`, chưa điểm danh) tham gia `pastUpcomingSessions`/`pastCompletions` và `computeSessionSyncDrift.pastUpcomingCount` mà không cộng vào `teachingBuckets`. | `packages/api/src/curriculum-session-sync.test.ts` (`P2-7`) | **ĐÃ ĐÓNG** |

---

## 3. Review độc lập `apps/e2e/specs/class-sync-sessions-syllabus.spec.ts` (`7ce0c881`) đối chiếu `AC-18..AC-20`

- **`AC-18` (Luồng 1 — Grow + 2 buổi quá khứ + kỳ nghỉ lễ + bất biến hóa đơn):** Đạt đầy đủ. Gỡ giáo trình + nhập template dài hơn (`3 → 5`), gài `Bài 3 Mới = current`, xác minh banner lệch, Preview, đánh dấu 2 buổi quá khứ (`attendance: null`), né kỳ nghỉ lễ `d4` dời sang `d5/d6`, xác minh StatCard `2/5` & `40%`, tab buổi học 6 dòng, tab học viên `3/5`, modal `"Quản lý buổi"` không còn `Đang học`, và DB snapshot (`sessionsTotal = 5`, `package.total = 5`, `invoiceAfter === invoiceBefore`).
- **`AC-19` (Luồng 2 — Đổi template ngắn hơn khi gốc còn tồn tại + bật Checkbox 1):** Đạt đầy đủ (kết hợp regression `#700` tại lệnh #9 `class-sync-curriculum.spec.ts`). Xác minh `"Đồng bộ lại"` disabled khi synced, `"Đổi template"` enabled, nhãn `(Template gốc)`, Checkbox 1 mặc định TẮT + copy `#700`, bật Checkbox 1 → Checkbox 2 tự bật → Preview cắt 2 buổi (`-2 buổi`), nút `"Xác nhận cắt buổi & đồng bộ"`, xác minh UI & DB snapshot (`sessionsTotal = 3`, `package.total = 3`, `sourceTemplateId` mới, `syllabus_lesson.status`).
- **`AC-20` (Guardrails + Escape stack + Reflow 4 viewport Light/Dark):** Đạt đầy đủ. Chặn cắt buổi có `class_assignment` với đúng `formatViDate(d4)` & khóa nút xác nhận; chặn cắt `< protectedTeachingCount` với đúng `d1, d2` & khóa nút xác nhận; xác minh DB không đổi; quét `assertNoHorizontalOverflow` cả `document`, `[role="dialog"]`, overlay và `.overflow-y-auto` trên `1440×900`, `768×1024`, `375×812`, `320×812` × Light/Dark cho cả Tab Giáo trình lẫn `SyncClassSessionsModal`; xác minh Escape stack sibling dialog (`ClassSessionsManageModal` → `SyncClassSessionsModal`) + reflow `320×812` Light/Dark.
- **An toàn dữ liệu E2E:** 100% dữ liệu tự sinh theo timestamp (`signUpViaApi`, `E2E Sync...`, `Học viên Luồng 1/2/Guardrail`), `CAPTURE_POT` mặc định tắt (khi bật chỉ ghi vào `/tmp/sync-class-sessions-e2e-pot`, không ghi vào repo).

---

## 4. Bằng chứng thực thi `10/10` lệnh kiểm chứng tuần tự

Toàn bộ lệnh chạy **tuần tự từng lệnh một** tại `/data/projects/teacher-os-feat-sync-class-sessions-syllabus`:

| # | Lệnh kiểm chứng | Exit | Kết quả thực tế |
|---:|---|:---:|---|
| 1 | `pnpm exec biome check $(git diff --name-only 0f775e87..HEAD -- '*.ts' '*.tsx')` | `0` | `Checked 28 files in 415ms. No fixes applied.` |
| 2 | `pnpm --filter @teacher-os/api check-types` | `0` | `tsc -b` sạch lỗi |
| 3 | `pnpm --filter @teacher-os/api test src/curriculum-session-sync.test.ts src/sync-class-sessions-contracts.test.ts` | `0` | **2/2 file, 23/23 test pass** (`1.59s`): `curriculum-session-sync.test.ts` (19 tests, 77ms), `sync-class-sessions-contracts.test.ts` (4 tests, 21ms) |
| 4 | `pnpm --filter server check-types` | `0` | `tsc -b` sạch lỗi |
| 5 | `pnpm --filter server test src/sync-class-sessions.test.ts src/sync-curriculum.test.ts src/class-status.test.ts src/duplicate-syllabus.test.ts` | `0` | **4/4 file, 51/51 test pass** (`19.75s` / wall `22s`): `sync-class-sessions.test.ts` (15), `sync-curriculum.test.ts` (11), `class-status.test.ts` (15), `duplicate-syllabus.test.ts` (10) |
| 6 | `pnpm --filter web check-types` | `0` | `tsc --noEmit` sạch lỗi (`54s`) |
| 7 | `pnpm --filter web test src/lib/repos/kernel.test.ts src/lib/repos/lessons.test.ts src/components/modals/sync-curriculum-modal.test.tsx src/components/modals/sync-class-sessions-modal.test.tsx 'src/routes/_auth/classes/$classId.test.tsx'` | `0` | **5/5 file, 167/167 test pass** (`16.85s` / wall `19s`): `lessons.test.ts` (5), `kernel.test.ts` (76), `sync-class-sessions-modal.test.tsx` (6), `sync-curriculum-modal.test.tsx` (19), `$classId.test.tsx` (61) |
| 8 | `pnpm --filter e2e run check-types` | `0` | `tsc --noEmit` sạch lỗi (`36s`) |
| 9 | `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e class-sync-curriculum.spec.ts` | `0` | **3/3 test `#700` pass** (`51.0s` / wall `53s`): test #1 (7.9s), test #2 (2.4s), test #3 (2.6s) |
| 10 | `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e class-sync-sessions-syllabus.spec.ts` | `0` | **3/3 test `AC-18..AC-20` pass** (`50.3s` / wall `52s`): `AC-18` (5.0s), `AC-19` (2.9s), `AC-20` (6.9s) |

**Kiểm tra cổng mạng `8100..8105` (`ss -tlnp`):**
- Trước lệnh #9: `PORTS_CLEAN`
- Giữa lệnh #9 và #10: `PORTS_CLEAN`
- Sau lệnh #10: `PORTS_CLEAN`

---

## 5. Phạm vi giữ chưa kiểm chứng & Quyết định cuối

- **Không chạy full E2E suite ở local** theo ràng buộc tiết kiệm RAM VPS (đã chạy đầy đủ 2 spec E2E lẻ đại diện toàn bộ `#700` regression và `AC-18..AC-20`).
- **Không bật `CAPTURE_POT=1`** trong lần chạy xác minh này (không phát sinh ảnh tạm; kiểm tra tràn ngang DOM ở cả 4 viewport `1440×900`, `768×1024`, `375×812`, `320×812` Light/Dark đã chạy và pass trong `AC-20`).
- **Chưa push và chưa mở PR** (theo đúng phạm vi task).

**Quyết định Quality Gate Luồng B (`7ce0c881`): `PASS`** (`0 P0 · 0 P1 · 0 P2`). Đã xóa file nháp `plans/261220-sync-class-sessions-syllabus/qa-wave2a-review.md` và commit báo cáo này trên nhánh `feat/sync-class-sessions-syllabus`. Đủ điều kiện bàn giao sang bước push / PR & Release.
