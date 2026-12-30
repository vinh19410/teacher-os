// @vitest-environment jsdom

import { AI_GRADING_CONFLICT_CODE } from "@teacher-os/api/contracts";
import { PLACEMENT_DRAFT_CONFLICT_CODE } from "@teacher-os/api/placement-test-contracts";
import { setMaintenanceForTest } from "@teacher-os/ui/lib/testing/set-maintenance";
import {
	act,
	cleanup,
	fireEvent,
	render,
	renderHook,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	GradingAutoSaveBadge,
	GradingDraftRecoveryBanner,
} from "@/components/grading/grading-auto-save-status";
import { HttpError } from "@/lib/kernel-load-state";

const useBlockerMock = vi.hoisted(() => vi.fn());
vi.mock("@tanstack/react-router", () => ({
	useBlocker: useBlockerMock,
}));

import {
	GRADING_AUTOSAVE_BACKUP_TTL_MS,
	GRADING_AUTOSAVE_DEBOUNCE_MS,
	GRADING_AUTOSAVE_STORAGE_PREFIX,
	GRADING_AUTOSAVE_WRITE_LOCKED_RETRY_MS,
	pruneExpiredGradingBackups,
	readGradingBackup,
	type SaveDraftResult,
	useGradingAutoSave,
	writeGradingBackup,
} from "./use-grading-auto-save";

interface SampleDraft {
	score: number;
	note: string;
}

