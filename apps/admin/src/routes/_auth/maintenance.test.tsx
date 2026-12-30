// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
}));
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

import { AdminMaintenanceRoute } from "./maintenance";

const PATH = "/api/admin/maintenance";
const HOURS = {
	startsAt: "2026-12-30T15:00:00.000Z",
	endsAt: "2026-12-30T17:00:00.000Z",
};

let container: HTMLDivElement;
let root: Root;
let state: { enabled: boolean; startsAt: string | null; endsAt: string | null };
let loadFails: boolean;
let writes: Array<{ path: string; method: string; body: unknown }>;

beforeEach(() => {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	state = { enabled: false, startsAt: null, endsAt: null };
	loadFails = false;
	writes = [];
	vi.spyOn(globalThis, "fetch").mockImplementation(async (input, init) => {
		const path = new URL(String(input), "http://x").pathname;
		const method = init?.method ?? "GET";
		if (method === "GET" && loadFails)
			return new Response("{}", { status: 500 });
		if (method !== "GET") {
			const body = JSON.parse(String(init?.body));
			writes.push({ path, method, body });
			state = path.endsWith("/disable")
				? { ...state, enabled: false }
				: { ...body, enabled: true };
		}
		return Response.json({ maintenance: { ...state, updatedAt: null } });
	});
});

afterEach(() => {
	act(() => root.unmount());
	container.remove();
	vi.restoreAllMocks();
});

const settle = () =>
	act(async () => {
		await new Promise((resolve) => setTimeout(resolve, 20));
	});

async function open() {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	act(() =>
		root.render(
			<QueryClientProvider client={client}>
				<AdminMaintenanceRoute />
			</QueryClientProvider>,
		),
	);
	await settle();
}

const buttons = (text: string) =>
	[...container.querySelectorAll("button")].filter(
		(el) => el.textContent === text,
	);

async function click(el: Element | null | undefined) {
	if (!el) throw new Error("nothing to click");
	act(() => (el as HTMLElement).click());
	await settle();
}

function type(index: number, value: string) {
	const input = container.querySelectorAll<HTMLInputElement>(
		'input[type="datetime-local"]',
	)[index];
	if (!input) throw new Error("no input");
	act(() => {
		Object.getOwnPropertyDescriptor(
			HTMLInputElement.prototype,
			"value",
		)?.set?.call(input, value);
		input.dispatchEvent(new Event("input", { bubbles: true }));
	});
}

it("turns maintenance on with the typed Vietnam hours, only after confirming", async () => {
	await open();
	type(0, "2026-12-30T22:00");
	type(1, "2026-12-31T00:00");
	await click(buttons("Bật bảo trì")[0]);
	expect(writes).toEqual([]);
	expect(container.querySelector("dialog")?.textContent).toContain(
		"từ 22:00, 30/12/2026 đến 00:00, 31/12/2026",
	);

	await click(
		container.querySelector('[data-testid="maintenance-enable-confirm"]'),
	);
	expect(writes).toEqual([{ path: PATH, method: "PUT", body: HOURS }]);
	expect(container.textContent).toContain("Đang bảo trì");
});

it("refuses an end that is not after the start", async () => {
	await open();
	type(0, "2026-12-30T22:00");
	type(1, "2026-12-30T22:00");
	await click(buttons("Bật bảo trì")[0]);
	expect(container.textContent).toContain(
		"Giờ dự kiến xong phải sau giờ bắt đầu.",
	);
	expect(container.querySelector("dialog")).toBeNull();
	expect(writes).toEqual([]);
});

it("saves new hours without switching it on again, and turns it off", async () => {
	state = { enabled: true, ...HOURS };
	await open();
	type(1, "2026-12-31T02:00");
	await click(buttons("Lưu giờ")[0]);
	expect(writes).toEqual([
		{
			path: PATH,
			method: "PATCH",
			body: { ...HOURS, endsAt: "2026-12-30T19:00:00.000Z" },
		},
	]);
	await click(container.querySelector('[data-testid="maintenance-disable"]'));
	expect(writes.at(-1)).toMatchObject({
		path: `${PATH}/disable`,
		method: "POST",
	});
	expect(container.textContent).toContain("Hệ thống đang mở bình thường");
});

it("can still be turned off when the state cannot be loaded", async () => {
	loadFails = true;
	await open();
	await click(buttons("Tắt bảo trì")[0]);
	expect(writes).toHaveLength(1);
	expect(writes[0]).toMatchObject({ path: `${PATH}/disable`, method: "POST" });
});
