/**
 * Classes read repo (Wave 3) — pure mapping units.
 * The kernel snapshot is the only input; the provider wires transport.
 */
import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";
import { mapClasses } from "./classes";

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
			parentPhone: "0987 654 321",
		},
		{
			id: "st-2",
			name: "Vũ Thảo Vy",
			phone: "",
			email: "",
			zalo: "",
			parentName: "",
			parentPhone: "",
		},
	],
	classes: [
		{
			id: "cl-1",
			name: "IELTS Writing 7.0 — Nhóm tối",
			level: "Band 7.0",
			type: "ielts",
			skills: ["Writing", "Speaking"],
			mode: "Online",
			syllabusId: "sy-1",
			schedule: "T3 & T5 · 19:00–20:30",
			sessionsTotal: 12,
			sessionsDone: 4,
			status: "active",
			startDate: "19/08",
			tuitionFee: 5000000,
			notes: "Nhóm học nhanh",
		},
		{
			id: "cl-2",
			name: "IELTS Speaking 6.5 — Sáng",
			level: "Band 6.5",
			type: "ielts",
			skills: ["Speaking"],
			mode: "Offline",
			syllabusId: null,
			schedule: "T7 · 09:00–10:30",
			sessionsTotal: 10,
			sessionsDone: 0,
			status: "active",
			startDate: "26/08",
			tuitionFee: null,
			notes: "",
		},
		{
			id: "cl-3",
			name: "Giao tiếp tự tin — Trưa",
			level: "",
			type: "communication",
			skills: [],
			mode: "Online",
			syllabusId: null,
			schedule: "CN · 13:00–14:30",
			sessionsTotal: 8,
			sessionsDone: 0,
			status: "paused",
			startDate: "01/09",
			tuitionFee: null,
			notes: "",
		},
	],
	syllabi: [
		{
			id: "sy-1",
			name: "Writing 7.0 chuẩn khai",
			level: "Band 7.0",
			type: "ielts",
			classId: null,
			sourceTemplateId: null,
			skills: ["Writing"],
			description: "",
			totalLessons: 12,
			modules: [],
		},
	],
	enrollments: [
		{
			id: "en-1",
			classId: "cl-1",
			studentId: "st-2",
			status: "active",
			createdAt: "2026-08-01T00:00:00.000Z",
		},
		{
			id: "en-2",
			classId: "cl-1",
			studentId: "st-1",
			status: "active",
			createdAt: "2026-08-02T00:00:00.000Z",
		},
		// dangling: student missing from students[] — passes through like the
		// pre-peel adapter; the roster UI filters it at render time.
		{
			id: "en-3",
			classId: "cl-2",
			studentId: "st-9",
			status: "active",
			createdAt: "2026-08-03T00:00:00.000Z",
		},
	],
	packages: [],
	lessons: [],
	assignments: [],
	invoices: [],
	reports: [],
	notifs: [],
	commentBank: [],
};

