---
title: "Bài của buổi thi chỉ hiện khi tới giờ, giáo viên mở sớm được"
description: "Bài giao cho buổi thi giữa kỳ/cuối kỳ bị ẩn với học viên tới giờ bắt đầu buổi; giáo viên có nút mở sớm cho cả lớp."
status: in-progress
priority: P1
issue: 1418
branch: "vinh19410/exam-session-assignment-reveal"
tags: [assignments, notifications, student, web, mcp]
blockedBy: []
blocks: []
created: "2027-01-01T07:05:00Z"
createdBy: "ak:ak-plan"
source: skill
---

# Bài của buổi thi chỉ hiện khi tới giờ

## Outcome
Giáo viên giao bài cho buổi có loại «Thi giữa kỳ» hoặc «Thi cuối kỳ» trước ngày thi mà học viên không thấy bài, không nhận thông báo có tên đề. Đúng giờ bắt đầu buổi, bài tự hiện và học viên được báo. Nếu hai bên hẹn giờ khác, giáo viên bấm «Mở sớm» để mở ngay cho cả lớp.

## Quyết định của người dùng (01/01/2027)
- Mở sớm áp dụng cho **cả lớp một lần**, không chọn từng học viên.
- Bài **đã giao trước đây** giữ nguyên, không ẩn lại.

## Hiện trạng đã kiểm chứng
- `class_assignment.available_at` đã có. Với bài giao tay (`class_study_pack_id IS NULL`), mọi route học viên đã chặn khi `available_at > now` (`apps/server/src/lib/assignment-visibility.ts`, `loadOwnedAttemptWithSkill`). Chưa đường giao tay nào ghi cột này. Vì vậy không cần migration.
- Loại buổi nằm ở `syllabus_lesson.kind`, ánh xạ theo thứ tự buổi dạy (`loadClassCurriculumSummary().byDate`).
- `class_assignment.session_date` được dời ở 7 nơi (kernel sửa/xóa buổi, lịch nghỉ áp/hoàn tác, đổi ngày khai giảng, đồng bộ giáo trình, kích hoạt ghi danh).
- Nộp bài không bị chặn theo hạn; hạn chỉ dùng để gắn nhãn trễ.
- Cron duy nhất chạy mỗi 10 phút.

## Thiết kế
1. **Khóa bằng một mốc cố định.** Giao bài cho buổi thi chưa bắt đầu thì `available_at = EXAM_LOCKED_UNTIL` (năm 9999). Bộ lọc học viên, email nhắc hạn 06:00 và báo cáo tuần đã bỏ qua bài có mốc tương lai nên không phải sửa.
2. **Giờ mở được tính từ lịch hiện tại, không lưu sẵn.** `openDueExamAssignments` xét bài khóa có buổi hôm qua hoặc hôm nay; buổi vẫn là buổi thi, lớp đang hoạt động và đã tới giờ thì ghi `available_at` = giờ bắt đầu (CAS theo mốc khóa và ngày buổi). Hàm chạy ở route học viên đọc bài và ở cron 10 phút.
3. **Không tính được giờ thì vẫn khóa.** Buổi bị hủy, xóa, dời vì học viên vắng, trượt khỏi vị trí buổi thi do lịch nghỉ, hoặc lớp tạm dừng: bài không tự mở, giáo viên thấy «Chờ bạn mở» và bấm mở. Không đường dời lịch nào phải sửa.
4. **Mở sớm** ghi `available_at = now` cho các bài được chọn của lớp; bài đã mở không bị khóa lại.
5. **Hạn nộp:** lúc giao và lúc sửa hạn, hạn phải sau giờ mở nếu biết giờ mở. Lịch đổi không tự sửa hạn. Lúc mở, hạn đã qua thì thành 23:59 của ngày mở thật (cả `due` và `due_at`).
6. **Thông báo:** không gửi khi bài còn khóa. Lượt nào đổi được mốc khóa thì lượt đó gửi, dùng lại sự kiện `assignment_published`, gộp theo học viên. Bảo trì đang bật thì không lượt nào mở bài.

