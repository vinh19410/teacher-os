// @vitest-environment jsdom
import {
	CLASS_TEACHER_ERROR_CODES,
	CLASS_TEACHER_ERROR_MESSAGES,
} from "@teacher-os/api/class-teacher-contracts";
import {
	act,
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
	RouteErrorBoundary,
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
// Chỉ bản build của khu chủ trung tâm mới dựng các trang này.
const portal = vi.hoisted(() => ({ current: "center" }));
vi.mock("@/lib/portal", async (original) => ({
	...(await original<typeof import("@/lib/portal")>()),
	get PORTAL() {
		return portal.current;
	},
}));

import { ClassTeachersLine } from "@/components/classes/class-teachers-line";
import { Route as TeacherRoute } from "@/routes/_auth/people/$teacherId";
import {
	Route as PeopleRoute,
	validatePeopleSearch,
} from "@/routes/_auth/people/index";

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
	override?: (req: { method: string; path: string }) => Reply | Promise<Reply>,
) {
	const handle = classStaffServer(data);
	return startKernelServer(
		snapshotFixture(),
		async (req) => (await override?.(req)) ?? handle(req),
	);
}
const patches = (server: ReturnType<typeof serve>) =>
	server.writes
		.filter((write) => write.method === "PATCH")
		.map((write) => [write.path, write.body]);
const dialog = () => screen.getByRole("dialog");

const GONE = "Lớp này không còn nữa.";
/** Xóa hẳn một lớp trên máy chủ, như khi người khác vừa xóa. */
function deleteClass(data: ReturnType<typeof staff>, classId: string) {
	data.classes = data.classes.filter((cls) => cls.classId !== classId);
}

/** Mở hộp thoại ở trang lớp, bỏ chọn cô Lan rồi bấm Lưu trong khi `hold` giữ lượt đọc lại. */
async function saveWhileReading(data = staff()) {
	let hold = false;
	let release: () => void = () => undefined;
	const held = new Promise<void>((resolve) => {
		release = resolve;
	});
	const server = serve(data, async (req) => {
		if (hold && req.path === "/api/class-teachers") await held;
		return undefined;
	});
	renderWithKernel(<ClassTeachersLine classId="c-1" />);
	fireEvent.click(await screen.findByRole("button", { name: "Đổi giáo viên" }));
	fireEvent.click(within(dialog()).getByLabelText(/Cô Lan/));
	// Hộp thoại tự đặt tiêu điểm ở khung hình kế tiếp sau khi mở.
	await waitFor(() =>
		expect(dialog().contains(document.activeElement)).toBe(true),
	);
	hold = true;
	const save = within(dialog()).getByRole("button", { name: "Lưu" });
	save.focus();
	return { server, save, release };
}

beforeEach(() => {
	resetRouterState();
	portal.current = "center";
	toast.success.mockClear();
	toast.error.mockClear();
});
afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

