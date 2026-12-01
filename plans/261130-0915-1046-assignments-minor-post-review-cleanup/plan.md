---
title: "1046-assignments-minor-post-review-cleanup"
description: ""
status: completed
priority: P1
effort: ""
tags: []
created: 2026-11-30
---

# chore(assignments): Dọn 3 điểm Minor hậu-review PR #1045 (#1046)

## Outcome

Đóng 3 điểm Minor không chặn merge được tách từ review và Mandatory Post-PR Gate của PR #1045 (#1043):
1. `PromptStudentPaper` (`apps/web/src/components/assignments/prompt-student-paper.tsx`) hỗ trợ hiển thị `OptionBankList` và nhãn chữ/La Mã đúng cho đề trộn dạng có câu con bankable (`optionBankKindFor` từ `@teacher-os/api/contracts`), kèm unit test đầy đủ trong `prompt-preview-aside.test.tsx`.
2. Trang Ngân hàng bài tập (`apps/web/src/routes/_auth/assignments/index.tsx` và `apps/web/src/components/assignments/prompt-preview-panel.tsx`) đồng bộ đóng và reset `drawerOpen` khi `activePrompt` trở về `null` trên viewport `< 1360px` (ví dụ khi giao đề đang lọc `status === "ready"` làm đề rời danh sách), ngăn drawer cũ tự mở lại khi xóa/đổi bộ lọc và chặn rò rỉ listener `keydown`, kèm test tương tác `index-drawer.test.tsx`.
3. Dọn định dạng `CHANGELOG.md` (thêm dòng trống trước `### Fixed` dưới mục `## 2026-11-27`) và cập nhật JSDoc `apps/e2e/specs/class-assign.spec.ts:22-23` từ `"Đã dùng 1 lớp"` sang `"Đã giao 1 lớp"`.

## Advisor Scope Lock

- **Locked Scope:**
  - `apps/web/src/components/assignments/prompt-student-paper.tsx`: dùng `optionBankKindFor(skillId, typeId, questions.map((item) => item.type))` từ `@teacher-os/api/contracts` thay cho `isBankableType`/`kindOf`, bỏ import thừa.
  - `apps/web/src/components/assignments/prompt-preview-aside.test.tsx`: bổ sung unit test cho đề trộn dạng nhãn chữ (`features` trong `p3/ynng`), nhãn La Mã (`headings` trong `p2/summary`), fallback `optionBank: []` + cảnh báo `"Thiếu ngân hàng lựa chọn"`, và guard âm tính theo kỹ năng (`grammar` + `headings`, `reading` + `tablecomp`).
  - `apps/web/src/routes/_auth/assignments/index.tsx`: đặt `activePrompt` trước `isDrawerActiveRef`, dẫn xuất `effectiveDrawerOpen = drawerOpen && activePrompt !== null`, sync `isDrawerActiveRef.current = !isWide && effectiveDrawerOpen`, truyền `drawerOpen={effectiveDrawerOpen}` cho `PromptPreviewPanel`, và thêm `useEffect` reset `drawerTriggerIdRef.current = null` + `setDrawerOpen(false)` khi `drawerOpen && activePrompt === null` (không gọi `.focus()` trong `useEffect`).
  - `apps/web/src/components/assignments/prompt-preview-panel.tsx`: thêm phòng thủ chiều sâu `isDrawerVisible = !isWide && drawerOpen && prompt !== null` cho 2 effect của drawer.
  - `apps/web/src/routes/_auth/assignments/index-drawer.test.tsx`: kiểm thử jsdom 4 kịch bản (`ready` + `Xóa bộ lọc`, `ready` + chuyển KPI `Đang giao cho lớp`, `all` giữ drawer mở ở tab `Lịch sử giao`, `ready` partial failure giữ modal lỗi và không bật lại drawer sau khi đóng).
  - `CHANGELOG.md`: thêm dòng trống trước `### Fixed` dưới `## 2026-11-27` (dòng 85 hiện tại) và bổ sung gạch đầu dòng `#1046` dưới `## 2026-11-30`.
  - `apps/e2e/specs/class-assign.spec.ts`: sửa 2 dòng JSDoc (dòng 22–23) từ `"Đã dùng 1 lớp"` sang `"Đã giao 1 lớp"`.
- **Explicit Non-Goals:**
  - Không sửa `StudentPreviewPaper` hoặc `AssignClassPromptModal` ngoài phạm vi issue #1046.
  - Không thay đổi API backend, DB schema, hay `<Modal>` focus restoration chung.
  - Không thay đổi CSS/layout/design tokens; không chạy full E2E ở local (`AGENTS.md`); không bump version trong `package.json` cho PR beta vào `develop`.

*(Lưu ý minh bạch runtime: Tư vấn `kongming` cho `--advice` chạy trên model khả dụng mặc định của Antigravity CLI runtime do môi trường không cấu hình model ID riêng `fable`/`gpt-6-astra`.)*

## Goals

