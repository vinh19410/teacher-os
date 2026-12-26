---
title: "feat(student): hiện nội dung câu hỏi trong Bảng đáp án sau khi nộp bài"
description: "Bảng đáp án chỉ có đúng/sai và đáp án nên học viên không nhớ đã trả lời câu nào."
status: completed
priority: P2
effort: 3h
branch: feat/quiz-result-question-text
tags: [student, web, server, ui, quiz]
blockedBy: []
blocks: []
created: 2026-12-25
---

# Plan: Hiện nội dung câu hỏi trong Bảng đáp án

## Outcome
Sau khi nộp bài, mỗi dòng trong "Bảng đáp án" có nội dung câu hỏi nằm trên đáp án của học viên và đáp án đúng.

## Hiện trạng
- `buildQuizReviewItems` (`apps/server/src/lib/quiz-review.ts:250`) chỉ gửi `stem` cho câu `classify`; các dạng khác chỉ có `verdict`, `key`, `answer`.
- `quizAttemptItemSchema.stem` (`packages/api/src/contracts.ts:5101`) đã là field optional và đã có trên `main`, nên không cần field mới; bundle đang mở vẫn parse được.
- `AttemptCompactList` (`packages/ui/src/components/quiz/attempt-compact-list.tsx`) dùng chung cho màn học viên, bản làm thử của giáo viên và cột bên của màn chấm.

## Quyết định
1. Server gửi `stem` cho mọi dạng câu ở summary của học viên, lấy từ snapshot của lượt làm.
2. Helper `quizStemText` ở `packages/api/src/lib/quiz-stem.ts` gộp khoảng trắng và đổi tiền tố `[table] r1 c2: a / b` thành "Hàng 1 — Cột 2: a / b" như màn làm bài. Không gỡ thẻ HTML, vì màn làm bài hiện stem dạng text thô và gỡ thẻ sẽ làm mất chữ ở câu như `x < 5 và y > 3`.
3. `AttemptCompactList` có prop `stemLayout`: `inline` (mặc định, dùng cho classify) và `stacked` (câu hỏi ở trên, đáp án ở dưới).
4. Bản làm thử của giáo viên hiển thị giống học viên. Cột bên 320px của màn chấm giữ nguyên vì toàn bộ đề đã nằm ngay cạnh.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Hiện câu hỏi trong Bảng đáp án](phase-01-show-question-text.md) | completed |

## Acceptance Criteria
- [x] Summary của học viên trả `stem` cho câu không phải classify, lấy từ snapshot; câu có stem rỗng thì không có field này.
- [x] Mỗi dòng hiện câu hỏi đầy đủ (không cắt), đáp án học viên và đáp án đúng; câu bỏ qua vẫn hiện "—".
- [x] Đề classify giữ nguyên bố cục và chữ "Chưa xếp".
- [x] Payload và giao diện màn chấm của giáo viên không đổi.
- [x] Bản làm thử của giáo viên hiện câu hỏi như học viên.
- [x] Payload lúc đang làm bài và gate 409 không đổi.
- [x] Ảnh ở 3 viewport, light và dark, không tràn ngang.

## Ngoài phạm vi
Không hiện nội dung các lựa chọn (A/B/C, tên heading) trong bảng; phần đó vẫn ở "Xem chi tiết bài làm". Không đổi cách chấm, không có migration.

## Validation Log
- Đã đối chiếu source: `stem` là field optional và đã có trên `origin/main`; `AttemptCompactList` có đúng ba nơi dùng; summary trả 409 trước khi dựng `items` nếu bài chưa nộp.
- Không có quyết định nào cần hỏi người dùng.

## Red Team Review
Một reviewer độc lập, chỉ đọc source, gộp góc nhìn giả định và bảo mật. 0 Critical, 0 High, 0 Medium, 3 Low, đều đã nhận:
- Đề trộn classify đổi nhãn câu bỏ qua từ "Chưa xếp" thành "—": chấp nhận và ghi vào test matrix.
- Phạm vi cờ `includeStems` chưa rõ: đã ghi rõ câu classify luôn có `stem`.
- Ước lượng payload sai: đã sửa theo từng phần của đề.
- Thiếu bước `design:compare` và kiểm tra focus bàn phím: đã thêm.
- Bảo mật: không lộ thêm dữ liệu, vì học viên đã thấy `stem` khi làm bài và ở màn chi tiết.
