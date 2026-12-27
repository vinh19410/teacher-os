// @vitest-environment jsdom
import {
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHER_ERROR_MESSAGES,
} from "@teacher-os/api/class-teacher-contracts";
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
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { ClassTeachersLine } from "@/components/classes/class-teachers-line";
import { Route as TeacherRoute } from "@/routes/_auth/people/$teacherId";
import { Route as PeopleRoute } from "@/routes/_auth/people/index";

const page = (route: unknown) =>
	(route as { component: () => React.ReactNode }).component;
const People = page(PeopleRoute);
const Teacher = page(TeacherRoute);

const staff = () => ({
	teachers: [
		teacherRow({ userId: "lan", name: "Cô Lan", classIds: ["c-1", "c-2"] }),
		teacherRow({ userId: "minh", name: "Thầy Minh" }),
		teacherRow({ userId: "ha", name: "Cô Hà", suspended: true }),
	],
	classes: [
		staffingRow({
			classId: "c-1",
			className: "Lớp sáng",
			teacherIds: ["lan"],
			pendingGradingCount: 4,
		}),
		staffingRow({ classId: "c-2", className: "Lớp trưa", teacherIds: ["lan"] }),
		staffingRow({ classId: "c-3", className: "Lớp tối" }),
	],
});

type Reply = { status: number; body: unknown } | undefined;
function serve(
	data = staff(),
	override?: (req: { method: string; path: string }) => Reply,
) {
	const handle = classStaffServer(data);
	return startKernelServer(
		snapshotFixture(),
		(req) => override?.(req) ?? handle(req),
	);
}
const patches = (server: ReturnType<typeof serve>) =>
	server.writes
		.filter((write) => write.method === "PATCH")
		.map((write) => [write.path, write.body]);
const dialog = () => screen.getByRole("dialog");

