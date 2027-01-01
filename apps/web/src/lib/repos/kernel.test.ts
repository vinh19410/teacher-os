/**
 * Kernel adapter + command mapping units (Wave 0).
 * Pure functions only — transport lives in the provider.
 */
import {
	classUpdateSchema,
	importSyllabusSchema,
	type KernelSnapshot,
	reorderLessonsSchema,
	reorderModulesSchema,
	syncClassSessionsSchema,
	syncCurriculumSchema,
} from "@teacher-os/api/contracts";
import { afterEach, describe, expect, test, vi } from "vitest";
import { HttpError, MalformedSnapshotError } from "@/lib/kernel-load-state";
import { createKernelQueryClient } from "@/lib/query-client";
import { mapClasses } from "./classes";
import {
	applyKernelWritePatch,
	classifyWriteFailure,
	createKernelCommandBus,
	fetchKernelSnapshot,
	isSideQueryExemptAction,
	isSnapshotShape,
	type KernelWriteEnvelope,
	kernelCommand,
	kernelQueryKey,
	kernelQueryOptions,
	mapKernelSnapshot,
	postKernelCommand,
	SIDE_QUERY_EXEMPT_ACTION_TYPES,
} from "./kernel";
import { mapStudents } from "./students";
import { mapSyllabi } from "./syllabus";

// The real QueryClient brings the real reauth path with it; only the
// auth-client transport (and its env dependency) is mocked away.
vi.mock("@/lib/auth-client", () => ({
	authClient: { signOut: vi.fn().mockResolvedValue(undefined) },
}));

const snapshot: KernelSnapshot = {
	assignmentPrompts: [],
	classAssignments: [],
	assignmentTests: [],
	vocabDecks: [],
	students: [
		{
			id: "st-1",
			name: "Nguyễn Minh Anh",
			phone: "0912 345 678",
			email: "minhanh@test.local",
			zalo: "0912345678",
			parentName: "Nguyễn Văn Hùng",
			parentPhone: "",
		},
		{
			id: "st-2",
			name: "Vũ Thảo Vy",
			phone: "",
			zalo: "",
			email: "",
			parentName: "",
			parentPhone: "",
		},
	],
	classes: [
		{
			id: "cl-1",
			name: "IELTS Writing",
			level: "Band 7.0",
			type: "ielts",
			skills: ["Writing"],
			mode: "Online",
			syllabusId: "sy-1",
			schedule: "T3 19:00",
			sessionsTotal: 12,
			sessionsDone: 3,
			status: "active",
			startDate: "01/08",
			tuitionFee: null,
			notes: "ghi chú",
		},
	],
	syllabi: [
		{
			id: "sy-1",
			name: "IELTS Writing 7.0",
			level: "Band 7.0",
			type: "ielts",
			classId: null,
			sourceTemplateId: null,
			skills: ["Writing"],
			description: "mô tả",
			totalLessons: 99,
			modules: [
				{
					id: "m-1",
					title: "Module 1",
					description: "",
					lessons: [
						{
							id: "l-1",
							title: "Line chart",
							objectives: "",
							materials: "Cam 15",
							kind: "lesson",
							status: "done",
						},
						{
							id: "l-2",
							title: "Bar chart",
							objectives: "so sánh",
							materials: "",
							kind: "lesson",
							status: "current",
						},
					],
				},
			],
		},
	],
	enrollments: [
		{
			id: "en-1",
			classId: "cl-1",
			studentId: "st-1",
			status: "active",
			createdAt: "2026-08-18T01:00:00.000Z",
		},
	],
	assignments: [
		{
			id: "as-1",
			studentId: "st-1",
			title: "Essay 1 — Education",
			type: "Writing Task 2",
			due: "20/08",
			status: "graded",
			scores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6 },
		},
		{
			id: "as-2",
			studentId: "st-2",
			title: "Describe a map",
			type: "Writing Task 1",
			due: "25/08",
			status: "late",
			scores: null,
		},
	],
	packages: [
		{
			id: "pk-old",
			enrollmentId: "en-0",
			classId: "cl-0",
			studentId: "st-1",
			total: 6,
			price: 300000,
			mode: "Offline",
			start: "01/07",
			expiry: "",
			status: "inactive",
			createdAt: "2026-07-01T00:00:00.000Z",
		},
		{
			id: "pk-new",
			enrollmentId: "en-1",
			classId: "cl-1",
			studentId: "st-1",
			total: 12,
			price: 450000,
			mode: "Online",
			start: "01/08",
			expiry: "15/11",
			status: "active",
			createdAt: "2026-08-01T00:00:00.000Z",
		},
	],
	lessons: [],
	invoices: [
		{
			id: "inv-1",
			studentId: "st-1",
			due: "2026-08-19",
			note: "",
			enrollmentId: "enr-1",
			amount: 400000,
			paidAmount: 0,
			status: "overdue",
			date: "19/08",
			type: "Gói buổi",
			method: "—",
			createdAt: "2026-08-01T00:00:00.000Z",
		},
	],
	reports: [
		{
			id: "report-1",
			studentId: "st-1",
			period: "19–25/08",
			sessions: 2,
			status: "sent",
			sent: "25/08 20:00",
			read: "",
		},
	],
	notifs: [
		{
			id: "notif-1",
			text: "Bài đã được chấm",
			time: "25/08 20:01",
			channel: "App",
			dot: "accent",
		},
	],
	commentBank: [
		{ id: "comment-1", tag: "chung", text: "Cần cải thiện coherence" },
	],
};

describe("mapKernelSnapshot", () => {
	const slice = mapKernelSnapshot(snapshot);

	test("projects students, classes and syllabi exactly like their repos", () => {
		// One projection per collection: the store and the repo hooks can never
		// disagree about a student's package or a class roster.
		expect(slice.students).toEqual(mapStudents(snapshot));
		expect(slice.classes).toEqual(mapClasses(snapshot));
		expect(slice.syllabi).toEqual(mapSyllabi(snapshot));
	});

	test("student pkg comes from the newest ACTIVE package only", () => {
		const s1 = slice.students.find((s) => s.id === "st-1");
		expect(s1?.pkg).toMatchObject({
			total: 12,
			done: 0,
			remaining: 12,
			price: 450000,
			mode: "Online",
			start: "01/08",
			expiry: "15/11",
		});
	});

	test("classless student maps to the zero package, not undefined", () => {
		const s2 = slice.students.find((s) => s.id === "st-2");
		expect(s2?.pkg).toEqual({
			total: 0,
			done: 0,
			remaining: 0,
			price: 0,
			mode: "Online",
			start: "",
			expiry: "",
		});
	});

	test("class studentIds derive from enrollments, never stored", () => {
		expect(slice.classes[0].studentIds).toEqual(["st-1"]);
	});

	test("class keeps its display fields; sessionsDone derives (stored 3, 0 completed lessons → 0)", () => {
		expect(slice.classes[0]).toMatchObject({
			id: "cl-1",
			syllabusId: "sy-1",
			sessionsDone: 0,
			notes: "ghi chú",
		});
	});

	test("syllabus totalLessons recomputes from the tree, ignoring the stored value", () => {
		expect(slice.syllabi[0].totalLessons).toBe(2);
	});

	test("module description '' maps to undefined like the seed shape", () => {
		expect(slice.syllabi[0].modules[0].description).toBeUndefined();
	});

	test("empty objectives/materials map to '—' like the reducer did", () => {
		const lessons = slice.syllabi[0].modules[0].lessons;
		expect(lessons[0].objectives).toBe("—");
		expect(lessons[1].materials).toBe("—");
	});

	test("avatar derives from initials", () => {
		expect(slice.students[0].avatar).toBe("MA");
	});

	test("invoice DTO maps studentId to the shared display sid", () => {
		expect(slice.invoices).toEqual([
			{
				id: "inv-1",
				sid: "st-1",
				eid: "enr-1",
				amount: 400000,
				paidAmount: 0,
				status: "overdue",
				date: "19/08",
				type: "Gói buổi",
				method: "—",
				due: "2026-08-19",
				note: "",
				createdAt: Date.parse("2026-08-01T00:00:00.000Z"),
			},
		]);
	});

	test("assignments ride the snapshot into the slice with sid filled", () => {
		expect(slice.assignments).toHaveLength(2);
		expect(slice.assignments[0]).toMatchObject({
			id: "as-1",
			sid: "st-1",
			status: "graded",
			scores: { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6 },
		});
		expect(slice.assignments[1]).toMatchObject({
			id: "as-2",
			sid: "st-2",
			status: "late",
			scores: null,
		});
	});

	test("reporting collections ride the snapshot with display mappings", () => {
		expect(slice.reports).toEqual([
			{
				id: "report-1",
				sid: "st-1",
				period: "19–25/08",
				sessions: 2,
				status: "sent",
				sent: "25/08 20:00",
				read: "",
			},
		]);
		expect(slice.notifs).toEqual(snapshot.notifs);
		expect(slice.commentBank).toEqual(snapshot.commentBank);
	});

	test("enrollments ride the snapshot for the invoice enrollment picker (#61)", () => {
		// Issue #61: AddInvoiceModal needs (classId, studentId) pairs to
		// label "student · class" options and to POST the enrollmentId.
		expect(slice.enrollments).toEqual(snapshot.enrollments);
		expect(slice.enrollments[0]).toMatchObject({
			id: "en-1",
			classId: "cl-1",
			studentId: "st-1",
		});
	});
});

