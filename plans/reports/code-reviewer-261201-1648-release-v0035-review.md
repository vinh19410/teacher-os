# Review trước release lên PRODUCTION — diff `origin/main..HEAD` (develop @ 766be768)

Phạm vi: `git diff origin/main HEAD -- apps packages scripts .github docs` (diff hai chấm, 170 file, +38k/-1.6k gồm cả test). Commit trong phạm vi: `21d88bfd..bde34ee2` (#1110, #1011, #984, #897, #905 + migration 0109, #782, #1117, placement skeleton, #948 + migration 0110, #1124, #1123).
Cách làm: chỉ đọc. Không chạy build/test, controller đang chạy.

## Kết luận: **APPROVE WITH CONDITIONS**

Không có lỗi nào phải chặn release. Hai migration chỉ cộng thêm. Cron phục hồi có giới hạn rõ ràng và không thể gửi email hàng loạt. Code `excused_shift` bảo vệ khá kỹ: CAS bằng `CASE … ELSE NULL` cộng ràng buộc NOT NULL, đủ unique index, và chặn mọi đường xoá hay dời lesson đã biết. Còn một rủi ro thật trong cửa sổ rolling-deploy (H1) và một bước định lượng nên làm trước deploy (M1).

---

## Pass 1 — Critical / High

### H1. Tab web cũ lưu lại cả ca sẽ âm thầm xoá buổi bù `excused_shift` (rolling deploy)
- `apps/server/src/routes/daily-attendance.ts:98-106`: khi client không gửi `?v=2`, `serializeAttendanceForVersion` trả `excused_shift` dưới dạng `"excused"`.
- Bundle web cũ (origin/main) gọi `/api/attendance/daily` và `/overdue` không kèm `v=2`. Khi lưu, nó gửi **toàn bộ roster** qua `PUT /api/classes/:id/sessions/:date/attendance`, vì server bắt buộc đủ sĩ số, xem `attendance-service.ts:290-303`.
- `apps/server/src/lib/attendance-service.ts:568-684` thấy old=`excused_shift`, new=`excused` nên đi vào nhánh hoàn tác. Nhánh này xoá dòng `attendance_absence_shift`, xoá lesson buổi bù và đổi buổi gốc thành "Bảo lưu buổi".
- **Kịch bản lỗi:** sau deploy, GV A (đã tải trang mới) chấm "Vắng dời buổi" cho học viên X và hệ thống tạo buổi bù. GV B vẫn để tab `/attendance` mở từ trước deploy. B sửa ghi chú cho học viên Y cùng ca rồi bấm Lưu. Server trả 200, buổi bù của X biến mất mà không có cảnh báo nào, và hạn mức X đã dùng giảm đi 1. Đây là mất dữ liệu nghiệp vụ.
- Mức độ: xác suất thấp, vì cần tab SPA cũ sống qua deploy, lưu đúng ca có `excused_shift` vừa được tạo, và buổi bù chưa bị chạm. Hậu quả là mất dữ liệu âm thầm.
- **Cách sửa đề xuất** (chọn một):
  1. Server: nếu PUT không mang dấu hiệu v2 (query `?v=2` hoặc header) và old=`excused_shift`, new=`excused`, thì coi là re-save idempotent và giữ nguyên `excused_shift`. Web mới gửi kèm dấu v2.
  2. Chấp nhận rủi ro: deploy ngoài giờ dạy và nhắn giáo viên tải lại trang sau release.
- Test gap: `attendance-absence-shift.test.ts` chưa có case "client v1 lưu lại hàng `excused_shift`".

### M1. Lượt cron đầu sau deploy sẽ xử lý tồn đọng `queued` trên prod. Nên đo trước khi merge.
`apps/server/src/lib/notifications/recover-stuck-queued.ts:322-469`. Sau 0109, mọi dòng cũ có `queued_at = NULL`, nên tuổi được tính bằng `coalesce(queued_at, created_at)`.
- Dòng `queued` ≥ 2h: chuyển `failed` theo lô 50/tick, **không gửi email**. Đúng thiết kế, không spam.
- Dòng `queued` 15'–2h: **tự gửi lại** tối đa 15 dòng/tick, ngân sách 25s, giãn 550ms, `maxPasses=1`, giữ `resend_epoch` để Idempotency-Key của Resend chặn gửi trùng. `session_link_reminder` được kiểm lại cửa sổ giờ và lesson/enrollment còn sống. Theo code, không thể gửi hàng loạt và không gửi nhầm link của buổi đã qua.
- Dòng `queued` có `sent_at IS NOT NULL` và đã ≥ 15': **đánh dấu `sent`/`read` mà không gửi** (dòng 341, 386-402). Requeue bản cũ (origin/main `requeue.ts`) không reset `sent_at`. Nếu prod có dòng như vậy, chúng sẽ hiện "đã gửi" dù email chưa đi.
- **Điều kiện:** chạy query đọc trên D1 prod trước khi merge để biết lượt đầu chạm bao nhiêu dòng:
  ```sql
  SELECT (sent_at IS NOT NULL) AS has_sent_at,
         CASE WHEN created_at <= (unixepoch()*1000 - 7200000) THEN '>=2h'
              WHEN created_at <= (unixepoch()*1000 - 900000) THEN '15m-2h' ELSE '<15m' END AS age,
         event_type, count(*)
  FROM notification_record WHERE status = 'queued' GROUP BY 1,2,3;
  ```
  Nhóm `15m-2h` sẽ nhận email thật. Nhóm `has_sent_at=1` sẽ bị chốt `sent`.

### Không phải lỗi (đã kiểm chứng)
- **Migration 0109/0110:** chỉ cộng thêm (`ADD COLUMN` nullable, `CREATE TABLE`/`INDEX`), không rebuild hay sửa dữ liệu cũ. Unique `source_lesson_id` đúng vì `lesson` là bản ghi riêng của từng enrollment.
- **FK cascade trên `lesson`:** mọi đường `delete(lesson)` đều chặn buổi bù hoặc dọn shift trước khi xoá:
  - `syllabus.ts:966`: guard "không có lesson absent hoặc có attendance".
  - `class-start-date-reschedule.ts:926`: `noStartedLessonsSql` ở dòng 574-581 chặn khi có `absent`.
  - `holidays.ts:1786`: `notAbsenceMakeupSql`.
  - `kernel.ts:2077-2112`: xoá shift trước khi xoá lesson.
  - `kernel.ts:5237`: guard ở dòng 5254.
  - Hủy buổi bù bị chặn ở `kernel.ts:4000-4030`.
- **Auth/org scope:** `PUT /api/lessons/:id/attendance` (`kernel.ts:5611`) có kernelCtx, `findLessonAction(orgId)`, scope, enrollment mismatch và chặn khi đã removed. `GET /progress/overview` (`vocab-teacher.ts:1349`) lọc `orgId` cho class/student; các query library theo `studentId` đã được lọc org từ trước. Student API không lộ `attendanceNote`.
- **Rolling deploy về hình dạng response:** field v2 chỉ phát ra khi có `?v=2`. `studentClassLessonSchema` không strict nên field mới vô hại với client cũ. Không có route nào bị xoá.
- **Race tạo buổi bù:** unique `(enrollment_id, makeup_date)` cộng retry ×3 (`attendance-service.ts:747-797`). Cron recovery chạy song song với deliver nền được bảo vệ bằng CAS `status='queued' AND resend_epoch` cộng Idempotency-Key.
- **Ghi log đã che dữ liệu nhạy cảm:** `sanitizeDeliveryError` thay phần `params:` của `DrizzleQueryError` (`deliver.ts`) và được dùng cho log cron và log resend.

## Pass 2 — Thông tin (không chặn)

- **L1. Giới hạn 100 bind params của D1, regression nhỏ:** `attendance-service.ts:383-387`. Ở mode session, `targetCountGuard` nhét toàn bộ `targetLessonIds` vào một câu UPDATE, khoảng N+15 param. Guard cũ trên origin/main không có `inArray`. Một ca có hơn khoảng 85 học viên active sẽ gây lỗi "too many SQL variables" và trả 500. Thực tế lớp nhỏ nên khó xảy ra. Có thể bỏ `inArray` trong guard khi mode là `session`, vì guard sĩ số đã đủ.
- **L2.** `vocab-teacher.ts` `/progress/overview` quét `vocab_review_log` toàn thời gian (truy vấn streak và lastActivity không giới hạn thời gian). Tốn số dòng D1 phải đọc khi dữ liệu lớn, không phải lỗi đúng/sai.
- **L3.** `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL`, nên Worker cũ trả 503 trong khoảng giữa lúc áp 0109 và lúc Worker mới lên. Runbook đã ghi nhận. Bước smoke trong `deploy.yml` đợi tối đa 10 phút nên không ảnh hưởng.
- **L4.** Trong cửa sổ rolling, requeue do Worker cũ thực hiện sẽ không set `queued_at` mà giữ `created_at` cũ. Nếu dòng còn `queued` sau 15', cron có thể chốt `failed` sớm. Cửa sổ rất ngắn.

## E2E specs (full E2E chạy lần đầu trên PR release)

- Đã đối chiếu tự động: lấy mọi chuỗi literal và `data-testid` bị xoá trong `apps/{web,student,admin,lms}/src`, `packages/{ui,api}/src` (không tính test), loại các chuỗi vẫn còn trong source, rồi grep trong `apps/e2e/specs`. **Không còn spec nào tham chiếu chuỗi hay testid đã bị xoá.**
- Chuỗi `"5 phần bài kiểm tra đầu vào"` đã chuyển sang prop `ariaLabel` và vẫn render ra `aria-label` (`apps/student/src/components/ui/tabs.tsx:39`).
- Nhãn điểm danh đổi tên ("Vắng có phép", "Vắng không phép" → "Vắng dời buổi", "Vắng không bù", "Bảo lưu buổi"). Các spec dùng radio (`daily-attendance.spec.ts`) đã cập nhật. Không spec nào còn "Vắng có phép", "Vắng không phép" hay "Nghỉ không phép".
- Rủi ro cần để ý khi đọc kết quả E2E: `schedule-session-modal.spec.ts` (không được sửa trong diff) dùng `anRow.getByRole("button", { name: "Điểm danh" })`, mà Playwright so khớp không phân biệt hoa thường, theo chuỗi con. Modal lịch mới thêm nút "Sửa điểm danh" (`class-session-modal.tsx:410`) nhưng nút này chỉ hiện khi đã có attendance hoặc status khác `upcoming`, nên tại bước focus spec vẫn khớp một nút duy nhất. Khả năng pass cao nhưng chưa chạy được để xác nhận.

## Runbook

`docs/production-release-runbook.md:1124-1129` **có mục cho migration 0110**: hình dạng additive, `/readyz` tự nhận bảng và 6 index, rollback cấm `DROP TABLE`, ưu tiên forward-fix và khôi phục từ bookmark. Mục 0109 ở dòng 1117-1122. Runbook **chưa nhắc** H1 (tab cũ cần tải lại) và query định lượng ở M1. Nên bổ sung vào checklist release.

## Hành động đề xuất (theo thứ tự)
1. Quyết H1: sửa server (giữ `excused_shift` khi client v1 gửi `excused`) hoặc chấp nhận rủi ro, deploy ngoài giờ dạy và thông báo giáo viên tải lại trang.
2. Chạy query ở M1 trên D1 prod trước khi merge, đồng thời backup D1 theo quy trình.
3. (Tuỳ chọn) L1: bỏ `inArray` khỏi `targetCountGuard` khi mode là `session`.

## Câu hỏi còn mở
- Prod hiện có dòng `notification_record` nào `status='queued'` kèm `sent_at` khác NULL không? (Cần chạy query ở M1.)

---

## Kiểm tra lại H1 (bản sửa chưa commit, `git diff -- apps`)

**Kết luận: bản sửa đúng, H1 đã đóng.**

- **Remap đặt đúng chỗ:** `attendance-service.ts` (+318-329) chỉ đổi `excused` thành `excused_shift` khi `preserveExcusedShift` bật **và** giá trị đọc từ DB ở lượt hiện tại là `excused_shift`. Việc remap chạy lại sau mỗi lần đọc roster trong vòng retry. Kiểm tra trùng `lessonId` và kiểm tra đủ sĩ số vẫn dùng `input.entries` gốc, không bị ảnh hưởng.
- **Entry đã remap đi vào nhánh re-save idempotent:** nhánh này chỉ cập nhật ghi chú, có CAS `attendance='excused_shift' AND status='absent'`, không xoá shift hay buổi bù. Nếu tab khác vừa hoàn tác dòng này, CAS ra NULL, gây lỗi constraint, rồi trả 409 `roster-changed`. Nhánh idempotent không đặt `hasShiftMutation`, nên lỗi được trả về ngay thay vì âm thầm ghi đè. Như vậy là fail-closed, chấp nhận được.
- **Route:** `kernel.ts:5599` đặt `preserveExcusedShift: c.req.query("v") !== "2"`. Client mới gửi `?v=2` qua `saveSessionAttendance`, là nơi duy nhất gọi PUT ca (`apps/web/src/routes/_auth/attendance.tsx:273`). Vì vậy giáo viên trên bản mới vẫn đổi được `excused_shift` sang "Bảo lưu buổi"; test mới khẳng định cả hai chiều.
- **Tab cũ chọn có chủ đích present/late/unexcused** cho dòng đang hiện "Vắng có phép": vẫn đi nhánh hoàn tác và xoá buổi bù chưa bị chạm. Đây là thao tác người dùng chọn rõ ràng, có guard đầy đủ (buổi bù đã chạm hoặc có R2 thì 409), nên không coi là hỏng dữ liệu.
- **Đã rà các đường ghi cũ khác mà bundle origin/main có thể gọi:**
  - Check-in hoặc hủy theo lesson (`kernel.ts:3970-4030`) chỉ áp cho dòng `upcoming`. Buổi gốc đang `absent` nên không bị chạm; hủy buổi bù bị khoá.
  - Complete hoặc cancel theo occurrence (`kernel.ts:5383-5450`): `occurrenceUpdate` với `statusFilter=true` chỉ đụng dòng `upcoming`; cancel bị khoá khi ngày đó có buổi bù.
  - Sửa hoặc dời occurrence: đã đồng bộ `original_date`/`makeup_date` ở `kernel.ts:4532-4548`.
  - Endpoint ghi điểm danh 1 học viên `PUT /lessons/:id/attendance` là mới, client cũ không gọi.
  - origin/main chỉ có `attendance.tsx` gọi PUT ca.
  - **Không còn đường ghi cũ nào xoá hoặc làm hỏng dòng `excused_shift`.**
- **Nhỏ (không chặn):** response cho client cũ giờ có thêm `makeupDatesByLessonId`. Client cũ chỉ đọc `updated`/`recorded` nên vô hại.
