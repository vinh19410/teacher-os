---
title: "Khắc phục race condition settle() vs DataProvider mount trong capture.mjs (#987)"
description: "Thay settle(stepPage) ở vòng chụp app trong capture.mjs bằng hàng rào readiness hai pha (evaluateAppScreenReadiness + waitForAppScreenReady) trong harness-lib.mjs, kèm bộ unit test thuần Node (bao gồm node:vm) và live verification trên Chromium."
status: completed
priority: P1
effort: "2h"
tags: [bug, design-compare, harness, race-condition]
created: 2026-11-30
issue: 987
branch: vinh19410/fix-design-compare-settle-in-capture.mjs-races-d
---

# Khắc phục race condition `settle()` vs `DataProvider` mount trong `capture.mjs` (#987)

Issue: [#987](https://github.com/vinh19410/teacher-os/issues/987)

## Outcome

- Vòng chụp ảnh `app` trong `scripts/design-compare/capture.mjs` không còn kết thúc sớm giữa chuỗi waterfall bất đồng bộ (`load` -> lazy chunk -> `beforeLoad` `get-session` -> `DataProvider` `GET /api/kernel` -> query phụ) trên cold `BrowserContext` và máy chia sẻ nhiều worktree.
- Các màn không có `appSteps` (như `t-student-detail`) và các màn dùng phím tắt không auto-wait (như `t-search` bấm `ControlOrMeta+k`) chỉ đi tới `runSteps` và `shoot()` sau khi UI thật đã mount xong landmark nội dung trên đúng origin/portal và không còn `#boot-status`, `WorkspaceLoadingSkeleton`, `svg.animate-spin`, `aria-busy="true"`, hoặc placeholder `"Đang tải…"`, cùng một lượt settle hậu-mount (`document.fonts.ready` + `networkidle` tối đa 1 lần mỗi document với headroom + double-`rAF` + re-check).
- Không nới lỏng hoặc gỡ bỏ `assertNonBlankPngFile` / `inspectPngBuffer`, không đụng code ứng dụng (`apps/web`, `apps/student`, `apps/lms`, `packages/ui`), và giữ `pnpm test:design-compare` chạy thuần Node (không cần Playwright Chromium trên CI).

## Advisor Scope Lock (`--advice`)

- **Locked Scope (chỉ 3 file kỹ thuật + artifacts kế hoạch/changelog/journal):**
  1. `scripts/design-compare/harness-lib.mjs`: export `evaluateAppScreenReadiness(authMode, env)` và `waitForAppScreenReady(page, opts)`, cùng nâng cấp `redactLog` che cả token percent-encoded.
  2. `scripts/design-compare/capture.mjs`: import `waitForAppScreenReady` và thay `await settle(stepPage)` tại dòng 849 trong vòng lặp `app` bằng `await waitForAppScreenReady(stepPage, { auth: sc.auth, origin: LMS })`.
  3. `scripts/design-compare.test.mjs`: bổ sung unit test thuần Node (bao gồm `vm.runInNewContext` cho serialization sạch, toàn bộ Check 1-6, ancestor `opacity: 0`, hidden form `/login`, bỏ qua Sonner toaster, các màn lỗi chặn, fail-fast redirect/cross-origin/fatal/page-closed, `idleBudget <= 0` không treo `timeout: 0`, reset `networkIdleAttempted` khi transient nav error ở Phase 2, timeout single-line + redact log thường & percent-encoded, validate tham số).
- **Explicit Non-Goals:**
  - Không sửa `assertNonBlankPngFile` hay `inspectPngBuffer` (giữ nguyên mọi ngưỡng pixel check).
  - Không sửa app/UI code (`apps/web`, `apps/student`, `apps/lms`, `packages/ui`).
  - Không sửa `settle(page)` của nhánh `design` (`capture.mjs:959`), `runSteps`, `screens.json`, hoặc `apps/e2e/scripts/design-seed.ts`.
  - Không bump `package.json` trên beta PR; không thêm dependency mới; không chạy full E2E suite ở local; không commit ảnh PNG dưới `plans/261020-1446-378-redesign-design-v2/screenshots/`.

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: TDD Unit Tests & Readiness Barrier Implementation](./phase-01-start.md) | Pending |
| 2 | [Phase 2: Live Verification, Review & Beta Ship](./phase-02-verify-and-ship.md) | Pending |

## Acceptance Criteria

- [x] `evaluateAppScreenReadiness` chạy hoàn toàn độc lập khi serialize vào `page.evaluate` (không tham chiếu closure/biến module ngoài, được chứng minh bằng test `node:vm`), có guard `doc.body`, và kiểm tra đủ 6 tầng (`#boot-status`, `workspace-loading-skeleton`, các màn lỗi chặn / blocking `[role="alert"] h1`, `svg.animate-spin`, landmark nội dung theo `auth` bỏ qua Sonner toaster, `aria-busy` và leaf `"Đang tải…"`).
- [x] `waitForAppScreenReady` (mặc định `timeoutMs = 30_000`, `settleTimeoutMs = 4_000`) kiểm tra `isClosed()` + khớp `origin` và allowlist portal theo `auth`, poll readiness tới khi thật sự mount xong, chỉ gọi `networkidle` khi `idleBudget >= 50` (tối đa 1 lần mỗi document, reset nếu document đổi do transient navigation error ở Phase 2), chạy `document.fonts.ready` + double-`rAF` + final re-check, và luôn ném lỗi 1 dòng đã redact (kể cả token percent-encoded).
- [x] `scripts/design-compare/capture.mjs` dùng `waitForAppScreenReady(stepPage, { auth: sc.auth, origin: LMS })` ở vòng chụp `app` (giữ nguyên `settle(page)` cho `design` và giữ nguyên `assertNonBlankPngFile`).
- [x] `pnpm test:design-compare`, `pnpm exec biome check .`, `pnpm check-types` đều exit `0`.
- [x] Live verification trên Chromium: `node scripts/design-compare/capture.mjs --side app --force --screens t-student-detail` pass 6/6 (`0 lỗi`, không có `errors.log`, ảnh thật không phải skeleton/spinner) và 13 màn đại diện (`t-dashboard`, `t-invoice`, `t-tuition`, `t-attendance`, `t-profile`, `t-search`, `s-dashboard`, `s-vocab-catalog`, `s-classes`, `s-quiz-reading`, `login-teacher`, `login-reset`, `pay`) pass `0 lỗi` (cùng 22 màn còn lại = 36/36 màn, 216 ảnh, 0 lỗi).

