import { z } from "zod";

/**
 * Tên cột của bảng tham chiếu trong bản xem trước, để màn hình và câu báo lỗi gọi
 * cùng một tên: `intoCenter` và `fromCenter` của `OrgMergeDryRun["references"]`.
 */
export const ORG_MERGE_REFERENCE_HEADINGS = {
	intoCenter: "Trỏ sang trung tâm",
	fromCenter: "Trung tâm trỏ sang",
} as const;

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
	RELEASED_MERGE_UNVERIFIED:
		"Giáo viên này hoặc trung tâm này có một lần gộp hay hoàn tác đã mở khóa mà chưa đối chiếu. Khóa lại và đối chiếu xong lần đó trước.",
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
	LINKED_WITH_CENTER: `Dữ liệu của giáo viên này và dữ liệu của trung tâm đang trỏ sang nhau từ trước khi gộp. Gỡ các liên kết ở bảng tham chiếu (cột «${ORG_MERGE_REFERENCE_HEADINGS.intoCenter}» và «${ORG_MERGE_REFERENCE_HEADINGS.fromCenter}») rồi xem trước lại.`,
	TOO_MANY_ROWS:
		"Dữ liệu của giáo viên này, cùng dữ liệu của trung tâm, lớn hơn mức đã được đo là hoàn tác trọn được trong một lần. Cần đo lại trước khi nâng giới hạn.",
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
		/** Hóa đơn sẽ chuyển mà chưa thu đủ: số hóa đơn, và tổng số tiền còn nợ (đồng). */
		openInvoices: count,
		openInvoiceAmount: count,
		/** Nguồn và đích đang dùng cùng một số tài khoản. */
		sameBankAccountAsTarget: count,
		/** Trung tâm đích chưa mở lần nào nên thiếu ví hoặc danh mục mặc định. */
		targetNotSeeded: count,
		/** Gói credit theo tháng của nguồn không chuyển sang; chỉ số dư chuyển. */
		monthlyCreditPlan: count,
		/** Học liệu được đánh dấu là của riêng giáo viên. */
		privatePrompts: count,
		privateTests: count,
		/**
		 * Bản sao bộ đề thư viện mà giáo viên đã thay phần bằng đề của mình; đã tính
		 * trong `privateTests`. Trung tâm nhận bản sạch của thư viện.
		 */
		libraryTestsWithOwnPrompts: count,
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
				/**
				 * Khối lượng của lô hoàn tác, quy ra số dòng phải trả về; vượt mức cho
				 * phép thì có `TOO_MANY_ROWS`.
				 */
				takeBackLoad: count,
			})
			.strict(),
	})
	.strict();
export type OrgMergeDryRun = z.infer<typeof orgMergeDryRunSchema>;

/** Lý do chưa tách ngược được; chỉ gồm việc phải làm, không có tên người. */
export const ORG_MERGE_UNDO_MESSAGES = {
	TEACHER_NOT_IN_CENTER:
		"Giáo viên không còn là thành viên của trung tâm, hoặc đang bị ngưng. Khôi phục thành viên trong trang trung tâm, rồi xem trước lại.",
	CLASS_HAS_OTHER_TEACHER:
		"Có lớp sẽ trả về đang được phân cho giáo viên khác. Gỡ người đó khỏi lớp rồi chạy lại.",
	STUDENT_IN_BOTH_PLACES:
		"Có học viên đang học cả lớp sẽ trả về lẫn lớp ở lại trung tâm, hoặc học viên của trung tâm đã vào lớp sẽ trả về. Gỡ học viên khỏi lớp ở một bên rồi xem trước lại.",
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
	/** Token MCP bị thu hồi và không được trả lại; giáo viên phải tạo token mới. */
	tokensNotReturned: count,
	/** Hồ sơ không có liên hệ, chỉ giữ lịch sử ở nơi học viên không còn học. */
	historyProfiles: count,
	/** Học viên mới sẽ rời trung tâm cùng lớp; tên nằm ở `details`. */
	leavingStudents: count,
	/** Học viên cũ của giáo viên nay chỉ học ở trung tâm nên ở lại. */
	studentsStaying: count,
	/** Hóa đơn chưa thu đủ sẽ về; phụ huynh cần mã QR mới. */
	openInvoices: count,
	/** Dòng dùng chung tạo sau khi gộp, theo bảng; chúng ở lại trung tâm. */
	staysInCenter: z.array(z.object({ table: z.string(), rows: count })),
	/**
	 * Khối lượng của lô hoàn tác đo lại lúc này, cùng đơn vị với `cost.takeBackLoad`.
	 * Lớn hơn `maxTakeBackLoad` thì cảnh báo bằng `ORG_MERGE_LOAD_WARNING`, không chặn.
	 */
	takeBackLoad: count,
	maxTakeBackLoad: count,
});
export type OrgMergeUndoReport = z.infer<typeof orgMergeUndoReportSchema>;

