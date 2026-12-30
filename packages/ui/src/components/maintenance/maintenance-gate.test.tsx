import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createMaintenanceWatch,
	MAINTENANCE_POLL_ACTIVE_MS,
	MAINTENANCE_POLL_OPEN_MS,
	type MaintenanceWatch,
} from "../../lib/maintenance-watch";
import { MaintenanceGate } from "./maintenance-gate";

const HOURS = {
	startsAt: "2026-12-30T15:00:00.000Z",
	endsAt: "2026-12-30T17:00:00.000Z",
};
const OFF = { enabled: false, startsAt: null, endsAt: null };
const ON = { enabled: true, ...HOURS };
const json = (body: unknown, status = 200) =>
	new Response(JSON.stringify(body), { status });

let server: { status: unknown; api: () => Response; down: boolean };
let watch: MaintenanceWatch;
let stop: () => void;
const onReopen = vi.fn();
const reload = vi.fn();
const realFetch = globalThis.fetch;

const flush = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));
const page = () => screen.queryByTestId("maintenance-page");

async function open() {
	render(
		<>
			<input aria-label="Ghi chú" />
			<MaintenanceGate watch={watch} onReopen={onReopen} reload={reload} />
		</>,
	);
	stop = watch.start("http://api.test");
	await flush();
}

beforeEach(() => {
	vi.useFakeTimers({ now: Date.parse("2026-12-30T15:30:00.000Z") });
	server = { status: OFF, api: () => json({}), down: false };
	globalThis.fetch = vi.fn(async (input) => {
		if (server.down) throw new TypeError("offline");
		return String(input) === "http://api.test/public/maintenance"
			? json(server.status)
			: server.api();
	});
	watch = createMaintenanceWatch();
	onReopen.mockClear();
	reload.mockClear();
});

afterEach(() => {
	stop();
	cleanup();
	vi.useRealTimers();
	globalThis.fetch = realFetch;
});

describe("MaintenanceGate", () => {
	it("shows the hours in Vietnam time when maintenance is already on, then reloads once it ends", async () => {
		server.status = ON;
		await open();
		expect(page()?.textContent).toContain("22:00, 30/12/2026");
		expect(page()?.textContent).toContain("00:00, 31/12/2026");
		expect(page()?.textContent).not.toContain("đang nhập dở");

		server.status = OFF;
		await flush(MAINTENANCE_POLL_ACTIVE_MS);
		expect(page()).toBeNull();
		expect(reload).toHaveBeenCalledTimes(1);
		expect(onReopen).not.toHaveBeenCalled();
	});

	it("covers an open tab as soon as the API refuses, and gives the typed text back", async () => {
		await open();
		const input = screen.getByLabelText<HTMLInputElement>("Ghi chú");
		fireEvent.change(input, { target: { value: "đang gõ" } });

		server.status = ON;
		server.api = () => json({ code: "MAINTENANCE", error: "x", ...HOURS }, 503);
		const response = await fetch("http://api.test/api/kernel");
		expect(await response.json()).toMatchObject({ code: "MAINTENANCE" });
		await flush();
		expect(page()?.textContent).toContain("đang nhập dở");

		server.status = OFF;
		fireEvent.click(screen.getByRole("button", { name: "Kiểm tra lại" }));
		await flush();
		expect(page()).toBeNull();
		expect(screen.getByLabelText("Ghi chú")).toBe(input);
		expect(input.value).toBe("đang gõ");
		expect(onReopen).toHaveBeenCalledTimes(1);
		expect(reload).not.toHaveBeenCalled();
	});

	it("covers an idle tab without any API call", async () => {
		await open();
		server.status = ON;
		await flush(MAINTENANCE_POLL_OPEN_MS);
		expect(page()).not.toBeNull();
	});

	it("asks for the status with the sign-in cookie", async () => {
		const network = globalThis.fetch;
		await open();
		expect(network).toHaveBeenCalledWith(
			"http://api.test/public/maintenance",
			expect.objectContaining({ credentials: "include", cache: "no-store" }),
		);
	});

	it("stays open for a read-only account whose write was refused", async () => {
		server.status = { ...OFF, readOnly: true };
		server.api = () =>
			json({ code: "MAINTENANCE", error: "x", readOnly: true, ...HOURS }, 503);
		await open();
		const response = await fetch("http://api.test/api/classes");
		expect(await response.json()).toMatchObject({ readOnly: true });
		await flush();
		expect(page()).toBeNull();
		await flush(MAINTENANCE_POLL_OPEN_MS);
		expect(page()).toBeNull();

		// Hết phiên thì phản hồi không còn dấu chỉ đọc, và trang bảo trì phải hiện.
		server.status = ON;
		server.api = () => json({ code: "MAINTENANCE", error: "x", ...HOURS }, 503);
		await fetch("http://api.test/api/kernel");
		await flush();
		expect(page()).not.toBeNull();
	});

	it("ignores 503 answers that mean something else", async () => {
		await open();
		for (const response of [
			() => json({ code: "SEPAY_DISABLED" }, 503),
			() => new Response("upstream down", { status: 503 }),
		]) {
			server.api = response;
			await fetch("http://api.test/api/bank-link");
			await flush();
			expect(page()).toBeNull();
		}
	});

	it("stays up when the status cannot be read", async () => {
		server.status = ON;
		await open();
		server.down = true;
		await flush(MAINTENANCE_POLL_ACTIVE_MS * 2);
		expect(page()).not.toBeNull();
	});

	it("does not trust an answer asked for before the API refused", async () => {
		await open();
		let answer: (response: Response) => void = () => {};
		stop();
		globalThis.fetch = vi.fn((input) =>
			String(input).endsWith("/public/maintenance")
				? new Promise<Response>((resolve) => {
						answer = resolve;
					})
				: Promise.resolve(
						json({ code: "MAINTENANCE", error: "x", ...HOURS }, 503),
					),
		);
		stop = watch.start("http://api.test");
		await fetch("http://api.test/api/kernel");
		await flush();
		answer(json(OFF));
		await flush();
		expect(page()).not.toBeNull();
	});

	it("says it is running late once the expected end has passed", async () => {
		server.status = ON;
		await open();
		expect(page()?.textContent).not.toContain("kéo dài hơn dự kiến");
		await flush(2 * 60 * 60 * 1000);
		expect(page()?.textContent).toContain("kéo dài hơn dự kiến");
	});

	it("keeps Escape and presses from reaching the forms underneath", async () => {
		await open();
		const underneath = vi.fn();
		// Như một ghi chú mở ra trước lúc bảo trì, nghe phím ngay trên `window`.
		window.addEventListener("keydown", underneath, true);
		document.addEventListener("pointerdown", underneath);
		server.status = ON;
		await flush(MAINTENANCE_POLL_OPEN_MS);
		expect(page()).not.toBeNull();
		fireEvent.keyDown(document.body, { key: "Escape" });
		fireEvent.pointerDown(screen.getByRole("button", { name: "Kiểm tra lại" }));
		expect(underneath).not.toHaveBeenCalled();

		server.status = OFF;
		await flush(MAINTENANCE_POLL_ACTIVE_MS);
		fireEvent.pointerDown(document.body);
		expect(underneath).toHaveBeenCalledTimes(1);
		window.removeEventListener("keydown", underneath, true);
		document.removeEventListener("pointerdown", underneath);
	});
});
