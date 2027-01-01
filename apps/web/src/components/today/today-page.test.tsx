// @vitest-environment jsdom

import type {
	GradingQueueItemV2,
	KernelSnapshot,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	lessonRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { Route } from "@/routes/_auth/dashboard";

const Dashboard = (Route as unknown as { component: () => React.ReactNode })
	.component;

const TODAY = "2026-10-07";
const NO_REMINDERS = {
	date: TODAY,
	attendance: { pending: 0, today: 0, overdue: 0, items: [] },
	overdueGrading: { count: 0, writing: 0, speaking: 0 },
	tuition: { students: 3, outstanding: 1_500_000 },
	studyPackClassIds: [] as string[],
};

const HOURS_AGO = (hours: number) =>
	new Date(
		new Date(`${TODAY}T10:00:00+07:00`).getTime() - hours * 3_600_000,
	).toISOString();

function submission(
	attemptId: string,
	overrides: Partial<GradingQueueItemV2> = {},
): GradingQueueItemV2 {
	return {
		attemptId,
		mode: "assignment",
		classId: "cl-1",
		className: "Lớp sáng",
		title: "Bài viết",
		due: "2099-01-01",
		student: { id: "st-1", name: "Học viên Một" },
		skill: "writing",
		part: "task2",
		submittedAt: HOURS_AGO(2),
		grade: null,
		...overrides,
	};
}

function lessonAt(
	id: string,
	overrides: Partial<Parameters<typeof lessonRow>[0]> = {},
) {
	return lessonRow({ id, day: 3, date: TODAY, ...overrides });
}

/** Sáng 08:00 đã qua (lớp 1), tối 19:00 sắp tới (lớp 2). */
function twoSessions(overrides: Partial<KernelSnapshot> = {}) {
	return snapshotFixture({
		viewer: { role: "teacher", canAccessFinance: true, uiMode: "simple" },
		classes: [
			classRow({ id: "cl-1", name: "Lớp sáng" }),
			classRow({ id: "cl-2", name: "Lớp tối" }),
		],
		students: [studentRow({ id: "st-1" })],
		enrollments: [
			enrollmentRow({ id: "en-1", classId: "cl-1" }),
			enrollmentRow({ id: "en-2", classId: "cl-2" }),
		],
		lessons: [
			lessonAt("a", { time: "08:00" }),
			lessonAt("b", { classId: "cl-2", enrollmentId: "en-2", time: "19:00" }),
		],
		...overrides,
	});
}

async function openToday(
	snapshot: KernelSnapshot,
	reminders: { status?: number; body?: unknown } = {},
	grading: { status?: number; items?: GradingQueueItemV2[] } = {},
) {
	const server = startKernelServer(snapshot, (req) => {
		if (req.path.startsWith("/api/dashboard/reminders")) {
			return {
				status: reminders.status ?? 200,
				body: reminders.body ?? NO_REMINDERS,
			};
		}
		if (req.path.startsWith("/api/grading")) {
			return {
				status: grading.status ?? 200,
				body: { items: grading.items ?? [] },
			};
		}
		return undefined;
	});
	renderWithKernel(<Dashboard />);
	await screen.findByTestId("today-page");
	return server;
}

const focus = () => screen.getByTestId("today-focus");
const hrefOf = (element: HTMLElement) => element.getAttribute("href");

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	// Thứ Tư 07/10/2026.
	vi.setSystemTime(new Date(`${TODAY}T10:00:00+07:00`));
	resetRouterState();
	routerState.routeContext = {
		session: { data: { user: { name: "Giáo viên" } } },
	};
	toast.success.mockClear();
	toast.error.mockClear();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Hôm nay", () => {
	it("puts the next session on top with links straight to it and its attendance", async () => {
		await openToday(twoSessions());
		expect(
			screen.getByRole("heading", { name: "Hôm nay có 2 buổi dạy" }),
		).toBeTruthy();
		expect(focus().getAttribute("data-state")).toBe("next");
		expect(within(focus()).getByText("Lớp tối")).toBeTruthy();
		expect(
			hrefOf(within(focus()).getByRole("link", { name: "Vào buổi dạy" })),
		).toBe(`/classes/cl-2?session=${TODAY}`);
		expect(
			hrefOf(within(focus()).getByRole("link", { name: "Điểm danh" })),
		).toBe(`/classes/cl-2?session=${TODAY}&action=attendance`);
	});

	it("prefers the session being taught now", async () => {
		vi.setSystemTime(new Date(`${TODAY}T08:30:00+07:00`));
		await openToday(twoSessions());
		expect(focus().getAttribute("data-state")).toBe("live");
		expect(within(focus()).getByText("Lớp sáng")).toBeTruthy();
		expect(within(focus()).getByText(/còn 1 giờ/)).toBeTruthy();
	});

	it("opens each session of the day from its own row and flags the unmarked one", async () => {
		await openToday(twoSessions());
		const [morning, evening] = screen.getAllByTestId("today-session-row");
		expect(
			hrefOf(within(morning).getByRole("link", { name: /08:00.*Lớp sáng/ })),
		).toBe(`/classes/cl-1?session=${TODAY}`);
		expect(within(morning).getByText("Chưa điểm danh")).toBeTruthy();
		expect(
			hrefOf(within(morning).getByRole("link", { name: /^Điểm danh/ })),
		).toBe(`/classes/cl-1?session=${TODAY}&action=attendance`);
		expect(hrefOf(within(evening).getByRole("link"))).toBe(
			`/classes/cl-2?session=${TODAY}`,
		);
	});

	it("sends an undated class to its session list and to today's attendance page", async () => {
		await openToday(
			twoSessions({ lessons: [lessonAt("a", { date: null, time: "19:00" })] }),
		);
		expect(
			hrefOf(within(focus()).getByRole("link", { name: "Vào buổi dạy" })),
		).toBe("/classes/cl-1?tab=sessions");
		expect(
			hrefOf(within(focus()).getByRole("link", { name: "Điểm danh" })),
		).toBe(`/attendance?date=${TODAY}&status=all`);
		expect(
			within(focus()).queryByRole("button", { name: "Tạo phòng Zoom" }),
		).toBeNull();
	});

	it("shows the nearest upcoming session, even weeks ahead, on a day without sessions", async () => {
		await openToday(
			twoSessions({
				lessons: [
					lessonAt("later", { date: "2026-11-02", day: 1 }),
					lessonAt("nearest", {
						classId: "cl-2",
						enrollmentId: "en-2",
						date: "2026-10-26",
						day: 1,
					}),
				],
			}),
		);
		expect(
			screen.getByRole("heading", { name: "Hôm nay không có buổi dạy" }),
		).toBeTruthy();
		expect(within(focus()).getByText("Lớp tối")).toBeTruthy();
		expect(within(focus()).getByText(/Thứ Hai, 26\/10/)).toBeTruthy();
		expect(
			hrefOf(within(focus()).getByRole("link", { name: "Vào buổi dạy" })),
		).toBe("/classes/cl-2?session=2026-10-26");
		expect(
			within(focus()).queryByRole("link", { name: /iểm danh/ }),
		).toBeNull();
		expect(screen.queryByTestId("today-session-row")).toBeNull();
	});

	it("says so when nothing is scheduled at all", async () => {
		await openToday(twoSessions({ lessons: [] }));
		expect(within(focus()).getByText("Chưa có buổi dạy sắp tới")).toBeTruthy();
	});
});

