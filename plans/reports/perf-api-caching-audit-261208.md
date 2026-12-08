# Báo cáo Kiểm toán API Reads & Chiến lược Caching Client-side (`apps/web`, `apps/student`, `apps/admin`, `apps/lms`)

- **Ngày kiểm toán:** 2026-12-08
- **Nhánh:** `vinh19410/perf-api-caching-audit` (base `develop` @ `5c55ec57`)
- **Quyết định kiến trúc:** Dùng thuần **`@tanstack/react-query` v5** (đã cài sẵn ở cả 4 app), **không cài thêm `zustand`**. Toàn bộ vấn đề hiện tại thuộc về *server-state caching & synchronization* (deduplication in-flight, `staleTime`, `gcTime`, `AbortSignal`, invalidation sau mutation, bắt `401` tập trung qua `QueryCache.onError`, và dọn cache khi đăng xuất/chuyển tài khoản).

---

## 1. Kiến trúc `QueryClient` hiện tại & 3 bẫy kỹ thuật cần lưu ý

| App | File cấu hình | `staleTime` / `gcTime` mặc định | Error / Reauth Handler | Dọn cache khi đổi tài khoản / logout |
|---|---|---|---|---|
| `apps/web` | `apps/web/src/lib/query-client.ts` | **`Number.POSITIVE_INFINITY`** / `5m` | `QueryCache.onError`: `HttpError(401)` → `reauth()`, `403 student role` → `markRoleBlockedFromRead` | `_auth/route.tsx` gọi `queryClient.clear()` khi phát hiện đổi user ở SWR; **`reauth()` và nút đăng xuất ở `app-shell.tsx` chưa gọi `queryClient.clear()`**. |
| `apps/student` | `apps/student/src/lib/query-client.ts` | `60_000` / `5m` | `QueryCache.onError` + `MutationCache.onError` (`401`, `403 wrong role`, `403 ORG_MISMATCH`) | `syncStudentSessionUser()` + `storage` event listener dọn RAM khi logout/đổi user. |
| `apps/admin` | `apps/admin/src/lib/query-client.ts` | `60_000` / `5m` | `QueryCache.onError` (`401` → `reauth()`); chưa có `MutationCache.onError` | **`reauth()` và `admin-shell.tsx` `handleSignOut` chưa gọi `adminQueryClient.clear()`**. |
| `apps/lms` | `apps/lms/src/main.tsx` | `0` (trước khi chỉnh) / `5m` | Không có | N/A (cổng auth & `/pay/$token` public). |

### 3 bẫy kỹ thuật đã xác minh trên source code

1. **Global `staleTime: Number.POSITIVE_INFINITY` ở `apps/web` (`apps/web/src/lib/query-client.ts:32`):**
   - Được thiết kế riêng cho `["kernel"]` (`apps/web/src/lib/repos/kernel.ts:912-919`) và đang được pin bởi `apps/web/src/lib/query-client.test.ts:26`.
   - Hệ quả: bất kỳ `useQuery` nào trong `apps/web` không truyền `staleTime` tường minh đều bị đóng băng vĩnh viễn cho tới khi bị `invalidateQueries` hoặc bị `gcTime` dọn sau 5 phút unmount.
   - Do đó, trong đợt P0/P1 giữ nguyên global default để tránh phá `["kernel"]`, nhưng **mọi query mới/migrate trong `apps/web` bắt buộc khai báo `staleTime` tường minh**.
2. **Invalidation `["kernel"]` không có `exact: true` tại `apps/web/src/routes/_auth/attendance.tsx:281`:**
   - `dailyAttendanceQueryKey` (`["kernel", "attendance", "daily", date]`) và `overdueAttendanceQueryKey` (`["kernel", "attendance", "overdue", todayISO]`) nằm dưới prefix `["kernel"]`.
   - Luồng TOS-8 D3 auto-advance tại `attendance.tsx:302-310` cố ý dựa vào prefix match này để làm mới cả `attendance` và `reminders` cùng lúc. Không được thêm `exact: true` vào đây nếu không tách invalidation tường minh.
