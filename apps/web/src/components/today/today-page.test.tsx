// @vitest-environment jsdom

import type { KernelSnapshot } from "@teacher-os/api/contracts";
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
};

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
) {
	const server = startKernelServer(snapshot, (req) => {
		if (req.path.startsWith("/api/dashboard/reminders")) {
			return {
				status: reminders.status ?? 200,
				body: reminders.body ?? NO_REMINDERS,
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
				overdueGrading: { count: 2, writing: 1, speaking: 1 },
			},
		});
		const attendance = await screen.findByTestId("today-task-attendance");
		expect(within(attendance).getByText("2 ca chưa điểm danh")).toBeTruthy();
		expect(
			hrefOf(
				within(attendance).getByRole("link", { name: /05\/10.*Lớp sáng/ }),
			),
		).toBe("/classes/cl-1?session=2026-10-05&action=attendance");
		const grading = screen.getByTestId("today-task-grading");
		expect(within(grading).getByText("2 bài chờ chấm")).toBeTruthy();
		expect(hrefOf(within(grading).getByRole("link"))).toBe(
			"/grading?status=awaiting",
		);
		expect(screen.queryByText(/[Hh]ọc phí|công nợ/)).toBeNull();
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
