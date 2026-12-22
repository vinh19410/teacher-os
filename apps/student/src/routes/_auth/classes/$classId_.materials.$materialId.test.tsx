// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	ACCOUNT_ERROR_CODES,
	STUDENT_ERROR_CODES,
} from "@teacher-os/api/contracts";
import type { StudentClassMaterialView } from "@teacher-os/api/material-contracts";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "@/lib/query-client";

const routerMock = vi.hoisted(() => ({
	params: { classId: "cls-1", materialId: "mat-1" },
	navigateProps: null as Record<string, unknown> | null,
}));

const hooksMock = vi.hoisted(() => ({
	meQuery: {
		isLoading: false,
		error: null as unknown,
		data: {
			user: { email: "student@example.com" },
			student: {
				id: "stu-1",
				name: "Học viên Mẫu",
				orgId: "org-1",
				onboardingCompletedAt: "2026-12-01T00:00:00.000Z" as string | null,
			},
		} as {
			user: { email: string };
			student: {
				id: string;
				name: string;
				orgId: string;
				onboardingCompletedAt: string | null;
			};
		} | null,
	},
	detailCalls: [] as Array<{ classId: string; enabled: boolean }>,
	materialsCalls: [] as Array<{ classId: string; enabled: boolean }>,
	detailRefetch: vi.fn(),
	materialsRefetch: vi.fn(),
	detailQuery: {
		isLoading: false,
		isError: false,
		isFetching: false,
		error: null as unknown,
		data: {
			class: { id: "cls-1", name: "IELTS 6.5 — K12", status: "active" },
			lessons: [],
			assignments: [],
			syllabus: [],
		} as unknown,
	},
	materialsQuery: {
		isLoading: false,
		isError: false,
		isFetching: false,
		error: null as unknown,
		data: [
			{
				id: "mat-1",
				title: "Đề cương khóa học",
				description: "Mô tả mẫu",
				kind: "link",
				url: "https://dictionary.example.invalid/doc",
				mimeType: null,
				sizeBytes: null,
				originalName: null,
				position: 0,
				pinned: false,
			},
		] as StudentClassMaterialView[] | undefined,
	},
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (opts: Record<string, unknown>) => ({
		...opts,
		useParams: () => routerMock.params,
		useRouteContext: () => ({
			session: { data: { user: { email: "student@example.com" } } },
		}),
	}),
	Navigate: (props: Record<string, unknown>) => {
		routerMock.navigateProps = props;
		return (
			<div
				data-testid="navigate-redirect"
				data-to={String(props.to ?? "")}
				data-search={JSON.stringify(props.search ?? null)}
			/>
		);
	},
	Link: ({
		children,
		to,
		params,
		search,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string>;
	}) => {
		let href = String(to);
		if (params) {
			for (const [k, v] of Object.entries(params)) {
				href = href.replace(`$${k}`, encodeURIComponent(v));
			}
		}
		if (search) {
			href = `${href}?${new URLSearchParams(search).toString()}`;
		}
		return (
			<a href={href} {...props}>
				{children}
			</a>
		);
	},
}));

vi.mock("@/components/layout/student-shell", () => ({
	StudentShell: ({ children }: { children: ReactNode }) => (
		<div data-testid="student-shell">{children}</div>
	),
}));

vi.mock("@/components/loader", () => ({
	default: () => <div data-testid="page-loader">Loading…</div>,
}));

vi.mock("@/components/overview/student-error-view", () => ({
	StudentErrorView: ({ code }: { code?: string }) => (
		<div data-testid="student-error-view">{code ?? "UNKNOWN"}</div>
	),
}));

vi.mock("@/lib/repos/student", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/student")>();
	return {
		...actual,
		useStudentMe: () => hooksMock.meQuery,
		useStudentClassDetail: (classId: string, enabled = true) => {
			hooksMock.detailCalls.push({ classId, enabled });
			return { ...hooksMock.detailQuery, refetch: hooksMock.detailRefetch };
		},
		useClassMaterials: (classId: string, enabled = true) => {
			hooksMock.materialsCalls.push({ classId, enabled });
			return {
				...hooksMock.materialsQuery,
				refetch: hooksMock.materialsRefetch,
			};
		},
	};
});

import { StudentSharedMaterialPage } from "./$classId_.materials.$materialId";

function renderRoute() {
	const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
	return render(
		<QueryClientProvider client={qc}>
			<StudentSharedMaterialPage />
		</QueryClientProvider>,
	);
}

