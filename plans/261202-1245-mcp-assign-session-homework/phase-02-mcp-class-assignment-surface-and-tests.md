---
title: "Phase 2: MCP Class Session Assignment Surface & Integration Tests"
status: completed
priority: P1
effort: "4h"
dependencies: [1]
---

# Phase 2: MCP Class Session Assignment Surface & Integration Tests

## Goal

Cài đặt đầy đủ 4 MCP tools (`list_classes`, `list_class_sessions`, `list_class_assignments`, `assign_prompt_to_class_session`) và 1 MCP prompt (`assign_homework_to_session`) với TDD trên `apps/server`, nối lazy `mailer` + `runInBackground`, cập nhật scope `"classes:assign"` và phủ toàn diện integration tests + IDOR + D1 shim + TOCTOU.

## Files to Create / Modify

- Create: `apps/server/src/lib/mcp/class-assignment-tools.ts`
- Create: `apps/server/src/routes/mcp-class-assignments.test.ts`
- Modify: `apps/server/src/lib/mcp/helpers.ts`
- Modify: `apps/server/src/lib/mcp/server.ts`
- Modify: `apps/server/src/routes/mcp.ts`
- Modify: `apps/server/src/routes/mcp.test.ts`

## Tool Contracts (Locked Before TDD)
<!-- Updated: Red-Team #5, #8 -->

| Tool | Annotations (`readOnly/destructive/idempotent/openWorld`) | Exact `outputSchema` top-level & item keys |
|---|---|---|
| `list_classes` | `true / false / true / false` | `todayVN`, `timezone` (`"Asia/Ho_Chi_Minh"`), `classes: [{ id, name, level, type, status, mode, schedule, schedulingMode, startDate, sessionsTotal, activeStudentCount, hasAssignableSessions, classUrl }]` (`urls.classDetail`), `total`, `has_more`, `next_offset?` |
| `list_class_sessions` | `true / false / true / false` | `todayVN`, `timezone` (`"Asia/Ho_Chi_Minh"`), `classId`, `className`, `classStatus`, `activeStudentCount`, `assignabilityStatus`, `sessions: [{ date, sessionIndex (number \| null), weekday, time, durationMinutes, status, assignable, topic, curriculumTitle (string \| null), moduleTitle (string \| null), assignedCount }]`, `total`, `has_more`, `next_offset?`, `classUrl` (`urls.classDetail`) |
| `list_class_assignments` | `true / false / true / false` | `classId`, `className`, `assignments: [{ id, promptId, title, skill (string \| null), part (string \| null), sessionDate (string \| null), due, dueAt (string \| null), note, targetScope, assignedStudentCount, submittedCount, createdAt }]`, `total`, `has_more`, `next_offset?`, `classUrl` (`urls.classAssignments`) |
| `assign_prompt_to_class_session` | `false / false / false / true` | `id`, `classId`, `className`, `sessionDate`, `promptId`, `title`, `due`, `dueAt`, `targetScope` (`"class"`), `assignedStudentCount`, `notifiedStudentCount` (`enqueued.createdIds.length`), `warnings` (`string[]`), `classUrl` (`urls.classAssignments`) |

*(Ghi chú: 3 list tools đều bọc `shrinkPageToLimit` bảo vệ `CHARACTER_LIMIT = 25_000`; tất cả `inputSchema` dùng `z.object({...}).strict()` phẳng ở root, `due_time` kiểm `TIME_REGEX`; `assign_homework_to_session` prompt chỉ dùng `z.string().optional()` trong `argsSchema`.)*

## Tasks & Steps

