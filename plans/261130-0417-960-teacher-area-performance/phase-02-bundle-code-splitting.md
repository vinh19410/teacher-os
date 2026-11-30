---
phase: 2
title: "Phase 2: Bundle-Code-Splitting"
status: pending
priority: P1
effort: "3h"
dependencies: [1]
---

# Phase 2: Bundle-Code-Splitting

## Goal
Khôi phục `autoCodeSplitting` của TanStack Router cho toàn bộ 20 route đang bị vô hiệu hóa do `export function <RouteComponent>`, loại `pdfjs-dist` (425 KB) và `Tiptap` (397 KB) khỏi initial load và hạ tổng JS eager preload từ 2,42 MB xuống dưới 700 KB.

## Files to Create / Modify
- Create: `apps/web/src/components/exam-import/exam-import-screen.tsx`
- Create: `apps/web/src/components/assignments/new-assignment-helpers.ts`
- Create: `apps/web/src/routes/code-splitting-guard.test.ts`
- Modify: 20 route files under `apps/web/src/routes/_auth/`
- Modify: 19 corresponding test files in `apps/web/src/routes/_auth/`, `apps/web/src/components/vocab/vocab-hub.test.tsx`, `apps/web/src/lib/empty-states.test.tsx`

## Tasks & Steps

### Task 2.1 — Tách screen/helpers khỏi `assignments/tests/import.tsx` và `assignments/new.tsx`
- **Goal**: Hai route nặng (`pdfjs-dist` + `Tiptap`) chỉ còn `export const Route` để TanStack Router tách chunk lazy hoàn toàn mà không làm vỡ unit test import trực tiếp `ExamImportScreen` / helpers hoặc gọi `Route.useSearch()`.
- **Target files and symbols**:
  - `apps/web/src/components/exam-import/exam-import-screen.tsx`: `ExamImportScreen` (dời từ `assignments/tests/import.tsx`)
  - `apps/web/src/routes/_auth/assignments/tests/import.tsx`: chỉ `export const Route` + local `ImportExamRoute`
  - `apps/web/src/routes/_auth/assignments/tests/import.test.tsx`: import `ExamImportScreen` từ `@/components/exam-import/exam-import-screen`
  - `apps/web/src/components/assignments/new-assignment-helpers.ts`: `MissingRequirement`, `missingRequirementsFor`, `actionCopyFor`, `previewDraftFrom`
  - `apps/web/src/routes/_auth/assignments/new.tsx`: giữ `NewAssignmentPage` và `NewAssignmentRoute` không `export` trong file (gọi `Route.useSearch?.() ?? {}`), chỉ `export const Route`
  - `apps/web/src/routes/_auth/assignments/new.test.tsx`, `apps/web/src/routes/_auth/assignments/new-submit.test.tsx`: import helpers từ `@/components/assignments/new-assignment-helpers` và lấy component qua `(Route as unknown as { options?: { component?: React.ComponentType }; component?: React.ComponentType }).options?.component ?? (Route as unknown as { component: React.ComponentType }).component`
- **Steps**:
  <!-- Updated: Red-Team Session 1 - keep NewAssignmentPage/NewAssignmentRoute local in new.tsx so Route.useSearch() + searchFixture.current work unchanged; use safe Route.options?.component ?? Route.component lookup -->
  1. Di chuyển `ExamImportScreen` và các helper nội bộ từ `apps/web/src/routes/_auth/assignments/tests/import.tsx` sang `apps/web/src/components/exam-import/exam-import-screen.tsx`; cập nhật `import.tsx` (chỉ còn `export const Route`) và `import.test.tsx`.
  2. Di chuyển `MissingRequirement`, `missingRequirementsFor`, `actionCopyFor`, `previewDraftFrom` từ `apps/web/src/routes/_auth/assignments/new.tsx` sang `apps/web/src/components/assignments/new-assignment-helpers.ts`.
  3. Gỡ `export` khỏi `NewAssignmentPage` và `NewAssignmentRoute` trong `new.tsx` (giữ `Route.useSearch?.() ?? {}` và `key={promptId ?? "new"}` nguyên vẹn). Trong `new.test.tsx` và `new-submit.test.tsx`, đọc component qua `const NewAssignmentPage = (Route.options?.component ?? Route.component) as () => ReactNode;` — khi `searchFixture.current` thay đổi `promptId`, `NewAssignmentPage` vẫn remount bằng `key={promptId ?? "new"}`, còn khi `searchFixture.current` giữ nguyên `{}` giữa `rerenderRoute()`, state được giữ nguyên.
- **Success criteria**: `import.tsx` và `new.tsx` không còn export nào ngoài `Route`; test `import.test.tsx`, `new.test.tsx`, `new-submit.test.tsx` đều pass.
- **Verify**: `pnpm --filter web test -- assignments/tests/import.test.tsx assignments/new.test.tsx assignments/new-submit.test.tsx` exits 0.

