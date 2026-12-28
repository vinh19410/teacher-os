// @vitest-environment jsdom

import { QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import type {
	QuizAttemptDetail,
	QuizAttemptSummary,
	StudentQuizDetail,
} from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import {
	afterAll,
	afterEach,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const { mockGetCachedSession, mockFetchQuery, mockEnsureQueryData } =
	vi.hoisted(() => ({
		mockGetCachedSession: vi.fn(),
		mockFetchQuery: vi.fn(),
		mockEnsureQueryData: vi.fn(),
	}));

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		getCachedSession: mockGetCachedSession,
		clearSessionCache: vi.fn(),
	},
	getSessionUserRole: () => "student",
	isStudentSession: () => true,
}));

vi.mock("@/lib/query-client", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/query-client")>();
	actual.studentQueryClient.fetchQuery = mockFetchQuery;
	actual.studentQueryClient.ensureQueryData = mockEnsureQueryData;
	actual.studentQueryClient.prefetchQuery = vi
		.fn()
		.mockResolvedValue(undefined);
	return {
		...actual,
		clearStudentQueryCacheIfUserChanged: vi.fn(),
		syncStudentSessionUser: vi.fn(),
	};
});

type LoadedRouteModules = {
	routeTree: typeof import("@/routeTree.gen").routeTree;
	practiceRoute: typeof import("@/routes/_auth/learn/quizzes/practice/$testId").Route;
	QuizRoutePending: typeof import("@/components/quiz/quiz-route-pending").QuizRoutePending;
	studentQueryClient: typeof import("@/lib/query-client").studentQueryClient;
	resetStudentSessionUserForTests: typeof import("@/lib/query-client").resetStudentSessionUserForTests;
	resetRedirectGuardsForTests: typeof import("@/lib/query-client").resetRedirectGuardsForTests;
	Loader: typeof import("@/components/loader").default;
	NotFoundPage: typeof import("@/components/not-found").default;
};

