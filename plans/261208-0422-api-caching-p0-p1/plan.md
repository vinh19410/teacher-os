---
title: "API Caching P0/P1 via TanStack React Query & Polling/Session Hygiene"
status: completed
branch: vinh19410/perf-api-caching-audit
mode: beta
route: feature
advice: true
issue: 1234
follow_up_issue: 1235
audit_report: plans/reports/perf-api-caching-audit-261208.md
---

# Plan: Triển khai Cache React Query (P0/P1) & Vá lỗi Polling / Session Hygiene

- **Audit Report:** [perf-api-caching-audit-261208.md](../reports/perf-api-caching-audit-261208.md)
- **Quyết định kiến trúc:** Dùng thuần `@tanstack/react-query` v5 cho toàn bộ server-state caching trên 4 ứng dụng (`apps/web`, `apps/student`, `apps/admin`, `apps/lms`). Không cài `zustand`.
- **Ràng buộc bất biến:**
  1. Không đổi global `staleTime: Number.POSITIVE_INFINITY` ở `apps/web/src/lib/query-client.ts:32` trong PR này; mọi query mới/migrate ở `apps/web` phải khai báo `staleTime` tường minh.
  2. Không sửa `apps/web/src/routes/_auth/attendance.tsx:281,425`.
  3. Giữ nguyên hành vi `#580` trên `apps/student/src/routes/_auth/assignments/index.tsx:37-40`.
  4. Giữ invalidation trong `useVocabSessionData` (`apps/student/src/lib/repos/vocab.ts`), chỉ thêm `refetchType: "none"`.
  5. Tránh circular import giữa `reauth.ts` và `query-client.ts` ở `apps/web`; không dùng `useQueryClient()` trong `AdminShell`; không ném `HttpError` ở `/pay/$token`.

## Phases

| Phase | Mô tả | Trạng thái | Link |
|---|---|---|---|
| Phase 1 | `apps/web` Study Packs React Query migration & cache sync | done | [phase-01-web-study-packs-cache.md](./phase-01-web-study-packs-cache.md) |
| Phase 2 | `apps/web` Vocab Library catalog & Linked Accounts caching | done | [phase-02-web-vocab-library-and-linked-accounts.md](./phase-02-web-vocab-library-and-linked-accounts.md) |
| Phase 3 | `apps/student` Schedule key alignment & Vocab session `refetchType: "none"` | done | [phase-03-student-schedule-and-vocab-session-cache.md](./phase-03-student-schedule-and-vocab-session-cache.md) |
| Phase 4 | `apps/admin` Library Packs migration & Tests cache sync | done | [phase-04-admin-library-packs-and-tests-cache.md](./phase-04-admin-library-packs-and-tests-cache.md) |
| Phase 5 | `/pay/$token` polling fix (`apps/lms`, `apps/web`) & logout/reauth cache clear (`apps/web`, `apps/admin`) | done | [phase-05-pay-polling-and-session-cache-clear.md](./phase-05-pay-polling-and-session-cache-clear.md) |

## Acceptance Criteria

- [x] Chuyển tab trong `/classes/$classId` ("Buổi học & bài giao" ↔ "Self Study Plan") không recall `GET /api/study-packs` hoặc `GET /api/classes/:classId/study-packs` trong cửa sổ `staleTime` (60s); hủy/gán pack đồng bộ cache với `AssignPackToClassModal`; `StudyPackEditorModal` dùng chung cache `["study-pack-detail", packId]`; `StudyPackApiError` kế thừa `HttpError`.
- [x] `VocabLibraryDialog` cache danh mục khóa học và danh sách bộ từ theo `courseId` (`staleTime: 5m`) kèm `autoSelectAvailable` hoạt động đúng trên cache hit; `useLinkedAccounts` dùng `useQuery` (`staleTime: 60s`).
- [x] `apps/student/src/routes/_auth/schedule.tsx` dùng chung `queryKey` (`["student", "schedule", resolvedOrgId]`) với Home `/` (`staleTime: 30s`, giữ cache khi lỗi nền); `useVocabSessionData` dùng `refetchType: "none"` cho 2 lời gọi invalidate; giữ nguyên `#580` trên `/assignments`.
- [x] `apps/admin` `/library/packs` dùng `useQuery` + `useMutation` riêng cho packs và exercises; xoá test trong `/library/tests` gọi `removeQueries` cho detail đơn lẻ; `headerMutation` & `statusMutation` cập nhật cache detail bằng `setQueryData`.
- [x] `/pay/$token` ở cả `apps/lms` và `apps/web` dùng `useQuery` (`staleTime: 0`, `gcTime: 0`) và dừng poll ngay khi gặp lỗi (404 — kể cả sau lần 200 đầu tiên) hoặc `payable === false`; `reauth()`, đăng xuất, đổi user ở `apps/web` & `apps/admin` xóa sạch `QueryClient`; `MutationCache.onError` xử lý 401; `apps/lms/src/main.tsx` có `defaultOptions` rõ ràng.
- [ ] Pass toàn bộ local gates (`pnpm exec biome check .`, `pnpm check-types`, `pnpm test`), code review, PR review, POT comment trên issue chính và merge vào `develop` với CI xanh.

