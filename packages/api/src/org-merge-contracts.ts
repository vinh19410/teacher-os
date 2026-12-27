import { z } from "zod";

/**
 * Lý do công cụ từ chối gộp. Mỗi lý do kèm một số đếm; không báo cáo nào chứa
 * mã dòng, tên, email hay số tài khoản.
 */
export const ORG_MERGE_BLOCKER_MESSAGES = {
	SOURCE_NOT_FOUND: "Không tìm thấy không gian riêng của giáo viên.",
	SOURCE_IS_CENTER: "Nơi được chọn để gộp đang là một trung tâm.",
	SAME_ORG: "Nguồn và đích là cùng một nơi.",
	TARGET_NOT_ACTIVE_CENTER:
		"Đích không phải một trung tâm đang hoạt động do quản trị viên tạo.",
	SOURCE_ALREADY_MERGING:
		"Giáo viên này đã có một lần gộp chưa hoàn tác hoặc chưa hủy.",
	SOURCE_MEMBER_COUNT:
		"Không gian riêng phải có đúng một thành viên là chính giáo viên đó.",
	TEACHER_IS_CENTER_OWNER:
		"Tài khoản này là chủ một trung tâm nên không gộp được dữ liệu dạy học của chính nó. Chủ trung tâm phải dùng một tài khoản khác với tài khoản đang có lớp và học viên.",
	TEACHER_HAS_OTHER_MEMBERSHIPS:
		"Giáo viên còn là thành viên của nơi khác, hoặc đang bị ngưng.",
	SOURCE_HAS_CENTER_DATA:
		"Không gian riêng có dữ liệu chỉ trung tâm mới có (phân công, lời mời, nội dung riêng).",
	WEBSITE_INTAKE_POINTS_TO_SOURCE:
		"Đăng ký từ website vẫn đang đổ về không gian riêng này. Hãy đặt trung tâm đích làm nơi nhận mặc định.",
	STUDENT_INTAKE_POINTS_TO_SOURCE:
		"Học viên tự đăng ký vẫn đang được xếp vào không gian riêng này. Hãy đặt trung tâm đích làm nơi nhận mặc định.",
	TARGET_PLACEMENT_TEST_MISSING:
		"Trung tâm đích chưa phát hành bài kiểm tra đầu vào, trong khi website đang dùng bài của giáo viên này.",
	TARGET_BANK_NOT_LINKED: "Trung tâm đích chưa liên kết tài khoản ngân hàng.",
	BANK_ACCOUNT_SHARED:
		"Số tài khoản của giáo viên này cũng xuất hiện ở một nơi khác, nên không biết tiền vào thuộc về ai.",
	BANK_NOT_RECONCILED: "Chưa đối soát ngân hàng trong 24 giờ qua.",
	TRANSACTIONS_UNMATCHED: "Còn giao dịch chưa khớp hóa đơn.",
	AI_GRADING_RUNNING: "Còn bài đang được AI chấm.",
	SPEAKING_ANALYSIS_RUNNING: "Còn bài nói đang được AI phân tích.",
	PLACEMENT_GRADING_RUNNING: "Còn bài kiểm tra đầu vào đang được AI chấm.",
	EXAM_IMPORT_RUNNING: "Còn đề đang được nhập bằng AI.",
	CREDIT_HELD: "Ví credit còn khoản đang tạm giữ.",
	NOTIFICATIONS_QUEUED: "Còn thông báo đang chờ gửi.",
	WEEKLY_REPORT_RUNNING: "Báo cáo tuần đang được gửi.",
	RECORDINGS_SYNCING: "Còn video buổi học đang được tải về.",
	ATTEMPTS_ACTIVE: "Còn học viên đang làm bài hoặc vừa nộp bài.",
	STUDENT_DUPLICATES_UNRESOLVED:
		"Còn học viên trùng email với hồ sơ ở trung tâm đích mà chưa được duyệt.",
	STUDENT_PAIRS_INVALID:
		"Danh sách cặp hồ sơ trùng có cặp không hợp lệ hoặc bị lặp.",
	UNIQUE_KEYS_COLLIDE: "Còn dữ liệu trùng khóa mà công cụ không tự xử lý được.",
	REFERENCES_LEFT_BEHIND:
		"Còn dữ liệu được chuyển đi đang trỏ tới dòng phải ở lại.",
	LINKED_WITH_CENTER:
		"Dữ liệu của giáo viên này và dữ liệu của trung tâm đang trỏ sang nhau từ trước khi gộp. Gỡ các liên kết ở mục tham chiếu (cột intoCenter và fromCenter) rồi xem trước lại.",
	TOO_MANY_ROWS:
		"Dữ liệu của giáo viên này lớn hơn mức đã được đo là chạy trọn trong một lần. Cần đo lại trước khi nâng giới hạn.",
	DEFAULT_COURSE_WITHOUT_MATCH:
		"Có bài kiểm tra đầu vào xếp vào khóa mặc định mà trung tâm đích chưa có khóa cùng tên.",
} as const;