describe("Hôm nay — Zoom", () => {
	const zoomLesson = (zoom: string) =>
		twoSessions({ lessons: [lessonAt("a", { time: "19:00", zoom })] });

	it("opens the existing room in a new tab", async () => {
		await openToday(zoomLesson("https://zoom.us/j/1"));
		const link = within(focus()).getByRole("link", { name: "Mở Zoom" });
		expect(hrefOf(link)).toBe("https://zoom.us/j/1");
		expect(link.getAttribute("rel")).toContain("noopener");
	});

	it("never renders an unsafe room address as a link", async () => {
		await openToday(zoomLesson("javascript:alert(1)"));
		expect(within(focus()).queryByRole("link", { name: "Mở Zoom" })).toBeNull();
	});

	it("creates a missing room and then opens it", async () => {
		const server = await openToday(zoomLesson(""));
		const reminders = server.onWrite;
		server.onWrite = (req, srv) =>
			req.path === `/api/classes/cl-1/sessions/${TODAY}/zoom`
				? {
						status: 200,
						body: { joinUrl: "https://zoom.us/j/2", zoomMeetingId: "2" },
					}
				: reminders?.(req, srv);
		fireEvent.click(
			within(focus()).getByRole("button", { name: "Tạo phòng Zoom" }),
		);
		expect(
			hrefOf(await within(focus()).findByRole("link", { name: "Mở Zoom" })),
		).toBe("https://zoom.us/j/2");
	});

	it("reports a failed creation and lets the teacher retry", async () => {
		const server = await openToday(zoomLesson(""));
		server.onWrite = () => ({
			status: 503,
			body: { error: "off", code: "ZOOM_NOT_CONFIGURED" },
		});
		fireEvent.click(
			within(focus()).getByRole("button", { name: "Tạo phòng Zoom" }),
		);
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining("Chưa cấu hình Zoom"),
			),
		);
		expect(
			await within(focus()).findByRole("button", { name: "Tạo phòng Zoom" }),
		).toBeTruthy();
	});

	it("does not offer a room for a class taught in person", async () => {
		await openToday(
			twoSessions({
				classes: [classRow({ id: "cl-1", mode: "Offline" })],
				lessons: [lessonAt("a", { time: "19:00" })],
			}),
		);
		expect(within(focus()).queryByRole("button")).toBeNull();
	});
});

