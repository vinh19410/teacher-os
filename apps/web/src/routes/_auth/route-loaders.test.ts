// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	getAppQueryClient,
	resetAppQueryClientForTest,
} from "@/lib/query-client";
import { kernelQueryKey } from "@/lib/repos/kernel";
import {
	materialFoldersQueryKey,
	materialListQueryKey,
} from "@/lib/repos/materials";
import { messageTemplatesQueryKey } from "@/lib/repos/message-templates";
import { resetRouterState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route as AttendanceRouteDef } from "./attendance";
import { Route as CoursesRouteDef } from "./courses/index";
import { Route as GradingRouteDef } from "./grading/index";
import { Route as LeadsRouteDef } from "./leads/index";
import { Route as MaterialsRouteDef } from "./materials/index";
import { Route as NotificationsRouteDef } from "./notifications/index";
import { Route as TemplatesRouteDef } from "./templates/index";

type AnyLoaderCtx = {
	preload: boolean;
	deps?: Record<string, unknown>;
};

function getLoader(routeDef: unknown) {
	return (routeDef as { options: { loader: (ctx: AnyLoaderCtx) => void } })
		.options.loader;
}

describe("_auth route loaders (#960)", () => {
	let fetchSpy: ReturnType<typeof vi.fn<typeof fetch>>;

	beforeEach(() => {
		resetRouterState();
		resetAppQueryClientForTest();
		fetchSpy = vi.fn<typeof fetch>().mockResolvedValue(
			new Response(JSON.stringify({ items: [], total: 0, counts: {} }), {
				status: 200,
				headers: { "content-type": "application/json" },
			}),
		);
		vi.stubGlobal("fetch", fetchSpy);
	});

	afterEach(() => {
		vi.unstubAllGlobals();
		resetAppQueryClientForTest();
	});

	it("skips prefetching on preload: true across all API-backed loaders", async () => {
		getLoader(AttendanceRouteDef)({
			preload: true,
			deps: { date: "2026-10-07" },
		});
		getLoader(GradingRouteDef)({ preload: true });
		getLoader(MaterialsRouteDef)({ preload: true, deps: { q: "ielts" } });
		getLoader(NotificationsRouteDef)({ preload: true, deps: {} });
		getLoader(LeadsRouteDef)({ preload: true, deps: {} });
		getLoader(CoursesRouteDef)({ preload: true });
		getLoader(TemplatesRouteDef)({ preload: true });
		await Promise.resolve();
		expect(fetchSpy).not.toHaveBeenCalled();
	});

	it("materials loader trims q and prefetches both folders and material list keys", async () => {
		fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (url.includes("/folders")) {
				return new Response(JSON.stringify({ folders: [] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(JSON.stringify({ items: [], total: 0 }), {
				status: 200,
				headers: { "content-type": "application/json" },
			});
		});

		getLoader(MaterialsRouteDef)({
			preload: false,
			deps: { q: "  writing task 2  ", folderId: "folder-1" },
		});

		const qc = getAppQueryClient();
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
		expect(qc.getQueryState(materialFoldersQueryKey)).toBeDefined();
		expect(
			qc.getQueryState(
				materialListQueryKey({ q: "writing task 2", folderId: "folder-1" }),
			),
		).toBeDefined();
	});

	it("leads and courses loaders skip prefetch until kernel confirms canAccessFinance === true", async () => {
		const qc = getAppQueryClient();
		// Cold load (no kernel in cache) -> skipped
		getLoader(LeadsRouteDef)({ preload: false, deps: {} });
		getLoader(CoursesRouteDef)({ preload: false });
		await Promise.resolve();
		expect(fetchSpy).not.toHaveBeenCalled();

		// Warm TA/class_teacher (canAccessFinance: false) -> skipped
		qc.setQueryData(kernelQueryKey, {
			viewer: { role: "ta", canAccessFinance: false },
		});
		getLoader(LeadsRouteDef)({ preload: false, deps: {} });
		getLoader(CoursesRouteDef)({ preload: false });
		await Promise.resolve();
		expect(fetchSpy).not.toHaveBeenCalled();

		// Warm teacher (canAccessFinance: true) -> prefetches both
		qc.setQueryData(kernelQueryKey, {
			viewer: { role: "teacher", canAccessFinance: true },
		});
		getLoader(LeadsRouteDef)({ preload: false, deps: { q: "linh", page: 2 } });
		getLoader(CoursesRouteDef)({ preload: false });
		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(2));
	});

	it("attendance, grading, and notifications loaders prefetch their APIs when preload is false", async () => {
		fetchSpy.mockImplementation(async (input: RequestInfo | URL) => {
			const url =
				typeof input === "string"
					? input
					: input instanceof URL
						? input.toString()
						: input.url;
			if (url.includes("/api/attendance/daily")) {
				return new Response(
					JSON.stringify({ date: "2026-10-07", sessions: [] }),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/attendance/overdue")) {
				return new Response(
					JSON.stringify({
						today: "2026-10-07",
						totalCount: 0,
						hasMore: false,
						sessions: [],
					}),
					{ status: 200, headers: { "content-type": "application/json" } },
				);
			}
			if (url.includes("/api/grading")) {
				return new Response(JSON.stringify({ items: [] }), {
					status: 200,
					headers: { "content-type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					items: [],
					total: 0,
					page: 1,
					pageSize: 20,
					counts: { all: 0, queued: 0, sent: 0, read: 0, failed: 0 },
				}),
				{ status: 200, headers: { "content-type": "application/json" } },
			);
		});

		const qc = getAppQueryClient();
		qc.setQueryData(kernelQueryKey, { viewer: { role: "teacher" } });
		getLoader(AttendanceRouteDef)({
			preload: false,
			deps: { date: "2026-10-07" },
		});
		getLoader(GradingRouteDef)({ preload: false });
		getLoader(NotificationsRouteDef)({
			preload: false,
			deps: { q: "hoc phi", event: "tuition", page: 2 },
		});
		getLoader(TemplatesRouteDef)({ preload: false });

		await vi.waitFor(() => expect(fetchSpy).toHaveBeenCalledTimes(5));
		expect(qc.getQueryState(messageTemplatesQueryKey)).toBeDefined();
	});

	it("notifications loader waits for the snapshot and never prefetches for a class teacher", async () => {
		getLoader(NotificationsRouteDef)({ preload: false, deps: {} });
		getAppQueryClient().setQueryData(kernelQueryKey, {
			viewer: { role: "class_teacher", canAccessFinance: false },
		});
		getLoader(NotificationsRouteDef)({ preload: false, deps: {} });
		await Promise.resolve();
		expect(fetchSpy).not.toHaveBeenCalled();
	});
});