/**
 * Vẫn hoàn tác được: lô chạy quá lâu thì cơ sở dữ liệu bỏ cả lô, không đổi gì, còn
 * từ chối trước thì mất luôn đường quay lại.
 */
export const ORG_MERGE_LOAD_WARNING =
	"Trung tâm đã lớn lên từ khi gộp, nên lần hoàn tác này nặng hơn mức đã được đo. Nó có thể bị dừng vì quá thời gian; khi đó chưa có gì thay đổi. Nên chọn giờ vắng.";

/**
 * API của màn hình gộp, dưới `/api/admin/org-merge`, chỉ dành cho super admin. Mô
 * tả từng bước và cách màn hình nên dùng: `docs/org-merge-api.md`.
 */
const id = z.string().trim().min(1).max(200);

/** Số cặp hồ sơ trùng được duyệt trong một lần; giữ câu lệnh dưới trần của D1. */
export const ORG_MERGE_STUDENT_PAIRS_MAX = 100;

export const orgMergeDryRunRequestSchema = z
	.object({
		sourceOrgId: id,
		targetOrgId: id,
		studentPairs: z
			.array(z.object({ sourceStudentId: id, targetStudentId: id }).strict())
			.max(ORG_MERGE_STUDENT_PAIRS_MAX)
			.default([]),
	})
	.strict();
export type OrgMergeDryRunRequest = z.input<typeof orgMergeDryRunRequestSchema>;

/**
 * Body của `POST /sources`. Từ tìm nằm trong body vì có thể là tên hay email, còn
 * đường dẫn thì vào log. Rỗng là không lọc.
 */
export const orgMergeSourceSearchSchema = z
	.object({ search: z.string().trim().max(200).default("") })
	.strict();
export type OrgMergeSourceSearch = z.input<typeof orgMergeSourceSearchSchema>;

/** Body của `apply`, `cancel`, `undo-check` và `resume`. */
export const orgMergeBatchRequestSchema = z.object({ batchId: id }).strict();
export type OrgMergeBatchRequest = z.infer<typeof orgMergeBatchRequestSchema>;

/** Lấy nguyên `check`, `rows` và `seen` của chỗ lệch mà super admin đã đọc. */
const orgMergeAcceptedChangeSchema = z
	.object({ check: id, rows: count, seen: id })
	.strict();
export type OrgMergeAcceptedChange = z.infer<
	typeof orgMergeAcceptedChangeSchema
>;

/**
 * `acceptedChanges`: các chỗ lệch có `acceptable` mà super admin đồng ý. Mỗi lần gọi
 * phải gửi đủ mọi xác nhận; máy chủ không nhớ xác nhận của lần gọi trước.
 */
export const orgMergeFinishRequestSchema = z
	.object({
		batchId: id,
		acceptedChanges: z.array(orgMergeAcceptedChangeSchema).max(200).default([]),
	})
	.strict();
export type OrgMergeFinishRequest = z.input<typeof orgMergeFinishRequestSchema>;

/** `checkId` là mã của lần xem trước hoàn tác mà người bấm vừa đọc. */
export const orgMergeUndoRequestSchema = z
	.object({ batchId: id, checkId: id })
	.strict();
export type OrgMergeUndoRequest = z.infer<typeof orgMergeUndoRequestSchema>;

