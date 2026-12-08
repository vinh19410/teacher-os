// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	StudentMe,
	StudentScheduleResponse,
	VocabSessionData,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	render,
	renderHook,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: vi.fn(),
	},
}));

vi.mock("@/lib/repos/student", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/student")>();
	return {
		...actual,
		useStudentOrgs: () => ({ data: [] }),
		useStudentNotifications: () => ({ data: [], isLoading: false }),
		useStudentInbox: () => ({
			data: { unreadCount: 0, items: [] },
			isLoading: false,
		}),
		useAcceptInvitation: () => ({ mutateAsync: vi.fn(), isPending: false }),
		useRejectInvitation: () => ({ mutateAsync: vi.fn(), isPending: false }),
		useMarkInboxRead: () => ({ mutateAsync: vi.fn(), isPending: false }),
	};
});

vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
	useRouterState: ({
		select,
	}: {
		select: (state: { location: { pathname: string } }) => string;
	}) => select({ location: { pathname: "/schedule" } }),
	Link: (props: { to: string; children: ReactNode }) => (
		<a href={props.to}>{props.children}</a>
	),
	Navigate: () => <div data-testid="mock-navigate" />,
	createFileRoute: () => () => ({
		useRouteContext: () => ({
			session: { data: { user: { email: "student@example.com" } } },
		}),
		useSearch: () => ({}),
	}),
}));

import { useVocabSessionData } from "@/lib/repos/vocab";
import { StudentSchedulePage } from "@/routes/_auth/schedule";

const MOCK_ME: StudentMe = {
	user: {
		name: "An",
		email: "student@example.com",
	},
	student: {
		id: "student-1",
		orgId: "org-1",
		name: "An",
		email: "student@example.com",
		examInterest: null,
		currentLevel: null,
		targetScore: null,
		entryScore: null,
		learningGoals: null,
		learningGoalsNote: null,
		dailyStudyHours: null,
		onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
	},
};

const MOCK_SCHEDULE: StudentScheduleResponse = {
	classes: [
		{
			id: "class-1",
			name: "IELTS Foundation",
			schedule: "T2, T4 · 19:00",
			type: "ielts",
			level: "5.5",
			mode: "online",
			sessionsDone: 0,
			sessionsTotal: 12,
			status: "active",
			nextSession: null,
			enrollmentId: "enr-1",
			enrollmentStatus: "active",
			teacher: null,
		},
	],
	lessons: [
		{
			id: "lesson-1",
			classId: "class-1",
			className: "IELTS Foundation",
			date: "2099-12-30",
			day: 1,
			time: "19:00",
			dur: 90,
			status: "upcoming",
			topic: "Buổi 1: Reading Skimming",
		},
	],
};

function createClient() {
	return new QueryClient({
		defaultOptions: {
			queries: {
				staleTime: 60_000,
				gcTime: 5 * 60_000,
				refetchOnWindowFocus: false,
				refetchOnReconnect: false,
				retry: false,
			},
		},
	});
}

describe("StudentSchedulePage cache alignment & useVocabSessionData refetchType (#1234)", () => {
	let queryClient: QueryClient;

	beforeEach(() => {
		vi.restoreAllMocks();
		window.localStorage.clear();
		queryClient = createClient();
	});

	afterEach(() => {
		cleanup();
		queryClient.clear();
		vi.unstubAllGlobals();
	});

	it("reuses Home ['student','schedule',orgId] cache without refetching or flashing Loader within 30s", () => {
		queryClient.setQueryData(["student", "me"], MOCK_ME);
		queryClient.setQueryData(["student", "schedule", "org-1"], MOCK_SCHEDULE);

		const fetchMock = vi.fn();
		vi.stubGlobal("fetch", fetchMock);

		render(
			<QueryClientProvider client={queryClient}>
				<StudentSchedulePage />
			</QueryClientProvider>,
		);

		expect(screen.getByText("Buổi 1: Reading Skimming")).toBeTruthy();
		expect(screen.queryByTestId("loader")).toBeNull();
		expect(fetchMock).not.toHaveBeenCalled();
	});

	it("preserves cached schedule if background refetch fails after staleTime", async () => {
		const staleTimestamp = Date.now() - 45_000;
		queryClient.setQueryData(["student", "me"], MOCK_ME);
		queryClient.setQueryData(["student", "schedule", "org-1"], MOCK_SCHEDULE, {
			updatedAt: staleTimestamp,
		});

		const fetchMock = vi.fn().mockImplementation((url: string) => {
			if (url.includes("/api/student/schedule")) {
				return Promise.resolve({
					ok: false,
					status: 500,
					json: async () => ({ error: "server error" }),
				});
			}
			return Promise.resolve({ ok: true, json: async () => ({}) });
		});
		vi.stubGlobal("fetch", fetchMock);

		render(
			<QueryClientProvider client={queryClient}>
				<StudentSchedulePage />
			</QueryClientProvider>,
		);

		expect(screen.getByText("Buổi 1: Reading Skimming")).toBeTruthy();
		await waitFor(() => {
			expect(
				queryClient.getQueryState(["student", "schedule", "org-1"])?.status,
			).toBe("error");
		});
		expect(screen.getByText("Buổi 1: Reading Skimming")).toBeTruthy();
		expect(screen.queryByTestId("student-error-view")).toBeNull();
	});

	it("marks vocab-overview and vocab-library stale with refetchType: 'none' without background refetches", async () => {
		queryClient.setQueryData(["student", "vocab-overview"], { dueCount: 0 });
		queryClient.setQueryData(["student", "vocab-library", "courses"], {
			courses: [],
		});

		const sessionPayload: VocabSessionData = {
			deck: {
				id: "deck-1",
				title: "Unit 1",
				lang: "en",
			},
			cards: [],
			pool: [],
		};

		let overviewCalls = 0;
		let libraryCalls = 0;
		let sessionCalls = 0;
		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation((url: string) => {
				if (url.includes("/vocab/overview")) {
					overviewCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => ({ dueCount: 0 }),
					});
				}
				if (url.includes("/vocab/library/courses")) {
					libraryCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => ({ courses: [] }),
					});
				}
				if (url.includes("/session-data")) {
					sessionCalls += 1;
					return Promise.resolve({
						ok: true,
						json: async () => sessionPayload,
					});
				}
				return Promise.resolve({ ok: true, json: async () => ({}) });
			}),
		);

		const invalidateSpy = vi.spyOn(queryClient, "invalidateQueries");
		const wrapper = ({ children }: { children: ReactNode }) => (
			<QueryClientProvider client={queryClient}>{children}</QueryClientProvider>
		);

		const { result } = renderHook(() => useVocabSessionData("deck-1"), {
			wrapper,
		});

		await waitFor(() => expect(result.current.isSuccess).toBe(true));
		expect(sessionCalls).toBe(1);
		expect(overviewCalls).toBe(0);
		expect(libraryCalls).toBe(0);
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["student", "vocab-overview"],
			refetchType: "none",
		});
		expect(invalidateSpy).toHaveBeenCalledWith({
			queryKey: ["student", "vocab-library"],
			refetchType: "none",
		});
		expect(
			queryClient.getQueryState(["student", "vocab-overview"])?.isInvalidated,
		).toBe(true);
		expect(
			queryClient.getQueryState(["student", "vocab-library", "courses"])
				?.isInvalidated,
		).toBe(true);
	});
});
