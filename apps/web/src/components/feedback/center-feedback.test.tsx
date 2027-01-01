// @vitest-environment jsdom
import type { CenterPlatformFormItem } from "@teacher-os/api/center-feedback-contracts";
import type {
	AdminFeedbackFormDetail,
	AdminFeedbackFormListItem,
	AdminFeedbackManualDryRunPreview,
	AdminFeedbackTargetClassItem,
} from "@teacher-os/api/feedback-contracts";
import { FeedbackClientContext } from "@teacher-os/ui/components/feedback/feedback-client";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { centerFeedbackClient } from "@/lib/repos/center-feedback";
import {
	type KernelReply,
	type KernelRequest,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () => ({
	...(await import("@/test/router-mock")).routerMock(),
	useBlocker: () => ({ status: "idle" }),
}));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast }));

import { Route as FormRoute } from "@/routes/_auth/feedback/$formId";
import { Route as ListRoute } from "@/routes/_auth/feedback/index";
import { Route as NewRoute } from "@/routes/_auth/feedback/new";
import { Route as PlatformRoute } from "@/routes/_auth/feedback/platform-forms/$formId";

const page = (route: unknown) =>
	(route as { component: () => React.ReactNode }).component;

const listItem: AdminFeedbackFormListItem = {
	id: "f-1",
	orgId: "org-1",
	orgName: "Trung tâm",
	title: "Sau buổi 3",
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
	createdByEmail: "owner@test.local",
	updatedByEmail: "owner@test.local",
	createdAt: "2026-12-18T00:00:00.000Z",
	updatedAt: "2026-12-18T00:00:00.000Z",
};
const detail: AdminFeedbackFormDetail = {
	...listItem,
	questions: [
		{
			id: "q-1",
			position: 0,
			type: "rating",
			label: "Buổi học thế nào?",
			description: "",
			required: true,
			minLabel: "",
			maxLabel: "",
			ratingMin: 1,
			ratingMax: 5,
		},
	],
};
const platformForm = (
	overrides: Partial<CenterPlatformFormItem> = {},
): CenterPlatformFormItem => ({
	id: "p-1",
	title: "Khảo sát giữa khóa",
	description: "",
	status: "archived",
	questionCount: 4,
	updatedAt: "2026-12-01T00:00:00.000Z",
	dispatchCount: 10,
	submittedCount: 6,
	...overrides,
});

const targetClass: AdminFeedbackTargetClassItem = {
	id: "c-1",
	orgId: "org-1",
	orgName: "Trung tâm",
	name: "Lớp tối",
	level: "",
	type: "ielts",
	status: "active",
	schedulingMode: "auto",
	sessionsTotal: 12,
	activeStudentCount: 2,
};
const preview: AdminFeedbackManualDryRunPreview = {
	targetedCount: 2,
	uniqueStudentCount: 2,
	netNewCount: 2,
	skippedExistingCount: 0,
};

const paged = (items: unknown[]) => ({
	items,
	total: items.length,
	page: 1,
	pageSize: 20,
});

/** Máy chủ khảo sát của trung tâm; đường dẫn lạ trả 404 như thật. */
function serve({
	forms = [listItem],
	platform = [platformForm()],
	classes = [],
	override,
}: {
	classes?: AdminFeedbackTargetClassItem[];
	forms?: AdminFeedbackFormListItem[];
	platform?: CenterPlatformFormItem[];
	override?: (
		req: KernelRequest,
	) => KernelReply | undefined | Promise<KernelReply>;
} = {}) {
	return startKernelServer(snapshotFixture(), async (req) => {
		const reply = await override?.(req);
		if (reply) return reply;
		const base = "/api/center-feedback";
		if (!req.path.startsWith(base)) return { status: 404, body: {} };
		const path = req.path.slice(base.length).split("?")[0] ?? "";
		const summary = {
			formId: "p-1",
			formTitle: "Khảo sát giữa khóa",
			totalDispatches: 10,
			pendingCount: 4,
			submittedCount: 6,
			dismissedCount: 0,
			cancelledCount: 0,
			responseRate: 60,
			questions: [],
		};
		const bodies: Record<string, unknown> = {
			"GET /forms": paged(forms),
			"GET /platform-forms": { items: platform },
			"GET /forms/f-1": { form: detail, rules: [] },
			"GET /batches": paged([]),
			"GET /targets/classes": paged(classes),
			"GET /forms/p-1/summary": summary,
			"GET /forms/p-1/responses": paged([]),
			"POST /forms": { form: { ...detail, id: "f-new" } },
			"PUT /forms/f-1": { form: { ...detail, version: 2 } },
			"POST /forms/f-1/rules/batch": {
				rules: [],
				createdCount: 1,
				skippedDuplicateCount: 0,
			},
			"POST /platform-forms/p-1/copy": { form: { ...detail, id: "f-copy" } },
		};
		const body = bodies[`${req.method} ${path}`];
		return body ? { status: 200, body } : { status: 404, body: {} };
	});
}
const open = (route: unknown) => {
	const Page = page(route);
	return renderWithKernel(
		<FeedbackClientContext value={centerFeedbackClient}>
			<Page />
		</FeedbackClientContext>,
	);
};
const surveyPaths = (server: ReturnType<typeof serve>) =>
	server.writes.map((req) => req.path);
