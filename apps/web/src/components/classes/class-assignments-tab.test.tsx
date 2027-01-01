// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";

import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
	Student,
} from "@/lib/mock-data";

const testClass: ClassGroup = {
	id: "cl-1",
	name: "IELTS 7.0 Tối",
	type: "ielts",
	level: "Band 7.0",
	skills: ["Writing", "Speaking"],
	mode: "Online",
	syllabusId: "",
	schedule: "T2, T4 19:00",
	sessionsTotal: 20,
	sessionsDone: 5,
	status: "active",
	startDate: "2026-09-01",
	tuitionFee: null,
	notes: "",
	studentIds: ["st-1", "st-2"],
	invitedStudentIds: [],
};

const testStudents: Student[] = [
	{
		id: "st-1",
		name: "Nguyễn Văn A",
		phone: "0901234567",
		zalo: "0901234567",
		email: "a@test.local",
		hasPackage: true,
		parent: { name: "", phone: "" },
		targetBand: "6.5",
		skills: [],
		examDate: "",
		tags: [],
		notes: "",
		atRisk: false,
		avatar: "NA",
		pkg: {
			total: 20,
			done: 5,
			remaining: 15,
			price: 400000,
			mode: "Online",
			start: "2026-09-01",
			expiry: "",
		},
	},
	{
		id: "st-2",
		name: "Trần Thị B",
		phone: "0901234568",
		zalo: "0901234568",
		email: "b@test.local",
		hasPackage: true,
		parent: { name: "", phone: "" },
		targetBand: "6.5",
		skills: [],
		examDate: "",
		tags: [],
		notes: "",
		atRisk: false,
		avatar: "TB",
		pkg: {
			total: 20,
			done: 5,
			remaining: 15,
			price: 400000,
			mode: "Online",
			start: "2026-09-01",
			expiry: "",
		},
	},
];

const testPrompts: AssignmentPrompt[] = [
	{
		id: "p-ready",
		skill: "writing",
		part: "task2",
		type: "opinion",
		task: "task2",
		genre: "opinion",
		title: "Writing Task 2 — Opinion",
		band: "7.0",
		source: "Cambridge 15",
		prompt: "Some people believe...",
		questions: [],
		note: "",
		status: "ready",
		createdAt: "2026-09-18T10:00:00.000Z",
	},
	{
		id: "p-writing",
		skill: "writing",
		part: "task2",
		type: "opinion",
		task: "task2",
		genre: "opinion",
		title: "Writing Task 2 — Grade",
		band: "7.0",
		source: "",
		prompt: "Some people think...",
		questions: [],
		note: "",
		status: "ready",
		createdAt: "2026-09-18T08:00:00.000Z",
	},
	{
		id: "p-reading",
		skill: "reading",
		part: "p1",
		type: "info",
		task: "task1",
		genre: "",
		title: "Reading — True/False",
		band: "6.0",
		source: "",
		prompt: "Read the passage...",
		questions: [],
		note: "",
		status: "ready",
		createdAt: "2026-09-18T07:00:00.000Z",
	},
];

const testAssignments: ClassAssignment[] = [
	{
		id: "ca-done",
		classId: "cl-1",
		promptId: "p-ready",
		title: "Writing Task 2 — Opinion",
		due: "2026-09-15",
		note: "",
		createdAt: "2026-09-10T10:00:00.000Z",
		targets: [
			{ studentId: "st-1", submittedAt: "2026-09-14T10:00:00.000Z" },
			{ studentId: "st-2", submittedAt: "2026-09-15T09:00:00.000Z" },
		],
	},
	{
		id: "ca-overdue",
		classId: "cl-1",
		promptId: "p-other",
		title: "Writing Task 1 — Process",
		due: "2026-09-12",
		note: "",
		createdAt: "2026-09-08T10:00:00.000Z",
		targets: [
			{ studentId: "st-1", submittedAt: null },
			{ studentId: "st-2", submittedAt: null },
		],
	},
	{
		id: "ca-open",
		classId: "cl-1",
		promptId: "p-future",
		title: "Writing Task 2 — Discuss",
		due: "2030-01-01",
		note: "",
		createdAt: "2026-09-18T10:00:00.000Z",
		targets: [
			{ studentId: "st-1", submittedAt: null },
			{ studentId: "st-2", submittedAt: null },
		],
	},
];

let currentDataFixture: {
	classAssignments: ClassAssignment[];
	assignmentPrompts: AssignmentPrompt[];
	students: Student[];
	viewer?: { role: string; canAccessFinance: boolean };
} = {
	classAssignments: testAssignments,
	assignmentPrompts: testPrompts,
	students: testStudents,
};

vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		children?: React.ReactNode;
		params?: Record<string, string>;
		search?: Record<string, string>;
		className?: string;
		"aria-label"?: string;
	}) => {
		const searchStr = props.search
			? `?${new URLSearchParams(props.search).toString()}`
			: "";
		return (
			<a
				href={`${props.to.replace("$attemptId", props.params?.attemptId ?? "")}${searchStr}`}
				className={props.className}
				aria-label={props["aria-label"]}
			>
				{props.children}
			</a>
		);
	},
}));

const mockDispatch = vi.fn();
const mockRefresh = vi.fn();

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: currentDataFixture,
		dispatch: mockDispatch,
		refresh: mockRefresh,
		studentById: (id: string) =>
			currentDataFixture.students.find((s) => s.id === id),
	}),
}));

import { ClassAssignmentsTab } from "./class-assignments-tab";