describe("kernelCommand", () => {
	test("enroll-student maps to the class enroll endpoint (#122 / #251)", () => {
		const req = kernelCommand({
			type: "enroll-student",
			classId: "cl-1",
			studentId: "st-9",
		});
		expect(req.path).toBe("/api/classes/cl-1/enroll");
		expect(req.body).toEqual({
			studentId: "st-9",
		});
	});

	test("enroll-student forwards activateNow when specified (#508)", () => {
		const req = kernelCommand({
			type: "enroll-student",
			classId: "cl-1",
			studentId: "st-9",
			activateNow: true,
		});
		expect(req.path).toBe("/api/classes/cl-1/enroll");
		expect(req.body).toEqual({
			studentId: "st-9",
			activateNow: true,
		});
	});

	test("add-student maps to POST /api/students (#508)", () => {
		const req = kernelCommand({
			type: "add-student",
			payload: {
				name: "Lê Minh",
				phone: "0901234567",
				email: "minh@test.local",
				parentName: "",
				parentPhone: "",
				classId: "cl-1",
				activateNow: true,
			},
		});
		expect(req.path).toBe("/api/students");
		expect(req.body).toEqual({
			name: "Lê Minh",
			phone: "0901234567",
			email: "minh@test.local",
			parentName: "",
			parentPhone: "",
			classId: "cl-1",
			activateNow: true,
		});
	});

	test("add-invoice posts the invoice-create contract body (#61)", () => {
		const req = kernelCommand({
			type: "add-invoice",
			payload: {
				enrollmentId: "en-1",
				amount: 400000,
				due: "2026-09-15",
				note: "Tháng 9",
			},
		});
		expect(req.path).toBe("/api/invoices");
		expect(req.body).toEqual({
			enrollmentId: "en-1",
			amount: 400000,
			due: "2026-09-15",
			note: "Tháng 9",
		});
	});

	test("add-invoice always carries note, defaulting to empty string", () => {
		const req = kernelCommand({
			type: "add-invoice",
			payload: {
				enrollmentId: "en-1",
				amount: 1,
				due: "2026-09-15",
			},
		});
		expect(req.body).toEqual({
			enrollmentId: "en-1",
			amount: 1,
			due: "2026-09-15",
			note: "",
		});
	});

	test("add-class posts the payload as-is", () => {
		const req = kernelCommand({
			type: "add-class",
			payload: {
				name: "L",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				mode: "Online",
				templateId: "",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 12,
				startDate: "",
			},
		});
		expect(req.path).toBe("/api/classes");
		// Wire shape lock: enum id (not the display label) and numeric days.
		expect(req.body).toMatchObject({ type: "ielts" });
		const body = req.body as { schedule: { days: number[] } };
		expect(typeof body.schedule.days[0]).toBe("number");
	});

	test("add-class forwards tuitionFee in body", () => {
		const reqWithFee = kernelCommand({
			type: "add-class",
			payload: {
				name: "IELTS Fee",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				mode: "Online",
				templateId: "",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 12,
				startDate: "",
				tuitionFee: 5_000_000,
			},
		});
		expect(reqWithFee.body).toMatchObject({ tuitionFee: 5_000_000 });

		const reqWithoutFee = kernelCommand({
			type: "add-class",
			payload: {
				name: "IELTS No Fee",
				type: "ielts",
				level: "Band 7.0",
				skills: ["Writing"],
				mode: "Online",
				templateId: "",
				schedule: { days: [1, 3], start: "19:00", end: "20:30" },
				sessionsTotal: 12,
				startDate: "",
			},
		});
		expect(reqWithoutFee.body).toMatchObject({ tuitionFee: null });
	});

	test("add-syllabus drops the client id", () => {
		const req = kernelCommand({
			type: "add-syllabus",
			payload: {
				id: "sy-client",
				name: "S",
				type: "ielts",
				level: "",
				skills: ["Writing"],
				description: "",
				totalLessons: 10,
			},
		});
		expect(req.path).toBe("/api/syllabus-templates");
		expect(req.body).not.toHaveProperty("id");
	});

	test("add-syllabus passes modules through to the create body", () => {
		const modules = [{ title: "M", description: "", lessons: [] }];
		const req = kernelCommand({
			type: "add-syllabus",
			payload: {
				id: "sy-client",
				name: "S",
				type: "ielts",
				level: "",
				skills: ["Writing"],
				description: "",
				totalLessons: 3,
				modules,
			},
		});
		expect((req.body as { modules?: unknown }).modules).toEqual(modules);
	});

	test("add-syllabus omits modules when not provided", () => {
		const req = kernelCommand({
			type: "add-syllabus",
			payload: {
				id: "sy-client",
				name: "S",
				type: "ielts",
				level: "",
				skills: ["Writing"],
				description: "",
				totalLessons: 10,
			},
		});
		expect((req.body as { modules?: unknown }).modules).toBeUndefined();
	});

	test("nested module and lesson routes embed parent ids in the path", () => {
		expect(
			kernelCommand({
				type: "edit-module",
				target: { kind: "template", syllabusId: "sy" },
				moduleId: "m",
				payload: { title: "T", description: "" },
			}).path,
		).toBe("/api/syllabus-templates/sy/modules/m");
		expect(
			kernelCommand({
				type: "add-lesson",
				target: { kind: "template", syllabusId: "sy" },
				moduleId: "m",
				payload: {
					title: "T",
					objectives: "",
					materials: "",
					status: "upcoming",
				},
			}).path,
		).toBe("/api/syllabus-templates/sy/modules/m/lessons");
		expect(
			kernelCommand({
				type: "edit-lesson",
				target: { kind: "template", syllabusId: "sy" },
				moduleId: "m",
				lessonId: "l",
				payload: { title: "T", objectives: "", materials: "", status: "done" },
			}).path,
		).toBe("/api/syllabus-templates/sy/modules/m/lessons/l");
	});

	test("delete and reorder map to verb-sub-path POSTs with canonical bodies", () => {
		const deletedModule = kernelCommand({
			type: "delete-module",
			target: { kind: "template", syllabusId: "sy" },
			moduleId: "m",
		});
		expect(deletedModule.path).toBe(
			"/api/syllabus-templates/sy/modules/m/remove",
		);
		expect(deletedModule.body).toEqual({});
		const deletedLesson = kernelCommand({
			type: "delete-lesson",
			target: { kind: "template", syllabusId: "sy" },
			moduleId: "m",
			lessonId: "l",
		});
		expect(deletedLesson.path).toBe(
			"/api/syllabus-templates/sy/modules/m/lessons/l/remove",
		);
		const reorderedModules = kernelCommand({
			type: "reorder-modules",
			target: { kind: "template", syllabusId: "sy" },
			moduleIds: ["m2", "m1"],
		});
		expect(reorderedModules.path).toBe(
			"/api/syllabus-templates/sy/modules/reorder",
		);
		expect(reorderModulesSchema.safeParse(reorderedModules.body).success).toBe(
			true,
		);
		const reorderedLessons = kernelCommand({
			type: "reorder-lessons",
			target: { kind: "template", syllabusId: "sy" },
			moduleId: "m",
			lessonIds: ["l2", "l1"],
		});
		expect(reorderedLessons.path).toBe(
			"/api/syllabus-templates/sy/modules/m/lessons/reorder",
		);
		expect(reorderLessonsSchema.safeParse(reorderedLessons.body).success).toBe(
			true,
		);
	});

	test("import-syllabus, sync-curriculum, remove-curriculum and update-class-notes target the class subpath", () => {
		const imported = kernelCommand({
			type: "import-curriculum",
			classId: "c1",
			templateId: "tpl1",
		});
		expect(imported.path).toBe("/api/classes/c1/curriculum/import");
		expect(imported.body).toEqual({ templateId: "tpl1" });
		expect(importSyllabusSchema.safeParse(imported.body).success).toBe(true);

		const overwriteImported = kernelCommand({
			type: "import-curriculum",
			classId: "cl/special",
			templateId: "tpl1",
			overwriteManualSessions: true,
			overwriteHash: "hash-abc",
		});
		expect(overwriteImported.path).toBe(
			"/api/classes/cl%2Fspecial/curriculum/import",
		);
		expect(overwriteImported.body).toEqual({
			templateId: "tpl1",
			overwriteManualSessions: true,
			overwriteHash: "hash-abc",
		});
		expect(importSyllabusSchema.safeParse(overwriteImported.body).success).toBe(
			true,
		);
		const syncedLinked = kernelCommand({
			type: "sync-curriculum",
			classId: "c1",
		});
		expect(syncedLinked.path).toBe("/api/classes/c1/curriculum/sync");
		expect(syncedLinked.body).toEqual({});
		expect(syncCurriculumSchema.safeParse(syncedLinked.body).success).toBe(
			true,
		);
		const syncedReplacement = kernelCommand({
			type: "sync-curriculum",
			classId: "c1",
			templateId: "tpl2",
		});
		expect(syncedReplacement.path).toBe("/api/classes/c1/curriculum/sync");
		expect(syncedReplacement.body).toEqual({ templateId: "tpl2" });
		expect(syncCurriculumSchema.safeParse(syncedReplacement.body).success).toBe(
			true,
		);
		const hash64 = "a".repeat(64);
		const syncedWithSessions = kernelCommand({
			type: "sync-curriculum",
			classId: "cl/1",
			templateId: "tpl2",
			syncSessions: true,
			markPastCompleted: false,
			syncHash: hash64,
		});
		expect(syncedWithSessions.path).toBe("/api/classes/cl%2F1/curriculum/sync");
		expect(syncedWithSessions.body).toEqual({
			templateId: "tpl2",
			syncSessions: true,
			markPastCompleted: false,
			syncHash: hash64,
		});
		expect(
			syncCurriculumSchema.safeParse(syncedWithSessions.body).success,
		).toBe(true);
		const syncedFalse = kernelCommand({
			type: "sync-curriculum",
			classId: "c1",
			syncSessions: false,
			markPastCompleted: true,
			syncHash: hash64,
		});
		expect(syncedFalse.body).toEqual({});
		const appliedClassSessions = kernelCommand({
			type: "sync-class-sessions",
			classId: "cl/special",
			markPastCompleted: true,
			syncHash: hash64,
		});
		expect(appliedClassSessions.path).toBe(
			"/api/classes/cl%2Fspecial/curriculum/sync-sessions",
		);
		expect(appliedClassSessions.body).toEqual({
			mode: "apply",
			source: "class-copy",
			markPastCompleted: true,
			syncHash: hash64,
		});
		expect(
			syncClassSessionsSchema.safeParse(appliedClassSessions.body).success,
		).toBe(true);
		const removed = kernelCommand({ type: "remove-curriculum", classId: "c1" });
		expect(removed.path).toBe("/api/classes/c1/curriculum/remove");
		expect(removed.body).toEqual({});
		expect(
			kernelCommand({ type: "update-class-notes", classId: "c1", notes: "n" })
				.path,
		).toBe("/api/classes/c1/notes");
	});

	test("postKernelCommand preserves structured curriculum conflict metadata on HttpError", async () => {
		const realFetch = globalThis.fetch;
		globalThis.fetch = vi.fn(async () => {
			return new Response(
				JSON.stringify({
					error: "Lớp đã có buổi học thủ công trùng ngày.",
					reason: "has-manual-sessions",
					code: "MANUAL_SESSIONS_EXIST",
					conflictingDates: ["2026-11-10", 42],
					otherManualDates: ["2026-11-11"],
					manualSessionCount: 2,
					overwriteHash: "hash-xyz",
					completedDates: ["2026-11-05"],
					blockingDates: ["2027-01-12"],
					protectedCount: 3,
					targetLessonCount: 2,
					settledCount: 2,
					pastUnmarkedCount: 1,
				}),
				{
					status: 409,
					headers: { "content-type": "application/json" },
				},
			);
		}) as typeof fetch;
		try {
			await expect(
				postKernelCommand("http://localhost:8000", {
					type: "import-curriculum",
					classId: "c1",
					templateId: "tpl1",
				}),
			).rejects.toSatisfy((err: unknown) => {
				expect(err).toBeInstanceOf(HttpError);
				const httpErr = err as HttpError;
				expect(httpErr.status).toBe(409);
				expect(httpErr.code).toBe("MANUAL_SESSIONS_EXIST");
				expect(httpErr.conflictingDates).toEqual(["2026-11-10"]);
				expect(httpErr.otherManualDates).toEqual(["2026-11-11"]);
				expect(httpErr.manualSessionCount).toBe(2);
				expect(httpErr.overwriteHash).toBe("hash-xyz");
				expect(httpErr.completedDates).toEqual(["2026-11-05"]);
				expect(httpErr.blockingDates).toEqual(["2027-01-12"]);
				expect(httpErr.protectedCount).toBe(3);
				expect(httpErr.targetLessonCount).toBe(2);
				expect(httpErr.settledCount).toBe(2);
				expect(httpErr.pastUnmarkedCount).toBe(1);
				return true;
			});
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("update-class-tuition-fee targets class subresource with single-field body", () => {
		const cmd = kernelCommand({
			type: "update-class-tuition-fee",
			payload: { classId: "c1", tuitionFee: 6_000_000 },
		});
		expect(cmd.path).toBe("/api/classes/c1/tuition-fee");
		expect(cmd.body).toEqual({ tuitionFee: 6_000_000 });
	});

	test("update-class emits PATCH /api/classes/:id matching classUpdateSchema (#693)", async () => {
		const cmd = kernelCommand({
			type: "update-class",
			classId: "cl/special",
			payload: {
				name: "IELTS 6.5",
				type: "ielts",
				level: "Band 6.5",
				skills: ["Writing", "Speaking"],
				mode: "Online",
				tuitionFee: null,
				schedule: { days: [0, 2], start: "19:00", end: "20:30" },
				startDate: "2026-12-01",
				sessionsTotal: 16,
			},
		});
		expect(cmd.method).toBe("PATCH");
		expect(cmd.path).toBe("/api/classes/cl%2Fspecial");
		expect(classUpdateSchema.safeParse(cmd.body).success).toBe(true);

		const realFetch = globalThis.fetch;
		const calls: Array<{ url: string; method?: string; body?: string }> = [];
		globalThis.fetch = vi.fn(async (input, init) => {
			calls.push({
				url: String(input),
				method: init?.method,
				body: typeof init?.body === "string" ? init.body : undefined,
			});
			return new Response(JSON.stringify({ ok: true }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		}) as typeof fetch;
		try {
			await postKernelCommand("http://localhost:8000", {
				type: "update-class",
				classId: "c1",
				payload: {
					name: "Giao tiếp A2",
					type: "communication",
					level: "",
					skills: [],
					mode: "Offline",
				},
			});
			expect(calls).toHaveLength(1);
			expect(calls[0].url).toBe("http://localhost:8000/api/classes/c1");
			expect(calls[0].method).toBe("PATCH");
			const sent = JSON.parse(calls[0].body ?? "{}");
			expect(sent).toEqual({
				name: "Giao tiếp A2",
				type: "communication",
				level: "",
				skills: [],
				mode: "Offline",
			});
			expect(classUpdateSchema.safeParse(sent).success).toBe(true);
		} finally {
			globalThis.fetch = realFetch;
		}
	});

	test("check-in and cancel-lesson ride the bus with an exactly-empty body", () => {
		const checkIn = kernelCommand({ type: "check-in", lessonId: "l1" });
		expect(checkIn.path).toBe("/api/lessons/l1/check-in");
		expect(checkIn.body).toEqual({});
		expect(JSON.stringify(checkIn.body)).toBe("{}");

		const cancel = kernelCommand({ type: "cancel-lesson", lessonId: "l1" });
		expect(cancel.path).toBe("/api/lessons/l1/cancel");
		expect(cancel.body).toEqual({});
	});

	test("lesson-edit maps to the full-replace edit endpoint with all five fields", () => {
		const req = kernelCommand({
			type: "lesson-edit",
			lessonId: "l1",
			payload: { day: 3, time: "19:00", dur: 90, topic: "T", zoom: "" },
		});
		expect(req.path).toBe("/api/lessons/l1/edit");
		// The API is full-replace: a missing key would wipe that field.
		expect(req.body).toEqual({
			day: 3,
			time: "19:00",
			dur: 90,
			topic: "T",
			zoom: "",
		});
	});

	test("persistent store actions, including mark-paid, map to kernel requests", () => {
		const markPaid = {
			type: "mark-invoice-paid",
			invoiceId: "i",
			method: "CK",
		} as const satisfies Parameters<typeof kernelCommand>[0];
		expect(kernelCommand(markPaid)).toEqual({
			path: "/api/invoices/i/mark-paid",
			body: { method: "CK" },
		});
	});

	test("grade-assignment posts scores to the assignment grade endpoint", () => {
		const scores = { task: 6.5, coherence: 7, lexical: 6.5, grammar: 6 };
		const req = kernelCommand({
			type: "grade-assignment",
			assignmentId: "as-1",
			scores,
		});
		expect(req.path).toBe("/api/assignments/as-1/grade");
		expect(req.body).toEqual({ scores });
	});

	test("add-comment-bank carries a stable operation id through the kernel write", () => {
		const action = {
			type: "add-comment-bank",
			text: "Nhận xét",
			operationId: "11111111-1111-4111-8111-111111111111",
		} as const;
		expect(kernelCommand(action)).toEqual({
			path: "/api/comment-bank",
			body: {
				text: "Nhận xét",
				operationId: "11111111-1111-4111-8111-111111111111",
			},
		});
	});

	test("move-vocab-decks-group posts deckIds and nullable groupId to move-group endpoint", () => {
		expect(
			kernelCommand({
				type: "move-vocab-decks-group",
				payload: { deckIds: ["d-1", "d-2"], groupId: "grp-1" },
			}),
		).toEqual({
			path: "/api/kernel/vocab/decks/move-group",
			body: { deckIds: ["d-1", "d-2"], groupId: "grp-1" },
		});

		expect(
			kernelCommand({
				type: "move-vocab-decks-group",
				payload: { deckIds: ["d-1"], groupId: null },
			}),
		).toEqual({
			path: "/api/kernel/vocab/decks/move-group",
			body: { deckIds: ["d-1"], groupId: null },
		});
	});

	test("delete-vocab-decks-bulk posts deckIds to delete-bulk endpoint", () => {
		expect(
			kernelCommand({
				type: "delete-vocab-decks-bulk",
				payload: { deckIds: ["d-1", "d-2"] },
			}),
		).toEqual({
			path: "/api/kernel/vocab/decks/delete-bulk",
			body: { deckIds: ["d-1", "d-2"] },
		});
	});
});

describe("classifyWriteFailure", () => {
	test("4xx responses are definite failures — the server did not commit", () => {
		for (const status of [400, 401, 403, 404, 409, 422]) {
			expect(
				classifyWriteFailure(new HttpError(status, "POST /api/x failed: ")),
			).toEqual({
				kind: "definite-failure",
				status,
			});
		}
	});

	test("5xx, 408 and 429 are outcome-unknown — a committed write can lose its response", () => {
		for (const status of [500, 502, 503, 504, 408, 429]) {
			expect(
				classifyWriteFailure(new HttpError(status, "POST /api/x failed: ")),
			).toEqual({
				kind: "outcome-unknown",
			});
		}
	});

	test("the maintenance 503 is a definite failure — the API refused before writing", () => {
		expect(
			classifyWriteFailure(
				new HttpError(503, "POST /api/x failed: ", { code: "MAINTENANCE" }),
			),
		).toEqual({ kind: "definite-failure", status: 503 });
	});

	test("non-HTTP errors (fetch rejection, AbortSignal timeout) are outcome-unknown", () => {
		expect(classifyWriteFailure(new Error("offline"))).toEqual({
			kind: "outcome-unknown",
		});
		expect(classifyWriteFailure(new TypeError("fetch failed"))).toEqual({
			kind: "outcome-unknown",
		});
	});
});

describe("createKernelCommandBus", () => {
	function deferred<T>() {
		let resolve!: (value: T) => void;
		let reject!: (reason?: unknown) => void;
		const promise = new Promise<T>((res, rej) => {
			resolve = res;
			reject = rej;
		});
		return { promise, resolve, reject };
	}

	async function flush() {
		for (let i = 0; i < 10; i++) {
			await Promise.resolve();
		}
	}

	/**
	 * Observation mechanism: every `deps.refetch()` call pushes one deferred
	 * onto `pendingRefetches`; the array index is the call order. Resolving/
	 * rejecting a deferred drives the bus step by step. Which snapshot the
	 * cache ends up with is asserted by the real-QueryClient integration
	 * tests (see "bus 4-state through a real QueryClient").
	 */
	function makeHarness() {
		const postCalls: string[] = [];
		const refetchCalls: number[] = [];
		const authLostCalls: number[] = [];
		const pendingPosts: Array<
			ReturnType<typeof deferred<KernelWriteEnvelope>>
		> = [];
		const pendingRefetches: Array<ReturnType<typeof deferred<void>>> = [];
		const bus = createKernelCommandBus({
			postCommand: (action) => {
				postCalls.push(action.type);
				const d = deferred<KernelWriteEnvelope>();
				pendingPosts.push(d);
				return d.promise;
			},
			refetch: () => {
				refetchCalls.push(refetchCalls.length);
				const d = deferred<void>();
				pendingRefetches.push(d);
				return d.promise;
			},
			onAuthLost: () => authLostCalls.push(authLostCalls.length),
		});
		return {
			bus,
			postCalls,
			refetchCalls,
			authLostCalls,
			pendingPosts,
			pendingRefetches,
		};
	}

	const action = (i: number) =>
		({ type: "update-class-notes", classId: `c${i}`, notes: "n" }) as const;

	test("writes serialize: a second POST waits for the first write's refetch to settle", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		const p2 = t.bus.run(action(2));
		expect(t.postCalls).toEqual(["update-class-notes"]); // second not started

		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush(); // let the bus advance to the refetch
		expect(t.pendingRefetches).toHaveLength(1);
		t.pendingRefetches[0].resolve();
		expect(await p1).toEqual({ kind: "refreshed", id: "id-1" });
		await flush(); // second queued write now starts its POST

		t.pendingPosts[1].resolve({ id: "id-2" });
		await flush();
		t.pendingRefetches[1].resolve();
		expect(await p2).toEqual({ kind: "refreshed", id: "id-2" });
		expect(t.postCalls).toEqual(["update-class-notes", "update-class-notes"]);
		// Refetch order proves serialization: write 1's refresh, then write 2's.
		expect(t.refetchCalls).toHaveLength(2);
	});

	test("4xx write failure resolves definite-failure and does not block the queue", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		const p2 = t.bus.run(action(2));

		const httpError = new HttpError(409, "POST failed: 409");
		t.pendingPosts[0].reject(httpError);
		expect(await p1).toEqual({
			kind: "definite-failure",
			status: 409,
			error: httpError,
		});
		expect(t.refetchCalls).toHaveLength(0); // nothing to refresh on 4xx
		await flush(); // queued second write now starts its POST

		t.pendingPosts[1].resolve({ id: "id-2" });
		await flush();
		t.pendingRefetches[0].resolve();
		expect(await p2).toEqual({ kind: "refreshed", id: "id-2" });
	});

	test("transport loss resolves outcome-unknown — replay could duplicate a create", async () => {
		const t = makeHarness();
		const p = t.bus.run(action(1));
		t.pendingPosts[0].reject(new TypeError("fetch failed"));
		const result = await p;
		expect(result.kind).toBe("outcome-unknown");
		expect(t.refetchCalls).toHaveLength(0);
	});

	test("5xx response resolves outcome-unknown — edge 502/504 can follow a committed write", async () => {
		const t = makeHarness();
		const p = t.bus.run(action(1));
		t.pendingPosts[0].reject(new HttpError(504, "POST failed: 504"));
		const result = await p;
		expect(result.kind).toBe("outcome-unknown");
	});

	test("refresh failure resolves committed (id is metadata, not the success signal)", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();

		t.pendingRefetches[0].reject(new Error("flaky"));
		await flush(); // bus advances to the retry refetch
		t.pendingRefetches[1].reject(new Error("flaky again"));
		expect(await p1).toEqual({ kind: "committed", id: "id-1" });
		expect(t.refetchCalls).toHaveLength(2);
	});

	test("refresh succeeds on the retry and resolves refreshed with the id", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();

		t.pendingRefetches[0].reject(new Error("flaky"));
		await flush();
		t.pendingRefetches[1].resolve();
		expect(await p1).toEqual({ kind: "refreshed", id: "id-1" });
	});

	test("comment POST acknowledgement survives refresh failure as committed without replaying", async () => {
		const t = makeHarness();
		const p = t.bus.run({
			type: "add-comment-bank",
			text: "Nhận xét",
			operationId: "11111111-1111-4111-8111-111111111111",
		});
		t.pendingPosts[0].resolve({ id: "comment-1" });
		await flush();
		t.pendingRefetches[0].reject(new Error("offline"));
		await flush();
		t.pendingRefetches[1].reject(new Error("still offline"));
		// The 2xx acknowledgement is the durable commit boundary for every
		// action now — the caller sees `committed` and keeps the operationId
		// stable instead of replaying the write.
		expect(await p).toEqual({ kind: "committed", id: "comment-1" });
		expect(t.postCalls).toEqual(["add-comment-bank"]);
	});

	test("an identical action dispatched while pending shares the in-flight result (no duplicate POST)", async () => {
		const t = makeHarness();
		const first = t.bus.run(action(1));
		const second = t.bus.run(action(1)); // same payload — double click
		expect(t.postCalls).toEqual(["update-class-notes"]);

		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();
		t.pendingRefetches[0].resolve();
		expect(await first).toEqual({ kind: "refreshed", id: "id-1" });
		expect(await second).toEqual({ kind: "refreshed", id: "id-1" });
		expect(t.postCalls).toEqual(["update-class-notes"]); // still one POST
	});

	test("a new identical action after the previous one settled POSTs again", async () => {
		const t = makeHarness();
		const first = t.bus.run(action(1));
		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();
		t.pendingRefetches[0].resolve();
		await first;

		const second = t.bus.run(action(1));
		await flush();
		expect(t.postCalls).toEqual(["update-class-notes", "update-class-notes"]);
		t.pendingPosts[1].resolve({ id: "id-2" });
		await flush();
		t.pendingRefetches[1].resolve();
		expect(await second).toEqual({ kind: "refreshed", id: "id-2" });
	});

	test("bus.refresh() refetches and resolves true", async () => {
		const t = makeHarness();
		const applied = t.bus.refresh();
		t.pendingRefetches[0].resolve();
		expect(await applied).toBe(true);
	});

	test("bus.refresh() resolves false when the snapshot is unreachable", async () => {
		const t = makeHarness();
		const applied = t.bus.refresh();
		t.pendingRefetches[0].reject(new Error("offline"));
		expect(await applied).toBe(false);
	});

	test("bus.refresh() fires onAuthLost when the session died mid-reconcile", async () => {
		const t = makeHarness();
		const applied = t.bus.refresh();
		t.pendingRefetches[0].reject(
			new HttpError(401, "GET /api/kernel failed: 401"),
		);
		expect(await applied).toBe(false);
		expect(t.authLostCalls).toHaveLength(1);
	});

	test("bus.refresh() serializes behind an in-flight write so the write's refetch always lands first", async () => {
		const t = makeHarness();
		const write = t.bus.run(action(1));
		const reconcile = t.bus.refresh();
		expect(t.pendingRefetches).toHaveLength(0); // refresh waits for the write

		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();
		t.pendingRefetches[0].resolve(); // write's own refetch
		expect(await write).toEqual({ kind: "refreshed", id: "id-1" });

		await flush(); // reconcile refetch starts only now
		t.pendingRefetches[1].resolve();
		expect(await reconcile).toBe(true);
		// Refetch order proves the queue: the write's refresh before the
		// reconcile — the newest snapshot can never be overwritten stale.
		expect(t.refetchCalls).toHaveLength(2);
	});

	test("refresh 401 does not retry: resolves committed once and fires onAuthLost", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();

		t.pendingRefetches[0].reject(
			new HttpError(401, "GET /api/kernel failed: 401"),
		);
		// The write committed before the session died — committed, not failed.
		expect(await p1).toEqual({ kind: "committed", id: "id-1" });
		expect(t.refetchCalls).toHaveLength(1); // no second (pointless) attempt
		expect(t.authLostCalls).toHaveLength(1);
	});

	test("refresh 401 resolves committed with the acknowledged comment id", async () => {
		const t = makeHarness();
		const p = t.bus.run({
			type: "add-comment-bank",
			text: "Nhận xét",
			operationId: "11111111-1111-4111-8111-111111111111",
		});
		t.pendingPosts[0].resolve({ id: "comment-1" });
		await flush();
		t.pendingRefetches[0].reject(
			new HttpError(401, "GET /api/kernel failed: 401"),
		);
		expect(await p).toEqual({ kind: "committed", id: "comment-1" });
		expect(t.authLostCalls).toHaveLength(1);
	});

	test("write 401 is a definite failure that also fires onAuthLost", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		const unauthorized = new HttpError(401, "POST /api/classes failed: 401");
		t.pendingPosts[0].reject(unauthorized);
		expect(await p1).toEqual({
			kind: "definite-failure",
			status: 401,
			error: unauthorized,
		});
		expect(t.authLostCalls).toHaveLength(1);
	});

	test("non-401 refresh failures never fire onAuthLost", async () => {
		const t = makeHarness();
		const p1 = t.bus.run(action(1));
		t.pendingPosts[0].resolve({ id: "id-1" });
		await flush();
		t.pendingRefetches[0].reject(
			new HttpError(503, "GET /api/kernel failed: 503"),
		);
		await flush();
		t.pendingRefetches[1].reject(new Error("offline"));
		expect(await p1).toEqual({ kind: "committed", id: "id-1" });
		expect(t.authLostCalls).toHaveLength(0);
	});
});

