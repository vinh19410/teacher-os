// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const routerMock = vi.hoisted(() => ({
	navigate: vi.fn(),
	search: {} as { returnUrl?: string },
	navigateRenderedProps: null as Record<string, unknown> | null,
}));

const meMock = vi.hoisted(() => ({
	isLoading: false,
	error: null as unknown,
	data: {
		user: { email: "student@example.com" },
		student: {
			id: "stu-1",
			orgId: "org-1",
			entryScore: null,
			onboardingCompletedAt: null as string | null,
		},
	},
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (opts: Record<string, unknown>) => ({
		...opts,
		useSearch: () => routerMock.search,
		useRouteContext: () => ({
			session: { data: { user: { email: "student@example.com" } } },
		}),
	}),
	useNavigate: () => routerMock.navigate,
	Navigate: (props: Record<string, unknown>) => {
		routerMock.navigateRenderedProps = props;
		return (
			<div
				data-testid="navigate-redirect"
				data-to={String(props.to ?? "")}
				data-replace={String(Boolean(props.replace))}
				data-hash={String(props.hash ?? "")}
				data-search={JSON.stringify(props.search ?? null)}
			/>
		);
	},
}));

vi.mock("@/lib/repos/student", () => ({
	useStudentMe: () => meMock,
}));

vi.mock("@/components/onboarding/onboarding-wizard", () => ({
	OnboardingWizard: ({ onCompleted }: { onCompleted: () => void }) => (
		<button type="button" onClick={onCompleted}>
			Complete onboarding
		</button>
	),
}));

import { Route, StudentOnboardingPage } from "./onboarding";

const validateSearch = (
	Route as unknown as {
		validateSearch: (search: Record<string, unknown>) => { returnUrl?: string };
	}
).validateSearch;

describe("StudentOnboardingPage returnUrl preservation", () => {
	beforeEach(() => {
		routerMock.navigate.mockReset();
		routerMock.search = {};
		routerMock.navigateRenderedProps = null;
		meMock.isLoading = false;
		meMock.error = null;
		meMock.data.student.onboardingCompletedAt = null;
	});

	afterEach(() => {
		cleanup();
	});

	it("validates returnUrl search param as string only", () => {
		expect(
			validateSearch({ returnUrl: "/student/classes/c-1/materials/m-1" }),
		).toEqual({ returnUrl: "/student/classes/c-1/materials/m-1" });
		expect(validateSearch({ returnUrl: 123 })).toEqual({
			returnUrl: undefined,
		});
		expect(validateSearch({})).toEqual({ returnUrl: undefined });
	});

	it("redirects already-onboarded student to safe returnUrl including search and hash", () => {
		meMock.data.student.onboardingCompletedAt = "2026-12-01T00:00:00.000Z";
		routerMock.search = {
			returnUrl: "/student/classes/cls-1/materials/mat-1?foo=bar#sec",
		};

		render(<StudentOnboardingPage />);
		expect(routerMock.navigateRenderedProps).toEqual({
			to: "/classes/cls-1/materials/mat-1",
			search: { foo: "bar" },
			hash: "sec",
			replace: true,
		});
	});

	it("falls back to / when returnUrl is external, foreign role, or onboarding self-loop", () => {
		meMock.data.student.onboardingCompletedAt = "2026-12-01T00:00:00.000Z";

		for (const bad of [
			"https://evil.example/student/classes/c/materials/m",
			"/teacher/classes/c-1",
			"/student/onboarding",
			"/student/onboarding?returnUrl=%2Fstudent%2Fonboarding",
		]) {
			routerMock.search = { returnUrl: bad };
			const { unmount } = render(<StudentOnboardingPage />);
			expect(routerMock.navigateRenderedProps, bad).toEqual({
				to: "/",
				replace: true,
			});
			unmount();
		}
	});

	it("navigates to safe returnUrl on wizard completion and falls back to / for unsafe returnUrl", () => {
		routerMock.search = {
			returnUrl: "/student/classes/cls-1/materials/mat-1",
		};
		const { unmount } = render(<StudentOnboardingPage />);
		fireEvent.click(
			screen.getByRole("button", { name: "Complete onboarding" }),
		);
		expect(routerMock.navigate).toHaveBeenCalledWith({
			to: "/classes/cls-1/materials/mat-1",
			replace: true,
		});
		unmount();

		routerMock.navigate.mockReset();
		routerMock.search = { returnUrl: "/student/onboarding" };
		render(<StudentOnboardingPage />);
		fireEvent.click(
			screen.getByRole("button", { name: "Complete onboarding" }),
		);
		expect(routerMock.navigate).toHaveBeenCalledWith({
			to: "/",
			replace: true,
		});
	});
});
