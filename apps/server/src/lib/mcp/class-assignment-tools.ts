import type { McpServer } from "@modelcontextprotocol/server";
import { TIME_REGEX } from "@teacher-os/api/contracts";
import * as z from "zod/v4";
import {
	CLASS_ASSIGNMENT_SERVICE_CODES,
	type ClassAssignmentServiceFailure,
	createClassAssignment,
	listClassAssignments,
	listClassSessionsForAssignment,
	listOrgClasses,
} from "../assignments/class-assignment-service";
import { notificationDepsFrom } from "../notifications/emit";
import {
	jsonToolResult,
	shrinkPageToLimit,
	type TeacherMcpDeps,
	type TeacherMcpUrls,
	toolError,
} from "./helpers";
import type { McpPrincipal } from "./token-service";

const ISO_DATE_SCHEMA = z
	.string()
	.trim()
	.regex(/^\d{4}-\d{2}-\d{2}$/, "Expected ISO date yyyy-mm-dd");

/** Khác null: học viên chưa thấy bài; opensAt null = chỉ giáo viên mở được trên web. */
const examLockOutputSchema = z
	.object({ opensAt: z.string().nullable() })
	.nullable();

const classSummaryOutputSchema = z.object({
	id: z.string(),
	name: z.string(),
	level: z.string(),
	type: z.string(),
	status: z.string(),
	mode: z.string(),
	schedule: z.string(),
	schedulingMode: z.string(),
	startDate: z.string(),
	sessionsTotal: z.number().int(),
	activeStudentCount: z.number().int(),
	hasAssignableSessions: z.boolean(),
	classUrl: z.string(),
});

const classSessionOutputSchema = z.object({
	date: z.string(),
	sessionIndex: z.number().int().nullable(),
	weekday: z.number().int(),
	time: z.string(),
	durationMinutes: z.number().int(),
	status: z.enum(["completed", "cancelled", "holiday", "upcoming"]),
	assignable: z.boolean(),
	topic: z.string(),
	curriculumTitle: z.string().nullable(),
	moduleTitle: z.string().nullable(),
	isExam: z.boolean(),
	assignedCount: z.number().int(),
});

const classAssignmentSummaryOutputSchema = z.object({
	id: z.string(),
	promptId: z.string(),
	title: z.string(),
	skill: z.string().nullable(),
	part: z.string().nullable(),
	sessionDate: z.string().nullable(),
	due: z.string(),
	dueAt: z.string().nullable(),
	note: z.string(),
	targetScope: z.string(),
	assignedStudentCount: z.number().int(),
	submittedCount: z.number().int(),
	examLock: examLockOutputSchema,
	createdAt: z.string(),
});

function formatClassAssignmentServiceError(
	failure: ClassAssignmentServiceFailure,
	urls: TeacherMcpUrls,
	context: { classId?: string; promptId?: string; sessionDate?: string },
): string {
	switch (failure.code) {
		case CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_NOT_FOUND:
			return `Class '${context.classId ?? ""}' was not found in your organization. Call list_classes to inspect available classes.`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.CLASS_PAUSED:
			return `Class '${context.classId ?? ""}' is paused and cannot receive assignments via MCP. Re-open the class on web first: ${urls.classDetail(context.classId ?? "")}`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_FOUND:
			return `Assignment prompt '${context.promptId ?? ""}' was not found in your organization. Call list_assignment_prompts to find valid prompt IDs.`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_NOT_READY:
			return `Assignment prompt '${context.promptId ?? ""}' is still a draft and cannot be assigned. Mark it ready first or review it at ${urls.editPrompt(context.promptId ?? "")}`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.PROMPT_OPTION_BANK_INVALID:
			return `Assignment prompt '${context.promptId ?? ""}' is missing or has an incomplete option bank and cannot be assigned. Fix its option bank first at ${urls.editPrompt(context.promptId ?? "")}`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.INVALID_SESSION:
			return `Session date '${context.sessionDate ?? ""}' is not assignable (must be an existing non-holiday, non-cancelled session date). Call list_class_sessions to inspect valid session dates.`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.NO_ACTIVE_STUDENTS:
			return `Class '${context.classId ?? ""}' has no active enrolled students, so nothing can be assigned yet. Manage enrollment on web: ${urls.classDetail(context.classId ?? "")}`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.ROSTER_LIMIT_EXCEEDED:
			return `${failure.error}. Please assign directly on web: ${urls.classDetail(context.classId ?? "")}`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.DUPLICATE_SESSION_ASSIGNMENT:
			return `Prompt '${context.promptId ?? ""}' is already assigned to session '${context.sessionDate ?? ""}' in this class. Call list_class_assignments to inspect existing assignments, or pass allow_duplicate=true only if the teacher explicitly asks to re-assign it.`;
		case CLASS_ASSIGNMENT_SERVICE_CODES.DUE_BEFORE_RELEASE:
			return `Session '${context.sessionDate ?? ""}' is a midterm/final test, so the paper stays hidden until the session starts. The due date/time must be later than the session start time. Call list_class_sessions to see it, then confirm a later due with the teacher.`;
		default:
			return `Error: ${failure.error}.`;
	}
}