function deferred<T>() {
	let resolve!: (val: T) => void;
	let reject!: (err: unknown) => void;
	const promise = new Promise<T>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

beforeEach(() => {
	localStorage.clear();
	useBlockerMock.mockReset();
});

afterEach(() => {
	cleanup();
	localStorage.clear();
	vi.useRealTimers();
	vi.restoreAllMocks();
});

describe("useGradingAutoSave (#1181)", () => {
	it("debounces edits by 1500ms, writes immediate localStorage backup, and clears backup once saved", async () => {
		vi.useFakeTimers();
		const saveDraft = vi.fn(
			async (
				_data: SampleDraft,
				version: number,
			): Promise<SaveDraftResult> => ({
				version: version + 1,
				savedAt: "2026-12-11T06:00:00.000Z",
			}),
		);

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:debounce-1",
				enabled: true,
				serverVersion: 0,
				saveDraft,
			}),
		);

		expect(result.current.status).toBe("idle");
		expect(result.current.hasUnsavedChanges).toBe(false);

		act(() => {
			result.current.scheduleSave({ score: 5, note: "a" });
		});
		expect(result.current.status).toBe("dirty");
		expect(result.current.hasUnsavedChanges).toBe(true);
		// Immediate local backup before debounce fires
		expect(readGradingBackup<SampleDraft>("attempt:debounce-1")?.data).toEqual({
			score: 5,
			note: "a",
		});

		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS - 100);
		});
		expect(saveDraft).not.toHaveBeenCalled();

		// Another edit resets debounce timer
		act(() => {
			result.current.scheduleSave({ score: 6.5, note: "ab" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS - 100);
		});
		expect(saveDraft).not.toHaveBeenCalled();

		await act(async () => {
			await vi.advanceTimersByTimeAsync(100);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);
		expect(saveDraft).toHaveBeenCalledWith({ score: 6.5, note: "ab" }, 0);
		expect(result.current.status).toBe("saved");
		expect(result.current.currentVersion).toBe(1);
		expect(result.current.hasUnsavedChanges).toBe(false);
		expect(readGradingBackup("attempt:debounce-1")).toBeNull();
	});

	it("enforces single-flight queue and drains queued edits sequentially with updated version (no self-409)", async () => {
		vi.useFakeTimers();
		const first = deferred<SaveDraftResult>();
		const second = deferred<SaveDraftResult>();
		let callCount = 0;
		const saveDraft = vi.fn(
			async (
				_data: SampleDraft,
				_version: number,
			): Promise<SaveDraftResult> => {
				callCount += 1;
				return callCount === 1 ? first.promise : second.promise;
			},
		);

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:single-flight",
				enabled: true,
				serverVersion: 1,
				saveDraft,
			}),
		);

		act(() => {
			result.current.scheduleSave({ score: 6, note: "first" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);
		expect(saveDraft).toHaveBeenNthCalledWith(
			1,
			{ score: 6, note: "first" },
			1,
		);
		expect(result.current.status).toBe("saving");

		// Edit twice while first request is still in flight
		act(() => {
			result.current.scheduleSave({ score: 6.5, note: "second" });
			result.current.scheduleSave({ score: 7, note: "third" });
		});
		// Must NOT send a concurrent second request
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS * 2);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);

		// Resolve first flight -> immediately drains latest queued edit with version 2
		await act(async () => {
			first.resolve({ version: 2, savedAt: "2026-12-11T06:01:00.000Z" });
			await Promise.resolve();
		});
		expect(saveDraft).toHaveBeenCalledTimes(2);
		expect(saveDraft).toHaveBeenNthCalledWith(
			2,
			{ score: 7, note: "third" },
			2,
		);

		await act(async () => {
			second.resolve({ version: 3, savedAt: "2026-12-11T06:02:00.000Z" });
			await Promise.resolve();
		});
		expect(result.current.status).toBe("saved");
		expect(result.current.currentVersion).toBe(3);
	});

	it("retries with 2s -> 5s -> 15s backoff on network failure and auto-flushes on online event", async () => {
		vi.useFakeTimers();
		let attempt = 0;
		const saveDraft = vi.fn(
			async (_data: SampleDraft, version: number): Promise<SaveDraftResult> => {
				attempt += 1;
				if (attempt <= 3) {
					throw new TypeError("Failed to fetch");
				}
				return { version: version + 1, savedAt: "2026-12-11T06:05:00.000Z" };
			},
		);

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:retry-backoff",
				enabled: true,
				serverVersion: 0,
				saveDraft,
			}),
		);

		act(() => {
			result.current.scheduleSave({ score: 7, note: "offline" });
		});
		// Initial attempt at 1500ms -> fails #1 -> schedules retry in 2000ms
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_500);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);
		expect(result.current.status).toBe("error");
		expect(
			readGradingBackup<SampleDraft>("attempt:retry-backoff")?.data.note,
		).toBe("offline");

		// After 1999ms: still waiting
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_999);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);

		// At +2000ms: retry #1 -> fails #2 -> schedules retry in 5000ms
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1);
		});
		expect(saveDraft).toHaveBeenCalledTimes(2);
		expect(result.current.status).toBe("error");

		// At +5000ms: retry #2 -> fails #3 -> schedules retry in 15000ms
		await act(async () => {
			await vi.advanceTimersByTimeAsync(5_000);
		});
		expect(saveDraft).toHaveBeenCalledTimes(3);
		expect(result.current.status).toBe("error");

		// Browser emits `online` before 15s backoff expires -> flushes immediately!
		await act(async () => {
			window.dispatchEvent(new Event("online"));
			await Promise.resolve();
		});
		expect(saveDraft).toHaveBeenCalledTimes(4);
		expect(result.current.status).toBe("saved");
		expect(result.current.currentVersion).toBe(1);
	});

	it("keeps the draft and retries every minute until a locked account is writable again", async () => {
		vi.useFakeTimers();
		let locked = true;
		const saveDraft = vi.fn(
			async (_data: SampleDraft, version: number): Promise<SaveDraftResult> => {
				if (locked) throw new HttpError(423, "locked");
				return { version: version + 1 };
			},
		);
		const storageKey = "attempt:locked-1";
		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey,
				enabled: true,
				serverVersion: 0,
				saveDraft,
			}),
		);
		const draft = { score: 7, note: "Viết tốt" };
		act(() => result.current.scheduleSave(draft));
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		// Lâu hơn hẳn số lượt thử lại của lỗi mạng.
		for (let minute = 0; minute < 6; minute += 1) {
			await act(async () => {
				await vi.advanceTimersByTimeAsync(
					GRADING_AUTOSAVE_WRITE_LOCKED_RETRY_MS,
				);
			});
		}
		expect(saveDraft).toHaveBeenCalledTimes(7);
		expect(result.current.status).toBe("error");
		expect(readGradingBackup<SampleDraft>(storageKey)?.data).toEqual(draft);

		locked = false;
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_WRITE_LOCKED_RETRY_MS);
		});
		expect(saveDraft).toHaveBeenLastCalledWith(draft, 0);
		expect(result.current.status).toBe("saved");
		expect(readGradingBackup<SampleDraft>(storageKey)).toBeNull();
	});

	it("saves the pending draft once maintenance ends, long after the retries ran out", async () => {
		vi.useFakeTimers();
		await setMaintenanceForTest(true);
		let closed = true;
		const saveDraft = vi.fn(
			async (_data: SampleDraft, version: number): Promise<SaveDraftResult> => {
				if (closed) throw new HttpError(503, "maintenance");
				return { version: version + 1 };
			},
		);
		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:maintenance-1",
				enabled: true,
				serverVersion: 0,
				saveDraft,
			}),
		);
		const draft = { score: 7, note: "Viết tốt" };
		act(() => result.current.scheduleSave(draft));
		await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
		const refused = saveDraft.mock.calls.length;
		expect(result.current.status).toBe("error");

		closed = false;
		await act(async () => {
			await setMaintenanceForTest(false);
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(saveDraft).toHaveBeenCalledTimes(refused + 1);
		expect(saveDraft).toHaveBeenLastCalledWith(draft, 0);
		expect(result.current.status).toBe("saved");
	});

	it("surfaces newer localStorage backup (TTL 7d) without silently overwriting, prunes expired entries, and supports restore/dismiss", () => {
		const now = Date.now();
		writeGradingBackup(
			"attempt:expired",
			{ score: 4, note: "stale" },
			0,
			now - GRADING_AUTOSAVE_BACKUP_TTL_MS - 1_000,
		);
		writeGradingBackup(
			"attempt:recover-1",
			{ score: 7.5, note: "local newer" },
			1,
			now,
		);

		pruneExpiredGradingBackups(now);
		expect(
			localStorage.getItem(`${GRADING_AUTOSAVE_STORAGE_PREFIX}attempt:expired`),
		).toBeNull();

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:recover-1",
				enabled: true,
				serverVersion: 1,
				serverUpdatedAt: new Date(now - 60_000).toISOString(),
				serverBaseline: { score: 6, note: "server older" },
				saveDraft: vi.fn(async () => ({ version: 2 })),
			}),
		);

		expect(result.current.recoveryBackup?.data).toEqual({
			score: 7.5,
			note: "local newer",
		});

		let restored: SampleDraft | null = null;
		act(() => {
			restored = result.current.restoreBackup();
		});
		expect(restored).toEqual({ score: 7.5, note: "local newer" });
		expect(result.current.recoveryBackup).toBeNull();
	});

	it("prepareForPublish waits for in-flight draft save (up to 3s) and returns latest version, or times out cleanly", async () => {
		vi.useFakeTimers();
		const slowFlight = deferred<SaveDraftResult>();
		const saveDraft = vi.fn(() => slowFlight.promise);

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:prep-publish",
				enabled: true,
				serverVersion: 2,
				publishFlushTimeoutMs: 3_000,
				saveDraft,
			}),
		);

		act(() => {
			result.current.scheduleSave({ score: 8, note: "in-flight" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		expect(result.current.status).toBe("saving");

		let prepPromise!: Promise<{
			version: number;
			conflict: boolean;
			timedOut: boolean;
		}>;
		act(() => {
			prepPromise = result.current.prepareForPublish();
		});

		await act(async () => {
			slowFlight.resolve({ version: 3, savedAt: "2026-12-11T06:10:00.000Z" });
			await Promise.resolve();
		});
		const prep = await prepPromise;
		expect(prep).toEqual({ version: 3, conflict: false, timedOut: false });

		// Test timeout path (never-resolving request)
		const hungFlight = deferred<SaveDraftResult>();
		const hungSave = vi.fn(() => hungFlight.promise);
		const { result: hungResult } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:prep-timeout",
				enabled: true,
				serverVersion: 4,
				publishFlushTimeoutMs: 3_000,
				saveDraft: hungSave,
			}),
		);
		act(() => {
			hungResult.current.scheduleSave({ score: 8, note: "hung" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		let timedOutPrep!: {
			version: number;
			conflict: boolean;
			timedOut: boolean;
		};
		await act(async () => {
			const p = hungResult.current.prepareForPublish();
			await vi.advanceTimersByTimeAsync(3_000);
			timedOutPrep = await p;
		});
		expect(timedOutPrep).toEqual({
			version: 4,
			conflict: false,
			timedOut: true,
		});
	});

	it("handles 409 DRAFT_VERSION_CONFLICT and E-selfomy-alignment-011 without retrying and preserves local backup", async () => {
		vi.useFakeTimers();
		const onConflict = vi.fn();
		const saveDraft = vi.fn(async () => {
			throw new HttpError(409, "conflict", {
				code: PLACEMENT_DRAFT_CONFLICT_CODE,
			});
		});

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "placement:conflict-1",
				enabled: true,
				serverVersion: 1,
				saveDraft,
				onConflict,
			}),
		);

		act(() => {
			result.current.scheduleSave({ score: 6, note: "my edits" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		expect(result.current.status).toBe("conflict");
		expect(onConflict).toHaveBeenCalledTimes(1);
		expect(
			readGradingBackup<SampleDraft>("placement:conflict-1")?.data.note,
		).toBe("my edits");

		// Must NOT retry after 409
		await act(async () => {
			await vi.advanceTimersByTimeAsync(30_000);
		});
		expect(saveDraft).toHaveBeenCalledTimes(1);

		// Also recognizes AI_GRADING_CONFLICT_CODE (E-selfomy-alignment-011)
		const e011Save = vi.fn(async () => {
			throw new HttpError(409, "conflict", {
				reason: AI_GRADING_CONFLICT_CODE,
			});
		});
		const { result: e011Result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:conflict-e011",
				enabled: true,
				serverVersion: 2,
				saveDraft: e011Save,
			}),
		);
		act(() => {
			e011Result.current.scheduleSave({ score: 5, note: "e011" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		expect(e011Result.current.status).toBe("conflict");
	});

	it("attaches beforeunload and TanStack Router useBlocker only when unsaved changes exist", async () => {
		vi.useFakeTimers();
		const addSpy = vi.spyOn(window, "addEventListener");
		const saveDraft = vi.fn(async () => ({
			version: 1,
			savedAt: "2026-12-11T06:15:00.000Z",
		}));

		const { result } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:blocker-1",
				enabled: true,
				serverVersion: 0,
				saveDraft,
			}),
		);

		expect(useBlockerMock).toHaveBeenLastCalledWith(
			expect.objectContaining({ disabled: true, enableBeforeUnload: false }),
		);
		expect(addSpy.mock.calls.some((c) => c[0] === "beforeunload")).toBe(false);

		act(() => {
			result.current.scheduleSave({ score: 6, note: "dirty" });
		});
		expect(useBlockerMock).toHaveBeenLastCalledWith(
			expect.objectContaining({ disabled: false, enableBeforeUnload: false }),
		);
		expect(addSpy.mock.calls.some((c) => c[0] === "beforeunload")).toBe(true);

		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});
		expect(result.current.status).toBe("saved");
		expect(useBlockerMock).toHaveBeenLastCalledWith(
			expect.objectContaining({ disabled: true }),
		);
	});

	it("DEFECT-2(a): does not flash recovery banner during single-flight drain or when server normalizes saved data in onSaved", async () => {
		vi.useFakeTimers();
		const first = deferred<SaveDraftResult>();
		const second = deferred<SaveDraftResult>();
		let calls = 0;
		const saveDraft = vi.fn(() => {
			calls += 1;
			return calls === 1 ? first.promise : second.promise;
		});

		const { result, rerender } = renderHook(
			({
				serverVersion,
				serverUpdatedAt,
				serverBaseline,
			}: {
				serverVersion: number;
				serverUpdatedAt: string | null;
				serverBaseline: SampleDraft;
			}) =>
				useGradingAutoSave<SampleDraft>({
					storageKey: "placement:no-false-banner",
					enabled: true,
					serverVersion,
					serverUpdatedAt,
					serverBaseline,
					saveDraft,
					onSaved: (res, data) => {
						// Backup must already be cleared before onSaved runs
						expect(readGradingBackup("placement:no-false-banner")).toBeNull();
						// Simulate parent updating React Query cache with normalized server payload
						rerender({
							serverVersion: res.version,
							serverUpdatedAt: res.savedAt ?? null,
							serverBaseline: { ...data, note: `${data.note} [normalized]` },
						});
					},
				}),
			{
				initialProps: {
					serverVersion: 0,
					serverUpdatedAt: null as string | null,
					serverBaseline: { score: 0, note: "" },
				},
			},
		);

		act(() => {
			result.current.scheduleSave({ score: 6, note: "A" });
		});
		await act(async () => {
			await vi.advanceTimersByTimeAsync(GRADING_AUTOSAVE_DEBOUNCE_MS);
		});

		// Edit "AB" while flight 1 is still in-flight
		act(() => {
			result.current.scheduleSave({ score: 6.5, note: "AB" });
		});

		// Simulate parent props changing mid-flight (e.g. from external refetch/sync)
		rerender({
			serverVersion: 1,
			serverUpdatedAt: "2026-12-11T06:00:00.000Z",
			serverBaseline: { score: 6, note: "A" },
		});
		expect(result.current.recoveryBackup).toBeNull();

		// Resolve flight 1 -> drains flight 2 ("AB"); recovery banner must stay null
		await act(async () => {
			first.resolve({ version: 1, savedAt: "2026-12-11T06:00:00.000Z" });
			await Promise.resolve();
		});
		expect(result.current.recoveryBackup).toBeNull();
		expect(saveDraft).toHaveBeenCalledTimes(2);

		// Resolve flight 2 -> onSaved updates baseline with normalized payload -> banner still null
		await act(async () => {
			second.resolve({ version: 2, savedAt: "2026-12-11T06:01:00.000Z" });
			await Promise.resolve();
		});
		expect(result.current.status).toBe("saved");
		expect(result.current.recoveryBackup).toBeNull();
		expect(readGradingBackup("placement:no-false-banner")).toBeNull();
	});

	it("DEFECT-2(b): when serverUpdatedAt is null, only surfaces backup if backup.version >= serverVersion", () => {
		const now = Date.now();
		// Stale backup from older version (1 < serverVersion 2) -> MUST NOT trigger recovery banner
		writeGradingBackup(
			"attempt:stale-ver",
			{ score: 5, note: "old version local" },
			1,
			now,
		);
		const { result: staleResult } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:stale-ver",
				enabled: true,
				serverVersion: 2,
				serverUpdatedAt: null,
				serverBaseline: { score: 7, note: "newer server" },
				saveDraft: vi.fn(async () => ({ version: 3 })),
			}),
		);
		expect(staleResult.current.recoveryBackup).toBeNull();

		// Same-version unsaved local backup (2 >= serverVersion 2) -> MUST surface recovery banner
		writeGradingBackup(
			"attempt:same-ver",
			{ score: 7.5, note: "unsaved local on v2" },
			2,
			now,
		);
		const { result: freshResult } = renderHook(() =>
			useGradingAutoSave<SampleDraft>({
				storageKey: "attempt:same-ver",
				enabled: true,
				serverVersion: 2,
				serverUpdatedAt: null,
				serverBaseline: { score: 7, note: "server v2" },
				saveDraft: vi.fn(async () => ({ version: 3 })),
			}),
		);
		expect(freshResult.current.recoveryBackup?.data).toEqual({
			score: 7.5,
			note: "unsaved local on v2",
		});
	});
});

