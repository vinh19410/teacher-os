import type { TableName } from "./merge-texts";

/**
 * Bảng về tiền và hồ sơ học viên: mất một dòng nào là phải tìm ra nguyên nhân, nên
 * không bao giờ xác nhận được.
 */
const NEVER_CONFIRMED = [
	"credit_usage_log",
	"credit_wallet",
	"invoice",
	"payment_transaction",
	"student",
] as const satisfies readonly TableName[];

/**
 * Phần giữa của câu hỏi "từ lúc chuyển đã … , và có chủ ý không", cho từng bảng. Tên
 * bảng trong danh sách không ghép thẳng vào câu hỏi được.
 */
const DELETED: Record<
	Exclude<TableName, (typeof NEVER_CONFIRMED)[number]>,
	string
> = {
	class: "xóa lớp nào",
	assignment_prompt: "xóa đề bài nào",
	assignment_test: "xóa bộ đề nào",
	class_assignment: "xóa bài nào đã giao cho lớp",
	quiz_attempt: "xóa lượt làm bài nào, của học viên nào",
	material: "xóa tài liệu nào",
	syllabus: "xóa giáo trình nào",
	study_pack: "xóa Self Study Plan nào",
	vocab_deck: "xóa bộ từ vựng nào",
	lead: "xóa đăng ký nào gửi từ website",
	ai_grading_draft: "xóa bản chấm nháp nào của AI, trong bài của học viên nào",
	assignment: "xóa bài giao kiểu cũ nào",
	assignment_test_part: "bỏ đề nào ra khỏi bộ đề",
	attendance_absence_shift: "xóa buổi học bù nào, của học viên nào",
	class_assignment_target: "bỏ giao bài cho học viên nào",
	class_material: "gỡ tài liệu nào khỏi lớp",
	class_session: "xóa buổi học nào của lớp",
	class_session_meeting: "xóa phòng Zoom hoặc video của buổi học nào",
	class_study_pack: "bỏ gán Self Study Plan nào, cho lớp nào",
	comment_bank: "xóa nhận xét mẫu nào",
	course: "xóa khóa học nào",
	course_catalog_seed: "xóa khóa học mặc định nào",
	course_category: "xóa nhóm khóa học nào",
	enrollment: "gỡ học viên nào khỏi lớp",
	exam_import_job: "xóa đề nào nhập bằng AI",
	feedback_dispatch: "xóa lượt gửi khảo sát nào",
	feedback_form: "xóa biểu mẫu khảo sát nào",
	feedback_manual_batch: "xóa đợt gửi khảo sát nào",
	feedback_question: "xóa câu hỏi nào trong biểu mẫu khảo sát",
	feedback_response: "xóa phản hồi khảo sát nào",
	feedback_response_answer: "xóa câu trả lời nào trong phản hồi khảo sát",
	feedback_trigger_rule: "xóa quy tắc gửi khảo sát nào",
	grading_feedback_audio_draft:
		"xóa nhận xét bằng giọng nói nào đang soạn, cho học viên nào",
	holiday_session_cancel: "xóa buổi nghỉ lễ nào, của lớp nào",
	holiday_session_shift: "xóa buổi nào được dời do ngày lễ, của lớp nào",
	lesson: "xóa buổi học nào, của học viên nào",
	lesson_material: "gỡ tài liệu nào khỏi buổi học",
	material_folder: "xóa thư mục tài liệu nào",
	mcp_token: "xóa kết nối ứng dụng AI nào",
	class_teacher_assignment: "gỡ giáo viên khỏi lớp nào",
	prompt_owner:
		"đưa nội dung riêng nào của giáo viên vào kho chung, hoặc xóa nội dung nào",
	membership: "gỡ thành viên nào",
	message_template: "xóa mẫu tin nhắn nào",
	message_template_seed: "xóa mẫu tin nhắn mặc định nào",
	notif: "xóa thông báo cũ nào",
	notification_record: "xóa thư hoặc thông báo nào đã gửi",
	org_bank_link: "gỡ liên kết ngân hàng nào",
	org_event: "xóa sự kiện nào trên lịch",
	organization_holiday: "xóa kỳ nghỉ nào",
	organization_holiday_class: "bỏ lớp nào ra khỏi kỳ nghỉ",
	placement_test: "bỏ bài kiểm tra đầu vào nào đang dùng",
	placement_test_audio: "xóa file nghe nào của bài kiểm tra đầu vào",
	placement_test_submission: "xóa bài làm kiểm tra đầu vào nào, của ai",
	quiz_attempt_annotation: "xóa ghi chú nào trên bài làm, của học viên nào",
	quiz_attempt_media: "xóa file ghi âm nào trong bài làm, của học viên nào",
	report: "xóa nhận xét học tập nào, của học viên nào",
	session_package: "xóa gói buổi học nào, của học viên nào",
	speaking_transcript_analysis: "xóa phân tích bài nói nào, của học viên nào",
	student_invitation: "xóa lời mời nào gửi cho học viên",
	study_pack_item: "xóa bài nào trong Self Study Plan",
	syllabus_lesson: "xóa buổi nào trong giáo trình",
	syllabus_lesson_material: "gỡ tài liệu nào khỏi giáo trình",
	syllabus_module: "xóa phần nào của giáo trình",
	teacher_notification: "xóa thông báo nào của giáo viên",
	teacher_notification_read: "xóa dấu đã đọc của thông báo nào",
	vocab_card: "xóa thẻ ôn từ nào, của học viên nào",
	vocab_group: "xóa nhóm từ vựng nào",
	vocab_review_log: "xóa lượt ôn từ nào, của học viên nào",
	vocab_suggestion: "xóa gợi ý từ vựng nào",
	vocab_word: "xóa từ vựng nào",
	weekly_student_report_config: "xóa cài đặt báo cáo tuần nào",
	weekly_student_report_run: "xóa báo cáo tuần nào đã gửi",
	workspace_settings: "xóa cài đặt cũ nào",
};

/** `undefined` với bảng không xác nhận được, và với bảng màn hình chưa biết. */
export const deletedQuestion = (table: string): string | undefined =>
	Object.hasOwn(DELETED, table)
		? DELETED[table as keyof typeof DELETED]
		: undefined;
