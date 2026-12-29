// @vitest-environment jsdom
import { QUIZ_ANSWER_VALUE_MAX } from "@teacher-os/api/contracts";
import { setMaintenanceForTest } from "@teacher-os/ui/lib/testing/set-maintenance";
import { act, cleanup, renderHook } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	createQuizAttemptStore,
	QUIZ_AUTOSAVE_DEBOUNCE_MS,
	QUIZ_DRAIN_MAX_WAVES,
	type QuizAnswerSender,
	quizAttemptEssayMirrorKey,
	quizAttemptMirrorKey,
	useQuizAttemptStore,
} from "@/lib/quiz-attempt-store";

function memoryStorage(initial: Record<string, string> = {}) {
	const stored = new Map(Object.entries(initial));
	return {
		getItem: (key: string) => stored.get(key) ?? null,
		setItem: (key: string, value: string) => void stored.set(key, value),
		removeItem: (key: string) => void stored.delete(key),
	};
}

function deferred() {
	let resolve!: () => void;
	let reject!: (error: unknown) => void;
	const promise = new Promise<void>((res, rej) => {
		resolve = res;
		reject = rej;
	});
	return { promise, resolve, reject };
}

const statusError = (status: number) =>
	Object.assign(new Error(`http ${status}`), { status });

function makeStore(
	overrides: Partial<{
		attemptId: string;
		send: QuizAnswerSender;
		serverAnswers: Record<string, string>;
		stored: Record<string, string>;
		onAuthError: () => void;
		onAlreadySubmitted: () => void;
		onAttemptMissing: () => void;
		valueMax: number;
		isPaused: () => boolean;
	}> = {},
) {
	const attemptId = overrides.attemptId ?? `attempt-${crypto.randomUUID()}`;
	const storage = memoryStorage(overrides.stored);
	const send = vi.fn(
		overrides.send ?? ((): Promise<void> => Promise.resolve()),
	);
	const store = createQuizAttemptStore({
		attemptId,
		serverAnswers: overrides.serverAnswers ?? {},
		send,
		storage,
		onAuthError: overrides.onAuthError,
		onAlreadySubmitted: overrides.onAlreadySubmitted,
		onAttemptMissing: overrides.onAttemptMissing,
		valueMax: overrides.valueMax,
		isPaused: overrides.isPaused,
	});
	return { store, attemptId, storage, send };
}

function mirrorOf(harness: {
	attemptId: string;
	storage: ReturnType<typeof memoryStorage>;
}): string | null {
	return harness.storage.getItem(quizAttemptMirrorKey(harness.attemptId));
}

beforeEach(() => {
	vi.useFakeTimers();
});

afterEach(() => {
	vi.useRealTimers();
});

describe("QuizAttemptStore — bảo trì", () => {
	it("không gửi lặp khi đang bảo trì, rồi gửi đủ một lần khi mở lại", async () => {
		let paused = false;
		const { store, send, attemptId, storage } = makeStore({
			isPaused: () => paused,
			send: () =>
				paused ? Promise.reject(statusError(503)) : Promise.resolve(),
		});
		store.setAnswer(0, "a");
		paused = true;
		store.flush();
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS * 50);
		expect(send).toHaveBeenCalledTimes(1);
		expect(mirrorOf({ attemptId, storage })).toContain('"a"');

		paused = false;
		store.flush();
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS * 5);
		expect(send).toHaveBeenCalledTimes(2);
		expect(send).toHaveBeenLastCalledWith(0, "a", undefined);
		expect(store.isDirty()).toBe(false);
	});
});

describe("useQuizAttemptStore — bảo trì", () => {
	it("tự gửi câu trả lời còn giữ khi hệ thống mở lại", async () => {
		let closed = true;
		const send = vi.fn(async () => {
			if (closed) throw statusError(503);
		});
		await setMaintenanceForTest(true);
		const { result } = renderHook(() =>
			useQuizAttemptStore({
				attemptId: "attempt-maintenance",
				serverAnswers: {},
				send,
			}),
		);
		act(() => result.current?.setAnswer(0, "a"));
		await act(() => vi.advanceTimersByTimeAsync(60_000));
		expect(send).not.toHaveBeenCalled();

		closed = false;
		await act(async () => {
			await setMaintenanceForTest(false);
			await vi.advanceTimersByTimeAsync(0);
		});
		expect(send).toHaveBeenCalledTimes(1);
		expect(result.current?.isDirty()).toBe(false);
		cleanup();
	});
});

