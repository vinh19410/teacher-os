// @vitest-environment jsdom
import { cleanup, fireEvent, screen, waitFor } from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRouterState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import { VocabAssignGroupToClassModal } from "./vocab-assign-group-modal";

describe("VocabAssignGroupToClassModal", () => {
	afterEach(() => {
		vi.restoreAllMocks();
		cleanup();
		resetRouterState();
		vi.unstubAllGlobals();
	});

	it("renders single-source summary, source selector with initialSource, excludes source class, orders active before paused, and handles closed aria-live", async () => {
		const snap = snapshotFixture({
			classes: [
				classRow({ id: "cl-paused", name: "IELTS Paused", status: "paused" }),
				classRow({ id: "cl-src", name: "IELTS Source", status: "active" }),
				classRow({ id: "cl-target", name: "IELTS Target", status: "active" }),
			],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Academic Bundle",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "grp-single",
					name: "Bank Only Bundle",
					createdAt: "2026-10-02T00:00:00.000Z",
					updatedAt: "2026-10-02T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-hub-1",
					classId: null,
					groupId: "grp-1",
					title: "Hub Deck 1",
					lang: "en",
					wordCount: 12,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "d-src-1",
					classId: "cl-src",
					groupId: "grp-1",
					title: "Source Deck 1",
					lang: "en",
					wordCount: 8,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T01:00:00.000Z",
				},
				{
					id: "d-only-hub",
					classId: null,
					groupId: "grp-single",
					title: "Single Bank Deck",
					lang: "en",
					wordCount: 5,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-02T00:00:00.000Z",
				},
			],
		});
		startKernelServer(snap);

		// Closed modal renders 0 aria-live="polite" elements
		const closedView = renderWithKernel(
			<VocabAssignGroupToClassModal
				open={false}
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Academic Bundle" }}
			/>,
		);
		await waitFor(() => expect(closedView.container).toBeTruthy());
		expect(
			closedView.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(0);
		closedView.unmount();

		// Single-source summary when only Bank has decks
		const singleView = renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-single", name: "Bank Only Bundle" }}
			/>,
		);
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-assign-group-source-summary").textContent,
			).toContain("Ngân hàng riêng"),
		);
		expect(screen.queryByTestId("vocab-assign-group-source")).toBeNull();
		singleView.unmount();

		// Multi-source with initialSource="class:cl-src": shows source selector, excludes cl-src from class dropdown, orders active before paused
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Academic Bundle" }}
				initialSource="class:cl-src"
			/>,
		);
		const sourceSelect = (await screen.findByTestId(
			"vocab-assign-group-source",
		)) as HTMLSelectElement;
		expect(sourceSelect.value).toBe("class:cl-src");

		const classSelect = screen.getByTestId(
			"vocab-assign-group-class",
		) as HTMLSelectElement;
		const optionLabels = Array.from(classSelect.options).map((o) => ({
			value: o.value,
			text: o.textContent,
		}));
		expect(optionLabels).toEqual([
			{ value: "cl-target", text: "IELTS Target" },
			{ value: "cl-paused", text: "IELTS Paused (Tạm dừng)" },
		]);
		expect(classSelect.value).toBe("cl-target");
	});

	it("shows preview breakdown (alreadyInTarget, oversized, toAssign), disables submit when 0 assignable, and clones single batch with confirmation link", async () => {
		const cloneBodies: Array<Record<string, unknown>> = [];
		const snap = snapshotFixture({
			classes: [classRow({ id: "cl-target", name: "IELTS Target" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Mixed Group",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "grp-all-dup",
					name: "Already Assigned Group",
					createdAt: "2026-10-02T00:00:00.000Z",
					updatedAt: "2026-10-02T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-dup-src",
					classId: null,
					groupId: "grp-1",
					title: "Already Cloned",
					lang: "en",
					wordCount: 10,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "d-target-dup",
					classId: "cl-target",
					groupId: "grp-1",
					title: "Already Cloned",
					sourceDeckId: "d-dup-src",
					sourceLibraryDeckId: null,
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-01T01:00:00.000Z",
				},
				{
					id: "d-oversized",
					classId: null,
					groupId: "grp-1",
					title: "Huge 500 Deck",
					lang: "en",
					wordCount: 500,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T02:00:00.000Z",
				},
				{
					id: "d-fresh",
					classId: null,
					groupId: "grp-1",
					title: "Fresh Deck",
					lang: "en",
					wordCount: 15,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T03:00:00.000Z",
				},
				{
					id: "d-only-dup-src",
					classId: null,
					groupId: "grp-all-dup",
					title: "Only Dup",
					sourceLibraryDeckId: "lib-x",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-02T00:00:00.000Z",
				},
				{
					id: "d-target-lib-dup",
					classId: "cl-target",
					groupId: null,
					title: "Target From Lib",
					sourceLibraryDeckId: "lib-x",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-10-02T01:00:00.000Z",
				},
			],
		});
		startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				const body = req.body as Record<string, unknown>;
				cloneBodies.push(body);
				return {
					status: 201,
					body: {
						id: "cloned-fresh",
						updated: 1,
						skipped: 0,
						duplicates: [],
					},
				};
			}
			return undefined;
		});

		// When all decks in source already exist in target, submit is disabled
		const dupOnlyView = renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-all-dup", name: "Already Assigned Group" }}
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(true),
		);
		expect(screen.getByText("Đã có trong lớp")).toBeDefined();
		dupOnlyView.unmount();

		// Mixed group: 1 dup skipped, 1 oversized skipped with warning, 1 fresh assignable
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Mixed Group" }}
			/>,
		);
		await waitFor(() =>
			expect(screen.getByText(/Bỏ qua 1 bộ đã có/i)).toBeDefined(),
		);
		expect(screen.getByText("Đã có trong lớp")).toBeDefined();
		expect(screen.getByText("Vượt 499 từ/bộ")).toBeDefined();

		const submitBtn = screen.getByTestId(
			"vocab-assign-group-submit",
		) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(false);
		fireEvent.click(submitBtn);

		await waitFor(() => expect(cloneBodies).toHaveLength(1));
		expect(cloneBodies[0]).toEqual({
			classId: "cl-target",
			deckIds: ["d-fresh"],
			skipDuplicates: true,
		});

		const confirmLink = await screen.findByTestId(
			"vocab-assign-group-confirm-link",
		);
		expect(confirmLink.getAttribute("href")).toContain("/classes/cl-target");
		expect(confirmLink.getAttribute("href")).toContain("tab=vocab");
	});

	it("splits >500 statements into multiple batches with 1 final refresh and triggers toast.info when server reports all skipped", async () => {
		const cloneBodies: Array<Record<string, unknown>> = [];
		const snap = snapshotFixture({
			classes: [classRow({ id: "cl-target", name: "IELTS Target" })],
			vocabGroups: [
				{
					id: "grp-big",
					name: "Big Group",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-300a",
					classId: null,
					groupId: "grp-big",
					title: "Big A",
					lang: "en",
					wordCount: 300,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "d-300b",
					classId: null,
					groupId: "grp-big",
					title: "Big B",
					lang: "en",
					wordCount: 300,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T01:00:00.000Z",
				},
			],
		});
		let callIdx = 0;
		const server = startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				callIdx += 1;
				cloneBodies.push(req.body as Record<string, unknown>);
				return {
					status: 201,
					body: {
						id: `cloned-${callIdx}`,
						updated: 1,
						skipped: 0,
						duplicates: [],
					},
				};
			}
			return undefined;
		});

		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-big", name: "Big Group" }}
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(false),
		);
		const kernelGetsBefore = server.snapshotLoads;

		fireEvent.click(screen.getByTestId("vocab-assign-group-submit"));
		await waitFor(() => expect(cloneBodies).toHaveLength(2));
		await screen.findByTestId("vocab-assign-group-confirm-link");

		const kernelGetsAfter = server.snapshotLoads;
		// Only 1 refresh at end across 2 batches
		expect(kernelGetsAfter - kernelGetsBefore).toBe(1);
		cleanup();

		// All-skipped from server -> toast.info
		const infoSpy = vi.spyOn(toast, "info").mockImplementation(() => "");
		const onClose = vi.fn();
		startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				return {
					status: 200,
					body: { id: "", updated: 0, skipped: 1, duplicates: ["d-300a"] },
				};
			}
			return undefined;
		});
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={onClose}
				group={{ id: "grp-big", name: "Big Group" }}
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(false),
		);
		fireEvent.click(screen.getByTestId("vocab-assign-group-submit"));
		await waitFor(() => expect(infoSpy).toHaveBeenCalled());
		expect(onClose).toHaveBeenCalled();
	});

	it("calls refresh() on outcome-unknown and renders empty state when no target classes exist", async () => {
		const snap = snapshotFixture({
			classes: [classRow({ id: "cl-only", name: "Only Class" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Group 1",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-only",
					classId: "cl-only",
					groupId: "grp-1",
					title: "Class Only Deck",
					lang: "en",
					wordCount: 5,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "d-hub",
					classId: null,
					groupId: "grp-1",
					title: "Hub Deck",
					lang: "en",
					wordCount: 5,
					sourceLibraryDeckId: null,
					createdAt: "2026-10-01T01:00:00.000Z",
				},
			],
		});
		const server = startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				return { status: 500, body: { error: "timeout" } };
			}
			return undefined;
		});

		// Source = cl-only excludes cl-only -> 0 target classes -> empty state with /classes link
		const emptyTargetView = renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Group 1" }}
				initialSource="class:cl-only"
			/>,
		);
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-assign-group-empty-classes"),
			).toBeDefined(),
		);
		expect(
			screen
				.getByRole("link", { name: /Lớp học|Quản lý lớp/i })
				.getAttribute("href"),
		).toBe("/classes");
		emptyTargetView.unmount();

		// outcome-unknown still calls refresh() and keeps modal open with error banner
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Group 1" }}
				initialSource="independent"
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(false),
		);
		const kernelGetsBefore = server.snapshotLoads;
		fireEvent.click(screen.getByTestId("vocab-assign-group-submit"));
		await waitFor(() =>
			expect(screen.getByTestId("vocab-assign-group-error")).toBeDefined(),
		);
		const kernelGetsAfter = server.snapshotLoads;
		expect(kernelGetsAfter).toBeGreaterThan(kernelGetsBefore);
		cleanup();

		// 4xx definite-failure surfaces server reason cleanly without blind fallback to "mã 422"
		startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				return {
					status: 422,
					body: {
						code: "DECK_CLONE_TOO_LARGE",
						error: "Số từ vượt quá 500 trên 1 lượt",
					},
				};
			}
			return undefined;
		});
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Group 1" }}
				initialSource="independent"
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(false),
		);
		fireEvent.click(screen.getByTestId("vocab-assign-group-submit"));
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-assign-group-error").textContent,
			).toContain("Số từ vượt quá 500"),
		);
		cleanup();

		// Committed batch followed by failed refresh() keeps modal open with warning (never shows confirmation)
		const warnSpy = vi.spyOn(toast, "warning").mockImplementation(() => "");
		startKernelServer(snap, (req) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/clone"
			) {
				return {
					status: 201,
					body: { id: "cloned-1", updated: 1, skipped: 0, duplicates: [] },
				};
			}
			return undefined;
		});
		const mockedKernelFetch = globalThis.fetch;
		renderWithKernel(
			<VocabAssignGroupToClassModal
				open
				onClose={vi.fn()}
				group={{ id: "grp-1", name: "Group 1" }}
				initialSource="independent"
			/>,
		);
		await waitFor(() =>
			expect(
				(screen.getByTestId("vocab-assign-group-submit") as HTMLButtonElement)
					.disabled,
			).toBe(false),
		);
		vi.stubGlobal(
			"fetch",
			vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
				const url = String(input);
				const method = (init?.method ?? "GET").toUpperCase();
				if (method === "GET" && url.includes("/api/kernel")) {
					return new Response(JSON.stringify({ error: "refresh lost" }), {
						status: 500,
					});
				}
				return mockedKernelFetch(input, init);
			}),
		);
		fireEvent.click(screen.getByTestId("vocab-assign-group-submit"));
		await waitFor(() =>
			expect(
				screen.getByTestId("vocab-assign-group-error").textContent,
			).toContain("chưa xác nhận danh sách"),
		);
		expect(warnSpy).toHaveBeenCalled();
		expect(screen.queryByTestId("vocab-assign-group-confirm-link")).toBeNull();
	});
});
