import {
	ORG_MERGE_BLOCKER_MESSAGES,
	type ORG_MERGE_UNDO_MESSAGES,
	type OrgMergeBlockerCode,
	type OrgMergeDryRun,
	type OrgMergeNotices,
} from "@teacher-os/api/org-merge-contracts";

export const ASK_SUPPORT = "Gửi thông tin này cho bộ phận kỹ thuật.";
const WAIT = "Chờ vài phút rồi xem trước lại.";

/** Lời của máy chủ, trừ chỗ nhắc tới tên cột mà màn hình không hiện. */
export const BLOCKER_MESSAGES: Record<OrgMergeBlockerCode, string> = {
	...ORG_MERGE_BLOCKER_MESSAGES,
	LINKED_WITH_CENTER:
		"Dữ liệu của giáo viên này và dữ liệu của trung tâm đang nối với nhau từ trước khi gộp. Phải gỡ các chỗ nối đó rồi xem trước lại.",
};

/** Việc cần làm cho từng lý do chặn, viết cho người không làm kỹ thuật. */
export const BLOCKER_SOLUTIONS: Record<OrgMergeBlockerCode, string> = {
	SOURCE_NOT_FOUND: "Quay lại bước chọn và tải lại danh sách giáo viên.",
	SOURCE_IS_CENTER:
		"Quay lại bước chọn. Chỉ gộp được không gian riêng của một giáo viên.",
	SAME_ORG: "Quay lại bước chọn và đổi trung tâm đích.",
	TARGET_NOT_ACTIVE_CENTER:
		"Chọn một trung tâm đang hoạt động, hoặc tạo trung tâm mới ở mục Trung tâm.",
	SOURCE_ALREADY_MERGING:
		"Quay lại danh sách, tìm lần gộp trước của giáo viên này rồi làm nốt, hoàn tác hoặc hủy.",
	SOURCE_MEMBER_COUNT: `Trong không gian này còn người khác, ví dụ trợ giảng. ${ASK_SUPPORT}`,
	TEACHER_IS_CENTER_OWNER:
		"Để một tài khoản khác làm chủ trung tâm, rồi nhờ bộ phận kỹ thuật gỡ vai trò chủ khỏi tài khoản này. Ngưng thành viên là chưa đủ.",
	TEACHER_HAS_OTHER_MEMBERSHIPS:
		"Nếu giáo viên đang bị ngưng, hãy khôi phục ở mục Trung tâm. Nếu còn thuộc nơi khác, nhờ bộ phận kỹ thuật gỡ ra.",
	SOURCE_HAS_CENTER_DATA: ASK_SUPPORT,
	WEBSITE_INTAKE_POINTS_TO_SOURCE:
		"Mở mục Trung tâm, vào trung tâm đích rồi đặt nó làm nơi nhận mặc định.",
	STUDENT_INTAKE_POINTS_TO_SOURCE:
		"Mở mục Trung tâm, vào trung tâm đích rồi đặt nó làm nơi nhận mặc định.",
	TARGET_PLACEMENT_TEST_MISSING:
		"Chủ trung tâm đích soạn và phát hành bài kiểm tra đầu vào, rồi bạn xem trước lại.",
	RELEASED_MERGE_UNVERIFIED:
		"Quay lại danh sách, tìm lần gộp có nhãn «Chưa đối chiếu» của giáo viên hoặc trung tâm này, bấm Khóa lại để đối chiếu rồi làm tới Hoàn tất.",
	TARGET_BANK_NOT_LINKED:
		"Chủ trung tâm đích mở Hồ sơ và liên kết tài khoản ngân hàng nhận học phí.",
	BANK_ACCOUNT_SHARED: `Hai nơi đang khai cùng một số tài khoản. ${ASK_SUPPORT}`,
	BANK_NOT_RECONCILED:
		"Giáo viên mở Học phí, mở một hóa đơn, bấm Đối soát. Làm xong trong vòng 24 giờ trước khi gộp.",
	TRANSACTIONS_UNMATCHED:
		"Giáo viên mở Học phí, mở một hóa đơn rồi gán từng giao dịch chưa khớp vào đúng hóa đơn.",
	AI_GRADING_RUNNING: WAIT,
	SPEAKING_ANALYSIS_RUNNING: WAIT,
	PLACEMENT_GRADING_RUNNING: WAIT,
	EXAM_IMPORT_RUNNING: WAIT,
	CREDIT_HELD: `${WAIT} Nếu vẫn còn sau 30 phút, báo bộ phận kỹ thuật.`,
	NOTIFICATIONS_QUEUED: WAIT,
	WEEKLY_REPORT_RUNNING: WAIT,
	RECORDINGS_SYNCING: WAIT,
	ATTEMPTS_ACTIVE:
		"Chờ học viên nộp bài. Sau khi nộp cần thêm khoảng 10 phút. Chọn giờ không có lớp và không có hạn nộp sẽ dễ hơn.",
	STUDENT_DUPLICATES_UNRESOLVED:
		"So từng cặp ở phần Học viên trùng bên dưới. Đúng là một người thì duyệt cặp đó. Là hai người khác nhau thì sửa email của một hồ sơ. Xong thì xem trước lại.",
	STUDENT_PAIRS_INVALID:
		"Bỏ chọn các cặp vừa duyệt, xem trước lại rồi duyệt theo danh sách mới.",
	UNIQUE_KEYS_COLLIDE: ASK_SUPPORT,
	REFERENCES_LEFT_BEHIND: `Các mục bị vướng nằm trong bảng bên dưới. ${ASK_SUPPORT}`,
	LINKED_WITH_CENTER: `Các mục đang nối với nhau nằm trong bảng bên dưới. ${ASK_SUPPORT}`,
	TOO_MANY_ROWS: `Màn hình này không xử lý được. ${ASK_SUPPORT}`,
	DEFAULT_COURSE_WITHOUT_MATCH:
		"Chủ trung tâm đích tạo khóa học cùng tên và cùng nhóm với khóa mà giáo viên đang dùng.",
};