### Task 2.1 — TDD Red: Viết test tích hợp MCP class-session assignment trước khi cài đặt
- **Goal:** Tạo bộ test failing trước (red phase) định nghĩa hợp đồng 23 tools, prompt `assign_homework_to_session` và toàn bộ kịch bản nghiệp vụ, bảo mật, lazy `mailer`, TOCTOU và D1.
- **Target files and symbols:** `apps/server/src/routes/mcp.test.ts`, `apps/server/src/routes/mcp-class-assignments.test.ts`.
- **Steps:**
  1. Trong `apps/server/src/routes/mcp.test.ts`, cập nhật assertion từ 19 tools sang chính xác 23 tools theo alphabet (thêm `assign_prompt_to_class_session`, `list_class_assignments`, `list_class_sessions`, `list_classes`), giữ assertion không có tool `delete`/`remove`, và thêm kiểm `client.getPrompt({ name: "assign_homework_to_session", ... })`.
  2. Tạo `apps/server/src/routes/mcp-class-assignments.test.ts` dùng `@modelcontextprotocol/client` (`StreamableHTTPClientTransport`) kiểm tra đầy đủ:
     - `list_classes`: default `status="active"` loại `paused`, `status="all"` gồm cả `paused`, search tiếng Việt NFC, pagination, `activeStudentCount` loại `invited`/`removed`/`demo-student:*`, `hasAssignableSessions`, xác nhận không trả `tuitionFee`/`notes`/`openingNote`/student PII, cô lập org-2.
     - `list_class_sessions`: `sessionIndex` khớp giáo trình (`curriculumTitle`, `moduleTitle`) và bỏ qua buổi `holiday`/`excused_shift`, hỗ trợ lớp manual (`class_session`), lọc `only_assignable` + `from_date`/`to_date`, kiểm đủ 6 trạng thái `assignabilityStatus` (`ok`, `class_paused`, `no_active_students`, `legacy_undated_class`, `no_persisted_sessions`, `roster_limit_exceeded`).
     - `list_class_assignments`: chỉ trả bài thường (`classStudyPackId IS NULL`), lọc theo `session_date`, đếm đúng `assignedStudentCount` & `submittedCount`, không lộ student IDs/names, cô lập org-2.
     - `assign_prompt_to_class_session`:
       - Happy path buổi tương lai và buổi quá khứ (với `due >= todayVN`), kiểm DB `class_assignment` (`targetScope="class"`, `sessionDate`), `class_assignment_target`, `notification_record` (`assignment_published`), `mailer.send` qua `runInBackground` mang link `studentOrigin`, và `GET /api/student/classes/:classId/sessions/:date` thấy bài mới.
       - Cảnh báo `warnings` khi giao cùng đề ở buổi khác trong cùng lớp, và `allow_duplicate: true` cho phép giao lại cùng buổi kèm warning.
       - Guard & negative cases: cross-org `class_id`/`prompt_id`, TA PAT bị HTTP 403 `forbidden_membership`, lớp `paused` (gồm cả TOCTOU race), buổi `holiday`/`cancelled`/holiday-shifted/không tồn tại/lỗi lịch (gồm cả TOCTOU race), prompt `draft` kèm `editUrl`, `due`/`due_time` quá khứ hoặc sai `TIME_REGEX`, `0` active students (`NO_ACTIVE_STUDENTS`), `101` active students (`ROSTER_LIMIT_EXCEEDED`), trùng mặc định (`DUPLICATE_SESSION_ASSIGNMENT`, gồm cả concurrent double-call race và không chặn trùng với Study Pack `classStudyPackId IS NOT NULL`), chạm trần 200 bài/lớp, spy `get mailer()` không bị đọc ở read tools hay write lỗi, và D1 shim adapter test (`drizzle-orm/d1` bọc `BEGIN`/`COMMIT`/`ROLLBACK` trong `makeD1Shim.batch`). <!-- Updated: Red-Team #1, #2, #3, #7, #8 -->
- **Success criteria:** Test chạy và fail vì 4 tools và 1 prompt chưa được đăng ký.
- **Verify:** `pnpm --filter server exec vitest run src/routes/mcp.test.ts src/routes/mcp-class-assignments.test.ts` exits non-zero (assertion failure; passing test is a failure).

