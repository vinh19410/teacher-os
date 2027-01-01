---
title: "Bản xem trước bài tập giống hệt màn làm bài của học viên"
description: "Bản xem trước của giáo viên dùng chung khung làm bài và hàm dựng đề với học viên, thay cho ba bản vẽ lại bằng tay."
status: in-progress
priority: P1
issue: 1419
effort: "1d"
branch: vinh19410/assignment-preview-parity
tags: [feature, web, student, ui, api, server]
created: 2027-01-01
---

# Bản xem trước bài tập giống hệt màn làm bài của học viên

## Outcome

Giáo viên bấm «Xem trước» thì thấy đúng màn hình học viên thấy khi đang làm bài: header, thanh bút tô và từ điển,
bài đọc chia đôi, ô trả lời, thanh số câu, hộp thoại nộp bài. Đúng ở cả máy tính, máy tính bảng và điện thoại.

## Yêu cầu gốc (người dùng, 2027-01-01)

> bản xem trước của bài tập phải mô tả giống 100% giao diện làm bài của học viên

## Nguyên nhân lệch

1. Tab «Đề bài» (`student-preview-paper.tsx`), panel ngân hàng (`prompt-student-paper.tsx`) và hộp giao bài
   (`SelectedPromptPreviewContent`) vẽ lại đề bằng mã riêng, không dùng `QuizPaper` như học viên.
2. Tab «Làm thử» dùng `QuizPaper` nhưng thiếu khung của `quiz-take-view.tsx`: header, chia đôi bài đọc, thanh bút tô,
   hộp thoại nộp. Writing và Speaking không có tab này, chỉ có một ô nhập giả.
3. Dữ liệu dựng khác server: `buildQuizSim` bỏ câu có stem rỗng, Self Study Plan tự chèn câu chữ thay thế, `level` bị mất.

## Phạm vi

- Trang `/teacher/assignments/preview` (từ trang soạn và từ ngân hàng).
- Panel «Đề phía học viên» ở ngân hàng bài tập.
- Phần «Xem trước phía học viên» trong hộp giao bài của lớp.
- Tab «Làm thử» của Self Study Plan.

## Non-goals

- Xem trước bộ đề nhiều phần (`/assignments/tests/preview`): học viên không có màn làm bài tương ứng cho bài giao lớp.
- Overlay xem trước ở trang quản trị, màn bắt đầu/tiếp tục làm bài, và đề tự luyện.
- Không đổi giao diện hay hành vi của học viên. Không migration, không route API mới.
- Không mở route tra từ điển cho giáo viên: ô tra từ hiện giống học viên, khi tra thì báo chỉ tra được trong màn học viên.
- Không ghi âm thật ở bài shadowing phía giáo viên: nút ghi âm vẫn hiện như học viên, bấm vào chỉ có thông báo (`docs/study-packs-runbook.md`).

## Quyết định thiết kế

- Một khung dùng chung `QuizTakeLayout` ở `packages/ui`; màn học viên và bản xem trước cùng render nó.
- Một hàm dựng nội dung đề `buildStudentQuizContent` ở `packages/api`; route `GET .../quiz` và bản xem trước cùng gọi.
- Bản xem trước phủ toàn màn hình. Phần của giáo viên chỉ là một thanh mỏng phía trên, tách khỏi màn học viên.
- Hai tab «Đề bài» / «Làm thử & Soi bài» gộp thành một màn; nộp bài xong vẫn xem được điểm, đáp án và giải thích.
- Panel hẹp và hộp giao bài không đủ chỗ cho cả màn, nên hiện phần đề và ô trả lời bằng chính `QuizPaper`, kèm nút mở bản xem trước toàn màn hình.
- Trạng thái lưu hiện «Đã lưu» như học viên; thanh giáo viên nói rõ bài làm không được lưu.
- Khi chưa biết lớp, đề hiện như lớp IELTS (giống cách server xử lý loại lớp trống).

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Hàm dựng đề dùng chung](./phase-01-shared-student-content.md) | In progress |
| 2 | [Khung làm bài dùng chung](./phase-02-shared-take-layout.md) | In progress |
| 3 | [Màn xem trước của giáo viên](./phase-03-teacher-preview.md) | In progress |
| 4 | [Kiểm chứng và phát hành](./phase-04-verify-and-release.md) | In progress |

## Acceptance criteria

