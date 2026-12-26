# Journal: Cho phép giáo viên xem kết quả và bài làm Self Study Plan (#1221)

- **Date:** 2026-12-08 01:37 (Europe/London · business TZ `Asia/Ho_Chi_Minh`)
- **Issue:** [#1221](https://github.com/vinh19410/teacher-os/issues/1221)
- **Branch:** `release/1221-self-study-teacher-results-main` (cherry-pick `be207f92` từ nhánh beta / PR `#1227`)
- **Plan:** `plans/261207-1555-fix-self-study-plan-teacher-results/plan.md`
- **Component:** `packages/api`, `apps/server`, `apps/web`, `apps/e2e`, `docs`, `CHANGELOG.md`
- **Status:** Ready for Official PR (`main`) · `package.json` giữ nguyên `0.0.40`

## Bối cảnh & Nguyên nhân gốc rễ

Học viên nộp bài trong **Self Study Plan** thành công và các endpoint xem bài tự chấm (`GET /api/grading/:attemptId?v=2`, `GET /api/grading/:attemptId/audio`) đã hỗ trợ cả 4 kỹ năng của Self Study Plan (`reading`, `listening`, `grammar`, `vocabulary`, bao gồm shadowing), nhưng giáo viên không thể mở xem kết quả từng học viên từ màn hình lớp học vì ba nguyên nhân:

1. `loadClassStudyPacks` trong `apps/server/src/lib/study-pack-assign.ts` chỉ trả về các số đếm tổng hợp theo ngày (`targetsTotal`, `submittedCount`, `submittedLateCount`, `overdueCount`, `pendingCount`), không có dữ liệu chi tiết từng học viên hay `attemptId`.
2. `ClassStudyPackSection` (`apps/web/src/components/classes/class-study-pack-section.tsx`) chỉ render bảng tĩnh 5 cột, không có nút xem kết quả từng ngày hoặc liên kết sang `/grading/$attemptId`.
3. `ClassDetailRoute` (`apps/web/src/routes/_auth/classes/$classId.tsx`) giữ `practiceMode` hoàn toàn trong local `useState`, không đọc/ghi `?tab=study-pack&assignmentId=`, nên khi giáo viên quay lại từ trang `/grading/$attemptId` sẽ bị rơi về tab mặc định thay vì quay đúng sub-tab Self Study Plan và ngày học vừa mở.

## Thay đổi đã thực hiện

1. **`packages/api`:**
   - Thêm `classStudyPackSubmissionTargetSchema`, `classStudyPackAssignmentSubmissionsResponseSchema` cùng hai type `ClassStudyPackSubmissionTargetView` và `ClassStudyPackAssignmentSubmissionsResponse` (`.strict()`) trong `packages/api/src/contracts.ts`.
   - Bổ sung contract tests trong `packages/api/src/grading-review.contracts.test.ts` (kiểm tra parse đầy đủ điểm, chưa nộp, flip-first `correctCount: null`, và reject key thừa).
2. **`apps/server`:**
   - Thêm `loadStudyPackAssignmentSubmissions` trong `apps/server/src/lib/study-pack-assign.ts` và mount route lazy `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` trong `apps/server/src/routes/study-pack.ts` (bảo vệ bằng `canReviewGrade`, inner join `classTable` + `classStudyPack` + `isNotNull(classAssignment.classStudyPackId)` để chặn cross-org/cross-class/non-pack assignment với `404`).
   - Đồng bộ loại `demo-student:%` across `study-pack-assign.ts` (`assignStudyPackToClass`, `backfillStudyPackTargetsForStudent`, `loadClassStudyPacks`, `loadStudyPackAssignmentSubmissions`) và lọc `eq(quizAttempt.mode, "assignment")` để số đếm bảng tổng khớp 100% với danh sách trong modal.
   - Đếm `totalQuestions` an toàn từ `quizAttempt.questionsSnapshot` qua SQLite JSON1 (`json_valid` + `json_type` + `json_each`), xử lý flip-first an toàn qua `normalizeObjectiveScore` (giữ `correctCount: null` khi thiếu score nhưng vẫn tính đã nộp nếu có `attemptId`), giữ học viên đã rời lớp (`inactive` enrollment) và gói đã huỷ, sắp xếp đã nộp mới nhất lên trước rồi theo tên tiếng Việt (`localeCompare(..., "vi")`).
   - Bổ sung test trong `apps/server/src/lib/study-pack-assign.test.ts`, `apps/server/src/routes/study-pack.test.ts`, và `apps/server/src/routes/grading.test.ts` (xác nhận `GET /api/grading/:attemptId?v=2` & `/audio` cho study pack + shadowing, đồng thời giữ nguyên test loại study pack khỏi `GET /api/grading?includeAuto=1`).
3. **`apps/web`:**
   - Thêm `fetchClassStudyPackAssignmentSubmissions` (hỗ trợ `AbortSignal`) trong `apps/web/src/lib/repos/study-pack.ts` và mở rộng `ModalProps["size"]` thêm `"lg"` (`max-w-2xl`) trong `apps/web/src/components/ui/modal.tsx`.
   - Nâng cấp `ClassStudyPackSection` từ `<table>` sang danh sách single-DOM responsive (lưới 6 cột từ `xl:` trở lên, xếp thẻ dọc dưới `1280px`), thêm nút **Xem kết quả** / **Xem danh sách** mở `<Modal size="lg" scrollableBody>` hiển thị trạng thái nộp bài (`Tự chấm · X/Y`, `Đã nộp · trễ hạn`, `Đã nộp`, `Chưa nộp` / quá hạn), nút thử lại khi lỗi, và link `"Xem bài làm"` tới `/grading/$attemptId?from=study-pack`.
   - Nối điều hướng khứ hồi giữa `validateClassDetailSearch` / `ClassDetailRoute` (`?tab=study-pack&assignmentId=`) trong `apps/web/src/routes/_auth/classes/$classId.tsx` và `GradingReturnSource` / `validateGradingAttemptSearch` / `renderBackLink` (`"Về Self Study Plan"`) trong `apps/web/src/routes/_auth/grading/$attemptId.tsx`.
   - Cập nhật unit tests trong `modal.test.tsx`, `class-study-pack-section.test.tsx`, `$classId.test.tsx`, và `grading/index.test.tsx`.
4. **`apps/e2e`, `docs` & `CHANGELOG.md`:**
   - Mở rộng `apps/e2e/specs/study-pack.spec.ts` kiểm tra luồng mở Modal -> xem bài làm `/grading/$attemptId?from=study-pack` -> bấm `"Về Self Study Plan"` quay lại đúng modal, kèm 14 ảnh POT 3 viewport + light/dark tại `plans/reports/1221-self-study-*.png`.
   - Cập nhật `docs/system-architecture.md` và bổ sung mục `CHANGELOG.md` cho ngày `2026-12-08`.

## Quyết định kỹ thuật & Đánh đổi

- **Chọn Option A — endpoint lazy theo ngày học (`GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions`):** giữ payload của `GET /api/classes/:classId/study-packs` ở mức `O(days)`, tránh phình dữ liệu danh sách lớp khi gói có nhiều ngày và nhiều học viên; chỉ fetch chi tiết từng ngày khi giáo viên bấm mở modal.
- **Giữ single-DOM responsive và nâng breakpoint lên `xl:` trong `ClassStudyPackSection`:** thay vì nhân đôi markup mobile/desktop (dễ làm lệch trạng thái và gãy query `getByText` trong test), giao diện dùng chung một `<ul>/<li>`. Khi rà soát ảnh chụp thực tế ở viewport `768px` phát hiện bố cục bảng bị cắt/chật card, nhóm đã chuyển breakpoint lưới 6 cột từ `md:` lên `xl:` (`>= 1280px`) để tablet `768px`/`1024px` hiển thị dạng thẻ gọn gàng trong `Modal size="lg"` (`max-w-2xl`).
- **Tiêu thụ `assignmentId` một lần bằng `consumedStudyPackAssignmentKey`:** `$classId.tsx` lưu `consumedStudyPackAssignmentKey` (`${cls.id}:${id}`) kết hợp `consumedInitialAssignmentRef` trong `ClassStudyPackSection` để sau khi giáo viên đóng Modal hoặc chuyển qua lại giữa các sub-tab, URL search param còn lại không tự động bật lại Modal ngoài ý muốn.
- **Bảo toàn các non-goals đã khóa phạm vi:** không đưa bài Self Study Plan vào hàng chờ `GET /api/grading?includeAuto=1`, không đụng `KernelSnapshot` (`snapshot.ts`), không thêm field vào `teacherAutoSubmissionSchema` (`.strict()`, tránh deploy-skew), và không sửa `linkPath` trong `teacher-submission-notify.ts`.

## Beta → Official Promotion & Kiểm chứng

- **Beta (`develop`):** PR `#1227` đã merge vào `develop` tại commit `f2f685a0`; workflow CI (`47959720317`) và `Deploy Staging` (`47959720312`) đều chạy xanh.
- **Official (`main`):** Cherry-pick clean thành commit `be207f92` lên nhánh `release/1221-self-study-teacher-results-main` tách từ `origin/main` (`3754e287`), giữ nguyên version `0.0.40` trong `package.json`, không chứa secret hay PII.
- **Tình trạng kế hoạch & tài liệu:** `plans/261207-1555-fix-self-study-plan-teacher-results/plan.md` đã ghi nhận hoàn tất cả 4 phase (kèm 4 Kongming checkpoints `GO` và fresh `code-reviewer` đã xử lý hết findings trước khi ship Beta).
