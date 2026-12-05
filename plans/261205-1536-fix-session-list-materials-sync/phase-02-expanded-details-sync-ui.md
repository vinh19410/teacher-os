# Phase 2 — SessionExpandedDetails & Sync with SessionMaterialsModal (TDD)

## Goal
Xây dựng component `SessionExpandedDetails`, tái sử dụng `formatMaterialSliceBadge` và `partitionSessionMaterials` trong `SessionMaterialsModal`, và tích hợp vào `ClassSessionsSection` để phần mở rộng ngoài list khớp 1-1 với popup.

## Files to Create or Modify
- `apps/web/src/components/class-detail/session-expanded-details.test.tsx` (create)
- `apps/web/src/components/class-detail/session-expanded-details.tsx` (create)
- `apps/web/src/components/class-detail/session-materials-modal.tsx` (modify)
- `apps/web/src/components/class-detail/class-sessions-section.tsx` (modify)
- `apps/web/src/routes/_auth/classes/$classId.test.tsx` (modify)
- `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx` (modify)

## Tasks & Steps

### Task 2.1 — `SessionExpandedDetails` component & unit tests
- **Steps:**
  1. Viết `session-expanded-details.test.tsx` phủ: live fetch (lecture + slice badge, curriculum `Từ giáo trình`, extended `Tài liệu mở rộng`), ẩn `Ghi chú giáo trình:` khi rỗng/`"—"`, empty `"Chưa có tài liệu"`, lỗi + nút `Thử lại`, và projected mode (`fetchLiveMaterials={false}`).
  2. Triển khai `session-expanded-details.tsx` theo chuẩn `DESIGN.md` (token v2, focus ring, responsive 320px/375px/768px/1440px).

### Task 2.2 — Tái sử dụng helper ở `SessionMaterialsModal` và tích hợp `ClassSessionsSection`
- **Steps:**
  1. Cập nhật `session-materials-modal.tsx` dùng `formatMaterialSliceBadge` và `partitionSessionMaterials`.
  2. Cập nhật `class-sessions-section.tsx`: dùng `SessionExpandedDetails`, cập nhật `hasDetails` bao gồm `showMaterialsLink`, reset `expandedDetails` khi đổi `cls.id`.
  3. Cập nhật `$classId.test.tsx` và thêm integration test đồng bộ list ↔ popup vào `$classId.sessions.test.tsx`.

## Verification
- `pnpm --filter web test -- src/components/class-detail/session-expanded-details.test.tsx src/components/class-detail/session-materials-modal.test.tsx src/routes/_auth/classes/\$classId.test.tsx src/routes/_auth/classes/\$classId.sessions.test.tsx` exits 0.
