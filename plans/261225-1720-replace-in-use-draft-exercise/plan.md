---
title: "feat(assignments): thay thế bài tập đang được dùng khi xóa bản nháp"
description: "Hộp thoại xóa bản nháp cho chọn một bài khác thế chỗ ở lớp học, bộ đề thi và Self Study Plan rồi xóa bản cũ."
status: in-progress
priority: P2
issue: 1358
effort: 5h
branch: vinh19410/feat-replace-in-use
tags: [server, web, feature]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Plan: Thay thế bài tập đang được dùng khi xóa bản nháp

## Outcome
Khi giáo viên xóa một bản nháp đang được dùng, hộp thoại cho biết bài đang nằm ở đâu và cho chọn một bài Sẵn sàng khác thế chỗ. Bản nháp cũ được xóa ngay trong cùng thao tác khi không còn nơi nào giữ nó.

## Hiện trạng
- `deleteAssignmentPrompt` (`apps/server/src/lib/assignments/assignment-service.ts:1522`) trả 409 `PROMPT_DELETE_REFERENCED` khi đề còn trong `class_assignment`, `assignment_test_part` hoặc `study_pack_item`.
- `delete-draft-prompt-modal.tsx` luôn ghi "chưa giao cho lớp nào", nên sai với đề đã giao rồi chuyển về nháp, và không có lối ra sau lỗi 409.

## Hành vi
1. Mở hộp thoại thì tải danh sách nơi đang dùng (`GET /api/assignments/prompts/:id/usage`).
2. Không nơi nào dùng: giữ nguyên luồng xóa hiện tại.
3. Có nơi dùng: hiện danh sách, ô tìm và ô chọn bài thay thế, nút "Thay thế và xóa".
4. Lượt giao chỉ có bản làm dở thì được thay, bản làm dở bị xóa sau khi hộp thoại cảnh báo số lượng.
5. Lượt giao đã có bài nộp và bộ đề thi đã có lượt làm thì giữ bài cũ. Còn nơi khác thay được thì chỉ thay các nơi đó và giữ bản nháp; không còn nơi nào thay được thì chỉ giải thích.

## Luật thay thế
- Bài thay thế: cùng trung tâm, trạng thái Sẵn sàng, không phải bản sao thư viện hoặc demo, cùng kỹ năng, đủ ngân hàng lựa chọn.
- Có bộ đề thi cần thay: phải cùng part. Có bộ đề thi, Self Study Plan hoặc lượt giao từ Self Study Plan cần thay: không dùng đề kèm phần Writing.
- Lượt giao được thay giữ hạn nộp, buổi học, ghi chú, danh sách học viên; tên bài đổi theo bài mới. Không gửi thông báo mới.
- Lượt giao bị khóa khi có attempt `submitted` hoặc `submitted_at`, không tính học viên demo: cùng luật với `recallClassAssignment`. Bản làm dở và media của nó bị xóa trong cùng batch như khi thu hồi.
- Bộ đề thi bị khóa khi có bất kỳ `quiz_attempt` nào, cùng luật với `PARTS_LOCKED`.
- Lý do khóa: attempt chỉ chụp câu hỏi, còn bài đọc và audio đọc từ đề đang gắn, nên đổi đề sẽ làm sai bài đã nộp.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [API nơi sử dụng và thay thế](phase-01-server-replace.md) | Completed |
| 2 | [Hộp thoại thay thế](phase-02-web-dialog.md) | Completed |

## Acceptance Criteria
- [x] AC1: Bản nháp đang dùng ở lớp học, bộ đề thi, Self Study Plan mà chưa ai nộp: chọn bài thay thế thì mọi nơi trỏ sang bài mới, bản nháp bị xóa, học viên và hạn nộp giữ nguyên.
- [x] AC2: Lượt giao đã có bài nộp và bộ đề đã có lượt làm không bị đổi, bài làm còn nguyên, bản nháp được giữ và giao diện nói rõ điều đó.
- [x] AC2b: Lượt giao chỉ có bản làm dở được thay; giao diện cảnh báo trước, bản dở và media của nó bị xóa, học viên bắt đầu lại với bài mới.
- [x] AC3: Bài thay thế không hợp lệ bị từ chối và không có thay đổi nào được ghi.
- [x] AC4: Bản nháp không nơi nào dùng vẫn xóa như trước; vai trò trợ giảng nhận 403 ở cả hai endpoint mới; trung tâm khác nhận 404.
- [x] AC5: Hộp thoại dùng được bằng bàn phím và ở ba viewport 1440, 768, 375.

## Quyết định của người dùng
Lượt giao có bản làm dở: xóa bản dở rồi thay. Lượt giao đã có bài nộp: giữ đề cũ (chọn ngày 25/12/2026).

## Ngoài phạm vi
Không có DB migration. Không xóa đề Sẵn sàng, không đổi luật khóa nội dung, không tạo bài mới ngay trong hộp thoại (có liên kết tới trang tạo bài).

## Red Team Review
Hai reviewer độc lập chỉ đọc source, 12 phát hiện (4 High, 6 Medium, 1 Low, 1 trùng), nhận cả 12:
1. Đề có thể nằm trong Self Study Plan hệ thống: usage và thay thế không lọc theo trung tâm của bộ.
2. Sau `outcome-unknown` phải đọc snapshot mới, không đọc prop cũ.
3. Hộp thoại luôn mount làm vỡ test trang khi thêm `useQuery`: chỉ mount khi có đề.
4. Tên route bắt đầu làm bài sai; đổi đề giữa chừng trả 409 thay vì 404 gây hiểu nhầm.
5. Bắt đầu tự luyện cũng có khoảng hở tương tự: thêm điều kiện trong INSERT.
6. Mã lỗi mới phải kéo theo tải lại dữ liệu và usage.
7. Ô chọn có thể gửi bài không nhìn thấy sau khi lọc: bỏ chọn khi bị lọc mất.
8. Cache từng mục Self Study Plan giữ bài cũ: làm mới cùng lúc.
9. Bản dở xuất hiện sau khi mở hộp thoại bị xóa mà không cảnh báo: gửi số đã cảnh báo, server so lại.
10. Guard của `recallClassAssignment` không dùng lại được: viết câu lệnh theo tập.
11. File ghi âm học viên nằm ở bucket khác với audio đề: truyền đúng kho.
12. Học viên đang mở bài gặp lỗi khi nộp: tải lại đề và báo rõ.

## Validation Log
- Đối chiếu source cho phát hiện 1, 3, 4, 5, 9, 10, 11: đúng. Không còn claim sai tồn tại.
- Câu hỏi về lượt giao đã có bài làm đã được người dùng trả lời trước khi soát.
- Soát code sau triển khai (reviewer độc lập): không có lỗi Critical. Đã thêm test cho các điều kiện chặn trong SQL, lọc bài thiếu ngân hàng lựa chọn ở hộp thoại, báo đúng kết quả sau khi tải lại, và báo học viên ngay khi lưu tự động gặp bản làm đã bị xóa.
- Bỏ câu nhắc "bản làm dở" khi số lượng bằng 0: server từ chối bằng `REPLACEMENT_IN_PROGRESS` nếu có bản làm dở mới, nên không có bản nào bị xóa mà chưa cảnh báo.