beforeEach(() => {
	resetRouterState();
	toast.success.mockClear();
	toast.error.mockClear();
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("Trang giáo viên", () => {
	it("lists who teaches what, and which classes still have nobody", async () => {
		const server = serve();
		renderWithKernel(<People />);
		const lan = await screen.findByRole("link", { name: /Cô Lan/ });
		expect(lan.getAttribute("href")).toBe("/people/lan");
		expect(lan.textContent).toContain("2 lớp: Lớp sáng, Lớp trưa");
		expect(
			screen.getByRole("link", { name: /Thầy Minh/ }).textContent,
		).toContain("Chưa được gán lớp nào");
		expect(screen.getByRole("link", { name: /Cô Hà/ }).textContent).toContain(
			"Tạm ngưng",
		);

		const unstaffed = screen.getByRole("region", {
			name: "1 lớp chưa gán giáo viên",
		});
		expect(unstaffed.textContent).toContain(
			"Lớp bạn tự dạy thì không cần gán.",
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Gán giáo viên cho lớp Lớp tối" }),
		);
		expect(
			(within(dialog()).getByLabelText(/Cô Hà/) as HTMLInputElement).disabled,
		).toBe(true);
		fireEvent.click(within(dialog()).getByLabelText(/Cô Lan/));
		fireEvent.click(within(dialog()).getByLabelText(/Thầy Minh/));
		fireEvent.click(within(dialog()).getByRole("button", { name: "Lưu" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(patches(server)).toEqual([
			["/api/classes/c-3/teachers", { assign: ["lan", "minh"], unassign: [] }],
		]);
		await waitFor(() =>
			expect(screen.queryByText("1 lớp chưa gán giáo viên")).toBeNull(),
		);
	});

	it("keeps a long list short: a few unassigned classes and a search box", async () => {
		const many = (count: number) => Array.from({ length: count }, (_, i) => i);
		serve({
			teachers: many(7).map((i) =>
				teacherRow({
					userId: `t-${i}`,
					name: `Giáo viên ${i}`,
					classIds: i === 4 ? ["staffed"] : [],
				}),
			),
			classes: [
				...many(5).map((i) => staffingRow({ classId: `c-${i}` })),
				staffingRow({
					classId: "staffed",
					className: "Đọc hiểu",
					teacherIds: ["t-4"],
				}),
			],
		});
		renderWithKernel(<People />);
		const unstaffed = await screen.findByRole("region", {
			name: "5 lớp chưa gán giáo viên",
		});
		expect(within(unstaffed).getAllByRole("listitem")).toHaveLength(3);
		fireEvent.click(
			within(unstaffed).getByRole("button", { name: "Xem thêm 2 lớp" }),
		);
		expect(within(unstaffed).getAllByRole("listitem")).toHaveLength(5);

		const search = screen.getByRole("searchbox", { name: "Tìm giáo viên" });
		fireEvent.change(search, { target: { value: "doc hieu" } });
		expect(screen.getAllByRole("link").map((a) => a.textContent)).toEqual([
			expect.stringContaining("Giáo viên 4"),
		]);
		fireEvent.change(search, { target: { value: "không ai" } });
		expect(screen.getByText(/Không có giáo viên nào khớp/)).toBeTruthy();
	});

	it("says what to do when the center has no teachers, and retries a failed load", async () => {
		let down = true;
		serve({ teachers: [], classes: [] }, (req) =>
			down && req.path === "/api/class-teachers"
				? { status: 500, body: {} }
				: undefined,
		);
		renderWithKernel(<People />);
		expect((await screen.findByRole("alert")).textContent).toContain(
			"Chưa tải được danh sách giáo viên",
		);
		down = false;
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(
			(await screen.findByTestId("people-empty-state")).textContent,
		).toContain("gửi lời mời");
	});
});

describe("Trang một giáo viên", () => {
	it("warns with the ungraded work before a class loses its last teacher", async () => {
		routerState.params = { teacherId: "lan" };
		const server = serve();
		renderWithKernel(<Teacher />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Gỡ khỏi lớp Lớp sáng" }),
		);
		expect(dialog().textContent).toContain("không còn giáo viên nào");
		expect(dialog().textContent).toContain("4 bài đã nộp đang chờ chấm");
		fireEvent.click(
			within(dialog()).getByRole("button", { name: "Gỡ khỏi lớp" }),
		);
		await waitFor(() => expect(screen.queryByText("Lớp sáng")).toBeNull());
		expect(patches(server)).toEqual([
			["/api/classes/c-1/teachers", { unassign: ["lan"] }],
		]);
		// Dòng lớp và nút của nó đã mất: tiêu điểm về đầu danh sách.
		await waitFor(() =>
			expect(document.activeElement?.textContent).toBe("Lớp phụ trách (1)"),
		);
	});

	it("notices that a colleague left the class after the page was opened", async () => {
		routerState.params = { teacherId: "lan" };
		const data = staff();
		data.classes[0]?.teacherIds.push("minh");
		serve(data);
		renderWithKernel(<Teacher />);
		const ask = await screen.findByRole("button", {
			name: "Gỡ khỏi lớp Lớp sáng",
		});
		data.classes[0]?.teacherIds.pop();
		fireEvent.click(ask);
		expect(await within(dialog()).findByText(/không còn giáo viên nào/)).toBe(
			within(dialog()).getByRole("status").firstElementChild,
		);
	});

	it("says a class has nobody left even when the warning came too late", async () => {
		routerState.params = { teacherId: "lan" };
		const data = staff();
		data.classes[0]?.teacherIds.push("minh");
		serve(data);
		renderWithKernel(<Teacher />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Gỡ khỏi lớp Lớp sáng" }),
		);
		await waitFor(() =>
			expect(within(dialog()).queryByText(/không còn giáo viên/)).toBeNull(),
		);
		// Thầy Minh bị gỡ ngay trước khi bấm xác nhận.
		if (data.classes[0]) data.classes[0].teacherIds = ["lan"];
		fireEvent.click(
			within(dialog()).getByRole("button", { name: "Gỡ khỏi lớp" }),
		);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã gỡ Cô Lan khỏi lớp Lớp sáng. Lớp Lớp sáng hiện chưa có giáo viên.",
			),
		);
	});

	it("keeps only the classes that failed when assigning several at once", async () => {
		routerState.params = { teacherId: "minh" };
		let refuse = true;
		const server = serve(staff(), (req) =>
			refuse && req.path === "/api/classes/c-2/teachers"
				? {
						status: 409,
						body: {
							error: "x",
							code: CLASS_TEACHER_ERROR_CODES.TEACHER_SUSPENDED,
							userIds: ["minh"],
						},
					}
				: undefined,
		);
		renderWithKernel(<Teacher />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Gán thêm lớp" }),
		);
		fireEvent.click(within(dialog()).getByLabelText(/Lớp sáng/));
		fireEvent.click(within(dialog()).getByLabelText(/Lớp trưa/));
		const submit = () =>
			fireEvent.click(
				within(dialog()).getByRole("button", { name: "Gán vào lớp" }),
			);
		submit();
		const alert = await within(dialog()).findByRole("alert");
		expect(alert.textContent).toContain("Chưa gán được vào: Lớp trưa.");
		expect(alert.textContent).toContain(
			CLASS_TEACHER_ERROR_MESSAGES.CLASS_TEACHERS_TEACHER_SUSPENDED,
		);
		expect(alert.textContent).toContain("Thầy Minh");

		refuse = false;
		submit();
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(patches(server).map(([path]) => path)).toEqual([
			"/api/classes/c-1/teachers",
			"/api/classes/c-2/teachers",
			"/api/classes/c-2/teachers",
		]);
	});

	it("says so when the person is not in the center", async () => {
		routerState.params = { teacherId: "nobody" };
		serve();
		renderWithKernel(<Teacher />);
		expect(await screen.findByText("Không tìm thấy giáo viên")).toBeTruthy();
	});
});

describe("Giáo viên ở trang lớp", () => {
	it("sends only what changed and asks again before leaving a class with nobody", async () => {
		const data = staff();
		const server = serve(data);
		renderWithKernel(<ClassTeachersLine classId="c-1" />);
		expect(await screen.findByText("Cô Lan")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Đổi giáo viên" }));
		fireEvent.click(within(dialog()).getByLabelText(/Cô Lan/));
		fireEvent.click(within(dialog()).getByRole("button", { name: "Lưu" }));
		expect((await within(dialog()).findByRole("alert")).textContent).toContain(
			"4 bài đã nộp đang chờ chấm",
		);
		expect(patches(server)).toEqual([]);
		// Người khác vừa gán thêm thầy Minh: thay đổi của họ phải được giữ.
		data.classes[0]?.teacherIds.push("minh");
		fireEvent.click(
			within(dialog()).getByRole("button", {
				name: "Vẫn để lớp chưa có giáo viên",
			}),
		);
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(patches(server)).toEqual([
			["/api/classes/c-1/teachers", { assign: [], unassign: ["lan"] }],
		]);
		expect(await screen.findByText("Thầy Minh")).toBeTruthy();
		expect(toast.success).toHaveBeenCalledWith(
			"Đã lưu giáo viên của lớp Lớp sáng.",
		);
	});

	it("asks again when a colleague left the class after the dialog was opened", async () => {
		const data = staff();
		data.classes[0]?.teacherIds.push("minh");
		const server = serve(data);
		renderWithKernel(<ClassTeachersLine classId="c-1" />);
		fireEvent.click(
			await screen.findByRole("button", { name: "Đổi giáo viên" }),
		);
		if (data.classes[0]) data.classes[0].teacherIds = ["lan"];
		fireEvent.click(within(dialog()).getByLabelText(/Cô Lan/));
		fireEvent.click(within(dialog()).getByRole("button", { name: "Lưu" }));
		expect((await within(dialog()).findByRole("alert")).textContent).toContain(
			"không còn giáo viên nào",
		);
		expect(patches(server)).toEqual([]);
		fireEvent.click(
			within(dialog()).getByRole("button", {
				name: "Vẫn để lớp chưa có giáo viên",
			}),
		);
		await waitFor(() =>
			expect(toast.success).toHaveBeenCalledWith(
				"Đã lưu giáo viên của lớp Lớp sáng. Lớp Lớp sáng hiện chưa có giáo viên.",
			),
		);
	});

	it("shows a class without teachers as such", async () => {
		serve();
		renderWithKernel(<ClassTeachersLine classId="c-3" />);
		expect(await screen.findByText("Chưa có giáo viên")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Gán giáo viên" })).toBeTruthy();
	});
});