export function registerClassAssignmentMcpSurface(
	server: McpServer,
	principal: McpPrincipal,
	deps: TeacherMcpDeps,
	urls: TeacherMcpUrls,
): void {
	const currentNow = () => (deps.now ? deps.now() : new Date());

	server.registerPrompt(
		"assign_homework_to_session",
		{
			title: "Gán bài tập cho buổi học của lớp",
			description:
				"Hướng dẫn trợ lý AI tìm đúng lớp học, buổi học hợp lệ, đề sẵn sàng (ready) và giao bài tập cho buổi học đó một cách an toàn.",
			argsSchema: z.object({
				class_name: z
					.string()
					.trim()
					.optional()
					.describe("Tên hoặc từ khóa lớp học (tùy chọn)"),
				topic_or_prompt: z
					.string()
					.trim()
					.optional()
					.describe("Chủ đề hoặc tên đề bài tập muốn giao (tùy chọn)"),
				session_hint: z
					.string()
					.trim()
					.optional()
					.describe("Gợi ý buổi học, ví dụ 'Buổi 5' hoặc '2026-12-05'"),
			}),
		},
		async ({ class_name, topic_or_prompt, session_hint }) => ({
			messages: [
				{
					role: "user",
					content: {
						type: "text",
						text:
							`Hãy hỗ trợ giáo viên gán bài tập cho buổi học${class_name ? ` của lớp "${class_name}"` : ""}${session_hint ? ` (buổi: "${session_hint}")` : ""}${topic_or_prompt ? ` với nội dung "${topic_or_prompt}"` : ""}.\n` +
							"Quy trình bắt buộc:\n" +
							"1. Gọi list_classes để xác định đúng class_id đang hoạt động (active).\n" +
							"2. Gọi list_class_sessions để lấy danh sách buổi học hợp lệ (assignable=true) kèm curriculumTitle và số bài đã giao.\n" +
							"3. Gọi list_class_assignments(class_id, session_date) để kiểm tra các bài đã giao của buổi đó, tránh giao trùng.\n" +
							"4. Gọi list_assignment_prompts(status='ready') / get_assignment_prompt để chọn đề sẵn sàng (nếu giáo viên yêu cầu tạo đề mới, hãy soạn và chỉ đánh dấu ready khi đầy đủ nội dung/media).\n" +
							"5. Nếu lớp, buổi học hoặc hạn nộp (due, due_time theo giờ VN) chưa rõ, hãy hỏi xác nhận giáo viên trước (lưu ý: giao bài qua MCP sẽ áp dụng cho toàn bộ học viên đang học của lớp, gửi thông báo in-app + email ngay lập tức và không thể hoàn tác qua MCP; riêng buổi thi isExam=true chưa bắt đầu thì đề được giữ kín, tới giờ buổi thi mới hiện và mới gửi thông báo, giáo viên có thể mở sớm trên web), rồi mới gọi assign_prompt_to_class_session.",
					},
				},
			],
		}),
	);

	server.registerTool(
		"list_classes",
		{
			title: "List organization classes",
			description:
				"List classes in the teacher's organization with schedule, active student count, and whether they have assignable sessions. Returns operational metadata only (zero student PII, tuition, or private notes).",
			inputSchema: z
				.object({
					query: z
						.string()
						.trim()
						.max(100)
						.optional()
						.describe("Optional search filter matching class name or level."),
					status: z
						.enum(["active", "paused", "all"])
						.default("active")
						.describe(
							"Filter by class status. Defaults to 'active' to avoid paused classes.",
						),
					limit: z.number().int().min(1).max(50).default(20),
					offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				todayVN: z.string(),
				timezone: z.literal("Asia/Ho_Chi_Minh"),
				classes: z.array(classSummaryOutputSchema),
				total: z.number().int(),
				has_more: z.boolean(),
				next_offset: z.number().int().optional(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ query, status, limit, offset }) => {
			const page = await listOrgClasses(deps.getDb(), principal.orgId, {
				query,
				status,
				limit,
				offset,
				now: currentNow(),
			});
			const mapped = page.classes.map((cls) => ({
				...cls,
				classUrl: urls.classDetail(cls.id),
			}));
			const bounded = shrinkPageToLimit(mapped, (slice) => {
				const more = offset + slice.length < page.total;
				return {
					todayVN: page.todayVN,
					timezone: "Asia/Ho_Chi_Minh" as const,
					classes: slice,
					total: page.total,
					has_more: more,
					...(more ? { next_offset: offset + slice.length } : {}),
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"list_class_sessions",
		{
			title: "List class sessions for assignment",
			description:
				"List chronological dated/manual sessions of a class with sessionIndex, curriculum lesson title, assignability status, whether it is a midterm/final test (isExam), and assigned exercise counts.",
			inputSchema: z
				.object({
					class_id: z.string().trim().min(1),
					from_date: ISO_DATE_SCHEMA.optional().describe(
						"Optional inclusive start date filter (yyyy-mm-dd).",
					),
					to_date: ISO_DATE_SCHEMA.optional().describe(
						"Optional inclusive end date filter (yyyy-mm-dd).",
					),
					only_assignable: z
						.boolean()
						.default(true)
						.describe(
							"When true (default), includes only active non-holiday, non-cancelled session dates.",
						),
					limit: z.number().int().min(1).max(100).default(50),
					offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				todayVN: z.string(),
				timezone: z.literal("Asia/Ho_Chi_Minh"),
				classId: z.string(),
				className: z.string(),
				classStatus: z.string(),
				activeStudentCount: z.number().int(),
				assignabilityStatus: z.enum([
					"ok",
					"class_paused",
					"legacy_undated_class",
					"no_persisted_sessions",
					"no_active_students",
					"roster_limit_exceeded",
				]),
				sessions: z.array(classSessionOutputSchema),
				total: z.number().int(),
				has_more: z.boolean(),
				next_offset: z.number().int().optional(),
				classUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({
			class_id,
			from_date,
			to_date,
			only_assignable,
			limit,
			offset,
		}) => {
			const res = await listClassSessionsForAssignment(
				deps.getDb(),
				principal.orgId,
				class_id,
				{
					fromDate: from_date,
					toDate: to_date,
					onlyAssignable: only_assignable,
					limit,
					offset,
					now: currentNow(),
				},
			);
			if (!res.ok) {
				return toolError(
					formatClassAssignmentServiceError(res, urls, { classId: class_id }),
				);
			}
			const { sessions, total, ...header } = res.data;
			const bounded = shrinkPageToLimit(sessions, (slice) => {
				const more = offset + slice.length < total;
				return {
					todayVN: header.todayVN,
					timezone: "Asia/Ho_Chi_Minh" as const,
					classId: header.classId,
					className: header.className,
					classStatus: header.classStatus,
					activeStudentCount: header.activeStudentCount,
					assignabilityStatus: header.assignabilityStatus,
					sessions: slice,
					total,
					has_more: more,
					...(more ? { next_offset: offset + slice.length } : {}),
					classUrl: urls.classDetail(header.classId),
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"list_class_assignments",
		{
			title: "List class assignments",
			description:
				"List normal bank assignments (excludes study packs) already assigned to a class, optionally filtered by session_date, with aggregate assigned/submitted counts and zero student PII. A non-null examLock means students cannot see the paper yet: it opens at opensAt, or only when the teacher opens it on web if opensAt is null.",
			inputSchema: z
				.object({
					class_id: z.string().trim().min(1),
					session_date: ISO_DATE_SCHEMA.optional().describe(
						"Optional session date filter (yyyy-mm-dd).",
					),
					limit: z.number().int().min(1).max(50).default(20),
					offset: z.number().int().min(0).default(0),
				})
				.strict(),
			outputSchema: z.object({
				classId: z.string(),
				className: z.string(),
				assignments: z.array(classAssignmentSummaryOutputSchema),
				total: z.number().int(),
				has_more: z.boolean(),
				next_offset: z.number().int().optional(),
				classUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: true,
				destructiveHint: false,
				idempotentHint: true,
				openWorldHint: false,
			},
		},
		async ({ class_id, session_date, limit, offset }) => {
			const res = await listClassAssignments(
				deps.getDb(),
				principal.orgId,
				class_id,
				{ sessionDate: session_date, limit, offset, now: currentNow() },
			);
			if (!res.ok) {
				return toolError(
					formatClassAssignmentServiceError(res, urls, {
						classId: class_id,
						sessionDate: session_date,
					}),
				);
			}
			const { assignments, total, ...header } = res.data;
			const bounded = shrinkPageToLimit(assignments, (slice) => {
				const more = offset + slice.length < total;
				return {
					classId: header.classId,
					className: header.className,
					assignments: slice,
					total,
					has_more: more,
					...(more ? { next_offset: offset + slice.length } : {}),
					classUrl: urls.classAssignments(header.classId),
				};
			});
			return jsonToolResult(bounded);
		},
	);

	server.registerTool(
		"assign_prompt_to_class_session",
		{
			title: "Assign ready prompt to class session",
			description:
				"Assign a ready bank prompt to a specific session of an active class for ALL active enrolled students (targetScope='class', 1-100 students). Immediately sends in-app and email notifications to students and cannot be undone via MCP. Exception: for a midterm/final test session (isExam) that has not started, the paper stays hidden and no notification is sent until the session starts (examLock.opensAt) or the teacher opens it early on web. Confirm class, session_date, and due date/time with the teacher when ambiguous.",
			inputSchema: z
				.object({
					class_id: z.string().trim().min(1),
					session_date: ISO_DATE_SCHEMA.describe(
						"Required class session date (yyyy-mm-dd) from list_class_sessions (past sessions allowed; holidays/cancelled rejected).",
					),
					prompt_id: z
						.string()
						.trim()
						.min(1)
						.max(100)
						.describe("ID of a 'ready' assignment prompt from the bank."),
					due: ISO_DATE_SCHEMA.describe(
						"Required due date (yyyy-mm-dd) in Vietnam time, must be >= todayVN.",
					),
					due_time: z
						.string()
						.trim()
						.regex(TIME_REGEX, "Expected 24h HH:MM time")
						.optional()
						.describe("Optional 24h Vietnam time HH:MM (defaults to '23:59')."),
					note: z.string().trim().max(2000).default(""),
					allow_duplicate: z
						.boolean()
						.default(false)
						.describe(
							"Set true only when the teacher explicitly wants to assign the same prompt again to the same session.",
						),
				})
				.strict(),
			outputSchema: z.object({
				id: z.string(),
				classId: z.string(),
				className: z.string(),
				sessionDate: z.string(),
				promptId: z.string(),
				title: z.string(),
				due: z.string(),
				dueAt: z.string(),
				targetScope: z.literal("class"),
				assignedStudentCount: z.number().int(),
				notifiedStudentCount: z.number().int(),
				examLock: examLockOutputSchema,
				warnings: z.array(z.string()),
				classUrl: z.string(),
			}),
			annotations: {
				readOnlyHint: false,
				destructiveHint: false,
				idempotentHint: false,
				openWorldHint: true,
			},
		},
		async ({
			class_id,
			session_date,
			prompt_id,
			due,
			due_time,
			note,
			allow_duplicate,
		}) => {
			const res = await createClassAssignment(
				deps.getDb(),
				principal.orgId,
				class_id,
				{
					mode: "whole_class",
					promptId: prompt_id,
					due,
					dueTime: due_time,
					note,
					sessionDate: session_date,
					requireActiveClass: true,
					rejectDuplicateOnSession: !allow_duplicate,
				},
				{
					// Chỉ đánh giá notificationDepsFrom(deps) sau khi db.batch thành công.
					getNotificationDeps: () => notificationDepsFrom(deps),
					now: deps.now,
				},
			);
			if (!res.ok) {
				return toolError(
					formatClassAssignmentServiceError(res, urls, {
						classId: class_id,
						promptId: prompt_id,
						sessionDate: session_date,
					}),
				);
			}
			const created = res.data;
			return jsonToolResult({
				id: created.id,
				classId: created.classId,
				className: created.className,
				sessionDate: created.sessionDate ?? session_date,
				promptId: created.promptId,
				title: created.title,
				due: created.due,
				dueAt: created.dueAt,
				targetScope: "class" as const,
				assignedStudentCount: created.assignedStudentCount,
				notifiedStudentCount: created.notifiedStudentCount,
				examLock: created.examLock,
				warnings: created.warnings,
				classUrl: urls.classAssignments(created.classId),
			});
		},
	);
}