/** `DUPLICATE_PROFILE_USED` vẫn có trong danh sách mã nhưng không còn được trả về. */
export const UNDO_SOLUTIONS: Record<
	Exclude<keyof typeof ORG_MERGE_UNDO_MESSAGES, "DUPLICATE_PROFILE_USED">,
	string
> = {
	TEACHER_NOT_IN_CENTER:
		"Mở mục Trung tâm, vào trung tâm đích, tìm giáo viên này trong danh sách thành viên rồi bấm Khôi phục.",
	CLASS_HAS_OTHER_TEACHER:
		"Chủ trung tâm mở từng lớp của giáo viên này, gỡ giáo viên khác khỏi lớp, rồi bạn kiểm tra lại.",
	STUDENT_IN_BOTH_PLACES:
		"Chủ trung tâm quyết định từng học viên học tiếp ở đâu rồi gỡ khỏi lớp bên kia. Không chọn được thì giữ nguyên bản đã gộp.",
	LINKS_ACROSS: `Các mục đang nối với nhau nằm trong bảng bên dưới. ${ASK_SUPPORT}`,
};

/** Bảng được đếm riêng ở phần tóm tắt, theo thứ tự hiện. */
export const MAIN_TABLES = [
	"class",
	"student",
	"assignment_prompt",
	"assignment_test",
	"class_assignment",
	"quiz_attempt",
	"material",
	"syllabus",
	"study_pack",
	"vocab_deck",
	"invoice",
	"lead",
] as const;

