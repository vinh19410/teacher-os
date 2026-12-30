// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AdminFeedbackFormDetail,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
	},
}));

import { AutoTriggerRuleDialog } from "./auto-trigger-rule-dialog";
import { FeedbackTestClient } from "./feedback-test-client";

const FORM: AdminFeedbackFormDetail = {
	id: "form-1",
	orgId: null,
	orgName: null,
	title: "Khảo sát sau buổi học",
	description: "",
	status: "active",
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
	questions: [],
};

const ORGS: AdminFeedbackTargetOrgItem[] = [
	{
		id: "org-1",
		name: "Cô Mỹ IELTS",
		activeClassCount: 2,
		activeStudentCount: 30,
	},
	{
		id: "org-2",
		name: "English Hub",
		activeClassCount: 1,
		activeStudentCount: 15,
	},
];

function jsonResponse(status: number, body: unknown): Response {
	return {
		ok: status >= 200 && status < 300,
		status,
		json: () => Promise.resolve(body),
	} as Response;
}

function setInputValue(el: HTMLInputElement, val: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLInputElement.prototype,
		"value",
	)?.set;
	setter?.call(el, val);
	el.dispatchEvent(new Event("input", { bubbles: true }));
	el.dispatchEvent(new Event("change", { bubbles: true }));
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

describe("AutoTriggerRuleDialog", () => {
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

	it("hỗ trợ chip nhiều mốc buổi học, gợi ý nhanh, ghi chú auto vs manual và gọi POST /rules/batch", async () => {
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
						],
						total: 1,
						page: 1,
						pageSize: 50,
					});
				}
				if (u.includes("/rules/batch") && init?.method === "POST") {
					return jsonResponse(201, {
						rules: [],
						createdCount: 3,
						skippedDuplicateCount: 0,
					});
				}
				return jsonResponse(200, {});
			});

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const onClose = vi.fn();

		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<FeedbackTestClient>
						<AutoTriggerRuleDialog
							open
							form={FORM}
							editingRule={null}
							existingRules={[]}
							orgs={ORGS}
							onClose={onClose}
						/>
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		});

		// Kiểm tra ghi chú lớp auto vs manual tại lựa chọn Cuối khóa
		expect(
			container.querySelector(
				'[data-testid="feedback-rule-trigger-course-end"]',
			)?.textContent,
		).toContain("auto");
		expect(
			container.querySelector(
				'[data-testid="feedback-rule-trigger-course-end"]',
			)?.textContent,
		).toContain("manual");

		// Nhập "3, 20" rồi bấm Thêm mốc
		const milestoneInput = container.querySelector(
			'[data-testid="feedback-rule-milestone-input"]',
		) as HTMLInputElement;
		act(() => {
			setInputValue(milestoneInput, "3, 20");
		});
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-rule-milestone-add-btn"]',
				) as HTMLButtonElement
			).click();
		});

		expect(
			container.querySelector('[data-testid="feedback-rule-milestone-chip-3"]'),
		).not.toBeNull();
		expect(
			container.querySelector(
				'[data-testid="feedback-rule-milestone-chip-20"]',
			),
		).not.toBeNull();

		// Bấm gợi ý nhanh + Buổi 10 rồi xóa chip 10
		const quickBtn = Array.from(container.querySelectorAll("button")).find(
			(b) => b.textContent?.trim() === "+ Buổi 10",
		);
		act(() => {
			quickBtn?.click();
		});
		expect(
			container.querySelector(
				'[data-testid="feedback-rule-milestone-chip-10"]',
			),
		).not.toBeNull();

		act(() => {
			(
				container.querySelector(
					'button[aria-label="Xóa mốc buổi 10"]',
				) as HTMLButtonElement
			).click();
		});
		expect(
			container.querySelector(
				'[data-testid="feedback-rule-milestone-chip-10"]',
			),
		).toBeNull();

		// Chọn phạm vi Theo lớp cụ thể và chọn lớp có orgName
		act(() => {
			const radio = container.querySelector(
				'[data-testid="feedback-rule-scope-specific_classes"] input[type="radio"]',
			) as HTMLInputElement;
			radio.click();
		});

		await waitUntil(() => {
			const clsRow = container.querySelector(
				'[data-testid="feedback-rule-class-item-cls-1"]',
			);
			expect(clsRow?.textContent).toContain("Cô Mỹ IELTS");
		});

		act(() => {
			const clsInput = container.querySelector(
				'[data-testid="feedback-rule-class-item-cls-1"] input[type="checkbox"]',
			) as HTMLInputElement;
			clsInput.click();
		});

		expect(
			container.querySelector('[data-testid="feedback-rule-summary"]')
				?.textContent,
		).toContain("sau buổi học thứ 3, 20");

		// Submit -> POST /rules/batch
		act(() => {
			(
				container.querySelector(
					'[data-testid="feedback-rule-submit-btn"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			const batchCall = fetchSpy.mock.calls.find(([u]) =>
				String(u).includes("/rules/batch"),
			);
			expect(batchCall).toBeDefined();
			const payload = JSON.parse(String(batchCall?.[1]?.body));
			expect(payload).toMatchObject({
				triggerType: "session_milestone",
				milestoneSessionNumbers: [3, 20],
				scopeType: "specific_classes",
				classIds: ["cls-1"],
				enabled: true,
			});
			expect(onClose).toHaveBeenCalledTimes(1);
		});
	});
});
