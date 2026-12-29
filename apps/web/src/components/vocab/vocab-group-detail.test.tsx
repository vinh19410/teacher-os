// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { toast } from "sonner";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route as VocabGroupDetailRouteDef } from "@/routes/_auth/vocab/groups/$groupId";
import {
	classRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import {
	type VocabGroupDetailSearch,
	validateVocabGroupDetailSearch,
} from "./vocab-group-detail";

const VocabGroupDetailRouteBase =
	(
		VocabGroupDetailRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(VocabGroupDetailRouteDef as unknown as { component: React.ComponentType })
		.component;

function VocabGroupDetailHarness({
	groupId,
	initialSearch = {},
}: {
	groupId: string;
	initialSearch?: Record<string, unknown>;
}) {
	const [search, setSearch] = useState<VocabGroupDetailSearch>(() =>
		validateVocabGroupDetailSearch(initialSearch),
	);
	routerState.params = { groupId };
	routerState.search = { ...search };
	routerState.navigate = vi.fn(
		(opts: { search?: VocabGroupDetailSearch; to?: string }) => {
			if (opts.to === "/vocab/groups/$groupId" && opts.search) {
				setSearch(opts.search);
			}
		},
	);
	return <VocabGroupDetailRouteBase />;
}

describe("VocabGroupDetail (/vocab/groups/$groupId)", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		cleanup();
		resetRouterState();
		vi.unstubAllGlobals();
	});

	it("validates and sanitizes search params fail-closed", () => {
		expect(validateVocabGroupDetailSearch({})).toEqual({});
		expect(
			validateVocabGroupDetailSearch({
				classId: " cl-1 ",
				source: "independent",
			}),
		).toEqual({ classId: "cl-1" });
		expect(validateVocabGroupDetailSearch({ source: "all" })).toEqual({});
		expect(validateVocabGroupDetailSearch({ source: "all-classes" })).toEqual({
			source: "all-classes",
		});
		expect(validateVocabGroupDetailSearch({ source: "class:cl-2" })).toEqual({
			source: "class:cl-2",
		});

		for (const bad of [
			"",
			"   ",
			"cl 1",
			".",
			"..",
			"a..b",
			"a/b",
			"a\\b",
			"a?x=1",
			"a#top",
			"a\u0000b",
			"a\u202Eb",
			"x".repeat(201),
		]) {
			expect(validateVocabGroupDetailSearch({ classId: bad })).toEqual({});
			expect(
				validateVocabGroupDetailSearch({ source: `class:${bad}` }),
			).toEqual({});
		}
		expect(validateVocabGroupDetailSearch({ source: "unknown" })).toEqual({});
	});

	it("defaults to 'all' in hub mode, syncs ?source=, toggles copy button, and keeps single aria-live", async () => {
		const writeTextMock = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			configurable: true,
			value: { writeText: writeTextMock },
		});
		vi.spyOn(toast, "success");

		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "IELTS Core",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-bank",
					classId: null,
					groupId: "grp-1",
					title: "Bank Deck",
					lang: "en",
					wordCount: 10,
					createdAt: "2026-12-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-class",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Class Deck",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-12-01T00:01:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		startKernelServer(initialSnapshot);

		const view = renderWithKernel(
			<VocabGroupDetailHarness groupId="grp-1" initialSearch={{}} />,
		);

		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-detail-page")).toBeDefined();
		});
		expect(screen.getByTestId("vocab-deck-row-deck-bank")).toBeDefined();
		expect(screen.getByTestId("vocab-deck-row-deck-class")).toBeDefined();
		expect(screen.getByTestId("vocab-group-detail-copy-link")).toBeDefined();
		expect(screen.queryByTestId("vocab-manage-groups-btn")).toBeNull();
		expect(screen.queryByTestId("vocab-add-from-library")).toBeNull();
		// Default "all" has no active filter banner or clear button
		expect(screen.queryByTestId("vocab-deck-group-filter-clear")).toBeNull();
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);

		// Copy group link works
		await act(async () => {
			fireEvent.click(screen.getByTestId("vocab-group-detail-copy-link"));
		});
		expect(writeTextMock).toHaveBeenCalledWith(
			`${window.location.origin}/student/practice/vocabulary/groups/grp-1`,
		);
		expect(
			screen.getByTestId("vocab-group-detail-copy-link").textContent,
		).toContain("Đã sao chép");

		// Switch source filter to "independent" -> hides copy link & updates search
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "independent" },
		});
		await waitFor(() => {
			expect(screen.queryByTestId("vocab-deck-row-deck-class")).toBeNull();
		});
		expect(screen.queryByTestId("vocab-group-detail-copy-link")).toBeNull();
		expect(screen.getByTestId("vocab-deck-row-deck-bank")).toBeDefined();
		expect(screen.getByTestId("vocab-deck-group-filter-clear")).toBeDefined();
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);
	});

	it("keeps PageHead and VocabDeckList synchronized when ?source= is stale and clears empty filter back to 'all'", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Class Only Group",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-class",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Class Deck",
					lang: "en",
					wordCount: 15,
					createdAt: "2026-12-01T00:01:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		startKernelServer(initialSnapshot);

		renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-1"
				initialSearch={{ source: "class:cl-missing" }}
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-class")).toBeDefined();
		});
		// Stale source falls back to "all" in both PageHead and VocabDeckList
		expect(screen.getByTestId("vocab-group-detail-copy-link")).toBeDefined();
		expect(screen.getByTestId("vocab-group-detail-page").textContent).toContain(
			"1 bộ từ · 15 từ",
		);

		// Switching to independent (0 bank decks) shows group empty state (NOT vocab-deck-source-empty) + clear button
		fireEvent.change(screen.getByTestId("vocab-deck-source-filter"), {
			target: { value: "independent" },
		});
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-group-filter-empty")).toBeDefined();
		});
		expect(screen.queryByTestId("vocab-deck-source-empty")).toBeNull();
		expect(screen.getByTestId("vocab-empty-group-add-deck")).toBeDefined();

		fireEvent.click(screen.getByTestId("vocab-deck-group-filter-clear"));
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-class")).toBeDefined();
		});
	});

	it("scopes to valid ?classId=, falls back stale ?classId= cleanly, handles not-found, and redirects cleanly on delete", async () => {
		const initialSnapshot = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Class Scoped Group",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
				{
					id: "grp-empty",
					name: "Empty Group",
					createdAt: "2026-12-01T00:02:00.000Z",
					updatedAt: "2026-12-01T00:02:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "deck-cl-1",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Class 1 Deck",
					lang: "en",
					wordCount: 9,
					createdAt: "2026-12-01T00:01:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "deck-bank",
					classId: null,
					groupId: "grp-1",
					title: "Bank Deck Hidden In Class",
					lang: "en",
					wordCount: 7,
					createdAt: "2026-12-01T00:02:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});

		const server = startKernelServer(initialSnapshot, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/groups/delete"
			) {
				const body = req.body as { groupId: string };
				srv.snapshot.vocabGroups = (srv.snapshot.vocabGroups ?? []).filter(
					(g) => g.id !== body.groupId,
				);
				return { status: 200, body: { id: body.groupId } };
			}
			return undefined;
		});

		// 1) Valid ?classId=cl-1 scopes to class and sets back-link to class vocab tab
		const classView = renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-1"
				initialSearch={{ classId: "cl-1" }}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-row-deck-cl-1")).toBeDefined();
		});
		expect(screen.queryByTestId("vocab-deck-row-deck-bank")).toBeNull();
		expect(
			screen.getByTestId("vocab-group-detail-back").getAttribute("href"),
		).toBe("/classes/cl-1?tab=vocab");
		classView.unmount();

		// 2) Stale ?classId=cl-deleted falls back to Hub mode & shows notice
		const staleView = renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-1"
				initialSearch={{ classId: "cl-deleted" }}
			/>,
		);
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-group-detail-stale-class-notice"),
			).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-group-detail-back").getAttribute("href"),
		).toBe("/vocab");
		expect(screen.getByTestId("vocab-deck-row-deck-bank")).toBeDefined();
		staleView.unmount();

		// 3) Unknown group + stale classId renders not-found with safe /vocab back-link
		const missingView = renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-missing"
				initialSearch={{ classId: "cl-deleted" }}
			/>,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-group-detail-not-found")).toBeDefined();
		});
		expect(
			screen.getByTestId("vocab-group-detail-back").getAttribute("href"),
		).toBe("/vocab");
		missingView.unmount();

		// 4) Empty group shows create-in-group CTA; deleting group closes modal & redirects cleanly without flashing not-found
		renderWithKernel(
			<VocabGroupDetailHarness groupId="grp-empty" initialSearch={{}} />,
		);
		await waitFor(() => {
			expect(screen.getByTestId("vocab-empty-group-add-deck")).toBeDefined();
		});
		fireEvent.click(screen.getByTestId("vocab-group-detail-delete"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-group-delete-confirm-grp-empty"),
			).toBeDefined();
		});
		fireEvent.click(screen.getByTestId("vocab-group-delete-confirm-grp-empty"));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-group-detail-redirecting"),
			).toBeDefined();
		});
		expect(screen.queryByTestId("vocab-group-detail-not-found")).toBeNull();
		expect(
			screen.queryByTestId("vocab-group-delete-confirm-grp-empty"),
		).toBeNull();
		expect(routerState.navigate).toHaveBeenCalledWith({
			to: "/vocab",
			replace: true,
		});
		expect(
			server.writes.some(
				(w) =>
					w.method === "POST" && w.path === "/api/kernel/vocab/groups/delete",
			),
		).toBe(true);
	});

	it("renders 'Gán vào lớp' when org has decks in the group (including bank-only), hides on empty group, and preserves single aria-live", async () => {
		const snap = snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS 6.5" }),
				classRow({ id: "cl-2", name: "IELTS 7.0" }),
			],
			vocabGroups: [
				{
					id: "grp-bank-only",
					name: "Bank Only Group",
					createdAt: "2026-10-01T00:00:00.000Z",
					updatedAt: "2026-10-01T00:00:00.000Z",
				},
				{
					id: "grp-empty",
					name: "Empty Group",
					createdAt: "2026-10-02T00:00:00.000Z",
					updatedAt: "2026-10-02T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-bank-1",
					classId: null,
					groupId: "grp-bank-only",
					title: "Bank Deck",
					lang: "en",
					wordCount: 12,
					createdAt: "2026-10-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		startKernelServer(snap);

		// Empty group hides 'Gán vào lớp'
		const emptyView = renderWithKernel(
			<VocabGroupDetailHarness groupId="grp-empty" />,
		);
		await waitFor(() =>
			expect(screen.getByTestId("vocab-group-detail-page")).toBeDefined(),
		);
		expect(screen.queryByTestId("vocab-group-detail-assign-class")).toBeNull();
		expect(
			emptyView.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);
		emptyView.unmount();

		// Bank-only group shows 'Gán vào lớp', preserves single aria-live when closed, opens modal
		const bankView = renderWithKernel(
			<VocabGroupDetailHarness groupId="grp-bank-only" />,
		);
		const assignBtn = await screen.findByTestId(
			"vocab-group-detail-assign-class",
		);
		expect(assignBtn).toBeDefined();
		expect(
			bankView.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);

		fireEvent.click(assignBtn);
		expect(await screen.findByTestId("vocab-assign-group-modal")).toBeDefined();
		expect(
			screen.getByTestId("vocab-assign-group-source-summary").textContent,
		).toContain("Ngân hàng riêng");
	});

	it("bulk removes all decks in class-scoped group detail and renders empty state with single aria-live", async () => {
		const snap = snapshotFixture({
			classes: [classRow({ id: "cl-1", name: "IELTS 6.5" })],
			vocabGroups: [
				{
					id: "grp-1",
					name: "Group A",
					createdAt: "2026-12-01T00:00:00.000Z",
					updatedAt: "2026-12-01T00:00:00.000Z",
				},
			],
			vocabDecks: [
				{
					id: "d-1",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Deck 1",
					lang: "en",
					wordCount: 5,
					createdAt: "2026-12-01T00:00:00.000Z",
					sourceLibraryDeckId: null,
				},
				{
					id: "d-2",
					classId: "cl-1",
					groupId: "grp-1",
					title: "Deck 2",
					lang: "en",
					wordCount: 7,
					createdAt: "2026-12-01T01:00:00.000Z",
					sourceLibraryDeckId: null,
				},
			],
		});
		const server = startKernelServer(snap, (req, srv) => {
			if (
				req.method === "POST" &&
				req.path === "/api/kernel/vocab/decks/delete-bulk"
			) {
				const body = req.body as { deckIds: string[] };
				const idSet = new Set(body.deckIds);
				const before = srv.snapshot.vocabDecks.length;
				srv.snapshot.vocabDecks = srv.snapshot.vocabDecks.filter(
					(d) => !idSet.has(d.id),
				);
				return {
					status: 200,
					body: { deleted: before - srv.snapshot.vocabDecks.length },
				};
			}
			return undefined;
		});

		const view = renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-1"
				initialSearch={{ classId: "cl-1" }}
			/>,
		);

		const selectAll = await screen.findByTestId(
			"vocab-group-detail-select-all",
		);
		fireEvent.click(selectAll);
		expect(screen.getByTestId("vocab-bulk-delete-btn").textContent).toContain(
			"Xoá khỏi lớp",
		);
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-btn"));
		fireEvent.click(screen.getByTestId("vocab-bulk-delete-submit"));

		await waitFor(() => {
			expect(screen.getByTestId("vocab-deck-group-filter-empty")).toBeDefined();
		});
		expect(server.snapshot.vocabDecks).toHaveLength(0);
		expect(
			view.container.querySelectorAll('[aria-live="polite"]'),
		).toHaveLength(1);
	});

	it("orders flat locked-group rows by class name then lesson order in both hub and class-scoped (!isHubMode) views (#1178)", async () => {
		const rowIdsIn = (container: Element) =>
			Array.from(container.querySelectorAll('[data-testid^="vocab-deck-row-"]'))
				.map((el) => el.getAttribute("data-testid") ?? "")
				.map((id) => id.replace("vocab-deck-row-", ""));

		startKernelServer(
			snapshotFixture({
				classes: [
					classRow({ id: "cl-a", name: "IELTS 10" }),
					classRow({ id: "cl-z", name: "IELTS 2" }),
				],
				vocabGroups: [
					{
						id: "grp-1",
						name: "Core Vocab",
						createdAt: "2026-12-01T00:00:00.000Z",
						updatedAt: "2026-12-01T00:00:00.000Z",
					},
				],
				vocabDecks: [
					{
						id: "c10-10",
						classId: "cl-a",
						groupId: "grp-1",
						title: "Buổi 10",
						lessonNumber: 10,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T00:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "c10-none",
						classId: "cl-a",
						groupId: "grp-1",
						title: "Review",
						lessonNumber: null,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T01:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "c10-2",
						classId: "cl-a",
						groupId: "grp-1",
						title: "Buổi 2",
						lessonNumber: 2,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T02:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "c2-10",
						classId: "cl-z",
						groupId: "grp-1",
						title: "Buổi 10",
						lessonNumber: null,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T03:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "c2-2",
						classId: "cl-z",
						groupId: "grp-1",
						title: "Buổi 2",
						lessonNumber: null,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T04:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "ind-10",
						classId: null,
						groupId: "grp-1",
						title: "Buổi 10",
						lessonNumber: 10,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T05:00:00.000Z",
						sourceLibraryDeckId: null,
					},
					{
						id: "ind-2",
						classId: null,
						groupId: "grp-1",
						title: "Buổi 2",
						lessonNumber: 2,
						lang: "en",
						wordCount: 5,
						createdAt: "2026-12-01T06:00:00.000Z",
						sourceLibraryDeckId: null,
					},
				],
			}),
		);

		// 1) Hub mode (default "all")
		const hubView = renderWithKernel(
			<VocabGroupDetailHarness groupId="grp-1" />,
		);
		await screen.findByTestId("vocab-deck-row-ind-2");
		expect(rowIdsIn(hubView.container)).toEqual([
			"ind-2",
			"ind-10",
			"c2-2",
			"c2-10",
			"c10-2",
			"c10-10",
			"c10-none",
		]);
		hubView.unmount();

		// 2) Class-scoped mode (?classId=cl-a) — exercises !isHubMode early return
		const classView = renderWithKernel(
			<VocabGroupDetailHarness
				groupId="grp-1"
				initialSearch={{ classId: "cl-a" }}
			/>,
		);
		await screen.findByTestId("vocab-deck-row-c10-2");
		expect(rowIdsIn(classView.container)).toEqual([
			"c10-2",
			"c10-10",
			"c10-none",
		]);
	});
});
