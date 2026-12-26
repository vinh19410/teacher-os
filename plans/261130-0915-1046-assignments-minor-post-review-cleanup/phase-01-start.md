---
title: "Phase 1: Cleanup 3 Minor Items Post-PR #1045"
status: todo
---

# Phase 1: Cleanup 3 Minor Items Post-PR #1045

## Goal
Hoàn tất 3 hạng mục Minor từ issue #1046 (`PromptStudentPaper` hỗ trợ `OptionBankList` cho đề trộn dạng, reset `drawerOpen` khi `activePrompt` thành `null` trên `< 1360px` kèm defense-in-depth tại `PromptPreviewPanel`, và dọn định dạng `CHANGELOG.md` + JSDoc `class-assign.spec.ts`) với đầy đủ kiểm thử TDD, lint, và typecheck xanh.

## Files to Create / Modify
- Modify: `apps/web/src/components/assignments/prompt-preview-aside.test.tsx`
- Create: `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx`
- Modify: `apps/web/src/components/assignments/prompt-student-paper.tsx`
- Modify: `apps/web/src/routes/_auth/assignments/index.tsx`
- Modify: `apps/web/src/components/assignments/prompt-preview-panel.tsx`
- Modify: `apps/e2e/specs/class-assign.spec.ts`
- Modify: `CHANGELOG.md`

## Tasks & Steps

### Task 1.1 — TDD Red: Add unit tests for mixed-type `OptionBankList` in `PromptStudentPaper`
- **Goal:** Bổ sung 4 test chứng minh `PromptStudentPaper` chưa hỗ trợ bankable child question và guard theo kỹ năng.
- **Target files and symbols:** `apps/web/src/components/assignments/prompt-preview-aside.test.tsx` (`PromptStudentPaper`).
- **Steps:**
  1. Thêm khối `describe("PromptStudentPaper — mixed-type option bank", ...)` cuối file `apps/web/src/components/assignments/prompt-preview-aside.test.tsx`.
  2. Viết test 1: Reading `part: "p3"`, `type: "ynng"`, `genre: "ynng"`, `optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"]`, `questions: [{ stem: "27 The first boat", opts: null, answer: "SECRET_A", alts: "", type: "features" }]` → assert chứa `"Ngân hàng lựa chọn"`, `"Isambard Kingdom Brunel"`, `"Charles Darwin"`, match `/A\s*<\/span>/`, `/B\s*<\/span>/`, không chứa `"Thiếu ngân hàng lựa chọn"` và không chứa `"SECRET_A"`.
  3. Viết test 2: Reading `part: "p2"`, `type: "summary"`, `genre: "summary"`, `optionBank: ["Heading one", "Heading two"]`, `questions: [{ stem: "14 Paragraph A", opts: null, answer: "SECRET_i", alts: "", type: "headings" }]` → assert chứa `"Ngân hàng lựa chọn"`, match `/i\s*<\/span>/`, `/ii\s*<\/span>/`, và không chứa `"SECRET_i"`.
  4. Viết test 3: Reading `part: "p3"`, `type: "ynng"`, `genre: "ynng"`, `optionBank: []`, `questions: [{ stem: "27", opts: null, answer: "A", alts: "", type: "features" }]` → assert giữ `"Match each feature"` và chứa `"Thiếu ngân hàng lựa chọn"`.
  5. Viết test 4 (guard âm tính): `grammar` (`part: "g1"`, `type: "mcq"`, `genre: "mcq"`) có câu con `type: "headings"` và `reading` (`part: "p2"`, `type: "summary"`, `genre: "summary"`) có câu con `type: "tablecomp"` → cả hai đều không chứa `"Ngân hàng lựa chọn"` và không chứa `"Thiếu ngân hàng lựa chọn"`.
- **Success criteria:** Các test mới biên dịch sạch và chạy được trên Vitest.
- **Verify:** `pnpm --filter web exec vitest run src/components/assignments/prompt-preview-aside.test.tsx` thoát khác 0 với lỗi assertion trên các test mixed-type mới (test pass là lỗi ở bước Red).

