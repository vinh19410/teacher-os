---
phase: 1
title: "Phase 1: Remove Class Card Meta & Verify"
status: done
priority: P2
effort: "30m"
dependencies: []
---

# Phase 1: Remove Class Card Meta & Verify

## Goal
Hoàn thiện thay đổi TDD trên `apps/web/src/routes/_auth/classes/index.tsx` và kiểm chứng bằng unit tests cùng E2E `apps/e2e/specs/class-operations.spec.ts` (3 viewport + 320px + Light/Dark + POT screenshots).

## Files to Modify
- `apps/web/src/routes/_auth/classes/index.test.tsx`
- `apps/web/src/routes/_auth/classes/index.tsx`
- `apps/e2e/specs/class-operations.spec.ts`

## Tasks & Steps

### Task 1.1 — Viết TDD test (Red) trong `apps/web/src/routes/_auth/classes/index.test.tsx`
- Steps:
  1. Thêm test kiểm tra card IELTS (`Band 5.5`, `["Writing", "Speaking", "Reading", "Listening"]`, `Offline`) và card Giao tiếp (`["Speaking"]`, `Online`) không render các chuỗi metadata bị loại bỏ, đồng thời chip `Trực tiếp` / `Trực tuyến` vẫn lọc chính xác.
  2. Chạy `pnpm --filter web exec vitest run src/routes/_auth/classes/index.test.tsx` và xác nhận test mới fail ở pha Red.

### Task 1.2 — Gỡ `classMeta(c)` khỏi `apps/web/src/routes/_auth/classes/index.tsx` (Green)
- Steps:
  1. Bỏ import `classMeta` khỏi `@/lib/mock-data` trong `apps/web/src/routes/_auth/classes/index.tsx`.
  2. Thay dòng header card thành `<div className="text-muted-foreground text-xs">{String(i + 1).padStart(2, "0")} · {CLASS_TYPE_LABELS[c.type]}</div>`.
  3. Chạy `pnpm --filter web exec vitest run src/routes/_auth/classes/index.test.tsx src/lib/mock-data.test.ts` và xác nhận pass toàn bộ.

### Task 1.3 — Bổ sung E2E test & chụp ảnh POT trong `apps/e2e/specs/class-operations.spec.ts`
- Steps:
  1. Thêm test xác minh UI thật trên `/teacher/classes`, chip lọc, keyboard focus, 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×568`) không tràn ngang, và chụp 6 ảnh POT (Light/Dark × 3 viewport) khi `CAPTURE_POT=1`.
  2. Chạy `CAPTURE_POT=1 E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/class-operations.spec.ts`.
  3. Kiểm tra trực quan 6 file PNG kết quả.
