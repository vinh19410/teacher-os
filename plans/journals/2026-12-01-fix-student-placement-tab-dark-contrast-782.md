# Journal: Sửa lỗi mất tương phản chữ tab Placement Test ở dark mode (#782)

- **Ngày:** 2026-12-01
- **Issue:** [#782](https://github.com/vinh19410/teacher-os/issues/782) — `fix(student): active placement test tab text contrast invisible in dark mode`
- **Nhánh:** `vinh19410/fix-student-active-placement-test-tab-text-contr` → `develop` (beta)
- **Mức độ / Trạng thái:** High / Đã khắc phục

## Nguyên nhân gốc & Thực tế
1. `PlacementTestRunner` (`apps/student/src/components/placement/placement-test-runner.tsx`) tự dựng `<div role="tablist">` riêng thay vì dùng `<Tabs>` chuẩn: dùng `transition-[color,box-shadow]` (150ms) và class active `"bg-background text-foreground shadow-xs"`, thiếu `dark:border-input`, `dark:bg-input/30` và `useScrollActiveTab`.
2. Đau ở chỗ `--foreground` ở light mode và `--background` ở dark mode cùng mang giá trị `oklch(0.145 0 0)` (`#0a0a0a`). Khi bật `.dark`, `background-color` nhảy tức thì về `#0a0a0a` trong khi `color` vẫn bị kẹt ở `#0a0a0a` suốt pha đầu của transition (`t=0ms`), tạo cú chớp chữ tàng hình đúng `1.00:1` — đã chứng minh giữa `780-student-speaking-answer-desktop-dark.png` và ảnh ổn định `788-student-speaking-desktop-dark.png`.

## Quyết định & Thay đổi
1. **Chuẩn hoá `apps/student/src/components/ui/tabs.tsx`:** Thêm `disabled?: boolean`, `shrink-0`, `disabled:pointer-events-none disabled:opacity-50`, và đổi sang `transition-shadow` (từ chối giữ `transition-[color,box-shadow]` vì lệch nhịp đổi token màu khi switch theme). Cách này cập nhật đồng bộ `color`/`background`/`border` trong 1 frame, đồng thời giữ `focus-visible:ring-[3px] focus-visible:ring-ring/50` nằm gọn trong `p-[3px]` + `overflow-x-auto` để tương thích `ClassDetailView`.
2. **Thay tablist tự chế trong `PlacementTestRunner`:** Dùng `<Tabs>` với `PLACEMENT_TAB_ITEMS`, `className="mb-0 self-start"`, `disabled={isSubmitting}` — chủ ý không disable khi `isSpeakingBusy` để học viên bấm chuyển tab vẫn thấy thông báo `stepSwitchError` thay vì im lặng. Đổi `<header>` từ `space-y-4` sang `flex flex-col gap-4` (từ chối giữ `space-y-4` vì `mb-0` trên `<Tabs>` sẽ làm sập khoảng cách 16px phía trên banner).
3. **Bổ sung test chặn tái diễn:** Thêm unit test TDD (`class-primitives.test.tsx`, `placement-test.test.tsx`) và kiểm tra hồi quy trong `apps/e2e/specs/student-placement-test.spec.ts` (đo tương phản WCAG composite trên canvas tại `0ms` và `200ms`, kiểm tra scrollport `375×812`/`320×568`, `:focus-visible` bằng phím `Tab`, và 6 ảnh POT `plans/reports/782-placement-tabs-*.png`).

## Kiểm thử & Xác minh
- `pnpm --filter student test`: 85/85 files, 908/908 tests pass.
- `pnpm exec biome check .`: 0 lỗi.
- `pnpm check-types`: 14/14 tasks pass.
- `pnpm --filter student build`: thành công.
- `pnpm design:compare --screens s-class-detail --side app`: 6 ảnh, 0 lỗi.
- `specs/student-placement-test.spec.ts`: 3/3 tests pass.

## Bài học & Bước tiếp theo
- Không bao giờ tự viết lại primitive UI đã có (`Tabs`) và không dùng `transition-[color,...]` trên nền đổi token tức thì giữa light/dark khi `#0a0a0a` vừa là `--foreground` light vừa là `--background` dark; test tương phản bắt buộc phải đo cả tại `t=0ms` ngay khi toggle `.dark`, không chỉ đợi CSS settle.
- **Bước tiếp theo:** Commit + push nhánh `vinh19410/fix-student-active-placement-test-tab-text-contr` kèm 6 ảnh POT (`plans/reports/782-placement-tabs-*.png`) vào PR beta nhắm `develop` và gắn POT lên issue `#782`.