### Task 2.2 — Gỡ `export` khỏi 18 route component còn lại và cập nhật test dùng lookup an toàn
- **Goal**: Mọi route lá trong `apps/web/src/routes/_auth/` đều đủ điều kiện `autoCodeSplitting`.
- **Target files and symbols**:
  - Gỡ `export` trước function component (GIỮ NGUYÊN `export const Route`, `export function validate*Search`, `export type/interface`):
    `assignments/index.tsx`, `assignments/packs/index.tsx`, `assignments/packs/$packId.tsx`, `assignments/preview.tsx`, `assignments/tests/preview.tsx`, `attendance.tsx`, `classes/index.tsx`, `debts/index.tsx`, `grading/$attemptId.tsx`, `grading/index.tsx`, `placement-test/index.tsx`, `reports.tsx`, `schedule.tsx`, `students/index.tsx`, `syllabus/index.tsx`, `tuition/$invoiceId.tsx`, `tuition/index.tsx`, `vocab/index.tsx`.
  - Cập nhật toàn bộ test tương ứng (dùng lookup `const XRoute = ((Route as unknown as { options?: { component?: () => ReactNode }; component?: () => ReactNode }).options?.component ?? (Route as unknown as { component: () => ReactNode }).component);` để tương thích cả `@/test/router-mock` lẫn mock tay ở `assignments/index.test.tsx`, `assignments/preview.test.tsx`, `assignments/preview-sim-tab.test.tsx`, `reports.test.tsx`, `tuition/$invoiceId.test.tsx`, `empty-states.test.tsx`):
    `assignments/index.test.tsx`, `assignments/packs/index.test.tsx`, `assignments/packs/$packId.test.tsx`, `assignments/preview.test.tsx`, `assignments/preview-sim-tab.test.tsx`, `attendance.test.tsx`, `classes/index.test.tsx`, `debts/index.test.tsx`, `grading/index.test.tsx`, `placement-test/index.test.tsx`, `reports.test.tsx`, `schedule.test.tsx`, `students/index.test.tsx`, `syllabus/index.test.tsx`, `tuition/$invoiceId.test.tsx`, `apps/web/src/components/vocab/vocab-hub.test.tsx`, `apps/web/src/lib/empty-states.test.tsx`.
- **Steps**:
  1. Grep xác minh toàn bộ caller trong repo của 18 tên hàm route trên.
  2. Gỡ từ khóa `export` khỏi 18 component route.
  3. Cập nhật toàn bộ file test sang fallback `Route.options?.component ?? Route.component`.
- **Success criteria**: Không còn route nào trong `_auth/` export component function; toàn bộ unit test `apps/web` pass.
- **Verify**: `pnpm --filter web test` exits 0.

### Task 2.3 — Guard test chống hồi quy `autoCodeSplitting` + đo kiểm chunk `apps/web/dist/index.html`
- **Goal**: Chốt cứng không PR nào sau này vô tình export component/symbol thừa từ bất kỳ file route nào hoặc kéo `pdfjs`/`tiptap` vào entry bundle.
- **Target files and symbols**:
  - `apps/web/src/routes/code-splitting-guard.test.ts`
- **Steps**:
  <!-- Updated: Red-Team Session 1 - scan ALL apps/web/src/routes/**/*.tsx and catch all export forms including export { ... } / export class / export default -->
  1. Viết test `apps/web/src/routes/code-splitting-guard.test.ts` quét mọi file `apps/web/src/routes/**/*.tsx` (trừ `*.test.tsx` và `__root.tsx` nếu có type export), fail nếu phát hiện bất kỳ value export nào (`export function`, `export const`, `export class`, `export default`, `export { ... }`) không nằm trong allowlist (`Route`, `validate*Search`, `format*`, `toTeacherReturnUrl`).
  2. Chạy `VITE_SERVER_URL=https://api.staging.teacheros.io.vn pnpm --filter web build` và chạy script node đo tổng KB các file JS được `<link rel="modulepreload">` + `<script type="module">` trong `apps/web/dist/index.html`.
  3. Nếu tổng eager JS vẫn >= 700 KB hoặc còn `blob-document-view` / `rich-text-editor` trong `index.html`, truy vết static import trong `AppShell`/`TopbarActions`/entry và cắt nốt (hoặc re-plan nếu vướng kiến trúc).
- **Success criteria**:
  - `code-splitting-guard.test.ts` pass.
  - Tổng JS eager trong `apps/web/dist/index.html` < 700 KB; 0 `blob-document-view`/`pdfjs`; 0 `rich-text-editor`/`tiptap`.
- **Verify**: `pnpm --filter web test -- code-splitting-guard` exits 0; `VITE_SERVER_URL=https://api.staging.teacheros.io.vn pnpm --filter web build` exits 0 và script kiểm tra `apps/web/dist/index.html` in tổng JS < 700 KB và `hasPdfjs=false`, `hasTiptap=false`.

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
