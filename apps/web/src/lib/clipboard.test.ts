// @vitest-environment jsdom

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { copyTextToClipboard } from "./clipboard";

let originalClipboardDescriptor: PropertyDescriptor | undefined;

beforeEach(() => {
	originalClipboardDescriptor = Object.getOwnPropertyDescriptor(
		navigator,
		"clipboard",
	);
});

afterEach(() => {
	if (originalClipboardDescriptor) {
		Object.defineProperty(navigator, "clipboard", originalClipboardDescriptor);
	} else {
		Reflect.deleteProperty(navigator, "clipboard");
	}
	vi.restoreAllMocks();
});

describe("copyTextToClipboard", () => {
	it("returns 'copied' when navigator.clipboard.writeText resolves", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});

		const result = await copyTextToClipboard("https://zoom.us/j/123456789");

		expect(result).toBe("copied");
		expect(writeText).toHaveBeenCalledWith("https://zoom.us/j/123456789");
	});

	it("returns 'blocked' without throwing when writeText rejects", async () => {
		const writeText = vi
			.fn()
			.mockRejectedValue(new DOMException("Not allowed", "NotAllowedError"));
		Object.defineProperty(navigator, "clipboard", {
			value: { writeText },
			configurable: true,
		});

		await expect(
			copyTextToClipboard("https://zoom.us/j/123456789"),
		).resolves.toBe("blocked");
		expect(writeText).toHaveBeenCalledWith("https://zoom.us/j/123456789");
	});

	it("returns 'unsupported' when navigator.clipboard is missing or lacks writeText", async () => {
		Object.defineProperty(navigator, "clipboard", {
			value: undefined,
			configurable: true,
		});
		await expect(
			copyTextToClipboard("https://zoom.us/j/123456789"),
		).resolves.toBe("unsupported");

		Object.defineProperty(navigator, "clipboard", {
			value: {},
			configurable: true,
		});
		await expect(
			copyTextToClipboard("https://zoom.us/j/123456789"),
		).resolves.toBe("unsupported");
	});
});
