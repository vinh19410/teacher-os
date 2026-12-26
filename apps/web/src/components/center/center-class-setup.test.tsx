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
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { useState } from "react";
import { CenterClassSetup } from "./center-class-setup";

function Page() {
	const [open, setOpen] = useState(true);
	return <CenterClassSetup open={open} onClose={() => setOpen(false)} />;
}

type Override = (path: string, server: KernelServer) => KernelReply | undefined;

/** Lớp được tạo với id `c-new`; `override` đổi câu trả lời của một bước. */
function serve(override: Override = () => undefined) {
	const staff = classStaffServer({
		teachers: [
			teacherRow({ userId: "lan", name: "Cô Lan" }),
			teacherRow({ userId: "minh", name: "Thầy Minh" }),
		],
		classes: [staffingRow({ classId: "c-new", className: "Writing tối" })],
	});
	return startKernelServer(
		snapshotFixture({
			students: [
				studentRow({ id: "s-1", name: "An" }),
				studentRow({ id: "s-2", name: "Bình" }),
			],
		}),
		(req, server) => {
			const reply = override(req.path, server);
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

async function fillAndSubmit() {
	renderWithKernel(<Page />);
	const form = await screen.findByRole("dialog");
	fireEvent.change(within(form).getByLabelText(/Tên lớp/), {
		target: { value: "Writing tối" },
	});
	fireEvent.click(within(form).getByRole("button", { name: "Writing" }));
	fireEvent.click(within(form).getByRole("button", { name: "T2" }));
	fireEvent.click(await within(form).findByLabelText(/Cô Lan/));
	fireEvent.click(within(form).getByLabelText(/Thầy Minh/));
	fireEvent.click(within(form).getByLabelText(/An/));
	fireEvent.click(within(form).getByLabelText(/Bình/));
	fireEvent.click(within(form).getByRole("button", { name: "Tạo lớp" }));
}
const openedClass = () =>
	expect(routerState.navigate).toHaveBeenCalledWith({
		to: "/classes/$classId",
		params: { classId: "c-new" },
	});

beforeEach(() => {
	resetRouterState();
	toast.success.mockClear();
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
		expect(toast.success).toHaveBeenCalledWith("Đã lập lớp Writing tối.");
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
			await screen.findByText("Chưa thêm được 1 học viên: Bình"),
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
