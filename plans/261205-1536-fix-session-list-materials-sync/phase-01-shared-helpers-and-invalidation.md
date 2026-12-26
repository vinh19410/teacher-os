# Phase 1 — Shared Helpers, Cache Key & Kernel Invalidation (TDD)

## Goal
Tạo helper dùng chung `apps/web/src/lib/session-materials-display.ts` (`formatMaterialSliceBadge`, `partitionSessionMaterials`, `normalizeSyllabusMaterialNote`), thêm `sessionSyllabusBankMaterials` trong `apps/web/src/lib/class-sessions.ts`, export `sessionMaterialsAllQueryKey` trong `apps/web/src/lib/repos/materials.ts`, và invalidate `sessionMaterialsAllQueryKey` trong `apps/web/src/lib/data-provider.tsx` sau mỗi lần kernel write refetch.

## Files to Create or Modify
- `apps/web/src/lib/session-materials-display.test.ts` (create)
- `apps/web/src/lib/session-materials-display.ts` (create)
- `apps/web/src/lib/class-sessions.test.ts` (modify)
- `apps/web/src/lib/class-sessions.ts` (modify)
- `apps/web/src/lib/repos/materials.ts` (modify)
- `apps/web/src/lib/data-provider.test.tsx` (modify)
- `apps/web/src/lib/data-provider.tsx` (modify)

## Tasks & Steps

### Task 1.1 — Red & Green: `session-materials-display.ts`
- **Steps:**
  1. Viết unit test trong `apps/web/src/lib/session-materials-display.test.ts` phủ `formatMaterialSliceBadge`, `partitionSessionMaterials`, và `normalizeSyllabusMaterialNote`.
  2. Triển khai `apps/web/src/lib/session-materials-display.ts`.

### Task 1.2 — Red & Green: `sessionSyllabusBankMaterials` và invalidation
- **Steps:**
  1. Thêm test cho `sessionSyllabusBankMaterials` trong `apps/web/src/lib/class-sessions.test.ts` (không đổi signature/return shape của `sessionLessonInfo`).
  2. Thêm `sessionSyllabusBankMaterials` trong `apps/web/src/lib/class-sessions.ts`.
  3. Export `sessionMaterialsAllQueryKey` trong `apps/web/src/lib/repos/materials.ts`.
  4. Invalidate `sessionMaterialsAllQueryKey` trong `apps/web/src/lib/data-provider.tsx` và thêm test trong `apps/web/src/lib/data-provider.test.tsx`.

## Verification
- `pnpm --filter web test -- src/lib/session-materials-display.test.ts src/lib/class-sessions.test.ts src/lib/data-provider.test.tsx` exits 0.
