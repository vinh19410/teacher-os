import type { ScopedIdKind } from "./class-scope";

/**
 * Phạm vi của route khi người gọi là giáo viên đứng lớp (`class_teacher`).
 *
 * - `class`: mọi ID trong path, query và body phải thuộc lớp được phân công.
 * - `student`: học viên phải đang học hoặc từng học một lớp được phân công.
 * - `filtered`: route trả danh sách, handler tự lọc theo `classScopeOf(ctx)`.
 * - `bank-read`: chỉ đọc kho chung của trung tâm.
 * - `own-content`: nội dung mình soạn hoặc thuộc lớp được phân công.
 * - `owner-only`: thao tác cấp trung tâm, luôn 403.
 */
export type RouteScope =
	| "class"
	| "student"
	| "filtered"
	| "bank-read"
	| "own-content"
	| "owner-only";

/**
 * Cách xử lý một ID nhận vào. `ScopedIdKind` được phân giải về lớp được phân
 * công trước khi handler chạy; các giá trị còn lại không cần truy vấn:
 *
 * - `child`: con của một ID khác trong path; handler tìm theo cả cha.
 * - `bank`: mục của kho chung hoặc thư viện; handler kiểm theo trung tâm.
 * - `opaque`: không trỏ tới dữ liệu có sẵn (khóa chống gửi trùng, id mới).
 * - `value`: tham số path không phải ID, ví dụ ngày học.
 * - `handler`: handler tự lọc theo phạm vi, có test riêng.
 * - `never`: giáo viên đứng lớp không được gửi trường này.
 * - `off`: cờ bật thao tác cấp trung tâm; chỉ được bỏ trống hoặc gửi `false`.
 */
export type IdRule =
	| ScopedIdKind
	| "child"
	| "bank"
	| "opaque"
	| "value"
	| "handler"
	| "never"
	| "off";

export interface RouteScopeRule {
	readonly scope: RouteScope;
	readonly params?: Readonly<Record<string, IdRule>>;
	/** Trường ID trong query hoặc body, ở mọi độ sâu. */
	readonly fields?: Readonly<Record<string, IdRule>>;
	/** Trường body bắt buộc có giá trị với giáo viên đứng lớp. */
	readonly required?: readonly string[];
	/** Body là file thô; chỉ query được kiểm. */
	readonly binaryBody?: true;
}

type Ids = Readonly<Record<string, IdRule>>;

const OWNER_ONLY: RouteScopeRule = { scope: "owner-only" };
const FILTERED: RouteScopeRule = { scope: "filtered" };
const BANK_READ: RouteScopeRule = { scope: "bank-read" };

const inClass = (
	params: Ids,
	fields?: Ids,
	extra?: Pick<RouteScopeRule, "binaryBody">,
): RouteScopeRule => ({ scope: "class", params, fields, ...extra });

const ofStudent = (params: Ids, fields?: Ids): RouteScopeRule => ({
	scope: "student",
	params,
	fields,
});

const ownContent = (
	params: Ids = {},
	fields: Ids = {},
	extra?: Pick<RouteScopeRule, "binaryBody" | "required">,
): RouteScopeRule => ({ scope: "own-content", params, fields, ...extra });

const CLASS_SESSION: Ids = { classId: "class", date: "value" };
const CLASS_BY_ID: Ids = { id: "class" };
const SESSION_BY_ID: Ids = { id: "class", date: "value" };
const ATTEMPT: Ids = { attemptId: "attempt" };
const STUDENT: Ids = { id: "student" };
const TEMPLATE: Ids = { id: "syllabus-edit" };
const TEMPLATE_MODULE: Ids = { ...TEMPLATE, mid: "child" };
const TEMPLATE_LESSON: Ids = { ...TEMPLATE_MODULE, lid: "child" };
const PLACEMENT_FIELDS: Ids = { courseId: "bank", id: "opaque" };

/**
 * Khai báo cho mọi route phía giáo viên. Route không có ở đây trả 403 cho giáo
 * viên đứng lớp, và test canh sẽ đỏ cho tới khi route được khai báo.
 */
