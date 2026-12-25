# Journal: Thiết kế & lập kế hoạch Progress Tracker Reading & Listening (2026-12-13)

## Bối cảnh

Từ file mẫu `.orca/drops/[VY NGÔ] PROGRESS TRACKER.xlsx` (sheet Reading gồm 9 bài / 45 dòng lỗi và sheet Listening gồm 1 bài / 7 dòng lỗi), cần phân bổ và số hóa quy trình tự theo dõi tiến độ làm bài Reading & Listening của học viên lên Teacher OS.

## Quyết định phạm vi & kiến trúc đã chốt

1. **Phạm vi dữ liệu (Phương án 2):** Xây dựng Progress Tracker gắn trực tiếp vào các lượt làm bài `quiz_attempt` đã nộp (`status = 'submitted'`) trong hệ thống — bao gồm bài tập lớp, Self Study Plan (`mode = 'assignment'`) và bài tự luyện (`mode = 'practice'`), loại trừ bài `shadowing`. Không làm luồng nhập bài làm ngoài hệ thống hay import `.xlsx`.
2. **Giám sát chuyên sâu từ giáo viên:** Theo dõi trạng thái chữa lỗi theo bài (`no_mistakes | pending | partial | done`), bổ sung tab `Tiến độ R/L` tại `/students/$studentId` và cho phép giáo viên nhận xét trực tiếp (`teacherComment`) lên từng lỗi sai ở cả tab học viên lẫn `/grading/$attemptId` (`AutoSubmissionView`), kèm thông báo `in_app` (`mistake_feedback`).
3. **Mở ngay trên PROD:** Trang `/tracker` (`Tiến độ R/L`) hoạt động độc lập với cờ `VITE_STUDENT_PRACTICE_ENABLED` để học viên sử dụng được ngay với bài lớp và Self Study Plan.

## Các quyết định kỹ thuật & rủi ro đã xử lý trong plan

- **Tách bảng mục tiêu `student_tracker_goal`:** Không thêm cột vào `student` để giữ nguyên payload snapshot và không làm xáo trộn các test harness hiện có.
- **Tách quyền sở hữu trên `quiz_mistake_reflection`:** Dùng `studentUpdatedAt` (nullable) và helper `isStudentReflected` tách biệt khỏi `teacherComment*` để nhận xét của giáo viên không bị đếm nhầm thành học viên đã chữa lỗi, đồng thời xóa trắng một phía không làm mất dữ liệu phía kia.
- **Trần body write 16 KB:** Các route write reflection nhận tiếng Việt UTF-8 dài (tới 1500 ký tự `rootCause` + 2 ô Paraphrase) nên dùng bodyLimit `16_384` thay cho mức `4096` mặc định của `createQuizWriteGuard`.
- **Công thức mục tiêu theo tỉ lệ chính xác tương đối:** Tính `(correctCount / totalCount) / (targetPer40 / 40)` với 3 ngưỡng liên tiếp `>= 95%` (xanh), `70–94%` (vàng), `< 70%` (đỏ), phủ liền mạch khe hở `90–95%` trong Excel và dùng chung được cho cả bài lẻ 13 câu lẫn Full Test 40 câu.
- **Slot `reviewFooter` ngoài `<fieldset disabled>`:** Mở rộng `QuizReviewItem` và `QuizMcqManyCard` trong `packages/ui` với `reviewFooter` nằm ngoài fieldset khóa đáp án để form phân tích của học viên và form nhận xét của giáo viên luôn tương tác được.
- **Tương thích triển khai lệch nhịp:** Giữ nguyên schema `.strict()` của `GET /api/student/attempts/:attemptId/detail` và `GET /api/grading/:attemptId?v=2`, tải dữ liệu reflection qua endpoint `/reflections` riêng.

## Tài liệu liên quan

- Plan index: [plan.md](../261213-0732-reading-listening-progress-tracker/plan.md)
- Phases: `phase-01-start.md` → `phase-05-teacher-supervision-and-e2e.md`
