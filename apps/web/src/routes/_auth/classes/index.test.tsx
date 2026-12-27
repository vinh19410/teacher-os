// @vitest-environment jsdom

import { cleanup, fireEvent, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
	syllabusRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

const build = vi.hoisted(() => ({ portal: "teacher" as "teacher" | "center" }));
vi.mock("@/lib/portal", async (original) => ({
	...(await original<typeof import("@/lib/portal")>()),
	get PORTAL() {
		return build.portal;
	},
}));

import { Route as ClassesRouteDef, validateClassesSearch } from "./index";

const ClassesRoute =
	(
		ClassesRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(ClassesRouteDef as unknown as { component: React.ComponentType }).component;

beforeEach(() => {
	resetRouterState();
	startKernelServer(
		snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS Writing", syllabusId: "sy-c" }),
				classRow({ id: "cl-2", name: "IELTS Speaking" }),
			],
			syllabi: [
				syllabusRow({
					id: "sy-c",
					name: "Writing 7.0 (bản lớp)",
					classId: "cl-1",
					sourceTemplateId: null,
				}),
			],
			students: [
				studentRow({ id: "st-1" }),
				studentRow({ id: "st-2", name: "Học viên Hai" }),
			],
			enrollments: [
				enrollmentRow({ id: "en-1", classId: "cl-1", studentId: "st-1" }),
				enrollmentRow({ id: "en-2", classId: "cl-1", studentId: "st-2" }),
			],
		}),
	);
});

afterEach(() => {
	build.portal = "teacher";
	cleanup();
	vi.unstubAllGlobals();
});

function classCard(name: string): HTMLElement {
	return screen
		.getByRole("heading", { level: 3, name })
		.closest("button") as HTMLElement;
}

describe("classes list", () => {
	it("shows each class with its roster size from enrollments and its syllabus", async () => {
		renderWithKernel(<ClassesRoute />);
		await screen.findByRole("heading", { level: 3, name: "IELTS Writing" });
		const writing = classCard("IELTS Writing").textContent ?? "";
		expect(writing).toContain("2 học viên");
		expect(writing).toContain("Writing 7.0 (bản lớp)");
		const speaking = classCard("IELTS Speaking").textContent ?? "";
		expect(speaking).toContain("0 học viên");
		expect(speaking).toContain("chưa gán");
	});

	it.each([
		["center", "1 học viên (2 chờ xác nhận) · Giáo trình: chưa gán"],
		["teacher", "1 học viên · Giáo trình: chưa gán"],
	] as const)(
		"counts who is still to confirm only in the %s app",
		async (portal, line) => {
			build.portal = portal;
			startKernelServer(
				snapshotFixture({
					classes: [classRow({ id: "cl-1", name: "Lớp mới" })],
					enrollments: [
						enrollmentRow({ id: "e-1", studentId: "st-1" }),
						enrollmentRow({ id: "e-2", studentId: "st-2", status: "invited" }),
						enrollmentRow({ id: "e-3", studentId: "st-3", status: "invited" }),
					],
				}),
				(req) =>
					req.path === "/api/class-teachers"
						? { status: 200, body: { teachers: [], classes: [] } }
						: undefined,
			);
			renderWithKernel(<ClassesRoute />);
			expect(await screen.findByText(line)).toBeTruthy();
		},
	);

	it("opens the clicked class", async () => {
		renderWithKernel(<ClassesRoute />);
		await screen.findByRole("heading", { level: 3, name: "IELTS Speaking" });
		fireEvent.click(classCard("IELTS Speaking"));
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/classes/$classId",
			params: { classId: "cl-2" },
		});
	});

	it("omits level, skills, and mode metadata cluster from teacher class cards while keeping mode filters working", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({
						id: "cl-ielts",
						name: "[IB] Vy 1-1",
						type: "ielts",
						level: "Band 5.5",
						skills: ["Writing", "Speaking", "Reading", "Listening"],
						mode: "Offline",
						sessionsTotal: 26,
						schedule: "T2 & T4 · 19:00–20:30",
					}),
					classRow({
						id: "cl-comm",
						name: "Giao tiếp cơ bản",
						type: "communication",
						level: "",
						skills: [],
						mode: "Online",
						sessionsTotal: 16,
						schedule: "T3 & T5 · 18:30–20:00",
					}),
				],
			}),
		);
		renderWithKernel(<ClassesRoute />);
		await screen.findByRole("heading", { level: 3, name: "[IB] Vy 1-1" });

		const ieltsCardText = classCard("[IB] Vy 1-1").textContent ?? "";
		expect(ieltsCardText).toContain("01 · IELTS");
		expect(ieltsCardText).toContain("[IB] Vy 1-1");
		expect(ieltsCardText).toContain("26 buổi");
		expect(ieltsCardText).toContain("Đang học");
		expect(ieltsCardText).not.toContain("Band 5.5");
		expect(ieltsCardText).not.toContain("Writing");
		expect(ieltsCardText).not.toContain("Speaking");
		expect(ieltsCardText).not.toContain("Reading");
		expect(ieltsCardText).not.toContain("Listening");
		expect(ieltsCardText).not.toContain("Offline");

		const commCardText = classCard("Giao tiếp cơ bản").textContent ?? "";
		expect(commCardText).toContain("02 · Giao tiếp");
		expect(commCardText).not.toContain("Online");

		fireEvent.click(screen.getByRole("button", { name: "Trực tiếp" }));
		expect(
			screen.getByRole("heading", { level: 3, name: "[IB] Vy 1-1" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("heading", { level: 3, name: "Giao tiếp cơ bản" }),
		).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "Trực tuyến" }));
		expect(
			screen.getByRole("heading", { level: 3, name: "Giao tiếp cơ bản" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("heading", { level: 3, name: "[IB] Vy 1-1" }),
		).toBeNull();
	});
});