## Red Team Review

### Session — 2026-11-30
**Findings:** 11 tổng hợp từ 2 reviewer độc lập (Security Adversary: 6; Assumption Destroyer: 5) — toàn bộ đều có bằng chứng `file:line` xác thực và đều được **Accept** (nhóm trùng chủ đề được gộp vào 8 cập nhật cụ thể trong `phase-01` và `phase-02`):
**Severity breakdown:** 1 Critical, 6 High, 4 Medium (sau khi gộp trùng: 8 hạng mục hành động đã áp dụng trực tiếp vào phase files).

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | `idleBudget <= 0` truyền `timeout: 0` vào Playwright `waitForLoadState("networkidle")` gây treo vô hạn trên màn polling (`pay`, `t-invoice`), kèm `timeoutMs = 20_000` quá chật cho cold context | Critical / High | Accept | Phase 1 (Task 1.1, 1.2) |
| 2 | `assertPortalUrlMatchesAuth` thiếu neo `origin` (`LMS`) và allowlist root routes cho `auth: null` | High | Accept | Phase 1 (Task 1.1, 1.2, 1.3) |
| 3 | Secret percent-encoded trong `returnUrl` (`%3Ftoken%3D`, `%2Fpay%2F`) lọt qua `redactLog` và `res.fatal` có thể chèn `\r\n`/control chars | High | Accept | Phase 1 (Task 1.1, 1.2) |
| 4 | Check 3 & 5 bỏ sót màn lỗi chặn thực tế (`AccountBlockedView`, `StudentErrorView`, `AttemptReviewError`, `NotFoundPage`, `/pay` lỗi) | High | Accept | Phase 1 (Task 1.1, 1.2) |
| 5 | Waterfall không có loading marker trên `s-dashboard` & `t-tuition` (`lazy(RevenueChart)` trong `<Suspense fallback={null}>`) → nâng `settleTimeoutMs = 4_000` và thêm `t-tuition`, `t-attendance` vào live verify | High | Accept | Phase 1 (Task 1.2), Phase 2 (Task 2.1) |
| 6 | Cờ `networkIdleAttempted` cần reset khi Phase 2 bắt transient navigation error (document mới thay thế) nhưng giữ nguyên khi re-check cùng document | High | Accept | Phase 1 (Task 1.1, 1.2) |
| 7 | Guard `if (!doc || !doc.body)` ở đầu `evaluateAppScreenReadiness` và loại `[data-sonner-toaster]` khỏi Check 5 (`auth: null`) | Medium | Accept | Phase 1 (Task 1.1, 1.2) |
| 8 | Làm rõ POT dạng command + output (theo `AGENTS.md` cho harness/infra), fix verify `verdict.md` đã tồn tại và làm rõ `ak plan update --linked-pr` vs `Closes #987` trong PR body | Medium | Accept | Phase 2 (Task 2.1, 2.2) |

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-verify-and-ship.md`
- Decision deltas checked: 8
- Reconciled stale references: 8 (cập nhật đồng bộ chữ ký `{ auth, origin }`, `timeoutMs = 30_000`, `settleTimeoutMs = 4_000`, `idleBudget >= 50`, reset cờ khi nav error ở Phase 2, danh sách 13 màn live verification và quy chuẩn POT across `plan.md`, `phase-01-start.md`, `phase-02-verify-and-ship.md`)
- Unresolved contradictions: 0

## Validation Log

### Session 1 — 2026-11-30
**Trigger:** Tự động xác minh sau Red-Team và trước khi triển khai theo `/ak-vibe`.
**Questions asked:** 0 (mọi quyết định đã được chốt từ issue #987, `AGENTS.md`, và tư vấn `kongming` + bằng chứng codebase).

### Verification Results
- **Tier:** Light (2 phases)
- **Claims checked:** 10 (`scripts/design-compare/capture.mjs:458-465,848-868,959`, `scripts/design-compare/harness-lib.mjs:156-240,351-366,649-667`, `apps/lms/src/routes-matcher.ts:4-15`, `apps/lms/src/routes/pay.$token.tsx:64-99`, `apps/web/src/routes/_auth/tuition/index.tsx:34-38`, `apps/student/src/routes/_auth/index.tsx:80-189`, `plans/261020-1446-378-redesign-design-v2/screenshots/verdict.md`, `.github/workflows/quality.yml:135`)
- **Verified:** 10 | **Failed:** 0 | **Unverified:** 0

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-verify-and-ship.md`
- Decision deltas checked: 8
- Reconciled stale references: 0 (đã đồng bộ ngay sau Red-Team)
- Unresolved contradictions: 0

<!-- slug: 987-fix-design-compare-settle-race -->
