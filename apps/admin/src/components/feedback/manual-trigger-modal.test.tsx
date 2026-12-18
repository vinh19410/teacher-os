// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AdminFeedbackFormListItem,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		...props
	}: {
		children?: React.ReactNode;
		to: string;
	}) => (
		<a href={to} {...props}>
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

import { ManualTriggerModal } from "./manual-trigger-modal";

const ACTIVE_FORM: AdminFeedbackFormListItem = {
	id: "form-1",
	orgId: null,
	orgName: null,
	title: "Khảo sát chất lượng lớp học",
	description: "",
	status: "active",
	allowSkip: true,
	version: 1,
	questionCount: 3,
	activeRuleCount: 0,
	pendingDispatchCount: 0,
	submittedCount: 0,
	dismissedCount: 0,
	cancelledCount: 0,
	totalDispatches: 0,
	responseCount: 0,
	responseRate: 0,
	createdByEmail: "admin@msmy.io.vn",
	updatedByEmail: "admin@msmy.io.vn",
	createdAt: "2026-12-18T00:00:00.000Z",
	updatedAt: "2026-12-18T00:00:00.000Z",
};

const ORGS: AdminFeedbackTargetOrgItem[] = [
	{
		id: "org-1",
		name: "Cô Mỹ IELTS",
		activeClassCount: 2,
		activeStudentCount: 18,
	},
	{
		id: "org-2",
		name: "English Hub",
		activeClassCount: 1,
		activeStudentCount: 10,
	},
];

function jsonResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body),
	} as Response;
}

async function waitUntil(fn: () => void) {
	const deadline = Date.now() + 2000;
	let lastErr: unknown;
	while (Date.now() < deadline) {
		await act(async () => {
			await new Promise((r) => setTimeout(r, 15));
		});
		try {
			fn();
			return;
		} catch (err) {
			lastErr = err;
		}
	}
	throw lastErr;
}

describe("ManualTriggerModal", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		container = document.createElement("div");
		document.body.appendChild(container);
		root = createRoot(container);
	});

	afterEach(() => {
		act(() => root.unmount());
		container.remove();
		vi.restoreAllMocks();
	});

	it("chạy dryRun khi chọn lớp, hiển thị orgName & cảnh báo trùng pending, sau đó gửi dryRun: false", async () => {
		const fetchSpy = vi
			.spyOn(globalThis, "fetch")
			.mockImplementation(async (url, init) => {
				const u = String(url);
				if (u.includes("/targets/classes")) {
					return jsonResponse(200, {
						items: [
							{
								id: "cls-1",
								orgId: "org-1",
								orgName: "Cô Mỹ IELTS",
								name: "IELTS 6.5 K14",
								level: "6.5",
								type: "ielts",
								status: "active",
								schedulingMode: "auto",
								sessionsTotal: 20,
								activeStudentCount: 18,
							},
							{
								id: "cls-empty",
								orgId: "org-2",
								orgName: "English Hub",
								name: "Lớp mới chưa xếp HV",
								level: "5.0",
								type: "communication",
								status: "active",
								schedulingMode: "auto",
								sessionsTotal: 10,
								activeStudentCount: 0,
							},
						],
						total: 2,
						page: 1,
						pageSize: 50,
					});
				}
				if (u.includes("/targets/students")) {
					return jsonResponse(200, {
						items: [
							{
								id: "stu-1",
								orgId: "org-1",
								orgName: "Cô Mỹ IELTS",
								name: "Nguyễn Minh Anh",
								email: "minhanh@example.com",
								phone: "0900000001",
								activeClasses: [{ id: "cls-1", name: "IELTS 6.5 K14" }],
							},
						],
						total: 1,
						page: 1,
						pageSize: 50,
					});
				}
				if (u.includes("/triggers/manual") && init?.method === "POST") {
					const body = JSON.parse(String(init.body));
					if (body.dryRun) {
						return jsonResponse(200, {
							preview: {
								targetedCount: 18,
								uniqueStudentCount: 18,
								netNewCount: 15,
								skippedExistingCount: 3,
							},
						});
					}
					return jsonResponse(201, {
						batch: {
							id: "batch-1",
							formId: "form-1",
							formTitle: ACTIVE_FORM.title,
							orgId: "org-1",
							orgName: "Cô Mỹ IELTS",
							targetType: "class",
							classId: "cls-1",
							className: "IELTS 6.5 K14",
							targetClassIds: ["cls-1"],
							targetClasses: [
								{ id: "cls-1", name: "IELTS 6.5 K14", orgName: "Cô Mỹ IELTS" },
							],
							note: "",
							targetedCount: 18,
							createdCount: 15,
							skippedExistingCount: 3,
							pendingCount: 15,
							submittedCount: 0,
							dismissedCount: 0,
							cancelledCount: 0,
							totalDispatches: 18,
							triggeredByEmail: "admin@msmy.io.vn",
							createdAt: "2026-12-18T00:00:00.000Z",
						},
					});
				}
				return jsonResponse(200, {});
			});

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const onSuccess = vi.fn();
		const onClose = vi.fn();

		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<ManualTriggerModal
						open
						preselectedForm={ACTIVE_FORM}
						orgs={ORGS}
						onClose={onClose}
						onSuccess={onSuccess}
					/>
				</QueryClientProvider>,
			);
		});

		await waitUntil(() => {
			const cls1 = container.querySelector(
				'[data-testid="manual-trigger-class-item-cls-1"]',
			);
			expect(cls1?.textContent).toContain("Cô Mỹ IELTS");
			const emptyCls = container.querySelector(
				'[data-testid="manual-trigger-class-item-cls-empty"]',
			);
			expect(emptyCls?.textContent).toContain("Chưa có học viên");
			expect(
				(emptyCls?.querySelector('input[type="checkbox"]') as HTMLInputElement)
					?.disabled,
			).toBe(true);
		});

		// Chọn lớp cls-1 -> dryRun trả skippedExistingCount: 3
		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-class-item-cls-1"] input[type="checkbox"]',
				) as HTMLInputElement
			).click();
		});

		await waitUntil(() => {
			const warn = container.querySelector(
				'[data-testid="manual-trigger-duplicate-warning"]',
			);
			expect(warn?.textContent).toContain("3 học viên hiện đã có popup chờ");
			expect(warn?.textContent).toContain("15 học viên sẽ nhận lượt mới");
		});

		// Chuyển qua tab Cá nhân kiểm tra hiển thị orgName rồi quay lại tab Cả lớp
		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-tab-student"]',
				) as HTMLButtonElement
			).click();
		});
		await waitUntil(() => {
			const stu = container.querySelector(
				'[data-testid="manual-trigger-student-item-stu-1"]',
			);
			expect(stu?.textContent).toContain("Nguyễn Minh Anh");
			expect(stu?.textContent).toContain("Cô Mỹ IELTS");
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-tab-class"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			const btn = container.querySelector(
				'[data-testid="manual-trigger-submit-btn"]',
			) as HTMLButtonElement;
			expect(btn.disabled).toBe(false);
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-submit-btn"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			const sendCalls = fetchSpy.mock.calls.filter(([u, i]) => {
				if (!String(u).includes("/triggers/manual") || i?.method !== "POST") {
					return false;
				}
				return JSON.parse(String(i.body)).dryRun === false;
			});
			expect(sendCalls).toHaveLength(1);
			expect(onSuccess).toHaveBeenCalledTimes(1);
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});
});
