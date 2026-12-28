---
title: "fix(server,student): giữ buổi học khuya đang diễn ra sau 00:00 giờ Việt Nam"
description: "Buổi bắt đầu hôm qua mà chưa kết thúc vẫn là Buổi tới và vẫn có nút Vào lớp (Zoom)."
status: completed
priority: P2
issue: 841
effort: 1h
branch: vinh19410/loadnextsession-bo-sot-buoi-hoc-khuya-dang-dien
tags: [server, student, bug]
blockedBy: []
blocks: []
created: 2026-12-28
---

# Plan: Buổi học khuya không biến mất lúc 00:00

## Outcome
Học viên học ca 23:30–00:30 vẫn thấy buổi đang học là Buổi tới và vẫn bấm được "Vào lớp (Zoom)" cho đến đúng 00:30, trên Dashboard, thẻ lớp, trang chi tiết lớp và trang Lịch học.

## Nguyên nhân
Quy tắc "ngày của buổi nhỏ hơn hôm nay nghĩa là đã qua" được viết ở bốn nơi, trong khi giờ kết thúc thật (`vietnamSessionEndMs`) có thể nằm ở ngày hôm sau.

| Nơi | Điều kiện sai | Màn bị ảnh hưởng |
|---|---|---|
| `loadNextSession` (`apps/server/src/routes/student-class.ts`) | `gte(lesson.date, todayISO)` | thẻ lớp ở Dashboard, danh sách lớp, Lịch học |
| `selectTodaySchedule` (`apps/student/src/lib/student-overview-selectors.ts`) | `lesson.date === todayISO`; nhánh dự phòng `next.date < todayISO` | thẻ "Lịch hôm nay" |
| `findNextLessonId` (`apps/student/src/components/class/class-lesson-list.tsx`) | `l.date >= todayISO` | trang chi tiết lớp |
| `nextSessionId` và tab "Sắp tới" (`apps/student/src/components/schedule/student-schedule-view.tsx`) | `l.date >= todayISO` | trang Lịch học |

Endpoint `/zoom-join` và `evaluateZoomJoinWindow` đã tính theo giờ thật nên không phải sửa.