/** JSON Response stub shared by the transport and real-QueryClient tests. */
function jsonResponse(status: number, body: unknown) {
	return new Response(JSON.stringify(body), {
		status,
		headers: { "content-type": "application/json" },
	});
}

describe("fetchKernelSnapshot transport", () => {
	const realFetch = globalThis.fetch;

	function mockFetch(impl: (url: string) => Promise<Response>) {
		globalThis.fetch = ((input: RequestInfo | URL) =>
			impl(String(input))) as typeof fetch;
	}

	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	test("200 with a valid snapshot resolves it unchanged", async () => {
		mockFetch(async () => jsonResponse(200, snapshot));
		await expect(fetchKernelSnapshot("http://api.local")).resolves.toEqual(
			snapshot,
		);
	});

	test("401/403/5xx throw HttpError carrying the status", async () => {
		for (const status of [401, 403, 500, 503]) {
			mockFetch(async () => jsonResponse(status, { error: "boom" }));
			const error = await fetchKernelSnapshot("http://api.local").catch(
				(e) => e,
			);
			expect(error, `status ${status}`).toBeInstanceOf(HttpError);
			expect((error as HttpError).status).toBe(status);
		}
	});

	test("200 with non-JSON body throws MalformedSnapshotError", async () => {
		mockFetch(
			async () =>
				new Response("<html>proxy error page</html>", {
					status: 200,
					headers: { "content-type": "text/html" },
				}),
		);
		await expect(
			fetchKernelSnapshot("http://api.local"),
		).rejects.toBeInstanceOf(MalformedSnapshotError);
	});

	test("200 with a wrong-shape body never becomes a workspace", async () => {
		const wrongShapes: unknown[] = [
			"just a string",
			{ students: [] }, // missing the other collections
			{ ...snapshot, students: "not-an-array" },
			[], // array body, not an object of collections
		];
		for (const body of wrongShapes) {
			mockFetch(async () => jsonResponse(200, body));
			await expect(
				fetchKernelSnapshot("http://api.local"),
				JSON.stringify(body).slice(0, 40),
			).rejects.toBeInstanceOf(MalformedSnapshotError);
		}
	});

	test("timeout rejection propagates so the classifier can map it", async () => {
		mockFetch(async () => {
			throw new DOMException("The operation timed out.", "TimeoutError");
		});
		await expect(fetchKernelSnapshot("http://api.local")).rejects.toMatchObject(
			{
				name: "TimeoutError",
			},
		);
	});

	test("network rejection propagates so the classifier can map it", async () => {
		mockFetch(async () => {
			throw new TypeError("fetch failed");
		});
		await expect(
			fetchKernelSnapshot("http://api.local"),
		).rejects.toBeInstanceOf(TypeError);
	});
});