describe("GradingAutoSaveBadge & GradingDraftRecoveryBanner (#1181)", () => {
	it("renders all 6 status states with A11y focus-ring buttons", () => {
		const onRetry = vi.fn();
		const onReload = vi.fn();

		const { rerender } = render(
			<GradingAutoSaveBadge status="idle" lastSavedAt={null} />,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa có thay đổi",
		);

		rerender(<GradingAutoSaveBadge status="dirty" lastSavedAt={null} />);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Chưa lưu...",
		);

		rerender(<GradingAutoSaveBadge status="saving" lastSavedAt={null} />);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Đang lưu...",
		);

		rerender(
			<GradingAutoSaveBadge
				status="saved"
				lastSavedAt="2026-12-11T08:05:00.000Z"
			/>,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toMatch(
			/Đã lưu lúc \d{2}:\d{2}/,
		);

		rerender(
			<GradingAutoSaveBadge
				status="error"
				lastSavedAt={null}
				onRetry={onRetry}
			/>,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Lỗi lưu — đã giữ tạm",
		);
		const retryBtn = screen.getByTestId("autosave-retry-btn");
		expect(retryBtn.className).toContain(
			"focus-visible:shadow-[var(--focus-ring)]",
		);
		fireEvent.click(retryBtn);
		expect(onRetry).toHaveBeenCalledTimes(1);

		rerender(
			<GradingAutoSaveBadge
				status="conflict"
				lastSavedAt={null}
				onReload={onReload}
			/>,
		);
		expect(screen.getByTestId("grading-autosave-badge").textContent).toContain(
			"Xung đột phiên bản",
		);
		const reloadBtn = screen.getByTestId("autosave-reload-btn");
		expect(reloadBtn.className).toContain(
			"focus-visible:shadow-[var(--focus-ring)]",
		);
		fireEvent.click(reloadBtn);
		expect(onReload).toHaveBeenCalledTimes(1);
	});

	it("renders recovery banner with accessible restore & dismiss actions", () => {
		const onRestore = vi.fn();
		const onDismiss = vi.fn();
		render(
			<GradingDraftRecoveryBanner
				savedAt={Date.now()}
				onRestore={onRestore}
				onDismiss={onDismiss}
			/>,
		);
		const restoreBtn = screen.getByTestId("restore-local-draft-btn");
		const dismissBtn = screen.getByTestId("dismiss-local-draft-btn");
		expect(restoreBtn.className).toContain(
			"focus-visible:shadow-[var(--focus-ring)]",
		);
		expect(dismissBtn.className).toContain(
			"focus-visible:shadow-[var(--focus-ring)]",
		);
		fireEvent.click(restoreBtn);
		fireEvent.click(dismissBtn);
		expect(onRestore).toHaveBeenCalledTimes(1);
		expect(onDismiss).toHaveBeenCalledTimes(1);
	});
});
