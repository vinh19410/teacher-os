/**
 * Dữ liệu mẫu của một giáo viên đứng lớp: đúng những gì máy chủ gửi xuống cho
 * vai trò này (đã lọc theo lớp, không có số tiền), cùng máy chủ giả trả lời mọi
 * API đọc mà các trang của họ gọi tới.
 */
import type {
	ContentOwnership,
	GradingQueueItemV2,
	KernelSnapshot,
	TeacherSubmission,
} from "@teacher-os/api/contracts";
import {
	classRow,
	enrollmentRow,
	type KernelReply,
	type KernelRequest,
	type KernelServer,
	lessonRow,
	snapshotFixture,
	startKernelServer,
	studentRow,
	syllabusRow,
	type WriteHandler,
} from "./kernel-harness";
import { bankMaterialRow } from "./materials-harness";

/** Thứ Hai; lớp học tối thứ Hai hằng tuần. */
export const TODAY = "2026-10-12";
export const LAST_WEEK = "2026-10-05";
export const NEXT_WEEK = "2026-10-19";
export const NOW = new Date("2026-10-12T03:00:00Z");

export function ownership(
	overrides: Partial<ContentOwnership> = {},
): ContentOwnership {
	return {
		ownerName: "Giáo viên A",
		isMine: true,
		classId: "cl-1",
		shared: false,
		canEdit: true,
		...overrides,
	};
}

export function promptRow(
	overrides: Partial<KernelSnapshot["assignmentPrompts"][number]> = {},
): KernelSnapshot["assignmentPrompts"][number] {
	return {
		id: "pr-bank",
		task: "task2",
		genre: "opinion",
		skill: "writing",
		part: "task2",
		type: "opinion",
		title: "Đề của trung tâm",
		band: "7.0",
		source: "",
		prompt: "Some people prefer cities.",
		intro: "",
		passage: "",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		questions: [],
		optionBank: [],
		note: "",
		status: "ready",
		createdAt: "2026-10-01T00:00:00.000Z",
		...overrides,
	};
}

export function deckRow(
	overrides: Partial<KernelSnapshot["vocabDecks"][number]> = {},
): KernelSnapshot["vocabDecks"][number] {
	return {
		id: "dk-bank",
		classId: null,
		groupId: null,
		title: "Bộ từ của trung tâm",
		lang: "en",
		wordCount: 1,
		createdAt: "2026-10-01T00:00:00.000Z",
		sourceLibraryDeckId: null,
		...overrides,
	};
}

export function viewerRow(role: string): KernelSnapshot["viewer"] {
	return {
		role,
		canAccessFinance: role !== "class_teacher" && role !== "ta",
		uiMode: "simple",
	};
}

/** Một lớp hai học viên, một buổi đã dạy, một buổi hôm nay, một buổi tuần sau. */
export function classTeacherSnapshot(
	overrides: Partial<KernelSnapshot> = {},
): KernelSnapshot {
	return snapshotFixture({
		viewer: viewerRow("class_teacher"),
		classes: [
			classRow({
				schedule: '{"days":[0],"start":"19:00","end":"20:30"}',
				startDate: LAST_WEEK,
				sessionsTotal: 3,
				syllabusId: "sy-c",
				tuitionFee: null,
			}),
		],
		syllabi: [
			syllabusRow({ id: "sy-t", name: "Giáo trình gốc" }),
			syllabusRow({
				id: "sy-c",
				name: "Giáo trình của lớp",
				classId: "cl-1",
				sourceTemplateId: "sy-t",
				totalLessons: 1,
				modules: [
					{
						id: "md-1",
						title: "Chương một",
						description: "",
						lessons: [
							{
								id: "sl-1",
								title: "Bài mở đầu",
								objectives: "",
								materials: "",
								kind: "lesson",
								status: "upcoming",
							},
						],
					},
				],
			}),
		],
		students: [
			studentRow({ id: "st-1", name: "Học viên Một" }),
			studentRow({ id: "st-2", name: "Học viên Hai" }),
		],
		enrollments: [
			enrollmentRow({ id: "en-1", studentId: "st-1", paymentStatus: "paid" }),
			enrollmentRow({ id: "en-2", studentId: "st-2", paymentStatus: "unpaid" }),
		],
		lessons: ["en-1", "en-2"].flatMap((enrollmentId) =>
			[LAST_WEEK, TODAY, NEXT_WEEK].map((date) =>
				lessonRow({
					id: `les-${enrollmentId}-${date}`,
					enrollmentId,
					day: 1,
					date,
					type: "1:2",
				}),
			),
		),
		assignmentPrompts: [
			promptRow(),
			promptRow({
				id: "pr-mine",
				title: "Đề tôi soạn",
				status: "draft",
				ownership: ownership(),
			}),
			promptRow({
				id: "pr-shared",
				title: "Đề đã vào kho",
				ownership: ownership({ shared: true, canEdit: false }),
			}),
		],
		classAssignments: [
			{
				id: "ca-1",
				classId: "cl-1",
				promptId: "pr-bank",
				title: "Bài viết tuần này",
				due: "2099-02-10",
				note: "",
				hasGradableTask: true,
				createdAt: "2026-10-01T00:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-10-11T00:00:00.000Z",
						attemptId: "at-1",
						gradedAt: null,
						band: null,
					},
				],
			},
		],
		assignmentTests: [
			{
				id: "ts-bank",
				title: "Bộ đề của trung tâm",
				description: null,
				skill: "writing",
				timeLimitSeconds: 3600,
				collection: null,
				testGroup: null,
				status: "ready",
				parts: [
					{
						testId: "ts-bank",
						promptId: "pr-bank",
						part: "task2",
						position: 0,
						qStartOverride: null,
					},
				],
			},
			{
				id: "ts-mine",
				title: "Bộ đề tôi soạn",
				description: null,
				skill: "writing",
				timeLimitSeconds: 3600,
				collection: null,
				testGroup: null,
				status: "draft",
				parts: [],
				ownership: ownership(),
			},
		],
		vocabGroups: [
			{
				id: "vg-1",
				name: "Nhóm của trung tâm",
				createdAt: "2026-10-01T00:00:00.000Z",
				updatedAt: "2026-10-01T00:00:00.000Z",
			},
		],
		vocabDecks: [
			deckRow(),
			deckRow({ id: "dk-class", classId: "cl-1", title: "Bộ từ của lớp" }),
		],
		...overrides,
	});
}

