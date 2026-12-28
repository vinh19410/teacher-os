import { WRITE_LOCKED_ERROR } from "@teacher-os/api/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HttpError } from "./kernel-load-state";
import { planDirectOutcome, reportDirectOutcome } from "./kernel-outcome";
import type { KernelCommandResult } from "./repos/kernel";
import {
	installWriteLockNotice,
	isWriteLockedError,
	WRITE_LOCKED_MESSAGE,
	WRITE_LOCKED_TOAST_ID,
} from "./write-lock";

const toast = vi.hoisted(() => ({
	success: vi.fn(),
	error: vi.fn(),
	info: vi.fn(),
	warning: vi.fn(),
}));
vi.mock("sonner", () => ({ toast }));

beforeEach(() => {
	vi.clearAllMocks();
});

const json = (status: number, body: unknown) =>
	new Response(JSON.stringify(body), { status });

describe("installWriteLockNotice", () => {
	it("explains a locked write once and hands the response on untouched", async () => {
		const target = {
			fetch: vi.fn(async () => json(423, WRITE_LOCKED_ERROR)),
		};
		const uninstall = installWriteLockNotice(target);
		const response = await target.fetch();
		await target.fetch();
		expect(await response.json()).toEqual(WRITE_LOCKED_ERROR);
		// Cùng id nên lần sau thay lần trước, không chồng thêm thông báo.
		expect(toast.error.mock.calls).toEqual(
			Array.from({ length: 2 }, () => [
				WRITE_LOCKED_MESSAGE,
				expect.objectContaining({ id: WRITE_LOCKED_TOAST_ID }),
			]),
		);
		uninstall();
		await target.fetch();
		expect(toast.error).toHaveBeenCalledTimes(2);
	});

	it("stays silent for every other answer and for a lost connection", async () => {
		for (const status of [200, 401, 403, 409, 500]) {
			const target = { fetch: vi.fn(async () => json(status, {})) };
			installWriteLockNotice(target);
			await target.fetch();
		}
		const offline = {
			fetch: vi.fn(async (): Promise<Response> => {
				throw new TypeError("Failed to fetch");
			}),
		};
		installWriteLockNotice(offline);
		await expect(offline.fetch()).rejects.toThrow("Failed to fetch");
		expect(toast.error).not.toHaveBeenCalled();
	});
});

describe("locked kernel writes", () => {
	const error = new HttpError(423, "locked", { code: WRITE_LOCKED_ERROR.code });
	const result: KernelCommandResult = {
		kind: "definite-failure",
		status: 423,
		error,
	};

	it("recognizes the refusal by its status", () => {
		expect(isWriteLockedError(error)).toBe(true);
		expect(isWriteLockedError(new HttpError(403, "no"))).toBe(false);
		expect(isWriteLockedError(new TypeError("Failed to fetch"))).toBe(false);
	});

	it("reports the reason in the same notice and does not reload", async () => {
		expect(planDirectOutcome(result, "Đã lưu.")).toMatchObject({
			message: WRITE_LOCKED_MESSAGE,
			reconcile: "none",
		});
		const refresh = vi.fn(async () => true);
		await reportDirectOutcome(result, "Đã lưu.", refresh);
		expect(toast.error).toHaveBeenCalledWith(WRITE_LOCKED_MESSAGE, {
			id: WRITE_LOCKED_TOAST_ID,
		});
		expect(refresh).not.toHaveBeenCalled();
	});
});
