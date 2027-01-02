---
title: "Gộp các bài Reading cùng bài đọc thành một bài"
description: "Từ ngân hàng bài tập, giáo viên gộp các bài Reading dùng chung bài đọc thành một bản nháp mới nhiều nhóm câu hỏi; bài gốc giữ nguyên"
status: pending
priority: P1
effort: "3 phases"
branch: "vinh19410/merge-same-passage-exercises"
tags: [assignments, question-bank, reading, web]
created: 2027-01-02
---

# Gộp các bài Reading cùng bài đọc thành một bài

## Overview

Một bài đọc IELTS thường có nhiều nhóm câu hỏi khác dạng. Hiện mỗi nhóm phải lưu thành
một bài riêng (ví dụ «Hire Me! (Matching Headings)» và «Hire Me! (True/False/Not Given)»),
vì Passage 1 chỉ nhận True/False/Not Given còn Passage 2 chỉ nhận Matching Headings. Học
viên phải mở hai bài và đọc lại cùng một bài đọc.

Thêm nút «Gộp bài» ở ngân hàng bài tập: tìm các bài cùng bài đọc, chọn, sắp thứ tự, đặt
tên, rồi tạo một bản nháp có một bài đọc và nhiều nhóm câu hỏi.

## User decisions (2027-01-02, qua hộp thoại chọn)

1. «Giữ nguyên bài gốc»: bài gộp là bản nháp mới, không đụng bài gốc và lượt đã giao.
2. Hai bài có hai ngân hàng lựa chọn khác nhau: «Chưa cho gộp, báo rõ lý do».

## Design

- Không đổi schema D1, contract hay route: bài gộp dựng ở client rồi đi qua `POST /api/assignments/prompts` như «Nhân bản».
- **Nhóm câu:** lấy theo `buildQuizParts` của từng bài gốc, không phải mỗi bài một nhóm. Mỗi nhóm thành một khối «Questions X–Y» trong `intro`, đánh số từ 1, giữ hướng dẫn riêng. Mỗi câu ghi rõ `type` hiệu dụng (`inferQuestionTypes`).
- **Chỗ trống trong hướng dẫn:** `[n]` và `<strong>(n)</strong>` được gắn theo số câu. Tính câu mà mỗi dấu đang trỏ tới bằng `mapInlineMarkersToQuestions` với số cũ, rồi ghi lại số mới. Dấu không trỏ tới câu nào thì giữ nguyên.
- **`part`/`type`:** `part` là phần đầu tiên của các bài gốc nhận hết các dạng, không có thì `reading_other`. `type` là dạng của nhóm đầu tiên không dùng trình soạn điền từ (trình soạn đó ghi đè mọi câu).
- **Ngân hàng lựa chọn** vẫn ở cấp bài. Hộp thoại chạy `scopeFlattenedOptionBank` trên bài gộp; danh sách không gói được vào một nhóm (hai nhóm dùng chung, hướng dẫn ghi sai số lựa chọn) thì hiện ở đầu phần câu hỏi và hộp thoại báo trước.
- **Bài đọc:** so theo chữ thuần. Khác vài từ (từ 85% cụm ba từ liên tiếp trùng nhau) vẫn chọn được, hộp thoại liệt kê các từ khác và cho chọn dùng bài đọc nào; mặc định lấy của bài có Matching Headings/Information vì câu hỏi trỏ tới nhãn đoạn. Việc chọn này độc lập với thứ tự nhóm.
- **`answerSet`** đặt lại khóa theo từng bài gốc, tối đa 20 ký tự.
- **Trường còn lại:** `band` lấy của bài đầu; `source`, `level`, `prompt`, `imageUrl` lấy giá trị không rỗng đầu tiên; `note` nối các đoạn khác nhau; `writing` lấy phần duy nhất có. Hai ảnh khác nhau hoặc band khác nhau thì hộp thoại báo.
- **Quyền:** chỉ gắn lớp khi mọi bài riêng cùng một lớp mà người gộp đang dạy; nếu không, bài gộp chỉ người gộp thấy.

Bị chặn kèm lý do: hai ngân hàng lựa chọn khác nhau, cùng ngân hàng nhưng một bên đánh số La Mã và một bên đánh chữ cái, bài matching còn thiếu ngân hàng, dùng chung ngân hàng nhưng số câu vượt số lựa chọn, dạng ghim ảnh (`diagram`), dạng phân loại cột (`classify`), hơn 40 câu, hai phần Writing, hướng dẫn hay ghi chú vượt giới hạn.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Logic gộp](./phase-01-merge-logic.md) | - | Pending |
| 2 | [Trình soạn và màn làm bài](./phase-02-composer-and-paper.md) | - | Pending |
| 3 | [Hộp thoại, E2E và tài liệu](./phase-03-merge-dialog.md) | 1, 2 | Pending |

## Success Criteria