/** Lý do mở khóa mà chưa đối chiếu, để người làm tiếp hiểu. Không vào log. */
export const ORG_MERGE_RELEASE_REASON_MIN = 10;
export const ORG_MERGE_RELEASE_REASON_MAX = 500;

export const orgMergeReleaseRequestSchema = z
	.object({
		batchId: id,
		reason: z
			.string()
			.trim()
			.min(ORG_MERGE_RELEASE_REASON_MIN)
			.max(ORG_MERGE_RELEASE_REASON_MAX),
	})
	.strict();
export type OrgMergeReleaseRequest = z.infer<
	typeof orgMergeReleaseRequestSchema
>;

/**
 * - `checked`: đã xem trước, gộp được ngay. `check-expired`: phải xem trước lại.
 * - `interrupted`: đang chạy, hoặc đã dừng trước khi chuyển dữ liệu; gọi `apply`
 *   lại, hoặc `cancel`.
 * - `settling`: đã chuyển, chờ tới `continueAt`. `to-verify`: gọi `finish`.
 * - `merged`: xong, giáo viên đã được mở khóa.
 * - `undo-interrupted`: đang chạy, hoặc hoàn tác đã dừng trước khi trả dữ liệu.
 * - `undo-settling`, `undo-to-verify`, `undone`: như trên, cho phần hoàn tác.
 * - `released`, `undo-released`: dữ liệu đã chuyển, giáo viên đã được mở khóa mà
 *   **chưa đối chiếu**. Gọi `resume` để khóa lại, chờ, rồi `finish`.
 */
export const ORG_MERGE_PHASES = [
	"checked",
	"check-expired",
	"interrupted",
	"settling",
	"to-verify",
	"merged",
	"undo-interrupted",
	"undo-settling",
	"undo-to-verify",
	"undone",
	"released",
	"undo-released",
	"cancelled",
] as const;
export type OrgMergePhase = (typeof ORG_MERGE_PHASES)[number];

/** Tên bước cũng là tên route `POST`. */
export type OrgMergeAction =
	| "apply"
	| "finish"
	| "cancel"
	| "undo-check"
	| "undo"
	| "release"
	| "resume";

export interface OrgMergeState {
	batchId: string;
	sourceOrgId: string;
	sourceName: string;
	targetOrgId: string;
	targetName: string;
	teacherName: string;
	/** Để phân biệt hai giáo viên trùng tên. */
	teacherEmail: string | null;
	phase: OrgMergePhase;
	/** Các bước gọi được lúc này; màn hình chỉ hiện nút cho các bước này. */
	actions: OrgMergeAction[];
	/** Giáo viên không ghi được gì tới khi giá trị này về `false`. */
	teacherLocked: boolean;
	lockedAt: string | null;
	/** Từ lúc này gọi `finish` được. */
	continueAt: string | null;
	/**
	 * Lần xem trước gần nhất còn được lưu, có thể là của người khác. Chỉ để hiện; khi
	 * gọi `undo` thì gửi `check.checkId` đi cùng báo cáo đã đọc.
	 */
	check: { checkId: string; expiresAt: string } | null;
	createdAt: string;
	appliedAt: string | null;
	verifiedAt: string | null;
	rolledBackAt: string | null;
	/** Chỉ có khi `phase` là `released` hoặc `undo-released`. */
	release: OrgMergeRelease | null;
}

export interface OrgMergeRelease {
	releasedAt: string;
	/** Tên super admin đã mở khóa; `null` khi tài khoản không còn. */
	releasedBy: string | null;
	/**
	 * `null` khi phần chi tiết đã lưu không đọc được; khi đó `lastFailure` và `rowsLeft`
	 * cũng là `null` và chỉ có nghĩa là không rõ. Lô vẫn chưa đối chiếu.
	 */
	reason: string | null;
	/** Lần chạy hỏng gần nhất trước khi mở khóa; `null` khi chưa chạy hỏng lần nào. */
	lastFailure: {
		step: "finish" | "undo";
		code: OrgMergeStepErrorCode;
		at: string;
		/**
		 * Các chỗ lệch không xác nhận được của lần đối chiếu gần nhất, tối đa 100 mục; lần
		 * đó có thể sớm hơn lần chạy hỏng này. `null` là chưa đối chiếu lần nào.
		 */
		differences: { check: string; rows: number }[] | null;
	} | null;
	/**
	 * Số dòng chưa về đúng nơi, theo bảng, lúc mở khóa. `null` là không đo được, không
	 * phải là không còn dòng nào.
	 */
	rowsLeft: { table: string; rows: number }[] | null;
}