3. **Lazy-provisioning `ensureDeckCards()` trong `useVocabSessionData` (`apps/student/src/lib/repos/vocab.ts:342-357`):**
   - Endpoint `GET /api/student/vocab/decks/:deckId/session-data` gọi `ensureDeckCards()` trên server (`apps/server/src/routes/vocab.ts:847`) để tạo bản ghi `vocab_card` lần đầu học viên mở bộ từ thư viện.
   - Không được xóa hẳn `invalidateQueries(["student", "vocab-overview"])` và `["student", "vocab-library"]`; chỉ thêm `refetchType: "none"` để đánh dấu stale mà không bắn 2 request nền vô ích trong lúc vừa mở bộ từ.

### Quyết định giữ nguyên `#580` trên `/assignments` (`apps/student`)

- `apps/student/src/routes/_auth/assignments/index.tsx:37-40` giữ nguyên `refetchOnMount: "always"` và `refetchOnWindowFocus: "always"` cho `useStudentOverview` theo hợp đồng đã kiểm chứng tại `apps/student/test/student-overview-cache.test.tsx` (384 dòng) nhằm đảm bảo học viên mở trang Bài tập luôn thấy ngay bài giáo viên vừa giao mà không phải F5.

---

## 2. Danh sách đầy đủ các API theo 4 nhóm phân loại

### Nhóm A — Chưa dùng React Query (`useEffect` + `useState`), luôn recall lại khi chuyển tab / mở modal

| Đợt | App | HTTP Endpoint | Nơi gọi hiện tại | Vấn đề thực tế | Hướng xử lý |
|---|---|---|---|---|---|
| **P0** | `web` | `GET /api/study-packs` | `assignments/packs/index.tsx:88`, `class-study-pack-section.tsx:213` | Recall mỗi lần chuyển sub-tab `"Buổi học & bài giao"` ↔ `"Self Study Plan"` hoặc chuyển tab trên `/classes/$classId`. | Shared `studyPacksQueryOptions()` (`staleTime: 60_000`), `StudyPackApiError extends HttpError`. |
| **P0** | `web` | `GET /api/classes/:classId/study-packs` | `class-study-pack-section.tsx:212` (manual) vs `assign-pack-to-class-modal.tsx:136` (`useQuery`) | Recall khi đổi tab + **bug lệch đồng bộ**: hủy pack ở lớp không cập nhật cache modal Assign. | Hợp nhất `classStudyPacksQueryOptions(classId)` (`staleTime: 60_000`) + sync cache ở assign/cancel/DataProvider. |
| **P0** | `web` | `GET /api/study-packs/:packId` | `study-pack-editor-modal.tsx:199` | Bỏ qua cache `["study-pack-detail", packId]` khi mở modal Sửa từ trang danh sách. | Dùng `queryClient.ensureQueryData(studyPackDetailQueryOptions(packId))`. |
| **P1** | `web` | `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` | `class-study-pack-section.tsx:179` | Đóng/mở lại modal xem bài nộp luôn fetch lại. | `classStudyPackSubmissionsQueryOptions` (`staleTime: 15_000`). |
| **P0** | `web` | `GET /api/kernel/vocab-library/courses` & `/courses/:courseId/decks` | `vocab-library-dialog.tsx:139,163` | Danh mục thư viện chỉ đọc nhưng recall mỗi lần mở modal / bấm khóa học. | Shared `vocabLibraryCoursesQueryOptions` & `vocabLibraryCourseDecksQueryOptions` (`staleTime: 5 * 60_000`). |
| **P1** | `web` | `GET /api/auth/list-accounts` | `lib/use-linked-accounts.ts:14` | Recall mỗi lần vào `/profile`. | `useQuery` (`staleTime: 60_000`), clear cùng `QueryClient` khi logout/reauth. |
| **P1** | `admin` | `GET /api/admin/library/packs` & `GET /api/admin/library/exercises` | `routes/_auth/library/packs.tsx:79-103` | Recall cả 2 endpoint mỗi lần vào trang hoặc tạo 1 bên; `catch {}` nuốt `401`. | Tách 2 `queryOptions` (`staleTime: 60_000`) + 4 `useMutation` invalidate riêng biệt. |
| **P1** | `lms` & `web` | `GET /public/pay/:token` | `apps/lms/src/routes/pay.$token.tsx:32`, `apps/web/src/routes/pay.$token.tsx:32` | `lms` tiếp tục poll khi 404 suốt 15 phút; `web` hardcode `payable: true` nên poll ngay cả khi đã thanh toán hoặc 404. | Migrate sang `useQuery` (`staleTime: 0`), dừng `refetchInterval` ngay khi `status === "error"` hoặc `payable === false`. |
| **P2** | `web` | `GET /api/kernel/vocab/decks/:deckId/words` | `vocab-deck-editor.tsx:166` | Trộn state `server` + `draft-*` qua 8 điểm mutation. | Tách PR riêng (Issue follow-up P2). |
| **P2** | `web` | `GET /api/exam-imports/:jobId` | `exam-import-screen.tsx:123` | Fetch thủ công qua `useEffect`. | Tách sang Issue follow-up P2. |
| **P2** | `web` | `GET /api/kernel/vocab/words/:wordId/image` | `vocab-word-row.tsx:250` + `apps/server/src/lib/media-response.ts:91` | Cả client (`cache: "no-store"`) và server (`Cache-Control: private, no-store`) đều chặn HTTP cache. | Tách PR riêng thêm `?v=<imageKey>` + HTTP `Cache-Control: private, max-age=...` ở server (Issue P2). |

