# Journal: Quản lý & tạo ảnh minh họa AI 16:9 cho bài Reading Self Study Plan (#1241)

- **Date:** 2026-12-09 08:10 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1241](https://github.com/vinh19410/teacher-os/issues/1241)
- **Branch:** `release/1241-admin-self-study-illustrations-main` (`33965c05`, từ Beta PR `#1242` / commit `4899cc27` trên `develop`)
- **Plan:** `plans/261208-1521-admin-self-study-illustrations/plan.md`
- **Component:** `packages/api`, `apps/server`, `apps/admin`, `apps/e2e`
- **Version:** `0.0.43`
- **Status:** Ready for Official PR (`main`)

## Bối cảnh & Yêu cầu

Bài Reading trong Self Study Plan trước đây không có giao diện để Admin xem, chỉnh sửa đường dẫn ảnh, tải ảnh thủ công hoặc tạo/tạo lại ảnh minh họa AI trực tiếp trên `/admin/library/packs`. Cần bổ sung đầy đủ luồng quản trị ảnh minh họa 16:9 cho các bài Reading hợp lệ (loại trừ bài `diagram` hoặc câu hỏi gắn `pin`), đồng bộ an toàn xuống các bài tập lớp đã giao mà không làm mất ảnh giáo viên đã tuỳ biến, và không phát sinh schema migration hay secret binding mới trước khi phát hành `v0.0.43`.

## Thay đổi & Quyết định kỹ thuật

1. **Tái sử dụng schema, R2 bucket và `GLM_API_KEY` (0 DB migration, 0 secret mới):**
   - Dùng lại cột `study_pack_exercise.image_url` (`libraryExercise.imageUrl` trong Drizzle), tái sử dụng bucket R2 `LIBRARY_AUDIO` với prefix `library-images/spex-<uuid>.<ext>` và route công khai `/public/library-images/:filename` — tránh động chạm migration D1 và `alchemy.run.ts`.
   - Trong `packages/api/src/lib/glm-vocab-image.ts`, `packages/api/src/lib/glm-reading-image.ts` và `apps/server/src/lib/study-pack/reading-image-generator.ts`, tách riêng luồng tạo ảnh Reading bằng kích thước mặc định `GLM_READING_IMAGE_DEFAULT_SIZE = "1728x960"` (tỉ lệ 16:9), cô lập hoàn toàn khỏi `GLM_IMAGE_SIZE` (`1280x1280`) của từ vựng.
   - Khi Admin truyền `customPrompt` khác rỗng sau khi chuẩn hoá qua `cleanText`, `generateGlmReadingIllustration` tắt `enableContentBlockFallback` để lỗi GLM `1301` trả thẳng `422 EXERCISE_IMAGE_GEN_CONTENT_BLOCKED` thay vì âm thầm rơi về fallback prompt và bỏ qua mô tả của Admin.
   - Định nghĩa các contract, schema request/response và `EXERCISE_IMAGE_ERROR_CODES` trong `packages/api/src/contracts.ts`; tách mock offline `createFakeReadingIllustrationGenerator` trong `apps/server/src/lib/vocab/fake-image-generator.ts` và nối vào `apps/e2e/src/boot.ts`.

2. **Kiểm tra điều kiện hợp lệ fail-closed trên JSON gốc (`apps/server/src/routes/admin-library.ts`):**
   - `parseQuestions` dùng `assignmentQuestionSchema.array().max(40).safeParse(...)` và fail-soft về `[]` nếu JSON hỏng hoặc vượt quá 40 câu. Nếu tái dùng hàm này cho eligibility check, một bản ghi lỗi hoặc có `>40` câu chứa `diagram`/`pin` sẽ bị coi như `[]` và lọt qua cổng kiểm tra.
   - Vì vậy `isStoredExerciseIllustrationEligible` parse trực tiếp raw JSON trong `existing.questions` (từ chối ngay nếu JSON hỏng, không phải array, phần tử không phải object, hoặc `type` không hợp lệ) trước khi gọi `isReadingExerciseIllustrationEligible`.

3. **Cập nhật nguyên tử `db.batch` CAS + lan truyền `assignment_prompt` + dọn R2 theo ref-count:**
   - `updateExerciseImageAtomic` dùng `db.batch` cập nhật `libraryExercise.imageUrl` (`study_pack_exercise.image_url`) theo điều kiện CAS (`id` + `oldImageUrl`), đồng thời cập nhật các dòng `assignment_prompt` khớp `library_exercise:<id>` hoặc `library_exercise:<id>@superseded:*` trong `buildEligibleAssignmentPromptWhere`.
   - `buildEligibleAssignmentPromptWhere` dùng `safeJsonArraySql` (SQLite JSON1 `CASE` lồng nhau kiểm tra `json_valid` + `json_type = 'array'`) để loại mọi `assignment_prompt` có câu/nhóm `diagram` hoặc `pin`, đồng thời bảo toàn ảnh giáo viên đã tự chỉnh (`INF-03`: chỉ ghi đè khi `image_url` rỗng hoặc bằng `oldImageUrl`) và loại trừ dòng đã trùng `newImageUrl` để `propagatedCount` phản ánh đúng số dòng thực sự thay đổi.
   - `cleanupUnreferencedManagedExerciseImage` chỉ áp dụng với `MANAGED_EXERCISE_IMAGE_RE` (`spex-*`, tuyệt đối không đụng `hw-*`), kiểm tra tham chiếu trên cả 3 bảng (`study_pack_exercise`, `assignment_prompt`, `library_test_part`) rồi mới xoá object trên R2; nếu DB/R2 lỗi khi dọn thì log và bỏ qua, không làm fail thao tác đã commit.

4. **Lỗi & Race điều kiện phát hiện và xử lý trong giai đoạn Beta:**
   - **Sai cách đọc mã lỗi trên client (`apps/admin/src/components/library/library-error.ts`):** `libraryErrorMessage` ban đầu đọc sai thuộc tính lỗi thay vì `HttpError.code`, khiến các mã trong `EXERCISE_IMAGE_ERROR_CODES` rơi về thông báo chung. Đã sửa đọc trực tiếp `error.code` sau `isHttpError(error)`.
   - **Race async khi đổi bài tập (`apps/admin/src/components/library/self-study-illustrations-panel.tsx` & `apps/admin/src/routes/_auth/library/packs.tsx`):** Nếu Admin bấm tạo/tải/lưu ảnh ở bài A rồi chuyển nhanh sang bài B trên `/admin/library/packs` trước khi request hoàn tất, response cũ có thể ghi nhầm state bài B. Đã dùng `selectedExerciseIdRef` trong panel để đối chiếu `selectedExercise?.id` trước khi áp dụng kết quả async.
   - **Tràn ngang mobile `375×812` (`apps/admin/src/components/layout/admin-shell.tsx`):** `<nav>` mang class `shrink-0` ép thanh điều hướng không co theo bề rộng màn hình nhỏ, gây tràn ngang trên mobile. Gỡ `shrink-0` khỏi `<nav>` giúp layout `375×812` vừa khung.
   - **Xung đột song song E2E (`apps/e2e/specs/admin-self-study-illustrations.spec.ts`):** Khi CI chạy `--fully-parallel`, spec Admin từng chia sẻ dữ liệu bài đọc mặc định với `student-reading-illustration.spec.ts`, dễ dẫn tới race trạng thái ảnh giữa hai spec. Đã cô lập `admin-self-study-illustrations.spec.ts` bằng pack và exercise gắn `runToken` riêng.

## Kiểm chứng & Phát hành

- **Beta (`develop`):** PR `#1242` (`4899cc27`), `Deploy Staging` `#1237` chạy xanh.
- **Release gates trên nhánh Official (`release/1241-admin-self-study-illustrations-main`, `33965c05`):**
  - `biome check .`: 0 errors.
  - `pnpm check-types`: 14/14 packages pass.
  - `@teacher-os/api`: 766 passed | 1 pre-existing skipped.
  - `apps/server`: 56/56 passed.
  - `apps/admin`: 271/271 passed.
  - `lms build`: exit 0.
  - Targeted E2E (`admin-self-study-illustrations.spec.ts`): 1 passed.

## Bài học rút ra

- Không bao giờ dùng parser fail-soft (`parseQuestions` trả `[]` khi quá giới hạn/lỗi) cho cổng kiểm tra quyền hoặc tính hợp lệ — mọi gate bảo vệ dữ liệu phải fail-closed trên dữ liệu thô.
- Khi dùng chung provider ảnh (`GLM_API_KEY`) cho hai miền kích thước khác nhau, phải tách default size và cờ fallback ngay ở tầng helper (`packages/api`) thay vì chia sẻ biến env đơn lẻ.
- Các spec E2E thay đổi trạng thái dùng chung (library/study pack) bắt buộc tự cấp dữ liệu theo `runToken` nếu không muốn flaky dưới `--fully-parallel`.
