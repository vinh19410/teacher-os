# 2026-12-01 — Ẩn ngay dashboard và hiện skeleton tải bài tập (#984)

## Bối cảnh & Nguyên nhân gốc
Khi học viên mở bài tập từ bảng điều khiển `/student`, TanStack Router đổi URL ngay sang `/student/learn/quizzes/$assignmentId`, nhưng cả 4 route quiz có `loader:` bất đồng bộ (`$assignmentId.tsx`, `practice/$testId.tsx`, `attempt/$attemptId.tsx`, `attempt/$attemptId.detail.tsx`) đều kế thừa `defaultPendingMs: 100` (`apps/student/src/main.tsx`), khiến bảng điều khiển cũ (`StudentShell`) tiếp tục hiển thị 0–100ms (hoặc lâu hơn nếu `_auth.beforeLoad` còn đang chờ) mà không có trạng thái tải.

## Quyết định & Thay đổi
1. Tạo `apps/student/src/components/quiz/quiz-route-pending.tsx` (`QuizRoutePending`) gọn nhẹ (chỉ import `Link`, `buttonVariants`, `Loader2`, `cn`; tách thành chunk dùng chung `0.87 kB` gzip) với sticky header + liên kết «Thoát» hoạt động tức thì, `role="status"` (`aria-live="polite"`), skeleton `aria-hidden="true"` và `motion-reduce:animate-none`.
2. Đặt `pendingMs: 0`, `pendingMinMs: 0` và `pendingComponent` trên 3 route chính (`$assignmentId.tsx`, `attempt/$attemptId.tsx`, `attempt/$attemptId.detail.tsx`); riêng `practice/$testId.tsx` chỉ bật khi `PRACTICE_ROUTES_LIVE` mở để PROD (`false`) giữ fail-closed rơi thẳng sang `NotFoundPage`.
3. Kiểm tra `abortController.signal.aborted` sau khi loader tải xong ở cả 4 route để huỷ giữa chừng bằng «Thoát» không chạy tiếp redirect `reloadDocument: true`, dọn `localStorage`, hay bắn thêm query nối tiếp trên `/detail`.
4. Phủ test unit + router integration (`apps/student/test/quiz-route-pending.test.tsx`, 12 test), E2E spec `student-quiz-take-review.spec.ts` (12/12 pass) cùng 4 ảnh POT ở 3 viewport + dark mode (`plans/reports/984-quiz-pending-*.png`).

## Bài học rút ra
- Trong Vitest, khi test nhiều file song song sau `vi.resetModules()`, cần `await import("@/lib/query-client")` và gán mock lên `studentQueryClient` **trước** khi import đồng thời `routeTree.gen`, nếu không `Promise.all` có thể khởi tạo route module trước khi mock gắn xong.
- TanStack Router `redirect({ reloadDocument: true })` trả về promise không resolve (để chờ trình duyệt điều hướng); test jsdom không được `await navPromise` khi assert redirect này.