describe("QuizAttemptStore — debounce autosave", () => {
	it("gộp edits trong 600ms và chỉ gửi value mới nhất mỗi câu", async () => {
		const h = makeStore();
		h.store.setAnswer(0, "gl");
		h.store.setAnswer(0, "glu");
		h.store.setAnswer(1, "TRUE");
		expect(h.send).not.toHaveBeenCalled();
		expect(h.store.getSnapshot().saveState).toBe("saving");

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledTimes(2);
		expect(h.send).toHaveBeenCalledWith(0, "glu", { keepalive: false });
		expect(h.send).toHaveBeenCalledWith(1, "TRUE", { keepalive: false });
		expect(h.store.getSnapshot().saveState).toBe("saved");
		expect(h.store.isDirty()).toBe(false);
	});

	it("mirror answers vào localStorage sau mỗi lần gõ", () => {
		const h = makeStore();
		h.store.setAnswer(4, "glue");
		const raw = mirrorOf(h);
		expect(raw).not.toBeNull();
		const parsed = JSON.parse(raw as string) as {
			t: number;
			answers: Record<string, string>;
		};
		expect(typeof parsed.t).toBe("number");
		expect(parsed.answers).toEqual({ "4": "glue" });
	});
});

describe("QuizAttemptStore — drain-before-submit (RT#7)", () => {
	it("drain gửi pending NGAY (không đợi debounce) và chỉ resolve sau PATCH xong", async () => {
		const gate = deferred();
		const h = makeStore({ send: () => gate.promise });
		const afterDrain = vi.fn();
		h.store.setAnswer(2, "glue");

		const drained = h.store.drain().then(() => {
			afterDrain();
		});
		expect(h.send).toHaveBeenCalledWith(2, "glue", undefined);
		expect(h.store.isDirty()).toBe(false);
		await Promise.resolve();
		expect(afterDrain).not.toHaveBeenCalled();

		gate.resolve();
		await drained;
		expect(afterDrain).toHaveBeenCalledTimes(1);
		expect(h.store.getSnapshot().saveState).toBe("saved");
	});

	it("drain await cả in-flight PATCH của wave trước", async () => {
		const gates = [deferred(), deferred()];
		let call = 0;
		const h = makeStore({ send: () => gates[call++].promise });
		h.store.setAnswer(0, "a");
		h.store.setAnswer(1, "b");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);

		const drained = h.store.drain();
		gates[0].resolve();
		gates[1].resolve();
		await drained;
		expect(h.store.getSnapshot().saveState).toBe("saved");
	});
});

describe("QuizAttemptStore — resume reconciliation (RT#11/#14)", () => {
	it("merge mirror ĐÈ server, re-queue PATCH chỉ cho key lệch giá trị", async () => {
		const attemptId = "attempt-resume";
		const h = makeStore({
			attemptId,
			serverAnswers: { "1": "same", "2": "server-only" },
			stored: {
				[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
					t: 123,
					answers: { "1": "same", "3": "mirror-only" },
				}),
			},
		});
		expect(h.store.getAnswer(1)).toBe("same");
		expect(h.store.getAnswer(2)).toBe("server-only");
		expect(h.store.getAnswer(3)).toBe("mirror-only");

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledTimes(1);
		expect(h.send).toHaveBeenCalledWith(3, "mirror-only", {
			keepalive: false,
		});
	});

	it("không có mirror → dùng nguyên server answers, không gửi gì", async () => {
		const h = makeStore({ serverAnswers: { "0": "TRUE" } });
		expect(h.store.getAnswer(0)).toBe("TRUE");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).not.toHaveBeenCalled();
		expect(h.store.getSnapshot().saveState).toBe("saved");
	});
});

