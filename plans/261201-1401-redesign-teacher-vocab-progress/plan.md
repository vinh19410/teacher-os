---
title: "Redesign /teacher/vocab Progress tab"
description: "Redesign tab Tiến độ trên /teacher/vocab theo thiết kế open-design/vocab-progress-preview.html với endpoint tổng hợp theo lớp GET /api/kernel/vocab/progress/overview, token emerald Light/Dark, URL search-param sync, bảng học viên lọc/sắp xếp, slide-over sheet chi tiết và chế độ Từng học viên."
status: completed
issue: 1122
priority: P1
effort: "4h"
tags: [feature, ui, vocab, teacher, api]
created: 2026-12-01
---

# Redesign `/teacher/vocab` — Tab Tiến độ

## Overview

Hiện tại tab **"Tiến độ"** trên `/teacher/vocab` (`apps/web/src/components/vocab/vocab-progress-tab.tsx`) chỉ cho phép chọn từng học viên đơn lẻ và gọi `GET /api/kernel/vocab/progress?studentId=`. Thiết kế mới trong `open-design/vocab-progress-preview.html` bổ sung góc nhìn **Cả lớp** (KPI 4 ô, biểu đồ hoạt động 7/30 ngày, thanh phân bố 6 mức độ ghi nhớ, danh sách học viên **Cần chú ý**, bảng học viên có lọc/tìm kiếm/sắp xếp/sparkline, và slide-over sheet chi tiết từng học viên) song song với chế độ **Từng học viên** và phạm vi **Chưa xếp lớp** cho học viên chưa thuộc lớp đang hoạt động nào.

## Advisor Scope Lock (`--advice`)