| # | Goal | Priority |
|---|------|----------|
| 1 | Parity `OptionBankList` cho đề trộn dạng trong `PromptStudentPaper` và unit test | P1 |
| 2 | Reset `drawerOpen` khi `activePrompt` thành `null` trên `< 1360px` và route test jsdom | P1 |
| 3 | Dọn formatting `CHANGELOG.md` và JSDoc `class-assign.spec.ts` | P2 |

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Pending |

## Acceptance Criteria

- [ ] `PromptStudentPaper` hiển thị `OptionBankList` cho đề trộn dạng có câu con bankable với đúng loại nhãn (`letter` / `roman`), giữ fallback cảnh báo khi `optionBank` rỗng, và chặn guard theo `skill`.
- [ ] Giao đề thành công (hoặc partial failure) trong drawer `< 1360px` khi đang lọc `ready` không để `drawerOpen` kẹt `true`; đổi hoặc `Xóa bộ lọc` sau đó không tự mở lại drawer cũ, trong khi luồng `status === "all"` vẫn giữ drawer mở trên tab `Lịch sử giao`.
- [ ] `CHANGELOG.md` có dòng trống trước `### Fixed` dưới `## 2026-11-27` và `apps/e2e/specs/class-assign.spec.ts:22-23` cập nhật sang `"Đã giao 1 lớp"`.
- [ ] `pnpm --filter web exec vitest run src/components/assignments/prompt-preview-aside.test.tsx src/routes/_auth/assignments/index-drawer.test.tsx`, `pnpm --filter web test`, `pnpm exec biome check .`, và `VITE_SERVER_URL=http://localhost:8000 pnpm check-types` đều pass.

## Verification Commands

- TDD Red & Green: `pnpm --filter web exec vitest run src/components/assignments/prompt-preview-aside.test.tsx src/routes/_auth/assignments/index-drawer.test.tsx`
- Targeted Assignment Tests: `pnpm --filter web exec vitest run src/components/assignments/prompt-preview-aside.test.tsx src/routes/_auth/assignments/index-drawer.test.tsx src/routes/_auth/assignments/index.test.tsx src/components/assignments/assign-prompt-to-classes-modal.test.tsx`
- Full Web Unit/Component Suite: `pnpm --filter web test`
- Lint / Format (read-only): `pnpm exec biome check .`
- Typecheck: `VITE_SERVER_URL=http://localhost:8000 pnpm check-types`

## Validation & Red Team Review

- **Plan Validation:** Đã đối chiếu trực tiếp toàn bộ đường dẫn file, symbol (`optionBankKindFor` tại `packages/api/src/contracts.ts:783-796`, `PromptStudentPaper` tại `apps/web/src/components/assignments/prompt-student-paper.tsx:39-42`, `AssignmentsRoute` tại `apps/web/src/routes/_auth/assignments/index.tsx:255-282,1048`, `PromptPreviewPanel` tại `apps/web/src/components/assignments/prompt-preview-panel.tsx:88-143`, `CHANGELOG.md:84-86`, `apps/e2e/specs/class-assign.spec.ts:22-23`) và lệnh kiểm chứng; không có sai lệch hay mâu thuẫn chưa giải quyết.
- **Red Team Findings & Mitigations:**
  1. **Mixed-type `bankKind` derivation:** `optionBankKindFor` trả `keyof typeof ASSIGNMENT_ANSWER_CHOICES | undefined`, khớp trực tiếp `OptionBankKind` và đồng bộ 100% với `assignmentPromptCreateSchema`; kiểm thử cả nhánh `letter` (`features`) và `roman` (`headings`) cùng fallback `optionBank: []` và guard theo `skill` (`grammar` + `headings`).
  2. **Partial failure modal focus conflict:** Khi giao nhiều lớp bị lỗi một phần, `AssignPromptToClassesModal` gọi `refresh()` (đẩy đề rời danh sách `ready` → `activePrompt === null`) nhưng vẫn mở modal hiển thị lỗi. Do đó `useEffect` reset `drawerOpen` tuyệt đối không gọi `.focus()` để không cướp focus khỏi modal lỗi.
  3. **Stale `keydown` listener & `wasDrawerOpenRef`:** Dẫn xuất `effectiveDrawerOpen = drawerOpen && activePrompt !== null` ở `AssignmentsRoute` kết hợp `isDrawerVisible = !isWide && drawerOpen && prompt !== null` ở `PromptPreviewPanel` ngăn cả listener rác lẫn lỗi resize/reopen.
  4. **Jsdom `matchMedia` fallback:** `getInitialWide()` trả `true` nếu thiếu `window.matchMedia`; `index-drawer.test.tsx` stub `window.matchMedia` với `matches: false` và assert `dialog` `"Xem trước đề"` thực sự mở ở narrow mode.
  5. **`CHANGELOG.md` line shift:** Mục `## 2026-11-27` → `### Fixed` đã dịch từ dòng 29 xuống dòng 85; sửa đúng dòng 84–85.

<!-- slug: 1046-assignments-minor-post-review-cleanup -->
