// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const mockNavigate = vi.hoisted(() => vi.fn());
const placementMock = vi.hoisted(() => ({
	status: {
		data: {
			status: "not_started",
			testAvailable: true,
			promptDismissedAt: null,
		} as
			| {
					status: string;
					testAvailable: boolean;
					promptDismissedAt: string | null;
			  }
			| undefined,
		isPending: false,
		isError: false,
	},
	dismissMutate: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => () => ({
		useRouteContext: () => ({
			session: {
				data: {
					user: {
						id: "user-1",
						email: "sv@example.com",
					},
				},
			},
		}),
	}),
	useNavigate: () => mockNavigate,
	Link: ({
		to,
		children,
		className,
	}: {
		to: string;
		children?: ReactNode;
		className?: string;
	}) => (
		<a href={to} className={className}>
			{children}
		</a>
	),
	Navigate: ({ to }: { to: string }) => <div data-testid={`redirect-${to}`} />,
}));

vi.mock("@/components/layout/student-shell", () => ({
	StudentShell: ({ children }: { children?: ReactNode }) => (
		<div data-testid="student-shell">{children}</div>
	),
}));

vi.mock("@/lib/repos/placement-test", () => ({
	useStudentPlacementStatus: () => placementMock.status,
	useDismissPlacementPrompt: () => ({
		mutate: placementMock.dismissMutate,
		isPending: false,
	}),
}));

vi.mock("@/lib/repos/vocab", () => ({
	useVocabOverview: () => ({
		data: { dueCount: 0, decks: [] },
		isSuccess: true,
	}),
	useVocabLibraryCourses: () => ({
		data: { courses: [] },
		isSuccess: true,
	}),
}));

vi.mock("@/lib/repos/student", () => ({
	countActiveEnrolledClasses: () => 0,
	resolveAcceptEnrollmentErrorMessage: () => "Lỗi",
	useAcceptClassEnrollment: () => ({
		mutate: vi.fn(),
		isPending: false,
		variables: undefined,
	}),
	useStudentOrgs: () => ({ data: [] }),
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
				onboardingCompletedAt: "2026-12-01T00:00:00.000Z",
				learningGoals: null,
				targetBand: null,
				targetDate: null,
			},
		},
	}),
	useStudentOverview: () => ({
		isLoading: false,
		error: null,
		data: {
			student: { id: "stu-1", name: "Minh Anh" },
			classes: [],
			assignments: [],
		},
	}),
	useStudentSchedule: () => ({
		isPending: false,
		isSuccess: true,
		isError: false,
		error: null,
		data: { classes: [], lessons: [] },
	}),
	useStudentInvoices: () => ({
		isError: false,
		data: [],
	}),
}));

import {
	getFeedbackPlacementBlocking,
	resetFeedbackModalGateForTests,
} from "@/lib/feedback-modal-gate";
import { StudentOverviewPage } from "@/routes/_auth/index";

describe("StudentOverviewPage PlacementPromptModal -> Feedback gate (FE P1-2)", () => {
	beforeEach(() => {
		mockNavigate.mockReset();
		placementMock.dismissMutate.mockReset();
		placementMock.status = {
			data: {
				status: "not_started",
				testAvailable: true,
				promptDismissedAt: null,
			},
			isPending: false,
			isError: false,
		};
		window.localStorage.clear();
		resetFeedbackModalGateForTests();
	});

	afterEach(() => {
		cleanup();
		resetFeedbackModalGateForTests();
	});

	function renderOverview() {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		return render(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);
	}

	it("giữ placementBlocking=true khi bấm 'Làm bài ngay' cho tới khi unmount để không chớp popup feedback", async () => {
		// Trước khi StudentOverviewPage mount trên '/', gate mặc định chặn an toàn.
		expect(getFeedbackPlacementBlocking("/")).toBe(true);

		const { unmount } = renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("placement-prompt-modal")).toBeTruthy();
		});
		expect(getFeedbackPlacementBlocking("/")).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "Làm bài ngay" }));

		expect(mockNavigate).toHaveBeenCalledWith({ to: "/placement-test" });
		expect(screen.queryByTestId("placement-prompt-modal")).toBeNull();
		// Quan trọng: gate VẪN chặn khi trang chủ chưa unmount xong
		expect(getFeedbackPlacementBlocking("/")).toBe(true);

		unmount();
		// Sau khi unmount, gate reset về 'unknown': không chặn route khác như '/placement-test'
		expect(getFeedbackPlacementBlocking("/placement-test")).toBe(false);
		expect(getFeedbackPlacementBlocking("/")).toBe(true);
	});

	it("mở khóa gate sau khi bấm 'Để sau' ở PlacementPromptModal và khi placement status chuyển sang hết pending", async () => {
		renderOverview();

		await waitFor(() => {
			expect(screen.getByTestId("placement-prompt-modal")).toBeTruthy();
		});
		expect(getFeedbackPlacementBlocking("/")).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "Để sau" }));

		await waitFor(() => {
			expect(screen.queryByTestId("placement-prompt-modal")).toBeNull();
			expect(getFeedbackPlacementBlocking("/")).toBe(false);
		});
		expect(placementMock.dismissMutate).toHaveBeenCalledTimes(1);

		cleanup();
		resetFeedbackModalGateForTests();
		placementMock.status = {
			data: undefined,
			isPending: true,
			isError: false,
		};
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const view = render(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);
		expect(getFeedbackPlacementBlocking("/")).toBe(true);

		placementMock.status = {
			data: {
				status: "completed",
				testAvailable: true,
				promptDismissedAt: null,
			},
			isPending: false,
			isError: false,
		};
		view.rerender(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);
		await waitFor(() => {
			expect(getFeedbackPlacementBlocking("/")).toBe(false);
		});
	});
});
