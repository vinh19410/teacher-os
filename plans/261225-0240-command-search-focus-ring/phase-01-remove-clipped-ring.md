# Phase 1: Tắt ring trên CommandInput

## Files
- `packages/ui/src/components/command.tsx`
- `apps/e2e/specs/teacher-command-search.spec.ts`
- `DESIGN.md`, `REVIEW.md`, `CHANGELOG.md`

## Các bước (test trước)
- [x] Thêm test đọc `box-shadow` của ô nhập đang focus, chạy và xác nhận đỏ.
- [x] Thêm `focus-visible:shadow-none` vào class của `CommandInput`. Utility nằm ở layer sau `base` nên thắng rule global.
- [x] Chạy lại spec, test `command-search`, `biome check` và `check-types`.
- [x] Ghi ngoại lệ vào `DESIGN.md` và một dòng vào `CHANGELOG.md`.

## Rủi ro và rollback
Ô nhập mất chỉ báo focus dạng viền. Chấp nhận được vì đây là ô duy nhất nhận Tab trong palette, tự focus khi mở và có con trỏ nhập. Rollback bằng cách revert commit.