describe("fetchKernelSnapshot abort composition (queryFn signal)", () => {
	const realFetch = globalThis.fetch;
	const realAny = AbortSignal.any;
	const realTimeout = AbortSignal.timeout;

	afterEach(() => {
		globalThis.fetch = realFetch;
		(AbortSignal as { any?: unknown }).any = realAny;
		(AbortSignal as { timeout?: unknown }).timeout = realTimeout;
	});

	/** A fetch that never settles on its own — only the abort signal speaks. */
	function abortOnlyFetch() {
		globalThis.fetch = ((_input: RequestInfo | URL, init?: RequestInit) =>
			new Promise<Response>((_resolve, reject) => {
				init?.signal?.addEventListener("abort", () => {
					// Propagate the REAL abort reason — never a hardcoded error.
					reject(init.signal?.reason);
				});
			})) as typeof fetch;
	}

	test("timeout fires through the composed signal and rejects with TimeoutError", async () => {
		abortOnlyFetch();
		const error = await fetchKernelSnapshot(
			"http://api.local",
			AbortSignal.timeout(50),
		).catch((e: unknown) => e);
		expect((error as Error).name).toBe("TimeoutError");
	});

	test("an external abort wins over the timeout and rejects with AbortError", async () => {
		abortOnlyFetch();
		const controller = new AbortController();
		setTimeout(() => controller.abort(), 10);
		const error = await fetchKernelSnapshot(
			"http://api.local",
			controller.signal,
		).catch((e: unknown) => e);
		expect((error as Error).name).toBe("AbortError");
	});

	test("without AbortSignal.any the timeout-only fallback still aborts (Safari <17.4)", async () => {
		(AbortSignal as { any?: unknown }).any = undefined;
		// The internal 15s guard is stubbed to 50ms so the fallback branch is
		// observable without waiting the real timeout out.
		(AbortSignal as { timeout?: unknown }).timeout = () =>
			realTimeout.call(AbortSignal, 50);
		abortOnlyFetch();
		const controller = new AbortController(); // passed but never composed
		const error = await fetchKernelSnapshot(
			"http://api.local",
			controller.signal,
		).catch((e: unknown) => e);
		expect((error as Error).name).toBe("TimeoutError");
	});
});