### Task 2.2 — Cập nhật `helpers.ts` và `routes/mcp.ts` (lazy `mailer` + notification deps + scope)
- **Goal:** Bổ sung URL lớp học, truyền notification deps qua lazy getter của `mailer` và cập nhật scope `"classes:assign"`.
- **Target files and symbols:** `apps/server/src/lib/mcp/helpers.ts` (`TeacherMcpDeps`, `TeacherMcpUrls`, `buildTeacherUrls`), `apps/server/src/routes/mcp.ts` (`mcpRoutes`, `scopes`).
- **Steps:**
  1. Trong `helpers.ts`, mở rộng `TeacherMcpDeps` thêm `mailer?: Mailer`, `studentOrigin?: string`, `runInBackground?: (promise: Promise<unknown>) => void`, `notificationRetryDelaysMs?: number[]`, `notificationSendIntervalMs?: number`; mở rộng `TeacherMcpUrls` & `buildTeacherUrls` thêm `classDetail` và `classAssignments` (`.../classes/<id>?tab=assignments`).
  2. Trong `routes/mcp.ts`, mở rộng kiểu `deps` của `mcpRoutes` thêm các field notification tùy chọn; truyền object vào `buildTeacherMcpServer` sử dụng **getter `get mailer() { return deps.mailer; }`** (tuyệt đối không destructure hay đọc sớm `deps.mailer`); cập nhật `scopes` thành `["assignments:write", "vocab:write", "classes:assign"]`.
- **Success criteria:** Typecheck sạch và `deps.mailer` chỉ được đánh giá khi gửi thông báo sau write.
- **Verify:** `no verification needed` (kiểm đồng thời sau Task 2.3).

### Task 2.3 — Tạo `class-assignment-tools.ts` và đấu nối `server.ts`
- **Goal:** Đăng ký 4 tools và 1 prompt vào `McpServer`, chuyển toàn bộ `mcp.test.ts` và `mcp-class-assignments.test.ts` sang xanh.
- **Target files and symbols:** `apps/server/src/lib/mcp/class-assignment-tools.ts` (`registerClassAssignmentMcpSurface`), `apps/server/src/lib/mcp/server.ts` (`buildTeacherMcpServer`).
- **Steps:**
  1. Tạo `class-assignment-tools.ts` dùng `* as z from "zod/v4"` với schema phẳng `.strict()` (`due_time` kiểm `TIME_REGEX`), đăng ký prompt `assign_homework_to_session` (toàn bộ `argsSchema` là `z.string()`) và 4 tools (`list_classes`, `list_class_sessions`, `list_class_assignments`, `assign_prompt_to_class_session`) khớp bảng Tool Contracts. <!-- Updated: Red-Team #5, #8 -->
  2. Trong `assign_prompt_to_class_session`, ghi rõ mô tả cảnh báo giao cho cả lớp + gửi thông báo in-app & email ngay lập tức + không hoàn tác qua MCP; gọi `createClassAssignment` với `mode: "whole_class"`, `requireActiveClass: true`, `rejectDuplicateOnSession: !allow_duplicate`, và `getNotificationDeps: () => notificationDepsFrom(deps)` (chỉ đánh giá sau khi ghi DB thành công); đính kèm `urls.editPrompt(prompt_id)` khi `PROMPT_NOT_READY` và `urls.classDetail(class_id)` khi `CLASS_PAUSED` / `NO_ACTIVE_STUDENTS` / `ROSTER_LIMIT_EXCEEDED`. <!-- Updated: Red-Team #1 -->
  3. Cập nhật `server.ts` import và gọi `registerClassAssignmentMcpSurface(server, principal, deps, urls)`.
- **Success criteria:** Toàn bộ test MCP assignment, MCP vocab, MCP class-assignments, HTTP class assignments và student session detail đều pass 100%.
- **Verify:** `pnpm --filter server check-types && pnpm --filter server exec vitest run src/routes/mcp.test.ts src/routes/mcp-vocab.test.ts src/routes/mcp-class-assignments.test.ts src/routes/class-assignment-targets.test.ts src/routes/student-session-detail.test.ts` exits 0.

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