it("shows neither page in the teacher app, even when the load that decides comes late", async () => {
	portal.current = "teacher";
	serve();
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	for (const Page of [People, Teacher]) {
		renderWithKernel(
			<RouteErrorBoundary>
				<Page />
			</RouteErrorBoundary>,
		);
		expect((await screen.findByTestId("route-error")).textContent).toBe(
			"not-found",
		);
		cleanup();
	}
	vi.restoreAllMocks();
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
		// Chỉ lần gõ cuối lên địa chỉ, và không thêm bước vào lịch sử.
		await waitFor(() => expect(routerState.navigate).toHaveBeenCalled());
		expect(routerState.navigate.mock.calls).toEqual([
			[{ to: "/people", search: { q: "không ai" }, replace: true }],
		]);
		fireEvent.change(search, { target: { value: " " } });
		await waitFor(() =>
			expect(routerState.navigate).toHaveBeenLastCalledWith({
				to: "/people",
				search: {},
				replace: true,
			}),
		);
	});

	it("opens a shared search, and ignores it when the list is too short to search", async () => {
		routerState.search = { q: "minh" };
		serve();
		renderWithKernel(<People />);
		expect(await screen.findByRole("link", { name: /Cô Lan/ })).toBeTruthy();
		cleanup();

		const data = staff();
		for (let i = 0; i < 5; i += 1) {
			data.teachers.push(teacherRow({ userId: `t-${i}` }));
		}
		serve(data);
		renderWithKernel(<People />);
		const search = await screen.findByRole("searchbox");
		expect((search as HTMLInputElement).value).toBe("minh");
		expect(screen.getAllByRole("link")).toHaveLength(1);
	});

	it.each([
		[{ q: "lan" }, { q: "lan" }],
		[{ q: 123 }, { q: "123" }],
		[{ q: "  " }, {}],
		[{ q: ["a"] }, {}],
		[{}, {}],
	])("reads the search %o from the address as %o", (input, expected) => {
		expect(validatePeopleSearch(input)).toEqual(expected);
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

	it("says the class is gone and moves focus when it was deleted meanwhile", async () => {
		routerState.params = { teacherId: "lan" };
		const data = staff();
		serve(data);
		renderWithKernel(<Teacher />);
		const ask = await screen.findByRole("button", {
			name: "Gỡ khỏi lớp Lớp sáng",
		});
		// Bị xóa trước khi hỏi: hộp thoại tự đóng.
		deleteClass(data, "c-1");
		ask.focus();
		fireEvent.click(ask);
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith(GONE));
		expect(screen.queryByRole("dialog")).toBeNull();
		await waitFor(() =>
			expect(document.activeElement?.textContent).toBe("Lớp phụ trách (1)"),
		);

		// Bị xóa sau khi hỏi: máy chủ từ chối lượt gỡ.
		toast.error.mockClear();
		fireEvent.click(
			screen.getByRole("button", { name: "Gỡ khỏi lớp Lớp trưa" }),
		);
		await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
		deleteClass(data, "c-2");
		fireEvent.click(
			within(dialog()).getByRole("button", { name: "Gỡ khỏi lớp" }),
		);
		await waitFor(() => expect(toast.error).toHaveBeenCalledWith(GONE));
		expect(toast.error).toHaveBeenCalledTimes(1);
		await waitFor(() =>
			expect(document.activeElement?.textContent).toBe("Lớp phụ trách (0)"),
		);
	});

	it("keeps focus on the button when a removal fails, and trusts the reloaded list", async () => {
		routerState.params = { teacherId: "lan" };
		const data = staff();
		let stored = false;
		serve(data, (req) => {
			if (req.method !== "PATCH") return undefined;
			if (stored && data.classes[0]) data.classes[0].teacherIds = [];
			if (stored && data.teachers[0]) data.teachers[0].classIds = ["c-2"];
			return { status: 502, body: {} };
		});
		renderWithKernel(<Teacher />);
		const ask = await screen.findByRole("button", {
			name: "Gỡ khỏi lớp Lớp sáng",
		});
		const remove = () => {
			ask.focus();
			fireEvent.click(ask);
			fireEvent.click(
				within(dialog()).getByRole("button", { name: "Gỡ khỏi lớp" }),
			);
			// Nút vừa nhận lại tiêu điểm không được khóa trong lúc ghi.
			expect((ask as HTMLButtonElement).disabled).toBe(false);
		};
		remove();
		await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
		expect(document.activeElement).toBe(ask);

		// Lần này máy chủ đã ghi xong mà câu trả lời bị mất.
		await waitFor(() =>
			expect(ask.getAttribute("aria-disabled")).toBe("false"),
		);
		stored = true;
		remove();
		await waitFor(() => expect(toast.success).toHaveBeenCalledTimes(1));
		expect(toast.error).toHaveBeenCalledTimes(1);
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

	it("drops the save when the dialog is closed while the class is being read again", async () => {
		const { server, save, release } = await saveWhileReading();
		fireEvent.click(save);
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog")).toBeNull();
		release();
		await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
		expect(patches(server)).toEqual([]);
		expect(toast.success).not.toHaveBeenCalled();
	});

	it("stops waiting for a class that cannot be read again and asks with what it has", async () => {
		const { server, save } = await saveWhileReading();
		vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
		fireEvent.click(save);
		await act(() => vi.advanceTimersByTimeAsync(4_900));
		expect(within(dialog()).queryByRole("alert")).toBeNull();
		await act(() => vi.advanceTimersByTimeAsync(200));
		expect(within(dialog()).getByRole("alert").textContent).toContain(
			"không còn giáo viên nào",
		);
		expect(patches(server)).toEqual([]);
	});

	it("keeps focus on the save button while the class is being read again", async () => {
		const { server, save, release } = await saveWhileReading();
		fireEvent.click(save);
		// Nút bị `disabled` thì trình duyệt ném tiêu điểm ra ngoài hộp thoại.
		expect((save as HTMLButtonElement).disabled).toBe(false);
		expect(save.getAttribute("aria-disabled")).toBe("true");
		fireEvent.click(save);
		release();
		expect(
			await within(dialog()).findByRole("button", {
				name: "Vẫn để lớp chưa có giáo viên",
			}),
		).toBe(document.activeElement);
		// Lượt bấm thứ hai lúc đang đọc lại không được coi là đã đồng ý.
		expect(patches(server)).toEqual([]);
	});

	it("says the class is gone and moves focus to the page heading", async () => {
		const data = staff();
		serve(data);
		renderWithKernel(
			<>
				<h1>Lớp sáng</h1>
				<ClassTeachersLine classId="c-1" />
			</>,
		);
		const open = await screen.findByRole("button", { name: "Đổi giáo viên" });
		open.focus();
		fireEvent.click(open);
		fireEvent.click(within(dialog()).getByLabelText(/Thầy Minh/));
		deleteClass(data, "c-1");
		fireEvent.click(within(dialog()).getByRole("button", { name: "Lưu" }));
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
		expect(toast.error).toHaveBeenCalledExactlyOnceWith(GONE);
		await waitFor(() =>
			expect(document.activeElement).toBe(
				screen.getByRole("heading", { level: 1 }),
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
