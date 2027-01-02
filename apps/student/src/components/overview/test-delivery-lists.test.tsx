// @vitest-environment jsdom

import type {
	StudentAssignment,
	StudentClass,
	StudentClassDetail,
	StudentSessionDetailResponse,
} from "@teacher-os/api/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClassAssignmentTable } from "@/components/class/class-assignment-table";
import { ClassDetailView } from "@/components/class/class-detail-view";
import { ClassLessonList } from "@/components/class/class-lesson-list";
import { SessionDetailView } from "@/components/class/session-detail-view";
import { selectNextTaskHero } from "@/lib/student-overview-selectors";
import { AssignmentList } from "./assignment-list";
import { ClassCard } from "./class-card";
import { NextTaskHero } from "./next-task-hero";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		search: _search,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: unknown;
	}) => (
		<a
			href={Object.entries(params ?? {}).reduce(
				(acc, [k, v]) => acc.replace(`$${k}`, v),
				to,
			)}
			{...props}
		>
			{children}
		</a>
	),
}));

afterEach(cleanup);

const TODAY = "2026-12-10";
const NOW = new Date("2026-12-10T03:00:00Z");
const NOW_MS = NOW.getTime();
const DATE = "2026-12-12";

const TEACHER = { name: "Cô Lan", email: "lan@test.local", image: null };

function part(
	position: number,
	overrides: Partial<StudentAssignment> = {},
): StudentAssignment {
	return {
		id: `ca-${position}`,
		title: `Đề số ${position + 1}`,
		source: "class_assignment",
		classId: "cls-1",
		className: "Lớp A",
		due: "2026-12-12",
		submittedAt: null,
		scores: null,
		sessionDate: DATE,
		testDelivery: { key: "key-1", title: "Đề giữa khóa", position },
		...overrides,
	};
}

/** Bộ 3 phần khác kỹ năng, đã nộp 1, cùng một bài giao lẻ. */
const ASSIGNMENTS: StudentAssignment[] = [
	part(0, { skill: "reading", submittedAt: "2026-12-09T01:00:00Z" }),
	part(1, { skill: "writing" }),
	part(2, { skill: "listening" }),
	{
		id: "ca-alone",
		title: "Bài lẻ",
		source: "class_assignment",
		classId: "cls-1",
		className: "Lớp A",
		due: "2026-12-30",
		submittedAt: null,
		scores: null,
		skill: "reading",
		sessionDate: DATE,
	},
];

const CLASS: StudentClass = {
	id: "cls-1",
	name: "Lớp A",
	type: "ielts",
	level: "IELTS 6.5",
	mode: "Online",
	schedule: "",
	sessionsDone: 1,
	sessionsTotal: 8,
	status: "active",
	nextSession: null,
	enrollmentId: "enr-1",
	enrollmentStatus: "active",
	teacher: TEACHER,
};

const LESSON: StudentClassDetail["lessons"][number] = {
	id: "l-1",
	date: DATE,
	day: 6,
	time: "19:00",
	dur: 90,
	status: "upcoming",
	topic: "Ôn tập",
};

const DETAIL: StudentClassDetail = {
	class: { ...CLASS, startDate: "2026-11-01" },
	lessons: [LESSON],
	assignments: ASSIGNMENTS,
};

/** Cả bộ là một dòng dẫn tới trang bộ đề; không phần nào đứng riêng. */
function expectOneTestRow(scope = within(document.body)) {
	const links = scope.getAllByRole("link", { name: "Mở bộ đề: Đề giữa khóa" });
	expect(links).toHaveLength(1);
	expect(links[0]?.getAttribute("href")).toBe("/learn/tests/key-1");
	expect(scope.getByText(/Bộ đề · 1\/3 phần/)).toBeTruthy();
	expect(scope.queryByText(/Đề số \d/)).toBeNull();
	expect(
		scope.getByRole("link", { name: "Làm bài: Bài lẻ" }).getAttribute("href"),
	).toBe("/learn/quizzes/ca-alone");
}

describe("a given test in the student lists", () => {
	it("is one row in the assignment list and counts once per tab", () => {
		render(
			<AssignmentList
				assignments={ASSIGNMENTS}
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expectOneTestRow();
		const count = (name: string) =>
			screen.getByRole("tab", { name }).textContent?.replace(name, "");
		expect(count("Tất cả")).toBe("2");
		expect(count("Sắp đến hạn")).toBe("1");
		expect(count("Đã nộp")).toBe("0");
	});

	it("is one row on the class card", () => {
		render(
			<ClassCard
				cls={CLASS}
				assignments={ASSIGNMENTS}
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expectOneTestRow();
	});

	it("is one row in the class table and offers to continue", () => {
		render(
			<ClassAssignmentTable
				assignments={ASSIGNMENTS}
				classType="ielts"
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expectOneTestRow();
		expect(
			screen.getByRole("link", { name: "Mở bộ đề: Đề giữa khóa" }).textContent,
		).toBe("Làm tiếp");
	});

	it("is one row in the session of the class journey", () => {
		render(
			<ClassLessonList
				classId="cls-1"
				classType="ielts"
				lessons={[LESSON]}
				assignments={ASSIGNMENTS}
				todayISO={TODAY}
				now={NOW}
			/>,
		);
		expectOneTestRow();
	});

	it("is one row on the session page, also in its count", () => {
		const detail: StudentSessionDetailResponse = {
			class: {
				id: "cls-1",
				name: "Lớp A",
				type: "ielts",
				level: "IELTS 6.5",
				mode: "Online",
				status: "active",
				teacher: TEACHER,
			},
			session: { ...LESSON, sessionNumber: 1, totalTeachingSessions: 8 },
			curriculum: null,
			lectures: [],
			homeworkMaterials: [],
			assignments: ASSIGNMENTS,
			prevSessionDate: null,
			nextSessionDate: null,
		};
		render(<SessionDetailView detail={detail} todayISO={TODAY} now={NOW} />);
		const section = within(screen.getByTestId("session-assignments-section"));
		expectOneTestRow(section);
		expect(section.getByText("2")).toBeTruthy();
	});

	it("counts once in the class totals and the to-do banner", () => {
		render(<ClassDetailView detail={DETAIL} todayISO={TODAY} now={NOW} />);
		const banner = within(screen.getByRole("region", { name: "Việc cần làm" }));
		expect(banner.getByText(/Bạn còn 2 bài chưa làm/)).toBeTruthy();
		expect(banner.getByRole("link").getAttribute("href")).toBe(
			"/learn/tests/key-1",
		);
		expect(screen.getByText("0/2")).toBeTruthy();
	});

	it("is the next task under its own name", () => {
		const data = selectNextTaskHero(ASSIGNMENTS, TODAY, NOW_MS);
		expect(data.totalPending).toBe(2);
		expect(data.dueSoonCount).toBe(1);
		render(<NextTaskHero data={data} vocabDueCount={0} />);
		expect(screen.getByText("Đề giữa khóa")).toBeTruthy();
		expect(screen.getByText("Bộ đề · 1/3 phần")).toBeTruthy();
		expect(
			screen.getByRole("link", { name: "Làm tiếp" }).getAttribute("href"),
		).toBe("/learn/tests/key-1");
	});
});
