// @vitest-environment jsdom

import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ComponentType } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	type PreviewDraft,
	savePreviewDraft,
} from "@/lib/assignment-preview-draft";
import { resetAppQueryClientForTest } from "@/lib/query-client";
import { NOW, startClassTeacherServer } from "@/test/class-teacher-fixture";
import {
	type KernelRequest,
	RouteErrorBoundary,
	renderWithKernel,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);
// Client đăng nhập giữ `fetch` gốc từ lúc nạp nên không đi qua máy chủ giả.
vi.mock("@/lib/auth-client", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/auth-client")>()),
	authClient: {
		updateUser: async () => ({ data: {}, error: null }),
		linkSocial: async () => ({ data: {}, error: null }),
		listAccounts: async () => ({ data: [], error: null }),
	},
}));
vi.mock("sonner", () => ({
	toast: Object.assign(vi.fn(), {
		success: vi.fn(),
		error: vi.fn(),
		info: vi.fn(),
		warning: vi.fn(),
		loading: vi.fn(),
		dismiss: vi.fn(),
	}),
}));

/**
 * Bảng phạm vi route của máy chủ là nguồn sự thật duy nhất: route nào máy chủ
 * trả 403 cho giáo viên đứng lớp thì giao diện không được gọi.
 */
interface ScopeRule {
	scope: string;
	binaryBody?: boolean;
}
const { ROUTE_SCOPES } = Object.values(
	import.meta.glob<{ ROUTE_SCOPES: Record<string, ScopeRule> }>(
		"../../../server/src/lib/access/route-scope-registry.ts",
		{ eager: true },
	),
)[0] as { ROUTE_SCOPES: Record<string, ScopeRule> };
// Chính hàm máy chủ dùng để chặn, nên test này không lệch khỏi luật thật.
interface IdCollector {
	pathParams(pattern: string, path: string): Map<string, string>;
	collectIds(
		rule: ScopeRule,
		params: Map<string, string>,
		query: Record<string, string[]>,
		body: unknown,
	): { ok: true } | { ok: false; reason: string };
}
const { collectIds, pathParams } = Object.values(
	import.meta.glob<IdCollector>(
		"../../../server/src/lib/access/collect-route-ids.ts",
		{ eager: true },
	),
)[0] as IdCollector;

