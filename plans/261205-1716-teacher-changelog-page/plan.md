---
title: "Thêm trang Nhật ký cập nhật hiển thị CHANGELOG.md ở mode giáo viên"
description: "Thêm route /_auth/changelog trong apps/web đọc CHANGELOG.md lúc build qua virtual:changelog-raw (lazy chunk), bộ lọc URL (?q=&type=&month=), điều hướng sidebar + VersionBadge và đồng bộ route matcher apps/lms."
status: in-progress
priority: P1
effort: "3 phases"
branch: vinh19410/feat-teacher-changelog-page
mode: beta
route: feature
tags: [web, changelog, ui, router]
created: 2026-12-05
---

# Plan — Trang Nhật ký cập nhật giáo viên (`/teacher/changelog`)

## Outcome

Giáo viên, trợ giảng và giáo viên chủ nhiệm truy cập trang `/teacher/changelog` từ mục **"Nhật ký cập nhật"** cuối nhóm **Kinh doanh** trên sidebar, tìm kiếm ⌘K, hoặc bấm trực tiếp vào badge phiên bản (`VersionBadge`, `v{__APP_VERSION__}`) ở chân sidebar. Trang hiển thị đầy đủ lịch sử thay đổi từ `CHANGELOG.md` gốc của repo theo nhóm ngày (mới nhất lên đầu), hỗ trợ tìm kiếm tiếng Việt không dấu (debounce 300ms), lọc theo loại thay đổi và tháng đồng bộ trên URL (`?q=&type=&month=`), phân lô hiển thị 10 ngày/lượt và tương thích Light/Dark ở các viewport `1440×900`, `768×1024`, `375×812` và `320px`.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  1. Virtual module `virtual:changelog-raw` (`apps/web/src/lib/changelog-plugin.ts`) gắn vào `apps/web/vite.config.ts` và `apps/web/vitest.config.ts`, khai báo TypeScript trong `apps/web/src/vite-env.d.ts`, cập nhật cache invalidation ở `apps/web/turbo.json` và `packages/infra/alchemy.run.ts`.
  2. Pure TypeScript parser (`apps/web/src/lib/changelog-parser.ts`, tách `normalizeVi` thuần sang `apps/web/src/lib/normalize-vi.ts`) tách `## YYYY-MM-DD`, chuẩn hóa & gộp `###` theo 5 nhóm (`added | changed | fixed | removed | other`), bullet 2 cấp (`- ` / `+- ` và `  - `), bỏ preamble dev (dòng 1–11) và `---` thừa; inline tokenizer dùng placeholder/sentinel substitution (bold lồng code, italic, inline code theo CommonMark, issue ref `(#123)`), không dùng `dangerouslySetInnerHTML`, kèm dọn typo backtick thừa ở `CHANGELOG.md:372`.
  3. Lazy route `/_auth/changelog` (`apps/web/src/routes/_auth/changelog.tsx`) chỉ export `Route` và re-export `validateChangelogSearch` từ `apps/web/src/lib/changelog-search.ts`, tách view sang `apps/web/src/components/changelog/` tuân thủ `DESIGN.md` & `REVIEW.md`.
  4. Navigation & parity: mở rộng `ShellLinkProps` hỗ trợ `"data-testid"` và `footerSlot` hỗ trợ `closeDrawer` trên mobile, ẩn `VersionBadge` khỏi layout & Tab order khi sidebar desktop thu gọn (`lg:hidden`), nâng `VersionBadge` thành link `/changelog`, thêm mục sidebar `"Nhật ký cập nhật"` (không bị `FINANCE_NAV_KEY_MAP` ẩn), cập nhật `ACTIVE_KEY_BY_PREFIX`, `ROUTE_CRUMBS`, `apps/web/src/routes-matcher.ts` (`VALID_EXACT_ROUTES`), và `apps/lms/src/routes-matcher.ts` (`VALID_TEACHER_EXACT_ROUTES`).
  5. Unit test TDD (bao gồm smoke test parse `CHANGELOG.md` thật), kiểm tra tách bundle chunk (`virtual:changelog-raw` không lọt vào main entry), `pnpm design:compare`, focused E2E `apps/e2e/specs/teacher-changelog.spec.ts` + `sidebar-collapse.spec.ts`, POT screenshots và ship beta lên `develop`.
- **Explicit Non-Goals:**
  - Không thêm API backend `/api/changelog`, migration D1 hay fetch GitHub API runtime.
  - Không thêm trang changelog cho `apps/student`, `apps/admin`, `apps/landing`, hay `apps/profile`.
  - Không gắn external link GitHub clickable cho `(#123)` (repo private).
  - Không làm popup "Có gì mới" hay unread badge `localStorage`.
  - Không viết lại văn phong lịch sử `CHANGELOG.md` (chỉ sửa typo 1 backtick thừa ở dòng 372).

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Build Pipeline, Cache Freshness & Pure TS Parser (TDD)](./phase-01-start.md) | Completed |
| 2 | [Changelog UI Components & Lazy Route (TDD)](./phase-02-changelog-ui-and-route.md) | Completed |
| 3 | [Navigation, VersionBadge, Route Parity & Verification](./phase-03-navigation-routing-and-verification.md) | Completed |

## Acceptance Criteria