describe("QuizAttemptStore — 401/409 handling (RT#11)", () => {
	it("PATCH 409 → clear mirror + halt + onAlreadySubmitted", async () => {
		const onAlreadySubmitted = vi.fn();
		const attemptId = "attempt-409";
		const h = makeStore({
			attemptId,
			send: () => Promise.reject(statusError(409)),
			onAlreadySubmitted,
			stored: {
				[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
					t: 1,
					answers: { "0": "x" },
				}),
			},
		});
		h.store.setAnswer(0, "x");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);

		expect(onAlreadySubmitted).toHaveBeenCalledTimes(1);
		expect(mirrorOf(h)).toBeNull();

		h.store.setAnswer(1, "y");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledTimes(1);
		expect(h.store.getSnapshot().saveState).toBe("error");
	});

	it("PATCH 404 → onAttemptMissing, còn 400 hoặc đang rời trang thì không", async () => {
		const onAttemptMissing = vi.fn();
		const missing = makeStore({
			send: () => Promise.reject(statusError(404)),
			onAttemptMissing,
		});
		missing.store.setAnswer(0, "x");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(onAttemptMissing).toHaveBeenCalledTimes(1);
		missing.store.dispose();
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(onAttemptMissing).toHaveBeenCalledTimes(1);

		const invalid = makeStore({
			send: () => Promise.reject(statusError(400)),
			onAttemptMissing,
		});
		invalid.store.setAnswer(0, "x");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(onAttemptMissing).toHaveBeenCalledTimes(1);
	});

	it("PATCH 401 → halt queue + onAuthError, mirror GIỮ để khôi phục sau reauth", async () => {
		const onAuthError = vi.fn();
		const h = makeStore({
			send: () => Promise.reject(statusError(401)),
			onAuthError,
		});
		h.store.setAnswer(0, "unsent");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);

		expect(onAuthError).toHaveBeenCalledTimes(1);
		expect(h.store.getSnapshot().halted).toBe("auth");
		const raw = mirrorOf(h);
		expect(raw).not.toBeNull();
		expect(
			(JSON.parse(raw as string) as { answers: Record<string, string> })
				.answers["0"],
		).toBe("unsent");

		h.store.setAnswer(1, "later");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledTimes(1);
	});

	it("lỗi khác (mạng/5xx) → save-state error và retry ở wave kế tiếp", async () => {
		let fail = true;
		const h = makeStore({
			send: () => (fail ? Promise.reject(statusError(503)) : Promise.resolve()),
		});
		h.store.setAnswer(0, "glue");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.store.getSnapshot().saveState).toBe("error");

		fail = false;
		h.store.setAnswer(0, "glue2");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledTimes(2);
		expect(h.send).toHaveBeenLastCalledWith(0, "glue2", { keepalive: false });
		expect(h.store.getSnapshot().saveState).toBe("saved");
	});
});

describe("QuizAttemptStore — flush/finalize/dispose", () => {
	it("flush({keepalive:true}) gửi ngay với keepalive cho pagehide", () => {
		const h = makeStore();
		h.store.setAnswer(7, "last-keystroke");
		h.store.flush({ keepalive: true });
		expect(h.send).toHaveBeenCalledWith(7, "last-keystroke", {
			keepalive: true,
		});
	});

	it("finalize dừng gửi và xoá mirror (sau submit thành công)", async () => {
		const h = makeStore();
		h.store.setAnswer(0, "done");
		h.store.finalize();
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).not.toHaveBeenCalled();
		expect(mirrorOf(h)).toBeNull();
	});

	it("dispose flush best-effort pending với keepalive rồi xoá mirror khi thành công", async () => {
		const h = makeStore();
		h.store.setAnswer(0, "bye");
		h.store.dispose();
		expect(h.send).toHaveBeenCalledWith(0, "bye", { keepalive: true });
		await Promise.resolve();
		await Promise.resolve();
		expect(mirrorOf(h)).toBeNull();
	});
});

