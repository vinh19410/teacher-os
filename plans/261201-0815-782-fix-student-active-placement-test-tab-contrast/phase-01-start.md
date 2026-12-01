---
phase: 1
title: "Phase 1: Tabs & PlacementTestRunner TDD Fix"
status: pending
priority: P1
effort: "1h"
dependencies: []
---

# Phase 1: Tabs & PlacementTestRunner TDD Fix

## Goal

Chuẩn hóa `Tabs` (`apps/student/src/components/ui/tabs.tsx`) để hỗ trợ `disabled`, `shrink-0` và `transition-shadow` (loại bỏ flash mất tương phản 0ms khi chuyển theme), đồng thời thay thế tablist tự viết trong `PlacementTestRunner` bằng `<Tabs>` chuẩn bằng quy trình TDD.

## Files to Create / Modify

- Modify: `apps/student/test/class-primitives.test.tsx`
- Modify: `apps/student/test/placement-test.test.tsx`
- Modify: `apps/student/src/components/ui/tabs.tsx`
- Modify: `apps/student/src/components/placement/placement-test-runner.tsx`

## Tasks & Steps

### Task 1.1 — Viết failing unit tests (TDD Red) cho `Tabs` và `PlacementTestRunner`
- **Goal:** Bổ sung test chứng minh bug/contract mới thất bại trước khi sửa code production.
- **Target files and symbols:**
  - `apps/student/test/class-primitives.test.tsx` (`describe("Tabs (student v2 primitive)")`)
  - `apps/student/test/placement-test.test.tsx` (`describe("Student Portal Placement Test (#748)")`)
- **Steps:**
  1. Trong `apps/student/test/class-primitives.test.tsx`, thêm 2 test trong `describe("Tabs (student v2 primitive)")`:
     - Test 1 kiểm tra nút tab active có đủ class tương phản dark mode (`bg-background`, `text-foreground`, `shadow-sm`, `dark:border-input`, `dark:bg-input/30`), mọi tab có `shrink-0` và `transition-shadow`, và KHÔNG chứa `transition-[color,box-shadow]`.
     - Test 2 kiểm tra `<Tabs ... disabled={true} />` gán thuộc tính `disabled` trên tất cả nút `role="tab"`, có `disabled:pointer-events-none disabled:opacity-50`, và click không gọi `onChange`.
  2. Trong `apps/student/test/placement-test.test.tsx`, thêm test kiểm tra `PlacementTestRunner` render `placement-tab-*` qua `Tabs` chuẩn (tab active có `dark:border-input`, `dark:bg-input/30`, `text-foreground`, `transition-shadow`, không có `transition-[color,box-shadow]`, và bấm lại tab đang active không gọi lại `window.scrollTo`).
- **Success criteria:** Các assertion mới thất bại với lỗi assertion rõ ràng trên code hiện tại.
- **Verify:** Chạy `pnpm --filter student test test/class-primitives.test.tsx test/placement-test.test.tsx` — lệnh **phải exit khác 0** do assertion failure (`transition-shadow` / `shrink-0` / `disabled` trên cả hai file test); nếu pass là sai trạng thái Red.
<!-- Updated: Red-Team Assumption Destroyer #5 - Verify both test files in TDD Red -->

### Task 1.2 — Cập nhật `Tabs` primitive trong `apps/student/src/components/ui/tabs.tsx`
- **Goal:** Hỗ trợ `disabled`, `shrink-0` và `transition-shadow` trên `Tabs` mà không làm thay đổi giao diện tĩnh hay focus ring của `ClassDetailView`.
- **Target files and symbols:**
  - `apps/student/src/components/ui/tabs.tsx` (`TabsProps`, `Tabs`)
- **Steps:**
  1. Thêm `disabled?: boolean;` vào `TabsProps` và destructure `disabled` trong `Tabs`.
  2. Trên `<button role="tab">`, truyền `disabled={disabled}`.
  3. Đổi chuỗi class nền của `<button role="tab">` thành:
     `"inline-flex h-full shrink-0 items-center justify-center whitespace-nowrap rounded-md border border-transparent px-3 font-medium text-sm outline-none transition-shadow focus-visible:ring-[3px] focus-visible:ring-ring/50 disabled:pointer-events-none disabled:opacity-50"`.
  4. Giữ nguyên nhánh active/inactive (`"bg-background text-foreground shadow-sm dark:border-input dark:bg-input/30"` vs `"hover:text-foreground"`) và focus ring `focus-visible:ring-[3px] focus-visible:ring-ring/50`.
- **Success criteria:** `Tabs` pass toàn bộ unit test trong `class-primitives.test.tsx`.
- **Verify:** `pnpm --filter student test test/class-primitives.test.tsx` exit 0 và toàn bộ test trong file pass.

### Task 1.3 — Thay tablist tự viết trong `PlacementTestRunner` bằng `<Tabs>`
- **Goal:** Dùng `Tabs` chuẩn v2 với spacing `<header>` đúng chuẩn `gap-4`.
- **Target files and symbols:**
  - `apps/student/src/components/placement/placement-test-runner.tsx` (`PLACEMENT_TAB_ITEMS`, `PlacementTestRunner`)
- **Steps:**
  1. Import `Tabs` từ `@/components/ui/tabs`.
  2. Khai báo `PLACEMENT_TAB_ITEMS` ở module scope từ `PLACEMENT_SKILL_STEPS.map((skill) => ({ id: skill.id, label: skill.shortLabel }))`.
  3. Đổi `<header className="space-y-4 rounded-xl border bg-card p-4 shadow-xs">` thành `<header className="flex flex-col gap-4 rounded-xl border bg-card p-4 shadow-xs">`.
  4. Thay khối `<div role="tablist" ...>...</div>` bằng `<Tabs tabs={PLACEMENT_TAB_ITEMS} active={draft.step} onChange={(id) => { const nextStep = id as Exclude<PlacementRunnerStep, "intro">; if (nextStep !== draft.step) goToStep(nextStep); }} ariaLabel="5 phần bài kiểm tra đầu vào" testIdPrefix="placement-tab" disabled={isSubmitting} className="mb-0 self-start" />`.
- **Success criteria:** Toàn bộ unit test student, lint, typecheck và build pass sạch.
- **Verify:**
  - `pnpm --filter student test test/class-primitives.test.tsx test/placement-test.test.tsx` exit 0.
  - `pnpm --filter student test` exit 0.
  - `pnpm exec biome check .` exit 0.
  - `pnpm check-types` exit 0.
  - `pnpm --filter student build` exit 0.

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
