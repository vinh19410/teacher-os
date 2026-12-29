---
title: "894-fix-admin-library-counts"
description: "Clarify system library vs student practice count scope, display ready/draft breakdown, add manual Refresh action on /platform/library/tests, set Cache-Control: no-store on unpaginated GET /api/admin/library/tests, and add end-to-end 498-test parity coverage"
status: completed
priority: P2
effort: "1.5h"
tags: [admin, server, library, counts, parity, issue-894]
created: 2026-12-29
---

# Plan #894 — Làm rõ bộ đếm thư viện đề Admin vs catalog học viên và bổ sung parity test

- **Issue:** [#894](https://github.com/vinh19410/teacher-os/issues/894)
- **Branch:** `fix/894-admin-library-counts` → PR vào `develop` (`--ship --beta --advice`)
- **Route:** Bugfix (`/ak-fix --auto --advice`)
- **Base commit:** `origin/develop` (`6095f2a0`)
- **Handover-ready:** Có — mỗi phase phân rã thành các task tự chứa với `Goal`, `Target files and symbols`, `Steps`, `Success criteria`, lệnh `Verify` cơ học (gồm rõ điều kiện Red/Green cho `--tdd`) và khối `## Failure Protocol` nguyên văn buộc dừng khi verify thất bại.

## Overview

Điều tra `gh run view 45310049866 --log` và code hiện hành trên `origin/develop` chứng minh **không có lỗi SQL đếm sai** trong `GET /api/admin/library/tests`:

1. **Nguyên nhân hiện tượng `1 vs 498` ngày `2026-11-24`:**
   - `2026-11-24T02:05Z` (09:05 ICT) — audit run `45309813042`: `Pre-existing lib-listen-* rows in DB: none`. Lúc đó D1 Staging thực sự có `350 Reading (348 ready + 2 draft) + 1 Listening (1 ready legacy) = 351`.
   - `2026-11-24T02:07Z–02:17Z` (09:07–09:17 ICT) — apply run `45310049866`: upsert `498` đề `lib-listen-*` (`497 ready + 1 draft`), verify pass (`498/498`). Sau đó `library_test` có `350 Reading + 499 Listening = 849`, còn catalog học viên sync `1 + 497 = 498` đề Listening `ready` (giảm về `497` sau PR `#943` / migration `0092` của `#887`).
   - `apps/admin/src/lib/query-client.ts` đặt `refetchOnWindowFocus: false` và `staleTime: 60_000` (giữ nguyên quyết định `#1234`/`#1236`), và `/platform/library/tests` không có nút làm mới, nên tab mở sẵn qua đợt import ngoài luồng vẫn giữ nguyên số `351` cho đến khi tải lại trang.
2. **Khoảng trống sản phẩm còn tồn tại (nửa sau AC của #894):**
   - Bộ đếm Admin (`library_test`, gồm cả `ready` và `draft`) hợp lệ khác catalog học viên (`assignment_test` theo org, chỉ `ready` có part hợp lệ + đề chia sẻ trung tâm tự soạn), nhưng UI `/platform/library/tests` chưa giải thích rõ, chưa tách `(X đã xuất bản · Y nháp)`, chưa có nút `"Làm mới"`.
   - Nhánh unpaginated của `GET /api/admin/library/tests` thiếu `Cache-Control: no-store` (khác nhánh paginated và `/tests/facets`).
   - `apps/server/src/listening-library-import.test.ts` chưa kiểm parity end-to-end giữa Admin API và Student API sau khi import 498 đề.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. `apps/server/src/routes/admin-library.ts`: thêm `c.header("Cache-Control", "no-store");` cho nhánh unpaginated `GET /api/admin/library/tests`.
  2. `apps/server/src/routes/admin-library.test.ts` & `apps/server/src/listening-library-import.test.ts`: thêm test `no-store` cho unpaginated và test parity end-to-end (498 imported → Admin `498` tổng / `status=ready: 497 === Student 497` → thêm 1 đề chia sẻ org tự soạn → Student `498` còn Admin vẫn `497 ready / 498 total`).
  3. `apps/admin/src/routes/_auth/library/tests/index.tsx` & `index.test.tsx`:
     - Mở rộng subtitle nêu rõ bộ đếm Admin gồm toàn bộ thư viện hệ thống (kể cả bản nháp), còn Luyện tập học viên chỉ hiện đề đã xuất bản đồng bộ về trung tâm + đề chia sẻ trung tâm tự soạn (không lộ tên bảng DB).
     - Trong vùng `<p aria-live="polite" role="status">` duy nhất hiện có, hiển thị breakdown `(X đã xuất bản · Y nháp)` khi `!query.isPlaceholderData && filters.status === "all" && total > 0 && counts !== undefined && counts.status.ready + counts.status.draft === total` (và `"Đang tải lại danh sách bộ đề…"` khi `query.isError && isRefreshing`).
     - Thêm nút `"Làm mới"` (`Button` `variant="outline"`, icon `RefreshCw` `aria-hidden="true"` `motion-safe:animate-spin`, `aria-disabled={query.isFetching || undefined}` kèm early return để giữ keyboard focus khi nhấn `Enter`) gọi `void queryClient.invalidateQueries({ queryKey: ["admin", "library", "tests"] })`.
  4. Kiểm chứng UI live 3 viewport (`1440×900`, `768×1024`, `375×812`) × 2 theme (`light`/`dark`) + `320px` reflow + keyboard focus (`Tab`/`Enter` trên nút `"Làm mới"`), lưu 6 ảnh vào `plans/reports/894-*.png` phục vụ POT.
- **Explicit Non-Goals:**
  - Không sửa SQL `WHERE`/`GROUP BY` của `GET /api/admin/library/tests` (không thêm `TRIM(LOWER(skill))`).
  - Không join `assignment_test` hay hiển thị số per-org trên `/platform/library/tests`.
  - Không sửa `refetchOnWindowFocus: false` / `staleTime` toàn cục trong `apps/admin/src/lib/query-client.ts`.
  - Không thêm count lên chip `"Tất cả"` trong `apps/admin/src/components/library/library-filters.ts`.
  - Không chạy full E2E local (theo `AGENTS.md`). Không chạy full `pnpm design:compare` vì `scripts/design-compare/screens.json` không chứa màn hình `apps/admin`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Server Cache-Control & End-to-End Parity Tests](./phase-01-server-cache-and-parity-tests.md) | Completed |
| 2 | [Phase 2: Admin UI Counts Clarity & Manual Refresh](./phase-02-admin-ui-counts-clarity-and-refresh.md) | Completed |
| 3 | [Phase 3: Visual Verification & POT Evidence](./phase-03-visual-verification-and-pot.md) | Completed |

## Success Criteria

- [x] Nhánh unpaginated `GET /api/admin/library/tests` trả `Cache-Control: no-store` (đồng nhất với nhánh paginated và `/tests/facets`).
- [x] `listening-library-import.test.ts` chứng minh sau khi import 498 file Listening: Admin tổng `498` (`497 ready + 1 draft`), Admin `status=ready` = `497 === studentCatalog.total`, và khi org tự soạn thêm 1 đề chia sẻ `ready` thì Student trả `498` còn Admin vẫn `497 ready / 498 total`.
- [x] `/platform/library/tests` hiển thị rõ sự khác biệt nguồn dữ liệu giữa thư viện hệ thống và mục Luyện tập học viên, hiển thị breakdown `(X đã xuất bản · Y nháp)` khi `status === "all"` và `ready + draft === total` (giữ đúng 1 vùng `aria-live="polite"`), và có nút `"Làm mới"` invalidate prefix `["admin", "library", "tests"]`.
- [x] Toàn bộ local gates pass: `pnpm --filter server exec vitest run src/routes/admin-library.test.ts src/listening-library-import.test.ts`, `pnpm --filter admin test`, `pnpm exec biome check .`, `pnpm check-types`.
- [x] 6 ảnh screenshot `plans/reports/894-admin-library-tests-{1440x900,768x1024,375x812}-{light,dark}.png`, kiểm `320px` không tràn ngang và `Tab`/`Enter` trên nút `"Làm mới"`.

## Red Team Review

### Session — 2026-12-29
**Reviewer:** Fresh-context `code-reviewer` (read-only hostile red-team audit of `plan.md` + 3 phase files against live worktree code).
**Findings:** 10 total (0 Critical, 2 High, 5 Medium, 3 Low) — 10 accepted, 0 rejected.

| # | Severity | Finding | Disposition | Applied To |
|---|---|---|---|---|
| 1 | High | `buildServices` không build và `apps/lms/dist` cũ không có `/platform/`; cần `VITE_SERVER_URL=http://localhost:8100 LMS_REBUILD_PORTALS=1 pnpm --filter lms run build` và assert bundle mới trước khi chụp | Accept | Phase 3 |
| 2 | High | `admin-screenshots.mjs` thiếu `detached: true` + kill process group (`-pid`) và `browser.close()` trong `finally`, dễ để orphan port `8100`/`8101` | Accept | Phase 3 |
| 3 | Medium | Test parity trong `listening-library-import.test.ts` phụ thuộc thứ tự chạy test #2 và chưa cleanup đề org-authored | Accept | Phase 1 |
| 4 | Medium | Thiếu liệt kê các cột `NOT NULL` bắt buộc khi seed `assignment_prompt` (`id, orgId, task, genre, title, prompt`), `assignment_test`, `assignment_test_part` | Accept | Phase 1 |
| 5 | Medium | Native `disabled={query.isFetching}` trên nút `"Làm mới"` đẩy keyboard focus rơi về `document.body` khi nhấn `Enter` | Accept | Phase 2, Phase 3 |
| 6 | Medium | `role="status"` im lặng khi `query.isError && isRefreshing`, và `placeholderData` giữ `total`/`counts` cũ khi đổi bộ lọc `status` | Accept | Phase 2 |
| 7 | Medium | Thiếu ghi rõ env `E2E_API_PORT=8100 E2E_LMS_PORT=8101` và CSRF header `Origin` + `Content-Type` khi seed qua API admin | Accept | Phase 3 |
| 8 | Low | Ghi chú `invalidateQueries({ queryKey: ["admin", "library", "tests"] })` đồng thời invalidate `["admin", "library", "tests", "facets"]` (có chủ đích) | Accept | Phase 2 |
| 9 | Low | Dùng `motion-safe:animate-spin` thay vì `animate-spin` | Accept | Phase 2 |
| 10 | Low | Định nghĩa cơ học kiểm blank frame + chỉnh line ref `admin-library.test.ts` (`313`, `336`, `3519–3530`) | Accept | Phase 1, Phase 3 |

## Validation Log

### Session 1 — 2026-12-29
- `ak plan validate plans/261229-0832-894-fix-admin-library-counts --json`: `valid: true`, `errors: null` (trước và sau khi áp dụng 10 phát hiện red-team).
- `kongming` checkpoint `post-investigation & design fork`: **GO** (phạm vi tối thiểu: `no-store` unpaginated, parity tests 498 đề, UI note + breakdown + nút `"Làm mới"`).
- `kongming` checkpoint `post-plan-gates`: **GO** (cảnh báo rủi ro cao nhất ở Phase 3 build/seed/teardown `capture-894.mjs`, ghi chú thêm `type="button"` và `process.on("SIGINT"|"SIGTERM")` kill process-group).
- Phase 1 Green: `pnpm --filter server exec vitest run src/routes/admin-library.test.ts src/listening-library-import.test.ts` → **64/64 passed**.
- Phase 2 Failure Protocol: khi request đầu lỗi (`data === undefined`), `@tanstack/query-core@5.101.4` reset `status: "pending"` nên `role="status"` hiển thị `"Đang tải danh sách bộ đề…"`. `kongming` chọn Option A: giữ nguyên `index.tsx`, sửa assertion lỗi đầu sang `"Đang tải danh sách bộ đề…"`, và bổ sung test riêng cho refetch lỗi sau khi đã có `data` (`"Đang tải lại danh sách bộ đề…"`).
- Phase 2 Green: `pnpm --filter admin test` → **42/42 files (549/549 tests) passed**; `pnpm exec biome check .` → exit 0; `pnpm check-types` → exit 0 (15/15 Turbo tasks).
- Phase 3 Visual Verification: build `VITE_SERVER_URL=http://localhost:8100 LMS_REBUILD_PORTALS=1 pnpm --filter lms run build`, chụp 6 ảnh `plans/reports/894-admin-library-tests-{1440x900,768x1024,375x812}-{light,dark}.png` (88K–124K), `320px` reflow `320/320`, `Tab`+`Enter` giữ focus trên `"Làm mới"`, không sót listener `8100`/`8101`.
- Local `code-reviewer` (fresh-context): **Approve** (0 Critical, 0 Important, 5 Minor). Đã áp dụng Minor #1–#3 (chặn hover khi `aria-disabled`, cô lập `filters.status === "all"` bằng `draft: 0, ready: 18`, assert `motion-safe:animate-spin`).