- [x] AC1: cùng một đề, DOM của khung làm bài ở học viên và ở bản xem trước bằng nhau với Reading, Listening có nhóm câu, Listening có file nghe và ngân hàng lựa chọn, sơ đồ, phân loại, Writing, Speaking, Grammar có phần Writing và Shadowing. Chỉ được khác đúng danh sách sau, và test khẳng định đúng danh sách này: id sinh tự động, URL file nghe, thứ tự xáo lựa chọn, dòng hạn nộp, nút thoát, class chiều cao của khung ngoài cùng.
- [x] AC2: ảnh chụp 1440×900, 768×1024 và 375×812 của hai bên trùng bố cục; sáng và tối đều đúng.
- [x] AC3: trước khi nộp, bản xem trước không chứa đáp án, đáp án thay thế, giải thích, transcript; ghi chú giáo viên chỉ hiện với Speaking, đúng như học viên thấy.
- [x] AC4: nộp thử đề tự chấm thì xem được điểm và giải thích; «Làm lại» xóa bài làm. Không có request ghi nào.
- [x] AC5: từ bản xem trước quay lại trang soạn thì bản nháp còn nguyên; quay lại ngân hàng giữ nguyên bộ lọc và từ khóa khi mở từ ngân hàng; mở bằng link trực tiếp thì về danh sách ngân hàng.
- [x] AC6: panel ngân hàng, hộp giao bài và tab «Làm thử» hiện đề bằng cùng component với học viên.
- [ ] AC7: toàn bộ test sẵn có của màn học viên pass mà không sửa kỳ vọng.

## Red Team Review

Session 2027-01-01: `code-reviewer` 10 phát hiện (0 Critical, 5 High, 5 Medium), nhận cả 10. `kongming` GO có điều kiện.

| # | Mức | Phát hiện | Xử lý |
|---|-----|-----------|-------|
| 1 | High | Esc ở hộp thoại con đóng cả bản xem trước | Phase 3, Task 3.2 |
| 2 | High | `aria-modal` tắt phím tắt shadowing | Phase 2, Task 2.3 |
| 3 | High | Bài của Self Study Plan có `groups`, không đi qua `PreviewDraft` được | Phase 3, Task 3.1 |
| 4 | High | `level` và tiêu đề hiển thị lệch với học viên | Phase 3, Task 3.1 |
| 5 | High | AC1 không thể đạt như đã viết | AC1, AC3 viết lại |
| 6 | Medium | Popover từ điển bị overlay che hoặc bị khóa focus | Phase 3, Task 3.2 |
| 7 | Medium | Chưa nói bố cục của tab «Làm thử» | Mở overlay toàn màn hình cho mọi kỹ năng |
| 8 | Medium | Bài viết lẫn từ đề này sang đề khác | Phase 3, Task 3.1 |
| 9 | Medium | Quay lại ngân hàng mất bộ lọc | AC5, Phase 3, Task 3.3 |
| 10 | Medium | Hành vi `QuizPaper` nhúng chưa rõ | Làm thử được, key theo đề |

`kongming`: màn học viên ở `main` và `develop` phải giống nhau trước khi cherry-pick; chạy test màn học viên trên chính nhánh phát hành; spec so sánh phải bấm số câu và mở popover từ điển.

## Validation Log

- Không có câu hỏi nào cần người dùng quyết trước khi làm. Hai điểm phải nêu trong PR và báo cáo: tra từ điển chưa chạy trong bản xem trước; hai tab cũ gộp thành một màn.
- Khi kiểm chứng: spec so sánh bắt được nút ghi âm của Shadowing bị ẩn và vùng thông báo không cuộn theo nội dung; cả hai đã sửa. Spec so cả trạng thái đã trả lời, đã cuộn và hộp nộp bài.
- Bản xem trước không có các trạng thái sau nên không so: dòng hạn nộp, «Đang lưu…»/lỗi lưu, hết phiên, file bài nói đã tải lên, điểm sau khi ghi âm Shadowing.
- Whole-plan consistency sweep: 0 mâu thuẫn còn lại sau khi sửa AC1, AC3, AC5.

<!-- slug: assignment-preview-parity -->

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-01T10:56:50.303Z (Stop)
Branch: vinh19410/assignment-preview-parity at 38052e9a

Plan phases (from the plan checkboxes): 0 of 5 complete
- phase-01-shared-student-content.md: pending
- phase-02-shared-take-layout.md: pending
- phase-03-teacher-preview.md: pending
- phase-04-verify-and-release.md: pending
- plan.md: in progress (6/7)

Open steps in plan.md:
- open: AC7: toàn bộ test sẵn có của màn học viên pass mà không sửa kỳ vọng.

Uncommitted files: 91
- CHANGELOG.md
- DESIGN.md
- apps/e2e/specs/assignment-bank.spec.ts
- apps/e2e/specs/assignment-prompt-create.spec.ts
- apps/e2e/specs/assignment-prompt-reading-types.spec.ts
- apps/e2e/specs/helpers-quiz.ts
- apps/e2e/specs/helpers.ts
- apps/e2e/specs/hybrid-multi-skill-assignment.spec.ts
- apps/e2e/specs/rich-text-content.spec.ts
- apps/e2e/specs/shadowing-lesson.spec.ts
- apps/e2e/specs/student-reading-illustration.spec.ts
- apps/e2e/specs/study-pack.spec.ts
<!-- agentkit:progress:end -->
