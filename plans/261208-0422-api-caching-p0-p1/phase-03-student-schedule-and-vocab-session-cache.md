# Phase 3: `apps/student` Schedule Key Alignment & Vocab Session Invalidation

## Goal
Đồng bộ `queryKey` của `useStudentSchedule` trên `/schedule` với Home `/` để chia sẻ đúng 1 cache entry (loại bỏ cache miss + refetch luôn trên mount), giữ nguyên `#580` trên `/assignments`, và chuyển invalidation trong `useVocabSessionData` sang `refetchType: "none"` để tránh 2 request nền thừa khi mở bộ từ.

## Target Files & Symbols
- `apps/student/src/routes/_auth/schedule.tsx`: `StudentSchedulePage`
- `apps/student/src/lib/repos/vocab.ts`: `useVocabSessionData`
- Tests: `apps/student/test/student-schedule-and-vocab-cache.test.tsx` (mới), `apps/student/test/student-overview-cache.test.tsx` (verify không regression)

## Tasks & Steps

### Task 3.1 — Đồng bộ `useStudentSchedule` trên `/schedule` & `refetchType: "none"` ở `useVocabSessionData`
- **Goal:** Tái sử dụng cache schedule từ `/` trong 30s, giữ cache khi refetch nền lỗi, và không bắn request nền thừa khi mở vocab deck.
- **Target files:** `apps/student/src/routes/_auth/schedule.tsx`, `apps/student/src/lib/repos/vocab.ts`, `apps/student/test/student-schedule-and-vocab-cache.test.tsx`
- **Steps:**
  1. Tạo `apps/student/test/student-schedule-and-vocab-cache.test.tsx` (TDD): (a) pre-seeded `["student", "me"]` + `["student", "schedule", "org-1"]` render `/schedule` ngay lập tức với 0 fetch trong 30s; (b) lỗi background refetch không đè cache cũ bằng `StudentErrorView`; (c) `useVocabSessionData` đánh dấu stale `["student", "vocab-overview"]` & `["student", "vocab-library"]` mà không kích hoạt active refetch.
  2. Chạy vitest xác nhận fail trước khi sửa (red phase).
  3. Cập nhật `apps/student/src/routes/_auth/schedule.tsx`: đọc `useStudentMe()` + `activeOrgId`, truyền `enabled: isOrgAligned && meQuery.data?.student.onboardingCompletedAt != null`, `orgIdOverride: resolvedOrgId`, `staleTime: 30_000`, `refetchOnMount: true`, `refetchOnWindowFocus: true`, và sửa guard lỗi thành `if (scheduleQuery.error && !scheduleQuery.data)`.
  4. Cập nhật `apps/student/src/lib/repos/vocab.ts`: thêm `refetchType: "none"` vào 2 lời gọi `invalidateQueries` trong `useVocabSessionData` (tuyệt đối không xoá lời gọi).
- **Success criteria:** Cả test mới lẫn `student-overview-cache.test.tsx` (`#580`) đều pass.
- **Verify:** `pnpm --filter student exec vitest run test/student-overview-cache.test.tsx test/student-schedule-and-vocab-cache.test.tsx` exits 0.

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
