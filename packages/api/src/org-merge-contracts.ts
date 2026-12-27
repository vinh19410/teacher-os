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
		/** Quy tắc khảo sát đang bật cho mọi lớp của giáo viên này. */
		orgWideSurveyRules: count,
		/** Sự kiện không gắn với lớp nào. */
		orgEvents: count,
		/** Bộ đề, giáo trình mẫu và bộ từ sẽ thành kho chung của trung tâm. */
		studyPacks: count,
		syllabusTemplates: count,
		sharedVocabDecks: count,
		/** Token truy cập còn hiệu lực sẽ bị thu hồi. */
		activeMcpTokens: count,
		/** Lời mời học viên trùng ở cả hai nơi; bản ở nguồn sẽ bị hủy. */
		duplicateStudentInvitations: count,
		/** Nguồn và đích đang dùng cùng một số tài khoản. */
		sameBankAccountAsTarget: count,
		/** Trung tâm đích chưa mở lần nào nên thiếu ví hoặc danh mục mặc định. */
		targetNotSeeded: count,
		/** Đề, bài test và tài liệu sẽ được đánh dấu là nội dung riêng. */
		privatePrompts: count,
		privateTests: count,
		privateMaterials: count,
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
