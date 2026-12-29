// @vitest-environment jsdom
import { afterEach, expect, it, vi } from "vitest";
import {
	acceptStaffInvitation,
	lookupStaffInvitation,
	StaffInvitationRequestError,
} from "./staff-invitation-api";

afterEach(() => {
	vi.restoreAllMocks();
	vi.unstubAllGlobals();
});

it("gives up on a request that never answers", async () => {
	const timeout = new AbortController();
	const timeoutSpy = vi
		.spyOn(AbortSignal, "timeout")
		.mockReturnValue(timeout.signal);
	vi.stubGlobal(
		"fetch",
		vi.fn(
			(_url: string, init: RequestInit) =>
				new Promise((_resolve, reject) => {
					init.signal?.addEventListener("abort", () =>
						reject(init.signal?.reason),
					);
				}),
		),
	);
	const request = lookupStaffInvitation("token");
	timeout.abort(new DOMException("timeout", "TimeoutError"));
	await expect(request).rejects.toBeInstanceOf(StaffInvitationRequestError);
	expect(timeoutSpy.mock.calls[0]?.[0]).toBeLessThanOrEqual(30_000);
});

it("says the account is being moved when the server refuses the write", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Response.json({ code: "WRITE_LOCKED", error: "x" }, { status: 423 }),
		),
	);
	await expect(acceptStaffInvitation("token")).rejects.toMatchObject({
		code: null,
		message: expect.stringContaining("đang được chuyển"),
	});
});

it("says the system is under maintenance when the API refuses for that reason", async () => {
	vi.stubGlobal(
		"fetch",
		vi.fn(async () =>
			Response.json({ code: "MAINTENANCE", error: "x" }, { status: 503 }),
		),
	);
	await expect(acceptStaffInvitation("token")).rejects.toMatchObject({
		code: null,
		message: expect.stringContaining("đang bảo trì"),
	});
});