describe("QuizAttemptStore — code-review fixes (F1/F2/F3/F5)", () => {
	it("F1: drain REJECT sau số wave giới hạn khi PATCH lỗi transient 5xx — không treo submit, không flood", async () => {
		const h = makeStore({ send: () => Promise.reject(statusError(503)) });
		h.store.setAnswer(0, "glue");
		await expect(h.store.drain()).rejects.toThrow("http 503");
		expect(h.send).toHaveBeenCalledTimes(QUIZ_DRAIN_MAX_WAVES);
		expect(h.send).toHaveBeenNthCalledWith(1, 0, "glue", undefined);
		expect(h.store.getSnapshot().saveState).toBe("error");
		expect(h.store.isDirty()).toBe(true);
	});

	it("F1b: lỗi tất định (400) cũng bị chặn — key GIỮ trong pending, drain throw, không retry nóng", async () => {
		let calls = 0;
		const h = makeStore({
			send: () => {
				calls += 1;
				return Promise.reject(statusError(400));
			},
		});
		h.store.setAnswer(1, "poison");
		await expect(h.store.drain()).rejects.toThrow("http 400");
		expect(calls).toBe(QUIZ_DRAIN_MAX_WAVES);
		expect(h.store.isDirty()).toBe(true);
		// Không có debounce retry cho lỗi tất định.
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS * 3);
		expect(calls).toBe(QUIZ_DRAIN_MAX_WAVES);
	});

	it("F2: setAnswer clamp value vượt QUIZ_ANSWER_VALUE_MAX", () => {
		const h = makeStore();
		h.store.setAnswer(0, "x".repeat(QUIZ_ANSWER_VALUE_MAX + 100));
		expect(h.store.getAnswer(0)).toBe("x".repeat(QUIZ_ANSWER_VALUE_MAX));
		const mirror = JSON.parse(mirrorOf(h) as string) as {
			answers: Record<string, string>;
		};
		expect(mirror.answers["0"]).toHaveLength(QUIZ_ANSWER_VALUE_MAX);
	});

	// (#304) Đề Writing khởi tạo store với valueMax = QUIZ_ESSAY_MAX — bài
	// viết dài hơn 500 ký tự không bị cắt, vẫn clamp ở ngưỡng mới.
	it("valueMax tuỳ biến cho phép value dài hơn 500 và vẫn clamp ở ngưỡng mới", () => {
		const essayMax = 10000;
		const h = makeStore({ valueMax: essayMax });
		h.store.setAnswer(0, "x".repeat(5000));
		expect(h.store.getAnswer(0)).toHaveLength(5000);
		h.store.setAnswer(0, "y".repeat(essayMax + 1));
		expect(h.store.getAnswer(0)).toHaveLength(essayMax);
	});

	// (#304, RT J) Essay resume qua mirror: gõ xong reload NGAY trước
	// debounce — mirror key "0" mới hơn server phải thắng reconciliation và
	// re-queue PATCH (đường autosave essay dùng đúng key 0 này).
	it("reconcile key 0: mirror mới hơn server thắng và re-queue PATCH essay", async () => {
		const attemptId = "attempt-essay-resume";
		const h = makeStore({
			attemptId,
			serverAnswers: { "0": "old server draft" },
			stored: {
				[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
					t: 456,
					answers: { "0": "newer mirror draft" },
				}),
			},
		});
		expect(h.store.getAnswer(0)).toBe("newer mirror draft");

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h.send).toHaveBeenCalledWith(0, "newer mirror draft", {
			keepalive: false,
		});
	});

	it("F3: PATCH cùng câu không đảo thứ tự — value mới hơn tới server SAU value cũ", async () => {
		const gates: Array<ReturnType<typeof deferred>> = [];
		const h = makeStore({
			send: (_q: number, _value: string) => {
				const gate = deferred();
				gates.push(gate);
				return gate.promise;
			},
		});
		h.store.setAnswer(0, "v1");
		void h.store.drain();
		expect(h.send).toHaveBeenCalledTimes(1);

		// Edit tiếp trong lúc v1 đang bay.
		h.store.setAnswer(0, "v2");
		gates[0].resolve();
		await Promise.resolve();
		await Promise.resolve();
		await Promise.resolve();

		// v2 chỉ được dispatch SAU khi v1 settle — server thấy đúng thứ tự.
		expect(h.send).toHaveBeenCalledTimes(2);
		expect(h.send).toHaveBeenLastCalledWith(0, "v2", undefined);
		gates[1].resolve();
		await Promise.resolve();
		await Promise.resolve();
	});

	it("F5: getHalted phản ánh lý do halt sau 401", async () => {
		const h = makeStore({
			send: () => Promise.reject(statusError(401)),
			onAuthError: vi.fn(),
		});
		h.store.setAnswer(0, "a");
		await h.store.drain();
		expect(h.store.getHalted()).toBe("auth");
	});
});