export const ROUTE_SCOPES: Readonly<Record<string, RouteScopeRule>> = {
	// Dữ liệu gộp cho màn chính
	"GET /api/kernel": FILTERED,
	"GET /api/students": FILTERED,
	"GET /api/classes": FILTERED,
	"GET /api/assignments": FILTERED,
	"GET /api/reports": FILTERED,
	"GET /api/dashboard/reminders": {
		scope: "filtered",
		fields: { classId: "class" },
	},
	"GET /api/attendance/daily": {
		scope: "filtered",
		fields: { classId: "class", lessonId: "lesson", studentId: "student" },
	},
	"GET /api/attendance/overdue": {
		scope: "filtered",
		fields: { classId: "class", lessonId: "lesson", studentId: "student" },
	},
	"GET /api/analytics/question-types": {
		scope: "filtered",
		fields: { classId: "class", studentId: "student" },
	},
	"GET /api/teacher-notifications": FILTERED,
	"POST /api/teacher-notifications/read-all": FILTERED,
	"POST /api/teacher-notifications/:id/read": {
		scope: "filtered",
		params: { id: "handler" },
	},

	// Học viên và ghi danh
	"POST /api/students": OWNER_ONLY,
	"POST /api/students/invite": OWNER_ONLY,
	"GET /api/students/invitations": OWNER_ONLY,
	"DELETE /api/students/invitations/:id": OWNER_ONLY,
	"POST /api/students/invitations/:id/resend": OWNER_ONLY,
	"POST /api/students/:id/resend-invite": OWNER_ONLY,
	"GET /api/students/:id/billing-timeline": OWNER_ONLY,
	"DELETE /api/enrollments/:enrollmentId": OWNER_ONLY,
	"POST /api/enrollments/:enrollmentId/accept": OWNER_ONLY,
	"GET /api/students/:id/placement-submission": ofStudent(STUDENT),
	"PATCH /api/students/:id/placement-submission": ofStudent(
		STUDENT,
		PLACEMENT_FIELDS,
	),
	"POST /api/students/:id/placement-submission/ai-retry": ofStudent(STUDENT),
	"PATCH /api/students/:id/placement-submission/draft": ofStudent(
		STUDENT,
		PLACEMENT_FIELDS,
	),
	"GET /api/students/:id/placement-submission/media": ofStudent(STUDENT),
	"POST /api/students/:id/placement-submission/suggest-comment":
		ofStudent(STUDENT),
	"POST /api/reports": ofStudent({}, { studentId: "student" }),

	// Quản lý lớp ở cấp trung tâm
	"POST /api/classes": OWNER_ONLY,
	"PATCH /api/classes/:id": OWNER_ONLY,
	"POST /api/classes/:id/status": OWNER_ONLY,
	"POST /api/classes/:id/confirm-opening": OWNER_ONLY,
	"POST /api/classes/:id/tuition-fee": OWNER_ONLY,
	"POST /api/classes/:id/enroll": OWNER_ONLY,
	"POST /api/classes/:id/curriculum/import": OWNER_ONLY,
	"POST /api/classes/:id/curriculum/remove": OWNER_ONLY,
	"POST /api/classes/:id/curriculum/sync": OWNER_ONLY,

	// Dạy lớp: ghi chú, xếp buổi, điểm danh
	"POST /api/classes/:id/notes": inClass(CLASS_BY_ID),
	"PUT /api/classes/:id/students/:studentId/milestone-two": inClass({
		id: "class",
		studentId: "student",
	}),
	"POST /api/classes/:id/sessions": inClass(CLASS_BY_ID, {
		materialIds: "material-read",
	}),
	"DELETE /api/classes/:id/sessions/:date": inClass(SESSION_BY_ID),
	"POST /api/classes/:id/sessions/:date/edit": inClass(SESSION_BY_ID),
	"POST /api/classes/:id/sessions/:date/cancel": inClass(SESSION_BY_ID),
	"POST /api/classes/:id/sessions/:date/check-in": inClass(SESSION_BY_ID),
	"PUT /api/classes/:id/sessions/:date/attendance": inClass(SESSION_BY_ID, {
		lessonId: "lesson",
	}),
	"POST /api/lessons/:id/edit": inClass({ id: "lesson" }),
	"POST /api/lessons/:id/cancel": inClass({ id: "lesson" }),
	"POST /api/lessons/:id/check-in": inClass({ id: "lesson" }),
	"PUT /api/lessons/:id/attendance": inClass({ id: "lesson" }),

	// Giáo trình riêng của lớp ("Sắp xếp buổi"); không đụng giáo trình gốc
	"POST /api/classes/:id/curriculum/modules": inClass(CLASS_BY_ID),
	"POST /api/classes/:id/curriculum/modules/reorder": inClass(CLASS_BY_ID, {
		moduleIds: "child",
	}),
	"POST /api/classes/:id/curriculum/modules/:mid": inClass({
		id: "class",
		mid: "child",
	}),
	"POST /api/classes/:id/curriculum/modules/:mid/remove": inClass({
		id: "class",
		mid: "child",
	}),
	"POST /api/classes/:id/curriculum/modules/:mid/lessons": inClass(
		{ id: "class", mid: "child" },
		{ materialIds: "material-read" },
	),
	"POST /api/classes/:id/curriculum/modules/:mid/lessons/reorder": inClass(
		{ id: "class", mid: "child" },
		{ lessonIds: "child" },
	),
	"POST /api/classes/:id/curriculum/modules/:mid/lessons/:lid": inClass(
		{ id: "class", mid: "child", lid: "child" },
		{ materialIds: "material-read" },
	),
	"POST /api/classes/:id/curriculum/modules/:mid/lessons/:lid/remove": inClass({
		id: "class",
		mid: "child",
		lid: "child",
	}),
	"POST /api/classes/:id/curriculum/sync-sessions": inClass(CLASS_BY_ID, {
		templateId: "never",
	}),

	// Giao bài cho lớp
	// Handler chỉ nhận đề đọc được, và khi từ chối thì chỉ ra phần của bộ đề cần thay.
	"POST /api/classes/:id/assignments": inClass(CLASS_BY_ID, {
		promptId: "handler",
		studentIds: "student",
	}),
	"POST /api/classes/:id/assignments/bulk": inClass(CLASS_BY_ID, {
		promptIds: "handler",
		studentIds: "student",
	}),
	"POST /api/classes/:id/assignments/test": inClass(CLASS_BY_ID, {
		testId: "handler",
		deliveryKey: "opaque",
		studentIds: "student",
	}),
	"POST /api/classes/:id/assignments/release": inClass(CLASS_BY_ID, {
		assignmentIds: "class-assignment",
	}),
	"PATCH /api/classes/:id/assignments/:assignmentId": inClass({
		id: "class",
		assignmentId: "class-assignment",
	}),
	"DELETE /api/classes/:id/assignments/:assignmentId": inClass(
		{ id: "class", assignmentId: "class-assignment" },
		{ delivery: "opaque" },
	),
	"POST /api/classes/:id/assignments/:assignmentId/targets": inClass(
		{ id: "class", assignmentId: "class-assignment" },
		{ studentIds: "student" },
	),
	"GET /api/classes/:classId/study-packs": inClass({ classId: "class" }),
	"POST /api/classes/:classId/study-packs": inClass(
		{ classId: "class" },
		{ packId: "study-pack-read" },
	),
	"DELETE /api/classes/:classId/study-packs/:id": inClass({
		classId: "class",
		id: "child",
	}),
	"GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions":
		inClass({ classId: "class", assignmentId: "class-assignment" }),
	"POST /api/assignments/:id/grade": ofStudent({ id: "student-assignment" }),

	// Tài liệu gắn lớp và buổi học
	"GET /api/classes/:classId/materials": inClass({ classId: "class" }),
	"POST /api/classes/:classId/materials": inClass(
		{ classId: "class" },
		{ materialId: "material-read" },
	),
	"PUT /api/classes/:classId/materials/files": inClass(
		{ classId: "class" },
		{ folderId: "bank" },
		{ binaryBody: true },
	),
	"POST /api/classes/:classId/materials/links": inClass(
		{ classId: "class" },
		{ folderId: "bank" },
	),
	"PATCH /api/classes/:classId/materials/:materialId": inClass({
		classId: "class",
		materialId: "child",
	}),
	"DELETE /api/classes/:classId/materials/:materialId": inClass({
		classId: "class",
		materialId: "child",
	}),
	"GET /api/classes/:classId/sessions/:date/materials": inClass(CLASS_SESSION),
	"POST /api/classes/:classId/sessions/:date/materials": inClass(
		CLASS_SESSION,
		{ materialId: "material-read" },
	),
	"PUT /api/classes/:classId/sessions/:date/materials/files": inClass(
		CLASS_SESSION,
		{ folderId: "bank" },
		{ binaryBody: true },
	),
	"POST /api/classes/:classId/sessions/:date/materials/links": inClass(
		CLASS_SESSION,
		{ folderId: "bank" },
	),
	"PATCH /api/classes/:classId/sessions/:date/materials/:materialId": inClass({
		...CLASS_SESSION,
		materialId: "child",
	}),
	"DELETE /api/classes/:classId/sessions/:date/materials/:materialId": inClass({
		...CLASS_SESSION,
		materialId: "child",
	}),

	// Zoom và recording của buổi học
	"POST /api/classes/:classId/sessions/:date/zoom": inClass(CLASS_SESSION),
	"POST /api/classes/:classId/sessions/:date/zoom/reset":
		inClass(CLASS_SESSION),
	"POST /api/classes/:classId/zoom/bulk": inClass({ classId: "class" }),
	"PUT /api/classes/:classId/sessions/:date/recording": inClass(CLASS_SESSION),
	"POST /api/classes/:classId/sessions/:date/recording/sync":
		inClass(CLASS_SESSION),
	"GET /api/classes/:classId/sessions/:date/recording/video":
		inClass(CLASS_SESSION),
	"POST /api/zoom/manual-reset": OWNER_ONLY,

	// Chấm bài
	"GET /api/grading": FILTERED,
	"POST /api/grading/demo-sample": OWNER_ONLY,
	"DELETE /api/grading/demo-sample": OWNER_ONLY,
	"GET /api/grading/:attemptId": inClass(ATTEMPT),
	"POST /api/grading/:attemptId/ai-retry": inClass(ATTEMPT),
	"POST /api/grading/:attemptId/annotations": inClass(ATTEMPT),
	"PATCH /api/grading/:attemptId/annotations/:annotationId": inClass({
		...ATTEMPT,
		annotationId: "child",
	}),
	"DELETE /api/grading/:attemptId/annotations/:annotationId": inClass({
		...ATTEMPT,
		annotationId: "child",
	}),
	"GET /api/grading/:attemptId/audio": inClass(ATTEMPT),
	"PATCH /api/grading/:attemptId/draft": inClass(ATTEMPT),
	"GET /api/grading/:attemptId/feedback-audio": inClass(ATTEMPT),
	"PUT /api/grading/:attemptId/feedback-audio": inClass(
		ATTEMPT,
		{},
		{ binaryBody: true },
	),
	"DELETE /api/grading/:attemptId/feedback-audio": inClass(ATTEMPT),
	"POST /api/grading/:attemptId/grade": inClass(ATTEMPT),
	"GET /api/grading/:attemptId/media": inClass(ATTEMPT),
	"GET /api/grading/:attemptId/media/:mediaId": inClass({
		...ATTEMPT,
		mediaId: "child",
	}),
	"POST /api/grading/:attemptId/speaking-analysis": inClass(ATTEMPT),
	"PATCH /api/grading/:attemptId/speaking-analysis": inClass(ATTEMPT, {
		id: "opaque",
	}),
	"POST /api/grading/:attemptId/suggest-comment": inClass(ATTEMPT),

	// Đề và bộ đề
	"POST /api/assignments/prompts": ownContent(
		{},
		{
			classId: "class",
			audioFileId: "prompt-audio-file",
			copyAudioFromPromptId: "prompt-read",
		},
	),
	"PATCH /api/assignments/prompts/:id": ownContent(
		{ id: "prompt-edit" },
		{ audioFileId: "prompt-audio-file" },
	),
	"DELETE /api/assignments/prompts/:id": ownContent({ id: "prompt-edit" }),
	"GET /api/assignments/prompts/:id/audio": ownContent({ id: "prompt-read" }),
	// Nêu tên và đổi bài đã giao ở mọi lớp của trung tâm.
	"GET /api/assignments/prompts/:id/usage": OWNER_ONLY,
	"POST /api/assignments/prompts/:id/replace": OWNER_ONLY,
	"PUT /api/assignments/audio": ownContent({}, {}, { binaryBody: true }),
	"GET /api/assignments/audio/:fileId": ownContent({
		fileId: "prompt-audio-file",
	}),
	"PUT /api/assignments/images": ownContent({}, {}, { binaryBody: true }),
	"POST /api/assignments/tests": ownContent({}, { classId: "class" }),
	"PATCH /api/assignments/tests/:id": ownContent({ id: "test-edit" }),
	"DELETE /api/assignments/tests/:id": ownContent({ id: "test-edit" }),
	"PUT /api/assignments/tests/:id/parts": ownContent(
		{ id: "test-edit" },
		// Phần đã có trong bộ đề được giữ; handler chỉ nhận thêm đề đọc được.
		{ promptId: "handler" },
	),

	// Kho tài liệu
	"GET /api/materials": {
		scope: "filtered",
		fields: { folderId: "bank" },
	},
	"GET /api/materials/folders": BANK_READ,
	"POST /api/materials/folders": OWNER_ONLY,
	"PATCH /api/materials/folders/:id": OWNER_ONLY,
	"DELETE /api/materials/folders/:id": OWNER_ONLY,
	"PUT /api/materials/files": OWNER_ONLY,
	"POST /api/materials/links": OWNER_ONLY,
	"GET /api/materials/:id": ownContent({ id: "material-read" }),
	"GET /api/materials/:id/file": ownContent({ id: "material-read" }),
	"PATCH /api/materials/:id": ownContent(
		{ id: "material-edit" },
		{ folderId: "bank" },
	),
	"DELETE /api/materials/:id": ownContent({ id: "material-edit" }),
	"POST /api/content-bank/share": OWNER_ONLY,

	// Phân công giáo viên và khảo sát học viên: chỉ chủ trung tâm
	"GET /api/class-teachers": OWNER_ONLY,
	"PATCH /api/classes/:id/teachers": OWNER_ONLY,
	"GET /api/center-feedback/platform-forms": OWNER_ONLY,
	"POST /api/center-feedback/platform-forms/:formId/copy": OWNER_ONLY,
	"GET /api/center-feedback/forms": OWNER_ONLY,
	"POST /api/center-feedback/forms": OWNER_ONLY,
	"GET /api/center-feedback/forms/:formId": OWNER_ONLY,
	"PUT /api/center-feedback/forms/:formId": OWNER_ONLY,
	"DELETE /api/center-feedback/forms/:formId": OWNER_ONLY,
	"POST /api/center-feedback/forms/:formId/duplicate": OWNER_ONLY,
	"PATCH /api/center-feedback/forms/:formId/status": OWNER_ONLY,
	"GET /api/center-feedback/forms/:formId/rules": OWNER_ONLY,
	"POST /api/center-feedback/forms/:formId/rules": OWNER_ONLY,
	"POST /api/center-feedback/forms/:formId/rules/batch": OWNER_ONLY,
	"GET /api/center-feedback/forms/:formId/summary": OWNER_ONLY,
	"GET /api/center-feedback/forms/:formId/responses": OWNER_ONLY,
	"PATCH /api/center-feedback/rules/:ruleId": OWNER_ONLY,
	"DELETE /api/center-feedback/rules/:ruleId": OWNER_ONLY,
	"GET /api/center-feedback/targets/classes": OWNER_ONLY,
	"GET /api/center-feedback/targets/students": OWNER_ONLY,
	"POST /api/center-feedback/triggers/manual": OWNER_ONLY,
	"GET /api/center-feedback/batches": OWNER_ONLY,
	"POST /api/center-feedback/batches/:batchId/cancel": OWNER_ONLY,
	"GET /api/center-feedback/dispatches": OWNER_ONLY,

	// Từ vựng: sửa bộ từ của lớp được phân công và bộ từ riêng của mình
	"POST /api/kernel/vocab/decks": ownContent(
		{},
		{ classId: "class", groupId: "bank", id: "opaque" },
		{ required: ["classId"] },
	),
	"POST /api/kernel/vocab/decks/clone": ownContent(
		{},
		{ classId: "class", deckIds: "deck-read" },
		{ required: ["classId"] },
	),
	"POST /api/kernel/vocab/decks/import-csv": ownContent(
		{},
		{ classId: "class", groupId: "bank" },
		{ required: ["classId"] },
	),
	"POST /api/kernel/vocab/decks/delete": ownContent(
		{},
		{ deckId: "deck-edit" },
	),
	"POST /api/kernel/vocab/decks/delete-bulk": ownContent(
		{},
		{ deckIds: "deck-edit" },
	),
	"POST /api/kernel/vocab/decks/move-group": ownContent(
		{},
		{ deckIds: "deck-edit", groupId: "bank" },
	),
	"POST /api/kernel/vocab/decks/rename": ownContent(
		{},
		{ deckId: "deck-edit", groupId: "bank" },
	),
	"GET /api/kernel/vocab/decks/:deckId/words": ownContent({
		deckId: "deck-read",
	}),
	"POST /api/kernel/vocab/decks/:deckId/words/import": ownContent({
		deckId: "deck-edit",
	}),
	"POST /api/kernel/vocab/words/upsert": ownContent(
		{},
		// Handler chỉ sửa từ có sẵn khi từ nằm trong đúng `deckId`.
		{ deckId: "deck-edit", id: "child" },
	),
	"POST /api/kernel/vocab/words/remove": ownContent(
		{},
		{ wordId: "word-edit" },
	),
	"GET /api/kernel/vocab/words/:wordId/audio": ownContent({
		wordId: "word-read",
	}),
	"PUT /api/kernel/vocab/words/:wordId/audio": ownContent(
		{ wordId: "word-edit" },
		{},
		{ binaryBody: true },
	),
	"DELETE /api/kernel/vocab/words/:wordId/audio": ownContent({
		wordId: "word-edit",
	}),
	"POST /api/kernel/vocab/words/:wordId/audio/generate": ownContent({
		wordId: "word-edit",
	}),
	"GET /api/kernel/vocab/words/:wordId/image": ownContent({
		wordId: "word-read",
	}),
	"PUT /api/kernel/vocab/words/:wordId/image": ownContent(
		{ wordId: "word-edit" },
		{},
		{ binaryBody: true },
	),
	"DELETE /api/kernel/vocab/words/:wordId/image": ownContent({
		wordId: "word-edit",
	}),
	"POST /api/kernel/vocab/words/:wordId/image/generate": ownContent({
		wordId: "word-edit",
	}),
	"POST /api/kernel/vocab/groups": OWNER_ONLY,
	"POST /api/kernel/vocab/groups/delete": OWNER_ONLY,
	"POST /api/kernel/vocab/groups/rename": OWNER_ONLY,
	"GET /api/kernel/vocab/decks/:deckId/suggestions": {
		scope: "filtered",
		params: { deckId: "deck-read" },
	},
	"POST /api/kernel/vocab/suggestions": ofStudent(
		{},
		{ deckId: "deck-read", studentId: "student", id: "opaque" },
	),
	"POST /api/kernel/vocab/suggestions/revoke": ofStudent(
		{},
		{ suggestionId: "suggestion" },
	),
	"GET /api/kernel/vocab/progress": {
		scope: "filtered",
		fields: { studentId: "student" },
	},
	"GET /api/kernel/vocab/progress/overview": {
		scope: "filtered",
		fields: { classId: "class", studentId: "student" },
	},
	"GET /api/kernel/vocab-library/courses": BANK_READ,
	"GET /api/kernel/vocab-library/courses/:courseId/decks": {
		scope: "bank-read",
		params: { courseId: "bank" },
	},
	"GET /api/kernel/vocab-library/decks/:deckId/words": {
		scope: "bank-read",
		params: { deckId: "bank" },
	},
	"POST /api/kernel/vocab-library/clone": ownContent(
		{},
		// Cờ này tạo nhóm từ vựng dùng chung cho cả trung tâm.
		{ classId: "class", deckIds: "bank", groupByCourse: "off" },
		{ required: ["classId"] },
	),

	// Bộ đề tự học, mẫu tin, ngân hàng nhận xét, khóa học
	"GET /api/study-packs": FILTERED,
	"GET /api/study-packs/:id": ownContent({ id: "study-pack-read" }),
	"GET /api/study-packs/exercises/:id/audio": {
		scope: "bank-read",
		params: { id: "bank" },
	},
	"GET /api/study-packs/:packId/items/:itemId": ownContent({
		packId: "study-pack-read",
		itemId: "child",
	}),
	"GET /api/study-packs/:packId/items/:itemId/audio": ownContent({
		packId: "study-pack-read",
		itemId: "child",
	}),
	"POST /api/study-packs": OWNER_ONLY,
	// Nguồn của mỗi mục tùy `sourceKind`; handler chỉ nhận thêm đề đọc được.
	"PUT /api/study-packs/:id": ownContent(
		{ id: "study-pack-edit" },
		{ sourceId: "handler" },
	),
	"DELETE /api/study-packs/:id": ownContent({ id: "study-pack-edit" }),
	"POST /api/study-packs/:id/clone": ownContent({ id: "study-pack-read" }),
	"GET /api/message-templates": BANK_READ,
	"POST /api/message-templates": OWNER_ONLY,
	"PATCH /api/message-templates/:id": OWNER_ONLY,
	"DELETE /api/message-templates/:id": OWNER_ONLY,
	"POST /api/message-templates/:id/duplicate": OWNER_ONLY,
	"POST /api/message-templates/reset-defaults": OWNER_ONLY,
	"GET /api/comment-bank": BANK_READ,
	"POST /api/comment-bank": OWNER_ONLY,
	"GET /api/courses": BANK_READ,
	"POST /api/courses/categories": OWNER_ONLY,
	"PATCH /api/courses/categories/:id": OWNER_ONLY,
	"DELETE /api/courses/categories/:id": OWNER_ONLY,
	"POST /api/courses/categories/reorder": OWNER_ONLY,
	"POST /api/courses/items": OWNER_ONLY,
	"PATCH /api/courses/items/:id": OWNER_ONLY,
	"DELETE /api/courses/items/:id": OWNER_ONLY,
	"POST /api/courses/items/reorder": OWNER_ONLY,

	// Giáo trình mẫu: sao chép được bản đọc được, chỉ sửa bản riêng của mình
	"POST /api/syllabus-templates": OWNER_ONLY,
	"POST /api/syllabus-templates/:id/duplicate": ownContent({
		id: "syllabus-read",
	}),
	"POST /api/syllabus-templates/:id/remove": ownContent(TEMPLATE),
	"POST /api/syllabus-templates/:id/replace-content": ownContent(TEMPLATE),
	"POST /api/syllabus-templates/:id/modules": ownContent(TEMPLATE),
	"POST /api/syllabus-templates/:id/modules/reorder": ownContent(TEMPLATE, {
		moduleIds: "child",
	}),
	"POST /api/syllabus-templates/:id/modules/:mid": ownContent(TEMPLATE_MODULE),
	"POST /api/syllabus-templates/:id/modules/:mid/remove":
		ownContent(TEMPLATE_MODULE),
	"POST /api/syllabus-templates/:id/modules/:mid/lessons": ownContent(
		TEMPLATE_MODULE,
		{ materialIds: "material-read" },
	),
	"POST /api/syllabus-templates/:id/modules/:mid/lessons/reorder": ownContent(
		TEMPLATE_MODULE,
		{ lessonIds: "child" },
	),
	"POST /api/syllabus-templates/:id/modules/:mid/lessons/:lid": ownContent(
		TEMPLATE_LESSON,
		{ materialIds: "material-read" },
	),
	"POST /api/syllabus-templates/:id/modules/:mid/lessons/:lid/remove":
		ownContent(TEMPLATE_LESSON),

	// Lịch chung của trung tâm
	"POST /api/holidays": OWNER_ONLY,
	"POST /api/holidays/preview": OWNER_ONLY,
	"DELETE /api/holidays/:id": OWNER_ONLY,
	"POST /api/events": OWNER_ONLY,
	"DELETE /api/events/:id": OWNER_ONLY,

	// Học phí và thanh toán
	"GET /api/invoices": OWNER_ONLY,
	"POST /api/invoices": OWNER_ONLY,
	"POST /api/invoices/:id/mark-paid": OWNER_ONLY,
	"GET /api/invoices/:id/payment": OWNER_ONLY,
	"POST /api/invoices/:id/payments": OWNER_ONLY,
	"POST /api/invoices/:id/rotate-pay-token": OWNER_ONLY,
	"GET /api/invoices/:id/transactions": OWNER_ONLY,
	"POST /api/debt-reminders": OWNER_ONLY,
	"GET /api/bank-link": OWNER_ONLY,
	"PUT /api/bank-link": OWNER_ONLY,
	"DELETE /api/bank-link": OWNER_ONLY,
	"POST /api/bank-link/reconcile": OWNER_ONLY,
	"GET /api/payment-transactions": OWNER_ONLY,
	"POST /api/payment-transactions/:id/assign": OWNER_ONLY,
	"POST /api/payment-transactions/:id/ignore": OWNER_ONLY,
	"GET /api/credits/wallet": OWNER_ONLY,

	// Nhật ký gửi chứa cả nội dung nhắc học phí
	"GET /api/notification-logs": OWNER_ONLY,
	"POST /api/notification-logs/:id/resend": OWNER_ONLY,
	"POST /api/notification-logs/resend-failed": OWNER_ONLY,
	"GET /api/notifs": OWNER_ONLY,

	// Báo cáo tuần gộp mọi lớp
	"GET /api/weekly-reports/config": OWNER_ONLY,
	"PUT /api/weekly-reports/config": OWNER_ONLY,
	"GET /api/weekly-reports/preview": OWNER_ONLY,
	"GET /api/weekly-reports/runs": OWNER_ONLY,
	"POST /api/weekly-reports/runs/:runId/retry": OWNER_ONLY,
	"POST /api/weekly-reports/send-now": OWNER_ONLY,

	// Tuyển sinh, bài test đầu vào, nhập đề bằng AI
	"GET /api/leads": OWNER_ONLY,
	"PATCH /api/leads/:id": OWNER_ONLY,
	"GET /api/leads/:id/placement-submission": OWNER_ONLY,
	"PATCH /api/leads/:id/placement-submission": OWNER_ONLY,
	"POST /api/leads/:id/placement-submission/ai-retry": OWNER_ONLY,
	"PATCH /api/leads/:id/placement-submission/draft": OWNER_ONLY,
	"GET /api/leads/:id/placement-submission/media": OWNER_ONLY,
	"POST /api/leads/:id/placement-submission/suggest-comment": OWNER_ONLY,
	"GET /api/placement-test": OWNER_ONLY,
	"PUT /api/placement-test/audio": OWNER_ONLY,
	"GET /api/placement-test/audio/:id": OWNER_ONLY,
	"PUT /api/placement-test/draft": OWNER_ONLY,
	"POST /api/placement-test/publish": OWNER_ONLY,
	"POST /api/exam-imports": OWNER_ONLY,
	"GET /api/exam-imports/lookup": OWNER_ONLY,
	"GET /api/exam-imports/:id": OWNER_ONLY,
	"GET /api/exam-imports/:id/file": OWNER_ONLY,
	"PATCH /api/exam-imports/:id/draft": OWNER_ONLY,
	"POST /api/exam-imports/:id/publish": OWNER_ONLY,
	"POST /api/exam-imports/:id/retry": OWNER_ONLY,

	// MCP làm việc trên dữ liệu cả trung tâm
	"GET /api/mcp-tokens": OWNER_ONLY,
	"POST /api/mcp-tokens": OWNER_ONLY,
	"DELETE /api/mcp-tokens/:id": OWNER_ONLY,
};

export function routeScopeKey(method: string, path: string): string {
	return `${method} ${path}`;
}
