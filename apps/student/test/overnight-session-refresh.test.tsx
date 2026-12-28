// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { StudentNextSession } from "@teacher-os/api/contracts";
import { act, cleanup, render } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const overviewMock = vi.hoisted(() => ({
	data: {
		student: { id: "stu-1", name: "Minh Anh" },
		classes: [] as unknown[],
		assignments: [],
	},
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => () => ({
		useRouteContext: () => ({
			session: { data: { user: { id: "user-1", email: "sv@example.com" } } },
		}),
		useSearch: () => ({}),
	}),
	useNavigate: () => vi.fn(),
	Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
	Navigate: () => null,
}));

vi.mock("@/components/layout/student-shell", () => ({
	StudentShell: ({ children }: { children?: ReactNode }) => (
		<div>{children}</div>
	),
}));

vi.mock("@/lib/repos/placement-test", () => ({
	useStudentPlacementStatus: () => ({
		data: {
			status: "completed",
			testAvailable: true,
			promptDismissedAt: null,
		},
		isPending: false,
		isError: false,
	}),
	useDismissPlacementPrompt: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/lib/repos/vocab", () => ({
	useVocabOverview: () => ({
		data: { dueCount: 0, decks: [] },
		isSuccess: true,
	}),
	useVocabLibraryCourses: () => ({ data: { courses: [] }, isSuccess: true }),
}));

vi.mock("@/lib/repos/student", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/repos/student")>()),
	useAcceptClassEnrollment: () => ({
		mutate: vi.fn(),
		isPending: false,
		variables: undefined,
	}),
	useStudentMe: () => ({
		isLoading: false,
		error: null,
		data: {
			user: { id: "user-1", email: "sv@example.com", name: "Minh Anh" },
			student: {
				id: "stu-1",
				orgId: "org-1",
				name: "Minh Anh",
				email: "sv@example.com",
				onboardingCompletedAt: "2026-10-01T00:00:00.000Z",
			},
		},
	}),
	useStudentOverview: () => ({
		isLoading: false,
		error: null,
		data: overviewMock.data,
	}),
	useStudentSchedule: () => ({
		isPending: false,
		isSuccess: true,
		isError: false,
		error: null,
		data: { classes: overviewMock.data.classes, lessons: [] },
	}),
	useStudentInvoices: () => ({ isError: false, data: [] }),
}));

import { StudentOverviewPage } from "@/routes/_auth/index";
import { StudentSchedulePage } from "@/routes/_auth/schedule";

const LATE: StudentNextSession = {
	date: "2026-11-25",
	time: "23:30",
	dur: 60,
	topic: "Ca khuya",
};
const TONIGHT: StudentNextSession = {
	date: "2026-11-26",
	time: "20:00",
	dur: 60,
	topic: "Tối nay",
};

function setNextSession(nextSession: StudentNextSession) {
	overviewMock.data = {
		...overviewMock.data,
		classes: [
			{
				id: "cls-1",
				name: "IELTS 6.5",
				type: "ielts",
				level: "IELTS 6.5",
				mode: "Online",
				schedule: "T4 23:30–00:30",
				sessionsDone: 1,
				sessionsTotal: 10,
				status: "active",
				enrollmentId: "enr-1",
				enrollmentStatus: "active",
				nextSession,
				teacher: null,
			},
		],
	};
}

describe("a page left open around midnight (VN)", () => {
	beforeEach(() => {
		vi.useFakeTimers();
	});

	afterEach(() => {
		cleanup();
		vi.useRealTimers();
	});

	function open(Page: () => ReactNode, startAt: string) {
		vi.setSystemTime(new Date(startAt));
		const client = new QueryClient();
		const invalidate = vi
			.spyOn(client, "invalidateQueries")
			.mockResolvedValue(undefined);
		const page = () => (
			<QueryClientProvider client={client}>
				<Page />
			</QueryClientProvider>
		);
		const view = render(page());
		return {
			reloadedKeys: () => invalidate.mock.calls.map(([f]) => f?.queryKey?.[1]),
			clear: () => invalidate.mockClear(),
			rerender: () => view.rerender(page()),
			// Mỗi phút một `act` để mỗi nhịp đồng hồ là một lần render thật.
			advanceMinutes: (minutes: number) => {
				for (let i = 0; i < minutes; i += 1) {
					act(() => {
						vi.advanceTimersByTime(60_000);
					});
				}
			},
		};
	}

	it.each([
		["Dashboard", StudentOverviewPage, ["overview", "schedule"]],
		["Schedule", StudentSchedulePage, ["schedule"]],
	])(
		"%s reloads once the late session ends, and stops after the next one arrives",
		(_name, Page, expectedKeys) => {
			setNextSession(LATE);
			const page = open(Page, "2026-11-26T00:10:00+07:00");

			page.advanceMinutes(19);
			expect(page.reloadedKeys()).toEqual([]);

			page.advanceMinutes(1);
			expect(page.reloadedKeys()).toEqual(expectedKeys);

			setNextSession(TONIGHT);
			page.rerender();
			page.clear();
			page.advanceMinutes(5);
			expect(page.reloadedKeys()).toEqual([]);
		},
	);

	it("Dashboard still reloads once when the day changes", () => {
		setNextSession(TONIGHT);
		const page = open(StudentOverviewPage, "2026-11-25T23:58:00+07:00");

		page.advanceMinutes(1);
		expect(page.reloadedKeys()).toEqual([]);

		page.advanceMinutes(5);
		expect(page.reloadedKeys()).toEqual(["overview", "schedule"]);
	});
});
