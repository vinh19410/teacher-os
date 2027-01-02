// @vitest-environment jsdom

import { cleanup, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";

const detailQuery = vi.hoisted(() => ({
	isLoading: false,
	error: null as unknown,
	data: undefined as unknown,
	dataUpdatedAt: 0,
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) => ({
		...options,
		useParams: () => ({ classId: "cls-1", date: "2026-11-30" }),
		useRouteContext: () => ({}),
	}),
	Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
	Navigate: () => null,
}));
vi.mock("@/lib/repos/student", async (importOriginal) => ({
	...(await importOriginal<object>()),
	useStudentMe: () => ({
		isLoading: false,
		error: null,
		data: {
			user: { email: "student@test.local" },
			student: { name: "Học viên", onboardingCompletedAt: "2026-01-01" },
		},
	}),
	useStudentSessionDetail: () => detailQuery,
}));
vi.mock("@/components/layout/student-shell", () => ({
	StudentShell: ({ children }: { children?: ReactNode }) => children,
}));
vi.mock("@/components/overview/student-error-view", () => ({
	StudentErrorView: () => <p>error view</p>,
}));
vi.mock("@/components/class/session-detail-view", () => ({
	SessionDetailView: () => <p>session page</p>,
}));

import { Route } from "./$classId_.sessions.$date";

const Page = (Route as unknown as { component: () => ReactNode }).component;

describe("student session page", () => {
	afterEach(cleanup);

	it("keeps the page when a background reload fails", () => {
		detailQuery.data = {};
		detailQuery.error = new TypeError("Failed to fetch");
		render(<Page />);
		expect(screen.getByText("session page")).toBeTruthy();
		expect(screen.queryByText("error view")).toBeNull();
	});

	it("shows the error when nothing was loaded or access is gone", () => {
		detailQuery.data = undefined;
		detailQuery.error = new TypeError("Failed to fetch");
		render(<Page />);
		expect(screen.getByText("error view")).toBeTruthy();
		cleanup();

		detailQuery.data = {};
		detailQuery.error = new HttpError(403, "forbidden");
		render(<Page />);
		expect(screen.getByText("error view")).toBeTruthy();
		expect(screen.queryByText("session page")).toBeNull();
	});
});