beforeAll(() => {
	if (typeof globalThis.ResizeObserver === "undefined") {
		globalThis.ResizeObserver = class ResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
});

afterEach(() => {
	cleanup();
	mockDispatch.mockReset();
	mockRefresh.mockReset();
	currentDataFixture = {
		classAssignments: testAssignments,
		assignmentPrompts: testPrompts,
		students: testStudents,
	};
});

describe("ClassAssignmentsTab (#208, #717)", () => {
	it("hiển thị danh sách bài đã giao, nút + Giao bài tập (không còn Giao thêm đề hay token v1) và kích hoạt onOpenAssignModal", () => {
		const onOpenAssignModal = vi.fn();
		const html = renderToStaticMarkup(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={onOpenAssignModal}
			/>,
		);

		expect(html).toContain("Bài đã giao lớp này");
		expect(html).toContain("+ Giao bài tập");
		expect(html).not.toContain("Giao thêm đề");
		expect(html).not.toContain("border-border-soft");
		expect(html).not.toContain("ring-fg");

		expect(html).toContain("Writing Task 2 — Opinion");
		expect(html).toContain("Writing Task 1 — Process");
		expect(html).toContain("Writing Task 2 — Discuss");

		expect(html).toContain("2/2 đã nộp");
		expect(html).toContain("Đã hết hạn");
		expect(html).toContain("Đang mở");
		expect(html).toContain("2/6 đã nộp");

		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={onOpenAssignModal}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "+ Giao bài tập" }));
		expect(onOpenAssignModal).toHaveBeenCalledTimes(1);
	});

	it("hiển thị empty state với nút Giao bài tập khi lớp chưa có bài nào", () => {
		currentDataFixture = {
			classAssignments: [],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};
		const onOpenAssignModal = vi.fn();

		const html = renderToStaticMarkup(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={onOpenAssignModal}
			/>,
		);

		expect(html).toContain("Chưa giao bài nào cho lớp này.");
		expect(html).toContain("Chưa giao bài");
		expect(html).toContain("Giao bài tập");
		expect(html).not.toContain("+ Giao bài tập");
		expect(html).not.toContain("Giao thêm đề");

		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={onOpenAssignModal}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		expect(onOpenAssignModal).toHaveBeenCalledTimes(1);
	});

	it("shows grade links for submitted writing/speaking and 'Xem bài làm' link for submitted auto-graded targets", () => {
		const caGrade: ClassAssignment = {
			id: "ca-grade",
			classId: "cl-1",
			promptId: "p-writing",
			title: "Writing Task 2 — Grade",
			due: "2030-01-05",
			note: "",
			createdAt: "2026-09-20T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-20T10:00:00.000Z",
					attemptId: "att-1",
					gradedAt: null,
					band: null,
				},
				{
					studentId: "st-2",
					submittedAt: "2026-09-20T11:00:00.000Z",
					attemptId: "att-2",
					gradedAt: "2026-09-21T10:00:00.000Z",
					band: 6.5,
				},
			],
		};
		const caRead: ClassAssignment = {
			id: "ca-read",
			classId: "cl-1",
			promptId: "p-reading",
			title: "Reading — True/False",
			due: "2030-01-06",
			note: "",
			createdAt: "2026-09-20T09:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-20T12:00:00.000Z",
					attemptId: "att-3",
					gradedAt: null,
					band: null,
				},
				{
					studentId: "st-2",
					submittedAt: null,
					attemptId: null,
					gradedAt: null,
					band: null,
				},
			],
		};
		const caMissingPromptGraded: ClassAssignment = {
			id: "ca-lib-graded",
			classId: "cl-1",
			promptId: "p-missing-library",
			title: "Writing Library Graded",
			due: "2030-01-07",
			note: "",
			createdAt: "2026-09-20T08:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-20T13:00:00.000Z",
					attemptId: "att-4",
					gradedAt: "2026-09-21T09:00:00.000Z",
					band: 7.0,
				},
			],
		};
		currentDataFixture = {
			classAssignments: [
				...testAssignments,
				caGrade,
				caRead,
				caMissingPromptGraded,
			],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};

		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		expect(
			screen
				.getByRole("link", { name: "Chấm bài của Nguyễn Văn A" })
				.getAttribute("href"),
		).toBe("/grading/att-1?from=class");
		expect(screen.getByText("Đã chấm · Band 6.5")).toBeTruthy();
		expect(
			screen
				.getAllByRole("link", { name: "Xem / sửa điểm" })[0]
				?.getAttribute("href"),
		).toBe("/grading/att-2?from=class");

		const autoReviewLink = screen.getByRole("link", {
			name: "Xem bài làm của Nguyễn Văn A",
		});
		expect(autoReviewLink.getAttribute("href")).toBe(
			"/grading/att-3?from=class",
		);
		expect(autoReviewLink.textContent).toBe("Xem bài làm");

		// Missing promptRow (e.g. libraryRef) with existing band+gradedAt keeps TargetGradeActions
		expect(screen.getByText("Đã chấm · Band 7.0")).toBeTruthy();
		expect(
			screen
				.getAllByRole("link", { name: "Xem / sửa điểm" })
				.some((a) => a.getAttribute("href") === "/grading/att-4?from=class"),
		).toBe(true);
	});

	it("formats HH:mm dd/mm/yyyy in assigned list when dueAt is present (#572)", () => {
		currentDataFixture = {
			classAssignments: [
				{
					id: "ca-timed",
					classId: "cl-1",
					promptId: "p-ready",
					title: "Writing Timed",
					due: "2030-11-06",
					dueAt: new Date(
						Date.parse("2030-11-06T17:30:00+07:00"),
					).toISOString(),
					note: "",
					createdAt: "2026-11-04T10:00:00.000Z",
					targets: [{ studentId: "st-1", submittedAt: null }],
				},
			],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};

		const html = renderToStaticMarkup(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(html).toContain("Hạn 17:30 06/11/2030");
	});

	it("shows + Writing tag and enables Chấm bài link on submitted hybrid prompt targets (#574)", () => {
		const hybridPrompt = {
			id: "pr-hybrid-1",
			skill: "grammar",
			part: "tenses",
			type: "mcq",
			task: "task2",
			genre: "",
			title: "Grammar + Writing Homework",
			band: "6.5",
			source: "",
			prompt: "",
			note: "",
			status: "ready" as const,
			writing: {
				part: "task2",
				type: "discuss",
				prompt: "<p>Discuss technology.</p>",
			},
			createdAt: "2026-11-04T00:00:00.000Z",
		};
		const caHybrid: ClassAssignment = {
			id: "ca-hyb-1",
			classId: testClass.id,
			promptId: "pr-hybrid-1",
			title: "Grammar + Writing Homework",
			due: "2026-11-10",
			note: "",
			createdAt: "2026-11-04T01:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-11-04T02:00:00.000Z",
					attemptId: "att-hyb-99",
					gradedAt: null,
					band: null,
				},
			],
		};
		currentDataFixture = {
			classAssignments: [caHybrid],
			assignmentPrompts: [...testPrompts, hybridPrompt],
			students: testStudents,
		};

		const listHtml = renderToStaticMarkup(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(listHtml).toContain("+ Writing");
		expect(listHtml).toContain('href="/grading/att-hyb-99?from=class"');
		expect(listHtml).toContain("Chấm bài");
	});

	it("hiển thị phạm vi Giao X/Y HV và nút Giao bổ sung khi thiếu học viên đang học, ẩn khi đã đủ", () => {
		const run = vi.fn().mockResolvedValue({ kind: "refreshed" });
		const partialCa: ClassAssignment = {
			id: "ca-partial",
			classId: "cl-1",
			promptId: "p-ready",
			title: "Bài kiểm nhanh GrammarI",
			due: "2026-09-12",
			note: "",
			createdAt: "2026-09-10T10:00:00.000Z",
			targets: [{ studentId: "st-1", submittedAt: null }],
		};
		currentDataFixture = {
			classAssignments: [partialCa],
			assignmentPrompts: testPrompts,
			students: testStudents,
			viewer: { role: "teacher", canAccessFinance: true },
		};

		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				run={run}
				isPending={() => false}
				busy={false}
			/>,
		);

		expect(screen.getAllByText(/0\/1 đã nộp/)).toHaveLength(2);
		expect(screen.getByText(/Giao 1\/2 HV/)).toBeTruthy();
		expect(screen.getByText(/Còn 1 học viên chưa được giao/)).toBeTruthy();
		expect(screen.getByText(/Trần Thị B/)).toBeTruthy();

		const addBtn = screen.getByRole("button", { name: "Giao bổ sung" });
		fireEvent.click(addBtn);
		expect(run).toHaveBeenCalledWith(
			"add-targets-ca-partial",
			{
				type: "add-class-assignment-targets",
				classId: "cl-1",
				assignmentId: "ca-partial",
				studentIds: ["st-2"],
			},
			expect.any(Function),
		);
		const formatToast = run.mock.calls[0]?.[2] as (res: {
			kind: "refreshed";
			added?: number;
		}) => string;
		expect(formatToast({ kind: "refreshed", added: 1 })).toBe(
			"Đã giao bổ sung cho 1 học viên.",
		);
		expect(formatToast({ kind: "refreshed", added: 0 })).toBe(
			"Học viên đã được giao bài này trước đó.",
		);

		// Khi đã giao đủ 2/2 HV active -> không hiện "Giao 2/2 HV" và không hiện nút "Giao bổ sung"
		cleanup();
		currentDataFixture = {
			classAssignments: [
				{
					...partialCa,
					targets: [
						{ studentId: "st-1", submittedAt: null },
						{ studentId: "st-2", submittedAt: null },
					],
				},
			],
			assignmentPrompts: testPrompts,
			students: testStudents,
			viewer: { role: "teacher", canAccessFinance: true },
		};
		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				run={run}
				isPending={() => false}
				busy={false}
			/>,
		);
		expect(screen.queryByText(/Giao 2\/2 HV/)).toBeNull();
		expect(screen.queryByRole("button", { name: /Giao bổ sung/ })).toBeNull();
	});

	it("cắt lô tối đa 100 học viên khi bấm Giao bổ sung trên lớp > 100 HV còn thiếu và ẩn nút với TA hoặc lớp paused", () => {
		const run = vi.fn().mockResolvedValue({ kind: "refreshed" });
		const manyStudents: Student[] = Array.from({ length: 106 }, (_, idx) => ({
			...testStudents[0],
			id: `st-m-${idx + 1}`,
			name: `Học viên ${idx + 1}`,
			avatar: "HV",
		}));
		const bigClass: ClassGroup = {
			...testClass,
			studentIds: manyStudents.map((s) => s.id),
		};
		const partialBig: ClassAssignment = {
			id: "ca-big",
			classId: bigClass.id,
			promptId: "p-ready",
			title: "Big Class Quiz",
			due: "2030-01-10",
			note: "",
			createdAt: "2026-09-10T10:00:00.000Z",
			targets: [{ studentId: "st-m-1", submittedAt: null }],
		};
		currentDataFixture = {
			classAssignments: [partialBig],
			assignmentPrompts: testPrompts,
			students: manyStudents,
			viewer: { role: "teacher", canAccessFinance: true },
		};

		const { rerender } = render(
			<ClassAssignmentsTab
				classGroup={bigClass}
				onOpenAssignModal={vi.fn()}
				run={run}
				isPending={() => false}
				busy={false}
			/>,
		);

		expect(screen.getByText(/Giao 1\/106 HV/)).toBeTruthy();
		const batchBtn = screen.getByRole("button", {
			name: "Giao bổ sung (100 HV)",
		});
		fireEvent.click(batchBtn);
		expect(run).toHaveBeenCalledTimes(1);
		const dispatchedAction = run.mock.calls[0]?.[1] as {
			type: string;
			studentIds: string[];
		};
		expect(dispatchedAction.type).toBe("add-class-assignment-targets");
		expect(dispatchedAction.studentIds).toHaveLength(100);
		expect(dispatchedAction.studentIds[0]).toBe("st-m-2");
		expect(dispatchedAction.studentIds[99]).toBe("st-m-101");

		// TA role -> ẩn nút Giao bổ sung
		currentDataFixture = {
			...currentDataFixture,
			viewer: { role: "ta", canAccessFinance: false },
		};
		rerender(
			<ClassAssignmentsTab
				classGroup={bigClass}
				onOpenAssignModal={vi.fn()}
				run={run}
				isPending={() => false}
				busy={false}
			/>,
		);
		expect(screen.queryByRole("button", { name: /Giao bổ sung/ })).toBeNull();

		// Paused class -> ẩn nút Giao bổ sung ngay cả với teacher
		currentDataFixture = {
			...currentDataFixture,
			viewer: { role: "teacher", canAccessFinance: true },
		};
		rerender(
			<ClassAssignmentsTab
				classGroup={{ ...bigClass, status: "paused" }}
				onOpenAssignModal={vi.fn()}
				run={run}
				isPending={() => false}
				busy={false}
			/>,
		);
		expect(screen.queryByRole("button", { name: /Giao bổ sung/ })).toBeNull();
	});

	it("renders Tự chấm · X/Y for pure auto-graded quizzes (incl. 0/N, late, flip-first), Trắc nghiệm · X/Y for hybrid, and skips invalid/unsubmitted (#977)", () => {
		const grammarPrompt: AssignmentPrompt = {
			id: "p-grammar",
			skill: "grammar",
			part: "g1",
			type: "mcq",
			task: "g1",
			genre: "",
			title: "Grammar quick check",
			band: "5.5",
			source: "",
			prompt: "",
			questions: [],
			note: "",
			status: "ready",
			createdAt: "2026-11-20T08:00:00.000Z",
		};
		const hybridPrompt: AssignmentPrompt = {
			id: "p-hybrid-977",
			skill: "grammar",
			part: "g1",
			type: "mcq",
			task: "g1",
			genre: "",
			title: "Hybrid Grammar + Writing",
			band: "6.5",
			source: "",
			prompt: "",
			questions: [],
			note: "",
			status: "ready",
			writing: {
				part: "task2",
				type: "opinion",
				prompt: "<p>Discuss both views.</p>",
			},
			createdAt: "2026-11-20T09:00:00.000Z",
		};

		const assignments: ClassAssignment[] = [
			// Pure MCQ on-time 3/3 and 0/3
			{
				id: "ca-mcq-ok",
				classId: "cl-1",
				promptId: "p-grammar",
				title: "Grammar 3/3 & 0/3",
				due: "2030-11-30",
				note: "",
				createdAt: "2026-11-26T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-11-26T08:29:00.000Z",
						attemptId: "att-g-1",
						gradedAt: null,
						band: null,
						correctCount: 3,
						totalQuestions: 3,
					},
					{
						studentId: "st-2",
						submittedAt: "2026-11-26T08:30:00.000Z",
						attemptId: "att-g-2",
						gradedAt: null,
						band: null,
						correctCount: 0,
						totalQuestions: 3,
					},
				],
			},
			// Pure MCQ late 2/3
			{
				id: "ca-mcq-late",
				classId: "cl-1",
				promptId: "p-grammar",
				title: "Grammar Late 2/3",
				due: "2026-11-20",
				note: "",
				createdAt: "2026-11-19T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-11-22T08:00:00.000Z",
						attemptId: "att-g-late",
						gradedAt: null,
						band: null,
						correctCount: 2,
						totalQuestions: 3,
					},
				],
			},
			// Pure MCQ invalid/missing score + unsubmitted with stray garbage score
			{
				id: "ca-mcq-fallback",
				classId: "cl-1",
				promptId: "p-grammar",
				title: "Grammar Fallback & Unsubmitted",
				due: "2030-11-30",
				note: "",
				createdAt: "2026-11-18T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-11-26T08:00:00.000Z",
						attemptId: "att-g-bad",
						gradedAt: null,
						band: null,
						correctCount: 4,
						totalQuestions: 3,
					},
					{
						studentId: "st-2",
						submittedAt: null,
						attemptId: null,
						gradedAt: null,
						band: null,
						correctCount: 2,
						totalQuestions: 3,
					},
				],
			},
			// Pure MCQ flip-first past due (submittedAt: null, attemptId present)
			{
				id: "ca-mcq-flip",
				classId: "cl-1",
				promptId: "p-grammar",
				title: "Grammar Flip-First",
				due: "2020-01-01",
				note: "",
				createdAt: "2026-11-17T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: null,
						attemptId: "att-g-flip",
						gradedAt: null,
						band: null,
						correctCount: 3,
						totalQuestions: 3,
					},
				],
			},
			// Hybrid: st-1 awaiting Writing (flip-first past due), st-2 graded Band 6.5
			{
				id: "ca-hybrid-977",
				classId: "cl-1",
				promptId: "p-hybrid-977",
				title: "Hybrid 2/3",
				due: "2020-01-01",
				note: "",
				createdAt: "2026-11-16T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: null,
						attemptId: "att-h-flip",
						gradedAt: null,
						band: null,
						correctCount: 2,
						totalQuestions: 3,
					},
					{
						studentId: "st-2",
						submittedAt: "2026-11-26T08:00:00.000Z",
						attemptId: "att-h-graded",
						gradedAt: "2026-11-26T10:00:00.000Z",
						band: 6.5,
						correctCount: 2,
						totalQuestions: 3,
					},
				],
			},
			// Writing with invalid band (9.5) + libraryRef assignment missing from assignmentPrompts
			{
				id: "ca-invalid-band",
				classId: "cl-1",
				promptId: "p-writing",
				title: "Writing Invalid Band",
				due: "2030-11-30",
				note: "",
				createdAt: "2026-11-15T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-11-26T08:00:00.000Z",
						attemptId: "att-bad-band",
						gradedAt: "2026-11-26T10:00:00.000Z",
						band: 9.5,
					},
				],
			},
			{
				id: "ca-lib-gradable",
				classId: "cl-1",
				promptId: "p-not-in-prompts",
				hasGradableTask: true,
				title: "Library Gradable Essay",
				due: "2030-11-30",
				note: "",
				createdAt: "2026-11-14T10:00:00.000Z",
				targets: [
					{
						studentId: "st-1",
						submittedAt: "2026-11-26T08:00:00.000Z",
						attemptId: "att-lib-1",
						gradedAt: null,
						band: null,
					},
				],
			},
		];

		currentDataFixture = {
			classAssignments: assignments,
			assignmentPrompts: [...testPrompts, grammarPrompt, hybridPrompt],
			students: testStudents,
		};

		const { container } = render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		const bodyOf = (id: string) => {
			const el = container.querySelector(`#assign-body-${id}`);
			if (!el) throw new Error(`Missing body for ${id}`);
			return el;
		};

		const mcqOk = bodyOf("ca-mcq-ok");
		expect(mcqOk.textContent).toContain("Tự chấm · 3/3");
		expect(mcqOk.textContent).toContain("Tự chấm · 0/3");
		expect(mcqOk.textContent).not.toContain("Đã nộp");
		expect(mcqOk.textContent).not.toContain("Chấm bài");
		expect(mcqOk.textContent).toContain("Xem bài làm");
		expect(
			mcqOk.querySelector('a[href="/grading/att-g-1?from=class"]'),
		).not.toBeNull();

		const mcqLate = bodyOf("ca-mcq-late");
		expect(mcqLate.textContent).toContain("Đã nộp · trễ hạn");
		expect(mcqLate.textContent).toContain("Tự chấm · 2/3");

		const mcqFallback = bodyOf("ca-mcq-fallback");
		expect(mcqFallback.textContent).toContain("Đã nộp");
		expect(mcqFallback.textContent).toContain("Chưa nộp");
		expect(mcqFallback.textContent).not.toContain("Tự chấm");

		const mcqFlip = bodyOf("ca-mcq-flip");
		expect(mcqFlip.textContent).toContain("Tự chấm · 3/3");
		expect(mcqFlip.textContent).not.toContain("Chưa có bài nộp");
		expect(mcqFlip.textContent).not.toContain("Chưa nộp · quá hạn");

		const hybrid = bodyOf("ca-hybrid-977");
		expect(hybrid.textContent).toContain("Trắc nghiệm · 2/3");
		expect(hybrid.textContent).toContain("Chấm bài");
		expect(hybrid.textContent).toContain("Đã chấm · Band 6.5");
		expect(hybrid.textContent).not.toContain("Tự chấm");
		expect(hybrid.textContent).not.toContain("Chưa có bài nộp");
		expect(hybrid.textContent).not.toContain("Chưa nộp · quá hạn");

		const badBand = bodyOf("ca-invalid-band");
		expect(badBand.textContent).toContain("Chấm bài");
		expect(badBand.textContent).not.toContain("Band 9.5");

		const libGradable = bodyOf("ca-lib-gradable");
		expect(libGradable.textContent).toContain("Chấm bài");
		expect(
			libGradable.querySelector('a[href="/grading/att-lib-1?from=class"]'),
		).not.toBeNull();
	});

	it('"Cần chấm" lists only submissions a teacher must grade, not auto-graded quizzes', () => {
		const grammarPrompt: AssignmentPrompt = {
			id: "p-grammar-only",
			skill: "grammar",
			part: "g1",
			type: "mcq",
			task: "g1",
			genre: "",
			title: "Grammar Auto",
			band: "5.5",
			source: "",
			prompt: "",
			questions: [],
			note: "",
			status: "ready",
			createdAt: "2026-11-20T08:00:00.000Z",
		};
		currentDataFixture = {
			classAssignments: [
				{
					id: "ca-newer-mcq",
					classId: "cl-1",
					promptId: "p-grammar-only",
					hasGradableTask: false,
					title: "Bài MCQ tự chấm mới hơn",
					due: "2030-11-30",
					note: "",
					createdAt: "2026-11-26T12:00:00.000Z",
					targets: [
						{
							studentId: "st-1",
							submittedAt: "2026-11-26T12:30:00.000Z",
							attemptId: "att-mcq",
							gradedAt: null,
							band: null,
							correctCount: 3,
							totalQuestions: 3,
						},
					],
				},
				{
					id: "ca-older-writing",
					classId: "cl-1",
					promptId: "p-writing",
					hasGradableTask: true,
					title: "Bài Writing chờ chấm cũ hơn",
					due: "2030-11-30",
					note: "",
					createdAt: "2026-11-25T12:00:00.000Z",
					targets: [
						{
							studentId: "st-1",
							submittedAt: "2026-11-25T13:00:00.000Z",
							attemptId: "att-w-pending",
							gradedAt: null,
							band: null,
						},
					],
				},
			],
			assignmentPrompts: [...testPrompts, grammarPrompt],
			students: testStudents,
		};

		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				filter="to-grade"
			/>,
		);

		expect(
			screen.getByRole("article", { name: "Bài Writing chờ chấm cũ hơn" }),
		).toBeTruthy();
		expect(screen.queryByText("Bài MCQ tự chấm mới hơn")).toBeNull();
		expect(screen.getByTestId("assign-filter-to-grade").textContent).toContain(
			"(1)",
		);
	});

	it("hides Band label in graded status tag for communication classes while keeping Xem / sửa điểm link", () => {
		const commClass: ClassGroup = {
			...testClass,
			type: "communication",
			level: "",
			skills: [],
		};
		const gradedAssignment: ClassAssignment = {
			id: "ca-comm-graded",
			classId: commClass.id,
			promptId: "p-writing",
			title: "Bài nói giao tiếp",
			due: "2030-01-05",
			note: "",
			createdAt: "2026-09-20T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-20T10:00:00.000Z",
					attemptId: "att-comm-1",
					gradedAt: "2026-09-21T10:00:00.000Z",
					band: 6.5,
				},
			],
		};
		currentDataFixture = {
			classAssignments: [gradedAssignment],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};

		render(
			<ClassAssignmentsTab
				classGroup={commClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		expect(screen.getByText("Đã chấm")).toBeTruthy();
		expect(screen.queryByText(/Band 6\.5/)).toBeNull();
		expect(
			screen.getByRole("link", { name: "Xem / sửa điểm" }).getAttribute("href"),
		).toBe("/grading/att-comm-1?from=class");
	});

	it("hiển thị Đã chấm · XX/100 cho lớp giao tiếp khi target có gradeScale communication_100", () => {
		const commClass: ClassGroup = {
			...testClass,
			id: "cl-comm-100",
			name: "Giao tiếp Thang 100",
			type: "communication",
			level: "",
			skills: [],
		};
		const gradedAssignment: ClassAssignment = {
			id: "ca-comm-100",
			classId: commClass.id,
			promptId: "p-writing",
			title: "Bài viết giao tiếp thang 100",
			due: "2030-01-05",
			note: "",
			createdAt: "2026-09-20T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-20T10:00:00.000Z",
					attemptId: "att-comm-100",
					gradedAt: "2026-09-21T10:00:00.000Z",
					band: 84,
					gradeScale: "communication_100",
				},
			],
		};
		currentDataFixture = {
			classAssignments: [gradedAssignment],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};

		render(
			<ClassAssignmentsTab
				classGroup={commClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		expect(screen.getByText("Đã chấm · 84/100")).toBeTruthy();
		expect(screen.queryByText(/Band/)).toBeNull();
		expect(
			screen.getByRole("link", { name: "Xem / sửa điểm" }).getAttribute("href"),
		).toBe("/grading/att-comm-100?from=class");
	});

	it("hiển thị đầy đủ tiêu đề, metadata và tên học viên dài, không cắt chữ", () => {
		const hybridPrompt: AssignmentPrompt = {
			id: "p-hybrid-layout",
			skill: "reading",
			part: "p1",
			type: "info",
			task: "p1",
			genre: "",
			title:
				"Lesson 1 Homework 5.1 – Reading Passage & Vocabulary Extended Review",
			band: "6.5",
			source: "",
			prompt: "Read the passage.",
			questions: [],
			note: "",
			status: "ready",
			writing: {
				part: "task2",
				type: "opinion",
				prompt: "<p>Write a summary.</p>",
			},
			createdAt: "2026-12-06T10:00:00.000Z",
		};
		const longCa: ClassAssignment = {
			id: "ca-layout-1",
			classId: testClass.id,
			promptId: hybridPrompt.id,
			title: hybridPrompt.title,
			due: "2026-12-12",
			dueAt: new Date(Date.parse("2026-12-12T21:00:00+07:00")).toISOString(),
			sessionDate: "2026-12-06",
			note: "",
			createdAt: "2026-12-06T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-12-06T12:00:00.000Z",
					attemptId: "att-layout-1",
					gradedAt: null,
					band: null,
				},
			],
		};
		const longNamedStudents: Student[] = [
			{
				...testStudents[0],
				name: "Nguyễn Trần Minh Anh Phương Thảo",
			},
			testStudents[1],
		];
		currentDataFixture = {
			classAssignments: [longCa],
			assignmentPrompts: [...testPrompts, hybridPrompt],
			students: longNamedStudents,
			viewer: { role: "teacher", canAccessFinance: true },
		};

		const { container } = render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				run={vi.fn()}
				isPending={() => false}
				busy={false}
			/>,
		);

		const sectionEl = container.querySelector("section");
		expect(sectionEl).not.toBeNull();
		expect(sectionEl?.className).toContain("@container");
		expect(sectionEl?.className).toContain("[&>div:first-child]:flex-wrap");
		expect(sectionEl?.className).not.toContain(
			"max-sm:[&>div:first-child]:flex-wrap",
		);

		const titleEl = screen.getByTestId("assign-title-ca-layout-1");
		expect(titleEl.textContent).toBe(hybridPrompt.title);
		expect(titleEl.className).toContain("break-words");
		expect(titleEl.className).not.toContain("truncate");

		const metaEl = screen.getByTestId("assign-meta-ca-layout-1");
		expect(metaEl.textContent).toContain("Hạn 21:00 12/12/2026");
		expect(metaEl.textContent).toContain("1/1 đã nộp");
		expect(metaEl.textContent).toContain("Giao 1/2 HV");

		expect(screen.getByTestId("assign-group-2026-12-06").textContent).toContain(
			"Buổi Chủ Nhật, 06/12",
		);
		expect(screen.getByText("+ Writing")).toBeTruthy();

		const studentNameEl = screen.getByText("Nguyễn Trần Minh Anh Phương Thảo");
		expect(studentNameEl.className).toContain("break-words");
		expect(studentNameEl.className).not.toContain("truncate");

		const missingBar = screen.getByTestId(
			"assign-missing-students-ca-layout-1",
		);
		const missingTextWrap = missingBar.firstElementChild;
		expect(missingTextWrap?.className).toContain("basis-[12rem]");
	});

	it("shows Thu hồi only when 0 submitted (including paused class), hides for submitted or TA, and dispatches recall-class-assignment", async () => {
		const unsubmittedCa: ClassAssignment = {
			id: "ca-recall-0",
			classId: testClass.id,
			promptId: "p-ready",
			title: "Duplicate Practice 0 Submitted",
			due: "2030-12-10",
			inProgressCount: 1,
			note: "",
			createdAt: "2026-12-07T10:00:00.000Z",
			targets: [{ studentId: "st-1", submittedAt: null }],
		};
		const submittedCa: ClassAssignment = {
			id: "ca-recall-1",
			classId: testClass.id,
			promptId: "p-writing",
			title: "Submitted Assignment",
			due: "2030-12-10",
			note: "",
			createdAt: "2026-12-06T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: null,
					attemptId: "att-sub-1",
					gradedAt: null,
					band: null,
				},
			],
		};
		currentDataFixture = {
			classAssignments: [unsubmittedCa, submittedCa],
			assignmentPrompts: testPrompts,
			students: testStudents,
			viewer: { role: "teacher", canAccessFinance: true },
		};
		mockDispatch.mockResolvedValue({
			kind: "refreshed",
			id: "ca-recall-0",
			deletedDraftCount: 1,
		});

		const { rerender } = render(
			<ClassAssignmentsTab
				classGroup={{ ...testClass, status: "paused" }}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByTestId("assign-menu-ca-recall-1"));
		await screen.findByTestId("edit-deadline-btn-ca-recall-1");
		expect(
			screen.queryByTestId("recall-assignment-btn-ca-recall-1"),
		).toBeNull();
		fireEvent.click(screen.getByTestId("assign-menu-ca-recall-1"));

		fireEvent.click(screen.getByTestId("assign-menu-ca-recall-0"));
		fireEvent.click(
			await screen.findByTestId("recall-assignment-btn-ca-recall-0"),
		);
		const dialog = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		expect(dialog.textContent).toContain("1 học viên đang làm dở");
		fireEvent.click(screen.getByRole("button", { name: "Thu hồi bài tập" }));
		await waitFor(() => {
			expect(mockDispatch).toHaveBeenCalledWith({
				type: "recall-class-assignment",
				classId: testClass.id,
				assignmentId: "ca-recall-0",
			});
		});

		// TA role cannot recall
		currentDataFixture = {
			...currentDataFixture,
			viewer: { role: "ta", canAccessFinance: false },
		};
		rerender(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("assign-menu-ca-recall-0")).toBeNull();
	});

	it("shows Đổi hạn even when doneCount > 0 and on paused class, hides for TA, and returns focus to the row menu", async () => {
		const caUnsubmitted: ClassAssignment = {
			id: "ca-dl-0",
			classId: testClass.id,
			promptId: "p-ready",
			title: "Deadline Target 0 Submitted",
			due: "2030-12-20",
			dueAt: "2030-12-20T16:59:00.000Z",
			note: "",
			createdAt: "2026-09-12T10:00:00.000Z",
			targets: [{ studentId: "st-1", submittedAt: null }],
		};
		const caSubmitted: ClassAssignment = {
			id: "ca-dl-1",
			classId: testClass.id,
			promptId: "p-writing",
			title: "Deadline Target With Submission",
			due: "2030-12-20",
			dueAt: "2030-12-20T16:59:00.000Z",
			note: "",
			createdAt: "2026-09-10T10:00:00.000Z",
			targets: [
				{
					studentId: "st-1",
					submittedAt: "2026-09-11T10:00:00.000Z",
					attemptId: "att-dl-1",
				},
				{ studentId: "st-2", submittedAt: null },
			],
		};

		currentDataFixture = {
			classAssignments: [caUnsubmitted, caSubmitted],
			assignmentPrompts: testPrompts,
			students: testStudents,
			viewer: { role: "class_teacher", canAccessFinance: false },
		};
		mockDispatch.mockResolvedValue({
			kind: "refreshed",
			id: "ca-dl-1",
			due: "2030-12-28",
			dueAt: "2030-12-28T14:00:00.000Z",
			changed: true,
			notifiedStudentCount: 1,
		});

		const { rerender } = render(
			<ClassAssignmentsTab
				classGroup={{ ...testClass, status: "paused" }}
				onOpenAssignModal={vi.fn()}
			/>,
		);

		expect(screen.getByTestId("assign-menu-ca-dl-0")).toBeTruthy();
		fireEvent.click(screen.getByTestId("assign-menu-ca-dl-1"));
		const editSubmitted = await screen.findByTestId(
			"edit-deadline-btn-ca-dl-1",
		);
		expect(screen.queryByTestId("recall-assignment-btn-ca-dl-1")).toBeNull();
		fireEvent.click(editSubmitted);
		const dialog = await screen.findByRole("dialog", {
			name: "Đổi hạn nộp bài tập",
		});
		expect(dialog.textContent).toContain("1/2 đã nộp");

		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "28/12/2030" },
		});
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "21:00" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(mockDispatch).toHaveBeenCalledWith({
				type: "update-class-assignment-deadline",
				classId: testClass.id,
				assignmentId: "ca-dl-1",
				due: "2030-12-28",
				dueTime: "21:00",
				notifyStudents: true,
			});
		});

		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Đổi hạn nộp bài tập" }),
			).toBeNull();
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(
				screen.getByTestId("assign-menu-ca-dl-1"),
			);
		});

		// TA role must NOT see Đổi hạn
		currentDataFixture = {
			...currentDataFixture,
			viewer: { role: "ta", canAccessFinance: false },
		};
		rerender(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("assign-menu-ca-dl-0")).toBeNull();
		expect(screen.queryByTestId("assign-menu-ca-dl-1")).toBeNull();
	});

	it("groups by session with unlinked assignments first, and scopes to one session", () => {
		const base = testAssignments[0];
		const onOpenSession = vi.fn();
		currentDataFixture = {
			classAssignments: [
				{ ...base, id: "ca-old", title: "Old", sessionDate: "2026-12-07" },
				{ ...base, id: "ca-new", title: "New", sessionDate: "2026-12-14" },
				{ ...base, id: "ca-free", title: "Free", sessionDate: null },
			],
			assignmentPrompts: testPrompts,
			students: testStudents,
		};
		const { container, rerender } = render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				onOpenSession={onOpenSession}
			/>,
		);
		expect(
			[...container.querySelectorAll("#assigned-list h3")].map(
				(h) => h.textContent,
			),
		).toEqual([
			"Chưa gắn với buổi nào",
			"Buổi Thứ Hai, 14/12",
			"Buổi Thứ Hai, 07/12",
		]);
		fireEvent.click(
			screen.getByRole("button", { name: "Mở buổi Thứ Hai, 07/12" }),
		);
		expect(onOpenSession).toHaveBeenCalledWith("2026-12-07");

		rerender(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				sessionDateISO="2026-12-14"
			/>,
		);
		expect(
			screen
				.getAllByRole("article")
				.map((el) => el.querySelector("h4")?.textContent),
		).toEqual(["New"]);
	});

	it("shows only students awaiting a grade in larger classes until expanded", () => {
		const students = Array.from({ length: 5 }, (_, i) => ({
			...testStudents[0],
			id: `st-l-${i}`,
			name: `Học viên ${i}`,
		}));
		currentDataFixture = {
			classAssignments: [
				{
					id: "ca-large",
					classId: "cl-1",
					promptId: "p-writing",
					title: "Large",
					due: "2030-01-05",
					note: "",
					createdAt: "2026-09-20T10:00:00.000Z",
					targets: students.map((st, i) =>
						i === 3
							? {
									studentId: st.id,
									submittedAt: "2026-09-20T10:00:00.000Z",
									attemptId: "att-l",
									gradedAt: null,
									band: null,
								}
							: { studentId: st.id, submittedAt: null },
					),
				},
			],
			assignmentPrompts: testPrompts,
			students,
		};
		const { container } = render(
			<ClassAssignmentsTab
				classGroup={{ ...testClass, studentIds: students.map((s) => s.id) }}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(container.querySelectorAll(".sub-row")).toHaveLength(1);
		expect(
			screen.getByRole("link", { name: "Chấm bài của Học viên 3" }),
		).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Xem tất cả 5 học viên" }),
		);
		expect(container.querySelectorAll(".sub-row")).toHaveLength(5);
	});

	it("says when a test paper opens and lets the teacher open it early", () => {
		const locked: ClassAssignment = {
			...(testAssignments[2] as ClassAssignment),
			id: "ca-locked",
			sessionDate: "2029-12-30",
			examLock: { opensAt: "2029-12-30T12:00:00.000Z" },
		};
		currentDataFixture = {
			...currentDataFixture,
			classAssignments: [testAssignments[2] as ClassAssignment, locked],
		};
		const view = render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(screen.getByTestId("assign-meta-ca-locked").textContent).toContain(
			"Chưa mở · Tự mở lúc 19:00 30/12/2029",
		);
		expect(screen.queryByTestId("release-assignment-btn-ca-open")).toBeNull();
		fireEvent.click(screen.getByTestId("release-assignment-btn-ca-locked"));
		expect(
			screen.getByRole("dialog", { name: "Mở bài thi sớm?" }),
		).toBeTruthy();
		view.unmount();

		currentDataFixture = {
			...currentDataFixture,
			viewer: { role: "ta", canAccessFinance: false },
		};
		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
			/>,
		);
		expect(screen.queryByTestId("release-assignment-btn-ca-locked")).toBeNull();
	});
});