### Nhóm B — Đã dùng React Query nhưng cấu hình chưa tối ưu

| Đợt | App | Endpoint / Khu vực | Vị trí | Vấn đề | Hướng xử lý |
|---|---|---|---|---|---|
| **P0** | `student` | `GET /api/student/schedule` | `routes/_auth/schedule.tsx:41-44` vs `routes/_auth/index.tsx:89-95` | Ép `refetchOnMount: "always"` + `refetchOnWindowFocus: "always"` và **lệch `queryKey`** (`null` vs `orgId`), gây miss cache giữa `/` và `/schedule`. | Đồng bộ `orgIdOverride` từ `useStudentMe()` + `activeOrgId`, đặt `staleTime: 30_000`, `refetchOnMount: true`, `refetchOnWindowFocus: true`, giữ cache khi background error. |
| **P1** | `student` | `GET /api/student/vocab/decks/:deckId/session-data` | `lib/repos/vocab.ts:342-357` | `invalidateQueries` trong `queryFn` gây 2 request nền ngay khi mở bộ từ. | Giữ invalidation cho `ensureDeckCards()` nhưng thêm `refetchType: "none"`. |
| **P1** | `admin` | `GET /api/admin/library/tests/:testId` | `library/tests/index.tsx:84`, `$testId.tsx:148,374` | Xoá đề không xóa cache detail đơn lẻ; `headerMutation`/`statusMutation` refetch thừa dù response đã có detail mới. | Thêm `removeQueries(["admin", "library", "test", deletedId])` và `setQueryData` cho `headerMutation` & `statusMutation`. |
| **P1** | `web` & `admin` | Cache hygiene khi logout / reauth | `web/src/lib/reauth.ts`, `app-shell.tsx`, `admin/src/lib/query-client.ts`, `admin-shell.tsx` | Không gọi `queryClient.clear()` khi logout/reauth (rủi ro bfcache). | Gọi `clear()` rõ ràng (dùng registry tránh circular import ở `web`). |
| **P2** | `web` | ~15 query thừa hưởng `staleTime: Infinity` + 3 query ép `staleTime: 0` | `grading.ts`, `leads.ts`, `notifications.ts`, `payments.ts`, `materials.ts`, `courses.ts`, `placement-test.ts`, `bank-link.ts`, `mcp-tokens.ts`, `dashboard-reminders.ts`, `vocab-progress.ts`, `student-placement.ts` | Global `staleTime: Infinity` làm đóng băng hoặc buộc ép `staleTime: 0`; 6 repo chưa ném `HttpError`. | Tách sang Issue follow-up P2 (pin `Infinity` vào `kernelQueryOptions`, đổi global về `60_000`, nối invalidation đầy đủ). |
| **P2** | `student` & `admin` | `history.tsx`, `useStudentInbox`, `library/tests/new.tsx`, route loaders `ensureQueryData` | `student/src/routes/_auth/history.tsx`, `student.ts:945`, `admin/src/routes/_auth/library/tests/new.tsx:41` | Thiếu `keepPreviousData`, chưa phân biệt tháng quá khứ bất biến, `new.tsx` tải lại list không phân trang. | Tách sang Issue follow-up P2. |

