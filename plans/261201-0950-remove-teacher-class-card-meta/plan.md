---
title: "refactor(web): bỏ cụm metadata trên card lớp học teacher mode"
description: "Loại bỏ cụm Band · Kỹ năng · Hình thức (classMeta(c)) khỏi góc phải trên card lớp học tại /classes trong teacher mode, giữ nguyên bộ lọc và classMeta cho trang học viên, ship qua Beta và Stable."
status: completed
priority: P2
effort: "1h"
issue: 1117
branch: vinh19410/remove-teacher-class-card
tags: [web, classes, ui, e2e]
created: 2026-12-01
---

# refactor(web): bỏ cụm metadata trên card lớp học teacher mode

## Outcome

Mỗi card lớp học ở trang `/classes` (`apps/web/src/routes/_auth/classes/index.tsx`) chỉ còn hiển thị `STT · Loại lớp` (`01 · IELTS`, `02 · Giao tiếp`) ở dòng đầu tiên; cụm metadata `Band · Kỹ năng · Hình thức` (`classMeta(c)`) ở góc phải trên được gỡ bỏ hoàn toàn. Bộ lọc chip (`Tất cả`, `Trực tuyến`, `Trực tiếp`, `Đang học`, `Tạm dừng`) và hiển thị `classMeta(c)` ở các trang học viên vẫn hoạt động nguyên vẹn.

## Locked Scope & Non-Goals

- **In scope:**
  - `apps/web/src/routes/_auth/classes/index.tsx` (gỡ `classMeta(c)` và đơn giản hoá dòng header card).
  - `apps/web/src/routes/_auth/classes/index.test.tsx` (TDD unit test xác nhận ẩn `Band · Kỹ năng · Hình thức` và giữ bộ lọc).
  - `apps/e2e/specs/class-operations.spec.ts` (E2E test + chụp 6 ảnh POT 3 viewport Light/Dark vào `plans/reports/`).
  - `DESIGN.md`, `CHANGELOG.md`, `plans/journals/26-12-01-remove-teacher-class-card-meta-*.md`, và thư mục plan này.
- **Non-goals:**
  - Không sửa hoặc xoá `classMeta()` trong `apps/web/src/lib/mock-data.ts` (đang dùng ở `/students` và `/students/$studentId`).
  - Không đụng `apps/student`, trang chi tiết lớp `$classId.tsx`, modal tạo/sửa lớp, `search-index.ts`, hay `package.json`.
  - Không chạy full E2E ở local (`AGENTS.md`); chỉ chạy spec lẻ `apps/e2e/specs/class-operations.spec.ts` với port `8100–8105`.

## Red-Team Summary

- **Assumptions:** Kiểm tra toàn repo bằng `git grep` xác nhận chỉ `apps/web/src/routes/_auth/classes/index.tsx:153` render `classMeta(c)` trên card lớp teacher mode.
- **Failure:** Bộ lọc `Trực tuyến` / `Trực tiếp` đọc trực tiếp `c.mode` từ kernel state nên không bị ảnh hưởng khi bỏ `classMeta(c)` khỏi DOM; bỏ `flex justify-between` giúp header card gọn và không thừa khoảng trống flex.
- **Scope:** Chỉ chạm UI danh sách lớp giáo viên, tests liên quan, docs/changelog/journal/plan/POT.
- **Security:** Thay đổi hiển thị UI thuần túy, không thay đổi auth, API hay phơi bày dữ liệu nhạy cảm.

## Architecture / Flow

```mermaid
flowchart LR
    A[TDD Red: index.test.tsx] --> B[Green: classes/index.tsx bỏ classMeta]
    B --> C[E2E class-operations.spec.ts + 6 POT PNGs]
    C --> D[Local Gates + Code Review + Docs]
    D --> E[Beta PR -> develop + Deploy Staging]
    E --> F[Stable Release PR -> main + Deploy Production]
    F --> G[POT Comment on Issue]
```

## Phases

| # | Phase | Status |
|---|---|---|
| 1 | [Phase 1: Remove Class Card Meta & Verify](./phase-01-remove-class-card-meta.md) | Done |
| 2 | [Phase 2: Review, Docs, Ship Beta & Stable](./phase-02-review-ship-both.md) | In Progress |

## Acceptance Criteria

- [x] Card lớp học ở `/classes` (teacher mode) không còn hiển thị cụm `Band · Kỹ năng · Hình thức` (`classMeta(c)`), chỉ giữ `STT · Loại lớp` (`01 · IELTS`, `02 · Giao tiếp`) ở dòng đầu.
- [x] Bộ lọc `Tất cả`, `Trực tuyến`, `Trực tiếp`, `Đang học`, `Tạm dừng` hoạt động đúng sau khi gỡ cụm text; `classMeta` ở `/students` và `/students/$studentId` không bị ảnh hưởng.
- [x] Unit tests (`index.test.tsx`, `mock-data.test.ts`), `pnpm --filter web test`, `pnpm exec biome check .`, `pnpm check-types`, và E2E `apps/e2e/specs/class-operations.spec.ts` (kèm kiểm tra 3 viewport + 320px reflow + keyboard focus + Light/Dark) đều pass.
- [ ] Beta PR merge vào `develop` và `Deploy Staging` xanh; Stable release PR merge vào `main` và `CI` + `Deploy Production` (gồm E2E 6 shards) xanh; comment POT kèm 6 ảnh permalink đã đăng lên GitHub issue.

<!-- slug: remove-teacher-class-card-meta -->
