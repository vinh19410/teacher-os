// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	VocabOverview,
	VocabOverviewDeck,
	VocabSessionData,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { type ReactNode, useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VocabDeckDetailPage } from "@/routes/_auth/practice/vocabulary/$deckId";
import { VocabSessionRoutePage } from "@/routes/_auth/practice/vocabulary/$deckId.session";
import { VocabGroupDetailContent } from "./vocab-group-detail-view";
import type { VocabGroupDetailSearchState } from "./vocab-overview-helpers";

const routerMockState = {
	params: {} as Record<string, string>,
	search: {} as Record<string, unknown>,
	navigate: vi.fn(),
};

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) =>
		Object.assign(options, {
			options,
			useParams: () => routerMockState.params,
			useSearch: () => routerMockState.search,
			useNavigate: () => routerMockState.navigate,
		}),
	Outlet: () => null,
	useChildMatches: () => [],
	useNavigate: () => routerMockState.navigate,
	Link: ({
		children,
		to,
		params,
		search,
		...rest
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string | number | undefined>;
		[key: string]: unknown;
	}) => {
		let href = to;
		if (params) {
			for (const [k, v] of Object.entries(params)) {
				href = href.replace(`$${k}`, encodeURIComponent(v));
			}
		}
		if (search && typeof search === "object") {
			const qs = new URLSearchParams();
			for (const [k, v] of Object.entries(search)) {
				if (v !== undefined && v !== "") {
					qs.set(k, String(v));
				}
			}
			const serialized = qs.toString();
			if (serialized) href = `${href}?${serialized}`;
		}
		return (
			<a href={href} {...rest}>
				{children}
			</a>
		);
	},
}));

vi.mock("@/components/layout/student-shell", () => ({
	StudentShell: ({ children }: { children: ReactNode }) => (
		<div data-testid="mock-student-shell">{children}</div>
	),
}));

vi.mock("@/components/vocab/vocab-session-view", () => ({
	VocabSessionView: ({ onExit }: { onExit: () => void | Promise<void> }) => (
		<button
			type="button"
			data-testid="mock-session-exit"
			onClick={() => void onExit()}
		>
			Exit
		</button>
	),
}));

const studentMeMock = {
	isLoading: false,
	data: {
		student: { id: "st-1", name: "Student One" },
		user: { email: "st1@test.local" },
	},
};

const sampleSessionData: VocabSessionData = {
	deck: {
		id: "d-due",
		title: "Environment Due",
		lessonNumber: 1,
		topic: "Climate",
		lang: "en",
	},
	cards: [
		{
			id: "c-1",
			wordId: "w-1",
			word: "resilient",
			entryType: "word",
			translation: "kiên cường",
			ipa: null,
			pos: "adj",
			example: null,
			audioKey: null,
			hasAudio: false,
			hasImage: false,
			synonyms: [],
			level: 2,
			isWarning: false,
			state: "review",
			intervalDays: 3,
			dueAt: Date.now() - 10_000,
			lapses: 0,
		},
	],
	pool: [],
};

let sessionQueryMock: {
	isLoading: boolean;
	data: VocabSessionData | undefined;
} = {
	isLoading: false,
	data: sampleSessionData,
};

vi.mock("@/lib/repos/student", () => ({
	useStudentMe: () => studentMeMock,
}));

vi.mock("@/lib/repos/vocab", () => ({
	useVocabSessionData: () => sessionQueryMock,
}));

function makeDeck(
	overrides: Partial<VocabOverviewDeck> = {},
): VocabOverviewDeck {
	return {
		deckId: "d1",
		title: "Environment",
		className: "IELTS 6.5",
		source: "class",
		groupId: "grp-1",
		groupName: "IELTS Focus",
		courseId: null,
		total: 10,
		newCount: 2,
		dueCount: 3,
		levelDistribution: [1, 2, 3, 2, 0],
		...overrides,
	};
}

