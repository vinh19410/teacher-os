// @vitest-environment jsdom

import type {
	StudentAssignment,
	StudentClass,
} from "@teacher-os/api/contracts";
import { ZOOM_JOIN_ERROR_CODES } from "@teacher-os/api/zoom-window";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { requestStudentZoomJoin } from "@/lib/repos/student";
import { ClassCard } from "./class-card";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
	}) => {
		const href =
			typeof to === "string"
				? Object.entries(params ?? {}).reduce(
						(acc, [k, v]) => acc.replace(`$${k}`, v),
						to,
					)
				: String(to);
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

vi.mock("sonner", () => ({
	toast: {
		info: vi.fn(),
		error: vi.fn(),
		success: vi.fn(),
	},
}));

vi.mock("@/lib/repos/student", async (importOriginal) => {
	const mod = await importOriginal<typeof import("@/lib/repos/student")>();
	return {
		...mod,
		requestStudentZoomJoin: vi.fn(),
	};
});

const INSIDE_WINDOW_MS = Date.parse("2026-11-22T11:45:00Z"); // 18:45 VN
const TOO_EARLY_MS = Date.parse("2026-11-22T10:00:00Z"); // 17:00 VN

afterEach(cleanup);

function makeClass(overrides: Partial<StudentClass> = {}): StudentClass {
	return {
		id: "cls-1",
		name: "IELTS 6.5",
		type: "ielts",
		level: "IELTS 6.5",
		mode: "1:1",
		schedule: '{"days":[1,4],"start":"19:00","end":"20:30"}',
		sessionsDone: 2,
		sessionsTotal: 10,
		status: "active",
		nextSession: null,
		enrollmentId: "enr-1",
		enrollmentStatus: "active",
		teacher: {
			name: "Cô Lan",
			email: "lan@test.local",
			image: null,
		},
		...overrides,
	};
}

describe("ClassCard — paused class state (#694)", () => {
	it("shows Tạm dừng badge and disables Tham gia lớp when invited to a paused class", () => {
		const onAccept = vi.fn();
		render(
			<ClassCard
				cls={makeClass({
					status: "paused",
					enrollmentStatus: "invited",
				})}
				onAccept={onAccept}
			/>,
		);

		expect(screen.getByText("Tạm dừng")).toBeTruthy();
		expect(
			screen.getByText("Lớp đang tạm dừng — chưa thể tham gia"),
		).toBeTruthy();

		const joinBtn = screen.getByRole("button", { name: "Tham gia lớp" });
		expect((joinBtn as HTMLButtonElement).disabled).toBe(true);
		fireEvent.click(joinBtn);
		expect(onAccept).not.toHaveBeenCalled();
	});

	it("shows Lớp đang tạm dừng instead of Chưa có lịch buổi tới while keeping class link and assignments accessible", () => {
		const assignment: StudentAssignment = {
			id: "asg-1",
			title: "Essay Practice",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			due: "2026-11-25",
			submittedAt: null,
			scores: null,
		};

		render(
			<ClassCard
				cls={makeClass({
					status: "paused",
					enrollmentStatus: "active",
					nextSession: null,
				})}
				assignments={[assignment]}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		expect(screen.getByText("Tạm dừng")).toBeTruthy();
		expect(screen.getByText("Lớp đang tạm dừng")).toBeTruthy();
		expect(screen.queryByText("Chưa có lịch buổi tới")).toBeNull();
		expect(
			screen.getByRole("link", { name: "IELTS 6.5" }).getAttribute("href"),
		).toBe("/classes/cls-1");
		expect(screen.getByText("Essay Practice")).toBeTruthy();
	});
});

describe("ClassCard — Zoom join button", () => {
	let openSpy: ReturnType<typeof vi.spyOn>;

	beforeEach(() => {
		vi.clearAllMocks();
		openSpy = vi.spyOn(window, "open");
	});

	afterEach(() => {
		openSpy.mockRestore();
	});

	it("renders prominent 'Vào lớp (Zoom)' button with z-10 above stretched card link and opens Zoom inside window", async () => {
		const fakeWin = {
			opener: window as Window | null,
			closed: false,
			close: vi.fn(),
			location: { assign: vi.fn() },
		};
		openSpy.mockReturnValue(fakeWin as unknown as Window);
		vi.mocked(requestStudentZoomJoin).mockResolvedValueOnce({
			ok: true,
			data: {
				joinUrl: "https://zoom.us/j/123456789",
				openAt: "2026-11-22T11:30:00.000Z",
				closeAt: "2026-11-22T13:30:00.000Z",
			},
		});

		render(
			<ClassCard
				cls={makeClass({
					status: "active",
					enrollmentStatus: "active",
					nextSession: {
						date: "2026-11-22",
						time: "19:00",
						dur: 90,
						topic: "Speaking Part 2",
						hasZoom: true,
					},
				})}
				zoomNowMs={INSIDE_WINDOW_MS}
			/>,
		);

		const meetBtn = screen.getByRole("button", {
			name: "Vào lớp (Zoom)",
		});
		expect(meetBtn.className).toContain("relative");
		expect(meetBtn.className).toContain("z-10");

		fireEvent.click(meetBtn);

		await waitFor(() => {
			expect(requestStudentZoomJoin).toHaveBeenCalledWith(
				"cls-1",
				"2026-11-22",
			);
			expect(fakeWin.location.assign).toHaveBeenCalledWith(
				"https://zoom.us/j/123456789",
			);
		});
	});

	it("shows info toast when clicking 'Vào lớp (Zoom)' outside window", async () => {
		const msg =
			"Chưa đến giờ vào lớp. Link Zoom chỉ mở từ 18:30 đến 20:30 ngày 22/11/2026 (được vào sớm 30 phút).";
		vi.mocked(requestStudentZoomJoin).mockResolvedValueOnce({
			ok: false,
			status: 403,
			error: {
				error: msg,
				code: ZOOM_JOIN_ERROR_CODES.TOO_EARLY,
			},
		});

		render(
			<ClassCard
				cls={makeClass({
					status: "active",
					enrollmentStatus: "active",
					nextSession: {
						date: "2026-11-22",
						time: "19:00",
						dur: 90,
						topic: "Speaking Part 2",
						hasZoom: true,
					},
				})}
				zoomNowMs={TOO_EARLY_MS}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Vào lớp (Zoom)" }));

		await waitFor(() => {
			expect(toast.info).toHaveBeenCalledWith(msg);
		});
		expect(openSpy).not.toHaveBeenCalled();
	});

	it("does not render Zoom button when nextSession.hasZoom is false/absent and joinUrl is null", () => {
		render(
			<ClassCard
				cls={makeClass({
					nextSession: {
						date: "2026-11-22",
						time: "19:00",
						topic: "Speaking Part 2",
						hasZoom: false,
						joinUrl: null,
					},
				})}
			/>,
		);

		expect(screen.queryByRole("button", { name: "Vào lớp (Zoom)" })).toBeNull();
	});

	it("does not render Zoom button when class is paused even if nextSession hasZoom", () => {
		render(
			<ClassCard
				cls={makeClass({
					status: "paused",
					enrollmentStatus: "active",
					nextSession: {
						date: "2026-11-22",
						time: "19:00",
						topic: "Speaking Part 2",
						hasZoom: true,
					},
				})}
			/>,
		);

		expect(screen.queryByRole("button", { name: "Vào lớp (Zoom)" })).toBeNull();
	});

	it("does not render Zoom button when enrollmentStatus is invited", () => {
		render(
			<ClassCard
				cls={makeClass({
					status: "active",
					enrollmentStatus: "invited",
					nextSession: {
						date: "2026-11-22",
						time: "19:00",
						topic: "Speaking Part 2",
						hasZoom: true,
					},
				})}
				onAccept={vi.fn()}
			/>,
		);

		expect(screen.queryByRole("button", { name: "Vào lớp (Zoom)" })).toBeNull();
	});
});

describe("ClassCard — communication vs IELTS class type", () => {
	it("hides level tag and Band scores on graded assignments for communication classes", () => {
		const gradedAssignment: StudentAssignment = {
			id: "asg-comm-1",
			title: "Speaking Dialogue",
			source: "class_assignment",
			classId: "cls-comm",
			className: "Tiếng Anh Giao Tiếp",
			due: "2026-11-25",
			submittedAt: "2026-11-20T01:00:00Z",
			gradedAt: "2026-11-20T02:00:00Z",
			scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
		};

		render(
			<ClassCard
				cls={makeClass({
					id: "cls-comm",
					name: "Tiếng Anh Giao Tiếp",
					type: "communication",
					level: "IELTS 6.5",
				})}
				assignments={[gradedAssignment]}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		expect(screen.queryByText("IELTS 6.5")).toBeNull();
		expect(screen.getByText("1:1")).toBeTruthy();
		expect(screen.getByText("Đã chấm")).toBeTruthy();
		expect(screen.queryByText(/Điểm:/)).toBeNull();
	});

	it("preserves level tag and Band score label for IELTS classes", () => {
		const gradedAssignment: StudentAssignment = {
			id: "asg-ielts-1",
			title: "Writing Task 2",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			due: "2026-11-25",
			submittedAt: "2026-11-20T01:00:00Z",
			gradedAt: "2026-11-20T02:00:00Z",
			scores: { task: 7, coherence: 7, lexical: 7, grammar: 7 },
		};

		render(
			<ClassCard
				cls={makeClass({
					type: "ielts",
					level: "IELTS 6.5",
				})}
				assignments={[gradedAssignment]}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		expect(screen.getAllByText("IELTS 6.5").length).toBeGreaterThanOrEqual(1);
		expect(screen.getByText("Điểm: 7")).toBeTruthy();
	});
});

describe("ClassCard — teacher privacy", () => {
	it("shows teacher name without rendering teacher email even if present in payload", () => {
		render(<ClassCard cls={makeClass()} />);

		expect(screen.getByText("Cô Lan")).toBeTruthy();
		expect(screen.queryByText("lan@test.local")).toBeNull();
	});
});

describe("ClassCard — responsive assignment rows (#1448)", () => {
	it("uses @container + divide-y dividers and stacks rows before @md without bare flex-1/basis-48", () => {
		const assignments: StudentAssignment[] = [
			{
				id: "asg-r1",
				title: "Đọc hiểu: Một ngày của An",
				source: "class_assignment",
				classId: "cls-1",
				className: "IELTS 6.5",
				due: "2026-11-25",
				submittedAt: null,
				scores: null,
			},
			{
				id: "asg-r2",
				title: "Nghe điền từ: Trái cây lạ",
				source: "class_assignment",
				classId: "cls-1",
				className: "IELTS 6.5",
				due: "2026-11-26",
				submittedAt: null,
				scores: null,
			},
		];

		render(
			<ClassCard
				cls={makeClass()}
				assignments={assignments}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		const firstLink = screen.getByRole("link", {
			name: "Làm bài: Đọc hiểu: Một ngày của An",
		});
		const listContainer = firstLink.parentElement;
		expect(listContainer).not.toBeNull();
		const containerClasses = listContainer?.className.split(/\s+/) ?? [];
		expect(containerClasses).toContain("@container");
		expect(containerClasses).toContain("divide-y");
		expect(containerClasses).toContain("divide-border");

		const row = firstLink.firstElementChild as HTMLElement;
		const rowClasses = row.className.split(/\s+/);
		expect(rowClasses).toContain("flex-col");
		expect(rowClasses).toContain("@md:flex-row");
		expect(rowClasses).toContain("@md:flex-wrap");
		expect(rowClasses).not.toContain("first:border-t-0");

		const titleEl = within(row).getByText("Đọc hiểu: Một ngày của An");
		const titleClasses = titleEl.className.split(/\s+/);
		expect(titleClasses).toContain("wrap-anywhere");
		expect(titleClasses).toContain("@md:truncate");

		const titleWrapper = titleEl.parentElement as HTMLElement;
		const wrapperClasses = titleWrapper.className.split(/\s+/);
		expect(wrapperClasses).toContain("min-w-0");
		expect(wrapperClasses).toContain("@md:flex-1");
		expect(wrapperClasses).toContain("@md:basis-48");
		expect(wrapperClasses).not.toContain("flex-1");
		expect(wrapperClasses).not.toContain("basis-48");
	});

	it("wraps long waiting-for-grade and late-waiting badges with rounded-xl and max-w-full", () => {
		const waiting: StudentAssignment = {
			id: "asg-wait",
			title: "Viết Task 2: Học từ xa",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			skill: "writing",
			due: "2026-11-25",
			submittedAt: "2026-11-20T01:00:00Z",
			gradedAt: null,
			scores: null,
		};
		const lateWaiting: StudentAssignment = {
			id: "asg-late",
			title: "Viết Task 1: Biểu đồ năng lượng",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			skill: "writing",
			due: "2026-11-19",
			dueAt: "2026-11-19T16:59:59.000Z",
			submittedAt: "2026-11-20T01:00:00Z",
			gradedAt: null,
			scores: null,
		};

		render(
			<ClassCard
				cls={makeClass()}
				assignments={[waiting, lateWaiting]}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		for (const label of [
			"Đã nộp — Đang chờ giáo viên chấm",
			"Đã nộp trễ — Đang chờ giáo viên chấm",
		]) {
			const badge = screen.getByText(label);
			const classes = badge.className.split(/\s+/);
			expect(classes).toContain("max-w-full");
			expect(classes).toContain("wrap-anywhere");
			expect(classes).toContain("rounded-xl");
			expect(classes).toContain("text-left");
			expect(classes).not.toContain("flex-none");
			expect(classes).not.toContain("rounded-full");
		}
	});

	it("omits the due-text span when dueText is empty and allows unbroken free-text due/title to wrap", () => {
		const noDue: StudentAssignment = {
			id: "asg-nodue",
			title: "Superlongunbrokenassignmenttitlewithoutanyspacesatall",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			skill: "reading",
			due: "",
			submittedAt: "2026-11-20T01:00:00Z",
			scores: null,
		};
		const freeTextDue: StudentAssignment = {
			id: "asg-freetext",
			title: "Bài đọc hiểu học thuật",
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			due: "Choxacdinhthoigiancuthekhongcodaucachnay",
			submittedAt: null,
			scores: null,
		};

		render(
			<ClassCard
				cls={makeClass()}
				assignments={[noDue, freeTextDue]}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		const badgeNoDue = screen.getByText("Đã nộp");
		const metaNoDue = badgeNoDue.parentElement as HTMLElement;
		expect(metaNoDue.children).toHaveLength(1);

		const longTitle = screen.getByText(
			"Superlongunbrokenassignmenttitlewithoutanyspacesatall",
		);
		expect(longTitle.className.split(/\s+/)).toContain("wrap-anywhere");

		const dueSpan = screen.getByText(
			"Choxacdinhthoigiancuthekhongcodaucachnay",
		);
		const dueClasses = dueSpan.className.split(/\s+/);
		expect(dueClasses).toContain("min-w-0");
		expect(dueClasses).toContain("max-w-full");
		expect(dueClasses).toContain("wrap-anywhere");
	});

	it("preserves multi-part test row subtitle and /learn/tests/$deliveryKey link inside the title block", () => {
		const parts: StudentAssignment[] = [0, 1, 2].map((position) => ({
			id: `tp-${position}`,
			title: `Phần ${position + 1}`,
			source: "class_assignment",
			classId: "cls-1",
			className: "IELTS 6.5",
			skill: position === 0 ? "reading" : "writing",
			due: "2026-11-25",
			submittedAt: position === 0 ? "2026-11-20T01:00:00Z" : null,
			scores: null,
			testDelivery: { key: "key-1", title: "Đề giữa khóa", position },
		}));

		render(
			<ClassCard
				cls={makeClass()}
				assignments={parts}
				todayISO="2026-11-20"
				nowMs={new Date("2026-11-20T03:00:00Z").getTime()}
			/>,
		);

		const testLink = screen.getByRole("link", {
			name: "Mở bộ đề: Đề giữa khóa",
		});
		expect(testLink.getAttribute("href")).toBe("/learn/tests/key-1");
		const titleEl = within(testLink).getByText("Đề giữa khóa");
		const progressEl = within(testLink).getByText("Bộ đề · 1/3 phần");
		expect(titleEl.parentElement).toBe(progressEl.parentElement);
		expect(titleEl.parentElement?.className.split(/\s+/)).toContain(
			"@md:basis-48",
		);
	});
});

describe("ClassCard — course progress (#1447)", () => {
	it("renders Buổi 0/5 with 0% progress bar when no session is held", () => {
		const { container } = render(
			<ClassCard cls={makeClass({ sessionsDone: 0, sessionsTotal: 5 })} />,
		);

		expect(screen.getByText("Buổi 0/5")).toBeTruthy();
		const bar = container.querySelector('[aria-hidden="true"] > div');
		expect(bar?.getAttribute("style")).toContain("width: 0%");
	});

	it("renders Buổi 2/5 with 40% progress bar when 2 sessions are held", () => {
		const { container } = render(
			<ClassCard cls={makeClass({ sessionsDone: 2, sessionsTotal: 5 })} />,
		);

		expect(screen.getByText("Buổi 2/5")).toBeTruthy();
		const bar = container.querySelector('[aria-hidden="true"] > div');
		expect(bar?.getAttribute("style")).toContain("width: 40%");
	});
});
