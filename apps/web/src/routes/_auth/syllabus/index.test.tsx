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
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	syllabusRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route as SyllabusRouteDef } from "./index";

const SyllabusRoute =
	(
		SyllabusRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(SyllabusRouteDef as unknown as { component: React.ComponentType }).component;

beforeEach(() => {
	resetRouterState();
	startKernelServer(
		snapshotFixture({
			syllabi: [
				syllabusRow({ id: "sy-t", name: "Template Writing" }),
				syllabusRow({ id: "sy-unused", name: "Template Speaking" }),
				// Class copy imported from sy-t: lives on cl-1, never in the gallery.
				syllabusRow({
					id: "sy-c",
					name: "Bản sao của lớp",
					classId: "cl-1",
					sourceTemplateId: "sy-t",
				}),
			],
			classes: [
				classRow({ id: "cl-1", syllabusId: "sy-c" }),
				// Pointer equality to a template is NOT "in use" (no imported copy).
				classRow({ id: "cl-2", syllabusId: "sy-unused" }),
			],
		}),
	);
});

afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
});

function card(name: string): HTMLElement {
	return screen
		.getByRole("heading", { level: 3, name })
		.closest('[role="button"]') as HTMLElement;
}

describe("syllabus gallery", () => {
	it("lists shared templates only, never a class's imported copy", async () => {
		renderWithKernel(<SyllabusRoute />);
		expect(await screen.findByText("Template Writing")).toBeTruthy();
		expect(screen.getByText("Template Speaking")).toBeTruthy();
		expect(screen.queryByText("Bản sao của lớp")).toBeNull();
	});

	it("counts classes using a template by imported copies (provenance)", async () => {
		renderWithKernel(<SyllabusRoute />);
		await screen.findByText("Template Writing");
		expect(
			within(card("Template Writing")).getByText("Đang dùng 1 lớp"),
		).toBeTruthy();
		expect(
			within(card("Template Speaking")).getByText("Đang dùng 0 lớp"),
		).toBeTruthy();
	});

	it("disables delete while a template is in use (#971)", async () => {
		renderWithKernel(<SyllabusRoute />);
		await screen.findByText("Template Writing");
		const usedDelete = within(card("Template Writing")).getByRole("button", {
			name: "Xóa giáo trình Template Writing",
		}) as HTMLButtonElement;
		const freeDelete = within(card("Template Speaking")).getByRole("button", {
			name: "Xóa giáo trình Template Speaking",
		}) as HTMLButtonElement;
		expect(usedDelete.getAttribute("aria-disabled")).toBe("true");
		expect(usedDelete.title).toContain("Đang dùng 1 lớp");
		expect(freeDelete.getAttribute("aria-disabled")).toBeNull();
		fireEvent.click(usedDelete);
		fireEvent.keyDown(usedDelete, { key: "Enter" });
		fireEvent.keyDown(usedDelete, { key: " " });
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(routerState.navigate).not.toHaveBeenCalled();

		fireEvent.click(freeDelete);
		const dialog = screen.getByRole("dialog");
		expect(
			within(dialog).getByRole("button", { name: "Xóa template" }),
		).toBeTruthy();
	});
});