## Red Team Review

### Session — 2026-12-08
- **Reviewers:** Security Adversary + Fact Checker, Failure Mode Analyst + Flow Tracer, Assumption Destroyer + Scope Auditor (3 parallel reviewers).
- **Findings:** 15 findings tổng hợp (deduplicated thành 11 distinct issues): 2 Critical, 6 High, 3 Medium — **11/11 Accepted** (với refinement giữ scope gọn, không tạo churn thừa ở 10+ test mock `@/lib/reauth`).

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `profile.test.tsx` render `<Profile />` không có `<QueryClientProvider>` sẽ crash khi migrate `useLinkedAccounts` | Critical | Accept | Phase 2 |
| 2 | `registerReauthCacheClearer` đụng mock `@/lib/reauth` và bỏ sót instance từ `createKernelQueryClient()` | Critical | Accept (dùng `import * as` + optional guard + Set trong `createKernelQueryClient`) | Phase 5 |
| 3 | Cross-account cache leak ở `web/_auth/route.tsx` & `admin/_auth/route.tsx` khi thiếu warm kernel / wrong-role / thu hồi quyền | High | Accept (track `lastWebUserId`/`lastAdminUserId` & clear on redirect/role-change) | Phase 5 |
| 4 | `401` bị nuốt trên `useLinkedAccounts` (`authClient.listAccounts`) và thiếu `MutationCache.onError` ở `web`/`admin` | High | Accept | Phase 2, Phase 5 |
| 5 | `/pay/$token` post-200 `404` giữ QR cũ + `visibilitychange` / `"Làm mới"` / đổi `$token` + `gcTime: 0` | High | Accept | Phase 5 |
| 6 | Xoá `QueryClient` trước `signOut()` làm `DataProvider` unmount `AppShell` sớm & `AppShell` gọi sai instance | High | Accept (gọi `useQueryClient().clear()` trong `goToLogin()` sau `signOut`, chỉ clear ở `AdminShell` khi `signOut` không error) | Phase 5 |
| 7 | `$packId.tsx` delete invalidate `studyPackItemDetailAllQueryKey` trước `navigate` gây refetch 404 | High | Accept (`navigate` trước, rồi `removeQueries` cho detail & item-detail) | Phase 1 |
| 8 | `admin/tests/$testId.tsx` dùng `refetchType: "inactive"` gây refetch hàng loạt + overwrite race ở `setQueryData` | High | Accept (`refetchType: "none"` + field-level patch ở `setQueryData`) | Phase 4 |
| 9 | `VocabLibraryDialog` `pendingAutoSelectCourseId` leak qua Back/Tab và misfire khi `isFetching` | High | Accept | Phase 2 |
| 10 | `StudyPackApiError` thiếu truyền `reason` cho `isStudentRoleRejected` + thiếu `encodeURIComponent(courseId)` | Medium | Accept | Phase 1, Phase 2 |
| 11 | `ClassStudyPackSection` partial error/retry & `admin/library/packs.tsx` `quickExerciseId` sync / panel error state | Medium | Accept | Phase 1, Phase 4 |

### Whole-Plan Consistency Sweep
- **Files reread:** `plan.md`, `phase-01-web-study-packs-cache.md`, `phase-02-web-vocab-library-and-linked-accounts.md`, `phase-03-student-schedule-and-vocab-session-cache.md`, `phase-04-admin-library-packs-and-tests-cache.md`, `phase-05-pay-polling-and-session-cache-clear.md`.
- **Decision deltas checked:** 11 deltas từ Red Team Review đã được đồng bộ đầy đủ giữa `plan.md` và tất cả 5 phase files.
- **Reconciled stale references:** 0 reference cũ (`refetchType: "inactive"`, `getAppQueryClient().clear()` trong `AppShell`, `invalidateQueries(studyPackItemDetailAllQueryKey)` khi xoá `$packId`) còn sót.
- **Unresolved contradictions:** 0.

## Validation Log

### Verification Results
- **Tier:** Full (5 phases)
- **Claims checked:** 31
- **Verified:** 31 (sau khi cập nhật 2 failed claims từ Red Team Review: bổ sung `MutationCache.onError` ở Phase 5 và `profile.test.tsx` ở Phase 2)
- **Failed:** 0
- **Unverified:** 0
- **Whole-Plan Consistency Sweep:** Pass — 0 mâu thuẫn chưa giải quyết; plan đạt chuẩn handover (`--advice`, `--tdd`) và sẵn sàng thực thi.