- [ ] AC1: Từ bài «Matching Headings», bấm «Gộp bài», thấy bài «True/False/Not Given» cùng bài đọc, gộp được thành một bản nháp; bài gốc và lượt đã giao không đổi.
- [ ] AC2: Màn học viên hiện một bài đọc và hai nhóm câu hỏi đánh số nối tiếp, mỗi nhóm có hướng dẫn riêng; danh sách tiêu đề ở nhóm Matching Headings. Trường hợp danh sách phải nằm ở đầu phần câu hỏi thì hộp thoại báo trước.
- [ ] AC3: Bài gộp chuyển «Sẵn sàng», giao được và chấm đúng đáp án của từng nhóm, kể cả nhóm có chỗ trống nằm trong hướng dẫn.
- [ ] AC4: Cặp không gộp được hiện lý do cụ thể bằng tiếng Việt và không gọi máy chủ.
- [ ] AC5: Giáo viên đổi được thứ tự nhóm và tên bài trước khi tạo; mở bài gộp trong trình soạn sửa được mọi câu, và được cảnh báo khi số câu không còn khớp các khối «Questions X–Y».
- [ ] AC6: Dùng được bằng bàn phím và ở 375, 768, 1440 px.

## Non-goals

Tự chuyển lượt đã giao sang bài gộp, xóa bài gốc, hai ngân hàng lựa chọn trong một bài, gộp Listening/Writing/Speaking/Grammar/Vocabulary, tách bài đã gộp, công cụ MCP.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T09:31:04.606Z (Stop)
Branch: vinh19410/merge-same-passage-exercises at 7e7c343e

Plan phases (from the plan checkboxes): 0 of 3 complete
- phase-01-merge-logic.md: pending
- phase-02-merge-dialog.md: pending
- plan.md: not started (0/6)

Open steps in plan.md:
- open: AC1: Từ bài «Matching Headings», bấm «Gộp bài», thấy bài «True/False/Not Given» cùng bài đọc, gộp được thành một bản nháp; bài gốc và lượt đã giao không đổi.
- open: AC2: Màn học viên hiện một bài đọc và hai nhóm câu hỏi đánh số nối tiếp, mỗi nhóm có hướng dẫn riêng; danh sách tiêu đề ở nhóm Matching Headings. Trường hợp danh sách phải nằm ở đầu phần câu hỏi thì hộp thoại báo trước.
- open: AC3: Bài gộp chuyển «Sẵn sàng», giao được và chấm đúng đáp án của từng nhóm, kể cả nhóm có chỗ trống nằm trong hướng dẫn.
- open: AC4: Cặp không gộp được hiện lý do cụ thể bằng tiếng Việt và không gọi máy chủ.
- open: AC5: Giáo viên đổi được thứ tự nhóm và tên bài trước khi tạo; mở bài gộp trong trình soạn sửa được mọi câu, và được cảnh báo khi số câu không còn khớp các khối «Questions X–Y».
- more open steps: 1

Uncommitted files: 2
- plans/270102-0928-merge-same-passage-exercises/phase-01-merge-logic.md
- plans/270102-0928-merge-same-passage-exercises/phase-02-merge-dialog.md
<!-- agentkit:progress:end -->

## Red Team Review

### Session — 2027-01-02
**Findings:** 9 (9 accepted, 0 rejected). **Severity:** 1 Critical, 5 High, 3 Medium.

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Số `[n]` trong hướng dẫn không đổi theo, đáp án gắn nhầm câu | Critical | Accept | Phase 1 |
| 2 | Ngân hàng lựa chọn có thể hiện ở đầu bài | High | Accept | Phase 2, AC2 |
| 3 | Trình soạn coi đáp án Summary là chữ cái khi bài có ngân hàng | High | Accept | Phase 2 |
| 4 | Bài đọc bị chọn theo thứ tự nhóm, mất nhãn đoạn | High | Accept | Phase 1, 3 |
| 5 | Bài gốc trộn dạng bị dồn thành một nhóm | High | Accept | Phase 1 |
| 6 | Xóa câu làm mất cách chia nhóm | High | Accept | Phase 2 |
| 7 | Lỗi không rõ kết quả có thể tạo hai bản | Medium | Accept | Phase 3 |
| 8 | Chưa định lớp cho bài gộp từ nhiều lớp | Medium | Accept | Phase 3 |
| 9 | Chưa có quy tắc cho các trường còn lại | Medium | Accept | Phase 1 |

## Advisory — Kongming, 2027-01-02: CONDITIONAL

Thiết kế dựng bài ở client là đúng. Bốn điều kiện và cách xử lý:

1. Bài gộp tự kiểm cách chia nhóm trước khi lưu: thêm vào Task 1.3.
2. Dùng dữ liệu thật của cặp «Hire Me!»: repo không có bài này. Test dùng dữ liệu dựng cùng dạng và phủ cả trường hợp hướng dẫn ghi sai số tiêu đề. Xem trước trong hộp thoại là lớp kiểm cuối.
3. Bốn quy tắc cho hướng dẫn: thêm vào Task 1.1, mục 8 đến 10.
4. Quy tắc `type` và chặn hai kiểu đánh số: thêm vào Design.

## Validation Log

### Session — 2027-01-02
- Hai quyết định sản phẩm đã có ở mục User decisions; không còn câu hỏi mở nào cần người dùng chọn.
- Đã kiểm trong mã nguồn: bài trộn dạng và phần «Khác» tạo, sửa, chuyển sẵn sàng, giao, chấm và thống kê được; bài thư viện không có trong ngân hàng nên không bị gộp nhầm.
- Whole-plan sweep: đã đồng bộ tên phase, task, lệnh Verify và AC sau khi thêm phase 2.