## Quyết định
1. Thêm một hàm dùng chung `isRunningPastMidnight(session, now)` trong `packages/api/src/vietnam-date.ts`: đúng khi buổi có ngày là **hôm qua** và giờ kết thúc xác định được, lớn hơn `now`. Mọi nơi đổi thành `date >= todayISO || isRunningPastMidnight(...)`. Quy tắc cho hôm nay và về sau giữ nguyên.
2. Khác đề xuất trong issue ở một điểm: không giữ `end == null` cho buổi hôm qua. Giờ sai định dạng của hôm nay vẫn được coi là chưa kết thúc (#395), nhưng áp cho hôm qua sẽ làm một dòng cũ che mất buổi thật của hôm nay suốt cả ngày.
3. Ở server, buổi hôm qua có trạng thái `cancelled` hoặc `holiday` bị bỏ qua, vì giữ lại chỉ che mất buổi hôm nay. Buổi `completed` hoặc `absent` vẫn được giữ khi chưa hết giờ, vì server chỉ xét thời gian.
4. Ở client, danh sách buổi học chỉ nhận buổi hôm qua có trạng thái `upcoming`. Nhánh dự phòng của thẻ "Lịch hôm nay" tin buổi server đã chọn, vì `nextSession` không mang trạng thái.
5. Thẻ "Lịch hôm nay" sắp theo ngày rồi mới theo giờ, để 23:30 của hôm qua đứng trước buổi hôm nay.
6. Sửa luôn client vì chỉ sửa server gây lỗi mới: khi `/schedule` lỗi, nhánh dự phòng bỏ buổi hôm qua mà server vừa trả, và buổi hôm nay cũng không còn được gửi xuống.
7. Dashboard tải lại overview và schedule khi buổi `nextSession` của hôm qua đã hết giờ. Hiện trang chỉ tải lại lúc đổi ngày, nên nếu không sửa, thẻ lớp sẽ kẹt ở buổi khuya đã xong cho đến khi mở lại trang. Việc kiểm tra chạy theo nhịp một phút sẵn có và tự dừng khi dữ liệu mới về.
8. Trang Lịch học dùng đồng hồ chạy theo phút thay cho mốc cố định lúc mở trang, để buổi khuya rời tab "Sắp tới" khi hết giờ. Trang cũng tải lại lúc đó, vì thẻ lớp hiện `nextSession` do server chọn.

## Ngoài phạm vi
- `nextSession` chỉ chứa một buổi. Khi `/schedule` lỗi, buổi tối nay chỉ hiện lại sau khi buổi khuya kết thúc và dữ liệu được tải lại.
- Trang danh sách lớp và trang chi tiết lớp không tự làm mới khi buổi học hết giờ, giống cách chúng xử lý buổi trong ngày hiện nay. Mở lại trang là đúng.
- Không đổi buổi dài hơn 24 giờ. Form sửa buổi giới hạn 1440 phút.
- Không đổi màn của giáo viên, quy tắc mở Zoom và schema.

## Phases
| # | Phase | Trạng thái |
|---|---|---|
| 1 | [Giữ buổi đang diễn ra qua nửa đêm](./phase-01-keep-running-session.md) | completed |

## Tiêu chí nghiệm thu
- [x] Buổi 23:30 dài 60 phút vẫn là `nextSession` kèm `hasZoom` lúc 00:00:00 và 00:29:59 hôm sau; đúng 00:30:00 thì nhường cho buổi kế tiếp.
- [x] Buổi hôm qua đã kết thúc, đã huỷ, nghỉ lễ, sai định dạng giờ hoặc cách hai ngày không trở thành `nextSession`.
- [x] Buổi hôm nay sai định dạng giờ vẫn giữ hành vi #395.
- [x] Thẻ "Lịch hôm nay", trang chi tiết lớp và trang Lịch học coi buổi khuya còn `upcoming` là đang diễn ra hoặc buổi kế tiếp cho đến khi hết giờ.
- [x] Dashboard và trang Lịch học đang mở sẵn tự chuyển sang buổi tiếp theo trong vòng khoảng một phút sau khi buổi khuya kết thúc.
- [x] Test liên quan, `pnpm check` và `pnpm check-types` đều xanh.

## Red Team Review

### Phiên 2026-12-28
Một reviewer độc lập với hai góc nhìn (giả định, bảo mật) và hai góp ý trước đó của kongming (CONDITIONAL GO, chọn sửa cả server lẫn client). 4 phát hiện, nhận cả 4. Không có rò rỉ dữ liệu: ba nơi gọi đều kiểm tra lớp, ghi danh và `enrollmentId` trước.

| # | Phát hiện | Mức | Kết luận | Áp dụng |
|---|---|---|---|---|
| 1 | Thẻ lớp ở Dashboard đang mở kẹt ở buổi khuya đã kết thúc | High | Nhận | Quyết định 7, Task 1.5 |
| 2 | Đồng hồ trang Lịch học đứng yên từ lúc mở trang | Medium | Nhận | Quyết định 8, Task 1.5 |
| 3 | Nhánh dự phòng không biết trạng thái buổi học | Medium | Nhận | Quyết định 4 |
| 4 | Lệnh Verify bỏ sót `apps/student/test/class-detail.test.tsx` | Medium | Nhận | Task 1.4 |

## Validation Log

### Phiên 2026-12-28
- Mức kiểm tra: Light. 18 khẳng định: 14 đúng, 3 sai (đã sửa theo bảng trên), 1 chờ kết quả test.
- Không còn câu hỏi cần người dùng quyết định.
- Đọc lại cả hai file sau khi sửa: 0 mâu thuẫn còn lại.

## Code Review

Reviewer độc lập đọc diff: 0 Critical, 1 Important, 4 Minor.
- Important, đã sửa: thẻ lớp trên trang Lịch học đang mở kẹt ở buổi khuya đã kết thúc. Trang nay tải lại khi buổi hết giờ.
- Minor, đã sửa: thêm test cấp trang cho Lịch học và cho lần tải lại lúc đổi ngày của Dashboard.
- Minor, để lại: tải lại lỗi thì Dashboard hiện màn báo lỗi dù còn dữ liệu cũ (đã như vậy lúc đổi ngày từ trước); `practice/vocabulary/index.tsx` còn một bản sao của đồng hồ.
