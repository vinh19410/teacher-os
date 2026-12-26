# Technical Journal — Issue #1084 (TD-21): Làm mới và tách phiên bản prompt `library_exercise` đã materialize

- **Ngày:** 2026-11-30
- **Nhánh:** `vinh19410/fix-study-packs-reassigning-first-step-gt2-can-p`
- **Issue / Nợ kỹ thuật:** #1084 / TD-21 (`docs/tech-debt.md`)
- **Plan:** [`plans/261130-0317-1084-refresh-stale-materialized-prompts/plan.md`](../261130-0317-1084-refresh-stale-materialized-prompts/plan.md)

## Nguyên nhân & Quyết định thiết kế

1. Khi đợt cập nhật 73 bài `First Step/GT2` (#1076) dùng lại 62 ID `sysex-first-step-gt2-*` nhưng thay đổi nội dung và kỹ năng (27 bài đổi cả kỹ năng), `materializePrompts` (`apps/server/src/lib/study-pack-clone.ts`) chỉ chèn bằng `.onConflictDoNothing()` trên unique `(org_id, library_ref)`. Hệ quả là nếu tổ chức từng materialize bản cũ, lần giao lại chỉ lấy `title` mới từ `library_exercise` còn `promptId` trỏ về `assignment_prompt` cũ.
2. Trong `materializePrompts`, nhánh `library_test_part` giữ nguyên bất biến INF-03 (không ghi đè bản sao của tổ chức), còn nhánh `library_exercise` được chia hai pha nguyên tử khi phát hiện prompt lệch so với `study_pack_exercise`:
   - **Pha A (chưa bị tham chiếu):** `UPDATE ... WHERE NOT EXISTS (...) RETURNING id` (kiểm tra `class_assignment`, `assignment_test_part`, `study_pack_item` `org_prompt`) theo chunk `D1_PROMPT_REFRESH_BATCH_CHUNK = 10`.
   - **Pha B (đang bị tham chiếu):** đọc lại row hiện hành theo `(org_id, library_ref)`, giữ nguyên nội dung bản cũ và retire `library_ref` thành `<canonicalRef>@superseded:<promptId>` (vẫn `NOT NULL` để ẩn khỏi ngân hàng đề tự soạn), đồng thời chèn row mới mang `<canonicalRef>` với `.onConflictDoNothing()` trong cùng `db.batch` (`D1_PROMPT_SUPERSEDE_PAIR_CHUNK = 5` cặp/batch).
   - Khi không có bài tập nào bị lệch (`staleExercises.length === 0`), bỏ qua hoàn toàn `db.batch`.
3. Do môi trường thực thi không có Cloudflare credentials, bổ sung module + CLI + workflow read-only `.github/workflows/audit-1084.yml` (dùng `SUBSTR` thay `LIKE` tránh bẫy `_`, ẩn `org_id` dưới `--public-logs`) để kiểm tra trực tiếp D1 staging sau merge beta và production sau khi promote lên `main`.

## Kiểm chứng

- `apps/server/src/lib/study-pack-clone.test.ts` (9/9) & `apps/server/src/lib/study-pack-assign.test.ts` (4/4): kiểm chứng refresh tại chỗ, supersede cho `class_assignment` / `assignment_test_part` / `study_pack_item(org_prompt)`, nâng cấp lặp v1→v2→v3, race đồng thời, bỏ qua `db.batch`, giữ INF-03 cho `library_test_part`, và tái gán bộ đề đổi kỹ năng/tiêu đề.
- `packages/db/src/audit/study-pack-materialized-prompts.test.ts` (4/4) & `scripts/ci-workflow.test.mjs` (18/18) + CLI smoke test trên SQLite tạm.
- `pnpm check`, `pnpm check-types` (14/14), `VITEST_SKIP_SLOW=1 pnpm --filter server test` (147/147 files, 1949/1949 tests), `pnpm --filter @teacher-os/db exec vitest run --maxWorkers=2` (17/17 files, 115/115 tests).
