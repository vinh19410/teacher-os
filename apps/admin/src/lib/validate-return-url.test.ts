import { describe, expect, it } from "vitest";
import { DEFAULT_RETURN_URL, validateReturnUrl } from "./validate-return-url";

describe("admin validateReturnUrl", () => {
	it("defaults to /platform for empty or root inputs", () => {
		expect(DEFAULT_RETURN_URL).toBe("/platform");
		expect(validateReturnUrl(undefined)).toBe("/platform");
		expect(validateReturnUrl(null)).toBe("/platform");
		expect(validateReturnUrl("")).toBe("/platform");
		expect(validateReturnUrl("/")).toBe("/platform");
	});

	it("accepts valid /platform paths with query and hash", () => {
		expect(validateReturnUrl("/platform")).toBe("/platform");
		expect(validateReturnUrl("/platform/")).toBe("/platform/");
		expect(validateReturnUrl("/platform/library/tests")).toBe(
			"/platform/library/tests",
		);
		expect(validateReturnUrl("/platform/library/tests?page=2#top")).toBe(
			"/platform/library/tests?page=2#top",
		);
	});

	it("rejects cross-role paths, open redirects, traversal, and control chars", () => {
		expect(validateReturnUrl("/teacher/classes")).toBe("/platform");
		expect(validateReturnUrl("/student")).toBe("/platform");
		expect(validateReturnUrl("/library/tests")).toBe("/platform");
		expect(validateReturnUrl("//evil.com/admin")).toBe("/platform");
		expect(validateReturnUrl("/\\evil.com")).toBe("/platform");
		expect(validateReturnUrl("https://evil.com/admin")).toBe("/platform");
		expect(validateReturnUrl("javascript:alert(1)")).toBe("/platform");
		expect(validateReturnUrl("/platform/../teacher")).toBe("/platform");
		expect(validateReturnUrl("/platform/library%0d%0a")).toBe("/platform");
	});
});
