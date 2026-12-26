// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import { WRONG_ROLE_NOTICE_STORAGE_KEY } from "@teacher-os/auth/wrong-role-notice";
import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const queryState = vi.hoisted(() => ({
	meQuery: {
		isLoading: false,
		error: null as unknown,
		data: undefined as
			| {
					user: { id: string; name: string; email: string };
					student: {
						id: string;
						orgId: string;
						name: string;
						email: string;
						onboardingCompletedAt: string | null;
					};
			  }
			| undefined,
	},
	overviewQuery: {
		isLoading: false,
		error: null as unknown,
		data: undefined as unknown,
	},
	scheduleQuery: {
		isPending: false,
		isSuccess: false,
		isError: false,
		error: null as unknown,
		data: undefined as unknown,
	},
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) =>
		Object.assign(options, {
			useRouteContext: () => ({
				session: {
					data: { user: { email: "teacher@test.local" } },
				},
			}),
			useSearch: () => ({}),
		}),
	Link: ({ to, children }: { to: string; children?: ReactNode }) => (
		<a href={to}>{children}</a>
	),
	Navigate: ({ to }: { to: string }) => (
		<div data-testid="mock-navigate" data-to={to} />
	),
	useNavigate: () => vi.fn(),
}));

vi.mock("@/components/layout/student-shell", async () => {
	const { WRONG_ROLE_NOTICE_STORAGE_KEY: storageKey } = await import(
		"@teacher-os/auth/wrong-role-notice"
	);
	const { WrongRoleNotice } = await import(
		"@teacher-os/ui/components/wrong-role-notice"
	);
	return {
		StudentShell: ({
			children,
			showWrongRoleNotice = true,
		}: {
			children: ReactNode;
			showWrongRoleNotice?: boolean;
		}) => (
			<div data-testid="student-shell">
				{showWrongRoleNotice ? (
					<WrongRoleNotice storageKey={storageKey} />
				) : null}
				{children}
			</div>
		),
	};
});

vi.mock("@/lib/auth-client", () => ({
	authClient: {
		signOut: vi.fn(),
		clearSessionCache: vi.fn(),
	},
}));

vi.mock("@/lib/repos/placement-test", () => ({
	useStudentPlacementStatus: () => ({ data: undefined, isError: false }),
	useDismissPlacementPrompt: () => ({ mutate: vi.fn(), isPending: false }),
}));

vi.mock("@/lib/repos/vocab", () => ({
	useVocabOverview: () => ({ data: undefined }),
	useVocabLibraryCourses: () => ({ isSuccess: false, data: undefined }),
}));

vi.mock("@/lib/repos/student", () => ({
	useStudentMe: () => queryState.meQuery,
	useStudentOverview: () => queryState.overviewQuery,
	useStudentInvoices: () => ({ data: [], isError: false }),
	useStudentSchedule: () => queryState.scheduleQuery,
	useSubmitOnboarding: () => ({ mutateAsync: vi.fn(), isPending: false }),
	useAcceptClassEnrollment: () => ({
		mutate: vi.fn(),
		isPending: false,
		variables: undefined,
	}),
	countActiveEnrolledClasses: () => 0,
	resolveAcceptEnrollmentErrorMessage: () => "",
}));

import { StudentPageGate } from "@/components/layout/student-page-gate";
import { AttemptReviewError } from "@/components/quiz/attempt-review-error";
import { QuizTakeError } from "@/components/quiz/quiz-take-view";
import { HttpError } from "@/lib/query-client";
import { StudentOverviewPage } from "@/routes/_auth/index";
import { StudentOnboardingPage } from "@/routes/_auth/onboarding";