### Task 1.2 — TDD Red: Add jsdom route tests for `< 1360px` drawer lifecycle
- **Goal:** Tạo test tương tác ở mức route `AssignmentsRoute` tái hiện lỗi `drawerOpen` kẹt `true` khi `activePrompt` thành `null` trên `< 1360px` và phủ cả case `status === "all"` lẫn partial failure.
- **Target files and symbols:** `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx` (`AssignmentsRoute`).
- **Steps:**
  1. Tạo file `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx` với directive đầu file `// @vitest-environment jsdom`.
  2. Stub `window.matchMedia` trả `matches: false` (narrow `< 1360px`) kèm `addEventListener`, `removeEventListener`, `addListener`, `removeListener`, `dispatchEvent` là `vi.fn()`, khôi phục sau mỗi test trong `afterEach`.
  3. Mock `@tanstack/react-router`, `@/lib/data-store`, `sonner` và dựng `TestHost` có React state cho `search` và `classAssignments` sao cho `mockNavigate` cập nhật `search` và `mockRefresh` commit `classAssignments` mới vào state trước khi resolve `true`.
  4. Viết 4 test: (a) `status === "ready"` giao thành công -> prompt rời list & drawer đóng -> dispatch `Escape` -> bấm `"Xóa bộ lọc"` -> prompt hiện lại và drawer không tự mở lại -> bấm lại vào prompt mở được drawer; (b) `status === "ready"` giao thành công -> bấm KPI tile `"Đang giao cho lớp"` -> prompt hiện lại và drawer giữ đóng; (c) `status === "all"` giao thành công -> prompt còn trong list -> drawer giữ mở ở tab `"Lịch sử giao"`; (d) `status === "ready"` partial failure (2 lớp, lớp 1 committed, lớp 2 definite-failure) -> modal giữ mở hiện `"Có 1 lớp chưa giao được:"` -> bấm `"Hủy"` -> drawer đóng -> bấm `"Xóa bộ lọc"` -> drawer giữ đóng.
- **Success criteria:** 3 kịch bản `ready` thất bại đúng ở assertion drawer vẫn tự mở lại hoặc chưa reset khi `activePrompt === null`, kịch bản `all` pass.
- **Verify:** `pnpm --filter web exec vitest run src/routes/_auth/assignments/index-drawer.test.tsx` thoát khác 0 với lỗi assertion trên các case `ready` (pass hết ở bước Red là lỗi).

### Task 1.3 — Implement `optionBankKindFor` in `PromptStudentPaper`
- **Goal:** `PromptStudentPaper` dùng `optionBankKindFor` làm nguồn sự thật duy nhất để hiện `OptionBankList` cho cả đề đơn và đề trộn dạng.
- **Target files and symbols:** `apps/web/src/components/assignments/prompt-student-paper.tsx` (`PromptStudentPaper`).
- **Steps:**
  1. Import `optionBankKindFor` từ `@teacher-os/api/contracts` ở dòng 1 và xóa import thừa `isBankableType`, `kindOf` khỏi `./assignment-presets`.
  2. Thay cụm `bankable`/`bankKind` bằng:
     `const questions = prompt.questions ?? [];`
     `const bankKind = optionBankKindFor(skillId, typeId, questions.map((item) => item.type));`
     `const bank = prompt.optionBank ?? [];`
  3. Thay `{bankable && <OptionBankList bank={bank} kind={bankKind} />}` thành `{bankKind && <OptionBankList bank={bank} kind={bankKind} />}`.
- **Success criteria:** Toàn bộ test trong `prompt-preview-aside.test.tsx` pass.
- **Verify:** `pnpm --filter web exec vitest run src/components/assignments/prompt-preview-aside.test.tsx` exits 0.

### Task 1.4 — Reset `drawerOpen` when `activePrompt` becomes `null` + defense-in-depth in `PromptPreviewPanel`
- **Goal:** Đồng bộ reset `drawerOpen` khi `activePrompt === null` mà không cướp focus khỏi modal lỗi đang mở và không đóng nhầm drawer ở `status === "all"`.
- **Target files and symbols:**
  - `apps/web/src/routes/_auth/assignments/index.tsx` (`AssignmentsRoute`, `activePrompt`, `effectiveDrawerOpen`, `isDrawerActiveRef`)
  - `apps/web/src/components/assignments/prompt-preview-panel.tsx` (`PromptPreviewPanel`, `isDrawerVisible`)