const write = (server: ReturnType<typeof serve>, method: string) =>
	server.writes.find((req) => req.method === method);

beforeEach(() => {
	resetRouterState();
	toast.success.mockClear();
	toast.error.mockClear();
});
afterEach(() => {
	cleanup();
	vi.unstubAllGlobals();
});

describe("Khảo sát học viên của trung tâm", () => {
	it("lists the center's forms without any choice of center", async () => {
		const server = serve();
		open(ListRoute);
		expect((await screen.findAllByText("Sau buổi 3")).length).toBeGreaterThan(
			0,
		);
		expect(screen.queryByLabelText("Lọc theo tổ chức")).toBeNull();
		expect(screen.getByRole("button", { name: "Gửi ngay" })).toBeTruthy();
		const paths = surveyPaths(server);
		expect(paths.every((p) => p.startsWith("/api/center-feedback/"))).toBe(
			true,
		);
		expect(paths.some((p) => p.includes("/targets/orgs"))).toBe(false);
	});

	it.each([
		["the list", ListRoute, {}],
		["a new form", NewRoute, {}],
		["the questions of a form", FormRoute, { tab: "builder" }],
		["the rules of a form", FormRoute, { tab: "rules" }],
		["the sends of a form", FormRoute, { tab: "triggers" }],
		["the results of a form", FormRoute, { tab: "results" }],
	])("speaks plain Vietnamese on %s", async (_name, route, search) => {
		routerState.params = { formId: "f-1" };
		routerState.search = search;
		serve({ forms: [{ ...listItem, status: "draft" }] });
		const { container } = open(route);
		await waitFor(() => expect(container.textContent).not.toMatch(/Đang tải/));
		const labels = [
			...container.querySelectorAll("[aria-label],[placeholder],[title]"),
		].flatMap((node) =>
			["aria-label", "placeholder", "title"].map((name) =>
				node.getAttribute(name),
			),
		);
		const text = [container.textContent, ...labels].join(" ");
		expect(text).not.toMatch(/form|popup|trigger|tổ chức/i);
	});

	it("saves a new form without naming a center", async () => {
		const server = serve();
		open(NewRoute);
		fireEvent.change(await screen.findByTestId("feedback-title-input"), {
			target: { value: "Cuối khóa" },
		});
		expect(screen.queryByTestId("feedback-org-select")).toBeNull();
		fireEvent.click(screen.getByTestId("feedback-save-btn"));
		await waitFor(() => expect(routerState.navigate).toHaveBeenCalled());
		expect(write(server, "POST")?.body).toEqual({
			title: "Cuối khóa",
			description: "",
			allowSkip: false,
			status: "draft",
			questions: [],
		});
	});

	it("adds an automatic rule for every class of the center", async () => {
		routerState.params = { formId: "f-1" };
		routerState.search = { tab: "rules" };
		const server = serve();
		open(FormRoute);
		fireEvent.click(
			(await screen.findAllByRole("button", { name: /Thêm quy tắc/ }))[0],
		);
		const dialog = screen.getByRole("dialog");
		expect(dialog.textContent).not.toContain("tổ chức");
		fireEvent.click(within(dialog).getByLabelText(/Cuối khóa/));
		fireEvent.click(
			within(dialog).getByRole("button", { name: /(Lưu|Thêm|Tạo) quy tắc/ }),
		);
		await waitFor(() => expect(write(server, "POST")).toBeTruthy());
		expect(write(server, "POST")).toMatchObject({
			path: "/api/center-feedback/forms/f-1/rules/batch",
			body: {
				triggerType: "course_end",
				scopeType: "all_classes",
				enabled: true,
			},
		});
		expect(write(server, "POST")?.body).not.toHaveProperty("orgId");
	});

	it.each([
		["dropped", () => Promise.reject(new TypeError("Failed to fetch"))],
		[
			"cut off by a proxy",
			() => ({ status: 500, body: { error: "internal server error" } }),
		],
	] as const)(
		"does not claim a survey was not sent when the answer was %s",
		async (_how, reply) => {
			routerState.params = { formId: "f-1" };
			routerState.search = { tab: "triggers" };
			serve({
				classes: [targetClass],
				override: (req) => {
					if (!req.path.endsWith("/triggers/manual")) return undefined;
					return (req.body as { dryRun: boolean }).dryRun
						? { status: 200, body: { preview } }
						: reply();
				},
			});
			open(FormRoute);
			fireEvent.click(
				await screen.findByTestId("feedback-triggers-open-manual-btn"),
			);
			fireEvent.click(
				await screen.findByTestId("manual-trigger-class-item-c-1"),
			);
			const submit = screen.getByTestId("manual-trigger-submit-btn");
			await waitFor(() =>
				expect((submit as HTMLButtonElement).disabled).toBe(false),
			);
			fireEvent.click(submit);
			const alert = await screen.findByText(/chưa rõ khảo sát đã được gửi/);
			expect(alert.textContent).toContain("Gửi thủ công & Lịch sử");
			expect(toast.success).not.toHaveBeenCalled();
		},
	);

	it("does not claim a change was not saved when the answer was lost", async () => {
		const save = (reply: () => never | KernelReply) => {
			serve({
				override: (req) => (req.method === "GET" ? undefined : reply()),
			});
			return centerFeedbackClient.request("/rules/r-1", { method: "DELETE" });
		};
		const lost = /chưa rõ thay đổi đã được lưu hay chưa/;
		await expect(
			save(() => {
				throw new TypeError("Failed to fetch");
			}),
		).rejects.toThrow(lost);
		await expect(save(() => ({ status: 502 }))).rejects.toThrow(lost);
		// Máy chủ đã từ chối thì câu của máy chủ là câu trả lời.
		await expect(
			save(() => ({
				status: 422,
				body: {
					error:
						"Lớp học đã chọn không thuộc tổ chức của form (active), hãy chọn lại.",
				},
			})),
		).rejects.toMatchObject({
			serverMessage:
				"Lớp học đã chọn không thuộc trung tâm của bạn, hãy chọn lại.",
		});
	});

	it("still says a page could not be read when only reading failed", async () => {
		serve({
			override: () => {
				throw new TypeError("Failed to fetch");
			},
		});
		await expect(centerFeedbackClient.request("/forms")).rejects.toThrow(
			"Không kết nối được máy chủ. Kiểm tra mạng rồi thử lại.",
		);
		await expect(
			centerFeedbackClient.request("/triggers/manual", {
				method: "POST",
				body: JSON.stringify({ dryRun: true }),
			}),
		).rejects.toThrow("Không kết nối được máy chủ");
	});

	it("says it in plain words when the server refuses", async () => {
		serve({
			override: (req) =>
				req.path.startsWith("/api/center-feedback/forms")
					? { status: 500, body: {} }
					: undefined,
		});
		open(ListRoute);
		expect(
			await screen.findByText(/Máy chủ chưa xử lý được yêu cầu/),
		).toBeTruthy();
	});

	it.each([
		"CENTER_OWNER_ONLY",
		// Người vừa bị đổi thành giáo viên đứng lớp.
		"CLASS_SCOPE_FORBIDDEN",
	])("explains that surveys belong to the center owner (%s)", async (code) => {
		serve({
			override: (req) =>
				req.path.startsWith("/api/center-feedback/forms")
					? {
							status: 403,
							body: { error: "forbidden", code },
						}
					: undefined,
		});
		open(ListRoute);
		expect(
			await screen.findByText(/Chỉ chủ trung tâm mới dùng được chức năng này/),
		).toBeTruthy();
	});
});

