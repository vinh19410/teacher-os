---
phase: 1
title: "Phase 1: Schema, Migration 0112 & TDD Tests"
status: done
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Schema, Migration 0112 & TDD Tests

## Goal
Bổ sung 2 non-unique index `class_assignment_due_at_idx` và `class_assignment_due_idx` theo quy trình TDD nghiêm ngặt (viết test đỏ trước, sinh migration `0112` thuần cộng thêm — nâng từ `0111` sau khi `#1138` merge `0111` trên `develop` — kiểm chứng `EXPLAIN QUERY PLAN` và `/readyz`), đồng thời bổ sung test hồi quy khoá kín các góc cạnh `sendIntervalMs` của hạng mục 1 mà không chạm vào production code đã ship ở `#1110`.

## Files to Create / Modify
- Create: `packages/db/src/schema/class-assignment.test.ts`
- Modify: `packages/db/src/schema/class-assignment.ts`
- Create (generated): `packages/db/src/migrations/0112_class_assignment_due_indexes.sql`
- Create (generated): `packages/db/src/migrations/meta/0112_snapshot.json`
- Modify (generated): `packages/db/src/migrations/meta/_journal.json`
- Modify: `apps/server/src/readiness.test.ts`
- Modify: `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`
- Modify: `apps/server/src/routes/notification-logs.test.ts`

## Tasks & Steps

### Task 1.1 — Viết TDD Red tests cho migration `0111`, `/readyz`, và `EXPLAIN QUERY PLAN`
- **Goal:** Tạo bộ test đỏ kiểm chứng trước khi sửa schema/migration để bảo đảm mọi test đều thất bại đúng lý do khi chưa có `0111`.
- **Target files and symbols:**
  - `packages/db/src/schema/class-assignment.test.ts` (file test mới, theo khuôn mẫu `packages/db/src/schema/lesson.test.ts`)
  - `apps/server/src/readiness.test.ts` (`describe("/readyz")`, `PROBE_QUERY` test ở dòng 78-95 và nhóm `DROP INDEX` test ở dòng 122-137)
  - `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts` (`describe("runDailyDeadlineReminderCron")`)
