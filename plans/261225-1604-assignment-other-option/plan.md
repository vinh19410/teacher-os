---
title: "feat(assignments): thêm lựa chọn Khác cho dạng bài và dạng đề"
description: "Giáo viên chọn được Khác ở cả hàng Dạng bài/Phần thi và Dạng đề/Dạng câu hỏi khi không có loại phù hợp, cho cả 6 kỹ năng."
status: completed
priority: P2
effort: 0.5d
branch: vinh19410/feat-assignment-type-other
tags: [web, server, api, ui, feature]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Plan: Lựa chọn "Khác" khi tạo bài tập

## Outcome
Ở `/assignments/new`, giáo viên không tìm thấy loại phù hợp thì chọn "Khác" và lưu, giao bài như bình thường. Áp dụng cho Writing, Reading, Listening, Speaking, Grammar, Vocabulary.

## Hiện trạng
- Danh mục phần/dạng nằm ở `packages/api/src/contracts.ts` (`ASSIGNMENT_PART_TYPES`, server validate) và `packages/ui/src/components/assignments/editor/assignment-presets.ts` (`SKILLS`, chip trên UI); test đồng bộ buộc hai bên khớp.
- Cột `part`, `type`, `task`, `genre` là text tự do, nên không cần migration.
- Thống kê đã gộp dạng lạ vào nhóm `other`, nhãn "Dạng khác" (`packages/api/src/question-type-stats-contracts.ts`).

## Quyết định thiết kế
1. Dạng đề/câu hỏi: id `other`, đứng cuối danh sách của mọi phần. Đáp án là chữ tự do (không có trong `answerKindByType`), không bắt buộc bank, ảnh hay chỗ trống.
2. Dạng bài/phần thi: id riêng `<skill>_other`. Bộ lọc `/assignments?part=` suy ra kỹ năng từ id phần, nên id dùng chung sẽ trỏ nhầm về Writing.
3. Phần "Khác" cho chọn mọi dạng của kỹ năng đó cộng "Khác", mặc định là "Khác". Listening bỏ `mcq3` vì trùng nhãn và cách chấm với `mcq1`.
4. `ASSIGNMENT_STANDARD_PART_TYPES` giữ danh mục IELTS gốc cho thư viện admin và bước nhận dạng của import đề. `ASSIGNMENT_PART_TYPES` = danh mục gốc + "Khác".
5. Khung full test (`ASSIGNMENT_TEST_PRESETS`) giữ nguyên: phần "Khác" không có slot tương ứng; đề dạng `other` trong phần chuẩn vẫn ghép được.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Danh mục và nơi dùng chung](phase-01-catalog-and-consumers.md) | Completed |
| 2 | [Trình soạn đề và nhãn hiển thị](phase-02-composer-and-labels.md) | Completed |

## Acceptance Criteria
- [x] AC1: Cả 6 kỹ năng có chip "Khác" ở hàng phần và ở hàng dạng của mọi phần, kể cả khối Writing đi kèm.
- [x] AC2: Lưu nháp và sẵn sàng giao thành công với phần `<skill>_other` và dạng `other`; ràng buộc nội dung sẵn có của kỹ năng (đoạn đọc, file nghe, đáp án) vẫn áp dụng.
- [x] AC3: Phần `<skill>_other` của kỹ năng khác bị từ chối; `/assignments?part=reading_other` lọc đúng Reading.
- [x] AC4: Học viên và màn chấm thấy nhãn "Khác", không thấy id thô, không bị ghi nhầm "Task 2", không bị áp số từ tối thiểu.
- [x] AC5: Thư viện admin và import đề không đổi danh sách dạng; đăng lại đề import giữ dạng "Khác" giáo viên đã chọn.
- [x] AC6: Đề và hành vi cũ không đổi (test hiện có vẫn qua, chỉ cập nhật số đếm danh mục).

## Ngoài phạm vi
Ô nhập tên tự do cho loại "Khác", migration, đổi trang thư viện admin, đổi khung full test.

## Rollback
1. Đếm đề đã dùng "Khác" trong `assignment_prompt`: `type='other'`, `part LIKE '%\_other' ESCAPE '\'`, `writing_part='writing_other'`, `writing_type='other'`, hoặc `questions` chứa `"type":"other"`.
2. Bằng 0: revert PR rồi deploy lại.
3. Lớn hơn 0: không revert toàn bộ, vì code cũ từ chối sửa đề đó (`invalid type`). Chỉ ẩn "Khác" ở hai hàng chip và khối Writing trong `prompt-composer.tsx`; giữ nguyên `SKILLS` và `ASSIGNMENT_PART_TYPES` để nhãn và kiểm tra vẫn đúng. MCP vẫn tạo được đề "Khác" cho tới khi schema cũng chặn.
4. Buộc phải gỡ id: backup D1, chuyển `part`, `task`, `type`, `genre`, `writing_part`, `writing_type` và dạng từng câu về giá trị chuẩn, rồi mới revert.

## Red Team Review
Một reviewer độc lập chỉ đọc source, 5 phát hiện (3 Medium, 2 Low), nhận cả 5:
1. Mục Rollback sai với phần `<skill>_other`: viết lại như trên.
2. Câu dạng `other` kèm `opts` lưu được nhưng học viên không thấy lựa chọn: từ chối ở schema tạo và cập nhật; import có lựa chọn không giữ dạng `other`; catalog MCP ghi rõ.
3. Phần "Khác" cho chọn dạng ảnh ở từng câu mà không có chỗ gắn ảnh: bỏ khỏi ô chọn từng câu và từ chối ở schema tạo. Hành vi ở phần chuẩn giữ nguyên.
4. Prompt chấm AI nhận id thô: bỏ dòng `PART` với phần "Khác". Tiêu chí Writing dùng "Task Response" là chủ ý.
5. Màn làm bài Speaking mất nhãn: hiện "Khác".

## Validation Log
- Issue: #1355.
- Đã đối chiếu với source: cột text không có enum/CHECK, `other` không có trong `answerKindByType`, `UNKNOWN_QUESTION_TYPE = "other"`, id dài nhất 16 ký tự (giới hạn 20). Không còn mục nào cần người dùng quyết định trước khi làm; yêu cầu đã nêu rõ hai hàng và mọi kỹ năng.
- Kiểm chứng: `pnpm check-types` 14/14; test api 1011, ui 599, server 2620, web 3293, admin 315, student 1093 đều qua; spec `assignment-other-option.spec.ts` 2/2 và 17 kịch bản có sẵn của soạn đề, ngân hàng đề, bài kết hợp đều qua; `pnpm design:compare` 646 ảnh, 0 lỗi.

## Code Review
Reviewer độc lập trên diff: 0 Critical, 0 Important, 6 Minor, đã xử lý cả 6. Đáng chú ý nhất: cập nhật chỉ đổi `type` sang `other` từng bỏ qua kiểm tra lựa chọn của câu đã lưu.