describe("a test given to the class", () => {
	const part = (
		position: number,
		promptId: string,
		targets: ClassAssignment["targets"],
	): ClassAssignment => ({
		id: `k-${position}`,
		classId: "cl-1",
		promptId,
		title: testPrompts.find((p) => p.id === promptId)?.title ?? "",
		due: "2030-01-05",
		note: "",
		createdAt: "2026-09-20T10:00:00.000Z",
		testDelivery: { key: "k", title: "Đề tổng hợp", position },
		targets,
	});
	const done = (studentId: string, attemptId: string) => ({
		studentId,
		submittedAt: "2026-09-21T10:00:00.000Z",
		attemptId,
	});
	const open = (studentId: string) => ({ studentId, submittedAt: null });
	const show = (assignments: ClassAssignment[], run = vi.fn()) => {
		currentDataFixture = {
			classAssignments: assignments,
			assignmentPrompts: testPrompts,
			students: testStudents,
		};
		render(
			<ClassAssignmentsTab
				classGroup={testClass}
				onOpenAssignModal={vi.fn()}
				run={run}
			/>,
		);
		return run;
	};

	it("is one block with one menu, and each part keeps its own grading", async () => {
		show([
			part(0, "p-reading", [done("st-1", "r1"), open("st-2")]),
			part(1, "p-writing", [done("st-1", "w1"), open("st-2")]),
		]);
		expect(screen.getAllByTestId(/^assign-menu-/)).toHaveLength(1);
		expect(screen.getByTestId("assign-title-k-0").textContent).toBe(
			"Đề tổng hợp",
		);
		expect(screen.getByTestId("assign-meta-k-0").textContent).toContain(
			"Bộ đề · 2 phần",
		);
		// Học viên đã xong cả hai phần được tính là một lượt nộp.
		expect(screen.getByTestId("assign-meta-k-0").textContent).toContain(
			"1/2 đã nộp",
		);
		const second = screen.getByTestId("assign-part-k-1");
		expect(second.textContent).toContain("Phần 2: Writing Task 2 — Grade");
		expect(
			screen
				.getByRole("link", { name: "Chấm bài của Nguyễn Văn A" })
				.getAttribute("href"),
		).toContain("/grading/w1");
		fireEvent.click(screen.getByTestId("assign-menu-k-0"));
		expect(await screen.findByTestId("edit-deadline-btn-k-0")).toBeTruthy();
		expect(screen.queryByTestId("recall-assignment-btn-k-0")).toBeNull();
	});

	it("offers to add the students who lack any part", () => {
		const run = show([
			part(0, "p-reading", [open("st-1"), open("st-2")]),
			part(1, "p-writing", [open("st-1")]),
		]);
		expect(
			screen.getByTestId("assign-missing-students-k-0").textContent,
		).toContain("Còn 1 học viên chưa được giao: Trần Thị B");
		fireEvent.click(screen.getByRole("button", { name: "Giao bổ sung" }));
		expect(run.mock.calls[0]?.[1]).toEqual({
			type: "add-class-assignment-targets",
			classId: "cl-1",
			assignmentId: "k-0",
			studentIds: ["st-2"],
		});
	});
});