const TABLE_LABELS: Record<string, string> = {
	class: "Lớp học",
	student: "Học viên",
	assignment_prompt: "Đề bài",
	assignment_test: "Bộ đề",
	class_assignment: "Bài đã giao cho lớp",
	quiz_attempt: "Lượt làm bài",
	material: "Tài liệu",
	syllabus: "Giáo trình",
	study_pack: "Self Study Plan",
	vocab_deck: "Bộ từ vựng",
	invoice: "Hóa đơn",
	lead: "Đăng ký từ website",
	ai_grading_draft: "Bản chấm nháp của AI",
	assignment: "Bài giao kiểu cũ",
	assignment_test_part: "Phần của bộ đề",
	attendance_absence_shift: "Buổi học bù do vắng",
	class_assignment_target: "Học viên được giao bài",
	class_material: "Tài liệu của lớp",
	class_session: "Buổi học của lớp",
	class_session_meeting: "Phòng Zoom và video buổi học",
	class_study_pack: "Self Study Plan đã gán cho lớp",
	comment_bank: "Nhận xét mẫu",
	course: "Khóa học",
	course_catalog_seed: "Cờ danh mục khóa học mặc định",
	course_category: "Nhóm khóa học",
	credit_usage_log: "Sổ credit",
	credit_wallet: "Ví credit",
	enrollment: "Lượt ghi danh",
	exam_import_job: "Đề nhập bằng AI",
	feedback_dispatch: "Khảo sát đã gửi",
	feedback_form: "Biểu mẫu khảo sát",
	feedback_manual_batch: "Đợt gửi khảo sát",
	feedback_question: "Câu hỏi khảo sát",
	feedback_response: "Phản hồi khảo sát",
	feedback_response_answer: "Câu trả lời khảo sát",
	feedback_trigger_rule: "Quy tắc gửi khảo sát",
	grading_feedback_audio_draft: "Nhận xét bằng giọng nói đang soạn",
	holiday_session_cancel: "Buổi nghỉ do ngày lễ",
	holiday_session_shift: "Buổi dời do ngày lễ",
	lesson: "Buổi học của từng học viên",
	lesson_material: "Tài liệu của buổi học",
	material_folder: "Thư mục tài liệu",
	mcp_token: "Mã kết nối ứng dụng AI",
	class_teacher_assignment: "Phân công giáo viên",
	prompt_owner: "Dấu giữ riêng cho giáo viên",
	membership: "Tư cách thành viên của giáo viên",
	message_template: "Mẫu tin nhắn",
	message_template_seed: "Cờ mẫu tin mặc định",
	notif: "Thông báo cũ",
	notification_record: "Thư và thông báo đã gửi",
	org_bank_link: "Liên kết ngân hàng",
	org_event: "Sự kiện trên lịch",
	organization_holiday: "Kỳ nghỉ",
	organization_holiday_class: "Lớp áp dụng kỳ nghỉ",
	payment_transaction: "Giao dịch ngân hàng",
	placement_test: "Bài kiểm tra đầu vào đang dùng",
	placement_test_audio: "File nghe của bài kiểm tra đầu vào",
	placement_test_submission: "Bài kiểm tra đầu vào đã làm",
	quiz_attempt_annotation: "Ghi chú trên bài làm",
	quiz_attempt_media: "File ghi âm của bài làm",
	report: "Nhận xét học tập",
	session_package: "Gói buổi học",
	speaking_transcript_analysis: "Phân tích bài nói",
	student_invitation: "Lời mời học viên",
	study_pack_item: "Bài trong Self Study Plan",
	syllabus_lesson: "Buổi trong giáo trình",
	syllabus_lesson_material: "Tài liệu trong giáo trình",
	syllabus_module: "Phần của giáo trình",
	teacher_notification: "Thông báo của giáo viên",
	teacher_notification_read: "Thông báo đã đọc",
	vocab_card: "Thẻ ôn từ của học viên",
	vocab_group: "Nhóm từ vựng",
	vocab_review_log: "Lượt ôn từ",
	vocab_suggestion: "Gợi ý từ vựng",
	vocab_word: "Từ vựng",
	weekly_student_report_config: "Cài đặt báo cáo tuần",
	weekly_student_report_run: "Báo cáo tuần đã gửi",
	workspace_settings: "Cài đặt cũ",
};

export const knownTableLabel = (table: string): string | undefined =>
	TABLE_LABELS[table];

export const tableLabel = (table: string): string =>
	TABLE_LABELS[table] ?? table;

export const COLLISION_TEXTS: Record<
	OrgMergeDryRun["collisions"][number]["resolution"],
	(rows: number) => string
> = {
	suffix: (rows) =>
		`${rows} tên trùng với tên đã có ở trung tâm; bản chuyển sang được thêm đuôi để phân biệt.`,
	clear: (rows) =>
		`${rows} mã nội bộ trùng bị bỏ ở bản chuyển sang; nội dung giữ nguyên.`,
	supersede: (rows) =>
		`${rows} đề lấy từ thư viện đã có ở trung tâm; giữ cả hai, bản chuyển sang được coi là bản cũ.`,
	"cancel-source": (rows) =>
		`${rows} lời mời học viên trùng; lời mời ở nơi cũ bị hủy.`,
	block: (rows) => `${rows} dòng trùng cần xử lý trước.`,
};

