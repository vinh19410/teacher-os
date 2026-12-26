---
title: "fix(student): hiển thị trạng thái tải ngay khi mở bài tập (#984)"
description: "Loại bỏ khoảng trễ 100ms giữ bảng điều khiển cũ khi URL chuyển sang route quiz bằng pendingMs: 0 và QuizRoutePending nhẹ trên 4 route quiz."
status: completed
priority: P2
effort: "2h"
issue: 984
branch: vinh19410/h-c-vi-n-m-b-i-t-p-url-i-nh-ng-b-ng-i-u-khi-n-v
tags: [student, quiz, router, ux, loading, e2e]
created: 2026-12-01
---

# fix(student): hiển thị trạng thái tải ngay khi mở bài tập (#984)

## Outcome

Ngay khi học viên mở bài tập (hoặc màn kết quả/chi tiết/luyện tập) từ bảng điều khiển `/student`, bảng điều khiển cũ biến mất ngay lập tức cùng lúc URL đổi sang `/student/learn/quizzes/*` và hiển thị màn hình trạng thái tải `QuizRoutePending` (`role="status"` + skeleton + nút `Thoát` hoạt động ngay), không còn giữ giao diện cũ trên URL mới.

## Advisor Scope Lock

- **Locked Scope:**
  - Tạo `apps/student/src/components/quiz/quiz-route-pending.tsx` siêu nhẹ (chỉ import `Link`, `buttonVariants`, `Loader2`, `cn`).
  - Gắn `pendingMs: 0`, `pendingMinMs: 0`, `pendingComponent` cho 4 route quiz (`$assignmentId.tsx`, `attempt/$attemptId.tsx`, `attempt/$attemptId.detail.tsx`, và có điều kiện `PRACTICE_ROUTES_LIVE` cho `practice/$testId.tsx`), kèm guard `abortController.signal.aborted` trước side effect `localStorage` + `throw redirect` ở 2 take route.
  - Tái dùng `QuizRoutePending` trong nhánh `isPending || !data` của `QuizTakeView`, `AttemptSummaryPage`, `AttemptDetailPage`, `AttemptDetailScreen`; giữ nguyên `<Loader />` ở `QuizTakeError` và `AttemptReviewError`.
  - Viết bộ unit/integration test `apps/student/test/quiz-route-pending.test.tsx` dùng `@tanstack/react-router` thật + cập nhật mock `useRouterState` trong `apps/student/test/attempt-summary.test.tsx`.
  - Bổ sung E2E test + ảnh POT (`plans/reports/984-quiz-pending-*.png`) trong `apps/e2e/specs/student-quiz-take-review.spec.ts` (chạy spec lẻ port `8100–8105`).
  - Cập nhật `CHANGELOG.md`, journal, ship PR beta vào `develop`, review/fix/reply, merge, chờ CI + Deploy Staging xanh, đăng Kongming post-PR gate + POT comment lên #984.
- **Explicit Non-Goals:**
  - Không sửa `apps/student/src/components/loader.tsx`.
  - Không sửa `defaultPendingMs: 100` trong `apps/student/src/main.tsx`.
  - Không bỏ blocking `loader:` của 4 route quiz, không đổi `preloadStaleTime: 0` (#883), không đổi `reloadDocument: true`.
  - Không chạy full E2E ở local và không sửa `package.json`.

## Architecture / Flow

```mermaid
flowchart TD
    Dash["/student (Dashboard)"] -->|Click Link| Router["TanStack Router (t=0ms URL đổi)"]
    Router -->|pendingMs: 0| Pending["QuizRoutePending (role=status + Skeleton + Thoát)"]
    Pending -->|Click Thoát sớm| Abort["Hủy tx → về / (guard aborted bỏ qua redirect cũ)"]
    Router -->|Hover preload xong| Quiz["Màn hình bài tập (không nháy)"]
    Pending -->|Loader xong| Quiz
```

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Phase 1: Start](./phase-01-start.md) | Pending |
| 2 | [Phase 2: verification-e2e-pot](./phase-02-verification-e2e-pot.md) | Pending |
| 3 | [Phase 3: review-ship-merge-pot](./phase-03-review-ship-merge-pot.md) | Pending |

## Acceptance Criteria

- [ ] Ngay khi điều hướng từ `/student` sang `/learn/quizzes/$assignmentId` (và các route quiz còn lại) khi API hoặc `_auth.beforeLoad` đang pending, bảng điều khiển cũ biến mất ngay lập tức (`0ms`) và `QuizRoutePending` hiển thị (`role="status"`, skeleton chuẩn `DESIGN.md` Light/Dark, `motion-reduce:animate-none`, không tràn ngang 320px).
- [ ] Nút `Thoát` trên `QuizRoutePending` hoạt động ngay khi đang tải, đưa học viên về `/` (hoặc `/practice`), và lời gọi loader cũ settle sau đó không kéo ngược hay redirect nhầm.
- [ ] Hover preload đã hoàn tất chuyển thẳng vào màn bài tập không nháy skeleton; `practice/$testId` khi `PRACTICE_ROUTES_LIVE === false` không cấu hình `pendingMs: 0` và kết thúc bằng `NotFoundPage`.
- [ ] `pnpm --filter student build` không phát sinh cảnh báo từ `@tanstack/router-plugin` và không làm phình bất thường main entry bundle so với baseline (`493.31 kB`).
- [ ] Tất cả local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm --filter student test`, `pnpm --filter student build`), spec E2E lẻ `student-quiz-take-review.spec.ts`, PR beta review, merge vào `develop`, CI + Deploy Staging và POT trên #984 hoàn tất xanh.

<!-- slug: 984-student-quiz-loading-transition -->