describe("create syllabus from the gallery", () => {
	function fillName(dialog: HTMLElement, name: string) {
		fireEvent.change(within(dialog).getByLabelText(/Tên syllabus/), {
			target: { value: name },
		});
	}

	it("opens the new syllabus once the created one is in the refreshed snapshot", async () => {
		vi.unstubAllGlobals();
		const server = startKernelServer(snapshotFixture(), (req, srv) => {
			srv.snapshot.syllabi.push(syllabusRow({ id: "sy-new", name: "Mới" }));
			return req.path === "/api/syllabus-templates"
				? { status: 201, body: { id: "sy-new" } }
				: undefined;
		});
		renderWithKernel(<SyllabusRoute />);
		fireEvent.click(
			await screen.findByRole("button", { name: "+ Tạo syllabus" }),
		);
		const dialog = screen.getByRole("dialog");
		fillName(dialog, "Mới");
		fireEvent.click(within(dialog).getByRole("button", { name: "Writing" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo" }));

		await waitFor(() =>
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/syllabus/$syllabusId",
				params: { syllabusId: "sy-new" },
			}),
		);
		expect(server.writes).toHaveLength(1);
	});

	it("does not navigate into a syllabus the snapshot could not confirm", async () => {
		vi.unstubAllGlobals();
		startKernelServer(snapshotFixture(), (_req, srv) => {
			srv.snapshotReply = () => ({ status: 503, body: {} });
			return { status: 201, body: { id: "sy-new" } };
		});
		vi.spyOn(console, "warn").mockImplementation(() => {});
		renderWithKernel(<SyllabusRoute />);
		fireEvent.click(
			await screen.findByRole("button", { name: "+ Tạo syllabus" }),
		);
		const dialog = screen.getByRole("dialog");
		fillName(dialog, "Mới");
		fireEvent.click(within(dialog).getByRole("button", { name: "Writing" }));
		fireEvent.click(within(dialog).getByRole("button", { name: "Tạo" }));

		expect(
			await within(dialog).findByRole("button", { name: "Tải lại" }),
		).toBeTruthy();
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("keeps what was typed when the dialog is closed and reopened", async () => {
		renderWithKernel(<SyllabusRoute />);
		fireEvent.click(
			await screen.findByRole("button", { name: "+ Tạo syllabus" }),
		);
		fillName(screen.getByRole("dialog"), "Bản nháp dở");
		fireEvent.click(
			within(screen.getByRole("dialog")).getByRole("button", { name: "Hủy" }),
		);
		expect(screen.queryByRole("dialog")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "+ Tạo syllabus" }));
		expect(
			(
				within(screen.getByRole("dialog")).getByLabelText(
					/Tên syllabus/,
				) as HTMLInputElement
			).value,
		).toBe("Bản nháp dở");
	});
});

describe("syllabus gallery header and filters", () => {
	it("is titled Giáo trình and filters with Vietnamese skill chips", async () => {
		renderWithKernel(<SyllabusRoute />);
		expect(
			await screen.findByRole("heading", { level: 1, name: "Giáo trình" }),
		).toBeTruthy();
		expect(
			within(screen.getByRole("group"))
				.getAllByRole("button")
				.map((b) => b.textContent),
		).toEqual(["Tất cả", "Viết", "Nói", "Đọc", "Nghe"]);
	});

	it("shows Excel-only guidance in empty state", async () => {
		startKernelServer(snapshotFixture());
		renderWithKernel(<SyllabusRoute />);
		const empty = await screen.findByTestId("syllabus-empty-state");
		expect(empty.textContent).toContain("file Excel (.xlsx).");
		expect(empty.textContent).not.toContain("CSV");
	});

	it("hides level tag for communication syllabus while keeping level tag for IELTS syllabus", async () => {
		vi.unstubAllGlobals();
		startKernelServer(
			snapshotFixture({
				syllabi: [
					syllabusRow({
						id: "sy-ielts",
						name: "IELTS Writing 7.0",
						type: "ielts",
						level: "Band 7.0",
						skills: ["Writing"],
					}),
					syllabusRow({
						id: "sy-comm",
						name: "Giao tiếp phản xạ",
						type: "communication",
						level: "Band 6.5",
						skills: [],
					}),
				],
			}),
		);
		renderWithKernel(<SyllabusRoute />);
		await screen.findByText("Giao tiếp phản xạ");
		expect(
			within(card("IELTS Writing 7.0")).getByText("Band 7.0"),
		).toBeTruthy();
		const commCard = card("Giao tiếp phản xạ");
		expect(within(commCard).getByText("Giao tiếp")).toBeTruthy();
		expect(within(commCard).queryByText("Band 6.5")).toBeNull();
	});
});

describe("duplicate syllabus from the gallery", () => {
	it("enables Nhân bản on every card (including inUse > 0) and opens modal without triggering card navigation", async () => {
		renderWithKernel(<SyllabusRoute />);
		await screen.findByText("Template Writing");

		const usedCard = card("Template Writing");
		const usedDupBtn = within(usedCard).getByTestId(
			"duplicate-syllabus-btn-sy-t",
		) as HTMLButtonElement;
		expect(usedDupBtn.disabled).toBe(false);
		expect(
			within(usedCard)
				.getByRole("button", { name: "Xóa giáo trình Template Writing" })
				.getAttribute("aria-disabled"),
		).toBe("true");

		fireEvent.click(usedDupBtn);
		expect(routerState.navigate).not.toHaveBeenCalled();

		const dialog = await screen.findByRole("dialog", {
			name: "Nhân bản syllabus",
		});
		expect(
			within(dialog).getByTestId("duplicate-syllabus-source-summary")
				.textContent,
		).toContain("không ảnh hưởng 1 lớp đang dùng giáo trình gốc");

		const nameInput = within(dialog).getByTestId(
			"duplicate-syllabus-name-input",
		) as HTMLInputElement;
		expect(nameInput.value).toBe("Template Writing (Bản sao)");

		// Gõ Space / Enter trong modal hoisted ngoài Card không trigger Card.onKeyDown
		fireEvent.keyDown(nameInput, { key: " " });
		fireEvent.keyDown(nameInput, { key: "Enter" });
		fireEvent.change(nameInput, {
			target: { value: "Template Writing Custom" },
		});
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("stops Enter and Space key propagation from the Nhân bản button to the Card", async () => {
		renderWithKernel(<SyllabusRoute />);
		await screen.findByText("Template Speaking");

		const freeDupBtn = within(card("Template Speaking")).getByTestId(
			"duplicate-syllabus-btn-sy-unused",
		);
		fireEvent.keyDown(freeDupBtn, { key: "Enter" });
		fireEvent.keyDown(freeDupBtn, { key: " " });
		expect(routerState.navigate).not.toHaveBeenCalled();
	});

	it("duplicates from gallery and navigates to /syllabus/$newId after snapshot refresh", async () => {
		vi.unstubAllGlobals();
		const server = startKernelServer(
			snapshotFixture({
				syllabi: [
					syllabusRow({
						id: "sy-t",
						name: "Template Writing",
						skills: ["Writing"],
					}),
				],
			}),
			(req, srv) => {
				if (req.path === "/api/syllabus-templates/sy-t/duplicate") {
					srv.snapshot.syllabi.push(
						syllabusRow({
							id: "sy-dup",
							name: "Template Writing (Bản sao)",
							skills: ["Writing"],
						}),
					);
					return { status: 201, body: { ok: true, id: "sy-dup" } };
				}
				return undefined;
			},
		);

		renderWithKernel(<SyllabusRoute />);
		fireEvent.click(await screen.findByTestId("duplicate-syllabus-btn-sy-t"));
		const dialog = await screen.findByRole("dialog", {
			name: "Nhân bản syllabus",
		});
		fireEvent.click(
			within(dialog).getByTestId("duplicate-syllabus-submit-btn"),
		);

		await waitFor(() =>
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/syllabus/$syllabusId",
				params: { syllabusId: "sy-dup" },
			}),
		);
		expect(server.writes).toHaveLength(1);
		expect(server.writes[0]?.path).toBe(
			"/api/syllabus-templates/sy-t/duplicate",
		);
	});
});