## Phases
| Phase | Name | Status |
|---|---|---|
| 1 | [Server: khóa, mở, thông báo](./phase-01-server-release.md) | Completed |
| 2 | [Giao diện giáo viên và học viên](./phase-02-web-student-ui.md) | Completed |
| 3 | [Tài liệu, E2E, phát hành staging](./phase-03-docs-e2e-ship.md) | Pending |

## Acceptance criteria
- [x] AC1: giao bài (một, nhiều đề, MCP) cho buổi thi chưa bắt đầu → học viên không thấy ở trang chủ, lớp, buổi, và mở thẳng đường dẫn bị 404; không có thông báo nào được tạo.
- [x] AC2: tới giờ bắt đầu → học viên thấy và làm được; cron gửi đúng một thông báo mỗi học viên.
- [x] AC3: «Mở sớm» → cả lớp thấy ngay, được báo một lần, cron không gửi lại.
- [x] AC4: dời ngày hoặc đổi giờ buổi thi → bài mở theo giờ mới, không mở ở giờ cũ; hủy, dời vì vắng, tạm dừng lớp, hoặc lịch nghỉ làm ngày đó không còn là buổi thi → bài không tự mở.
- [x] AC5: buổi học thường, bài không gắn buổi, bài đã giao trước đây và Self Study Plan không đổi hành vi.
- [x] AC6: giáo viên thấy bài nào chưa mở và mở lúc nào; hộp thoại giao bài báo trước.

## Non-goals
- Mở riêng từng học viên; ẩn lại bài đã mở; hẹn giờ mở cho buổi thường; ẩn tài liệu (không phải bài tập) của buổi thi; khóa nộp sau hạn.

## Rollback
Không migration. Lùi code thì làm theo mục "Held test papers" trong `docs/production-release-runbook.md`: bản cũ không tự mở bài đang khóa và cũng không có nút mở.

## Giới hạn đã biết
- Bài bám ngày của buổi, không bám bài học trong giáo trình (muốn bám bài học phải thêm cột). Khi lịch nghỉ làm buổi thi trượt sang ngày khác, giáo viên phải tự bấm mở.
- Lớp nhóm có một học viên dời buổi: bài vẫn mở cho cả lớp, vì mở theo lớp.
- Học viên không vào trang và cron chưa chạy thì thông báo trễ tối đa 10 phút; bài vẫn hiện đúng giờ khi học viên tải trang.
- Lớp xếp lịch tự động đã dời một buổi sang ngày khác, sau đó có học viên mới vào lớp: học viên mới vẫn nhận ngày cũ (lỗi có từ trước, bộ sinh lịch không biết buổi đã dời). Lớp dư một ngày, số thứ tự buổi lệch, và buổi thi thật có thể mất nhãn thi: đề đã giao nằm chờ giáo viên mở, đề giao sau đó hiện ngay. AC4 không phủ trường hợp này.
- Học viên trong một lớp có giờ khác nhau ở ngày thi: bài mở theo giờ sớm nhất. Chỉ gặp ở lớp từng đổi giờ rồi nhận thêm học viên trước bản này.
- Gửi thông báo lúc bài tự mở bị lỗi thì chỉ ghi log, không gửi lại; bài vẫn hiện.

