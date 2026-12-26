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
const { ROUTE_SCOPES } = Object.values(
	import.meta.glob<{
		ROUTE_SCOPES: Record<
			string,
			{
				scope: string;
				fields?: Record<string, string>;
				required?: readonly string[];
			}
		>;
	}>("../../../server/src/lib/access/route-scope-registry.ts", { eager: true }),
)[0] as {
	ROUTE_SCOPES: Record<
		string,
		{
			scope: string;
			fields?: Record<string, string>;
			required?: readonly string[];
		}
	>;
};

const RULES = Object.entries(ROUTE_SCOPES).map(([key, rule]) => {
	const [method = "", pattern = ""] = key.split(" ");
	return {
		method,
		rule,
		// Đoạn cố định thắng đoạn tham số, như bộ định tuyến của máy chủ.
		specificity: pattern.split("/").filter((part) => !part.startsWith(":"))
			.length,
		regex: new RegExp(`^${pattern.replace(/:[A-Za-z]+/g, "[^/]+")}$`),
	};
});

/** Lý do máy chủ sẽ từ chối request, hoặc `null` khi được phép. */
function refusalOf(req: KernelRequest): string | null {
	const path = req.path.split("?")[0] ?? "";
	const label = `${req.method} ${req.path}`;
	const match = RULES.filter(
		(entry) => entry.method === req.method && entry.regex.test(path),
	).sort((a, b) => b.specificity - a.specificity)[0];
	if (!match) return `${label}: không có trong bảng phạm vi`;
	if (match.rule.scope === "owner-only") return `${label}: chỉ chủ trung tâm`;
	if (path === "/api/courses" && !req.path.includes("activeOnly=true")) {
		return `${label}: thiếu activeOnly=true`;
	}
	const body = (req.body ?? {}) as Record<string, unknown>;
	for (const [field, kind] of Object.entries(match.rule.fields ?? {})) {
		if (kind === "never" && body[field] != null) {
			return `${label}: không được gửi ${field}`;
		}
	}
	for (const field of match.rule.required ?? []) {
		if (!body[field]) return `${label}: thiếu ${field}`;
	}
	return null;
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
	{ file: "assignments/tests/new.tsx" },
	{ file: "assignments/tests/$id.tsx", params: { id: "ts-mine" } },
	{ file: "assignments/tests/$id.tsx", params: { id: "ts-bank" } },
	{ file: "assignments/packs/index.tsx" },
	{ file: "assignments/packs/$packId.tsx", params: { packId: "sp-1" } },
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
	resetRouterState();
	routerState.params = page.params ?? {};
	const { component: Page, validateSearch } = await pageRoute(page.file);
	const search = page.search ?? {};
	routerState.search = { ...(validateSearch?.(search) ?? search) };
	routerState.routeContext = {
		session: { data: { user: { name: "Giáo viên A" } } },
	};
	const server = startClassTeacherServer();
	const { container } = renderWithKernel(
		<RouteErrorBoundary>
			<Page />
		</RouteErrorBoundary>,
	);
	await waitFor(() => expect(container.childElementCount).toBeGreaterThan(0));
	await settle(server.writes);
	expect(screen.queryByTestId("route-error")).toBeNull();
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