async function loadModulesWithPracticeFlag(
	practiceEnabled: string | undefined,
): Promise<LoadedRouteModules> {
	vi.resetModules();
	vi.doMock("@teacher-os/env/web", () => ({
		env: {
			VITE_SERVER_URL: "http://localhost:8000",
			VITE_STUDENT_PRACTICE_ENABLED: practiceEnabled,
		},
	}));
	const {
		studentQueryClient,
		resetStudentSessionUserForTests,
		resetRedirectGuardsForTests,
	} = await import("@/lib/query-client");
	studentQueryClient.fetchQuery =
		mockFetchQuery as typeof studentQueryClient.fetchQuery;
	studentQueryClient.ensureQueryData =
		mockEnsureQueryData as typeof studentQueryClient.ensureQueryData;
	studentQueryClient.prefetchQuery = vi
		.fn()
		.mockResolvedValue(undefined) as typeof studentQueryClient.prefetchQuery;

	const [
		{ routeTree },
		{ Route: practiceRoute },
		{ QuizRoutePending },
		{ default: Loader },
		{ default: NotFoundPage },
	] = await Promise.all([
		import("@/routeTree.gen"),
		import("@/routes/_auth/learn/quizzes/practice/$testId"),
		import("@/components/quiz/quiz-route-pending"),
		import("@/components/loader"),
		import("@/components/not-found"),
	]);
	return {
		routeTree,
		practiceRoute,
		QuizRoutePending,
		studentQueryClient,
		resetStudentSessionUserForTests,
		resetRedirectGuardsForTests,
		Loader,
		NotFoundPage,
	};
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason?: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

function makeQuizDetail(
	overrides: Partial<StudentQuizDetail> = {},
): StudentQuizDetail {
	return {
		assignmentId: "a1",
		title: "Grammar quick check",
		due: "2026-12-10",
		dueAt: null,
		skill: "reading",
		part: "p1",
		type: "mcq",
		band: "6.5",
		intro: "",
		prompt: "",
		passage: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		optionBank: [],
		questions: [
			{
				stem: "Choose A",
				opts: ["Opt A", "Opt B"],
			},
		],
		attempt: {
			id: "att-1",
			status: "in_progress",
			startedAt: "2026-12-01T00:00:00.000Z",
			answers: {},
			media: null,
		},
		...overrides,
	};
}

function makeAttemptSummary(
	overrides: Partial<QuizAttemptSummary> = {},
): QuizAttemptSummary {
	return {
		id: "att-1",
		assignmentId: "a1",
		title: "Grammar quick check",
		status: "submitted",
		correctCount: 1,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 1,
		startedAt: "2026-12-01T00:00:00.000Z",
		submittedAt: "2026-12-01T00:10:00.000Z",
		skill: "reading",
		items: [
			{
				answer: "A",
				key: "A",
				verdict: "correct",
			},
		],
		...overrides,
	};
}

function makeAttemptDetail(
	overrides: Partial<QuizAttemptDetail> = {},
): QuizAttemptDetail {
	return {
		id: "att-1",
		assignmentId: "a1",
		title: "Grammar quick check",
		status: "submitted",
		correctCount: 1,
		wrongCount: 0,
		skippedCount: 0,
		totalCount: 1,
		startedAt: "2026-12-01T00:00:00.000Z",
		submittedAt: "2026-12-01T00:10:00.000Z",
		note: "",
		skill: "reading",
		questions: [
			{
				stem: "Choose A",
				opts: ["Opt A", "Opt B"],
				answer: "A",
				key: "A",
				alts: "",
				verdict: "correct",
			},
		],
		...overrides,
	};
}

const OVERVIEW_PAYLOAD = {
	student: {
		id: "s1",
		name: "Grok Test Student",
	},
	assignments: [
		{
			id: "a1",
			title: "Grammar quick check",
			classId: "c1",
			className: "Lớp Grammar",
			skill: "reading",
			due: "2026-12-10",
			dueAt: null,
			submittedAt: null,
			gradedAt: null,
			scores: null,
			source: "class_assignment",
		},
	],
	classes: [],
};

const ME_PAYLOAD = {
	user: {
		name: "Grok Test Student",
		email: "sv@test.local",
	},
	student: {
		id: "s1",
		orgId: "org-1",
		name: "Grok Test Student",
		email: "sv@test.local",
		onboardingCompletedAt: "2026-11-01T00:00:00.000Z",
		targetScore: "7.0",
		examInterest: "ielts",
		currentLevel: "intermediate",
		entryScore: "5.5",
		learningGoals: null,
		learningGoalsNote: null,
		dailyStudyHours: "1-2",
	},
};

function stubOverviewFetch() {
	return vi.spyOn(globalThis, "fetch").mockImplementation((input) => {
		const url = typeof input === "string" ? input : input.toString();
		if (url.includes("/api/student/me")) {
			return Promise.resolve(
				new Response(JSON.stringify(ME_PAYLOAD), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/overview")) {
			return Promise.resolve(
				new Response(JSON.stringify(OVERVIEW_PAYLOAD), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/orgs")) {
			return Promise.resolve(
				new Response(
					JSON.stringify([
						{ id: "org-1", name: "Trung tâm Test", isCurrent: true },
					]),
					{
						status: 200,
						headers: { "Content-Type": "application/json" },
					},
				),
			);
		}
		if (url.includes("/api/student/notifications")) {
			return Promise.resolve(
				new Response(JSON.stringify([]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/inbox")) {
			return Promise.resolve(
				new Response(JSON.stringify({ items: [], unread: 0 }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/schedule")) {
			return Promise.resolve(
				new Response(JSON.stringify({ classes: [], lessons: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/vocab/overview")) {
			return Promise.resolve(
				new Response(
					JSON.stringify({
						dueCount: 0,
						nextDueAt: null,
						upcomingCount: 0,
						learnedCount: 0,
						matureCount: 0,
						levelDistribution: [0, 0, 0, 0, 0],
						streak: 0,
						streakDays: [false, false, false, false, false, false, false],
						retention: null,
						forecast: [0, 0, 0, 0, 0, 0, 0],
						decks: [],
						suggestions: [],
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
		}
		if (url.includes("/api/student/vocab/library/courses")) {
			return Promise.resolve(
				new Response(JSON.stringify({ courses: [] }), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/invoices")) {
			return Promise.resolve(
				new Response(JSON.stringify([]), {
					status: 200,
					headers: { "Content-Type": "application/json" },
				}),
			);
		}
		if (url.includes("/api/student/placement-test/status")) {
			return Promise.resolve(
				new Response(
					JSON.stringify({
						status: "completed",
						testAvailable: false,
						promptDismissedAt: null,
					}),
					{ status: 200, headers: { "Content-Type": "application/json" } },
				),
			);
		}
		return Promise.resolve(
			new Response(JSON.stringify({}), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			}),
		);
	});
}

function stubSafeWindowLocation() {
	const parsed = new URL("http://localhost/student/");
	const replace = vi.fn();
	const assign = vi.fn();
	const hrefSetter = vi.fn();
	vi.stubGlobal("location", {
		protocol: parsed.protocol,
		host: parsed.host,
		hostname: parsed.hostname,
		port: parsed.port,
		origin: parsed.origin,
		pathname: parsed.pathname,
		search: parsed.search,
		hash: parsed.hash,
		replace,
		assign,
		reload: vi.fn(),
		toString: () => parsed.href,
		get href() {
			return parsed.href;
		},
		set href(value: string) {
			hrefSetter(value);
		},
	});
	return { replace, assign, hrefSetter };
}

async function mountStudentRouter(
	modules: LoadedRouteModules,
	initialUrl = "/student/",
) {
	const history = createMemoryHistory({ initialEntries: [initialUrl] });
	const router = createRouter({
		routeTree: modules.routeTree,
		basepath: "/student",
		history,
		defaultPreload: "intent",
		defaultPendingMs: 100,
		defaultPendingMinMs: 0,
		defaultPendingComponent: () => <modules.Loader />,
		defaultNotFoundComponent: modules.NotFoundPage,
		context: {},
	});
	await router.load();
	render(
		<QueryClientProvider client={modules.studentQueryClient}>
			<RouterProvider router={router} />
		</QueryClientProvider>,
	);
	return { router, history };
}

function isDashboardVisible(): boolean {
	const heading = screen.queryByRole("heading", { name: "Bài tập" });
	if (!heading) return false;
	let el: HTMLElement | null = heading;
	while (el) {
		if (el.style.display === "none" || el.hasAttribute("hidden")) {
			return false;
		}
		el = el.parentElement;
	}
	return true;
}

describe("QuizRoutePending unit contract (with Router context)", () => {
	afterEach(() => {
		cleanup();
	});

	it("exposes status region, exit link, aria-hidden skeleton, no empty heading, and motion-reduce classes", async () => {
		window.scrollTo = vi.fn();
		const { QuizRoutePending } = await import(
			"@/components/quiz/quiz-route-pending"
		);
		const { createRootRoute, createRoute } = await import(
			"@tanstack/react-router"
		);
		const rootRoute = createRootRoute({
			component: () => (
				<QuizRoutePending label="Đang tải đề luyện tập…" exitTo="/practice" />
			),
		});
		const practiceRoute = createRoute({
			getParentRoute: () => rootRoute,
			path: "/practice",
			component: () => <div>Practice</div>,
		});
		const tree = rootRoute.addChildren([practiceRoute]);
		const router = createRouter({
			routeTree: tree,
			basepath: "/student",
			history: createMemoryHistory({ initialEntries: ["/student/"] }),
		});
		await router.load();
		const { container } = render(<RouterProvider router={router} />);

		const wrapper = await screen.findByTestId("quiz-route-pending");
		const status = screen.getByRole("status");
		expect(status.getAttribute("aria-live")).toBe("polite");
		expect(status.textContent).toContain("Đang tải đề luyện tập…");

		const exitLink = screen.getByRole("link", { name: "Thoát" });
		expect(exitLink.getAttribute("href")).toBe("/student/practice");

		expect(container.querySelectorAll("h1")).toHaveLength(0);
		expect(wrapper.querySelector('[aria-hidden="true"]')).not.toBeNull();
		const pulsing = wrapper.querySelectorAll(".animate-pulse");
		expect(pulsing.length).toBeGreaterThan(0);
		for (const el of pulsing) {
			expect(el.className).toContain("motion-reduce:animate-none");
		}
		const spinner = wrapper.querySelector(".animate-spin");
		expect(spinner?.getAttribute("class")).toContain(
			"motion-reduce:animate-none",
		);
	}, 30_000);
});

describe("Quiz route immediate pending transitions (#984)", () => {
	let modulesTrue: LoadedRouteModules;
	let fetchSpy: ReturnType<typeof vi.spyOn>;

	beforeAll(async () => {
		modulesTrue = await loadModulesWithPracticeFlag("true");
	}, 30_000);

	beforeEach(() => {
		cleanup();
		window.scrollTo = vi.fn();
		localStorage.clear();
		modulesTrue.studentQueryClient.clear();
		modulesTrue.resetStudentSessionUserForTests();
		modulesTrue.resetRedirectGuardsForTests();
		fetchSpy = stubOverviewFetch();
		mockGetCachedSession.mockReset();
		mockGetCachedSession.mockResolvedValue({
			data: {
				user: { id: "u1", email: "sv@test.local", role: "student" },
			},
		});
		mockFetchQuery.mockReset();
		mockEnsureQueryData.mockReset();
	});

	afterEach(() => {
		cleanup();
		modulesTrue.studentQueryClient.clear();
		fetchSpy.mockRestore();
		vi.unstubAllGlobals();
	});

	afterAll(() => {
		vi.doUnmock("@teacher-os/env/web");
		vi.resetModules();
	});

	it("hides dashboard at t=0ms (before defaultPendingMs=100) and shows QuizRoutePending on cold click", async () => {
		const { router } = await mountStudentRouter(modulesTrue, "/student/");

		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const pendingDetail = deferred<StudentQuizDetail>();
		mockFetchQuery.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const data = await pendingDetail.promise;
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, data);
				return data;
			},
		);

		const navPromise = router.navigate({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});

		// Must switch BEFORE defaultPendingMs (100ms).
		await act(async () => {
			await new Promise((r) => setTimeout(r, 25));
		});
		expect(router.state.location.pathname).toBe("/learn/quizzes/a1");
		expect(isDashboardVisible()).toBe(false);
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();
		expect(screen.getByRole("status").textContent).toContain(
			"Đang tải bài tập…",
		);
		expect(
			screen.getByRole("link", { name: "Thoát" }).getAttribute("href"),
		).toBe("/student/");

		// Resolve loader -> renders actual quiz screen.
		await act(async () => {
			pendingDetail.resolve(makeQuizDetail());
			await navPromise;
		});

		await waitFor(() => {
			expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
			expect(screen.getByText("Grammar quick check")).toBeTruthy();
		});
	});

	it("shows QuizRoutePending immediately when intent preload is in-flight at click time", async () => {
		const { router } = await mountStudentRouter(modulesTrue, "/student/");

		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const pendingDetail = deferred<StudentQuizDetail>();
		mockFetchQuery.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const data = await pendingDetail.promise;
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, data);
				return data;
			},
		);

		void router.preloadRoute({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 15));
		});

		const navPromise = router.navigate({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});

		expect(router.state.location.pathname).toBe("/learn/quizzes/a1");
		expect(isDashboardVisible()).toBe(false);
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();

		await act(async () => {
			pendingDetail.resolve(makeQuizDetail());
			await navPromise;
		});
	});

	it("transitions straight into quiz without flashing QuizRoutePending when hover preload already completed", async () => {
		const { router } = await mountStudentRouter(modulesTrue, "/student/");

		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const resolvedDetail = makeQuizDetail();
		mockFetchQuery.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				modulesTrue.studentQueryClient.setQueryData(
					opts.queryKey,
					resolvedDetail,
				);
				return resolvedDetail;
			},
		);

		await router.preloadRoute({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});

		await router.navigate({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});

		expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
		expect(screen.getByText("Grammar quick check")).toBeTruthy();
	});

	it("shows QuizRoutePending immediately even when _auth.beforeLoad session fetch is slow", async () => {
		const { router } = await mountStudentRouter(modulesTrue, "/student/");

		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const slowSession = deferred<{
			data: { user: { id: string; email: string; role: string } };
		}>();
		mockGetCachedSession.mockImplementation(() => slowSession.promise);

		const resolvedDetail = makeQuizDetail();
		mockFetchQuery.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				modulesTrue.studentQueryClient.setQueryData(
					opts.queryKey,
					resolvedDetail,
				);
				return resolvedDetail;
			},
		);

		const navPromise = router.navigate({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});

		await act(async () => {
			await new Promise((r) => setTimeout(r, 25));
		});
		expect(router.state.location.pathname).toBe("/learn/quizzes/a1");
		expect(isDashboardVisible()).toBe(false);
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();

		await act(async () => {
			slowSession.resolve({
				data: { user: { id: "u1", email: "sv@test.local", role: "student" } },
			});
			await navPromise;
		});
	});

	it("keeps QuizRoutePending visible until submitted assignment redirects to summary", async () => {
		const { replace, assign, hrefSetter } = stubSafeWindowLocation();

		const { router } = await mountStudentRouter(modulesTrue, "/student/");
		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const pendingDetail = deferred<StudentQuizDetail>();
		mockFetchQuery.mockImplementation(() => pendingDetail.promise);

		const navPromise = router.navigate({
			to: "/learn/quizzes/$assignmentId",
			params: { assignmentId: "a1" },
		});
		void navPromise.catch(() => {});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(isDashboardVisible()).toBe(false);
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();

		act(() => {
			pendingDetail.resolve(
				makeQuizDetail({
					attempt: {
						id: "att-submitted",
						status: "submitted",
						startedAt: "2026-12-01T00:00:00.000Z",
						answers: {},
						media: null,
					},
				}),
			);
		});

		await waitFor(() => {
			expect(
				replace.mock.calls.length +
					assign.mock.calls.length +
					hrefSetter.mock.calls.length,
			).toBeGreaterThan(0);
		});
		const target =
			replace.mock.calls[0]?.[0] ??
			assign.mock.calls[0]?.[0] ??
			hrefSetter.mock.calls[0]?.[0];
		expect(target).toBe("/student/learn/quizzes/attempt/att-submitted");
	});

	it.each(["in_progress", "submitted", "error_500"] as const)(
		"allows clicking Thoát while loader is pending and ignores late %s settlement",
		async (lateOutcome) => {
			const removeItemSpy = vi.spyOn(Storage.prototype, "removeItem");
			try {
				const { replace, assign, hrefSetter } = stubSafeWindowLocation();

				const { router } = await mountStudentRouter(modulesTrue, "/student/");
				await waitFor(() => {
					expect(isDashboardVisible()).toBe(true);
				});

				const pendingDetail = deferred<StudentQuizDetail>();
				mockFetchQuery.mockImplementation(() => pendingDetail.promise);

				const navPromise = router.navigate({
					to: "/learn/quizzes/$assignmentId",
					params: { assignmentId: "a1" },
				});
				void navPromise.catch(() => {});
				await act(async () => {
					await new Promise((r) => setTimeout(r, 20));
				});
				expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();

				fireEvent.click(screen.getByRole("link", { name: "Thoát" }));

				await waitFor(() => {
					expect(router.state.location.pathname).toBe("/");
					expect(isDashboardVisible()).toBe(true);
				});

				removeItemSpy.mockClear();

				await act(async () => {
					if (lateOutcome === "in_progress") {
						pendingDetail.resolve(makeQuizDetail());
					} else if (lateOutcome === "submitted") {
						pendingDetail.resolve(
							makeQuizDetail({
								attempt: {
									id: "att-late",
									status: "submitted",
									startedAt: "2026-12-01T00:00:00.000Z",
									answers: {},
									media: null,
								},
							}),
						);
					} else {
						pendingDetail.reject(new Error("HTTP 500"));
					}
					await navPromise.catch(() => {});
					await new Promise((r) => setTimeout(r, 25));
				});

				expect(router.state.location.pathname).toBe("/");
				expect(isDashboardVisible()).toBe(true);
				expect(removeItemSpy).not.toHaveBeenCalled();
				expect(replace).not.toHaveBeenCalled();
				expect(assign).not.toHaveBeenCalled();
				expect(hrefSetter).not.toHaveBeenCalled();
			} finally {
				removeItemSpy.mockRestore();
			}
		},
	);

	it("shows QuizRoutePending immediately on summary -> detail nested transition and on direct /detail load", async () => {
		const summary = makeAttemptSummary();
		const detail = makeAttemptDetail();
		const quiz = makeQuizDetail();

		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = opts.queryKey;
				if (key[2] === "att-1" && key[3] === "detail") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, detail);
					return detail;
				}
				if (key[2] === "att-1") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, summary);
					return summary;
				}
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quiz);
				return quiz;
			},
		);

		const { router } = await mountStudentRouter(
			modulesTrue,
			"/student/learn/quizzes/attempt/att-1",
		);
		await waitFor(() => {
			expect(
				screen.getByRole("link", { name: "Xem chi tiết bài làm" }),
			).toBeTruthy();
		});

		const pendingDetail = deferred<QuizAttemptDetail>();
		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = opts.queryKey;
				if (key[2] === "att-1" && key[3] === "detail") {
					const res = await pendingDetail.promise;
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, res);
					return res;
				}
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quiz);
				return quiz;
			},
		);

		const detailNav = router.navigate({
			to: "/learn/quizzes/attempt/$attemptId/detail",
			params: { attemptId: "att-1" },
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 25));
		});
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();
		expect(screen.getByRole("status").textContent).toContain(
			"Đang tải chi tiết bài làm…",
		);

		await act(async () => {
			pendingDetail.resolve(detail);
			await detailNav;
		});
		await waitFor(() => {
			expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
			expect(screen.getByTestId("navigator-progress")).toBeTruthy();
		});

		// Direct cold visit to /detail while parent summary loader is still pending:
		cleanup();
		modulesTrue.studentQueryClient.clear();
		const coldSummary = deferred<QuizAttemptSummary>();
		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = opts.queryKey;
				if (key[2] === "att-2" && key[3] === "detail") {
					const coldDetail = makeAttemptDetail({ id: "att-2" });
					modulesTrue.studentQueryClient.setQueryData(
						opts.queryKey,
						coldDetail,
					);
					return coldDetail;
				}
				if (key[2] === "att-2") {
					const res = await coldSummary.promise;
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, res);
					return res;
				}
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quiz);
				return quiz;
			},
		);

		const coldHistory = createMemoryHistory({
			initialEntries: ["/student/learn/quizzes/attempt/att-2/detail"],
		});
		const coldRouter = createRouter({
			routeTree: modulesTrue.routeTree,
			basepath: "/student",
			history: coldHistory,
			defaultPendingMs: 100,
			defaultPendingMinMs: 0,
			defaultPendingComponent: () => <modulesTrue.Loader />,
			defaultNotFoundComponent: modulesTrue.NotFoundPage,
		});
		render(
			<QueryClientProvider client={modulesTrue.studentQueryClient}>
				<RouterProvider router={coldRouter} />
			</QueryClientProvider>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();
			expect(screen.getByRole("status").textContent).toContain(
				"Đang tải chi tiết bài làm…",
			);
		});

		await act(async () => {
			coldSummary.resolve(makeAttemptSummary({ id: "att-2" }));
			await new Promise((r) => setTimeout(r, 20));
		});
		await waitFor(() => {
			expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
		});
	});

	it("skips sequential quizDetail query when Thoát aborts /attempt/$attemptId/detail mid-load", async () => {
		const { router } = await mountStudentRouter(modulesTrue, "/student/");
		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const pendingAttemptDetail = deferred<QuizAttemptDetail>();
		const queriedKeys: unknown[][] = [];
		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = [...opts.queryKey];
				queriedKeys.push(key);
				if (key[2] === "att-abort" && key[3] === "detail") {
					const res = await pendingAttemptDetail.promise;
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, res);
					return res;
				}
				if (key[2] === "att-abort") {
					const summary = makeAttemptSummary({ id: "att-abort" });
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, summary);
					return summary;
				}
				const quiz = makeQuizDetail();
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quiz);
				return quiz;
			},
		);

		const detailNav = router.navigate({
			to: "/learn/quizzes/attempt/$attemptId/detail",
			params: { attemptId: "att-abort" },
		});
		void detailNav.catch(() => {});

		await act(async () => {
			await new Promise((r) => setTimeout(r, 20));
		});
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();

		fireEvent.click(screen.getByRole("link", { name: "Thoát" }));
		await waitFor(() => {
			expect(router.state.location.pathname).toBe("/");
			expect(isDashboardVisible()).toBe(true);
		});

		await act(async () => {
			pendingAttemptDetail.resolve(makeAttemptDetail({ id: "att-abort" }));
			await detailNav.catch(() => {});
			await new Promise((r) => setTimeout(r, 20));
		});

		expect(queriedKeys.some((k) => k[1] === "quiz")).toBe(false);
	});

	it("configures pendingMs=0 on practice/$testId only when PRACTICE_ROUTES_LIVE is true and suppresses it on prod", async () => {
		// 1. PRACTICE_ROUTES_LIVE = true
		expect(modulesTrue.practiceRoute.options.pendingMs).toBe(0);
		expect(modulesTrue.practiceRoute.options.pendingMinMs).toBe(0);
		expect(modulesTrue.practiceRoute.options.pendingComponent).toBeDefined();

		const { router: liveRouter } = await mountStudentRouter(
			modulesTrue,
			"/student/",
		);
		await waitFor(() => {
			expect(isDashboardVisible()).toBe(true);
		});

		const pendingPractice = deferred<StudentQuizDetail>();
		mockFetchQuery.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const data = await pendingPractice.promise;
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, data);
				return data;
			},
		);

		const liveNav = liveRouter.navigate({
			to: "/learn/quizzes/practice/$testId",
			params: { testId: "test-1" },
		});
		await act(async () => {
			await new Promise((r) => setTimeout(r, 25));
		});
		expect(screen.getByTestId("quiz-route-pending")).toBeTruthy();
		expect(screen.getByRole("status").textContent).toContain(
			"Đang tải đề luyện tập…",
		);
		expect(
			screen.getByRole("link", { name: "Thoát" }).getAttribute("href"),
		).toBe("/student/practice");

		await act(async () => {
			pendingPractice.resolve(makeQuizDetail({ assignmentId: "test-1" }));
			await liveNav;
		});
		cleanup();

		// 2. PRACTICE_ROUTES_LIVE = false (PROD)
		const prodModules = await loadModulesWithPracticeFlag("false");
		expect(prodModules.practiceRoute.options.pendingMs).toBeUndefined();
		expect(prodModules.practiceRoute.options.pendingComponent).toBeUndefined();

		const slowSession = deferred<{
			data: { user: { id: string; email: string; role: string } };
		}>();
		mockGetCachedSession.mockImplementation(() => slowSession.promise);

		const prodHistory = createMemoryHistory({
			initialEntries: ["/student/learn/quizzes/practice/test-prod"],
		});
		const prodRouter = createRouter({
			routeTree: prodModules.routeTree,
			basepath: "/student",
			history: prodHistory,
			defaultPendingMs: 100,
			defaultPendingMinMs: 0,
			defaultPendingComponent: () => <prodModules.Loader />,
			defaultNotFoundComponent: prodModules.NotFoundPage,
		});
		render(
			<QueryClientProvider client={prodModules.studentQueryClient}>
				<RouterProvider router={prodRouter} />
			</QueryClientProvider>,
		);

		await act(async () => {
			await new Promise((r) => setTimeout(r, 25));
		});
		expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
		expect(screen.queryByText("Đang tải đề luyện tập…")).toBeNull();

		await act(async () => {
			slowSession.resolve({
				data: { user: { id: "u1", email: "sv@test.local", role: "student" } },
			});
		});

		await waitFor(() => {
			expect(screen.getByText("Trang không tồn tại")).toBeTruthy();
		});
		expect(screen.queryByTestId("quiz-route-pending")).toBeNull();
	});

	it("LMS-FB-29: Summary truyền ?returnTo= sang Detail và nút Thoát trên Detail ưu tiên returnTo → classId → '/'", async () => {
		const returnTo = "/classes/cls-77?tab=assignments";
		const encodedReturnTo = encodeURIComponent(returnTo);
		const summary = makeAttemptSummary({
			id: "att-nav-77",
			classId: "cls-77",
		});
		const detail = makeAttemptDetail({
			id: "att-nav-77",
			assignmentId: "asg-77",
		});
		const quiz = makeQuizDetail({
			assignmentId: "asg-77",
			classId: "cls-77",
		});

		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = opts.queryKey;
				if (key[2] === "att-nav-77" && key[3] === "detail") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, detail);
					return detail;
				}
				if (key[2] === "att-nav-77") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, summary);
					return summary;
				}
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quiz);
				return quiz;
			},
		);

		// 1) Mở Summary kèm ?returnTo= → link "Xem chi tiết bài làm" giữ nguyên returnTo
		await mountStudentRouter(
			modulesTrue,
			`/student/learn/quizzes/attempt/att-nav-77?returnTo=${encodedReturnTo}`,
		);
		const detailLink = await screen.findByRole("link", {
			name: "Xem chi tiết bài làm",
		});
		expect(detailLink.getAttribute("href")).toBe(
			`/student/learn/quizzes/attempt/att-nav-77/detail?returnTo=${encodedReturnTo}`,
		);

		// 2) Bấm sang Detail → nút Thoát trỏ đúng returnTo và nút Kết quả giữ returnTo
		fireEvent.click(detailLink);
		const exitLink = await screen.findByTestId("attempt-detail-exit-link");
		expect(exitLink.getAttribute("href")).toBe(
			"/student/classes/cls-77?tab=assignments",
		);
		expect(exitLink.textContent).toBe("Danh sách bài tập");
		const backToSummary = screen.getByRole("link", {
			name: "Quay lại trang kết quả",
		});
		expect(backToSummary.getAttribute("href")).toBe(
			`/student/learn/quizzes/attempt/att-nav-77?returnTo=${encodedReturnTo}`,
		);

		// 3) Mở Detail KHÔNG có returnTo nhưng quiz có classId → thoát về /classes/$classId?tab=assignments
		cleanup();
		modulesTrue.studentQueryClient.clear();
		await mountStudentRouter(
			modulesTrue,
			"/student/learn/quizzes/attempt/att-nav-77/detail",
		);
		const classExitLink = await screen.findByTestId("attempt-detail-exit-link");
		expect(classExitLink.getAttribute("href")).toBe(
			"/student/classes/cls-77?tab=assignments",
		);
		expect(classExitLink.textContent).toBe("Danh sách bài tập");

		// 4) Mở Detail KHÔNG có returnTo và KHÔNG có classId → fallback "/"
		cleanup();
		modulesTrue.studentQueryClient.clear();
		const quizNoClass = makeQuizDetail({
			assignmentId: "asg-77",
			classId: null,
		});
		mockEnsureQueryData.mockImplementation(
			async (opts: { queryKey: readonly unknown[] }) => {
				const key = opts.queryKey;
				if (key[2] === "att-nav-77" && key[3] === "detail") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, detail);
					return detail;
				}
				if (key[2] === "att-nav-77") {
					modulesTrue.studentQueryClient.setQueryData(opts.queryKey, summary);
					return summary;
				}
				modulesTrue.studentQueryClient.setQueryData(opts.queryKey, quizNoClass);
				return quizNoClass;
			},
		);
		await mountStudentRouter(
			modulesTrue,
			"/student/learn/quizzes/attempt/att-nav-77/detail",
		);
		const fallbackExitLink = await screen.findByTestId(
			"attempt-detail-exit-link",
		);
		expect(fallbackExitLink.getAttribute("href")).toBe("/student/");
		expect(fallbackExitLink.textContent).toBe("Thoát");
	});
});
