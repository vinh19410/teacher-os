---
title: "Bỏ nhãn Ví dụ và làm sạch tiền tố Paraphrase cùng thẻ kỹ năng trên thẻ từ vựng"
description: "Loại bỏ nhãn 'Ví dụ' / 'Ví dụ:' trên toàn bộ màn hình từ vựng học viên và làm sạch tiền tố 'Paraphrase:' cùng thẻ kỹ năng '(Reading)'/'(Listening)'/'(Basic Listening)'/'(Writing)'/'(Speaking)' qua cả D1 migration 0125 và UI helper phòng thủ."
status: completed
created: 2026-12-07
issue: 1215
---

# Plan: Làm sạch nhãn `Ví dụ` và metadata Paraphrase trên từ vựng học viên

## Outcome
- Học viên xem thẻ học từ mới (`LearnIntroCard`), thẻ tự kiểm tra (`PromptSelfCheck`), khung phản hồi (`VocabFeedbackPanel`) và danh sách từ của bộ (`VocabDeckDetailPage`) không còn thấy chữ `"VÍ DỤ"` / `"Ví dụ:"`, tiền tố `"Paraphrase:"` hay thẻ kỹ năng `"(Reading)"` / `"(Listening)"` / `"(Basic Listening)"` / `"(Writing)"` / `"(Speaking)"`.
- Các phần nội dung chính (`detect a fire`, `Chunk`, `Nghe` / `Nghe chậm`, `NGHĨA TIẾNG VIỆT`, `phát hiện đám cháy`, `see / hear a fire`) giữ nguyên, đồng thời ngoặc nội dung thực như `encouraged (strongly)` hay `Helen Tungate (a scientist)` được bảo toàn nguyên vẹn.

## Advisor Scope Lock
- **Locked Scope:**
  - Bỏ nhãn `"Ví dụ"` / `"Ví dụ:"` trên 4 surface từ vựng học viên (`LearnIntroCard`, `PromptSelfCheck`, `VocabFeedbackPanel`, `VocabDeckDetailPage`).
  - Migration D1 forward-only `0125_clean_paraphrase_vocab_examples.sql` làm sạch `vocab_word.example` bắt đầu bằng `Paraphrase:` (strip `Paraphrase:` đầu dòng và thẻ kỹ năng cuối dòng).
  - Helper phòng thủ `formatVocabExample` trong `apps/student/src/components/vocab/vocab-example.ts`.
  - Cập nhật `CHANGELOG.md` và kiểm tra `docs/`.
- **Explicit Non-Goals:**
  - Không đổi nhãn input `Ví dụ` ở trang biên tập giáo viên (`/teacher/vocab`).
  - Không xóa ngoặc nội dung thật bên trong ví dụ/paraphrase.
  - Không đổi phần hiển thị `NGHĨA TIẾNG VIỆT`, `Từ đồng nghĩa`, `Chunk`/`Word` badge, nút `Nghe` / `Nghe chậm`.
  - Không chạy full E2E suite ở local (theo `AGENTS.md`).

### Ghi chú Checkpoint 1 (`kongming` — GO)
- `kongming` xác nhận GO, đánh giá `WITH ... UPDATE vocab_word ... FROM` an toàn trên SQLite/D1 (`0120` đã dùng, test thực trên `@libsql/client`), khuyến nghị thêm `CHAR(160)` vào `ltrim`/`trim`, bắt buộc cập nhật `meta/_journal.json` + `meta/0125_snapshot.json`, bỏ `<div>` bọc + `mt-1` tại `LearnIntroCard` và `PromptSelfCheck`, và bổ sung unit test cho `VocabDeckDetailPage`.

## Phases
| Phase | Mô tả | Trạng thái | File chi tiết |
| --- | --- | --- | --- |
| 1 | Migration D1 `0125` + Helper `formatVocabExample` + 4 component học viên (TDD) | done | [phase-01-db-migration-and-ui-cleanup.md](file:///root/orca/workspaces/teacher-os/coney/plans/261207-1425-clean-vocab-example-paraphrase/phase-01-db-migration-and-ui-cleanup.md) |
| 2 | Gates toàn cục, 1 spec E2E, 6 ảnh POT, review & ship beta (`develop`) | done | [phase-02-tests-visual-qa-and-beta-ship.md](file:///root/orca/workspaces/teacher-os/coney/plans/261207-1425-clean-vocab-example-paraphrase/phase-02-tests-visual-qa-and-beta-ship.md) |

## Acceptance Criteria
- [x] `LearnIntroCard`, `PromptSelfCheck`, `VocabFeedbackPanel`, `VocabDeckDetailPage` không còn hiển thị nhãn `"Ví dụ"` / `"Ví dụ:"`.
- [x] `formatVocabExample` và migration `0125_clean_paraphrase_vocab_examples.sql` bỏ tiền tố `Paraphrase:` và thẻ kỹ năng cuối dòng `(Reading|Listening|Basic Listening|Writing|Speaking)` (case-insensitive), chuyển giá trị rỗng còn lại thành `null`, giữ nguyên ngoặc nội dung thực và các ví dụ thông thường.
- [x] Migration `0125` idempotent, cập nhật `_journal.json` và `0125_snapshot.json` nối chuỗi `0124_snapshot.json`, qua Drizzle `migrate()`.
- [x] Unit tests (`student`, `server` migration, `@teacher-os/db`), `pnpm check`, `pnpm check-types`, và spec E2E `specs/vocab-csv-import.spec.ts` pass.
- [x] Có đủ 6 ảnh POT (1440×900, 768×1024, 375×812 × light/dark) và comment POT + nhận xét `kongming` trên PR và GitHub issue.
- [ ] PR merge vào `develop` và `Deploy Staging` xanh.
