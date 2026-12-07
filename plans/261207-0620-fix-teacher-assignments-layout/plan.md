---
title: "Redesign Teacher Class Assignments Layout for Narrow Columns"
status: completed
mode: both
route: bugfix
branch: vinh19410/fix-teacher-assignments-layout
base: origin/develop
created: 2026-12-07
---

# Plan — Redesign Teacher Class Assignments Layout (`ClassAssignmentsTab`)

## Outcome
Phân bổ lại giao diện section **Bài đã giao lớp này** (`apps/web/src/components/classes/class-assignments-tab.tsx`) ở chế độ giáo viên bằng container query (`@container`) và bố cục 2 tầng để hiển thị đầy đủ tiêu đề, hạn nộp, tiến độ nộp, phạm vi giao, tag buổi/`+ Writing`, badge trạng thái, thanh tiến độ và hàng chi tiết học viên ở mọi kích thước màn hình (bao gồm cột 50% ở `1280px`–`1440px` và mobile `320px`–`375px`).

## Proven Root Cause
1. Trên `/classes/$classId`, `ClassAssignmentsTab` nằm trong lưới `xl:grid-cols-2` (`apps/web/src/routes/_auth/classes/$classId.tsx:668`) bên trong `AppShell` (`max-w-6xl`), nên ở desktop `1280px`–`1440px` chiều rộng thẻ chỉ khoảng `476px`–`543px` (`404px`–`471px` bên trong nút accordion).
2. `class-assignments-tab.tsx` dùng viewport breakpoint (`sm:` = `>= 640px`) thay vì container query (`@container`), ép toàn bộ icon, tiêu đề (`truncate`), metadata, tag (`Buổi ...`, `+ Writing`, `StatusTag`), thanh progress `w-24` và chevron lên một hàng (`sm:flex-nowrap`), làm tiêu đề bị cắt thành `Min...`/`Les...`, hạn nộp xuống dòng từng chữ và đè/chèn nhau.
3. Thanh progress (`hidden w-24 sm:block`) bị ẩn hoàn toàn trên màn hình `< 640px`, còn `.sub-row` dùng `sm:flex-row` và `truncate` tên học viên ngay cả trong cột 50% chật hẹp.

## Constraints & Non-Goals
- Giữ nguyên bố cục `xl:grid-cols-2` 50/50 trong `apps/web/src/routes/_auth/classes/$classId.tsx`.
- Giữ nguyên contract selector hiện có: `#assigned-list`, `article.assign-item` (`assign-item` đứng đầu `className`), `button[aria-expanded]`, `#assign-summary`, `#list-assign-btn`, `.sub-row`, `[data-testid^="assign-missing-students-"]`, nội dung chuỗi `Hạn ...`, `X/Y đã nộp`, `Giao X/Y HV`.
- Không thêm dependency ngoài, không hard-code hex màu mới, không dùng block element bên trong `<button>`.
- Không chạy full E2E suite ở local (`AGENTS.md`); chỉ chạy `class-assign.spec.ts` với port `8100`–`8105`.

## Acceptance Criteria
- [x] Root `<Section>` của `ClassAssignmentsTab` sử dụng `@container`, header wrap gọn ở mọi chiều rộng hẹp.
- [x] Nút accordion dùng bố cục 2 tầng (`flex-col`, không `sm:flex-nowrap` / `sm:basis-0`), tiêu đề dùng `break-words` không `truncate`, hiển thị đầy đủ hạn nộp + `X/Y đã nộp` + `Giao X/Y HV` (khi có), tầng 2 chứa `StatusTag` + `Tag` buổi + `+ Writing` + thanh progress hiển thị ở mọi kích thước màn hình.
- [x] `.sub-row` chuyển sang `@xl:flex-row`, tên học viên dùng `break-words` không `truncate`.
- [x] Thanh thiếu học viên dùng `basis-[12rem]` tránh ép chữ cạnh nút `Giao bổ sung`.
- [x] Targeted E2E (`class-assign.spec.ts`) xác minh hình học tại `1440×900`, `1280×800`, `768×1024`, `375×812`, `320×812` (Light & Dark): không overflow, tiêu đề không bị cắt ellipsis, không chồng lấn bounding box, thanh progress luôn hiển thị.
- [x] `pnpm design:compare` (`t-class-detail`), `pnpm --filter web test`, `pnpm check-types`, `pnpm exec biome check .` đều pass; POT, `DESIGN.md`, `CHANGELOG.md` đầy đủ; Beta (`develop`) và Stable (`main`) đều xanh CI.

## Phases
- [Phase 01: TDD Redesign of ClassAssignmentsTab](phase-01-redesign-class-assignments-tab.md)
- [Phase 02: E2E Geometric Verification, Visual QA & Dual-Stage Ship](phase-02-e2e-visual-qa-and-dual-ship.md)

## Validation & 4-Persona Red-Team Summary
- **Validation:** Kế hoạch đáp ứng đầy đủ contract selector (E2E & unit tests), HTML phrasing semantics trong `<button>`, container query placement (`@container` trên host, `@xs`/`@sm`/`@xl` trên descendant), và rollback đơn giản trong 1 component UI.
- **Red-Team — Assumptions:** Đã xác minh Tailwind v4 container queries (`@container`, `@xs:`, `@sm:`, `@xl:`) đã bật sẵn và đang dùng tại `placement-submission-panel.tsx` và `assignments/index.tsx`.
- **Red-Team — Failure Modes:** Đã xử lý rủi ro SSR text split (`<!-- -->`) bằng template literal đơn, giữ `assign-item` đứng đầu `className` cho regex `/class="assign-item/g`, và giữ `POT_SCREENSHOT_DIR` opt-in để CI không sinh file rác.
- **Red-Team — Scope:** Giới hạn thay đổi chỉ trong `class-assignments-tab.tsx`, test liên quan, `DESIGN.md`, `CHANGELOG.md`, kế hoạch & ảnh POT. Không sửa `$classId.tsx` hay unrelated files.
- **Red-Team — Security:** Không có bề mặt API/auth/PII mới; dữ liệu ảnh POT dùng tài khoản seed E2E, không chứa secret hay thông tin thật.