export interface OrgMergeSource {
	orgId: string;
	name: string;
	teacherName: string;
	teacherEmail: string;
	classCount: number;
	studentCount: number;
}

export interface OrgMergeStudentPairCandidate {
	sourceStudentId: string;
	sourceName: string;
	sourceEmail: string;
	targetStudentId: string;
	targetName: string;
	targetEmail: string;
	/** Cùng email thì phải duyệt cặp này mới gộp được. */
	required: boolean;
}

export interface OrgMergeListResponse {
	/** Lô đang giữ khóa đứng đầu, rồi tới lô mới nhất. */
	merges: OrgMergeState[];
}
export interface OrgMergeSourceListResponse {
	sources: OrgMergeSource[];
	/** Còn nơi khác khớp mà không có trong danh sách: phải tìm cụ thể hơn. */
	truncated: boolean;
}
export interface OrgMergeDryRunResponse {
	report: OrgMergeDryRun;
	/** Lô mà chính lần xem trước này tạo ra, để gửi khi gộp; `null` khi bị chặn. */
	check: { batchId: string; expiresAt: string } | null;
	studentPairs: OrgMergeStudentPairCandidate[];
	/** `null` khi còn lý do chặn: chưa có lô nào để gộp. */
	state: OrgMergeState | null;
}
/** Tên để người duyệt xử lý; mỗi danh sách có tối đa 200 dòng. */
export interface OrgMergeUndoDetails {
	studentsInBothPlaces: OrgMergeStudentClasses[];
	leavingStudents: OrgMergeStudentClasses[];
	openInvoices: { studentName: string; amountDue: number }[];
}
export interface OrgMergeStudentClasses {
	name: string;
	/** Lớp đang học; `returns` là lớp sẽ về không gian riêng. */
	classes: { name: string; returns: boolean }[];
}
export interface OrgMergeUndoCheckResponse {
	report: OrgMergeUndoReport;
	/**
	 * Mã của chính báo cáo này, để gửi khi hoàn tác; `null` khi phải xử lý bằng tay
	 * trước. `state` được đọc sau nên `state.check` có thể đã là của người khác.
	 */
	check: { checkId: string; expiresAt: string } | null;
	details: OrgMergeUndoDetails;
	state: OrgMergeState;
}
export interface OrgMergeStepResponse {
	state: OrgMergeState;
}

export const ORG_MERGE_STEP_MESSAGES = {
	MERGE_NOT_FOUND: "Không tìm thấy lần gộp này.",
	WRONG_PHASE:
		"Bước này không dùng được ở trạng thái hiện tại, có thể vì người khác vừa làm một bước. Hãy xem lại trạng thái.",
	BLOCKED: "Còn việc phải xử lý trước. Chưa có dữ liệu nào thay đổi.",
	DATA_CHANGED:
		"Dữ liệu đã khác lần xem trước. Chưa có gì thay đổi; hãy xem trước lại.",
	CHECK_EXPIRED: "Kết quả xem trước không còn dùng được. Hãy xem trước lại.",
	CHECK_REPLACED:
		"Có người vừa xem trước lại nên kết quả bạn đang xem đã cũ. Lần bấm này không thay đổi gì. Hãy tải lại trạng thái trước khi làm tiếp.",
	ANOTHER_RUN_ACTIVE:
		"Một lần gộp hoặc hoàn tác khác chưa xong. Hãy làm nốt lần đó trước.",
	TOO_EARLY: "Chưa hết thời gian chờ để đối chiếu.",
	VERIFICATION_FAILED:
		"Đối chiếu thấy lệch nên giáo viên vẫn bị khóa ghi. Dữ liệu đã chuyển và vẫn còn trong hệ thống. Xem từng chỗ lệch: chỗ nào xác nhận được thì có thể do người đang dùng dữ liệu tự sửa hoặc xóa từ lúc chuyển, hãy hỏi họ trước; chỗ còn lại phải được sửa trước khi đối chiếu lại.",
	LATE_ROWS_REFUSED:
		"Dữ liệu đã chuyển, nhưng còn dòng ghi muộn chưa chuyển theo được nên giáo viên vẫn bị khóa ghi. Mục dòng ghi muộn cho biết bảng, số dòng và mã. Sửa các dòng đó rồi đối chiếu lại.",
	OUTCOME_UNKNOWN:
		"Không rõ bước vừa rồi đã chạy xong chưa. Hãy tải lại trạng thái rồi làm tiếp.",
} as const;
export type OrgMergeStepErrorCode = keyof typeof ORG_MERGE_STEP_MESSAGES;

