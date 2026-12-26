---
title: "fix(student): chuẩn hóa Tabs và sửa độ tương phản tab Placement Test ở dark mode (#782)"
description: "Thay thế tablist tự viết trong PlacementTestRunner bằng Tabs chuẩn v2 với transition-shadow, dark:border-input, dark:bg-input/30 và tự cuộn tab active trên mobile."
status: completed
priority: P1
effort: "2h"
issue: 782
branch: vinh19410/fix-student-active-placement-test-tab-text-contr
tags: [student, placement-test, dark-mode, contrast, ui, e2e]
created: 2026-12-01
---

# fix(student): chuẩn hóa Tabs và sửa độ tương phản tab Placement Test ở dark mode (#782)

## Outcome

Khi bật dark mode trên `/placement-test` (dù bật qua `ThemeToggle` hay `document.documentElement.classList.add("dark")`), tab kỹ năng đang active (như `5. Speaking`) luôn có độ tương phản chữ/nền đạt `>= 4.5:1` (kỳ vọng `~8.37:1`) ngay tại frame `0ms` lẫn trạng thái ổn định và viền tab active nổi rõ `>= 3.0:1` (`~5.83:1`) trên nền track `bg-muted`, đồng thời tự cuộn vào vùng nhìn thấy ở mobile `375×812` và `320×568` mà không làm thay đổi hay lệch hiển thị `ClassDetailView` trong `design:compare`.

## Advisor Scope Lock

- **Locked Scope:**
  - Cập nhật `apps/student/src/components/ui/tabs.tsx`: bổ sung prop `disabled?: boolean` vào `TabsProps` và truyền xuống `<button role="tab">`, thêm `shrink-0 disabled:pointer-events-none disabled:opacity-50`, đổi `transition-[color,box-shadow]` thành `transition-shadow` để màu chữ/nền/viền cập nhật nguyên tử trong cùng frame khi chuyển theme (giữ nguyên `focus-visible:ring-[3px] focus-visible:ring-ring/50`).
  - Cập nhật `apps/student/src/components/placement/placement-test-runner.tsx`: đổi `<header>` từ `space-y-4` sang `flex flex-col gap-4`, thay tablist tự viết bằng `<Tabs>` với `className="mb-0 self-start"`, `disabled={isSubmitting}`, `testIdPrefix="placement-tab"`, giữ nguyên guard `if (nextStep !== draft.step) goToStep(nextStep)`, tách `PLACEMENT_TAB_ITEMS` ra module scope.
  - Bổ sung unit test TDD trong `apps/student/test/class-primitives.test.tsx` và `apps/student/test/placement-test.test.tsx`.
  - Bổ sung E2E regression test đo WCAG contrast đồng bộ tại `0ms` và sau `200ms` settle + kiểm tra auto-scroll trên mobile/320px + sửa wait `200ms` trước screenshot dark của khối #780 + chụp 6 ảnh POT (`plans/reports/782-placement-tabs-*.png`) trong `apps/e2e/specs/student-placement-test.spec.ts`.
  - Xác nhận không hồi quy `ClassDetailView` qua `pnpm design:compare --screens s-class-detail --side app`, chạy local gates, 2-pass `code-reviewer`, cập nhật `CHANGELOG.md` + journal, ship PR beta vào `develop`, review/reply/merge và hội tụ CI + Deploy Staging, cuối cùng đăng POT lên #782.
- **Explicit Non-Goals:**
  - Không sửa các tablist khác ngoài phạm vi (`assignment-list.tsx`, `student-schedule-view.tsx`, `history-list.tsx`, `auth-tabs.tsx`, `apps/web/src/components/ui/tabs.tsx`).
  - Không sửa token màu toàn cục trong `packages/ui/src/styles/globals.css`.
  - Không tăng version trong `package.json` trên luồng `--beta` (theo tiền lệ PR #1114).
  - Không chạy full E2E suite ở local (`AGENTS.md`).

## Architecture / Flow

```mermaid
flowchart TD
    Toggle["Bật .dark (ThemeToggle / classList.add)"] --> Atomic["Tabs: transition-shadow (color/bg/border đổi cùng 1 frame)"]
    Atomic --> Contrast["Active tab: bg-background + dark:bg-input/30 + dark:border-input + text-foreground (~8.37:1)"]
    Header["Header: flex flex-col gap-4 + Tabs(mb-0 self-start)"] --> Gap["Giữ đúng 16px gap trước banner 40p / alert"]
    Scroll["useScrollActiveTab + shrink-0"] --> Mobile["Mobile 375px/320px tự cuộn 5. Speaking vào viewport"]
```

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Tabs & PlacementTestRunner TDD Fix](./phase-01-start.md) | Pending |
| 2 | [Phase 2: E2E Regression, Design Compare, Review & Beta Ship](./phase-02-e2e-review-ship.md) | Pending |

