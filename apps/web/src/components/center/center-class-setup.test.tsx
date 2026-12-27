// @vitest-environment jsdom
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
	type KernelReply,
	type KernelServer,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { useBlocker } from "@tanstack/react-router";
import { useState } from "react";
import { CenterClassSetup } from "./center-class-setup";

function Page() {
	const [open, setOpen] = useState(true);
	return <CenterClassSetup open={open} onClose={() => setOpen(false)} />;
}

type Override = (
	path: string,
	server: KernelServer,
	body: unknown,
) => KernelReply | undefined | Promise<KernelReply | undefined>;

const TWO_STUDENTS = [
	studentRow({ id: "s-1", name: "An" }),
	studentRow({ id: "s-2", name: "Bình" }),
];

/** Lớp được tạo với id `c-new`; `override` đổi câu trả lời của một bước. */
function serve(override: Override = () => undefined, students = TWO_STUDENTS) {
	const staff = classStaffServer({
		teachers: [
			teacherRow({ userId: "lan", name: "Cô Lan" }),
			teacherRow({ userId: "minh", name: "Thầy Minh" }),
		],
		classes: [staffingRow({ classId: "c-new", className: "Writing tối" })],
	});
	return startKernelServer(
		snapshotFixture({ students }),
		async (req, server) => {
			const reply = await override(req.path, server, req.body);
			if (reply) return reply;
			if (req.path === "/api/classes") {
				server.snapshot = {
					...server.snapshot,
					classes: [classRow({ id: "c-new", name: "Writing tối" })],
				};
				return { status: 201, body: { id: "c-new" } };
			}
			return staff(req);
		},
	);
}

const dialog = () => screen.getByRole("dialog");
const writes = (server: KernelServer) =>
	server.writes
		.filter((write) => write.method !== "GET")
		.map((write) => write.path);

/** Ghi học viên trong `body` vào lớp mới, như máy chủ thật. */
function enroll(server: KernelServer, body: unknown) {
	const { studentId } = body as { studentId: string };
	server.snapshot = {
		...server.snapshot,
		enrollments: [
			...server.snapshot.enrollments,
			enrollmentRow({ id: `e-${studentId}`, classId: "c-new", studentId }),
		],
	};
}

async function fillAndSubmit(students: string[] = ["An", "Bình"]) {
	const view = renderWithKernel(<Page />);
	const form = await screen.findByRole("dialog");
	fireEvent.change(within(form).getByLabelText(/Tên lớp/), {
		target: { value: "Writing tối" },
	});
	fireEvent.click(within(form).getByRole("button", { name: "Writing" }));
	fireEvent.click(within(form).getByRole("button", { name: "T2" }));
	fireEvent.click(await within(form).findByLabelText(/Cô Lan/));
	fireEvent.click(within(form).getByLabelText(/Thầy Minh/));
	for (const name of students) {
		fireEvent.click(within(form).getByLabelText(new RegExp(name)));
	}
	fireEvent.click(within(form).getByRole("button", { name: "Tạo lớp" }));
	return view;
}
const openedClass = () =>
	expect(routerState.navigate).toHaveBeenCalledWith({
		to: "/classes/$classId",
		params: { classId: "c-new" },
	});

