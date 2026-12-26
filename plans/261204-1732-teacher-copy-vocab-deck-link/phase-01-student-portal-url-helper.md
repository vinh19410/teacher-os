# Phase 1 — Student Portal URL Helper (TDD)

## Goal
Xây dựng helper thuần `apps/web/src/lib/student-portal-url.ts` chuẩn hoá origin cổng học viên và tạo deep-link `/student/practice/vocabulary/<deckId>` an toàn, kèm unit test TDD đầy đủ.

## Files to Create or Modify
- `apps/web/src/lib/student-portal-url.test.ts` (create)
- `apps/web/src/lib/student-portal-url.ts` (create)

## Tasks & Steps

### Task 1.1 — Red phase: viết unit test cho `resolveStudentPortalOrigin` và `buildStudentVocabDeckUrl`
- **Goal:** Có bộ test fail trước khi triển khai helper, phủ đầy đủ origin hợp lệ, origin độc hại/lỗi, và `deckId` biên.
- **Target files and symbols:** `apps/web/src/lib/student-portal-url.test.ts` (imports `DEFAULT_STUDENT_PORTAL_ORIGIN`, `resolveStudentPortalOrigin`, `buildStudentVocabDeckUrl` from `./student-portal-url`).
- **Steps:**
  1. Kiểm tra `DEFAULT_STUDENT_PORTAL_ORIGIN` bằng `"https://lms.msmy.io.vn"`.
  2. Kiểm tra `resolveStudentPortalOrigin` với origin sạch (`https://lms.msmy.io.vn`, `https://lms.msmy.io.vn/`, `https://lms.staging.teacheros.io.vn`, `http://localhost:8001`) trả về `origin` không có dấu `/` cuối.
  3. Kiểm tra `resolveStudentPortalOrigin` fallback về `DEFAULT_STUDENT_PORTAL_ORIGIN` với: `""`, `"   "`, `"null"`, `"/teacher"`, `"file:///tmp"`, `"javascript:alert(1)"`, `"https://user:pass@lms.msmy.io.vn"`, control chars (`\n`, `\r\n`, `\0`), khoảng trắng giữa URL, backslash `\\`, path `/teacher`, dot-segments `/.`, `/..`, `/%2e%2e`, query `?x=1` / `?`, hash `#top`.
  4. Kiểm tra `buildStudentVocabDeckUrl`:
     - UUID `"172644d3-ec3f-55b4-9a33-f28fea90334d"` với prod/staging/localhost/invalid origin trả về `${origin}/student/practice/vocabulary/172644d3-ec3f-55b4-9a33-f28fea90334d`.
     - Trim khoảng trắng đầu/cuối và mã hoá qua `encodeURIComponent` (ví dụ `"deck 1+a&b"` → `.../deck%201%2Ba%26b`).
     - Trả về `null` khi `deckId` rỗng/toàn khoảng trắng, chứa control chars, bắt đầu bằng `.` (`"."`, `".."`, `".env"`), chứa `".."` (`"foo..bar"`), hoặc chứa `"/"` / `"\\"`.
- **Success criteria:** File test tồn tại và thất bại vì module `./student-portal-url` chưa được tạo.
- **Verify:** `pnpm --filter web exec vitest run src/lib/student-portal-url.test.ts` exits non-zero due to missing `./student-portal-url` module.

### Task 1.2 — Green phase: triển khai `apps/web/src/lib/student-portal-url.ts`
- **Goal:** Triển khai `DEFAULT_STUDENT_PORTAL_ORIGIN`, `resolveStudentPortalOrigin`, và `buildStudentVocabDeckUrl` vượt qua toàn bộ unit test.
- **Target files and symbols:** `apps/web/src/lib/student-portal-url.ts` (exports `DEFAULT_STUDENT_PORTAL_ORIGIN`, `resolveStudentPortalOrigin`, `buildStudentVocabDeckUrl`).
- **Steps:**
  1. Import `{ hasControlChars }` từ `"@teacher-os/api/email-html"`.
  2. Khai báo `export const DEFAULT_STUDENT_PORTAL_ORIGIN = "https://lms.msmy.io.vn";`.
  3. Triển khai `resolveStudentPortalOrigin(rawOrigin?: string): string`: lấy `rawOrigin ?? (typeof window !== "undefined" ? window.location.origin : "")`, từ chối control chars, chuỗi rỗng, khoảng trắng, `\`, `?`, `#`, `%2e` (case-insensitive), segment `.`/`..`, protocol khác `http:`/`https:`, có `username`/`password`, `search`/`hash`, hoặc `pathname` khác `""`/`"/"`; parse qua `new URL(candidate)` và trả về `parsed.origin`, sai thì fallback `DEFAULT_STUDENT_PORTAL_ORIGIN`.
  4. Triển khai `buildStudentVocabDeckUrl(deckId: string, rawOrigin?: string): string | null`: trim `deckId`, trả `null` nếu rỗng, có control chars, bắt đầu bằng `.`, chứa `..`, `/` hoặc `\`; trả `${resolveStudentPortalOrigin(rawOrigin)}/student/practice/vocabulary/${encodeURIComponent(trimmed)}`.
- **Success criteria:** Tất cả test trong `student-portal-url.test.ts` pass 100%.
- **Verify:** `pnpm --filter web exec vitest run src/lib/student-portal-url.test.ts` exits 0 and reports all tests passed.

## Verification
- `pnpm --filter web exec vitest run src/lib/student-portal-url.test.ts` exits 0.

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