describe("QuizAttemptStore — dual store, dispose safety & remount (#574)", () => {
	it("quizAttemptEssayMirrorKey separates essay mirror from MCQ mirror on shared storage", () => {
		const storage = memoryStorage();
		const attemptId = "att-hybrid-1";
		expect(quizAttemptEssayMirrorKey(attemptId)).toBe(
			"quiz-attempt:att-hybrid-1:essay",
		);
		const answerStore = createQuizAttemptStore({
			attemptId,
			serverAnswers: {},
			send: () => Promise.resolve(),
			storage,
		});
		const essayStore = createQuizAttemptStore({
			attemptId,
			mirrorKey: quizAttemptEssayMirrorKey(attemptId),
			valueMax: 10000,
			serverAnswers: {},
			send: () => Promise.resolve(),
			storage,
		});

		answerStore.setAnswer(0, "B");
		essayStore.setAnswer(0, "e".repeat(2500));

		expect(answerStore.getAnswer(0)).toBe("B");
		expect(essayStore.getAnswer(0)).toHaveLength(2500);
		expect(
			JSON.parse(storage.getItem(quizAttemptMirrorKey(attemptId)) ?? "{}")
				.answers["0"],
		).toBe("B");
		expect(
			JSON.parse(storage.getItem(quizAttemptEssayMirrorKey(attemptId)) ?? "{}")
				.answers["0"],
		).toHaveLength(2500);
	});

	it("dispose during in-flight send preserves mirror, sends exactly one final keepalive flush, and keeps mirror on failure", async () => {
		const storage = memoryStorage();
		const attemptId = "att-dispose-inflight";
		const gates: Array<ReturnType<typeof deferred>> = [];
		const send = vi.fn(() => {
			const g = deferred();
			gates.push(g);
			return g.promise;
		});
		const essayStore = createQuizAttemptStore({
			attemptId,
			mirrorKey: quizAttemptEssayMirrorKey(attemptId),
			valueMax: 10000,
			serverAnswers: {},
			send,
			storage,
		});

		essayStore.setAnswer(0, "paragraph 1");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(send).toHaveBeenCalledTimes(1);

		// User types paragraph 2 while paragraph 1 is in flight, then navigates away (dispose)
		essayStore.setAnswer(0, "paragraph 1 + paragraph 2");
		essayStore.dispose();

		// Mirror MUST survive while paragraph 1 is still in flight
		expect(
			storage.getItem(quizAttemptEssayMirrorKey(attemptId)),
		).not.toBeNull();

		// Settle paragraph 1 -> exactly 1 final keepalive flush fires for paragraph 2
		gates[0].resolve();
		await Promise.resolve();
		await Promise.resolve();
		expect(send).toHaveBeenCalledTimes(2);
		expect(send).toHaveBeenLastCalledWith(0, "paragraph 1 + paragraph 2", {
			keepalive: true,
		});

		// Simulate network drop on final keepalive send -> mirror MUST remain in localStorage!
		gates[1].reject(statusError(503));
		await Promise.resolve();
		await Promise.resolve();
		expect(
			storage.getItem(quizAttemptEssayMirrorKey(attemptId)),
		).not.toBeNull();
		expect(essayStore.getHalted()).toBe("finalized");
	});

	it("StrictMode remount race: old store settling never deletes newer store's mirror", async () => {
		const attemptId = "att-remount";
		const initialRaw = JSON.stringify({
			t: 100,
			answers: { "0": "draft v1" },
		});
		const storage = memoryStorage({
			[quizAttemptEssayMirrorKey(attemptId)]: initialRaw,
		});
		const gate1 = deferred();
		const store1 = createQuizAttemptStore({
			attemptId,
			mirrorKey: quizAttemptEssayMirrorKey(attemptId),
			serverAnswers: {},
			send: () => gate1.promise,
			storage,
			now: () => 200,
		});
		// StrictMode unmounts store1 immediately (flushes draft v1 in flight)
		store1.dispose();
		expect(storage.getItem(quizAttemptEssayMirrorKey(attemptId))).toBe(
			initialRaw,
		);

		// Mount #2 reconciles draft v1 and user types draft v2 BEFORE store1's send settles
		const store2 = createQuizAttemptStore({
			attemptId,
			mirrorKey: quizAttemptEssayMirrorKey(attemptId),
			serverAnswers: {},
			send: () => Promise.resolve(),
			storage,
			now: () => 300,
		});
		expect(store2.getAnswer(0)).toBe("draft v1");
		store2.setAnswer(0, "draft v2");

		// Now store1's send settles -> MUST NOT delete store2's newer mirror!
		gate1.resolve();
		await Promise.resolve();
		await Promise.resolve();
		const survived = JSON.parse(
			storage.getItem(quizAttemptEssayMirrorKey(attemptId)) ?? "{}",
		);
		expect(survived.answers["0"]).toBe("draft v2");
	});

	it("halt('auth') preserves mirror and subsequent dispose() does not wipe auth-halted mirror", () => {
		const h = makeStore();
		h.store.setAnswer(0, "keep-across-reauth");
		h.store.halt("auth");
		expect(h.store.getHalted()).toBe("auth");
		expect(mirrorOf(h)).not.toBeNull();

		h.store.dispose();
		expect(mirrorOf(h)).not.toBeNull();
	});
});