describe("bus 4-state through a real QueryClient", () => {
	const realFetch = globalThis.fetch;
	const baseUrl = "http://api.local";
	const action = {
		type: "update-class-notes",
		classId: "c1",
		notes: "n",
	} as const;

	/** POST → created id; GET /api/kernel → swappable response. */
	function mockApi(post: () => Response, get: () => Response) {
		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			if (init?.method === "POST") return Promise.resolve(post());
			if (String(input).endsWith("/api/kernel")) return Promise.resolve(get());
			return Promise.resolve(new Response(null, { status: 404 }));
		}) as typeof fetch;
	}

	afterEach(() => {
		globalThis.fetch = realFetch;
	});

	function makeBus() {
		const queryClient = createKernelQueryClient();
		const bus = createKernelCommandBus({
			postCommand: (a) => postKernelCommand(baseUrl, a),
			refetch: () =>
				queryClient.refetchQueries(
					{ queryKey: kernelQueryKey, exact: true },
					{ throwOnError: true },
				),
			onAuthLost: () => {},
		});
		return { bus, queryClient };
	}

	test("POST ok + refetch ok → refreshed and the cache holds the fresh snapshot", async () => {
		mockApi(
			() => jsonResponse(200, { id: "id-1" }),
			() => jsonResponse(200, snapshot),
		);
		const { bus, queryClient } = makeBus();
		// Prime ['kernel'] the way the mounted DataProvider does.
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		expect(await bus.run(action)).toEqual({ kind: "refreshed", id: "id-1" });
		expect(queryClient.getQueryData(kernelQueryKey)).toEqual(snapshot);
	});

	test("POST ok + GET 5xx → committed; 2 GETs total (retry:false, no stacking)", async () => {
		let getCalls = 0;
		let getFails = false;
		mockApi(
			() => jsonResponse(200, { id: "id-1" }),
			() => {
				getCalls += 1;
				return getFails
					? jsonResponse(500, { error: "boom" })
					: jsonResponse(200, snapshot);
			},
		);
		const { bus, queryClient } = makeBus();
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		const primedSnapshot = queryClient.getQueryData(kernelQueryKey);
		getCalls = 0; // count only the post-write refresh attempts
		getFails = true; // the session's server breaks after the write ack

		expect(await bus.run(action)).toEqual({ kind: "committed", id: "id-1" });
		expect(getCalls).toBe(2); // exactly the bus's 2 refresh attempts
		// A failed refresh must not wipe the snapshot the workspace runs on.
		expect(queryClient.getQueryData(kernelQueryKey)).toEqual(primedSnapshot);
	});

	test("POST 4xx → definite-failure (the server did not commit)", async () => {
		mockApi(
			() => jsonResponse(404, { error: "nope" }),
			() => jsonResponse(200, snapshot),
		);
		const { bus, queryClient } = makeBus();
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		const result = await bus.run(action);
		expect(result.kind).toBe("definite-failure");
	});

	test("POST 409 CLASS_PAUSED → definite-failure preserves error code (#694)", async () => {
		mockApi(
			() =>
				jsonResponse(409, {
					error: "Lớp học đang tạm dừng.",
					code: "CLASS_PAUSED",
				}),
			() => jsonResponse(200, snapshot),
		);
		const { bus, queryClient } = makeBus();
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		const result = await bus.run(action);
		expect(result.kind).toBe("definite-failure");
		if (result.kind === "definite-failure") {
			expect(result.status).toBe(409);
			expect(result.code).toBe("CLASS_PAUSED");
			expect(result.reason).toBe("Lớp học đang tạm dừng.");
		}
	});

	test("POST 5xx → outcome-unknown (a committed write may have lost its ack)", async () => {
		mockApi(
			() => jsonResponse(504, { error: "edge" }),
			() => jsonResponse(200, snapshot),
		);
		const { bus, queryClient } = makeBus();
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		const result = await bus.run(action);
		expect(result.kind).toBe("outcome-unknown");
	});

	test("offline: the post-write refetch RUNS and fails — never a paused fake refreshed", async () => {
		const { onlineManager } = await import("@tanstack/react-query");
		let getCalls = 0;
		let getFails = false;
		mockApi(
			() => jsonResponse(200, { id: "id-1" }),
			() => {
				getCalls += 1;
				return getFails
					? jsonResponse(500, { error: "offline" })
					: jsonResponse(200, snapshot);
			},
		);
		const { bus, queryClient } = makeBus();
		await queryClient.prefetchQuery(kernelQueryOptions(baseUrl));
		getCalls = 0;
		getFails = true;
		// networkMode "offlineFirst": the refetch must execute (and fail)
		// instead of pausing — a paused refetchQueries would resolve without
		// fetching and the bus would report a fake "refreshed".
		onlineManager.setOnline(false);
		try {
			expect(await bus.run(action)).toEqual({ kind: "committed", id: "id-1" });
			expect(getCalls).toBe(2);
		} finally {
			onlineManager.setOnline(true);
		}
	});

	test("kernelCommand maps release-class-assignments and keeps which papers opened", async () => {
		const release = {
			type: "release-class-assignments" as const,
			classId: "cl-1",
			assignmentIds: ["ca-1", "ca-2"],
		};
		expect(kernelCommand(release)).toEqual({
			path: "/api/classes/cl-1/assignments/release",
			body: { assignmentIds: ["ca-1", "ca-2"] },
		});

		globalThis.fetch = ((input: RequestInfo | URL) =>
			Promise.resolve(
				String(input).endsWith("/api/classes/cl-1/assignments/release")
					? jsonResponse(200, {
							releasedIds: ["ca-1"],
							notifiedStudentCount: 3,
						})
					: jsonResponse(200, snapshot),
			)) as typeof fetch;
		const { bus } = makeBus();
		expect(await bus.run(release)).toMatchObject({
			kind: "refreshed",
			releasedIds: ["ca-1"],
			notifiedStudentCount: 3,
		});
	});

	test("kernelCommand maps recall-class-assignment to DELETE and parses deletedDraftCount", async () => {
		expect(
			kernelCommand({
				type: "recall-class-assignment",
				classId: "cl-1",
				assignmentId: "ca-1",
			}),
		).toEqual({
			path: "/api/classes/cl-1/assignments/ca-1",
			method: "DELETE",
			body: undefined,
		});

		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			if (
				init?.method === "DELETE" &&
				String(input).endsWith("/api/classes/cl-1/assignments/ca-1")
			) {
				return Promise.resolve(
					jsonResponse(200, { id: "ca-1", deletedDraftCount: 2 }),
				);
			}
			if (String(input).endsWith("/api/kernel")) {
				return Promise.resolve(jsonResponse(200, snapshot));
			}
			return Promise.resolve(new Response(null, { status: 404 }));
		}) as typeof fetch;
		const { bus } = makeBus();
		const res = await bus.run({
			type: "recall-class-assignment",
			classId: "cl-1",
			assignmentId: "ca-1",
		});
		expect(res).toMatchObject({
			kind: "refreshed",
			id: "ca-1",
			deletedDraftCount: 2,
		});
	});

	test("kernelCommand maps update-class-assignment-deadline to PATCH and preserves due, dueAt, changed, notifiedStudentCount", async () => {
		expect(
			kernelCommand({
				type: "update-class-assignment-deadline",
				classId: "cl-1",
				assignmentId: "ca-1",
				due: "2026-12-20",
				dueTime: "21:30",
				notifyStudents: false,
			}),
		).toEqual({
			path: "/api/classes/cl-1/assignments/ca-1",
			method: "PATCH",
			body: {
				due: "2026-12-20",
				dueTime: "21:30",
				notifyStudents: false,
			},
		});

		globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
			if (
				init?.method === "PATCH" &&
				String(input).endsWith("/api/classes/cl-1/assignments/ca-1")
			) {
				return Promise.resolve(
					jsonResponse(200, {
						id: "ca-1",
						classId: "cl-1",
						due: "2026-12-20",
						dueAt: "2026-12-20T14:30:00.000Z",
						previousDue: "2026-12-10",
						previousDueAt: "2026-12-10T16:59:00.000Z",
						changed: false,
						notifiedStudentCount: 0,
					}),
				);
			}
			if (String(input).endsWith("/api/kernel")) {
				return Promise.resolve(jsonResponse(200, snapshot));
			}
			return Promise.resolve(new Response(null, { status: 404 }));
		}) as typeof fetch;

		const { bus } = makeBus();
		const res = await bus.run({
			type: "update-class-assignment-deadline",
			classId: "cl-1",
			assignmentId: "ca-1",
			due: "2026-12-20",
			dueTime: "21:30",
		});
		expect(res).toMatchObject({
			kind: "refreshed",
			id: "ca-1",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:30:00.000Z",
			changed: false,
			notifiedStudentCount: 0,
		});
	});
});