export type OrgMergeBlockerCode = keyof typeof ORG_MERGE_BLOCKER_MESSAGES;
export const ORG_MERGE_BLOCKER_CODES = Object.keys(
	ORG_MERGE_BLOCKER_MESSAGES,
) as OrgMergeBlockerCode[];

const count = z.number().int().nonnegative();

export const orgMergeBlockerSchema = z
	.object({ code: z.enum(ORG_MERGE_BLOCKER_CODES), count })
	.strict();
export type OrgMergeBlocker = z.infer<typeof orgMergeBlockerSchema>;

/** Việc không chặn gộp nhưng người duyệt cần biết trước. */
export const orgMergeNoticesSchema = z
	.object({
		/** Lượt làm đang mở từ lâu; vẫn chuyển và làm tiếp được. */
		idleAttempts: count,
		/** Kỳ nghỉ toàn trung tâm sẽ thành kỳ nghỉ của các lớp được chuyển. */
		orgWideHolidays: count,
		/**
		 * Quy tắc khảo sát đang bật cho mọi lớp của giáo viên này, sẽ được thay
		 * bằng một quy tắc cho mỗi lớp được chuyển. Lớp tạo sau đó không có quy tắc.
		 */
		orgWideSurveyRules: count,
		/**
		 * Quy tắc đang bật trên biểu mẫu dùng chung của nền tảng: trung tâm không tự
		 * gửi các biểu mẫu này cho tới khi chủ trung tâm sao chép chúng.
		 */
		surveyRulesOnSharedForms: count,
		/** Sự kiện lịch không gắn với lớp nào; chuyển sang và cả trung tâm cùng thấy. */
		orgEvents: count,
		/** Nhận xét mẫu, mẫu tin nhắn và khóa học thành của chung trung tâm. */
		comments: count,
		messageTemplates: count,
		courses: count,
		/** Token truy cập còn hiệu lực sẽ bị thu hồi. */
		activeMcpTokens: count,
		/** Lời mời học viên trùng ở cả hai nơi; bản ở nguồn sẽ bị hủy. */
		duplicateStudentInvitations: count,
		/** Nguồn và đích đang dùng cùng một số tài khoản. */
		sameBankAccountAsTarget: count,
		/** Trung tâm đích chưa mở lần nào nên thiếu ví hoặc danh mục mặc định. */
		targetNotSeeded: count,
		/** Gói credit theo tháng của nguồn không chuyển sang; chỉ số dư chuyển. */
		monthlyCreditPlan: count,
		/** Học liệu được đánh dấu là của riêng giáo viên. */
		privatePrompts: count,
		privateTests: count,
		privateMaterials: count,
		privateStudyPacks: count,
		privateSyllabusTemplates: count,
		privateVocabDecks: count,
	})
	.strict();
export type OrgMergeNotices = z.infer<typeof orgMergeNoticesSchema>;