- **Steps:**
  1. Tạo `packages/db/src/schema/class-assignment.test.ts` với 3 test:
     - Test 1 (`rehearses forward-only additive migration 0111 without table rebuild, preserves existing rows, and creates non-unique due_at and due indexes`): đọc `MIGRATIONS_DIR`, lọc `pre0111` (`f < "0111_"`), tìm `file0111` (`f.startsWith("0111_")`), assert mảng `statements` bằng đúng 2 câu `CREATE INDEX \`class_assignment_due_at_idx\` ON \`class_assignment\` (\`due_at\`);` và `CREATE INDEX \`class_assignment_due_idx\` ON \`class_assignment\` (\`due\`);`, assert không chứa `CREATE TABLE|DROP|ALTER TABLE`. Chạy các migration `pre0111` trên `:memory:`, seed `organization`, `class`, `assignment_prompt`, 4 dòng `class_assignment` (2 dòng trùng `due` + `due_at`, 1 dòng `due_at = null`, 1 dòng khác ngày), áp `statements` của `0111`, kiểm tra toàn bộ 4 dòng giữ nguyên, kiểm tra `sqlite_master`, `PRAGMA index_info`, `PRAGMA index_list` (`unique = 0`), và chèn thêm dòng trùng `due` + `due_at` lẫn dòng `due_at = null` trùng `due` thành công.
     - Test 2 (`uses class_assignment_due_at_idx and class_assignment_due_idx via MULTI-INDEX OR without full table scan`): migrate toàn bộ `:memory:` DB, chạy `EXPLAIN QUERY PLAN` (KHÔNG `ANALYZE`) cho truy vấn `OR` của cron và cả 2 truy vấn đơn lẻ `WHERE due = ?` / `WHERE due_at >= ? AND due_at < ?`, assert dùng đúng index và không có `SCAN class_assignment`.
     - Test 3 (`keeps index-backed plan after ANALYZE on multi-day dataset`): seed tối thiểu 40 dòng `class_assignment` trải trên 30 ngày khác nhau (gồm cả `due_at != null` lẫn `due_at = null`), chạy `ANALYZE`, assert `EXPLAIN QUERY PLAN` của truy vấn `OR` vẫn dùng `MULTI-INDEX OR` với **cả** `class_assignment_due_at_idx` lẫn `class_assignment_due_idx` và không có `SCAN class_assignment`.
  2. Trong `apps/server/src/readiness.test.ts`, bổ sung `expect(names).toContain("class_assignment_due_at_idx")` và `expect(names).toContain("class_assignment_due_idx")` vào test `PROBE_QUERY`, rồi thêm 2 test `DROP INDEX class_assignment_due_at_idx` và `DROP INDEX class_assignment_due_idx` khẳng định `/readyz` trả `503` với `'{"ok":false}'`.
  3. Trong `apps/server/src/lib/notifications/daily-deadline-reminder.test.ts`, import thêm `InValue` từ `@libsql/client`, mở một `:memory:` client riêng cho test này (migrate đầy đủ, tách khỏi `client` dùng chung để tránh ảnh hưởng `sqlite_stat1`), seed 1 org/lớp/học viên/enrollment/prompt cùng 2 bài tập hạn hôm nay (`dueAt` + `dueAt: null`) và 1 bài tập khác ngày; tạo `loggedDb` qua `drizzle(localClient, { schema, logger: { logQuery } })` bắt đúng câu SQL có `^\s*select\b` và `\bfrom\s+["'\`]?class_assignment_target(?=["'\`]|\s|$)` (KHÔNG bắt `class_assignment` vì `daily-deadline-reminder.ts:128` query `.from(classAssignmentTarget)`; KHÔNG chạy `ANALYZE` trên fixture nhỏ). Gọi `runDailyDeadlineReminderCron`, assert `captured.length === 1`, chạy `EXPLAIN QUERY PLAN`, assert có `MULTI-INDEX OR`, `SEARCH class_assignment USING INDEX class_assignment_due_at_idx`, `SEARCH class_assignment USING INDEX class_assignment_due_idx`, và không có `\bSCAN (class_assignment|class_assignment_target|enrollment)\b`.
- **Success criteria:** Cả 3 file test đều tồn tại và fail ở trạng thái TDD Red trước khi sửa schema.
- **Verify (TDD Red — pass condition là FAIL):**
  - `pnpm --filter @teacher-os/db test src/schema/class-assignment.test.ts` **exits non-zero** vì chưa có migration `0111` (passing test lúc này là lỗi).
  - `pnpm --filter server test src/readiness.test.ts src/lib/notifications/daily-deadline-reminder.test.ts` **exits non-zero** vì chưa có 2 index mới trên schema/migration (passing test lúc này là lỗi).

### Task 1.2 — Thêm 2 index vào `classAssignment` và sinh migration `0111` (TDD Green)
- **Goal:** Khai báo `class_assignment_due_at_idx` và `class_assignment_due_idx` trong Drizzle schema, sinh migration `0111` sạch và đưa toàn bộ test Task 1.1 sang xanh.
- **Target files and symbols:**
  - `packages/db/src/schema/class-assignment.ts` (`classAssignment`, mảng index tại dòng 47-60)
  - `packages/db/src/migrations/0111_class_assignment_due_indexes.sql` (+ `meta/0111_snapshot.json`, `meta/_journal.json`)
- **Steps:**
  1. Trong `packages/db/src/schema/class-assignment.ts`, thêm 2 dòng vào cuối mảng index của `classAssignment`:
     - `index("class_assignment_due_at_idx").on(table.dueAt),`
     - `index("class_assignment_due_idx").on(table.due),`
  2. Chạy `pnpm --filter @teacher-os/db db:generate --name class_assignment_due_indexes` (không truyền `--` thừa với pnpm 10).
  3. Đọc trực tiếp file SQL vừa sinh (`packages/db/src/migrations/0111_class_assignment_due_indexes.sql`) và kiểm tra chỉ có đúng 2 lệnh `CREATE INDEX` trên `class_assignment`, không có DDL lạ ở bảng khác.