describe("wrong-role loader fallback suppresses StudentErrorView flash", () => {
	beforeEach(() => {
		queryState.meQuery = {
			isLoading: false,
			error: null,
			data: undefined,
		};
		queryState.overviewQuery = {
			isLoading: false,
			error: null,
			data: undefined,
		};
		queryState.scheduleQuery = {
			isPending: false,
			isSuccess: false,
			isError: false,
			error: null,
			data: undefined,
		};
	});

	afterEach(() => {
		cleanup();
		sessionStorage.clear();
	});

	it("StudentPageGate renders Loader instead of StudentErrorView on ACCOUNT_TEACHER_ROLE", () => {
		queryState.meQuery.error = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const { container } = render(
			<StudentPageGate sessionEmail="teacher@test.local">
				{() => <div>Protected content</div>}
			</StudentPageGate>,
		);

		expect(screen.queryByText("Đây là tài khoản giáo viên")).toBeNull();
		expect(screen.queryByText("Protected content")).toBeNull();
		expect(container.querySelector(".animate-spin")).not.toBeNull();
	});

	it("StudentPageGate still renders StudentErrorView for EMAIL_UNVERIFIED", () => {
		queryState.meQuery.error = new HttpError(403, "Email unverified", {
			code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
		});

		render(
			<StudentPageGate sessionEmail="student@test.local">
				{() => <div>Protected content</div>}
			</StudentPageGate>,
		);

		expect(screen.getByText("Email chưa được xác thực")).toBeTruthy();
	});

	it("StudentOverviewPage shows the shell and a loading status while home data is pending", () => {
		queryState.meQuery.isLoading = true;
		queryState.overviewQuery.isLoading = true;

		render(<StudentOverviewPage />);

		expect(screen.getByTestId("student-shell")).toBeTruthy();
		expect(screen.getByRole("status").textContent).toContain(
			"Đang tải trang chủ…",
		);
	});

	it("StudentOverviewPage preserves WrongRoleNotice across isLoading true -> loaded transition", () => {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "1");
		queryState.meQuery.isLoading = true;
		queryState.overviewQuery.isLoading = true;

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);

		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("1");
		const loadingShell = screen.getByTestId("student-shell");

		queryState.meQuery = {
			isLoading: false,
			error: null,
			data: {
				user: { id: "u-1", name: "Minh", email: "minh@test.local" },
				student: {
					id: "s-1",
					orgId: "org-1",
					name: "Minh",
					email: "minh@test.local",
					onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
				},
			},
		};
		queryState.overviewQuery = {
			isLoading: false,
			error: null,
			data: {
				student: { id: "s-1", name: "Minh" },
				classes: [],
				assignments: [],
			},
		};

		rerender(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("wrong-role-notice").textContent).toContain(
			"Đã chuyển về đúng cổng",
		);
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBeNull();
		// Khung không được dựng lại khi dữ liệu về, nếu không focus bàn phím và
		// drawer mobile đang mở sẽ mất.
		expect(screen.getByTestId("student-shell")).toBe(loadingShell);
	});

	it("StudentOverviewPage displays teacher-area permission message when 'teacher' notice is preserved across loading", () => {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "teacher");
		queryState.meQuery.isLoading = true;
		queryState.overviewQuery.isLoading = true;

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);

		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"teacher",
		);

		queryState.meQuery = {
			isLoading: false,
			error: null,
			data: {
				user: { id: "u-1", name: "Minh", email: "minh@test.local" },
				student: {
					id: "s-1",
					orgId: "org-1",
					name: "Minh",
					email: "minh@test.local",
					onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
				},
			},
		};
		queryState.overviewQuery = {
			isLoading: false,
			error: null,
			data: {
				student: { id: "s-1", name: "Minh" },
				classes: [],
				assignments: [],
			},
		};

		rerender(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);

		expect(screen.getByTestId("wrong-role-notice").textContent).toContain(
			"Tài khoản của bạn không có quyền truy cập khu vực giáo viên",
		);
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBeNull();
	});

	it("StudentOverviewPage shows WrongRoleNotice once on un-shelled EMAIL_UNVERIFIED and does not double-render on shelled NOT_LINKED", () => {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "teacher");
		queryState.meQuery.error = new HttpError(403, "Email unverified", {
			code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
		});

		render(<StudentOverviewPage />);

		const unverifiedNotice = screen.getByTestId("wrong-role-notice");
		expect(unverifiedNotice.textContent).toContain("khu vực giáo viên");
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBeNull();
		cleanup();

		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "teacher");
		queryState.meQuery.error = new HttpError(403, "Not linked", {
			code: STUDENT_ERROR_CODES.NOT_LINKED,
		});

		render(<StudentOverviewPage />);

		expect(screen.getAllByTestId("wrong-role-notice")).toHaveLength(1);
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBeNull();
	});

	it("StudentOnboardingPage renders WrongRoleNotice for un-onboarded student without consuming it during loading or redirect", () => {
		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "teacher");
		queryState.meQuery = {
			isLoading: true,
			error: null,
			data: undefined,
		};

		const { rerender } = render(<StudentOnboardingPage />);
		expect(screen.queryByTestId("wrong-role-notice")).toBeNull();
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"teacher",
		);

		queryState.meQuery = {
			isLoading: false,
			error: null,
			data: {
				user: { id: "u-1", name: "Minh", email: "minh@test.local" },
				student: {
					id: "s-1",
					orgId: "org-1",
					name: "Minh",
					email: "minh@test.local",
					onboardingCompletedAt: null,
				},
			},
		};
		rerender(<StudentOnboardingPage />);

		expect(screen.getByTestId("wrong-role-notice").textContent).toContain(
			"Tài khoản của bạn không có quyền truy cập khu vực giáo viên",
		);
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBeNull();
		cleanup();

		sessionStorage.setItem(WRONG_ROLE_NOTICE_STORAGE_KEY, "teacher");
		queryState.meQuery = {
			isLoading: false,
			error: null,
			data: {
				user: { id: "u-1", name: "Minh", email: "minh@test.local" },
				student: {
					id: "s-1",
					orgId: "org-1",
					name: "Minh",
					email: "minh@test.local",
					onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
				},
			},
		};
		render(<StudentOnboardingPage />);
		expect(screen.getByTestId("mock-navigate").getAttribute("data-to")).toBe(
			"/",
		);
		expect(sessionStorage.getItem(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(
			"teacher",
		);
	});

	it("StudentOverviewPage renders Loader instead of StudentErrorView when meQuery fails with ACCOUNT_TEACHER_ROLE", () => {
		queryState.meQuery.error = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const { container } = render(<StudentOverviewPage />);

		expect(screen.queryByText("Đây là tài khoản giáo viên")).toBeNull();
		expect(container.querySelector(".animate-spin")).not.toBeNull();
	});

	it("StudentOverviewPage renders Loader instead of StudentErrorView when overviewQuery fails with ACCOUNT_TEACHER_ROLE", () => {
		queryState.meQuery.data = {
			user: { id: "u-1", name: "Minh", email: "minh@test.local" },
			student: {
				id: "s-1",
				orgId: "org-1",
				name: "Minh",
				email: "minh@test.local",
				onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
			},
		};
		queryState.overviewQuery.error = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const { container } = render(<StudentOverviewPage />);

		expect(screen.queryByText("Đây là tài khoản giáo viên")).toBeNull();
		expect(container.querySelector(".animate-spin")).not.toBeNull();
	});

	it("StudentOverviewPage renders Loader instead of dashboard when scheduleQuery fails with ACCOUNT_TEACHER_ROLE", () => {
		queryState.meQuery.data = {
			user: { id: "u-1", name: "Minh", email: "minh@test.local" },
			student: {
				id: "s-1",
				orgId: "org-1",
				name: "Minh",
				email: "minh@test.local",
				onboardingCompletedAt: "2026-01-01T00:00:00.000Z",
			},
		};
		queryState.overviewQuery.data = {
			student: { id: "s-1", name: "Minh" },
			classes: [],
			assignments: [],
		};
		queryState.scheduleQuery.isError = true;
		queryState.scheduleQuery.error = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { container } = render(
			<QueryClientProvider client={qc}>
				<StudentOverviewPage />
			</QueryClientProvider>,
		);

		expect(screen.queryByText("Đây là tài khoản giáo viên")).toBeNull();
		expect(screen.queryByTestId("student-shell")).toBeNull();
		expect(container.querySelector(".animate-spin")).not.toBeNull();
	});

	it("QuizTakeError and AttemptReviewError render Loader instead of raw error code on ACCOUNT_TEACHER_ROLE", () => {
		const wrongRoleError = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});

		const takeView = render(<QuizTakeError error={wrongRoleError} />);
		expect(
			screen.queryByText(ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL),
		).toBeNull();
		expect(takeView.container.querySelector(".animate-spin")).not.toBeNull();
		cleanup();

		const reviewView = render(<AttemptReviewError error={wrongRoleError} />);
		expect(
			screen.queryByText(ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL),
		).toBeNull();
		expect(reviewView.container.querySelector(".animate-spin")).not.toBeNull();
	});
});
