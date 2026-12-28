import type { PromptOwnerKind } from "@teacher-os/db/schema/prompt-owner";

/**
 * Quy tắc trả dữ liệu khi tách ngược. Dòng có trong sổ luôn về nơi cũ; file này
 * chỉ nói về dòng sinh ra sau khi gộp và về các liên kết bị cắt ngang.
 */
export type HomeRule =
	/** Đi theo dòng cha của cột đầu tiên có giá trị. */
	| { type: "parent"; columns: readonly string[]; otherwise?: HomeRule }
	/** Nội dung riêng, chưa chia sẻ của chính giáo viên. */
	| { type: "owner"; kind: PromptOwnerKind }
	/** Do chính giáo viên tạo sau khi gộp. */
	| { type: "creator"; column: string; createdAt: string }
	/** Học viên mới, đang học các lớp được trả về và không nợ hay trả tiền cho lớp nào khác. */
	| { type: "new-student" }
	/** Của chung trung tâm, ở lại. */
	| { type: "stays" };

const by = (...columns: string[]) => ({ type: "parent", columns }) as const;
const STAYS: HomeRule = { type: "stays" };
const CLASS = by("class_id");
const ATTEMPT = by("attempt_id");
const STUDENT = by("student_id");
const ENROLLED = by("enrollment_id", "student_id");

/** Mọi bảng được chuyển hoặc đi theo; test bắt danh sách này phải đủ. */
export const HOME_RULES: Readonly<Record<string, HomeRule>> = {
	ai_grading_draft: ATTEMPT,
	assignment: STUDENT,
	assignment_prompt: { type: "owner", kind: "prompt" },
	assignment_test: { type: "owner", kind: "test" },
	assignment_test_part: by("test_id"),
	attendance_absence_shift: CLASS,
	class: STAYS,
	class_assignment: CLASS,
	class_assignment_target: by("assignment_id"),
	class_material: CLASS,
	class_session: CLASS,
	class_session_meeting: CLASS,
	class_study_pack: CLASS,
	comment_bank: STAYS,
	course: STAYS,
	course_category: STAYS,
	enrollment: CLASS,
	exam_import_job: {
		type: "creator",
		column: "created_by",
		createdAt: "started_at",
	},
	feedback_dispatch: by("class_id", "enrollment_id", "student_id"),
	feedback_form: STAYS,
	feedback_manual_batch: CLASS,
	feedback_question: by("form_id"),
	feedback_response: by("dispatch_id"),
	feedback_response_answer: by("response_id"),
	feedback_trigger_rule: CLASS,
	grading_feedback_audio_draft: ATTEMPT,
	holiday_session_cancel: CLASS,
	holiday_session_shift: CLASS,
	invoice: ENROLLED,
	lead: STAYS,
	lesson: CLASS,
	lesson_material: CLASS,
	material: { type: "owner", kind: "material" },
	material_folder: STAYS,
	message_template: STAYS,
	notif: STAYS,
	notification_record: STUDENT,
	org_event: STAYS,
	organization_holiday: STAYS,
	// Kỳ nghỉ có thể áp cho lớp của cả hai bên, nên dòng này đi theo lớp.
	organization_holiday_class: CLASS,
	payment_transaction: by("invoice_id"),
	placement_test_submission: by("student_id", "lead_id"),
	quiz_attempt: by("assignment_id", "student_id"),
	quiz_attempt_annotation: ATTEMPT,
	quiz_attempt_media: ATTEMPT,
	report: STUDENT,
	session_package: ENROLLED,
	speaking_transcript_analysis: ATTEMPT,
	student: { type: "new-student" },
	student_invitation: STAYS,
	study_pack: { type: "owner", kind: "study_pack" },
	study_pack_item: by("pack_id"),
	syllabus: { ...CLASS, otherwise: { type: "owner", kind: "syllabus" } },
	syllabus_lesson: by("module_id"),
	syllabus_lesson_material: by("syllabus_lesson_id"),
	syllabus_module: by("syllabus_id"),
	teacher_notification: STUDENT,
	teacher_notification_read: by("notification_id"),
	vocab_card: STUDENT,
	vocab_deck: { ...CLASS, otherwise: { type: "owner", kind: "vocab_deck" } },
	vocab_group: STAYS,
	vocab_review_log: STUDENT,
	vocab_suggestion: STUDENT,
	vocab_word: by("deck_id"),
};