- **Steps:**
  1. Trong `apps/web/src/routes/_auth/assignments/index.tsx`, chuyển `const activePrompt = useMemo(...)` lên trước `isDrawerActiveRef`.
  2. Ngay sau `activePrompt`, khai báo `const effectiveDrawerOpen = drawerOpen && activePrompt !== null;`, thêm `useEffect(() => { if (drawerOpen && activePrompt === null) { drawerTriggerIdRef.current = null; setDrawerOpen(false); } }, [drawerOpen, activePrompt]);`, và gán `isDrawerActiveRef.current = !isWide && effectiveDrawerOpen;`. Không gọi `.focus()` trong `useEffect` này.
  3. Truyền `drawerOpen={effectiveDrawerOpen}` xuống `<PromptPreviewPanel ... />`.
  4. Trong `apps/web/src/components/assignments/prompt-preview-panel.tsx`, thêm `const isDrawerVisible = !isWide && drawerOpen && prompt !== null;` và dùng `isDrawerVisible` trong cả 2 `useEffect` (focus `closeBtnRef` + `wasDrawerOpenRef`, và document `keydown` Escape/Tab trap).
- **Success criteria:** Cả 4 kịch bản trong `index-drawer.test.tsx` và các test hiện có trong `index.test.tsx`, `assign-prompt-to-classes-modal.test.tsx` pass hoàn toàn, không có cảnh báo `act(...)`.
- **Verify:** `pnpm --filter web exec vitest run src/routes/_auth/assignments/index-drawer.test.tsx src/routes/_auth/assignments/index.test.tsx src/components/assignments/assign-prompt-to-classes-modal.test.tsx` exits 0.

### Task 1.5 — Clean up formatting in `CHANGELOG.md` and `apps/e2e/specs/class-assign.spec.ts`
- **Goal:** Khôi phục dòng trống trước `### Fixed` dưới `## 2026-11-27`, ghi mục `#1046` dưới `## 2026-11-30`, và chuẩn hóa comment JSDoc trong `class-assign.spec.ts`.
- **Target files and symbols:** `CHANGELOG.md` (dòng 18–21 và 84–85), `apps/e2e/specs/class-assign.spec.ts` (dòng 22–23).
- **Steps:**
  1. Trong `CHANGELOG.md`, thêm 1 dòng trống trước `### Fixed` dưới `## 2026-11-27` (hiện đang ở dòng 85).
  2. Dưới `## 2026-11-30` → `### Fixed`, thêm 1 gạch đầu dòng tiếng Việt mô tả `#1046` (`PromptStudentPaper` hỗ trợ `OptionBankList` cho đề trộn dạng, reset `drawerOpen` `< 1360px`, dọn định dạng `CHANGELOG.md` và `class-assign.spec.ts`).
  3. Trong `apps/e2e/specs/class-assign.spec.ts:22-23`, đổi cả 2 chỗ `"Đã dùng 1 lớp"` sang `"Đã giao 1 lớp"`, không chạm dòng nào khác.
- **Success criteria:** Diff sạch, đúng vị trí, không sót chuỗi `"Đã dùng"` nào trong `class-assign.spec.ts`.
- **Verify:** `no verification needed` (Task 1.6 chạy full lint/typecheck/tests).

### Task 1.6 — Run full web tests, Biome lint, and monorepo typecheck
- **Goal:** Xác nhận toàn bộ test suite web, Biome check, và TypeScript check-types xanh sau mọi chỉnh sửa.
- **Target files and symbols:** Toàn workspace.
- **Steps:**
  1. Chạy `pnpm --filter web test`.
  2. Chạy `pnpm exec biome check .` (nếu thiếu format thì chạy `pnpm check:fix` rồi chạy lại `pnpm exec biome check .`).
  3. Chạy `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`.
- **Success criteria:** Cả 3 lệnh đều exit 0, 0 lỗi, 0 warning.
- **Verify:**
  - `pnpm --filter web test` exits 0
  - `pnpm exec biome check .` exits 0
  - `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` exits 0

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same failure evidence to the user. Never continue by self-reasoning.

