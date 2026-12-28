// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	AdminFeedbackFormListItem,
	AdminFeedbackTargetOrgItem,
} from "@teacher-os/api/feedback-contracts";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { toast } from "sonner";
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

import { FeedbackTestClient } from "./feedback-test-client";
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
	createdByEmail: "admin@test.local",
	updatedByEmail: "admin@test.local",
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

function setSelectValue(el: HTMLSelectElement, val: string) {
	const setter = Object.getOwnPropertyDescriptor(
		HTMLSelectElement.prototype,
		"value",
	)?.set;
	setter?.call(el, val);
	el.dispatchEvent(new Event("change", { bubbles: true }));
}

describe("ManualTriggerModal", () => {
	let container: HTMLDivElement;
	let root: Root;

	beforeEach(() => {
		vi.clearAllMocks();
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
							triggeredByEmail: "admin@test.local",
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
					<FeedbackTestClient>
						<ManualTriggerModal
							open
							preselectedForm={ACTIVE_FORM}
							orgs={ORGS}
							onClose={onClose}
							onSuccess={onSuccess}
						/>
					</FeedbackTestClient>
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
			expect(toast.success).toHaveBeenCalledWith(
				"Đã gửi tới 15 học viên (bỏ qua 3 lượt đang có khảo sát này chờ hoàn thành).",
			);
		});
	});

	it("FE P1-3: tách bộ lọc lớp tab Cá nhân khỏi contextClassId và reset khi chọn 2 học viên khác lớp", async () => {
		const manualPayloads: Array<Record<string, unknown>> = [];
		vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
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
							activeStudentCount: 10,
						},
						{
							id: "cls-2",
							orgId: "org-1",
							orgName: "Cô Mỹ IELTS",
							name: "Giao tiếp K08",
							level: "5.0",
							type: "communication",
							status: "active",
							schedulingMode: "auto",
							sessionsTotal: 12,
							activeStudentCount: 8,
						},
					],
					total: 2,
					page: 1,
					pageSize: 50,
				});
			}
			if (u.includes("/targets/students")) {
				const parsed = new URL(u, "http://localhost");
				const classFilter = parsed.searchParams.get("classId");
				const allStudents = [
					{
						id: "stu-1",
						orgId: "org-1",
						orgName: "Cô Mỹ IELTS",
						name: "Nguyễn Minh Anh",
						email: "minhanh@example.com",
						phone: "0900000001",
						activeClasses: [{ id: "cls-1", name: "IELTS 6.5 K14" }],
					},
					{
						id: "stu-2",
						orgId: "org-1",
						orgName: "Cô Mỹ IELTS",
						name: "Trần Gia Huy",
						email: "giahuy@example.com",
						phone: "0900000002",
						activeClasses: [{ id: "cls-2", name: "Giao tiếp K08" }],
					},
				];
				const items = classFilter
					? allStudents.filter((s) =>
							s.activeClasses.some((c) => c.id === classFilter),
						)
					: allStudents;
				return jsonResponse(200, {
					items,
					total: items.length,
					page: 1,
					pageSize: 50,
				});
			}
			if (u.includes("/triggers/manual") && init?.method === "POST") {
				const body = JSON.parse(String(init.body)) as Record<string, unknown>;
				manualPayloads.push(body);
				if (body.dryRun) {
					const studentIds = Array.isArray(body.studentIds)
						? body.studentIds
						: [];
					return jsonResponse(200, {
						preview: {
							targetedCount: studentIds.length,
							uniqueStudentCount: studentIds.length,
							netNewCount: studentIds.length,
							skippedExistingCount: 0,
						},
					});
				}
				return jsonResponse(201, {
					batch: {
						id: "batch-2",
						formId: "form-1",
						formTitle: ACTIVE_FORM.title,
						orgId: "org-1",
						orgName: "Cô Mỹ IELTS",
						targetType: "students",
						classId: body.classId ?? null,
						className: null,
						targetClassIds: [],
						targetClasses: [],
						note: "",
						targetedCount: 2,
						createdCount: 2,
						skippedExistingCount: 0,
						pendingCount: 2,
						submittedCount: 0,
						dismissedCount: 0,
						cancelledCount: 0,
						totalDispatches: 2,
						triggeredByEmail: "admin@test.local",
						createdAt: "2026-12-18T00:00:00.000Z",
					},
				});
			}
			return jsonResponse(200, {});
		});

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<FeedbackTestClient>
						<ManualTriggerModal
							open
							preselectedForm={ACTIVE_FORM}
							orgs={ORGS}
							onClose={vi.fn()}
						/>
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		});

		// Chuyển sang tab Cá nhân
		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-tab-student"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="manual-trigger-student-class-filter"]',
				),
			).not.toBeNull();
		});

		// Lọc theo cls-1 và chọn stu-1 -> dryRun PHẢI gửi classId: null
		act(() => {
			setSelectValue(
				container.querySelector(
					'[data-testid="manual-trigger-student-class-filter"]',
				) as HTMLSelectElement,
				"cls-1",
			);
		});

		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="manual-trigger-student-item-stu-1"]',
				),
			).not.toBeNull();
			expect(
				container.querySelector(
					'[data-testid="manual-trigger-student-item-stu-2"]',
				),
			).toBeNull();
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-student-item-stu-1"] input[type="checkbox"]',
				) as HTMLInputElement
			).click();
		});

		await waitUntil(() => {
			const dryRuns = manualPayloads.filter((p) => p.dryRun === true);
			expect(dryRuns.length).toBeGreaterThanOrEqual(1);
			expect(dryRuns[dryRuns.length - 1]).toMatchObject({
				targetType: "students",
				studentIds: ["stu-1"],
				classId: null,
			});
		});

		// Chọn ngữ cảnh lớp học chung là cls-1 -> dryRun gửi classId: "cls-1"
		const contextSelect = container.querySelector(
			'[data-testid="manual-trigger-context-class-select"]',
		) as HTMLSelectElement;
		expect(contextSelect.disabled).toBe(false);
		act(() => {
			setSelectValue(contextSelect, "cls-1");
		});

		await waitUntil(() => {
			const dryRuns = manualPayloads.filter((p) => p.dryRun === true);
			expect(dryRuns[dryRuns.length - 1]).toMatchObject({
				targetType: "students",
				studentIds: ["stu-1"],
				classId: "cls-1",
			});
		});

		// Đổi bộ lọc sang cls-2 và chọn thêm stu-2 -> không còn lớp chung -> tự reset contextClassId về "" & gửi classId: null
		act(() => {
			setSelectValue(
				container.querySelector(
					'[data-testid="manual-trigger-student-class-filter"]',
				) as HTMLSelectElement,
				"cls-2",
			);
		});

		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="manual-trigger-student-item-stu-2"]',
				),
			).not.toBeNull();
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-student-item-stu-2"] input[type="checkbox"]',
				) as HTMLInputElement
			).click();
		});

		await waitUntil(() => {
			const ctxEl = container.querySelector(
				'[data-testid="manual-trigger-context-class-select"]',
			) as HTMLSelectElement;
			expect(ctxEl.value).toBe("");
			expect(ctxEl.disabled).toBe(true);
			const dryRuns = manualPayloads.filter((p) => p.dryRun === true);
			expect(dryRuns[dryRuns.length - 1]).toMatchObject({
				targetType: "students",
				studentIds: ["stu-1", "stu-2"],
				classId: null,
			});
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-submit-btn"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			const sends = manualPayloads.filter((p) => p.dryRun === false);
			expect(sends).toHaveLength(1);
			expect(sends[0]).toMatchObject({
				targetType: "students",
				studentIds: ["stu-1", "stu-2"],
				classId: null,
			});
			expect(toast.success).toHaveBeenCalledWith(
				"Đã gửi khảo sát cho 2 lượt học viên. Popup sẽ hiện ở lần đăng nhập kế tiếp.",
			);
		});
	});

	it("FE P2-1 & FE P1-6: toast rõ khi 0 lượt mới (bị trùng pending toàn bộ) và giữ focus trap khi Shift+Tab", async () => {
		vi.spyOn(globalThis, "fetch").mockImplementation(async (url, init) => {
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
							activeStudentCount: 5,
						},
					],
					total: 1,
					page: 1,
					pageSize: 50,
				});
			}
			if (u.includes("/triggers/manual") && init?.method === "POST") {
				const body = JSON.parse(String(init.body)) as { dryRun?: boolean };
				if (body.dryRun) {
					return jsonResponse(200, {
						preview: {
							targetedCount: 5,
							uniqueStudentCount: 5,
							netNewCount: 0,
							skippedExistingCount: 5,
						},
					});
				}
				return jsonResponse(201, {
					batch: {
						id: "batch-3",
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
						targetedCount: 5,
						createdCount: 0,
						skippedExistingCount: 5,
						pendingCount: 0,
						submittedCount: 0,
						dismissedCount: 0,
						cancelledCount: 0,
						totalDispatches: 5,
						triggeredByEmail: "admin@test.local",
						createdAt: "2026-12-18T00:00:00.000Z",
					},
				});
			}
			return jsonResponse(200, {});
		});

		const qc = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		act(() => {
			root.render(
				<QueryClientProvider client={qc}>
					<FeedbackTestClient>
						<ManualTriggerModal
							open
							preselectedForm={ACTIVE_FORM}
							orgs={ORGS}
							onClose={vi.fn()}
						/>
					</FeedbackTestClient>
				</QueryClientProvider>,
			);
		});

		await waitUntil(() => {
			expect(
				container.querySelector(
					'[data-testid="manual-trigger-class-item-cls-1"]',
				),
			).not.toBeNull();
		});

		// Kiểm tra FE P1-6: Shift+Tab ngay khi mở modal không thoát ra khỏi dialog
		const modal = container.querySelector(
			'[data-testid="manual-trigger-modal"]',
		) as HTMLElement;
		expect(document.activeElement).toBe(modal);
		act(() => {
			document.dispatchEvent(
				new KeyboardEvent("keydown", {
					key: "Tab",
					shiftKey: true,
					bubbles: true,
					cancelable: true,
				}),
			);
		});
		expect(modal.contains(document.activeElement)).toBe(true);
		expect(document.activeElement?.textContent).toBe("Hủy");

		// Chọn lớp và gửi -> createdCount: 0, skippedExistingCount: 5 -> toast.info
		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-class-item-cls-1"] input[type="checkbox"]',
				) as HTMLInputElement
			).click();
		});

		await waitUntil(() => {
			const submitBtn = container.querySelector(
				'[data-testid="manual-trigger-submit-btn"]',
			) as HTMLButtonElement;
			expect(submitBtn.disabled).toBe(false);
		});

		act(() => {
			(
				container.querySelector(
					'[data-testid="manual-trigger-submit-btn"]',
				) as HTMLButtonElement
			).click();
		});

		await waitUntil(() => {
			expect(toast.info).toHaveBeenCalledWith(
				"0 lượt gửi mới — toàn bộ học viên đã chọn đang có khảo sát này chờ hoàn thành.",
			);
			expect(toast.success).not.toHaveBeenCalled();
		});
	});
});
