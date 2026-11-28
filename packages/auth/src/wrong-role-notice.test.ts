import { beforeEach, describe, expect, test } from "vitest";
import {
	clearWrongRoleNotice,
	markWrongRoleNotice,
	peekWrongRoleNotice,
	WRONG_ROLE_NOTICE_STORAGE_KEY,
} from "./wrong-role-notice";

describe("wrong-role notice flag", () => {
	const store = new Map<string, string>();

	beforeEach(() => {
		store.clear();
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: {
				getItem: (key: string) => store.get(key) ?? null,
				setItem: (key: string, value: string) => {
					store.set(key, value);
				},
				removeItem: (key: string) => {
					store.delete(key);
				},
			},
		});
	});

	test("mark then peek reads the flag and clear removes it", () => {
		expect(peekWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
		markWrongRoleNotice();
		expect(peekWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(true);
		clearWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY);
		expect(peekWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
	});

	test("storage failures are swallowed", () => {
		Object.defineProperty(globalThis, "sessionStorage", {
			configurable: true,
			value: {
				getItem: () => {
					throw new Error("denied");
				},
				setItem: () => {
					throw new Error("denied");
				},
				removeItem: () => {
					throw new Error("denied");
				},
			},
		});
		expect(() => markWrongRoleNotice()).not.toThrow();
		expect(peekWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
		expect(() =>
			clearWrongRoleNotice(WRONG_ROLE_NOTICE_STORAGE_KEY),
		).not.toThrow();
	});
});
