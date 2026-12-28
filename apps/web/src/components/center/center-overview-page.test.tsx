// @vitest-environment jsdom

import type { CenterClassTeachersResponse } from "@teacher-os/api/class-teacher-contracts";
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
	classStaffServer,
	staffingRow,
	teacherRow,
} from "@/test/class-staff-fixture";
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
vi.mock("@/lib/portal", async (original) => ({
	...(await original<typeof import("@/lib/portal")>()),
	PORTAL: "center",
}));

import { Route } from "@/routes/_auth/dashboard";

const Dashboard = (Route as unknown as { component: () => React.ReactNode })
	.component;

const TODAY = "2026-10-07";
const QUIET = {
	date: TODAY,
	attendance: { pending: 0, today: 0, overdue: 0, items: [] },
	overdueGrading: { count: 0, writing: 0, speaking: 0 },
	tuition: { students: 0, outstanding: 0 },
	studyPackClassIds: ["cl-1"],
};
const VIEWER = {
	role: "owner",
	canAccessFinance: true,
	uiMode: "classic",
} as const;

const running = (overrides: Partial<KernelSnapshot> = {}) =>
	snapshotFixture({
		viewer: VIEWER,
		classes: [classRow({ id: "cl-1", name: "Lớp sáng" })],
		students: [studentRow({ id: "st-1" })],
		enrollments: [enrollmentRow({ id: "en-1", classId: "cl-1" })],
		lessons: [lessonRow({ id: "a", day: 3, date: TODAY, time: "19:00" })],
		...overrides,
	});

async function open(
	snapshot: KernelSnapshot,
	replies: {
		reminders?: unknown;
		newLeads?: number;
		leadsStatus?: number;
		staff?: CenterClassTeachersResponse;
	} = {},
) {
	const staff = classStaffServer(
		replies.staff ?? { teachers: [], classes: [] },
	);
	const server = startKernelServer(snapshot, (req) => {
		if (req.path.startsWith("/api/dashboard/reminders")) {
			return { status: 200, body: replies.reminders ?? QUIET };
		}
		if (req.path.startsWith("/api/grading")) {
			return { status: 200, body: { items: [] } };
		}
		const staffReply = staff(req);
		if (staffReply) return staffReply;
		if (req.path.startsWith("/api/leads")) {
			return {
				status: replies.leadsStatus ?? 200,
				body: {
					rows: [],
					total: 0,
					page: 1,
					pageSize: 20,
					counts: {
						all: 9,
						new: replies.newLeads ?? 0,
						contacted: 0,
						enrolled: 0,
						dropped: 0,
					},
				},
			};
		}
		return undefined;
	});
	renderWithKernel(<Dashboard />);
	await screen.findByTestId("center-overview");
	return server;
}

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	// Thứ Tư 07/10/2026.
	vi.setSystemTime(new Date(`${TODAY}T10:00:00+07:00`));
	resetRouterState();
	routerState.routeContext = { session: { data: { user: { name: "Chủ" } } } };
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("Tổng quan của chủ trung tâm", () => {
	it("puts new registrations and due tuition first, each leading to its page", async () => {
		await open(running(), {
			newLeads: 3,
			reminders: {
				...QUIET,
				tuition: { students: 2, outstanding: 1_500_000 },
				attendance: {
					pending: 1,
					today: 1,
					overdue: 0,
					items: [
						{ classId: "cl-1", className: "Lớp sáng", time: "19:00", dur: 90 },
					],
				},
			},
		});
		const leads = await screen.findByTestId("today-task-leads");
		expect(leads.textContent).toContain("3 đăng ký mới chưa liên hệ");
		expect(within(leads).getByRole("link").getAttribute("href")).toBe(
			"/leads?status=new",
		);
		const tuition = await screen.findByTestId("today-task-tuition");
		expect(tuition.textContent).toContain("2 học viên đến hạn học phí");
		expect(tuition.textContent).toContain("1.500.000đ");
		expect(within(tuition).getByRole("link").getAttribute("href")).toBe(
			"/debts",
		);
		expect(
			screen
				.getAllByTestId(/^today-task-/)
				.map((task) => task.dataset.testid)
				.slice(0, 3),
		).toEqual([
			"today-task-leads",
			"today-task-tuition",
			"today-task-attendance",
		]);
		expect(screen.getByText("Hôm nay trung tâm có 1 buổi học.")).toBeTruthy();
		expect(screen.queryByText("Bắt đầu với trung tâm của bạn")).toBeNull();
	});

	it("says there is nothing to do only when every count could be read", async () => {
		await open(running());
		expect(await screen.findByText(/Không còn việc nào/)).toBeTruthy();
		cleanup();

		await open(running(), { leadsStatus: 500 });
		expect((await screen.findByRole("alert")).textContent).toContain(
			"Không tải được số đăng ký mới",
		);
		expect(screen.queryByText(/Không còn việc nào/)).toBeNull();
	});

	it("does not ask for a teacher in a class the owner may teach themselves", async () => {
		await open(running(), {
			staff: {
				teachers: [teacherRow({ userId: "lan" })],
				classes: [staffingRow({ classId: "cl-1", className: "Lớp sáng" })],
			},
		});
		expect(await screen.findByText(/Không còn việc nào/)).toBeTruthy();
		expect(screen.queryByText(/giáo viên/i)).toBeNull();
	});

	it("walks a brand-new center through its first steps", async () => {
		const server = await open(
			snapshotFixture({
				viewer: VIEWER,
				classes: [],
				students: [],
				enrollments: [],
				lessons: [],
			}),
		);
		const guide = screen.getByRole("region", {
			name: "Bắt đầu với trung tâm của bạn",
		});
		expect(
			within(guide).getByRole("link", { name: "Tạo lớp" }).getAttribute("href"),
		).toBe("/classes?action=create");
		expect(guide.textContent).toContain("Có thêm giáo viên (không bắt buộc)");
		expect(
			within(guide)
				.getByRole("link", { name: "Xem giáo viên" })
				.getAttribute("href"),
		).toBe("/people");
		// Trung tâm trống chưa có gì để làm xong.
		expect(await screen.findByText(/Việc cần làm sẽ hiện ở đây/)).toBeTruthy();
		expect(screen.queryByText(/Không còn việc nào/)).toBeNull();
		expect(screen.queryByText("Toàn trung tâm")).toBeNull();

		server.snapshot = snapshotFixture({
			viewer: VIEWER,
			classes: [classRow({ id: "cl-1" })],
			students: [],
		});
		fireEvent.click(screen.getByRole("button", { name: "Làm mới" }));
		await waitFor(() =>
			expect(within(guide).queryByRole("link", { name: "Tạo lớp" })).toBeNull(),
		);
		expect(guide.textContent).toContain("Đã xong");
		expect(screen.getByText("Toàn trung tâm")).toBeTruthy();
	});
});
