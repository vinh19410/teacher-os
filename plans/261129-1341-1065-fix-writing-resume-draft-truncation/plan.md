---
title: "Fix Writing resume draft truncation and stale footer milestone"
description: "Ngăn mirror localStorage cũ cắt bản nháp Writing và tự động lưu đè khi bấm Tiếp tục (#1065), đồng thời chặn cache preload/HTTP và xoá milestone sr-only cũ trên footer."
status: completed
priority: P0
effort: "2h"
tags: [bugfix, writing, autosave, student, ui, server]
created: 2026-11-29
---

# Fix Writing resume draft truncation and stale footer milestone

## Overview

Khắc phục lỗi mất dữ liệu mức P0 ở issue #1065: khi học viên quay lại bài Writing đang làm dở và bấm **"Tiếp tục"** trên hộp thoại *"Tiếp tục bài làm"*, `createQuizAttemptStore` đọc lại mirror `localStorage` cũ (không được xoá sau khi PATCH thành công và không kiểm chứng quan hệ nhân quả với bản trên server), ghi đè bản nháp 44 từ trên server bằng `"In my "` rồi tự động gửi `PATCH /essay` sau 600ms.

Ngoài nguyên nhân gốc ở `QuizAttemptStore`, kế hoạch còn vá hai điểm liên quan trên cùng luồng:
1. Vô hiệu hoá cache `staleTime`/`preloadStaleTime` ở route loader bài thi (`$assignmentId.tsx`, `practice/$testId.tsx`) và thêm `Cache-Control: no-store` trên hai route `GET .../quiz` ở server để tránh `serverAnswers` bị cũ khi hover preload hoặc quay lại nhanh.
2. Gỡ `announceRef` / `writingAnnounceRef` trên `QuizEssayFooter` và `QuizNavigator` để `<span role="status" className="sr-only">` không giữ lại chuỗi milestone cũ (`"50 từ — chưa đạt tối thiểu 250 từ"`) khi bài viết đã lên `83` từ.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `apps/student/src/lib/quiz-attempt-store.ts`: mirror v2 kèm `base` + `sent` (tối đa 3 giá trị chưa xác nhận/key), xoá key đã sync / xoá mirror ngay khi `send()` trả `2xx`, sửa lỗi quyền sở hữu `clearMirrorIfOwned()` (`mirrorRaw !== null`), `writeMirror({ onlyIfOwned })` khi dispose rebase, `reconcile()` an toàn (kiểm chứng `base`/`sent` cho v2; chặn legacy v1 ngắn hơn ghi đè server dài hơn; giữ nguyên storage cho StrictMode remount khi mọi entry đều hợp lệ), và sửa stale closure trong `useQuizAttemptStore`.
  2. `apps/student/src/routes/_auth/learn/quizzes/$assignmentId.tsx` & `apps/student/src/routes/_auth/learn/quizzes/practice/$testId.tsx`: đặt `staleTime: 0` trong `fetchQuery` của `$assignmentId.tsx` và `preloadStaleTime: 0` trên cả 2 route.
  3. `apps/server/src/routes/student.ts` & `apps/server/src/routes/student-practice.ts`: thêm `Cache-Control: no-store` và `Vary: Cookie, x-student-org-id` cho 2 route `GET .../quiz`.
  4. `packages/ui/src/components/quiz/quiz-essay-footer.tsx` & `packages/ui/src/components/quiz/quiz-navigator.tsx`: bỏ `announceRef` / `writingAnnounceRef`, render trực tiếp `{announce ?? ""}` / `{writingAnnounce ?? ""}`.
  5. Bổ sung unit & integration test TDD ở `apps/student/test/quiz-attempt-store.test.ts`, `apps/student/test/quiz-take-view.test.tsx`, `packages/ui/src/components/quiz/quiz-essay-footer.test.tsx`, `apps/server/src/routes/student-quiz.test.ts`, và `apps/server/src/routes/student-practice.test.ts`.