## Red Team Review
### Session — 2027-01-01
**Findings:** 19 từ hai reviewer, cùng tư vấn kongming (CONDITIONAL). Trùng lặp được gộp còn 12; 12 chấp nhận, 0 bác bỏ.

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | Lịch nghỉ làm ngày gắn đề không còn là buổi thi, đề mở sớm một buổi | Critical | Accept: xét lại loại buổi lúc mở | Thiết kế 2, 3 |
| 2 | Buổi 1:1 dời vì vắng vẫn mở giờ cũ | High | Accept | Thiết kế 3 |
| 3 | Bài bị giữ không sửa được hạn, mở ra là quá hạn | High | Accept | Thiết kế 5 |
| 4 | Lớp tạm dừng vẫn mở | High | Accept | Thiết kế 2 |
| 5 | Học viên thêm sau bị báo hai lần | High | Accept: chỉ lượt mở mới gửi | Thiết kế 6 |
| 6 | Đường dẫn route sai, thiếu khai báo phạm vi cho giáo viên đứng lớp | High | Accept | Phase 1, 1.4 |
| 7 | Mẫu tin nhắn ở `template-composer-modal.tsx` lộ tên đề | High | Accept | Phase 2, 2.2 |
| 8 | Bảng điều khiển tính bài khóa là quá hạn | Medium | Accept | Phase 2, 2.2 |
| 9 | Một số lần đổi lịch không nằm trong batch; đồng hồ cũ khóa lại bài | Medium | Accept: không còn UPDATE theo lịch | Thiết kế 2 |
| 10 | Thu hồi bài không gỡ thông báo mở | Medium | Accept: một đề dùng lại khóa cũ; nhiều đề giữ giới hạn sẵn có | Thiết kế 6 |
| 11 | Cron báo bài trong lúc bảo trì | Medium | Accept | Thiết kế 6 |
| 12 | Thiếu nơi dùng mã lỗi, nhãn trạng thái, MCP | Medium | Accept | Phase 1, 2 |

### Whole-Plan Consistency Sweep
- Files reread: plan.md, phase-01, phase-02, phase-03
- Unresolved contradictions: 0

## Validation Log
Bậc Standard. Hai quyết định nghiệp vụ đã có câu trả lời của người dùng (mở cả lớp; bài cũ giữ nguyên). Các điểm còn lại là lựa chọn kỹ thuật đảo ngược được, chọn theo hướng không lộ đề. Failed: 0 sau khi sửa.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-01T11:05:18.157Z (Stop)
Branch: vinh19410/exam-session-assignment-reveal at 5e054c10

Plan phases (from the plan checkboxes): 0 of 4 complete
- phase-01-server-release.md: pending
- phase-02-web-student-ui.md: pending
- phase-03-docs-e2e-ship.md: pending
- plan.md: not started (0/6)

Open steps in plan.md:
- open: AC1: giao bài (một, nhiều đề, MCP) cho buổi thi chưa bắt đầu → học viên không thấy ở trang chủ, lớp, buổi, và mở thẳng đường dẫn bị 404; không có thông báo n...
- open: AC2: tới giờ bắt đầu → học viên thấy và làm được; cron gửi đúng một thông báo mỗi học viên.
- open: AC3: «Mở sớm» → cả lớp thấy ngay, được báo một lần, cron không gửi lại.
- open: AC4: dời ngày hoặc đổi giờ buổi thi → bài mở theo giờ mới, không mở ở giờ cũ; hủy, dời vì vắng, tạm dừng lớp, hoặc lịch nghỉ làm ngày đó không còn là buổi th...
- open: AC5: buổi học thường, bài không gắn buổi, bài đã giao trước đây và Self Study Plan không đổi hành vi.
- more open steps: 1

Uncommitted files: 36
- plans/reports/1418-assign-exam-1440-dark.png
- plans/reports/1418-assign-exam-1440-light.png
- plans/reports/1418-assign-exam-375-dark.png
- plans/reports/1418-assign-exam-375-light.png
- plans/reports/1418-assign-exam-768-dark.png
- plans/reports/1418-assign-exam-768-light.png
- plans/reports/1418-class-locked-1440-dark.png
- plans/reports/1418-class-locked-1440-light.png
- plans/reports/1418-class-locked-375-dark.png
- plans/reports/1418-class-locked-375-light.png
- plans/reports/1418-class-locked-768-dark.png
- plans/reports/1418-class-locked-768-light.png
<!-- agentkit:progress:end -->