/**
 * Cách nối lại một liên kết có hai đầu về hai nơi khác nhau. Liên kết không có
 * tên ở đây không được phép bị cắt: gặp là phải xử lý bằng tay.
 */
export type SplitLink =
	/** Nơi còn dùng nhận một bản sao của nội dung. */
	| "clone"
	/** Bỏ liên kết: chỉ là chỗ xếp hoặc nguồn gốc, không mất nội dung. */
	| "detach"
	/**
	 * Học viên ở lại nơi họ đang học. Nơi kia giữ lịch sử bằng một hồ sơ không có
	 * thông tin liên hệ và không đăng nhập được.
	 */
	| "student";

export const SPLIT_LINKS: Readonly<Record<string, SplitLink>> = {
	"assignment.student_id": "student",
	"class_assignment_target.student_id": "student",
	"enrollment.student_id": "student",
	"feedback_dispatch.student_id": "student",
	"feedback_response.student_id": "student",
	"invoice.student_id": "student",
	"notification_record.student_id": "student",
	"placement_test_submission.student_id": "student",
	"quiz_attempt.student_id": "student",
	"report.student_id": "student",
	"session_package.student_id": "student",
	"teacher_notification.student_id": "student",
	"vocab_suggestion.student_id": "student",
	"assignment_test_part.prompt_id": "clone",
	"class_assignment.prompt_id": "clone",
	"class_material.material_id": "clone",
	"class_study_pack.pack_id": "clone",
	"course.category_id": "clone",
	"exam_import_job.published_test_id": "detach",
	"feedback_dispatch.form_id": "clone",
	"feedback_dispatch.manual_batch_id": "detach",
	"feedback_dispatch.trigger_rule_id": "detach",
	"feedback_manual_batch.form_id": "clone",
	"feedback_response.form_id": "clone",
	"feedback_response_answer.form_id": "clone",
	"feedback_response_answer.question_id": "clone",
	"feedback_trigger_rule.form_id": "clone",
	"holiday_session_cancel.holiday_id": "clone",
	"holiday_session_shift.holiday_id": "clone",
	"lesson_material.material_id": "clone",
	"material.folder_id": "detach",
	"material_folder.parent_id": "detach",
	"organization_holiday_class.holiday_id": "clone",
	"placement_test_submission.final_course_id": "detach",
	"placement_test_submission.lead_id": "detach",
	"quiz_attempt.test_id": "clone",
	"study_pack.source_pack_id": "detach",
	"study_pack_item.source_id": "clone",
	"syllabus.source_template_id": "detach",
	"syllabus_lesson_material.material_id": "clone",
	"vocab_card.word_id": "clone",
	"vocab_deck.group_id": "detach",
	"vocab_deck.source_deck_id": "detach",
	"vocab_suggestion.deck_id": "clone",
};

export interface CloneRule {
	table: string;
	/** Bảng con: sao chép theo dòng cha mà cột này trỏ tới. */
	inside?: string;
	/** Loại nội dung riêng tương ứng. */
	kind?: PromptOwnerKind;
	/** Cột chỉ có nghĩa ở nơi cũ. */
	cleared?: readonly string[];
	/** Tên phải khác mọi tên đã có ở nơi nhận. */
	renamed?: string;
}

/** Nội dung sao chép được, đứng sau những bảng mà nó trỏ tới. */
export const CLONES: readonly CloneRule[] = [
	{ table: "course_category", renamed: "name" },
	{ table: "feedback_form" },
	{ table: "feedback_question", inside: "form_id" },
	{ table: "organization_holiday" },
	{ table: "material", kind: "material", cleared: ["folder_id"] },
	{ table: "assignment_prompt", kind: "prompt" },
	{ table: "assignment_test", kind: "test" },
	{ table: "assignment_test_part", inside: "test_id" },
	{ table: "study_pack", kind: "study_pack", cleared: ["source_pack_id"] },
	{ table: "study_pack_item", inside: "pack_id" },
	{
		table: "vocab_deck",
		kind: "vocab_deck",
		cleared: ["class_id", "group_id", "source_deck_id"],
	},
	{ table: "vocab_word", inside: "deck_id" },
];