- **Explicit Non-Goals:**
  - Không thêm cấu hình `minWords` tuỳ biến theo từng đề Writing (ví dụ 80 vs 150/250) — đòi hỏi DB migration, form giáo viên và API contract mới; tách thành issue follow-up.
  - Không thêm nút "Lưu nháp" thủ công vào `QuizRuntimeHeader` (đang chật ở mobile 375px và bám parity Selfomy autosave); tách thành issue UX follow-up nếu cần.
  - Không bump version `package.json` hay sửa `CHANGELOG.md` trong PR beta vào `develop`.
  - Không chạy full E2E suite ở local (theo quy ước `AGENTS.md`).

## Goals

| # | Goal | Priority |
|---|---|---|
| 1 | Chặn hoàn toàn việc mirror cũ ghi đè bản nháp mới hơn trên server khi bấm "Tiếp tục" | P0 |
| 2 | Chặn route preload / HTTP cache trả `serverAnswers` cũ ở hai route `GET .../quiz` | P1 |
| 3 | Xoá chuỗi milestone `sr-only` cũ trong `QuizEssayFooter` và `QuizNavigator` khi số từ vượt mốc | P1 |
| 4 | Phủ test TDD đỏ→xanh, vượt mọi local gate, review code và ship PR beta vào `develop` | P1 |

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Mirror v2, Store Ownership & TDD Tests](./phase-01-store-reconcile.md) | Pending |
| 2 | [Phase 2: Route Preload/HTTP Cache & Footer Milestone](./phase-02-loader-cache-and-footer.md) | Pending |
| 3 | [Phase 3: Verify, Code Review & Beta Ship](./phase-03-verify-review-and-ship.md) | Pending |

## Success Criteria

- [ ] Repro #1065 (server có 44 từ + mirror cũ `"In my "` dạng v1 hoặc v2): bấm "Tiếp tục" giữ nguyên 44 từ trong editor, mirror bị xoá khỏi `localStorage`, và `PATCH /essay` không bị gọi (`0` lần).
- [ ] Autosave thành công (`2xx`) và không còn key dirty → mirror bị xoá ngay khỏi `localStorage` không cần chờ unmount.
- [ ] Tab sạch (`mirrorRaw === null`) khi `dispose()` không xoá mirror của tab khác đang gõ.
- [ ] Chỉnh sửa cố ý (kể cả xoá ngắn hơn hoặc xoá trắng) trên mirror v2 có `base` khớp server vẫn khôi phục và gửi `PATCH` bình thường; trường hợp `sent` khớp server (reload khi `PATCH v1` đang bay) vẫn khôi phục `v2` và rebase `dirtyBase`.
- [ ] Ở 83 từ, `<span role="status" className="sr-only">` trong `QuizEssayFooter` và `QuizNavigator` rỗng `""`, không giữ `"50 từ — chưa đạt tối thiểu 250 từ"`.
- [ ] `pnpm exec biome check .`, `pnpm check-types`, unit tests (`student`, `@teacher-os/ui`, `server`) xanh; PR merge vào `develop` và CI/deploy-staging xanh kèm comment POT trên #1065.

## Red Team Review

- **StrictMode double-mount:** Không ghi đè `localStorage` trong `flushPending()` khi queue và không rewrite storage trong `reconcile()` khi mọi key mirror đều được chấp nhận sạch (`!pruned && !rebased`), bảo toàn nguyên chuỗi `initialRaw` của test StrictMode hiện hữu.
- **401 / 403 org_mismatch / wrong-role:** Chỉ cập nhật `syncedAnswers` và xoá `dirtyBase` trong nhánh `try` sau `await send(...)`; lỗi tất định (`4xx`) gỡ giá trị khỏi `unconfirmedSent`, lỗi transient (`5xx`/mạng) giữ nguyên trong `unconfirmedSent` để vẫn cứu được bản mới nếu server đã nhận trước khi rớt mạng.
- **TanStack Router 30s preload cache:** Dùng cả `staleTime: 0` trong `fetchQuery` lẫn `preloadStaleTime: 0` trên route để hover preload không ghim dữ liệu cũ trong 30 giây.
- **`.then()` trap:** `.then()` của `inflight` chạy cho cả nhánh lỗi — tuyệt đối không cập nhật `syncedAnswers` hoặc xoá mirror trong `.then()` ngoài guard `pending.size === 0 && dirtyBase.size === 0 && halted === null` lúc `disposing`.