describe("$classId_.materials.$materialId route", () => {
	beforeEach(() => {
		routerMock.params = { classId: "cls-1", materialId: "mat-1" };
		routerMock.navigateProps = null;
		hooksMock.detailCalls = [];
		hooksMock.materialsCalls = [];
		hooksMock.detailRefetch.mockReset();
		hooksMock.materialsRefetch.mockReset();
		hooksMock.meQuery = {
			isLoading: false,
			error: null,
			data: {
				user: { email: "student@example.com" },
				student: {
					id: "stu-1",
					name: "Học viên Mẫu",
					orgId: "org-1",
					onboardingCompletedAt: "2026-12-01T00:00:00.000Z",
				},
			},
		};
		hooksMock.detailQuery = {
			isLoading: false,
			isError: false,
			isFetching: false,
			error: null,
			data: {
				class: { id: "cls-1", name: "IELTS 6.5 — K12", status: "active" },
				lessons: [],
				assignments: [],
				syllabus: [],
			},
		};
		hooksMock.materialsQuery = {
			isLoading: false,
			isError: false,
			isFetching: false,
			error: null,
			data: [
				{
					id: "mat-1",
					title: "Đề cương khóa học",
					description: "Mô tả mẫu",
					kind: "link",
					url: "https://dictionary.example.invalid/doc",
					mimeType: null,
					sizeBytes: null,
					originalName: null,
					position: 0,
					pinned: false,
				},
			],
		};
	});

	afterEach(() => {
		cleanup();
	});

	it("disables both API hooks and renders ClassNotFound inside StudentShell when IDs are invalid", () => {
		routerMock.params = { classId: "../bad", materialId: "mat-1" };
		renderRoute();
		expect(hooksMock.detailCalls[0]).toEqual({ classId: "", enabled: false });
		expect(hooksMock.materialsCalls[0]).toEqual({
			classId: "",
			enabled: false,
		});
		expect(screen.getByTestId("student-shell")).toBeTruthy();
		expect(
			screen.getByRole("heading", { name: "Không tìm thấy lớp" }),
		).toBeTruthy();
	});

	it("shows loading card inside StudentShell after me resolves", () => {
		hooksMock.materialsQuery.isLoading = true;
		renderRoute();
		expect(screen.getByTestId("student-shell")).toBeTruthy();
		expect(screen.getByTestId("student-shared-material-loading")).toBeTruthy();
	});

	it("redirects non-onboarded student to /onboarding preserving canonical returnUrl", () => {
		if (hooksMock.meQuery.data) {
			hooksMock.meQuery.data.student.onboardingCompletedAt = null;
		}
		renderRoute();
		expect(routerMock.navigateProps).toEqual({
			to: "/onboarding",
			search: { returnUrl: "/student/classes/cls-1/materials/mat-1" },
			replace: true,
		});
	});

	it("splits 404 branches accurately: class/materials 404 -> ClassNotFound; 200 missing item -> StudentSharedMaterialNotFound", () => {
		hooksMock.detailQuery.error = new HttpError(404, "Not found");
		hooksMock.detailQuery.isError = true;
		const { unmount } = renderRoute();
		expect(
			screen.getByRole("heading", { name: "Không tìm thấy lớp" }),
		).toBeTruthy();
		unmount();

		hooksMock.detailQuery.error = null;
		hooksMock.detailQuery.isError = false;
		hooksMock.materialsQuery.error = new HttpError(404, "Not found");
		hooksMock.materialsQuery.isError = true;
		const r2 = renderRoute();
		expect(
			screen.getByRole("heading", { name: "Không tìm thấy lớp" }),
		).toBeTruthy();
		r2.unmount();

		hooksMock.materialsQuery.error = null;
		hooksMock.materialsQuery.isError = false;
		hooksMock.materialsQuery.data = [];
		renderRoute();
		expect(
			screen.getByTestId("student-shared-material-not-found"),
		).toBeTruthy();
		expect(
			screen.getByRole("heading", { name: "Không tìm thấy tài liệu" }),
		).toBeTruthy();
		expect(
			screen
				.getByTestId("student-shared-material-view-all-link")
				.getAttribute("href"),
		).toBe("/classes/cls-1?tab=materials");
	});

	it("renders retryable error view on 503/500 and refetches both queries on click", () => {
		hooksMock.materialsQuery.error = new HttpError(503, "Unavailable");
		hooksMock.materialsQuery.isError = true;
		renderRoute();
		expect(screen.getByTestId("student-shared-material-error")).toBeTruthy();
		fireEvent.click(screen.getByTestId("student-shared-material-retry-button"));
		expect(hooksMock.detailRefetch).toHaveBeenCalledTimes(1);
		expect(hooksMock.materialsRefetch).toHaveBeenCalledTimes(1);
	});

	it("handles TEACHER_ON_STUDENT_PORTAL, NOT_LINKED, and EMAIL_UNVERIFIED consistently", () => {
		hooksMock.meQuery.error = new HttpError(403, "Forbidden", {
			code: ACCOUNT_ERROR_CODES.TEACHER_ON_STUDENT_PORTAL,
		});
		const r1 = renderRoute();
		expect(screen.getByTestId("page-loader")).toBeTruthy();
		r1.unmount();

		hooksMock.meQuery.error = new HttpError(403, "Forbidden", {
			code: STUDENT_ERROR_CODES.NOT_LINKED,
		});
		const r2 = renderRoute();
		expect(screen.getByTestId("student-shell")).toBeTruthy();
		expect(screen.getByTestId("student-error-view").textContent).toBe(
			STUDENT_ERROR_CODES.NOT_LINKED,
		);
		r2.unmount();

		hooksMock.meQuery.error = new HttpError(403, "Forbidden", {
			code: STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
		});
		renderRoute();
		expect(screen.queryByTestId("student-shell")).toBeNull();
		expect(screen.getByTestId("student-error-view").textContent).toBe(
			STUDENT_ERROR_CODES.EMAIL_UNVERIFIED,
		);
	});

	it("renders StudentSharedMaterialView when class and material are found", () => {
		renderRoute();
		expect(screen.getByTestId("student-shared-material-view")).toBeTruthy();
		expect(
			screen.getByTestId("student-shared-material-title").textContent,
		).toBe("Đề cương khóa học");
	});
});
