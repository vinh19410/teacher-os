---
title: "Admin Edit & AI-Generate Illustrations for Self Study Reading Exercises"
description: "Cho phép Admin xem theo bộ Self Study Plan, chỉnh sửa link ảnh, tải ảnh lên R2 và tạo/tạo lại ảnh minh hoạ AI 16:9 (GLM Image 1728x960) cho bài Reading non-diagram trong library_exercise, kèm đồng bộ tức thời sang assignment_prompt và thu dọn R2 theo ref-count."
status: completed
priority: P2
effort: "5h"
branch: vinh19410/feat-admin-self-study
mode: beta
route: feature
tags: [admin, study-pack, reading, glm-image, r2, ui, server]
blockedBy: []
blocks: []
created: 2026-12-08
---

# Admin Edit & AI-Generate Illustrations for Self Study Reading Exercises

## Overview

Hiện tại trang `/library/packs` của `apps/admin` chỉ hiển thị danh sách Self Study Plan và form tạo JSON thô cho bài tập thư viện (`study_pack_exercise`), chưa có giao diện hay endpoint cho phép Admin chỉnh sửa ảnh minh hoạ, tải ảnh lên R2, hoặc tạo/tạo lại ảnh minh hoạ bằng AI cho từng bài Self Study.

Trong khi đó, hệ thống đã có sẵn:
- Cột `study_pack_exercise.image_url` (migration `0115`) và luồng render ảnh minh hoạ 16:9 `ReadingIllustrationFigure` qua `shouldShowReadingIllustration` trên Student / Teacher / Admin preview.
- Kho R2 `LIBRARY_AUDIO` + route công khai `GET /public/library-images/:filename` (bất biến, `nosniff`, `CSP: sandbox`).
- Client `GLM Image API` (`packages/api/src/lib/glm-vocab-image.ts`) cùng biến `GLM_API_KEY` đã cấu hình sẵn trên Staging và Production (#1171).

Kế hoạch này bổ sung đầy đủ luồng quản lý, upload và tạo ảnh AI 16:9 cho các bài Self Study `reading` non-diagram trên Admin Console kèm đồng bộ tức thời sang các lớp đã gán (`assignment_prompt`).

## Advisor Scope Lock (`kongming` Checkpoint #1 — GO)

- **Locked Scope:**
  1. Chỉ quản lý & chỉnh sửa ảnh minh hoạ trên Admin Console (`/library/packs`): duyệt bài Reading Self Study (tất cả hoặc lọc theo bộ Self Study Plan), xem trước 16:9, tạo/tạo lại ảnh AI đơn lẻ via GLM Image `1728x960` kèm gợi ý mô tả tuỳ chọn, tải ảnh từ máy (PNG/JPG/WebP ≤ 5 MB → R2 `library-images/spex-<uuid>.<ext>`), dán/sửa URL ảnh, và xoá ảnh.
  2. Chỉ áp dụng cho bài `reading` không phải `diagram` và không có câu hỏi/nhóm dạng `diagram` hay `pin` (`isReadingExerciseIllustrationEligible`).
  3. Đồng bộ nguyên tử ngay trong `db.batch` sang `assignment_prompt` (cả active lẫn `@superseded:`) với điều kiện giữ nguyên ảnh giáo viên đã tự tuỳ biến (INF-03: `TRIM(image_url) = '' OR TRIM(image_url) = TRIM(oldUrl)`) và chỉ đếm các dòng thực sự đổi (`AND TRIM(image_url) <> TRIM(newUrl)`).
  4. Dọn dẹp R2 theo ref-count trên cả 3 bảng (`study_pack_exercise`, `assignment_prompt`, `library_test_part`) chỉ cho prefix `library-images/spex-*`, không đụng ảnh `hw-*` hay asset tĩnh `/study-pack-images/*`.
  5. Không migration DB, không thêm secret mới; tắt 1301 fallback khi admin tự nhập `customPrompt`, giữ 1301 fallback cho auto prompt; neò regex CSRF cho raw upload `PUT /exercises/:id/image`; sửa bug `libraryErrorMessage` đọc `HttpError.code`.
- **Explicit Non-Goals:**
  - Không làm trình biên tập nội dung/câu hỏi/đáp án đầy đủ cho `library_exercise`.
  - Không làm tạo ảnh AI hàng loạt (bulk generate).
  - Không thêm hiển thị ảnh minh hoạ cho các kỹ năng không phải Reading (`listening`, `grammar`, `vocabulary`).
  - Không sửa `promote-study-packs.ts` hay `seed-study-packs.ts` (ghi chú caveat vận hành vào `AGENTS.md` và báo cáo).

## Phases

| # | Phase | Nội dung | Status |
|---|---|---|---|
| 1 | [Phase 1: API Contracts & GLM Reading 16:9](./phase-01-api-contracts-glm-reading.md) | `glm-vocab-image.ts` + `glm-reading-image.ts` (`1728x960`), `EXERCISE_IMAGE_ERROR_CODES`, schemas, `isReadingExerciseIllustrationEligible` | Completed |
| 2 | [Phase 2: Server Routes, Atomic Propagation & E2E Boot](./phase-02-server-routes-propagation-e2e-boot.md) | `ReadingIllustrationGenerator` + fake 16:9, DI (`app.ts`/`index.ts`/`boot.ts`), 3 route `/exercises/:id/image*`, `db.batch` CAS + JSON1 propagation + R2 GC | Completed |
| 3 | [Phase 3: Admin UI, Targeted E2E, QA & Beta Ship](./phase-03-admin-ui-qa-ship.md) | `AdminShell` nav, sửa `libraryErrorMessage`, `SelfStudyIllustrationsPanel` trên `/library/packs`, unit + E2E + 3-viewport POT + review + ship beta | Completed |

## Acceptance Criteria

- [x] `packages/api` cung cấp `glm-reading-image.ts` mặc định `1728x960` (độc lập `GLM_IMAGE_SIZE` của vocab), tách chính sách 1301 fallback (bật cho auto prompt, tắt cho `customPrompt`), `EXERCISE_IMAGE_ERROR_CODES`, `libraryExerciseImagePatchSchema`, `libraryExerciseImageGenerateSchema`, `isReadingExerciseIllustrationEligible` và unit tests pass.
- [x] `apps/server` cung cấp `PATCH /api/admin/library/exercises/:id/image`, `PUT /api/admin/library/exercises/:id/image`, `POST /api/admin/library/exercises/:id/image/generate` bảo vệ bởi `requireAdmin` + `adminOrigins` CSRF + regex neo raw upload + magic bytes ≤ 5 MB, CAS + `assignment_prompt` propagation trong cùng 1 `db.batch` (INF-03, JSON1 nested-CASE safe, `propagatedCount` chính xác), ref-counted R2 GC chỉ cho `spex-*`, và fake generator 16:9 offline trong `apps/e2e/src/boot.ts`.
- [x] `apps/admin` có mục `"Self Study Plan"` trong sidebar `AdminShell`, sửa `libraryErrorMessage` đọc `HttpError.code`, và cung cấp khu vực **"Ảnh minh hoạ bài Reading (Self Study)"** trên `/library/packs` (lọc theo pack lazy + trạng thái ảnh + tìm kiếm debounce 300ms, preview 16:9 kèm báo lỗi rõ ràng, tạo/tạo lại ảnh AI kèm custom prompt, upload file R2, sửa link, xoá ảnh, an toàn khi đổi bài giữa lúc pending, không làm vỡ `packs.test.tsx`).
- [x] Toàn bộ gate local (`pnpm exec biome check .`, `pnpm check-types`, unit tests `api`/`server`/`admin`, `pnpm --filter lms build`), targeted E2E `admin-self-study-illustrations.spec.ts`, kiểm tra 3 viewport Light/Dark + keyboard focus, code review, PR review + `kongming` gate, merge `develop` + `Deploy Staging` xanh và POT trên GitHub issue hoàn tất.

<!-- slug: admin-self-study-illustrations -->
