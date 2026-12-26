import { afterEach, beforeEach, describe, expect, test } from "vitest";
import {
	markWrongRoleNotice,
	WRONG_ROLE_NOTICE_STORAGE_KEY,
} from "./wrong-role-notice";

describe("wrong-role notice flag", () => {
	const store = new Map<string, string>();
	const originalSessionStorage = Object.getOwnPropertyDescriptor(
		globalThis,
		"sessionStorage",
	);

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

	afterEach(() => {
		if (originalSessionStorage) {
			Object.defineProperty(
				globalThis,
				"sessionStorage",
				originalSessionStorage,
			);
		} else {
			Reflect.deleteProperty(globalThis, "sessionStorage");
		}
	});

	test("mark stores the flag under WRONG_ROLE_NOTICE_STORAGE_KEY", () => {
		expect(store.has(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe(false);
		markWrongRoleNotice();
		expect(store.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("1");

		markWrongRoleNotice("teacher");
		expect(store.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("teacher");

		markWrongRoleNotice("student");
		expect(store.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("student");

		markWrongRoleNotice("admin");
		expect(store.get(WRONG_ROLE_NOTICE_STORAGE_KEY)).toBe("admin");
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
	});
});