beforeEach(() => {
	resetRouterState();
	toast.success.mockClear();
	toast.warning.mockClear();
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("Lập lớp của chủ trung tâm", () => {
	it("creates the class, assigns its teachers, adds its students and opens it", async () => {
		const server = serve();
		await fillAndSubmit();
		await waitFor(openedClass);
		expect(writes(server)).toEqual([
			"/api/classes",
			"/api/classes/c-new/teachers",
			"/api/classes/c-new/enroll",
			"/api/classes/c-new/enroll",
		]);
		expect(
			server.writes.find((w) => w.path.endsWith("/teachers"))?.body,
		).toEqual({ assign: ["lan", "minh"] });
		expect(
			server.writes
				.filter((w) => w.path.endsWith("/enroll"))
				.map((w) => w.body),
		).toEqual([
			{ studentId: "s-1", activateNow: false },
			{ studentId: "s-2", activateNow: false },
		]);
		expect(toast.success).toHaveBeenCalledWith("Đã tạo lớp Writing tối.");
	});

	it("keeps the class when a later step fails and repeats only that step", async () => {
		let refuseTeachers = true;
		let refuseStudent = true;
		let enrolls = 0;
		const server = serve((path) => {
			if (path.endsWith("/teachers") && refuseTeachers) {
				return { status: 500, body: {} };
			}
			if (path.endsWith("/enroll")) {
				enrolls += 1;
				// Học viên thứ hai: máy chủ đã ghi nhưng câu trả lời bị mất.
				if (enrolls === 2 && refuseStudent) return { status: 502, body: {} };
				if (enrolls === 3) {
					return { status: 409, body: { error: "student already enrolled" } };
				}
			}
			return undefined;
		});
		await fillAndSubmit();
		expect(await screen.findByText("Chưa gán được giáo viên")).toBeTruthy();
		expect(
			await screen.findByText(
				"Đã thêm 1/2 học viên. Chưa thêm được 1 học viên: Bình",
			),
		).toBeTruthy();
		expect(dialog().textContent).toContain("Lớp đã được tạo");
		expect(routerState.navigate).not.toHaveBeenCalled();

		refuseTeachers = false;
		refuseStudent = false;
		fireEvent.click(screen.getByRole("button", { name: "Gán lại giáo viên" }));
		await waitFor(() =>
			expect(screen.queryByText("Chưa gán được giáo viên")).toBeNull(),
		);
		await waitFor(() =>
			expect(
				(
					screen.getByRole("button", {
						name: "Thêm lại học viên",
					}) as HTMLButtonElement
				).disabled,
			).toBe(false),
		);
		fireEvent.click(screen.getByRole("button", { name: "Thêm lại học viên" }));
		await waitFor(() =>
			expect(screen.queryByText(/Chưa thêm được/)).toBeNull(),
		);
		expect(
			writes(server).filter((path) => path === "/api/classes"),
		).toHaveLength(1);
		expect(
			server.writes
				.filter((w) => w.path.endsWith("/enroll"))
				.map((w) => (w.body as { studentId: string }).studentId),
		).toEqual(["s-1", "s-2", "s-2"]);

		fireEvent.click(screen.getByRole("button", { name: "Mở trang lớp" }));
		openedClass();
	});

	it("counts every student in, loads the center's data once and guards the page meanwhile", async () => {
		const students = Array.from({ length: 25 }, (_, i) =>
			studentRow({
				id: `s-${i}`,
				name: `Học viên ${String(i + 1).padStart(2, "0")}`,
			}),
		);
		let enrolled = 0;
		let resume: () => void = () => undefined;
		const paused = new Promise<void>((resolve) => {
			resume = resolve;
		});
		const server = serve(async (path, current, body) => {
			if (!path.endsWith("/enroll")) return undefined;
			if (enrolled === 8) await paused;
			enrolled += 1;
			enroll(current, body);
			return { status: 201, body: { id: `e-${enrolled}` } };
		}, students);
		await fillAndSubmit(students.map((student) => student.name));
		expect(await screen.findByText("Đã thêm 8/25")).toBeTruthy();
		const loadsBefore = server.snapshotLoads;

		const leaving = () => {
			const event = new Event("beforeunload", { cancelable: true });
			window.dispatchEvent(event);
			return event.defaultPrevented;
		};
		expect(leaving()).toBe(true);
		const blocker = () =>
			vi.mocked(useBlocker).mock.lastCall?.[0] as unknown as {
				disabled: boolean;
				shouldBlockFn: (to: unknown) => Promise<boolean>;
			};
		const confirm = vi.fn(() => false);
		vi.stubGlobal("confirm", confirm);
		const go = (pathname: string) =>
			blocker().shouldBlockFn({
				current: { pathname: "/classes" },
				next: { pathname },
			});
		expect(blocker().disabled).toBe(false);
		expect(await go("/dashboard")).toBe(true);
		expect(await go("/classes")).toBe(false);
		expect(confirm).toHaveBeenCalledTimes(1);

		resume();
		await waitFor(openedClass);
		expect(server.snapshotLoads).toBe(loadsBefore + 1);
		// Trang lớp tự mở ngay khi xong nên không được hỏi lại.
		expect(await go("/classes/c-new")).toBe(false);
		await waitFor(() => expect(leaving()).toBe(false));
	});

	it("trusts what the server has, not the answers that got lost", async () => {
		const server = serve((path, current, body) => {
			if (path.endsWith("/enroll")) {
				// Bình đã vào lớp nhưng câu trả lời bị mất; An thì chưa được ghi.
				if ((body as { studentId: string }).studentId === "s-2") {
					enroll(current, body);
				}
				return { status: 502, body: {} };
			}
			return undefined;
		});
		await fillAndSubmit();
		expect(
			await screen.findByText(
				"Đã thêm 1/2 học viên. Chưa thêm được 1 học viên: An",
			),
		).toBeTruthy();

		// Không tải lại được danh sách thì không được khẳng định là chưa thêm.
		server.snapshotReply = () => ({ status: 503, body: {} });
		fireEvent.click(screen.getByRole("button", { name: "Thêm lại học viên" }));
		expect(
			await screen.findByText(
				"Đã thêm 1/2 học viên. Chưa rõ kết quả của 1 học viên: An",
			),
		).toBeTruthy();
	});

	it("stops where it is and says so when the owner leaves the page", async () => {
		let release: () => void = () => undefined;
		const paused = new Promise<void>((resolve) => {
			release = resolve;
		});
		const server = serve(async (path, current, body) => {
			if (!path.endsWith("/enroll")) return undefined;
			await paused;
			enroll(current, body);
			return { status: 201, body: { id: "e" } };
		});
		const { unmount } = await fillAndSubmit();
		expect(await screen.findByText("Đã thêm 0/2")).toBeTruthy();
		unmount();
		release();
		await waitFor(() =>
			expect(toast.warning).toHaveBeenCalledWith(
				"Lớp Writing tối: đã thêm 1/2 học viên. Thêm những người còn lại ở trang lớp.",
			),
		);
		expect(writes(server).filter((p) => p.endsWith("/enroll"))).toHaveLength(1);
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("does not pull the owner back when the teachers are saved after they left", async () => {
		let release: () => void = () => undefined;
		const paused = new Promise<void>((resolve) => {
			release = resolve;
		});
		const server = serve(async (path) => {
			if (path.endsWith("/teachers")) await paused;
			return undefined;
		});
		const { unmount } = await fillAndSubmit([]);
		await waitFor(() =>
			expect(writes(server)).toContain("/api/classes/c-new/teachers"),
		);
		unmount();
		release();
		// Đủ để lượt ghi và lần nạp lại sau nó chạy xong.
		await new Promise((resolve) => setTimeout(resolve, 50));
		expect(toast.success).not.toHaveBeenCalled();
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("finds the class it made when the answer to the first step is lost", async () => {
		let stored = true;
		const server = serve((path, current) => {
			if (path !== "/api/classes") return undefined;
			if (stored) {
				current.snapshot = {
					...current.snapshot,
					classes: [classRow({ id: "c-new", name: "Writing tối" })],
				};
			}
			return { status: 502, body: {} };
		});
		await fillAndSubmit();
		fireEvent.click(
			await within(dialog()).findByRole("button", { name: /Tải lại/ }),
		);
		await waitFor(openedClass);
		expect(writes(server)).toContain("/api/classes/c-new/teachers");
		cleanup();

		// Lần này máy chủ chưa kịp ghi: form ở lại để gửi lại.
		stored = false;
		server.snapshot = { ...server.snapshot, classes: [] };
		server.writes.length = 0;
		await fillAndSubmit();
		fireEvent.click(
			await within(dialog()).findByRole("button", { name: /Tải lại/ }),
		);
		expect(await within(dialog()).findByText(/Lớp chưa được tạo/)).toBeTruthy();
		expect(writes(server)).toEqual(["/api/classes"]);
	});
});
