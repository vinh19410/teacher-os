---
title: "feat(ui,web,student,admin,lms): tối ưu kích thước và chuẩn hóa các nút quay lại"
description: "Chuẩn hóa toàn bộ nút/link quay lại trên 4 React portals (web, student, admin, lms) bằng primitive dùng chung @teacher-os/ui/components/back-button với vùng chạm >= 44px mobile và >= 36-40px desktop, bỏ tiền tố text '← ' và thay bằng BackButtonIcon aria-hidden."
status: completed
priority: P2
effort: "3h"
issue: 1123
branch: vinh19410/fix-enlarge-back-buttons
tags: [ui, web, student, admin, lms, a11y, e2e]
created: 2026-12-01
---

# feat(ui,web,student,admin,lms): tối ưu kích thước và chuẩn hóa các nút quay lại

## Outcome

Người dùng trên cả 4 cổng ứng dụng React (`web`, `student`, `admin`, `lms`) có nút quay lại (back button) đồng nhất, dễ nhận diện bằng viền `border-input` (≥ 3:1 trên cả Light và Dark theme) và đủ lớn để thao tác thuận tiện (`min-h-11` = 44px trên mobile / `sm:min-h-10` = 40px trên desktop cho nút đầu trang, card not-found, auth; `min-h-10` = 40px mobile / `sm:min-h-9` = 36px desktop cho sticky header và modal toolbar). Ký tự mũi tên `"← "` được thay hoàn toàn bằng `<BackButtonIcon />` (`aria-hidden="true"`) để giữ accessible name sạch cho screen reader và test selector.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - Primitive dùng chung `packages/ui/src/components/back-button.tsx` (`backButtonVariants`, `BackButtonIcon`, `BackButton`) + unit test `packages/ui/src/components/back-button.test.tsx`.
  - Migrate toàn bộ Category A (bare text links), Category B (ghost/outline `sm` buttons + sticky headers), Category C (6 trang breadcrumb `assignments/*` & `exam-import-screen.tsx` giữ nguyên 0 Tab stop phát sinh), Category D1 (auth back links ở `web`, `student`, `admin`, `lms`), `ShadowingLessonWorkspace` (bỏ `hidden sm:inline`), `QuizLoadError`, 6 chỗ `placement-*`, dời `syllabus/$syllabusId` lên top-left trên `PageHead`, và bổ sung nút quay lại trên `assignments/$assignmentId`.
  - Cập nhật 2 unit test files và 9 E2E spec files bị ảnh hưởng bởi việc bỏ `"← "`, cùng mục quy ước trong `DESIGN.md`.
- **Explicit Non-Goals:**
  - Không sửa microsite HTML/CSS tĩnh `apps/profile/public/kiem-tra-dau-vao/index.html` & `test.css`.
  - Không sửa điều hướng phân trang / bước trước-sau (`schedule.tsx` `"← Tuần trước"`, `month-calendar-section.tsx`, `date-picker-input.tsx`, `pagination-bar.tsx`, `practice/pager.tsx`, `blob-document-view.tsx`, `session-detail-view.tsx` `Buổi trước`/`Buổi tiếp theo`, `attendance.tsx` `Quay lại hôm nay`).
  - Không sửa các nút Cancel / Wizard / Secondary CTA `<Button>` đã có kích thước ≥ 36px (`quiz-lifecycle-dialogs.tsx`, `fill-missing-confirm.tsx`, `session-actions-modal.tsx`, `import-syllabus-modal.tsx`, `practice-intro-screen.tsx`, `vocab-summary.tsx`, `onboarding-wizard.tsx`, `assignments/preview.tsx` CTA phải, `assignments/tests/preview.tsx` CTA phải).
  - Không sửa `buttonVariants` gốc trong `packages/ui/src/components/button.tsx` hay `web-kit/button.tsx`, cũng không sửa topbar `<Breadcrumbs>` hay sidebar nav.

## Architecture / Flow

```mermaid
flowchart TD
    UI["@teacher-os/ui/components/back-button<br/>backButtonVariants · BackButtonIcon · BackButton"] --> Web["apps/web<br/>routes + modals + auth + breadcrumbs"]
    UI --> Student["apps/student<br/>routes + quiz headers + placement + auth"]
    UI --> Admin["apps/admin<br/>library + auth"]
    UI --> LMS["apps/lms<br/>auth forms"]
    UI --> SharedQuiz["packages/ui<br/>ShadowingLessonWorkspace"]
```

## Phases

| Phase | Mô tả | Trạng thái | File |
|---|---|---|---|
| Phase 1 | Tạo primitive dùng chung `BackButton` theo TDD | done | [phase-01-shared-back-button.md](./phase-01-shared-back-button.md) |
| Phase 2 | Migrate toàn bộ back button trong `apps/web` | done | [phase-02-migrate-web-portal.md](./phase-02-migrate-web-portal.md) |
| Phase 3 | Migrate toàn bộ back button trong `apps/student` | done | [phase-03-migrate-student-portal.md](./phase-03-migrate-student-portal.md) |
| Phase 4 | Migrate `apps/admin`, `apps/lms`, và `packages/ui` | done | [phase-04-migrate-admin-lms-and-ui.md](./phase-04-migrate-admin-lms-and-ui.md) |
| Phase 5 | Cập nhật unit tests, E2E specs, và `DESIGN.md` | done | [phase-05-update-tests-and-docs.md](./phase-05-update-tests-and-docs.md) |
| Phase 6 | Chạy E2E lẻ, chụp ảnh POT, review, ship beta, merge & CI | done | [phase-06-verify-review-ship-pot.md](./phase-06-verify-review-ship-pot.md) |

## Acceptance Criteria

- [x] `@teacher-os/ui/components/back-button` cung cấp `backButtonVariants` (`default` `min-h-11 sm:min-h-10`, `compact` `min-h-10 sm:min-h-9`), `BackButtonIcon` (`aria-hidden="true"`), và `BackButton`, đạt test unit xanh.
- [x] Tất cả các nút/link quay lại trong phạm vi khóa ở `apps/web`, `apps/student`, `apps/admin`, `apps/lms`, và `packages/ui` đều dùng primitive mới với viền `border-input`, không còn negative margin `-ml-3`/`-ml-2`/`-ml-1`, không còn `focus-visible:outline-hot`, và không còn ký tự `"← "` trong accessible name.
- [x] `syllabus/$syllabusId` có nút `"Giáo trình"` nằm góc trên trái phía trên `PageHead`; `assignments/$assignmentId` có nút `"Bài tập"` phía trên `<Card>`; 6 trang breadcrumb ở `apps/web` giữ nguyên 0 Tab stop phát sinh trước nút đầu trang.
- [x] `ShadowingLessonWorkspace` hiển thị đầy đủ nhãn `"Quay lại"` cả trên mobile (`<640px`).
- [x] `pnpm exec biome check .`, `pnpm check-types`, `pnpm test`, 13 E2E specs mục tiêu, và kiểm tra thị giác Light/Dark trên 3 viewport (`1440×900`, `768×1024`, `375×812`) đều pass.
- [ ] PR vào `develop` được review, merge, CI + `deploy-staging.yml` xanh, và issue nguồn có comment POT đầy đủ kèm ảnh chụp.