### Nhóm C — Đã cache tốt (giữ nguyên)

- **`apps/web`**: `GET /api/kernel` (`DataProvider` + speculative prefetch), `GET /api/message-templates` (`staleTime: 60_000`), `GET /api/attendance/daily` & `/overdue`, `GET /api/students/invitations` (`staleTime: 10_000`).
- **`apps/student`**: `GET /api/student/me`, `/overview` (`#580` trên `/assignments` giữ nguyên), `/orgs`, `/classes/:classId`, `/sessions/:date`, `/materials`, `/invoices`, `/vocab/overview`, `/vocab/library/*`, `attemptSummary`/`attemptDetail` (có loader `ensureQueryData`).
- **`apps/admin`**: `GET /api/admin/library/tests?page=...` (`keepPreviousData`, `staleTime: 60_000`), `GET /api/admin/zoom/accounts`.
- **Auth session**: `GET /api/auth/get-session` qua `createSessionCache` (RAM 15s + preload fallback 90s) ở `web`, `student`, `admin`.

### Nhóm D — KHÔNG được cache lâu (hoặc cấm đưa vào React Query)

- **Thanh toán / Thông báo live / Security gate**: `GET /public/pay/:token`, `GET /api/invoices/:id/payment`, `GET /api/student/invoices/:id/payment`, `GET /api/teacher-notifications` (poll 15s), `GET /api/admin/me` (thu hồi quyền admin tức thì), `GET /api/auth/get-session` ở `apps/lms`.
- **Thi cử / AI / Credit / Dry-run**: `GET /api/student/assignments/:id/quiz` & `/practice/:testId/quiz` (`staleTime: 0` + `X-Server-Now`), polling AI ở `grading/:attemptId` & `placement-submission`, `GET /api/exam-imports/lookup`, `GET /api/credits/wallet`, `GET /api/kernel/vocab/decks/:deckId/suggestions`, `POST /api/holidays/preview`, `GET .../zoom-join`.
- **Binary / `blob:` URLs**: Mọi fetch trả `URL.createObjectURL(blob)` (audio, ảnh từ vựng, PDF tài liệu) tuyệt đối không lưu trong React Query để tránh memory leak và revoked URL.

---

## 3. Phân đợt thực thi

- **Đợt hiện tại (P0/P1 — PR này):**
  1. `apps/web`: Study Packs (`studyPacksQueryOptions`, `classStudyPacksQueryOptions`, `studyPackDetailQueryOptions`, `studyPackItemDetailQueryOptions`, `classStudyPackSubmissionsQueryOptions`, `StudyPackApiError extends HttpError`, `DataProvider` invalidation), Vocab Library catalog (`vocabLibraryCoursesQueryOptions`, `vocabLibraryCourseDecksQueryOptions`), Linked Accounts (`useLinkedAccounts` dùng `useQuery`).
  2. `apps/student`: Chuẩn hoá `useStudentSchedule` trên `/schedule` (chung `queryKey` với `/`, `staleTime: 30_000`) và thêm `refetchType: "none"` trong `useVocabSessionData` (giữ nguyên `#580` trên `/assignments`).
  3. `apps/admin`: Chuyển `/library/packs` (`/packs` & `/exercises`) sang `useQuery`/`useMutation`, xoá cache detail đơn lẻ khi xoá đề, cập nhật cache trực tiếp ở `headerMutation`/`statusMutation`.
  4. `apps/lms` & `apps/web`: Chuyển `/pay/$token` sang `useQuery` (`staleTime: 0`) để dừng poll ngay khi 404 hoặc `payable === false`; cấu hình `QueryClient` mặc định cho `apps/lms`; bổ sung `queryClient.clear()` khi logout/reauth ở `apps/web` và `apps/admin`.
- **Đợt tiếp theo (P2 — GitHub Issue follow-up):** `vocab-deck-editor`, migration global `staleTime: Infinity` của `apps/web`, HTTP cache cho ảnh từ vựng (client + server), `exam-imports/:jobId`, tối ưu `history.tsx` / `useStudentInbox` / route loaders `ensureQueryData`, và `admin/library/tests/new.tsx` + `MutationCache.onError`.