- **Success criteria:** Migration `0111` thuần cộng thêm được sinh sạch và toàn bộ test trong Task 1.1 chuyển sang pass.
- **Verify:**
  - `pnpm --filter @teacher-os/db test src/schema/class-assignment.test.ts` exits `0` và báo all tests passed.
  - `pnpm --filter server test src/readiness.test.ts src/lib/notifications/daily-deadline-reminder.test.ts` exits `0` và báo all tests passed.

### Task 1.3 — Bổ sung test hồi quy cho Item 1 (`sendIntervalMs` bulk resend)
- **Goal:** Khoá các trường hợp cạnh chưa có test cho `#1110` (`POST /resend-failed` chỉ khớp 1 dòng với `runInBackground`, và `buildApp` truyền `AppDeps.notificationSendIntervalMs` qua `kernelRoutes`) mà không sửa `apps/server/src/routes/notification-logs.ts`.
- **Target files and symbols:**
  - `apps/server/src/routes/notification-logs.test.ts` (`describe("POST /api/notification-logs resend (#464)")`, dòng 1344 trở đi; sử dụng `buildApp` đã import ở dòng 17)
- **Steps:**
  1. Thêm test 1: seed 1 bản ghi `failed` khớp từ khoá riêng (ví dụ `q: "single-bulk-pace"`), spy `setTimeout`, gọi `POST /resend-failed` trên `buildResendApp({ mailer, runInBackground })`, await `bgJobs`, assert `requeued === 1`, `sentCalls.length === 1`, `sleepDelays` là `[]`.
  2. Thêm test 2: seed `schema.user` + `schema.membership` (`orgId: "org-1"`, `role: "owner"`) một lần và seed riêng 2 lô 3 bản ghi `failed` thuộc `eventGroup: "tuition"` với `q` phân biệt (hoặc dùng `{ event: "tuition" }` với lô thứ 2 seed sau khi lô 1 gửi xong để loại trừ `nt-failed-1` nhóm `class_invite` từ `beforeEach`). Khởi tạo `buildApp` truyền đủ `getDb: () => resendDb`, `corsOrigin: ["http://localhost:8001"]`, `authHandler: () => new Response("unused", { status: 404 })`, `mailer`, `notificationRetryDelaysMs: [0, 0]`, `getSessionUser: async () => ({ userId: "t-buildapp", userName: "Cô Test", role: "teacher" as const })`, `runInBackground`, và kiểm tra 2 lượt gọi `POST /api/notification-logs/resend-failed` với header `Origin: http://localhost:8001`, `Content-Type: application/json`, body `{"event":"tuition"}`: (a) không truyền `notificationSendIntervalMs` -> `sleepDelays` bằng `[550, 550]`, và (b) truyền `notificationSendIntervalMs: 0` -> `sleepDelays` bằng `[]`.
- **Success criteria:** Cả 2 test mới phản ánh chính xác hành vi thật qua `buildApp` và `notificationLogRoutes` mà không đụng code production.
- **Verify:**
  - `pnpm --filter server test src/routes/notification-logs.test.ts` exits `0` và báo all tests passed.

## Verification
- `pnpm --filter @teacher-os/db test src/schema/class-assignment.test.ts` exits `0`.
- `pnpm --filter server test src/readiness.test.ts src/lib/notifications/daily-deadline-reminder.test.ts src/routes/notification-logs.test.ts` exits `0`.
- Sau khi hoàn tất Phase 1, chạy `ak plan phase close <plan-id> 1` và gọi `kongming` kiểm tra kết quả thực thi trước khi sang Phase 2.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