export const PACK = {
	id: "sp-1",
	orgId: "org-1",
	scope: "org",
	title: "Lộ trình của trung tâm",
	description: "",
	level: "B1",
	status: "ready",
	sourcePackId: null,
	dayCount: 1,
	itemCount: 1,
	createdAt: "2026-10-01T00:00:00.000Z",
	updatedAt: "2026-10-01T00:00:00.000Z",
} as const;

const BANK_WORD = {
	id: "wd-1",
	deckId: "dk-bank",
	word: "city",
	translation: "thành phố",
	reading: "",
	example: "",
};

const WAITING_ITEM: GradingQueueItemV2 = {
	attemptId: "at-1",
	mode: "assignment",
	classId: "cl-1",
	className: "IELTS Writing",
	title: "Bài viết tuần này",
	due: "2099-02-10",
	student: { id: "st-1", name: "Học viên Một" },
	skill: "writing",
	part: "task2",
	submittedAt: "2026-10-11T00:00:00.000Z",
	grade: null,
};

const SUBMISSION: TeacherSubmission = {
	attemptId: "at-1",
	classAssignmentId: "ca-1",
	classId: "cl-1",
	className: "IELTS Writing",
	title: "Bài viết tuần này",
	due: "2099-02-10",
	student: { id: "st-1", name: "Học viên Một" },
	skill: "writing",
	part: "task2",
	prompt: {
		prompt: "Discuss.",
		imageUrl: "",
		cueTopic: "",
		cuePoints: "",
		note: "",
	},
	startedAt: "2026-10-10T23:00:00.000Z",
	submittedAt: "2026-10-11T00:00:00.000Z",
	essay: "<p>City life has many advantages.</p>",
	media: null,
	grade: null,
	annotations: [],
	aiDraft: null,
};

/** Trả lời các API đọc; ghi thì rơi về mặc định `200 {}`. */
function readReply(req: KernelRequest): KernelReply | undefined {
	if (req.method !== "GET") return undefined;
	const path = req.path.split("?")[0] ?? "";
	const ok = (body: unknown): KernelReply => ({ status: 200, body });
	if (path === "/api/dashboard/reminders") {
		return ok({
			date: TODAY,
			attendance: { pending: 0, today: 0, overdue: 0, items: [] },
			overdueGrading: { count: 0, writing: 0, speaking: 0 },
			tuition: { students: 0, outstanding: 0 },
			studyPackClassIds: [],
		});
	}
	if (path === "/api/grading") {
		return ok({ items: [WAITING_ITEM] });
	}
	if (path === "/api/grading/at-1") return ok(SUBMISSION);
	if (path === "/api/materials/folders") return ok({ folders: [] });
	if (path === "/api/materials") {
		return ok({
			items: [
				bankMaterialRow,
				{
					...bankMaterialRow,
					id: "mat-mine",
					title: "Tài liệu tôi thêm",
					ownership: ownership(),
				},
			],
			total: 2,
		});
	}
	if (/^\/api\/classes\/[^/]+(\/sessions\/[^/]+)?\/materials$/.test(path)) {
		return ok({ items: [] });
	}
	if (path === "/api/study-packs") return ok({ packs: [PACK] });
	if (path === "/api/study-packs/sp-1") {
		return ok({ pack: { ...PACK, items: [] } });
	}
	if (/^\/api\/classes\/[^/]+\/study-packs$/.test(path)) {
		return ok({ holidays: [], packs: [] });
	}
	if (path === "/api/message-templates") {
		return ok({
			items: [
				{
					id: "mt-1",
					category: "feedback",
					defaultSlug: null,
					isDefault: false,
					title: "Nhận xét sau buổi học",
					description: "",
					body: "Chào phụ huynh em {{ten_hoc_vien}}",
					sortOrder: 0,
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			counts: { all: 1, tuition: 0, feedback: 1, daily_lesson: 0 },
		});
	}
	if (path === "/api/attendance/daily") {
		return ok({
			date: TODAY,
			sessions: [],
			counts: { all: 0, pending: 0, completed: 0 },
		});
	}
	if (path === "/api/attendance/overdue") {
		return ok({ today: TODAY, totalCount: 0, hasMore: false, sessions: [] });
	}
	if (/^\/api\/kernel\/vocab\/decks\/[^/]+\/words$/.test(path)) {
		return ok({ words: [BANK_WORD] });
	}
	if (path === "/api/kernel/vocab-library/courses") return ok({ courses: [] });
	if (path === "/api/courses") return ok({ categories: [], courses: [] });
	if (/\/placement-submission$/.test(path)) {
		return { status: 404, body: { error: "none" } };
	}
	return undefined;
}

export function startClassTeacherServer(
	snapshot: KernelSnapshot = classTeacherSnapshot(),
	onWrite?: WriteHandler,
): KernelServer {
	return startKernelServer(
		snapshot,
		async (req, server) => (await onWrite?.(req, server)) ?? readReply(req),
	);
}
