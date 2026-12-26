// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type { AdminFeedbackFormDetail } from "@teacher-os/api/feedback-contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

const routerState = vi.hoisted(() => ({
	navigate: vi.fn(),
	blockerOpts: null as {
		shouldBlockFn: (args: {
			current: { pathname: string };
			next: { pathname: string };
			action?: string;
		}) => boolean | Promise<boolean>;
		enableBeforeUnload?: () => boolean;
	} | null,
}));

vi.mock("@tanstack/react-router", () => ({
	useParams: () => ({ formId: "form-1" }),
	useSearch: () => ({ tab: "builder" }),
	useNavigate: () => routerState.navigate,
	useBlocker: (opts: typeof routerState.blockerOpts) => {
		routerState.blockerOpts = opts;
		return {
			status: "idle",
			proceed: vi.fn(),
			reset: vi.fn(),
		};
	},
	Link: ({
		children,
		className,
		to,
	}: {
		children?: ReactNode;
		className?: string;
		to?: string;
	}) => (
		<a href={to ?? "#"} className={className}>
			{children}
		</a>
	),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
	},
}));

const FORM_DETAIL: AdminFeedbackFormDetail = {
	id: "form-1",
	orgId: null,
	orgName: null,
	title: "Khảo sát cuối buổi 3",
	description: "Đánh giá nhanh",
	status: "draft",
	allowSkip: true,
	version: 1,
	questionCount: 1,
	activeRuleCount: 0,
	pendingDispatchCount: 0,
	submittedCount: 0,
	dismissedCount: 0,
	cancelledCount: 0,
	totalDispatches: 0,
	responseCount: 0,
	responseRate: 0,
	createdByEmail: "admin@test.local",
	updatedByEmail: "admin@test.local",
	createdAt: "2026-12-18T00:00:00.000Z",
	updatedAt: "2026-12-18T00:00:00.000Z",
	questions: [
		{
			id: "q-1",
			position: 0,
			type: "textarea",
			label: "Cảm nhận của bạn?",
			description: "",
			required: true,
			placeholder: "Nhập góp ý…",
			maxLength: 500,
		},
	],
};

vi.mock("@teacher-os/ui/components/feedback/feedback-api", () => ({
	useAdminFeedbackFormDetail: () => ({
		isLoading: false,
		isError: false,
		data: { form: FORM_DETAIL, rules: [] },
		refetch: vi.fn(),
	}),
	useAdminFeedbackTargetOrgs: () => ({
		data: { items: [] },
	}),
	useAdminFeedbackBatches: () => ({
		data: { total: 0, items: [] },
	}),
	useUpdateAdminFeedbackFormMutation: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	usePatchAdminFeedbackFormStatusMutation: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	useDuplicateAdminFeedbackFormMutation: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	useAdminFeedbackActiveForms: () => ({
		isLoading: false,
		data: { items: [] },
	}),
	useAdminFeedbackTargetClasses: () => ({
		isLoading: false,
		data: { items: [], total: 0, page: 1, pageSize: 50 },
	}),
	useAdminFeedbackTargetStudents: () => ({
		isLoading: false,
		data: { items: [], total: 0, page: 1, pageSize: 50 },
	}),
	useExecuteAdminFeedbackManualTriggerMutation: () => ({
		mutateAsync: vi.fn(),
		isPending: false,
	}),
	previewAdminFeedbackManualTrigger: vi.fn(),
}));

import { FeedbackDetailPage } from "./feedback-detail-page";
import { FeedbackTestClient } from "./feedback-test-client";

function setInputValue(el: HTMLInputElement, val: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	setter?.call(el, val);
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("FeedbackDetailPage useBlocker (FE P1-4)", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		routerState.navigate.mockReset();
		routerState.blockerOpts = null;
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
	});

	it("không chặn chuyển tab/đổi URL search cùng pathname khi form đang dirty, nhưng vẫn chặn rời sang route khác", () => {
		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});

		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<FeedbackTestClient>
						<FeedbackDetailPage />
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		});

		expect(routerState.blockerOpts).not.toBeNull();
		expect(
			routerState.blockerOpts?.shouldBlockFn({
				current: { pathname: "/feedback/form-1" },
				next: { pathname: "/feedback" },
			}),
		).toBe(false);

		// Chỉnh tiêu đề để bật trạng thái isDirty
		const titleInput = container.querySelector(
			'[data-testid="feedback-title-input"]',
		) as HTMLInputElement;
		expect(titleInput).not.toBeNull();
		act(() => {
			setInputValue(titleInput, "Khảo sát cuối buổi 3 (đã sửa)");
		});
		expect(container.textContent).toContain("Có thay đổi chưa lưu");

		// Chuyển tab (?tab=rules|triggers|results) hoặc đổi filter cùng pathname -> KHÔNG chặn
		expect(
			routerState.blockerOpts?.shouldBlockFn({
				current: { pathname: "/feedback/form-1" },
				next: { pathname: "/feedback/form-1" },
				action: "REPLACE",
			}),
		).toBe(false);

		// Rời sang danh sách hoặc form khác -> PHẢI chặn
		expect(
			routerState.blockerOpts?.shouldBlockFn({
				current: { pathname: "/feedback/form-1" },
				next: { pathname: "/feedback" },
				action: "PUSH",
			}),
		).toBe(true);
		expect(
			routerState.blockerOpts?.shouldBlockFn({
				current: { pathname: "/feedback/form-1" },
				next: { pathname: "/feedback/form-2" },
				action: "PUSH",
			}),
		).toBe(true);
	});
});