describe("Hôm nay — việc cần làm", () => {
	it("links each unmarked session to its attendance dialog and never mentions debts", async () => {
		await openToday(twoSessions(), {
			body: {
				...NO_REMINDERS,
				attendance: {
					pending: 2,
					today: 1,
					overdue: 1,
					items: [
						{
							classId: "cl-2",
							className: "Lớp tối",
							time: "19:00",
							dur: 90,
							date: TODAY,
						},
						{
							classId: "cl-1",
							className: "Lớp sáng",
							time: "08:00",
							dur: 90,
							date: "2026-10-05",
						},
					],
				},
			},
		});
		const attendance = await screen.findByTestId("today-task-attendance");
		expect(within(attendance).getByText("2 ca chưa điểm danh")).toBeTruthy();
		expect(
			hrefOf(
				within(attendance).getByRole("link", { name: /05\/10.*Lớp sáng/ }),
			),
		).toBe("/classes/cl-1?session=2026-10-05&action=attendance");
		expect(screen.queryByText(/[Hh]ọc phí|công nợ/)).toBeNull();
	});

	it("counts waiting submissions exactly like the homework hub", async () => {
		await openToday(
			twoSessions(),
			{
				// Bộ đếm nhắc việc chỉ tính bài quá 24 giờ của lớp đang học.
				body: {
					...NO_REMINDERS,
					overdueGrading: { count: 9, writing: 9, speaking: 0 },
				},
			},
			{
				items: [
					submission("fresh"),
					submission("paused-class", { classId: "cl-paused" }),
					submission("practice", {
						mode: "practice",
						classId: "",
						className: "",
						submittedAt: HOURS_AGO(30),
					}),
					submission("auto", { skill: "reading", submittedAt: HOURS_AGO(30) }),
				],
			},
		);
		const task = await screen.findByTestId("today-task-grading");
		expect(within(task).getByText("3 bài chờ chấm")).toBeTruthy();
		expect(within(task).getByText("1 bài đã chờ hơn 24 giờ")).toBeTruthy();
		expect(hrefOf(within(task).getByRole("link"))).toBe(
			"/grading?status=awaiting",
		);
	});

	it("does not claim everything is done when the grading queue fails", async () => {
		await openToday(twoSessions({ lessons: [] }), {}, { status: 500 });
		const alert = await screen.findByRole("alert");
		expect(within(alert).getByText(/số bài chờ chấm/)).toBeTruthy();
		expect(screen.queryByText("Không còn việc nào đang chờ.")).toBeNull();
	});

	it("leaves out classes on a study plan and stays silent when the server cannot tell", async () => {
		await openToday(twoSessions(), {
			body: { ...NO_REMINDERS, studyPackClassIds: ["cl-1"] },
		});
		const task = await screen.findByTestId("today-task-homework");
		expect(within(task).getByText("1 lớp chưa giao bài")).toBeTruthy();
		expect(within(task).queryByText("Lớp sáng")).toBeNull();

		cleanup();
		const { studyPackClassIds: _, ...olderServer } = NO_REMINDERS;
		await openToday(twoSessions(), { body: olderServer });
		await screen.findByText("Không còn việc nào đang chờ.");
		expect(screen.queryByTestId("today-task-homework")).toBeNull();
	});

	it("names test papers that will not open by themselves and links to them", async () => {
		const paper = {
			id: "ca-1",
			classId: "cl-1",
			title: "Đề giữa kỳ",
			sessionDate: TODAY,
			due: "2099-01-01",
			examLock: { opensAt: null },
			targets: [],
		};
		await openToday(twoSessions({ classAssignments: [paper] as never }));
		const task = await screen.findByTestId("today-task-exams");
		expect(within(task).getByText("1 bài thi chờ bạn mở")).toBeTruthy();
		expect(within(task).getByText("Đề giữa kỳ")).toBeTruthy();
		expect(hrefOf(within(task).getByRole("link"))).toBe(
			"/classes/cl-1?tab=assignments",
		);
	});

	it("expands a long list in place", async () => {
		const ids = ["cl-1", "cl-2", "cl-3", "cl-4", "cl-5"];
		await openToday(
			twoSessions({
				classes: ids.map((id) => classRow({ id, name: `Lớp ${id}` })),
				enrollments: ids.map((id) =>
					enrollmentRow({ id: `en-${id}`, classId: id }),
				),
				lessons: ids.map((id) =>
					lessonAt(id, {
						classId: id,
						enrollmentId: `en-${id}`,
						time: "19:00",
					}),
				),
			}),
		);
		const task = await screen.findByTestId("today-task-homework");
		expect(within(task).getAllByRole("link")).toHaveLength(3);
		const more = within(task).getByRole("button", { name: "Xem thêm 2" });
		fireEvent.click(more);
		expect(within(task).getAllByRole("link")).toHaveLength(5);
		expect(more.textContent).toBe("Thu gọn");
		expect(more.getAttribute("aria-expanded")).toBe("true");
	});

	it("opens the details of a student who needs checking and returns focus", async () => {
		await openToday(
			twoSessions({
				students: [studentRow({ id: "st-1", name: "Học viên Một" })],
				lessons: [lessonAt("missed", { date: "2026-10-05", day: 1 })],
			}),
		);
		const task = await screen.findByTestId("today-task-risk");
		expect(within(task).getByText("1 học viên cần kiểm tra")).toBeTruthy();
		const row = within(task).getByRole("button", {
			name: /Học viên Một.*Chưa điểm danh/,
		});
		fireEvent.click(row);
		const drawer = screen.getByRole("dialog", { name: "Chi tiết học viên" });
		expect(within(drawer).getByText(/05\/10.*Lớp sáng/)).toBeTruthy();
		expect(within(drawer).queryByText(/[Hh]ọc phí|công nợ/)).toBeNull();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(document.activeElement).toBe(row);
	});

	it("refreshes sessions, reminders and the grading queue with one button", async () => {
		const server = await openToday(twoSessions());
		await screen.findByTestId("today-task-homework");
		const loads = (path: string) =>
			server.writes.filter((w) => w.path.startsWith(path)).length;
		const before = [loads("/api/dashboard/reminders"), loads("/api/grading")];
		fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
		await waitFor(() => {
			expect(server.snapshotLoads).toBe(2);
			expect(loads("/api/dashboard/reminders")).toBeGreaterThan(before[0] ?? 0);
			expect(loads("/api/grading")).toBeGreaterThan(before[1] ?? 0);
		});
		await waitFor(() =>
			expect(
				screen
					.getByRole("button", { name: "Làm mới" })
					.hasAttribute("disabled"),
			).toBe(false),
		);

		server.snapshotReply = () => ({ status: 503, body: {} });
		fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
		await waitFor(() =>
			expect(toast.error).toHaveBeenCalledWith(
				expect.stringContaining("Không làm mới được"),
			),
		);
	});

	it("lists classes with sessions ahead but no open homework", async () => {
		await openToday(
			twoSessions({
				classAssignments: [
					{
						id: "ca-1",
						classId: "cl-1",
						promptId: "pr-1",
						title: "Bài còn hạn",
						due: "2099-01-01",
						note: "",
						createdAt: "2026-10-01T00:00:00.000Z",
						targets: [],
					},
				],
			}),
		);
		const task = await screen.findByTestId("today-task-homework");
		expect(within(task).getByText("1 lớp chưa giao bài")).toBeTruthy();
		expect(hrefOf(within(task).getByRole("link", { name: "Lớp tối" }))).toBe(
			"/classes/cl-2?tab=assignments",
		);
	});

	it("keeps the page usable and offers a retry when the counters fail", async () => {
		await openToday(twoSessions(), { status: 500, body: {} });
		const alert = await screen.findByRole("alert");
		expect(within(alert).getByRole("button", { name: "Thử lại" })).toBeTruthy();
		expect(screen.queryByText("Không còn việc nào đang chờ.")).toBeNull();
		expect(within(focus()).getByText("Lớp tối")).toBeTruthy();
	});

	it("says there is nothing left when every counter is zero", async () => {
		await openToday(twoSessions({ lessons: [] }));
		expect(
			await screen.findByText("Không còn việc nào đang chờ."),
		).toBeTruthy();
	});
});
