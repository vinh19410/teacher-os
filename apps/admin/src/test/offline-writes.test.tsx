// @vitest-environment jsdom
import { onlineManager, QueryClientProvider } from "@tanstack/react-query";
import { FeedbackClientContext } from "@teacher-os/ui/components/feedback/feedback-client";
import { FeedbackRulesPanel } from "@teacher-os/ui/components/feedback/feedback-rules-panel";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	useNavigate: () => vi.fn(),
	useSearch: () => ({}),
	Link: ({ children }: { children?: ReactNode }) => <a href="/">{children}</a>,
}));
const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

import { apiJson } from "@/lib/api";
import { NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { createAdminQueryClient } from "@/lib/query-client";
import { AdminLibraryPacksRoute } from "@/routes/_auth/library/packs/index";
import { AdminTeacherUiRoute } from "@/routes/_auth/teacher-ui";
import { AdminZoomAccountsRoute } from "@/routes/_auth/zoom";

const DAY = "2026-12-01T00:00:00.000Z";
const READS: Array<[path: string, body: unknown]> = [
	[
		"/api/admin/zoom/accounts",
		{
			mode: "db_pool",
			envFallbackConfigured: false,
			accounts: [
				{
					id: "z-1",
					label: "Zoom Pro #1",
					accountId: "acc-1",
					clientId: "cid-1",
					clientSecretHint: "",
					hostUser: "me",
					enabled: true,
					upcomingMeetingCount: 0,
					pendingRecordingCount: 0,
					createdAt: DAY,
					updatedAt: DAY,
				},
			],
		},
	],
	[
		"/api/admin/teacher-ui",
		{
			teachers: [
				{
					userId: "t-1",
					name: "Giáo viên Một",
					email: "mot@test.local",
					mode: "classic",
					locked: false,
					updatedAt: null,
				},
			],
		},
	],
	["/api/admin/library/packs", { packs: [] }],
	["/api/admin/library/exercises", { exercises: [] }],
];
const rule = {
	id: "rule-1",
	formId: "form-1",
	triggerType: "session_milestone",
	milestoneSessionNumber: 3,
	scope: "class",
	orgId: "org-1",
	orgName: "Trung tâm Một",
	classId: "class-1",
	className: "Lớp Sáng",
	enabled: true,
	effectiveFrom: DAY,
	triggeredCount: 0,
	createdAt: DAY,
	updatedAt: DAY,
};
const feedbackClient = {
	scope: "platform" as const,
	request: <T,>(path: string, init?: RequestInit) =>
		apiJson<T>(`/api/admin/feedback${path}`, init),
};

let container: HTMLDivElement;
let root: Root;
let writes: string[];

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	writes = [];
	vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
		const path = new URL(url, "http://localhost").pathname;
		if ((init?.method ?? "GET") !== "GET") {
			writes.push(`${init?.method} ${path}`);
		}
		if (!onlineManager.isOnline()) throw new TypeError("Failed to fetch");
		return Response.json(READS.find(([read]) => read === path)?.[1] ?? {});
	});
});
afterEach(() => {
	onlineManager.setOnline(true);
	act(() => root.unmount());
	container.remove();
	vi.unstubAllGlobals();
	vi.clearAllMocks();
});

const find = async (selector: string, text = "") =>
	vi.waitFor(() => {
		const el = [...document.querySelectorAll<HTMLElement>(selector)].find(
			(candidate) => candidate.textContent?.includes(text),
		);
		if (!el) throw new Error(`Chưa thấy ${selector} «${text}»`);
		return el;
	});
const click = async (selector: string, text?: string) => {
	const el = await find(selector, text);
	await act(async () => el.click());
};

it.each<[string, ReactNode, string, () => Promise<void>, string]>([
	[
		"deleting a Zoom account",
		<AdminZoomAccountsRoute key="zoom" />,
		'[data-testid="zoom-delete-z-1"]',
		async () => {
			await click('[data-testid="zoom-delete-z-1"]');
			await click('[data-testid="zoom-delete-confirm"]');
		},
		"DELETE /api/admin/zoom/accounts/z-1",
	],
	[
		"switching a teacher's interface",
		<AdminTeacherUiRoute key="teacher-ui" />,
		'[data-testid="teacher-ui-row"]',
		() => click('[data-testid="teacher-ui-row"] button', "Gọn"),
		"PUT /api/admin/teacher-ui/t-1",
	],
	[
		"deleting a survey rule",
		<FeedbackClientContext key="feedback" value={feedbackClient}>
			<FeedbackRulesPanel
				form={{ id: "form-1", status: "active" } as never}
				rules={[rule] as never}
				orgs={[]}
			/>
		</FeedbackClientContext>,
		'[data-testid="feedback-rule-delete-rule-1"]',
		async () => {
			await click('[data-testid="feedback-rule-delete-rule-1"]');
			await click("button", "Xóa quy tắc");
		},
		"DELETE /api/admin/feedback/rules/rule-1",
	],
	[
		"creating a library pack",
		<AdminLibraryPacksRoute key="packs" />,
		"#admin-pack-title",
		async () => {
			const title = (await find("#admin-pack-title")) as HTMLInputElement;
			await act(async () => {
				Object.getOwnPropertyDescriptor(
					HTMLInputElement.prototype,
					"value",
				)?.set?.call(title, "Lộ trình mới");
				title.dispatchEvent(new Event("input", { bubbles: true }));
			});
			await click("button", "Lưu Self Study Plan hệ thống");
		},
		"POST /api/admin/library/packs",
	],
])(
	"%s offline blames the network and is never sent later",
	async (_name, screen, ready, press, write) => {
		await act(async () =>
			root.render(
				<QueryClientProvider client={createAdminQueryClient()}>
					{screen}
				</QueryClientProvider>,
			),
		);
		// Chờ màn hình nạp xong rồi mới ngắt mạng.
		await find(ready);
		onlineManager.setOnline(false);
		await press();
		await vi.waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
		expect(toast.error).toHaveBeenCalledWith(NETWORK_ERROR_MESSAGE);
		expect(writes).toEqual([write]);
		await act(async () => {
			onlineManager.setOnline(true);
			await new Promise((done) => setTimeout(done, 20));
		});
		expect(writes).toEqual([write]);
		expect(toast.success).not.toHaveBeenCalled();
	},
);