describe("mapClasses", () => {
	const classes = mapClasses(snapshot);

	test("roster derives from enrollments, never a stored id list", () => {
		// fixture order ≠ id order: locks that the output follows snapshot
		// order (server: asc createdAt), not an accidental id sort.
		expect(classes.find((c) => c.id === "cl-1")?.studentIds).toEqual([
			"st-2",
			"st-1",
		]);
	});

	test("dangling enrollment passes through to the roster", () => {
		// student filtered at render ($classId roster tab), not by the mapper —
		// characterization for waves 4/5 that may revisit enrollment material.
		expect(classes.find((c) => c.id === "cl-2")?.studentIds).toEqual(["st-9"]);
	});

	test("a student who moved elsewhere is not on the roster", () => {
		const [cls] = mapClasses({
			...snapshot,
			historyStudents: [{ id: "st-2", name: "Vũ Thảo Vy" }],
		});
		expect(cls?.studentIds).toEqual(["st-1"]);
	});

	test("class without enrollments maps to an empty roster", () => {
		expect(classes.find((c) => c.id === "cl-3")?.studentIds).toEqual([]);
	});

	test("unassigned syllabus (null) maps to empty string", () => {
		expect(classes.find((c) => c.id === "cl-2")?.syllabusId).toBe("");
		expect(classes.find((c) => c.id === "cl-1")?.syllabusId).toBe("sy-1");
	});

	test("keeps display fields; sessionsDone derives (stored 4, 0 completed lessons → 0)", () => {
		expect(classes.find((c) => c.id === "cl-1")).toMatchObject({
			name: "IELTS Writing 7.0 — Nhóm tối",
			level: "Band 7.0",
			type: "ielts",
			skills: ["Writing", "Speaking"],
			mode: "Online",
			schedule: "T3 & T5 · 19:00–20:30",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
			startDate: "19/08",
			tuitionFee: 5000000,
			notes: "Nhóm học nhanh",
		});
	});
	test("maps tuitionFee from snapshot (number or null)", () => {
		expect(classes.find((c) => c.id === "cl-1")?.tuitionFee).toBe(5000000);
		expect(classes.find((c) => c.id === "cl-2")?.tuitionFee).toBeNull();
	});

	test("communication class maps type and an empty skills array", () => {
		expect(classes.find((c) => c.id === "cl-3")).toMatchObject({
			type: "communication",
			skills: [],
		});
	});

	test("empty org maps to an empty list, never seed", () => {
		const empty: KernelSnapshot = {
			assignmentPrompts: [],
			classAssignments: [],
			assignmentTests: [],
			vocabDecks: [],
			students: [],
			classes: [],
			syllabi: [],
			enrollments: [],
			packages: [],
			lessons: [],
			assignments: [],
			invoices: [],
			reports: [],
			notifs: [],
			commentBank: [],
		};
		expect(mapClasses(empty)).toEqual([]);
	});
});

describe("mapClasses sessionsDone derive (Wave 4)", () => {
	const snapshot: KernelSnapshot = {
		assignmentPrompts: [],
		classAssignments: [],
		assignmentTests: [],
		vocabDecks: [],
		students: [],
		classes: [
			{
				id: "cl-1",
				name: "1:2 tối",
				level: "",
				type: "ielts",
				skills: [],
				mode: "Online",
				syllabusId: null,
				schedule: "",
				sessionsTotal: 12,
				sessionsDone: 99, // stored value must be ignored entirely
				status: "active",
				startDate: "",
				tuitionFee: null,
				notes: "",
			},
			{
				id: "cl-2",
				name: "Chưa học buổi nào",
				level: "",
				type: "communication",
				skills: [],
				mode: "Online",
				syllabusId: null,
				schedule: "",
				sessionsTotal: 10,
				sessionsDone: 0,
				status: "active",
				startDate: "",
				tuitionFee: null,
				notes: "",
			},
		],
		syllabi: [],
		enrollments: [
			{
				id: "en-1",
				classId: "cl-1",
				studentId: "st-1",
				status: "active",
				createdAt: "2026-08-01T00:00:00.000Z",
			},
			{
				id: "en-2",
				classId: "cl-1",
				studentId: "st-2",
				status: "active",
				createdAt: "2026-08-01T00:00:00.000Z",
			},
		],
		packages: [],
		lessons: [
			// 1:2 session: both enrollments completed the same (day,time) slot.
			lessonRow("les-a", "cl-1", "en-1", 2, "19:00", "completed"),
			lessonRow("les-b", "cl-1", "en-2", 2, "19:00", "completed"),
			// A distinct delivered session.
			lessonRow("les-c", "cl-1", "en-1", 4, "09:00", "completed"),
			// Upcoming and cancelled rows never count.
			lessonRow("les-d", "cl-1", "en-1", 5, "19:00", "upcoming"),
			lessonRow("les-e", "cl-1", "en-2", 6, "20:00", "cancelled"),
			// A half-checked 1:2 still counts as one delivered session.
			lessonRow("les-f", "cl-1", "en-1", 7, "21:00", "completed"),
			lessonRow("les-g", "cl-1", "en-2", 7, "21:00", "upcoming"),
		],
		assignments: [],
		invoices: [],
		reports: [],
		notifs: [],
		commentBank: [],
	};

	test("derives max completed rows per enrollment (weekly slots count every session)", () => {
		const classes = mapClasses(snapshot);
		// en-1 completed les-a/les-c/les-f (3 rows), en-2 completed les-b
		// (1 row) → max 3. A half-checked 1:2 counts the delivered session.
		expect(classes.find((c) => c.id === "cl-1")?.sessionsDone).toBe(3);
	});

	test("class without completed lessons derives 0 regardless of the stored column", () => {
		const classes = mapClasses(snapshot);
		expect(classes.find((c) => c.id === "cl-2")?.sessionsDone).toBe(0);
	});
});

