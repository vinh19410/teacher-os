// @vitest-environment jsdom

import { act, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toastMock = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("sonner", () => ({ toast: toastMock }));

import {
	COPY_FEEDBACK_DURATION_MS,
	useClassMaterialCopyLink,
} from "./use-class-material-copy-link";

function setClipboard(writeText: ((text: string) => Promise<void>) | null) {
	Object.defineProperty(navigator, "clipboard", {
		configurable: true,
		value: writeText ? { writeText } : undefined,
	});
}

describe("useClassMaterialCopyLink", () => {
	beforeEach(() => {
		vi.useFakeTimers();
		toastMock.success.mockReset();
		toastMock.error.mockReset();
	});

	afterEach(() => {
		vi.useRealTimers();
		vi.restoreAllMocks();
	});

	it("copies canonical URL, shows toast & live status, and resets after 2000ms", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setClipboard(writeText);

		const { result } = renderHook(
			({ classId }) => useClassMaterialCopyLink(classId),
			{ initialProps: { classId: "cl-1" } },
		);

		await act(async () => {
			await result.current.copyMaterialLink({
				id: "mat-1",
				title: "Đề cương PDF",
			});
		});

		expect(writeText).toHaveBeenCalledWith(
			`${window.location.origin}/student/classes/cl-1/materials/mat-1`,
		);
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-1",
		});
		expect(result.current.copyLiveStatus).toBe(
			"Đã sao chép link tài liệu Đề cương PDF.",
		);
		expect(toastMock.success).toHaveBeenCalledWith(
			'Đã sao chép link "Đề cương PDF".',
		);

		act(() => {
			vi.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS - 1);
		});
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-1",
		});

		act(() => {
			vi.advanceTimersByTime(1);
		});
		expect(result.current.copiedTarget).toBeNull();
		expect(result.current.copyLiveStatus).toBe("");
	});

	it("clears and re-announces copyLiveStatus on 0ms tick when re-clicking same material and extends timer", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setClipboard(writeText);

		const { result } = renderHook(() => useClassMaterialCopyLink("cl-1"));

		await act(async () => {
			await result.current.copyMaterialLink({
				id: "mat-1",
				title: "Bài đọc 1",
			});
		});
		expect(result.current.copyLiveStatus).toBe(
			"Đã sao chép link tài liệu Bài đọc 1.",
		);

		act(() => {
			vi.advanceTimersByTime(1500);
		});

		await act(async () => {
			await result.current.copyMaterialLink({
				id: "mat-1",
				title: "Bài đọc 1",
			});
		});
		expect(result.current.copyLiveStatus).toBe("");
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-1",
		});

		act(() => {
			vi.advanceTimersByTime(0);
		});
		expect(result.current.copyLiveStatus).toBe(
			"Đã sao chép link tài liệu Bài đọc 1.",
		);

		// Old 2000ms window (500ms left) must NOT clear the extended timer.
		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-1",
		});

		act(() => {
			vi.advanceTimersByTime(1000);
		});
		expect(result.current.copiedTarget).toBeNull();
		expect(result.current.copyLiveStatus).toBe("");
	});

	it("ignores stale clipboard resolution when clicking A then B quickly", async () => {
		let resolveA!: () => void;
		let resolveB!: () => void;
		const writeText = vi
			.fn()
			.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						resolveA = resolve;
					}),
			)
			.mockImplementationOnce(
				() =>
					new Promise<void>((resolve) => {
						resolveB = resolve;
					}),
			);
		setClipboard(writeText);

		const { result } = renderHook(() => useClassMaterialCopyLink("cl-1"));

		let pA!: Promise<void>;
		let pB!: Promise<void>;
		act(() => {
			pA = result.current.copyMaterialLink({ id: "mat-a", title: "A" });
			pB = result.current.copyMaterialLink({ id: "mat-b", title: "B" });
		});

		await act(async () => {
			resolveB();
			await pB;
		});
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-b",
		});

		await act(async () => {
			resolveA();
			await pA;
		});
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-b",
		});
		expect(result.current.copyLiveStatus).toBe("Đã sao chép link tài liệu B.");
		expect(toastMock.success).toHaveBeenCalledTimes(1);
		expect(toastMock.success).toHaveBeenCalledWith('Đã sao chép link "B".');
	});

	it("clears both reset timer and liveAnnounce timer on unmount", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setClipboard(writeText);
		const clearTimeoutSpy = vi.spyOn(window, "clearTimeout");

		const { result, unmount } = renderHook(() =>
			useClassMaterialCopyLink("cl-1"),
		);

		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});
		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});

		const callsBeforeUnmount = clearTimeoutSpy.mock.calls.length;
		unmount();
		expect(clearTimeoutSpy.mock.calls.length).toBeGreaterThanOrEqual(
			callsBeforeUnmount + 2,
		);
		act(() => {
			vi.advanceTimersByTime(COPY_FEEDBACK_DURATION_MS + 100);
		});
	});

	it("clears feedback when classId changes and supports exact clearIfMatches", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setClipboard(writeText);

		const { result, rerender } = renderHook(
			({ classId }) => useClassMaterialCopyLink(classId),
			{ initialProps: { classId: "cl-1" } },
		);

		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});

		// Mismatched class or material does not clear.
		act(() => {
			result.current.clearIfMatches("cl-2", "mat-1");
			result.current.clearIfMatches("cl-1", "mat-2");
		});
		expect(result.current.copiedTarget).toEqual({
			classId: "cl-1",
			materialId: "mat-1",
		});

		// Exact match clears.
		act(() => {
			result.current.clearIfMatches("cl-1", "mat-1");
		});
		expect(result.current.copiedTarget).toBeNull();
		expect(result.current.copyLiveStatus).toBe("");

		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});
		rerender({ classId: "cl-2" });
		expect(result.current.copiedTarget).toBeNull();
		expect(result.current.copyLiveStatus).toBe("");
	});

	it("shows error toast and clears previous state on invalid URL, missing clipboard, or rejected writeText", async () => {
		const writeText = vi.fn().mockResolvedValue(undefined);
		setClipboard(writeText);

		const { result } = renderHook(() => useClassMaterialCopyLink("cl-1"));

		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});
		expect(result.current.copiedTarget).not.toBeNull();

		await act(async () => {
			await result.current.copyMaterialLink({ id: "../bad", title: "Bad" });
		});
		expect(result.current.copiedTarget).toBeNull();
		expect(result.current.copyLiveStatus).toBe("");
		expect(toastMock.error).toHaveBeenLastCalledWith(
			"Không thể tạo link cho tài liệu này.",
		);

		setClipboard(null);
		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});
		expect(toastMock.error).toHaveBeenLastCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);

		setClipboard(vi.fn().mockRejectedValue(new Error("denied")));
		await act(async () => {
			await result.current.copyMaterialLink({ id: "mat-1", title: "Doc" });
		});
		expect(toastMock.error).toHaveBeenLastCalledWith(
			"Trình duyệt không cho phép sao chép tự động.",
		);
		expect(result.current.copiedTarget).toBeNull();
	});
});