- [x] `CHANGELOG.md` dòng 372 hết lỗi lẻ backtick; `parseChangelog` parse sạch toàn bộ `CHANGELOG.md` thật (`>= 71` ngày, bao gồm dòng 91, 372, 563, 613) và tokenizer không dùng `dangerouslySetInnerHTML`.
- [x] `virtual:changelog-raw` hoạt động trên Vite dev/build và Vitest; `apps/web/turbo.json` invalidates `build` & `test` khi `CHANGELOG.md` đổi; `packages/infra/alchemy.run.ts` xử lý invalidation phía `lms`.
- [x] Trang `/teacher/changelog` render đầy đủ nhóm ngày + nhóm thay đổi + bullet 2 cấp + inline formatting; tìm kiếm không dấu debounce 300ms, lọc loại (`ChipFilter` có count `aria-hidden`) và lọc tháng (`Select`) đồng bộ URL `?q=&type=&month=`.
- [x] Tuân thủ `DESIGN.md` & `REVIEW.md`: không dùng `variant="destructive"` cho `Removed`, card lọc gập được dưới `< lg` kèm badge số filter, `"Xóa bộ lọc"`, 1 vùng `aria-live="polite"`, `[overflow-wrap:anywhere]` cho token dài, không tràn ngang ở `320px/375px/768px/1440px` trên Light & Dark.
- [x] Chunk `virtual:changelog-raw` chỉ nằm trong lazy chunk của route `changelog`, 0 B lọt vào main entry chunk.
- [x] Mục **"Nhật ký cập nhật"** xuất hiện cuối nhóm **Kinh doanh** (hiển thị với mọi vai trò teacher/ta/class_teacher), có trong ⌘K, highlight đúng `activeKey`, breadcrumb hiển thị `Cô Mỹ Dạy Tiếng Anh › Nhật ký cập nhật`, và `VersionBadge` click điều hướng tới `/changelog` (không tạo focus stop ẩn khi collapsed desktop, tự đóng drawer mobile khi click).
- [x] Direct load `GET /teacher/changelog` trả HTTP 200 ở cả `apps/web` và `apps/lms`.
- [ ] Pass toàn bộ gates: `pnpm check`, `pnpm check-types`, `pnpm test`, `design:compare`, focused E2E (`teacher-changelog.spec.ts`, `sidebar-collapse.spec.ts`), code review + PR review + POT comment trên GitHub issue (đang hoàn tất bước Ship beta, PR review & POT).

## Red Team Review

### Session — 2026-12-05
**Findings:** 12 từ 2 reviewers độc lập (9 unique sau khi gộp trùng; 8 accepted, 1 rejected)
**Severity breakdown:** 2 Critical, 5 High, 5 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---|---|---|---|
| 1 | Static JS chunk của private `CHANGELOG.md` + non-finance role access | Critical | Reject | `plan.md` (giữ non-goal & locked scope từ `kongming` checkpoint 1: `CHANGELOG.md` không chứa secret/PII, thêm cảnh báo trong `DESIGN.md`) |
| 2 | `VersionBadge` trong `lg:sr-only` tạo invisible Tab stop + drawer mobile kẹt khi click cùng route | Critical | Accept | Phase 3 Task 3.1 (`lg:hidden` + `footerSlot` `closeDrawer`) |
| 3 | Alchemy `memo` cache invalidation & Turbo `test` inheritance | High | Accept | Phase 1 Task 1.3 |
| 4 | `**bold**` chứa `` `code` `` bị gãy nếu tách fragment trước khi match `**` | High | Accept | Phase 1 Task 1.4 & 1.5 (sentinel substitution + test dòng 16, 36, 563, 912) |
| 5 | Import `normalizeVi` từ `search-index.ts` kéo router/UI/env validation | High | Accept | Phase 1 Task 1.5 (`apps/web/src/lib/normalize-vi.ts`) |
| 6 | Duplicate `###` headings trong cùng ngày không được gộp bắt buộc | High | Accept | Phase 1 Task 1.4 & 1.5 (bắt buộc gộp theo category + test `2026-11-17`, `2026-09-25`) |
| 7 | `validateChangelogSearch` đặt trong route file dễ tạo circular import vỡ `autoCodeSplitting` + `<Select>` desync tháng lạ | Medium | Accept | Phase 2 Task 2.1–2.3 (`apps/web/src/lib/changelog-search.ts` + fallback `<option>`) |
| 8 | Thiếu cổng `pnpm design:compare` cho thay đổi shell UI | Medium | Accept | Phase 3 Task 3.3 & `plan.md` |

## Validation Log

### Verification Results
- **Tier:** Standard (3 phases)
- **Claims checked:** 18 (file paths, symbols, `ShellLinkProps`, `routes-matcher`, `code-splitting-guard`, `alchemy.run.ts`, `CHANGELOG.md` line numbers)
- **Verified:** 18 | **Failed:** 0 | **Unverified:** 0

### Whole-Plan Consistency Sweep
- Files reread: `plan.md`, `phase-01-start.md`, `phase-02-changelog-ui-and-route.md`, `phase-03-navigation-routing-and-verification.md`
- Decision deltas checked: 7 (`normalize-vi.ts`, sentinel tokenizer, mandatory section merge, `changelog-search.ts`, `<Select>` fallback option, `lg:hidden` + `closeDrawer`, `design:compare`)
- Reconciled stale references: 4
- Unresolved contradictions: 0

## Verification & Rollback

- **Verification:** `pnpm check`, `pnpm check-types`, `pnpm test`, `VITE_SERVER_URL=http://localhost:8000 pnpm --filter web build` (bundle split check), focused E2E specs với port 8100–8105, screenshot 3 viewport Light/Dark.
- **Rollback:** Revert PR/commit; thay đổi thuần frontend + config build/deploy, không đụng D1 schema hay data.

<!-- slug: teacher-changelog-page -->