const RULES = Object.entries(ROUTE_SCOPES).map(([key, rule]) => {
	const [method = "", pattern = ""] = key.split(" ");
	return {
		method,
		pattern,
		rule,
		// Đoạn cố định thắng đoạn tham số, như bộ định tuyến của máy chủ.
		specificity: pattern.split("/").filter((part) => !part.startsWith(":"))
			.length,
		regex: new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, "[^/]+")}$`),
	};
});

/** Lý do máy chủ sẽ từ chối request, hoặc `null` khi được phép. */
function refusalOf(req: KernelRequest): string | null {
	const [path = "", search = ""] = req.path.split("?");
	const label = `${req.method} ${req.path}`;
	const match = RULES.filter(
		(entry) => entry.method === req.method && entry.regex.test(path),
	).sort((a, b) => b.specificity - a.specificity)[0];
	if (!match) return `${label}: không có trong bảng phạm vi`;
	if (match.rule.scope === "owner-only") return `${label}: chỉ chủ trung tâm`;
	if (path === "/api/courses" && !req.path.includes("activeOnly=true")) {
		return `${label}: thiếu activeOnly=true`;
	}
	const query: Record<string, string[]> = {};
	for (const [name, value] of new URLSearchParams(search)) {
		query[name] = [...(query[name] ?? []), value];
	}
	const collected = collectIds(
		match.rule,
		pathParams(match.pattern, path),
		query,
		match.rule.binaryBody ? undefined : req.body,
	);
	return collected.ok ? null : `${label}: ${collected.reason}`;
}

const routes = import.meta.glob<{ Route: PageRoute }>([
	"../routes/_auth/**/*.tsx",
	"!../routes/_auth/**/*.test.tsx",
]);
interface PageRoute {
	component: ComponentType;
	validateSearch?: (search: Record<string, unknown>) => object;
}

async function pageRoute(file: string): Promise<PageRoute> {
	const load = routes[`../routes/_auth/${file}`];
	if (!load) throw new Error(`Không có route ${file}`);
	return (await load()).Route;
}

interface PageCase {
	file: string;
	params?: Record<string, string>;
	search?: Record<string, unknown>;
	/** Bản nháp mà trang soạn đề để lại cho trang xem trước. */
	draft?: PreviewDraft;
	/** Chữ chỉ có khi trang nạp được dữ liệu, không phải màn hình báo lỗi. */
	shows?: string;
}

const PAGES: PageCase[] = [
	{ file: "dashboard.tsx" },
	{ file: "schedule.tsx" },
	{ file: "schedule.tsx", search: { view: "month" } },
	{ file: "classes/index.tsx" },
	...[
		"sessions",
		"roster",
		"curriculum",
		"assignments",
		"stats",
		"materials",
		"vocab",
		"notes",
	].map((tab) => ({
		file: "classes/$classId.tsx",
		params: { classId: "cl-1" },
		search: { tab },
	})),
	{ file: "students/index.tsx" },
	{ file: "students/$studentId.tsx", params: { studentId: "st-1" } },
	{ file: "assignments/index.tsx", search: { view: "bank" } },
	{ file: "assignments/index.tsx", search: { view: "bank", tab: "tests" } },
	{ file: "assignments/new.tsx" },
	{ file: "assignments/new.tsx", search: { promptId: "pr-mine" } },
	{
		file: "assignments/preview.tsx",
		search: { id: "pr-bank" },
		shows: "Đề của trung tâm",
	},
	{
		file: "assignments/preview.tsx",
		search: { id: "pr-mine" },
		shows: "Đề tôi soạn",
	},
	{
		file: "assignments/preview.tsx",
		draft: {
			task: "task2",
			genre: "opinion",
			title: "Đề đang soạn",
			band: "6.0",
			source: "",
			prompt: "Discuss.",
			note: "",
			status: "draft",
			promptId: "pr-mine",
			classId: "cl-1",
		},
		shows: "Đề đang soạn",
	},
	{ file: "assignments/tests/new.tsx" },
	{ file: "assignments/tests/$id.tsx", params: { id: "ts-mine" } },
	{ file: "assignments/tests/$id.tsx", params: { id: "ts-bank" } },
	{ file: "assignments/packs/index.tsx" },
	{ file: "assignments/packs/$packId.tsx", params: { packId: "sp-1" } },
	{ file: "grading/index.tsx", shows: "Bài viết tuần này" },
	{
		file: "grading/$attemptId.tsx",
		params: { attemptId: "at-1" },
		search: { from: "class", classId: "cl-1" },
		shows: "City life has many advantages.",
	},
	{ file: "materials/index.tsx" },
	{ file: "vocab/index.tsx" },
	{ file: "vocab/index.tsx", search: { tab: "progress" } },
	{ file: "vocab/groups/$groupId.tsx", params: { groupId: "vg-1" } },
	{ file: "templates/index.tsx" },
	{ file: "attendance.tsx" },
	{ file: "analytics.tsx" },
	{ file: "profile.tsx" },
];

/** Chờ tới khi trang thôi gửi request. */
async function settle(writes: KernelRequest[]) {
	let seen = -1;
	while (seen !== writes.length) {
		seen = writes.length;
		await act(() => new Promise((resolve) => setTimeout(resolve, 15)));
	}
}

async function open(page: PageCase) {
	cleanup();
	resetAppQueryClientForTest();
	sessionStorage.clear();
	if (page.draft) savePreviewDraft(page.draft);
	resetRouterState();
	routerState.params = page.params ?? {};
	const { component: Page, validateSearch } = await pageRoute(page.file);
	const search = page.search ?? {};
	routerState.search = { ...(validateSearch?.(search) ?? search) };
	routerState.routeContext = {
		session: { data: { user: { name: "Giáo viên A" } } },
	};
	const server = startClassTeacherServer();
	renderWithKernel(
		<RouteErrorBoundary>
			<Page />
		</RouteErrorBoundary>,
	);
	// Tính cả trang phủ toàn màn hình, vốn nằm ngoài khung render của test.
	await waitFor(() =>
		expect(document.body.querySelectorAll("*").length).toBeGreaterThan(1),
	);
	await settle(server.writes);
	expect(screen.queryByTestId("route-error")).toBeNull();
	if (page.shows) expect(document.body.textContent).toContain(page.shows);
	return server;
}

const controls = () =>
	[
		...document.querySelectorAll<HTMLElement>(
			'button, [role="tab"], [role="menuitem"]',
		),
	].filter((element) => !(element as HTMLButtonElement).disabled);
/** Mỗi loại nút bấm một lần: hai dòng của cùng danh sách có cùng thao tác. */
function distinctControls(): string[] {
	return [
		...new Set(
			controls()
				.filter((element) => !element.closest('[role="toolbar"]'))
				.map(nameOf),
		),
	];
}
const nameOf = (element: HTMLElement) =>
	(element.getAttribute("aria-label") ?? element.textContent ?? "").trim();

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(NOW);
	vi.spyOn(console, "error").mockImplementation(() => undefined);
	vi.stubGlobal("open", vi.fn());
	Element.prototype.scrollIntoView ??= vi.fn();
	Element.prototype.scrollTo ??= vi.fn() as never;
	// Trình soạn thảo đo vị trí con trỏ; jsdom không có bố cục để đo.
	Range.prototype.getClientRects ??= () => [] as never;
	Range.prototype.getBoundingClientRect ??= () => new DOMRect();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
	resetAppQueryClientForTest();
});

describe("class teacher pages stay inside the server's route scope", () => {
	it("recognises refused requests", () => {
		const request = (method: string, path: string, body: unknown = null) =>
			refusalOf({ method, path, body });
		expect(request("GET", "/api/leads?page=1")).toContain("chỉ chủ trung tâm");
		expect(request("GET", "/api/courses")).toContain("activeOnly");
		expect(request("GET", "/api/courses?activeOnly=true")).toBeNull();
		expect(
			request("POST", "/api/classes/cl-1/curriculum/sync-sessions", {
				templateId: "sy-t",
			}),
		).toContain("templateId");
		expect(request("GET", "/api/unknown")).toContain("bảng phạm vi");
		// Trường ID lạ bị chặn dù nằm sâu, còn trường ID nằm sâu mà không hợp lệ
		// thì không thay được trường bắt buộc.
		expect(
			request("POST", "/api/classes/cl-1/notes", {
				notes: "x",
				extra: [{ inner: { ownerId: "u-1" } }],
			}),
		).toContain("ownerId");
		expect(
			request("GET", "/api/grading?includeAuto=1&studentId=st-1"),
		).toContain("studentId");
		const clone = "/api/kernel/vocab-library/clone";
		const cloneBody = { deckIds: ["ld-1"], classId: "cl-1" };
		expect(request("POST", clone, cloneBody)).toBeNull();
		expect(
			request("POST", clone, { ...cloneBody, groupByCourse: false }),
		).toBeNull();
		for (const body of [
			{ ...cloneBody, groupByCourse: true },
			{ ...cloneBody, options: { groupByCourse: true } },
		]) {
			expect(request("POST", clone, body)).toContain("groupByCourse");
		}
	});

	it.each(PAGES)(
		"$file $search",
		async (page) => {
			const refused = new Set<string>();
			const collect = (writes: KernelRequest[]) => {
				for (const req of writes) {
					const reason = refusalOf(req);
					if (reason) refused.add(reason);
				}
			};
			const first = await open(page);
			collect(first.writes);
			const names = distinctControls();

			// Bấm từng nút trên một trang mới: hộp thoại và thao tác một chạm
			// cũng không được gửi request mà máy chủ từ chối.
			for (const name of names) {
				const server = await open(page);
				const target = controls().find((element) => nameOf(element) === name);
				if (!target) continue;
				const before = new Set(controls());
				fireEvent.click(target);
				await settle(server.writes);
				for (const item of controls()) {
					if (before.has(item) || item.getAttribute("role") !== "menuitem") {
						continue;
					}
					fireEvent.click(item);
					await settle(server.writes);
				}
				collect(server.writes);
			}
			expect([...refused]).toEqual([]);
		},
		120_000,
	);
});