describe("QuizAttemptStore — #1065 causal mirror v2 & safe reconciliation", () => {
	const FULL_44_WORD_ESSAY =
		"In my opinion, governments should invest heavily in public transportation because reliable buses and trains reduce traffic congestion, lower carbon emissions in crowded cities, and help commuters save money every single day while encouraging healthier urban lifestyles for all citizens across the country today.";

	it("ignores stale legacy v1 shorter mirror on resume without overwriting server draft", async () => {
		const attemptId = "att-v1-stale-1065";
		const h = makeStore({
			attemptId,
			valueMax: 10000,
			serverAnswers: { "0": FULL_44_WORD_ESSAY },
			stored: {
				[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
					t: 100,
					answers: { "0": "In my " },
				}),
			},
		});

		expect(h.store.getAnswer(0)).toBe(FULL_44_WORD_ESSAY);
		expect(h.store.getSnapshot().saveState).toBe("saved");
		expect(h.store.isDirty()).toBe(false);
		expect(mirrorOf(h)).toBeNull();

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS * 2);
		expect(h.send).not.toHaveBeenCalled();
	});

	it("ignores stale v2 mirror whose base diverges from server draft and cleans up storage", async () => {
		const attemptId = "att-v2-stale-1065";
		const h = makeStore({
			attemptId,
			valueMax: 10000,
			serverAnswers: { "0": FULL_44_WORD_ESSAY },
			stored: {
				[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
					v: 2,
					t: 100,
					answers: { "0": "In my " },
					base: { "0": "" },
				}),
			},
		});

		expect(h.store.getAnswer(0)).toBe(FULL_44_WORD_ESSAY);
		expect(h.store.getSnapshot().saveState).toBe("saved");
		expect(mirrorOf(h)).toBeNull();

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS * 2);
		expect(h.send).not.toHaveBeenCalled();
	});

	it("clears mirror immediately after 2xx save when no dirty keys remain, and keeps only still-dirty keys on partial failure", async () => {
		const h1 = makeStore();
		h1.store.setAnswer(0, "hello");
		expect(mirrorOf(h1)).not.toBeNull();

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(h1.store.getSnapshot().saveState).toBe("saved");
		expect(mirrorOf(h1)).toBeNull();

		// Partial failure: key 0 succeeds, key 1 fails 503 -> mirror keeps ONLY key 1
		const h2 = makeStore({
			send: (q) =>
				q === 1 ? Promise.reject(statusError(503)) : Promise.resolve(),
		});
		h2.store.setAnswer(0, "A");
		h2.store.setAnswer(1, "B");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);

		const remaining = JSON.parse(mirrorOf(h2) ?? "{}") as {
			v?: number;
			answers?: Record<string, string>;
			base?: Record<string, string>;
		};
		expect(remaining.v).toBe(2);
		expect(remaining.answers).toEqual({ "1": "B" });
		expect(remaining.base).toEqual({ "1": "" });
	});

	it("preserves intentional deletion/shortening on v2 mirror when base matches server", async () => {
		const attemptId = "att-v2-intentional-delete";
		const storage = memoryStorage();
		const send1 = vi.fn(() => Promise.resolve());
		const store1 = createQuizAttemptStore({
			attemptId,
			serverAnswers: { "0": FULL_44_WORD_ESSAY },
			send: send1,
			storage,
			valueMax: 10000,
		});

		store1.setAnswer(0, "In my ");
		const raw = storage.getItem(quizAttemptMirrorKey(attemptId));
		expect(raw).not.toBeNull();
		const parsed = JSON.parse(raw as string) as {
			v: number;
			answers: Record<string, string>;
			base: Record<string, string>;
		};
		expect(parsed.v).toBe(2);
		expect(parsed.answers).toEqual({ "0": "In my " });
		expect(parsed.base).toEqual({ "0": FULL_44_WORD_ESSAY });

		// Simulate reload before debounce fires
		const send2 = vi.fn(() => Promise.resolve());
		const store2 = createQuizAttemptStore({
			attemptId,
			serverAnswers: { "0": FULL_44_WORD_ESSAY },
			send: send2,
			storage,
			valueMax: 10000,
		});
		expect(store2.getAnswer(0)).toBe("In my ");

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(send2).toHaveBeenCalledTimes(1);
		expect(send2).toHaveBeenCalledWith(0, "In my ", { keepalive: false });
		expect(storage.getItem(quizAttemptMirrorKey(attemptId))).toBeNull();
	});

	it("recovers overlapping edit via unconfirmed sent lineage when first PATCH committed before reload", async () => {
		const attemptId = "att-v2-sent-lineage";
		const storage = memoryStorage();
		const gate = deferred();
		const store1 = createQuizAttemptStore({
			attemptId,
			serverAnswers: {},
			send: () => gate.promise,
			storage,
			valueMax: 10000,
		});

		store1.setAnswer(0, "In my ");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		// User keeps typing while "In my " PATCH is in-flight
		store1.setAnswer(0, FULL_44_WORD_ESSAY);
		const raw = JSON.parse(
			storage.getItem(quizAttemptMirrorKey(attemptId)) ?? "{}",
		) as {
			v?: number;
			answers?: Record<string, string>;
			base?: Record<string, string>;
			sent?: Record<string, string[]>;
		};
		expect(raw.v).toBe(2);
		expect(raw.base).toEqual({ "0": "" });
		expect(raw.sent?.["0"]).toContain("In my ");

		// Simulate tab reload where server ALREADY committed "In my " before response arrived
		const send2 = vi.fn(() => Promise.resolve());
		const store2 = createQuizAttemptStore({
			attemptId,
			serverAnswers: { "0": "In my " },
			send: send2,
			storage,
			valueMax: 10000,
		});
		expect(store2.getAnswer(0)).toBe(FULL_44_WORD_ESSAY);
		const rebased = JSON.parse(
			storage.getItem(quizAttemptMirrorKey(attemptId)) ?? "{}",
		) as { base?: Record<string, string> };
		expect(rebased.base).toEqual({ "0": "In my " });

		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(send2).toHaveBeenCalledWith(0, FULL_44_WORD_ESSAY, {
			keepalive: false,
		});
		expect(storage.getItem(quizAttemptMirrorKey(attemptId))).toBeNull();
	});

	it("clean tab dispose() does not delete another tab's mirror", () => {
		const attemptId = "att-clean-tab-dispose";
		const storage = memoryStorage();
		const cleanStore = createQuizAttemptStore({
			attemptId,
			serverAnswers: {},
			send: () => Promise.resolve(),
			storage,
		});

		const otherTabMirror = JSON.stringify({
			v: 2,
			t: 999,
			answers: { "0": "Draft from tab 2" },
			base: { "0": "" },
		});
		storage.setItem(quizAttemptMirrorKey(attemptId), otherTabMirror);

		cleanStore.dispose();
		expect(storage.getItem(quizAttemptMirrorKey(attemptId))).toBe(
			otherTabMirror,
		);
	});

	it("removes deterministic 400 value from unconfirmedSent while keeping transient 503 value", async () => {
		const attemptId = "att-400-vs-503";
		const storage = memoryStorage();
		let statusToReturn = 400;
		const store = createQuizAttemptStore({
			attemptId,
			serverAnswers: {},
			send: () => Promise.reject(statusError(statusToReturn)),
			storage,
			valueMax: 10000,
		});

		store.setAnswer(0, "bad-payload");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		// User types corrected text after deterministic 400
		statusToReturn = 503;
		store.setAnswer(0, "good-payload-503");
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		store.setAnswer(0, "good-payload-final");

		const parsed = JSON.parse(
			storage.getItem(quizAttemptMirrorKey(attemptId)) ?? "{}",
		) as { sent?: Record<string, string[]> };
		expect(parsed.sent?.["0"] ?? []).not.toContain("bad-payload");
		expect(parsed.sent?.["0"] ?? []).toContain("good-payload-503");
	});

	it("preserves unconfirmedSent lineage across reconcile + partial prune + second reload and rejects whitespace keys", async () => {
		const attemptId = "att-double-reload-sent";
		const storage = memoryStorage({
			[quizAttemptMirrorKey(attemptId)]: JSON.stringify({
				v: 2,
				t: 100,
				answers: {
					"0": FULL_44_WORD_ESSAY,
					"1": "already-on-server",
					"": "whitespace-key-garbage",
				},
				base: { "0": "", "1": "", "": "" },
				sent: { "0": ["In my "] },
			}),
		});

		// Reload #1: server has key 1 synced (causing key 1 + "" to be pruned) while "In my " for key 0 is still in-flight
		const store1 = createQuizAttemptStore({
			attemptId,
			serverAnswers: { "1": "already-on-server" },
			send: () => Promise.resolve(),
			storage,
			valueMax: 10000,
		});
		expect(store1.getAnswer(0)).toBe(FULL_44_WORD_ESSAY);
		const afterFirstReload = JSON.parse(
			storage.getItem(quizAttemptMirrorKey(attemptId)) ?? "{}",
		) as { sent?: Record<string, string[]>; answers?: Record<string, string> };
		expect(afterFirstReload.answers).toEqual({ "0": FULL_44_WORD_ESSAY });
		expect(afterFirstReload.sent?.["0"]).toContain("In my ");

		// Reload #2: "In my " has now landed on server -> store2 still recovers FULL_44_WORD_ESSAY
		const send2 = vi.fn(() => Promise.resolve());
		const store2 = createQuizAttemptStore({
			attemptId,
			serverAnswers: { "0": "In my ", "1": "already-on-server" },
			send: send2,
			storage,
			valueMax: 10000,
		});
		expect(store2.getAnswer(0)).toBe(FULL_44_WORD_ESSAY);
		await vi.advanceTimersByTimeAsync(QUIZ_AUTOSAVE_DEBOUNCE_MS);
		expect(send2).toHaveBeenCalledWith(0, FULL_44_WORD_ESSAY, {
			keepalive: false,
		});
	});
});