- **Locked Scope:**
  - Contract mới `.strict()` `vocabProgressOverviewResponseSchema` trong `packages/api/src/contracts.ts` và endpoint mới `GET /api/kernel/vocab/progress/overview` (`?classId=` | `?scope=unassigned` | `?studentId=`) với chunking D1 `<= 40` học viên, lọc quyền `accessibleDecks` (`class > suggested > library`), loại `demo-student:%`, tính `streak` & `lastActivityAt` toàn thời gian, giữ nguyên 100% endpoint cũ `GET /api/kernel/vocab/progress?studentId=`.
  - Token `--vocab-mastery-new`, `--vocab-mastery-1..5`, `--vocab-chart-total` cho Light + Dark trong `packages/ui/src/styles/globals.css`, không chạm `--vocab-lv-1..5` của cổng học viên.
  - UI tab Tiến độ mới, `vocab-progress-helpers.ts`, đồng bộ URL qua `validateSearch: validateVocabSearch` trên `apps/web/src/routes/_auth/vocab/index.tsx`, cập nhật `ROUTE_CRUMBS` trong `app-shell.tsx`.
  - Unit/contract/server/E2E tests (`vocab-hub-suggestion.spec.ts`), kiểm chứng 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×568`) Light + Dark, cập nhật `DESIGN.md`, commit `open-design/vocab-progress-preview.html`, đăng POT và ship beta vào `develop`.
- **Explicit Non-Goals:**
  - Không thêm tab `"Thư viện"` thứ 3 trên `/teacher/vocab` (thư viện vẫn là modal trong tab `"Bộ từ vựng"`).
  - Không thêm hành động ghi dữ liệu (sửa thẻ, gửi nhắc nhở) ở tab Tiến độ (giữ read-only).
  - Không chỉnh sửa `apps/student` hoặc `--vocab-lv-1..5`.
  - Không chạy full E2E suite ở local (`AGENTS.md`) và không chạy full 29 màn `pnpm design:compare` (`t-vocab` không có trong `scripts/design-compare/screens.json`).

## Acceptance Criteria

- [x] `GET /api/kernel/vocab/progress/overview` hỗ trợ `?classId=`, `?scope=unassigned`, `?studentId=`, trả đúng `todayISO`, `streak` toàn thời gian, `lastActivityAt` toàn thời gian, `activity30Days` đủ 30 ngày theo giờ VN, `decks` lọc đúng `accessibleDecks` (không rò rỉ gợi ý đã thu hồi hay lớp đã rời), loại `demo-student:%`, an toàn dưới giới hạn 100 bind vars của D1 (`> 40` học viên); endpoint cũ `GET /api/kernel/vocab/progress` giữ nguyên.
- [x] Giao diện tab Tiến độ hiển thị đúng 2 chế độ **Cả lớp** và **Từng học viên**, phạm vi **Chưa xếp lớp**, bộ chọn **7 ngày / 30 ngày**, 4 thẻ KPI, biểu đồ hoạt động ngày, thanh phân bố 6 mức ghi nhớ emerald Light/Dark đạt chuẩn contrast WCAG AA, danh sách **Cần chú ý**, bảng lọc/tìm kiếm debounce/sắp xếp, slide-over sheet chi tiết có focus trap + Escape + restore focus, và đầy đủ trạng thái loading/error/empty.
- [x] Trạng thái tab và bộ lọc tiến độ đồng bộ URL qua `validateSearch` (bỏ mặc định, xóa param tiến độ khi quay lại tab `"Bộ từ vựng"`), dữ liệu dùng `staleTime: 0` để luôn mới sau khi thu hồi gợi ý.
- [x] Unit tests, contract tests, server tests, `biome check`, `check-types`, và E2E `vocab-hub-suggestion.spec.ts` (kèm kiểm overflow 1440/768/375/320 Light + Dark và ảnh POT) đều pass.
- [x] PR vào `develop` được review, pass CI, gắn label `ready to ship beta`, đăng POT lên issue và merge + theo dõi CI/deploy-staging xanh.

## Phases

| Phase | Title | File | Status |
|---|---|---|---|
| 1 | Contracts & Overview API | [phase-01-contracts-api.md](file:///root/orca/workspaces/teacher-os/butterflyfish/plans/261201-1401-redesign-teacher-vocab-progress/phase-01-contracts-api.md) | Done |
| 2 | Tokens, Contrast, Helpers & Route Wiring | [phase-02-tokens-helpers-route.md](file:///root/orca/workspaces/teacher-os/butterflyfish/plans/261201-1401-redesign-teacher-vocab-progress/phase-02-tokens-helpers-route.md) | Done |
| 3 | Redesigned Progress UI & Component Tests | [phase-03-web-progress-ui.md](file:///root/orca/workspaces/teacher-os/butterflyfish/plans/261201-1401-redesign-teacher-vocab-progress/phase-03-web-progress-ui.md) | Done |
| 4 | E2E, Quality Gates, Review, Docs & Beta Ship | [phase-04-tests-e2e-docs-ship.md](file:///root/orca/workspaces/teacher-os/butterflyfish/plans/261201-1401-redesign-teacher-vocab-progress/phase-04-tests-e2e-docs-ship.md) | Done |

## Validation & Red-Team Summary

- **Assumptions:** `loadStudentAccessibleDecks` (`apps/server/src/lib/vocab-provision.ts`) là nguồn chân lý quyền truy cập bộ từ (`class > suggested > library`); tab Tiến độ lấy tổng hợp holistic theo học viên trong lớp để giữ đồng nhất với Student Portal và `GET /api/kernel/vocab/progress`.
- **Failure / D1 / Cache:** Dùng `MAX_PROGRESS_STUDENT_CHUNK = 40` với hằng số SQL inline để không vượt 100 bind vars trên D1; query riêng toàn thời gian cho `streak` và `lastActivityAt` tránh cắt cụt 30 ngày; dùng `staleTime: 0` cho `useQuery` để vượt mặc định `Infinity` của `createKernelQueryClient()`.
- **Scope:** Giữ 2 tab trên `/teacher/vocab`, không đụng `apps/student`, không sửa `GET /api/kernel/vocab/progress` cũ.
- **Security:** Lọc `orgId`, loại `demo-student:%`, giao kết quả `vocab_card` với `accessibleDecks` ở bước A để gợi ý đã thu hồi hoặc lớp đã rời không bao giờ rò rỉ.