describe("classes list header and filters", () => {
	it("counts active classes from the kernel and filters by Vietnamese chips", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "Lớp online", mode: "Online" }),
					classRow({ id: "cl-2", name: "Lớp offline", mode: "Offline" }),
					classRow({ id: "cl-3", name: "Lớp tạm dừng", status: "paused" }),
				],
			}),
		);
		renderWithKernel(<ClassesRoute />);
		expect(await screen.findByText("2 lớp đang hoạt động")).toBeTruthy();

		expect(chipLabels()).toEqual([
			"Tất cả",
			"Trực tuyến",
			"Trực tiếp",
			"Đang học",
			"Tạm dừng",
		]);

		fireEvent.click(screen.getByRole("button", { name: "Trực tiếp" }));
		expect(
			screen.getByRole("heading", { level: 3, name: "Lớp offline" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("heading", { level: 3, name: "Lớp online" }),
		).toBeNull();
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/classes",
			search: { filter: "offline" },
			replace: true,
		});

		fireEvent.click(screen.getByRole("button", { name: "Đang học" }));
		expect(
			screen.queryByRole("heading", { level: 3, name: "Lớp tạm dừng" }),
		).toBeNull();
		expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(2);

		fireEvent.click(screen.getByRole("button", { name: "Tạm dừng" }));
		expect(
			screen.getByRole("heading", { level: 3, name: "Lớp tạm dừng" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("heading", { level: 3, name: "Lớp online" }),
		).toBeNull();
		expect(screen.getAllByRole("heading", { level: 3 })).toHaveLength(1);
		expect(routerState.navigate).toHaveBeenLastCalledWith({
			to: "/classes",
			search: { filter: "paused" },
			replace: true,
		});
	});

	it("restores active filter from URL search params and normalizes invalid filter (#694)", async () => {
		vi.unstubAllGlobals();
		routerState.search = { filter: "paused" };
		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-1", name: "Lớp online", mode: "Online" }),
					classRow({ id: "cl-3", name: "Lớp tạm dừng", status: "paused" }),
				],
			}),
		);
		renderWithKernel(<ClassesRoute />);
		expect(
			await screen.findByRole("heading", { level: 3, name: "Lớp tạm dừng" }),
		).toBeTruthy();
		expect(
			screen.queryByRole("heading", { level: 3, name: "Lớp online" }),
		).toBeNull();

		expect(validateClassesSearch({})).toEqual({});
		expect(validateClassesSearch({ filter: "paused" })).toEqual({
			filter: "paused",
		});
		expect(validateClassesSearch({ filter: "bogus" })).toEqual({});
	});
});

describe("classes list — create deep link", () => {
	it("opens the create form from the URL and drops only the action on close", async () => {
		routerState.search = { filter: "active", action: "create" };
		renderWithKernel(<ClassesRoute />);
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/classes",
			search: { filter: "active" },
			replace: true,
		});
	});

	it("leaves the URL alone when the form was opened with the button", async () => {
		renderWithKernel(<ClassesRoute />);
		fireEvent.click(await screen.findByRole("button", { name: "+ Tạo lớp" }));
		const dialog = await screen.findByRole("dialog");
		fireEvent.click(within(dialog).getByRole("button", { name: "Đóng" }));
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("accepts only the known action", () => {
		expect(validateClassesSearch({ action: "create" })).toEqual({
			action: "create",
		});
		expect(validateClassesSearch({ action: "delete" })).toEqual({});
	});
});

function chipLabels(): string[] {
	return within(screen.getByRole("group"))
		.getAllByRole("button")
		.map((b) => b.textContent ?? "");
}