## Acceptance Criteria

- [x] `apps/student/src/components/ui/tabs.tsx` hỗ trợ `disabled?: boolean`, có `shrink-0 disabled:pointer-events-none disabled:opacity-50`, dùng `transition-shadow` (không còn `transition-[color,box-shadow]`), giữ nguyên token active dark (`dark:border-input dark:bg-input/30`) và focus ring (`focus-visible:ring-[3px] focus-visible:ring-ring/50`).
- [x] `apps/student/src/components/placement/placement-test-runner.tsx` dùng `<Tabs>` chuẩn với `className="mb-0 self-start"`, `<header>` dùng `flex flex-col gap-4`, giữ `disabled={isSubmitting}` và guard `nextStep !== draft.step`.
- [x] Unit test (`class-primitives.test.tsx`, `placement-test.test.tsx`) chứng minh red -> green và toàn bộ `pnpm --filter student test` pass.
- [x] Spec E2E lẻ `apps/e2e/specs/student-placement-test.spec.ts` (port `8100–8105`) đo tương phản composite chữ/nền `>= 4.5:1` và viền/track `>= 3.0:1` ngay tại `0ms` sau `classList.add("dark")` và sau `200ms` settle, xác nhận `5. Speaking` nằm gọn trong scrollport ở `375×812` và `320×568` không tràn ngang, kèm 6 ảnh POT light/dark 3 viewport.
- [ ] `pnpm design:compare --screens s-class-detail --side app`, `pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student build`, PR review/merge vào `develop`, post-merge CI + Deploy Staging và comment POT trên #782 đều hoàn tất xanh.

## Red Team Review

### Session — 2026-12-01
**Findings:** 7 deduplicated findings across Security Adversary (4) & Assumption Destroyer (6) — (7 accepted, 0 rejected)
**Severity breakdown:** 1 Critical, 3 High, 3 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | `pnpm design:compare -- --screens s-class-detail` lỗi parse token `--` (`harness-lib.mjs:51`) | Critical | Accept | `plan.md`, Phase 2 Task 2.2 |
| 2 | `design:compare` mặc định `side: "both"` ghi đè 6 PNG baseline tracked và yêu cầu clone `teacheros-design-v2` | High | Accept | Phase 2 Task 2.2 (`--side app`) |
| 3 | Chèn checks + 6 ảnh POT vào dòng `819–860` gây race timer 20s của `s-01` trước `pauseBtn.click()` | High | Accept | Phase 2 Task 2.1 (chạy trước khi bắt đầu Speaking) |
| 4 | `CAPTURE_POT_ISSUE=782` kích hoạt thêm 9 ảnh Reading/Speaking từ nhánh POT cũ | High | Accept | Phase 2 Task 2.1 (guard `!== "782"`) |
| 5 | Assert vị trí scrollport `useScrollActiveTab` cần `expect.poll` cho `requestAnimationFrame`/`smooth` | Medium | Accept | Phase 2 Task 2.1 |
| 6 | TDD Red Verify ở Task 1.1 bỏ sót `test/placement-test.test.tsx` | Medium | Accept | Phase 1 Task 1.1 |
| 7 | Kiểm tra `:focus-visible` cần điều hướng bằng `keyboard.press("Tab")` thay vì `.focus()` sau click | Medium | Accept | Phase 2 Task 2.1 |

## Validation Log

### Session — 2026-12-01 (Automated Plan Gates + Whole-Plan Consistency Sweep)
- `ak plan validate plans/261201-0815-782-fix-student-active-placement-test-tab-contrast`: Passed (`valid: true`).
- Verification Results: `Failed: 0` (all referenced file paths, symbols, CSS tokens, `design:compare` flags, E2E timers, and `useScrollActiveTab` behaviors verified against source).
- Whole-Plan Consistency Sweep:
  - Phase 1 & Phase 2 both match `Advisor Scope Lock`, include mechanical `Verify` conditions, and include the literal `## Failure Protocol` block.
  - No contradictory commands, no stale `-- --screens`, and explicit non-goals preserved.

<!-- slug: 782-fix-student-active-placement-test-tab-contrast -->