export const orgMergeDryRunSchema = z
	.object({
		ready: z.boolean(),
		blockers: z.array(orgMergeBlockerSchema),
		notices: orgMergeNoticesSchema,
		/** Số dòng theo bảng; chỉ kê bảng có dữ liệu ở nguồn. */
		tables: z.array(
			z.object({ table: z.string(), moves: count, stays: count }).strict(),
		),
		/** Khóa duy nhất sẽ trùng và cách xử lý; chỉ kê khóa có trùng. */
		collisions: z.array(
			z
				.object({
					index: z.string(),
					rows: count,
					resolution: z.enum([
						"suffix",
						"clear",
						"supersede",
						"cancel-source",
						"block",
					]),
				})
				.strict(),
		),
		/** Tham chiếu không cùng phía; chỉ kê cột có số khác 0. */
		references: z.array(
			z
				.object({
					column: z.string(),
					leftBehind: count,
					pointsAcross: count,
					/** Dòng chuyển đi đang trỏ sang trung tâm đích, và chiều ngược lại. */
					intoCenter: count,
					fromCenter: count,
					/** Dòng chuyển đi đang trỏ sang một nơi thứ ba. */
					foreign: count,
				})
				.strict(),
		),
		probes: z
			.object({ tables: count, uniqueKeys: count, references: count })
			.strict(),
		cost: z
			.object({
				/** Số câu lệnh trong lô, không phụ thuộc số dòng. */
				statements: count,
				totalParameters: count,
				maxParametersPerStatement: count,
				maxStatementBytes: count,
				/** Dòng sổ cho việc đổi mã trung tâm. */
				ledgerRows: count,
				/** Ước lượng số dòng D1 tính là ghi, gồm cả chỉ mục. */
				estimatedRowsWritten: count,
			})
			.strict(),
	})
	.strict();
export type OrgMergeDryRun = z.infer<typeof orgMergeDryRunSchema>;

/** Lý do chưa tách ngược được; chỉ gồm việc phải làm, không có tên người. */
export const ORG_MERGE_UNDO_MESSAGES = {
	TEACHER_NOT_IN_CENTER:
		"Giáo viên không còn là thành viên của trung tâm, hoặc đang bị ngưng. Khôi phục thành viên trước.",
	CLASS_HAS_OTHER_TEACHER:
		"Có lớp sẽ trả về đang được phân cho giáo viên khác. Gỡ người đó khỏi lớp rồi chạy lại.",
	STUDENT_IN_BOTH_PLACES:
		"Có học viên đang học cả lớp sẽ trả về lẫn lớp ở lại trung tâm, hoặc học viên của nơi khác đã vào lớp sẽ trả về.",
	DUPLICATE_PROFILE_USED:
		"Hồ sơ học viên trùng đã ghép có hoạt động mới sau khi gộp, nên không tự tách được.",
	LINKS_ACROSS:
		"Có dữ liệu mới nối phần sẽ trả về với phần ở lại trung tâm theo cách không tự tách được.",
} as const;

export const ORG_MERGE_UNDO_CODES = Object.keys(
	ORG_MERGE_UNDO_MESSAGES,
) as (keyof typeof ORG_MERGE_UNDO_MESSAGES)[];

export const orgMergeUndoReportSchema = z.object({
	batchId: z.string(),
	/** `clean`: tách được ngay. `manual`: phải xử lý `reasons` trước. */
	state: z.enum(["clean", "manual"]),
	reasons: z.array(
		z.object({
			code: z.enum([...ORG_MERGE_UNDO_CODES, ...ORG_MERGE_BLOCKER_CODES]),
			count,
		}),
	),
	/** Cột tham chiếu nối hai phần, và số dòng. */
	links: z.array(z.object({ reference: z.string(), rows: count })),
	/** Dòng sinh ra sau khi gộp sẽ về cùng lớp của giáo viên. */
	newRows: count,
	/** Dòng nội dung chung được sao chép để cả hai nơi dùng tiếp. */
	copies: count,
	/** Credit đã tiêu ở trung tâm nên không trả lại được. */
	creditsNotReturned: count,
	/** Tiền đã vào tài khoản cũ của giáo viên trong lúc dữ liệu ở trung tâm. */
	oldAccountTransactions: count,
	oldAccountAmount: count,
});
export type OrgMergeUndoReport = z.infer<typeof orgMergeUndoReportSchema>;
