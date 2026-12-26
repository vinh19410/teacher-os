# Journal — Redesign `/teacher/vocab` Tab Tiến độ (#1122)

- **Ngày:** 2026-12-01
- **Issue / Plan:** `#1122` · [plan.md](file:///root/orca/workspaces/teacher-os/butterflyfish/plans/261201-1401-redesign-teacher-vocab-progress/plan.md)
- **Nhánh:** `vinh19410/redesign-teacher-vocab-progress` -> `develop` (beta)

## Quyết định kiến trúc & thiết kế

1. **Endpoint tổng hợp tách biệt (`GET /api/kernel/vocab/progress/overview`):** Giữ nguyên hoàn toàn `GET /api/kernel/vocab/progress?studentId=` cho các điểm gọi cũ, thêm endpoint mới hỗ trợ `?classId=`, `?scope=unassigned`, `?studentId=` với contract `.strict()` trong `packages/api/src/contracts.ts`. Dữ liệu bộ từ của mỗi học viên giao đúng với `accessibleDecks` (`class > suggested > library`) để không rò rỉ gợi ý đã thu hồi hay lớp đã rời, đồng thời loại tài khoản demo (`demo-student:%`).
2. **An toàn cho Cloudflare D1 (`<= 100` bind variables):** Chia học viên thành chunk `MAX_PROGRESS_STUDENT_CHUNK = 40` và thu hẹp `orgWordCounts` theo `uniqueOrgDeckIds` chunk `MAX_DECK_QUERY_CHUNK = 50`; các hằng số trạng thái/cờ dùng SQL inline để tổng số biến bind mỗi query luôn `<= 51`.
3. **Thống kê toàn thời gian theo giờ Việt Nam:** `streak` (tính tới hôm nay hoặc hôm qua VN) và `lastActivityAt` query riêng trên toàn lịch sử `vocab_review_log`, tách khỏi mảng `activity30Days` nhằm tránh cắt nhầm chuỗi ngày học dài hơn 30 ngày.
4. **Tokens Light/Dark & tương phản WCAG AA+:** Khai báo `--vocab-mastery-new`, `--vocab-mastery-1..5` (thang emerald nghịch đảo trong `.dark`) và `--vocab-chart-total` trong `packages/ui/src/styles/globals.css`, giữ nguyên `--vocab-lv-1..5` của cổng học viên; badge trạng thái dùng `text-foreground` + chấm màu đậm trên nền tint.
5. **Đồng bộ URL & freshness:** Gắn `validateSearch: validateVocabSearch` ở `apps/web/src/routes/_auth/vocab/index.tsx` (xóa param tiến độ khi quay về tab `"Bộ từ vựng"`), và đặt `staleTime: 0` trong `vocabProgressOverviewQueryOptions` để vượt mặc định `Infinity` của `createKernelQueryClient()`.

## Sự cố đã gặp & cách xử lý

- **Tràn ngang ở viewport `375×812` & `320×568`:** `<ul className="mt-4 grid gap-0.5">` trong danh sách `"Cần chú ý"` thiếu `grid-cols-1` nên cột implicit `auto` giãn theo tên học viên dài, và nhãn trục X của `ActivityBarChart` bị tràn khi xem `30 ngày` ở `320px`. Đã sửa bằng `grid-cols-1 min-w-0` và `ActivityBarChart` tự ẩn nhãn trung gian trên mobile/30d kèm `right-0` cho `"Hôm nay"` + `min-w-7` trục Y.
- **Stale closure ở nút `"Xóa bộ lọc"` & rò `searchDraft` khi đổi lớp trong 300ms:** Hai lời gọi đồng bộ `onFilterChange("all")` + `onQueryChange("")` trong `VocabProgressClassView` làm lời gọi sau ghi đè `navigate` trước đó; và chuyển lớp trong lúc `query === ""` không reset `searchDraft`. Đã sửa bằng prop nguyên tử `onResetFilters` (`updateSearch({ filter: "all", q: "" })`) và `key={activeScopeId}` trên `VocabProgressClassView`.
- **Test timeout khi chạy song song:** Một test tổng hợp trong `vocab-progress-tab.test.tsx` chạm ngưỡng `~3.2s` trên máy bận; đã tách đôi thành 2 test nhỏ chạy dưới `2.6s` kèm test hồi quy cho bug closure và đổi lớp giữa debounce.

## Xác nhận kiểm tra

- Đã qua Kongming Checkpoints 1–4 (`Model="pro"` vì Antigravity runtime không hỗ trợ pin `fable`/`astra`) và `code-reviewer`.
- Đã cập nhật `DESIGN.md`, `apps/e2e/specs/vocab-hub-suggestion.spec.ts` (pass 4/4 kèm kiểm overflow 4 viewport Light/Dark & 30 ngày) và 6 ảnh POT trong `plans/reports/1122-vocab-progress-*.png`.