/** Thứ tự hiện; khóa có số 0 thì bỏ qua. */
export const NOTICE_TEXTS: Record<
	keyof OrgMergeNotices,
	(count: number) => string
> = {
	targetNotSeeded: () =>
		"Trung tâm đích chưa được mở lần nào. Khi xem trước đạt, hệ thống tạo sẵn ví credit, danh mục khóa học và mẫu tin mặc định cho nơi đó.",
	sameBankAccountAsTarget: () =>
		"Giáo viên và trung tâm đang dùng cùng một số tài khoản. Học phí vẫn khớp bình thường.",
	activeMcpTokens: (n) =>
		`${n} kết nối ứng dụng AI (MCP) của giáo viên bị tắt hẳn: giáo viên đứng lớp chưa dùng được, và hoàn tác cũng không bật lại.`,
	monthlyCreditPlan: () =>
		"Gói credit theo tháng không chuyển sang. Chỉ số dư credit chuyển.",
	idleAttempts: (n) =>
		`${n} lượt làm bài bỏ dở từ lâu vẫn được chuyển và làm tiếp được.`,
	orgWideHolidays: (n) =>
		`${n} kỳ nghỉ áp dụng cho mọi lớp của giáo viên sẽ chỉ áp dụng cho các lớp được chuyển.`,
	orgWideSurveyRules: (n) =>
		`${n} quy tắc khảo sát cho mọi lớp được đổi thành quy tắc riêng cho từng lớp được chuyển. Lớp tạo sau này không tự có.`,
	surveyRulesOnSharedForms: (n) =>
		`${n} quy tắc khảo sát dùng biểu mẫu chung của nền tảng sẽ ngừng tự gửi cho tới khi chủ trung tâm sao chép biểu mẫu.`,
	orgEvents: (n) =>
		`${n} sự kiện trên lịch không thuộc lớp nào sẽ hiện cho cả trung tâm.`,
	comments: (n) => `${n} nhận xét mẫu trở thành của chung trung tâm.`,
	messageTemplates: (n) => `${n} mẫu tin nhắn trở thành của chung trung tâm.`,
	courses: (n) => `${n} khóa học trở thành của chung trung tâm.`,
	duplicateStudentInvitations: (n) =>
		`${n} lời mời học viên trùng ở cả hai nơi; bản ở nơi cũ bị hủy.`,
	privatePrompts: (n) => `${n} đề bài giữ riêng cho giáo viên.`,
	privateTests: (n) => `${n} bộ đề giữ riêng cho giáo viên.`,
	// Đã tính trong số bộ đề ngay trên, nên không nói như một mục cộng thêm.
	libraryTestsWithOwnPrompts: (n) =>
		`Trong số bộ đề đó, ${n} bộ lấy từ thư viện nhưng giáo viên đã thay phần bằng đề của mình. Bộ này vẫn là của riêng giáo viên; trung tâm nhận bản sạch từ thư viện.`,
	privateMaterials: (n) => `${n} tài liệu giữ riêng cho giáo viên.`,
	privateStudyPacks: (n) => `${n} Self Study Plan giữ riêng cho giáo viên.`,
	privateSyllabusTemplates: (n) => `${n} giáo trình giữ riêng cho giáo viên.`,
	privateVocabDecks: (n) => `${n} bộ từ vựng giữ riêng cho giáo viên.`,
};

/** Các mục "giữ riêng" được gom thành một câu cho dễ đọc. */
export const PRIVATE_NOTICES: ReadonlySet<keyof OrgMergeNotices> = new Set([
	"privatePrompts",
	"privateTests",
	"libraryTestsWithOwnPrompts",
	"privateMaterials",
	"privateStudyPacks",
	"privateSyllabusTemplates",
	"privateVocabDecks",
]);

/** `<bảng>.<cột>` thành tên đọc được; tên gốc vẫn hiện để gửi cho kỹ thuật. */
export function referenceLabel(reference: string): string {
	return TABLE_LABELS[reference.split(".")[0] ?? ""] ?? "Dữ liệu khác";
}