/**
 * Một chỗ lệch. Khi `finish` từ chối vì đối chiếu, danh sách luôn là toàn bộ chỗ lệch
 * đang có, kể cả chỗ vừa được xác nhận.
 */
export interface OrgMergeDifference {
	check: string;
	/**
	 * Mức lệch, luôn là số dương. Đơn vị tùy phép kiểm:
	 *
	 * - `total:invoiceAmount`, `total:transactionAmount`: số tiền (đồng).
	 * - `money:wallet-source`, `money:wallet-center`: số credit trong ví.
	 * - `money:*` còn lại: số hóa đơn hoặc số giao dịch.
	 * - Mọi phép kiểm khác: số dòng.
	 */
	rows: number;
	/**
	 * `fewer`: thiếu dòng, hoặc giá trị giảm. `more`: thừa dòng, hoặc giá trị tăng.
	 * `changed`: dòng còn đó nhưng sai chỗ, sai giá trị, hoặc đổi theo cả hai chiều.
	 */
	direction: "more" | "fewer" | "changed";
	/**
	 * Người đang dùng dữ liệu có thể đã đổi trong lúc chờ, nên xác nhận được: người của
	 * trung tâm sau khi gộp, giáo viên hoặc học viên sau khi hoàn tác. Không có cờ
	 * này thì không xác nhận được.
	 */
	acceptable?: boolean;
	/**
	 * Chỉ có cùng `acceptable`: dấu của đúng những dòng gây ra chỗ lệch. Gửi lại
	 * nguyên vẹn trong `acceptedChanges`; các dòng đó khác đi thì dấu cũng khác.
	 */
	seen?: string;
	/**
	 * Lần đối chiếu cuối trước khi mở khóa đã thấy lệch chừng này dòng, và chúng chưa
	 * được sửa hết. Có mặt khi chính vì vậy mà chỗ lệch này không xác nhận được; `rows`
	 * còn gồm cả những dòng lệch thêm về sau. Sửa xong thì phần còn lại xác nhận được.
	 */
	refusedBefore?: number;
	/**
	 * Tối đa 5 dòng làm ví dụ, để người duyệt biết phải hỏi ai. Có tên học viên, nên chỉ
	 * hiện trên màn hình. Vắng mặt khi không nêu được, ví dụ khi dòng đã bị xóa.
	 */
	examples?: string[];
}

/** Dòng ghi muộn chưa chuyển được. `ids` có tối đa 10 mã, để tra trong dữ liệu. */
export interface OrgMergeLateRows {
	table: string;
	rows: number;
	ids: string[];
}

export interface OrgMergeStepErrorResponse {
	error: string;
	code: OrgMergeStepErrorCode;
	/** Trạng thái sau bước lỗi; `null` khi không đọc được. */
	state: OrgMergeState | null;
	/** Chỗ lệch khi đối chiếu: tên phép kiểm và số dòng. */
	differences?: OrgMergeDifference[];
	/** Đi cùng `LATE_ROWS_REFUSED`. */
	lateRows?: OrgMergeLateRows[];
	mergeReport?: OrgMergeDryRun;
	undoReport?: OrgMergeUndoReport;
}