function lessonRow(
	id: string,
	classId: string,
	enrollmentId: string,
	day: number,
	time: string,
	status: string,
	date: string | null = null,
): KernelSnapshot["lessons"][number] {
	return {
		id,
		classId,
		enrollmentId,
		day,
		time,
		dur: 60,
		date,
		type: "1:2",
		status,
		attendance: null,
		attendanceNote: null,
		topic: "",
		zoom: "",
	};
}

describe("mapClasses sessionsDone derive — from real lesson rows (#56)", () => {
	// #56 replaces the distinct-(day,time)-pairs derive (which collapsed a
	// fully checked-in 12-session series on 2 weekly slots to 2/12 — pinned
	// red by #55). The generator emits `sessionsTotal` rows PER ENROLLMENT,
	// so delivered sessions = max completed rows across the class's
	// enrollments: weekly recurrence counts every session, and a 1:2 class
	// (one row per enrollment per session) never double-counts.
	const baseClass: KernelSnapshot["classes"][number] = {
		id: "cl-gen",
		name: "IELTS tối (generated)",
		level: "",
		type: "ielts",
		skills: [],
		mode: "Online",
		syllabusId: null,
		schedule: '{"days":[1,3],"start":"19:00","end":"20:30"}',
		sessionsTotal: 12,
		sessionsDone: 0,
		status: "active",
		startDate: "",
		tuitionFee: null,
		notes: "",
	};

	function buildSnapshot(
		lessonStatuses: Record<string, string[]>,
	): KernelSnapshot {
		const enrollmentIds = Object.keys(lessonStatuses);
		const lessons = enrollmentIds.flatMap((enrollmentId) =>
			lessonStatuses[enrollmentId].map((status, i) =>
				lessonRow(
					`les-${enrollmentId}-${i}`,
					"cl-gen",
					enrollmentId,
					i % 2 === 0 ? 2 : 4,
					"19:00",
					status,
				),
			),
		);
		return {
			assignmentPrompts: [],
			classAssignments: [],
			assignmentTests: [],
			vocabDecks: [],
			students: [],
			classes: [baseClass],
			syllabi: [],
			enrollments: enrollmentIds.map((id, i) => ({
				id,
				classId: "cl-gen",
				studentId: `st-${i}`,
				status: "active",
				createdAt: "2026-08-21T00:00:00.000Z",
			})),
			packages: [],
			lessons,
			assignments: [],
			invoices: [],
			reports: [],
			notifs: [],
			commentBank: [],
		};
	}

	test("weekly recurrence: 12 completed rows over 2 slots derive 12/12", () => {
		const classes = mapClasses(
			buildSnapshot({ "en-gen": Array<string>(12).fill("completed") }),
		);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(12);
	});

	test("1:2 class (2 enrollments × 12 completed) stays at 12/12, not 24", () => {
		const classes = mapClasses(
			buildSnapshot({
				"en-a": Array<string>(12).fill("completed"),
				"en-b": Array<string>(12).fill("completed"),
			}),
		);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(12);
	});

	test("mixed statuses: only completed rows count", () => {
		const classes = mapClasses(
			buildSnapshot({
				"en-gen": [
					...Array<string>(4).fill("completed"),
					...Array<string>(4).fill("cancelled"),
					...Array<string>(4).fill("upcoming"),
				],
			}),
		);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(4);
	});

	test("no completed rows derives 0", () => {
		const classes = mapClasses(
			buildSnapshot({ "en-gen": Array<string>(12).fill("upcoming") }),
		);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(0);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsElapsed).toBe(0);
	});

	test("past meetings count as elapsed even when attendance is still open (#973)", () => {
		const snapshot = buildSnapshot({
			"en-gen": Array<string>(4).fill("upcoming"),
		});
		snapshot.lessons = snapshot.lessons.map((row, index) => ({
			...row,
			date: index < 3 ? `2020-01-0${index + 1}` : "2099-01-01",
		}));
		const classes = mapClasses(snapshot);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(0);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsElapsed).toBe(3);
	});

	test("interleaved 1:2 attendance is a pinned lower-bound (max, not union)", () => {
		// Student A attends sessions 1-6, student B attends 7-12: the class
		// delivered 12 real sessions but max-per-enrollment derives 6. Exact
		// occurrence-union needs a date column on lessons (documented
		// limitation on issue #56) — this pins the current behavior.
		const classes = mapClasses(
			buildSnapshot({
				"en-a": [
					...Array<string>(6).fill("completed"),
					...Array<string>(6).fill("upcoming"),
				],
				"en-b": [
					...Array<string>(6).fill("upcoming"),
					...Array<string>(6).fill("completed"),
				],
			}),
		);
		expect(classes.find((c) => c.id === "cl-gen")?.sessionsDone).toBe(6);
	});

	test("mapClasses separates active and invited enrollments into studentIds and invitedStudentIds", () => {
		const snapshot: KernelSnapshot = {
			assignmentPrompts: [],
			classAssignments: [],
			assignmentTests: [],
			vocabDecks: [],
			students: [],
			classes: [
				{
					id: "cl-test",
					name: "Class Test",
					level: "B2",
					type: "ielts",
					skills: [],
					mode: "Online",
					syllabusId: null,
					schedule: "",
					sessionsDone: 0,
					sessionsTotal: 10,
					status: "active",
					startDate: "",
					tuitionFee: null,
					notes: "",
				},
			],
			syllabi: [],
			enrollments: [
				{
					id: "en-active",
					classId: "cl-test",
					studentId: "st-active",
					status: "active",
					createdAt: "2026-09-01T00:00:00.000Z",
				},
				{
					id: "en-invited",
					classId: "cl-test",
					studentId: "st-invited",
					status: "invited",
					createdAt: "2026-09-02T00:00:00.000Z",
				},
			],
			packages: [],
			lessons: [],
			assignments: [],
			invoices: [],
			reports: [],
			notifs: [],
			commentBank: [],
		};

		const result = mapClasses(snapshot);
		const cls = result.find((c) => c.id === "cl-test");
		expect(cls?.studentIds).toEqual(["st-active"]);
		expect(cls?.invitedStudentIds).toEqual(["st-invited"]);
	});

	test("mapClasses excludes removed enrollments from studentIds and invitedStudentIds while retaining sessionsDone", () => {
		const snapshot: KernelSnapshot = {
			assignmentPrompts: [],
			classAssignments: [],
			assignmentTests: [],
			vocabDecks: [],
			students: [],
			classes: [
				{
					id: "cl-test",
					name: "Class Test",
					level: "B2",
					type: "ielts",
					skills: [],
					mode: "Online",
					syllabusId: null,
					schedule: "",
					sessionsDone: 0,
					sessionsTotal: 10,
					status: "active",
					startDate: "",
					tuitionFee: null,
					notes: "",
				},
			],
			syllabi: [],
			enrollments: [
				{
					id: "en-active",
					classId: "cl-test",
					studentId: "st-active",
					status: "active",
					createdAt: "2026-09-01T00:00:00.000Z",
				},
				{
					id: "en-invited",
					classId: "cl-test",
					studentId: "st-invited",
					status: "invited",
					createdAt: "2026-09-02T00:00:00.000Z",
				},
				{
					id: "en-removed",
					classId: "cl-test",
					studentId: "st-removed",
					status: "removed",
					removedAt: "2026-09-05T00:00:00.000Z",
					createdAt: "2026-09-01T00:00:00.000Z",
				},
			],
			packages: [],
			lessons: [
				{
					id: "l-rem-1",
					classId: "cl-test",
					enrollmentId: "en-removed",
					day: 1,
					time: "18:00",
					dur: 60,
					date: "2026-09-02",
					type: "1:1",
					status: "completed",
					attendance: "present",
					attendanceNote: null,
					topic: "",
					zoom: "",
				},
			],
			assignments: [],
			invoices: [],
			reports: [],
			notifs: [],
			commentBank: [],
		};

		const result = mapClasses(snapshot);
		const cls = result.find((c) => c.id === "cl-test");
		expect(cls?.studentIds).toEqual(["st-active"]);
		expect(cls?.invitedStudentIds).toEqual(["st-invited"]);
		expect(cls?.sessionsDone).toBe(1);
	});
});