describe("applyKernelWritePatch & SIDE_QUERY_EXEMPT_ACTION_TYPES", () => {
	const basePrompt = (
		id = "p-1",
		status: "draft" | "ready" = "ready",
	): KernelSnapshot["assignmentPrompts"][number] => ({
		id,
		task: "task2",
		genre: "",
		skill: "reading",
		part: "p1",
		type: "tfng",
		title: "Prompt 1",
		band: "7.0",
		level: "",
		source: "Cam 18",
		prompt: "",
		intro: "",
		passage: "<p>Passage</p>",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		audioUrl: "",
		hasAudio: false,
		imageUrl: "",
		questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
		optionBank: [],
		wordBank: [],
		note: "",
		status,
		writing: null,
		createdAt: "2026-12-17T00:00:00.000Z",
	});

	const basePatchSnapshot = (): KernelSnapshot => ({
		...snapshot,
		assignmentPrompts: [basePrompt("p-1", "ready"), basePrompt("p-2", "draft")],
		assignmentTests: [
			{
				id: "t-1",
				title: "Test 1",
				description: null,
				skill: "reading",
				timeLimitSeconds: 3600,
				collection: null,
				testGroup: null,
				status: "draft",
				parts: [
					{
						testId: "t-1",
						promptId: "p-1",
						part: "p1",
						position: 0,
						qStartOverride: null,
					},
				],
			},
		],
		vocabGroups: [
			{
				id: "g-1",
				name: "Group 1",
				createdAt: "2026-12-17T00:00:00.000Z",
				updatedAt: "2026-12-17T00:00:00.000Z",
			},
		],
		vocabDecks: [
			{
				id: "d-1",
				classId: null,
				groupId: "g-1",
				title: "Deck 1",
				lessonNumber: 1,
				topic: "Education",
				lang: "en",
				wordCount: 10,
				createdAt: "2026-12-17T00:00:00.000Z",
				sourceLibraryDeckId: null,
			},
			{
				id: "d-2",
				classId: null,
				groupId: "g-1",
				title: "Deck 2",
				lessonNumber: null,
				topic: null,
				lang: "en",
				wordCount: 5,
				createdAt: "2026-12-17T00:00:00.000Z",
				sourceLibraryDeckId: null,
			},
		],
		vocabSuggestions: [
			{
				id: "sug-1",
				deckId: "d-1",
				studentId: "st-1",
				note: null,
				createdAt: "2026-12-17T00:00:00.000Z",
			},
			{
				id: "sug-2",
				deckId: "d-2",
				studentId: "st-1",
				note: null,
				createdAt: "2026-12-17T00:00:00.000Z",
			},
		],
	});

	test("applies all 11 KernelWritePatch variants immutably and preserves isSnapshotShape", () => {
		const base = basePatchSnapshot();

		const s1 = applyKernelWritePatch(base, {
			kind: "prompt-status",
			id: "p-1",
			status: "draft",
		});
		expect(s1).not.toBeNull();
		expect(s1).not.toBe(base);
		expect(isSnapshotShape(s1)).toBe(true);
		expect(s1?.assignmentPrompts.find((p) => p.id === "p-1")?.status).toBe(
			"draft",
		);
		expect(base.assignmentPrompts[0]?.status).toBe("ready");

		const updatedPrompt = { ...basePrompt("p-1", "ready"), title: "New Title" };
		const s2 = applyKernelWritePatch(base, {
			kind: "prompt",
			prompt: updatedPrompt,
		});
		expect(s2?.assignmentPrompts[0]?.title).toBe("New Title");

		const s3 = applyKernelWritePatch(base, {
			kind: "prompt-deleted",
			id: "p-2",
		});
		expect(s3?.assignmentPrompts.map((p) => p.id)).toEqual(["p-1"]);

		const s4 = applyKernelWritePatch(base, {
			kind: "test-meta",
			id: "t-1",
			title: "Updated Test",
			description: "Desc",
			timeLimitSeconds: 1800,
			collection: "Cam",
			testGroup: "T1",
			status: "ready",
		});
		expect(s4?.assignmentTests[0]).toMatchObject({
			id: "t-1",
			title: "Updated Test",
			description: "Desc",
			timeLimitSeconds: 1800,
			status: "ready",
			parts: base.assignmentTests[0]?.parts,
		});

		const s5 = applyKernelWritePatch(base, {
			kind: "test-deleted",
			id: "t-1",
		});
		expect(s5?.assignmentTests).toEqual([]);

		const s6 = applyKernelWritePatch(base, {
			kind: "vocab-group-renamed",
			id: "g-1",
			name: "Renamed Group",
			updatedAt: "2026-12-17T05:00:00.000Z",
		});
		expect(s6?.vocabGroups?.[0]).toMatchObject({
			name: "Renamed Group",
			updatedAt: "2026-12-17T05:00:00.000Z",
		});

		const s7 = applyKernelWritePatch(base, {
			kind: "vocab-group-deleted",
			id: "g-1",
		});
		expect(s7?.vocabGroups).toEqual([]);
		expect(s7?.vocabDecks.every((d) => d.groupId === null)).toBe(true);

		const s8 = applyKernelWritePatch(base, {
			kind: "vocab-deck-meta",
			id: "d-1",
			title: "Renamed Deck",
			groupId: null,
			lessonNumber: 2,
			topic: "Work",
			lang: "vi",
		});
		expect(s8?.vocabDecks[0]).toMatchObject({
			title: "Renamed Deck",
			groupId: null,
			lessonNumber: 2,
			topic: "Work",
			lang: "vi",
			wordCount: 10,
		});

		const s9 = applyKernelWritePatch(base, {
			kind: "vocab-decks-group-moved",
			deckIds: ["d-1", "d-2"],
			groupId: "g-2",
		});
		expect(s9?.vocabDecks.map((d) => d.groupId)).toEqual(["g-2", "g-2"]);

		const s10 = applyKernelWritePatch(base, {
			kind: "vocab-decks-deleted",
			deckIds: ["d-1"],
		});
		expect(s10?.vocabDecks.map((d) => d.id)).toEqual(["d-2"]);
		expect(s10?.vocabSuggestions?.map((s) => s.id)).toEqual(["sug-2"]);

		const s11 = applyKernelWritePatch(base, {
			kind: "vocab-suggestion-revoked",
			id: "sug-1",
		});
		expect(s11?.vocabSuggestions?.map((s) => s.id)).toEqual(["sug-2"]);
	});

	test("returns null (fail-closed) when target row is missing or vocabGroups absent", () => {
		const base = basePatchSnapshot();
		expect(
			applyKernelWritePatch(base, {
				kind: "prompt-status",
				id: "missing",
				status: "draft",
			}),
		).toBeNull();
		expect(
			applyKernelWritePatch(base, {
				kind: "prompt",
				prompt: basePrompt("missing"),
			}),
		).toBeNull();
		expect(
			applyKernelWritePatch(base, {
				kind: "test-meta",
				id: "missing",
				title: "T",
				description: null,
				timeLimitSeconds: null,
				collection: null,
				testGroup: null,
				status: "draft",
			}),
		).toBeNull();
		expect(
			applyKernelWritePatch(
				{ ...base, vocabGroups: undefined },
				{
					kind: "vocab-group-renamed",
					id: "g-1",
					name: "X",
					updatedAt: "2026-12-17T00:00:00.000Z",
				},
			),
		).toBeNull();
		expect(
			applyKernelWritePatch(base, {
				kind: "vocab-group-renamed",
				id: "missing",
				name: "X",
				updatedAt: "2026-12-17T00:00:00.000Z",
			}),
		).toBeNull();
		expect(
			applyKernelWritePatch(base, {
				kind: "vocab-deck-meta",
				id: "missing",
				title: "D",
				groupId: null,
				lessonNumber: null,
				topic: null,
				lang: "en",
			}),
		).toBeNull();
		expect(
			applyKernelWritePatch(base, {
				kind: "vocab-decks-group-moved",
				deckIds: ["d-1", "missing"],
				groupId: null,
			}),
		).toBeNull();
	});

	test("SIDE_QUERY_EXEMPT_ACTION_TYPES covers the exact 24 bank actions and excludes class/lesson/assignment actions", () => {
		expect(SIDE_QUERY_EXEMPT_ACTION_TYPES.size).toBe(24);
		expect(isSideQueryExemptAction(undefined)).toBe(false);
		expect(
			isSideQueryExemptAction({
				type: "update-assignment-prompt",
				promptId: "p-1",
				payload: { status: "draft" },
			}),
		).toBe(true);
		expect(
			isSideQueryExemptAction({
				type: "rename-vocab-deck",
				payload: { deckId: "d-1", title: "New" },
			}),
		).toBe(true);
		expect(
			isSideQueryExemptAction({
				type: "update-class-notes",
				classId: "cl-1",
				notes: "x",
			}),
		).toBe(false);
		expect(
			isSideQueryExemptAction({
				type: "update-class-status",
				classId: "cl-1",
				status: "paused",
			}),
		).toBe(false);
		expect(
			isSideQueryExemptAction({
				type: "assign-class-prompt",
				payload: {
					classId: "cl-1",
					promptId: "p-1",
					due: "2026-12-20",
					studentIds: ["st-1"],
				},
			}),
		).toBe(false);
	});
});