describe("Biểu mẫu của nền tảng", () => {
	it("copies a form into the center and opens the draft", async () => {
		const server = serve();
		open(ListRoute);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Sao chép Khảo sát giữa khóa về trung tâm",
			}),
		);
		await waitFor(() =>
			expect(routerState.navigate).toHaveBeenCalledWith({
				to: "/feedback/$formId",
				params: { formId: "f-copy" },
				search: { tab: "builder" },
			}),
		);
		expect(write(server, "POST")?.path).toBe(
			"/api/center-feedback/platform-forms/p-1/copy",
		);
	});

	it("offers old results only for forms this center has sent", async () => {
		serve({
			platform: [
				platformForm(),
				platformForm({ id: "p-2", title: "Chưa gửi", dispatchCount: 0 }),
			],
		});
		open(ListRoute);
		const link = await screen.findByRole("link", { name: /Xem kết quả cũ/ });
		expect(link.getAttribute("href")).toBe("/feedback/platform-forms/p-1");
		expect(screen.getByText(/đã trả lời 6\/10 lượt/)).toBeTruthy();
	});

	it("takes no space when the platform has no forms", async () => {
		serve({ platform: [] });
		open(ListRoute);
		await screen.findAllByText("Sau buổi 3");
		expect(screen.queryByTestId("platform-forms-section")).toBeNull();
	});

	it("shows what this center's students answered to a platform form", async () => {
		routerState.params = { formId: "p-1" };
		serve();
		open(PlatformRoute);
		expect(
			await screen.findByRole("heading", { name: "Khảo sát giữa khóa" }),
		).toBeTruthy();
		await waitFor(() =>
			expect(
				screen.getByTestId("feedback-kpi-responded").textContent,
			).toContain("6"),
		);
		cleanup();

		routerState.params = { formId: "unknown" };
		serve();
		open(PlatformRoute);
		expect(await screen.findByText("Không tìm thấy biểu mẫu")).toBeTruthy();
	});
});
