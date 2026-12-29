---
title: "fix(assignments): bổ sung ngân hàng lựa chọn bị thiếu"
description: "Đề dạng matching lưu optionBank rỗng nên học viên không thấy danh sách heading; nội dung bị khoá khi đã có lượt làm."
status: in-progress
priority: P1
issue: 1348
effort: 1d
branch: vinh19410/fix-missing-exercise-option
tags: [server, db, ci, bugfix, data-repair]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Plan: Bổ sung ngân hàng lựa chọn bị thiếu

## Outcome
Không còn đề dạng matching nào trên production hiện "Thiếu ngân hàng lựa chọn", và giáo viên tự bổ sung được bank còn trống kể cả khi học viên đã mở bài.

## Nguyên nhân
- `packages/ui/src/components/assignments/option-bank-list.tsx:43` hiện cảnh báo khi đề bankable có `optionBank` rỗng. Ít nhất hai đề W7 Matching Headings trên production ở trạng thái này (PR #1336).
- #1336 chặn giao đề và lưu đề thiếu bank trong trình soạn, nhưng không sửa dữ liệu cũ.
- Luồng import đề vẫn sinh đề thiếu bank: `apps/server/src/lib/exam-import/publish-to-bank.ts:435` luôn ghi `[]`, đăng `ready`, và chọn `headings` cho Passage 2 khi không khớp dạng nào (`:285`).
- `apps/server/src/lib/assignments/assignment-service.ts:999` trả 409 `PROMPT_CONTENT_LOCKED` cho mọi thay đổi `optionBank` khi đã có `quiz_attempt`, nên giáo viên không tự sửa được.
- 1.092 đề/nhóm câu trong seed của repo không thiếu bank; lỗi chỉ nằm ở dữ liệu D1.
- (Cập nhật 28/12, audit production `52314921786`) Sau khi PR #1353/#1354 lên prod, 4 nguồn `study_pack_exercise` (`b05`, `b13`, `b23`, `b31`) và 2 bản sao chưa có lượt làm (`b23`, `b31`) đã sạch. Tuy nhiên 2 bản sao đã có `quiz_attempt` (`3688ea3291518c61` = `Buổi 5`, `da45c0f7a704189d` = `Buổi 13`) bị bỏ qua bởi cả `migrate-ielts-bridge.ts:576,748` lẫn `admin-library.ts:2314` (`promptAttemptGuardSql`), còn công cụ `missing-option-banks.ts` từ chối mọi `library_ref IS NOT NULL`.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Mở khoá bổ sung bank trống](phase-01-unlock-bank-repair.md) | Completed |
| 2 | [Công cụ audit và nạp bank](phase-02-audit-and-backfill-tool.md) | Completed |
| 3 | [Phát hành và sửa dữ liệu](phase-03-rollout-and-data-repair.md) | Pending |
| 4 | [Chẩn đoán và đồng bộ an toàn bản sao thư viện](phase-04-sync-library-clones.md) | Completed |

## Acceptance Criteria
- [x] AC1: PATCH chỉ thêm bank hợp lệ vào đề đang có bank rỗng trả 200 dù đã có lượt làm; lượt làm bài được giao thấy bank mới sau khi tải lại trang; câu hỏi, đáp án và điểm không đổi.
- [x] AC2: Sửa bank đã có nội dung, bank không phủ hết đáp án, hoặc đổi kèm trường nội dung khác trên đề đã có lượt làm vẫn bị từ chối.
- [x] AC3: Audit read-only liệt kê mọi đề thiếu bank trong `assignment_prompt`, `study_pack_exercise`, `library_test_part`, không in đáp án, bài đọc hay org id; tiêu đề chỉ in khi được yêu cầu.
- [x] AC4: Apply chỉ ghi bank vào đề đang rỗng, có chế độ rollback theo cùng JSON, chạy lại không đổi gì thêm; prod bắt buộc xác nhận.
- [ ] AC5: Audit production sau khi nạp báo 0 đề do giáo viên tạo đang được giao mà thiếu bank; đề có nguồn thư viện được xử lý ở nguồn / đồng bộ an toàn.
- [x] AC6: Import đề không còn đăng `ready` một phần thi matching thiếu bank, và không gán `headings` cho phần không nhận diện được dạng.
- [x] AC7: Audit chẩn đoán `source_state`, `syncable`, `sync_blocker` cho mọi clone `library_clone`/`superseded`, tách riêng bộ đếm đề org và đề thư viện đang giao, không lộ nội dung nhạy cảm ra log public.
- [x] AC8: Mode `sync-library-dry-run` / `sync-library-apply` đồng bộ CAS đơn nguyên một `library_clone`/`superseded` từ `study_pack_exercise` sạch khi tương thích với cả `assignment_prompt.questions` lẫn mọi `quiz_attempt.questions_snapshot` (bảo toàn `image_url` tuỳ biến, không ghi `quiz_attempt`, idempotent, prod bắt buộc xác nhận `prod`, CI rollback qua D1 Time Travel, local CLI hỗ trợ `--backup-file` + `sync-library-rollback`).

## Quyết định của người dùng
- Heading lấy từ danh sách gốc người dùng gửi; không tự soạn heading thay thế.
- Phát hành beta, chờ xanh, rồi cherry-pick riêng bản vá lên `main`.

## Ngoài phạm vi
Không có DB migration, không đổi UI, không đổi luật khoá nội dung cho trường khác.

## Red Team Review
Một reviewer độc lập chỉ đọc source, 9 phát hiện (3 High, 6 Medium), nhận cả 9:
1. Quy tắc cho đề thư viện khác đề giáo viên: phân loại "thiếu" theo `libraryOptionBankKindFor` và theo từng nhóm; luật 8 mục chỉ dùng khi ghi.
2. Import đề là nguồn sinh lỗi mới: sửa trong phase 1.
3. Chưa biết hai đề W7 có `library_ref` hay không: audit in `origin` và `repairable`.
4. Snapshot của bài luyện nhiều phần có thể khác `NULL`: AC1 giới hạn ở bài được giao; lỗi hiển thị bank của phần 2 trở đi trong bài luyện tách sang #1350.
5. Lượt đã nộp khi chưa thấy heading: audit đếm riêng `in_progress` và `submitted`; người dùng quyết định, không tự reset.
6. Log public: tiêu đề mặc định ẩn; hỏi người dùng trước khi in tiêu đề và danh sách bank.
7. Rollback theo file trên runner không tồn tại sau job: thay bằng chế độ `rollback`.
8. Bank chữ cái chỉ có nhãn "A, B, C" cũng bị ẩn: thêm vào phân loại, chỉ báo cáo.
9. Danh sách gốc hơn 8 mục: báo rõ độ dài và nhãn lớn nhất đang dùng, không tự cắt hay đổi thứ tự.

## Validation Log
- Đối chiếu source cho các phát hiện 1, 2, 4, 6, 8: đúng. Không còn claim sai tồn tại.
- Quyết định nguồn heading và phạm vi phát hành đã hỏi người dùng trước khi viết plan.

## Code Review
Một reviewer độc lập soát diff trước khi ship, 6 phát hiện (3 Important, 3 Minor), đã sửa cả 6:
1. `rollback` có thể xoá bank trùng nội dung do giáo viên tự nhập: mỗi mục nhắm đúng một đề qua `ref`, và chỉ rollback các mục mà log `apply` đầu tiên ghi `action=write`.
2. Một mục có thể ghi vào bản sao có đáp án khác: dừng khi hai đề dùng chung bank mà đáp án lưu khác nhau.
3. Đăng lại bản import kéo đề đã đủ bank về nháp: xét bank đang lưu trước khi đặt trạng thái.
4. Câu hỏi lưu sai schema bỏ qua kiểm tra đáp án: giữ 409.
5. `repairable=yes` cho đề không thể có bank hợp lệ: kiểm bằng cùng bộ luật với bước ghi.
6. Bank không đọc được không được đếm là thiếu: thêm lý do `unreadable_bank`.

Lượt chấm rủi ro merge (reviewer khác, mức high vì công cụ ghi vào D1 production) nêu thêm 5 điểm, đã xử lý cả 5: đăng lại bản import giữ dạng đề và bank giáo viên đã chỉnh; phần chỉ có đáp án dạng nhãn mà không nhận diện được dạng thì vào nháp; lỗi D1 giữa chừng báo rõ mục đã ghi; bank classify trùng tên cột bị từ chối; kiểm tra đáp án khác nhau chỉ áp dụng khi nạp; thông báo nháp hướng dẫn chuyển trạng thái trong trang bộ đề.