function makeOverview(decks: VocabOverviewDeck[]): VocabOverview {
	return {
		dueCount: decks.reduce((s, d) => s + d.dueCount, 0),
		nextDueAt: null,
		upcomingCount: 0,
		learnedCount: 0,
		matureCount: 0,
		levelDistribution: [0, 0, 0, 0, 0],
		streak: 0,
		streakDays: [false, false, false, false, false, false, false],
		retention: null,
		forecast: [0, 0, 0, 0, 0, 0, 0],
		decks,
		suggestions: [],
	};
}

describe("VocabGroupDetailContent & student ?group= continuity", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
		cleanup();
		routerMockState.params = {};
		routerMockState.search = {};
		routerMockState.navigate = vi.fn();
		sessionQueryMock = { isLoading: false, data: sampleSessionData };
	});

	it("renders anti-oracle not-found for unknown, empty, library, or invalid groupId", () => {
		const overview = makeOverview([
			makeDeck({
				deckId: "d-other",
				groupId: "grp-other",
				groupName: "Other Group",
			}),
			makeDeck({
				deckId: "d-lib",
				source: "library",
				courseId: "crs-1",
				className: "IELTS Library",
				groupId: "crs-1",
				groupName: "IELTS Library",
			}),
		]);

		for (const badId of ["grp-missing", "crs-1", "grp/bad", "bad\u202Eid"]) {
			const { unmount } = render(
				<VocabGroupDetailContent groupId={badId} data={overview} />,
			);
			const notFoundEl = screen.getByTestId("vocab-group-not-found");
			expect(notFoundEl).toBeDefined();
			expect(notFoundEl.textContent).not.toContain("Other Group");
			expect(
				screen.getByTestId("vocab-group-back-link").getAttribute("href"),
			).toBe("/practice/vocabulary");
			unmount();
		}
	});

	it("renders group summary, quick CTA, ?group= deck links, search/filter with empty-reset, and single aria-live", () => {
		vi.useFakeTimers();

		const overview = makeOverview([
			makeDeck({
				deckId: "d-due",
				title: "Climate Change",
				dueCount: 3,
				newCount: 1,
				total: 10,
				levelDistribution: [1, 3, 2, 0, 0],
			}),
			makeDeck({
				deckId: "d-done",
				title: "Urbanization",
				dueCount: 0,
				newCount: 0,
				total: 10,
				levelDistribution: [0, 4, 4, 2, 0],
			}),
		]);

		let latestSearch: VocabGroupDetailSearchState = {};
		function Harness() {
			const [searchState, setSearchState] =
				useState<VocabGroupDetailSearchState>({});
			latestSearch = searchState;
			return (
				<VocabGroupDetailContent
					groupId="grp-1"
					data={overview}
					searchState={searchState}
					onSearchChange={(updater) => setSearchState((prev) => updater(prev))}
				/>
			);
		}

		const { container } = render(<Harness />);
		expect(screen.getByTestId("vocab-group-title").textContent).toBe(
			"IELTS Focus",
		);
		expect(
			screen.getByTestId("vocab-group-progress-summary").textContent,
		).toContain("15/20 từ (75%)");
		expect(screen.getByTestId("vocab-group-due-badge").textContent).toBe(
			"3 đến hạn",
		);
		expect(
			screen.getByTestId("vocab-group-quick-review").getAttribute("href"),
		).toBe("/practice/vocabulary/d-due/session?mode=review&group=grp-1");
		expect(
			screen
				.getByTestId("vocab-deck-card-d-due")
				.querySelector('a[href="/practice/vocabulary/d-due?group=grp-1"]'),
		).not.toBeNull();
		expect(container.querySelectorAll('[aria-live="polite"]')).toHaveLength(1);

		// Filter to "done" -> hides d-due, keeps d-done
		fireEvent.click(screen.getByTestId("vocab-group-deck-filter-done"));
		expect(latestSearch.f).toBe("done");
		expect(screen.queryByTestId("vocab-deck-card-d-due")).toBeNull();
		expect(screen.getByTestId("vocab-deck-card-d-done")).toBeDefined();

		// Search unmatched term -> empty filter state + reset button
		fireEvent.change(screen.getByTestId("vocab-group-deck-search"), {
			target: { value: "zzzz" },
		});
		act(() => {
			vi.advanceTimersByTime(350);
		});
		expect(latestSearch.q).toBe("zzzz");
		expect(screen.getByTestId("vocab-group-decks-filter-empty")).toBeDefined();

		fireEvent.click(screen.getByTestId("vocab-group-reset-filters"));
		expect(latestSearch).toEqual({});
		expect(screen.getByTestId("vocab-deck-card-d-due")).toBeDefined();
	});

	it("hides quick CTA and avoids NaN progress when group words equal 0", () => {
		const zeroOverview = makeOverview([
			makeDeck({
				deckId: "d-empty",
				total: 0,
				newCount: 0,
				dueCount: 0,
				levelDistribution: [0, 0, 0, 0, 0],
			}),
		]);
		render(<VocabGroupDetailContent groupId="grp-1" data={zeroOverview} />);
		expect(
			screen.getByTestId("vocab-group-progress-summary").textContent,
		).toContain("0/0 từ (0%)");
		expect(screen.queryByTestId("vocab-group-quick-review")).toBeNull();
		expect(screen.queryByTestId("vocab-group-quick-learn")).toBeNull();
	});

	it("preserves ?group= in $deckId (normal & not-found) and $deckId.session exit with course > group > overview precedence", async () => {
		// 1) Deck detail with ?group=grp-1 -> back link & session CTA carry group
		routerMockState.params = { deckId: "d-due" };
		routerMockState.search = { group: "grp-1" };
		const view1 = render(<VocabDeckDetailPage />);
		expect(
			screen.getByTestId("vocab-deck-back-link").getAttribute("href"),
		).toBe("/practice/vocabulary/groups/grp-1");
		expect(
			screen.getByTestId("vocab-start-review-btn").getAttribute("href"),
		).toBe("/practice/vocabulary/d-due/session?group=grp-1&mode=review");
		view1.unmount();

		// 2) Deck detail not-found with ?group=grp-1 -> back link still returns to group
		sessionQueryMock = { isLoading: false, data: undefined };
		const view2 = render(<VocabDeckDetailPage />);
		expect(
			screen.getByTestId("vocab-deck-back-link").getAttribute("href"),
		).toBe("/practice/vocabulary/groups/grp-1");
		view2.unmount();

		// 3) course takes precedence over group when both present
		sessionQueryMock = { isLoading: false, data: sampleSessionData };
		routerMockState.search = { course: "crs-1", group: "grp-1" };
		const view3 = render(<VocabDeckDetailPage />);
		expect(
			screen.getByTestId("vocab-deck-back-link").getAttribute("href"),
		).toBe("/practice/vocabulary/courses/crs-1");
		view3.unmount();

		// 4) Session exit preserves ?group=grp-1
		const qc = new QueryClient();
		routerMockState.params = { deckId: "d-due" };
		routerMockState.search = { group: "grp-1", mode: "review" };
		routerMockState.navigate = vi.fn();
		render(
			<QueryClientProvider client={qc}>
				<VocabSessionRoutePage />
			</QueryClientProvider>,
		);
		fireEvent.click(screen.getByTestId("mock-session-exit"));
		await waitFor(() => {
			expect(routerMockState.navigate).toHaveBeenCalledWith({
				to: "/practice/vocabulary/$deckId",
				params: { deckId: "d-due" },
				search: { group: "grp-1" },
			});
		});
	});

	it("marks vocab queries stale with refetchType: 'none' and navigates immediately without awaiting refetch", async () => {
		const qc = new QueryClient();
		let activeSessionRefetchStarted = false;
		qc.setQueryData(
			["student", "vocab-session-data", "d-due"],
			sampleSessionData,
		);
		qc.setQueryDefaults(["student", "vocab-session-data", "d-due"], {
			queryFn: () => {
				activeSessionRefetchStarted = true;
				return new Promise(() => undefined);
			},
		});
		const invalidateSpy = vi.spyOn(qc, "invalidateQueries");

		let resolveNavigate!: () => void;
		routerMockState.params = { deckId: "d-due" };
		routerMockState.search = { course: "crs-1", mode: "review" };
		routerMockState.navigate = vi.fn(
			() =>
				new Promise<void>((resolve) => {
					resolveNavigate = resolve;
				}),
		);
		sessionQueryMock = { isLoading: false, data: sampleSessionData };

		render(
			<QueryClientProvider client={qc}>
				<VocabSessionRoutePage />
			</QueryClientProvider>,
		);

		fireEvent.click(screen.getByTestId("mock-session-exit"));
		// Repeated click while navigate is pending must be ignored by exitingRef
		fireEvent.click(screen.getByTestId("mock-session-exit"));

		expect(routerMockState.navigate).toHaveBeenCalledTimes(1);
		expect(routerMockState.navigate).toHaveBeenCalledWith({
			to: "/practice/vocabulary/$deckId",
			params: { deckId: "d-due" },
			search: { course: "crs-1" },
		});
		expect(activeSessionRefetchStarted).toBe(false);
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["student", "vocab-overview"],
			refetchType: "none",
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["student", "vocab-library"],
			refetchType: "none",
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["student", "vocab-session-data", "d-due"],
			refetchType: "none",
		});

		resolveNavigate();
	});

	it("renders VocabDeckDetailPage examples without Ví dụ prefix and strips Paraphrase metadata defensively", () => {
		const detailData: VocabSessionData = {
			deck: {
				id: "d-para",
				title: "Week 01 - Paraphrase Pairs",
				lessonNumber: null,
				topic: "Reading · Paraphrase",
				lang: "en",
			},
			cards: [
				{
					id: "c-p1",
					wordId: "w-p1",
					word: "detect a fire",
					entryType: "chunk",
					translation: "phát hiện đám cháy",
					ipa: null,
					pos: null,
					example: "Paraphrase: see / hear a fire (Reading)",
					audioKey: null,
					hasAudio: false,
					hasImage: false,
					synonyms: [],
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: Date.now(),
					lapses: 0,
				},
				{
					id: "c-p2",
					wordId: "w-p2",
					word: "get along with",
					entryType: "chunk",
					translation: "hòa thuận với",
					ipa: null,
					pos: "phr. v.",
					example: "I get along with my new classmates.",
					audioKey: null,
					hasAudio: false,
					hasImage: false,
					synonyms: [],
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: Date.now(),
					lapses: 0,
				},
				{
					id: "c-p3",
					wordId: "w-p3",
					word: "blank-ex",
					entryType: "word",
					translation: "trống",
					ipa: null,
					pos: null,
					example: "Paraphrase: (Reading)",
					audioKey: null,
					hasAudio: false,
					hasImage: false,
					synonyms: [],
					level: 1,
					isWarning: false,
					state: "new",
					intervalDays: 0,
					dueAt: Date.now(),
					lapses: 0,
				},
			],
			pool: [],
		};
		routerMockState.params = { deckId: "d-para" };
		routerMockState.search = {};
		sessionQueryMock = { isLoading: false, data: detailData };

		render(<VocabDeckDetailPage />);

		const examples = screen.getAllByTestId("vocab-card-example");
		expect(examples.map((el) => el.textContent)).toEqual([
			"see / hear a fire",
			"I get along with my new classmates.",
		]);
		expect(screen.queryByText(/Ví dụ/i)).toBeNull();
		expect(screen.queryByText(/Paraphrase:/i)).toBeNull();
	});
});
