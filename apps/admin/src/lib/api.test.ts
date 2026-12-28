import { afterEach, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth-client", () => ({
	authClient: {},
	getServerUrl: () => "",
}));

import { apiJson } from "@/lib/api";
import { isNetworkError, NETWORK_ERROR_MESSAGE } from "@/lib/network-error";
import { HttpError, isHttpError } from "@/lib/query-client";

afterEach(() => vi.unstubAllGlobals());

const failWith = (error: unknown) => {
	vi.stubGlobal("fetch", () => Promise.reject(error));
	return apiJson("/api/admin/me").catch((caught: unknown) => caught);
};

describe("apiJson when no answer arrives", () => {
	it("explains a lost connection in Vietnamese and keeps the cause", async () => {
		const cause = new TypeError("Failed to fetch");
		const error = await failWith(cause);
		expect(error).toMatchObject({ message: NETWORK_ERROR_MESSAGE, cause });
		expect(isNetworkError(error)).toBe(true);
		// Khu Trung tâm coi lỗi có mã trạng thái là câu trả lời thật của máy chủ.
		expect(isHttpError(error)).toBe(false);
	});

	it("passes a cancelled request through untouched", async () => {
		const aborted = new DOMException("aborted", "AbortError");
		expect(await failWith(aborted)).toBe(aborted);
	});

	it("tells a lost connection apart from a refusal", () => {
		expect(isNetworkError(new HttpError(0, "no answer"))).toBe(true);
		expect(isNetworkError(new HttpError(409, "conflict"))).toBe(false);
	});
});
