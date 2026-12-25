---
phase: 1
title: "Cuộn liên tục"
status: completed
priority: P1
effort: "3h"
dependencies: []
---

# Phase 1: Cuộn liên tục

## Files

- Modify: `packages/ui/src/components/document-preview/blob-document-view.tsx`
- Create: `packages/ui/src/components/document-preview/pdf-page-layout.ts` (hàm thuần tính layout) và test
- Modify: `packages/ui/src/components/document-preview/blob-document-view.test.tsx`
- Modify: `apps/web/src/components/class-detail/slice-book-modal.tsx` (bỏ khung cuộn ngoài `max-h-72` để không lồng hai thanh cuộn)
- Modify: `apps/web/src/components/exam-import/source-document-viewer.tsx` (chú thích)
- Modify: `apps/e2e/specs/material-preview.spec.ts`

## Tests Before

1. Nhiều trang: không có nút Trang trước/sau; cuộn cập nhật chỉ báo; cuộn hết về trang N.
2. PDF 122 trang: số canvas bị chặn; trang ra khỏi cửa sổ bị hủy render.
3. Zoom giữ trang đang đọc.
4. Một trang lỗi chỉ báo lỗi tại trang đó; PDF hỏng báo lỗi toàn khung.
5. Kích thước trang hỗn hợp: layout đúng, vị trí đọc không nhảy.

## Implementation Steps

1. Lấy kích thước trang 1 (A4 nếu trang 1 hỏng) làm ước lượng cho mọi trang; sửa kích thước từng trang khi trang đó được mount. Không quét toàn bộ tài liệu.
2. `layoutPdfPages(sizes, scale)` trả vị trí từng trang và tổng kích thước; `pdfPageWindow` trả các trang cần mount (tối đa 24) và trang đang đọc. Thứ tự ưu tiên: đầu tài liệu là trang 1, cuối tài liệu là trang N, còn lại là trang ở giữa khung.
3. Neo cuộn lấy theo cùng trang đang đọc, cập nhật khi cuộn và khôi phục trong layout effect khi layout đổi. `ResizeObserver` tính lại cửa sổ khi khung đổi chiều cao.
4. Mỗi trang là component riêng: tự `getPage`, render, hủy và `cleanup()` khi unmount; chờ 80 ms trước khi mở trang để bỏ qua các trang chỉ lướt qua.

## Verification

- `pnpm --filter @teacher-os/ui test`, `pnpm check`, `pnpm check-types`
- Test liên quan của `web` và `student`
- Bốn spec dùng chỉ báo trang, cổng 8100–8105: `material-preview`, `ai-exam-import-ac-001`, `class-material-deep-link`, `class-shared-materials`; kèm ảnh 3 viewport

## Risks & Rollback

- Bộ nhớ khi zoom 200%: trần cạnh canvas 4096 px giữ nguyên, số canvas bị chặn theo cửa sổ.
- Không đổi dữ liệu hay API; revert PR là đủ.
