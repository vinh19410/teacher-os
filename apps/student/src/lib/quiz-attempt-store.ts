import { QUIZ_ANSWER_VALUE_MAX } from "@teacher-os/api/contracts";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import {
	useCallback,
	useEffect,
	useRef,
	useState,
	useSyncExternalStore,
} from "react";
import {
	isStudentOrgMismatchError,
	isTeacherOnStudentPortalError,
	redirectToLoginForWrongRole,
} from "@/lib/query-client";

/** Debounce autosave PATCH (RT#7) — 600ms sau lần gõ cuối. */
export const QUIZ_AUTOSAVE_DEBOUNCE_MS = 600;

/**
 * Số wave tối đa drain-before-submit flush lại các key lỗi transient
 * (mạng/5xx) trước khi từ chối — chặn retry vô hạn khoá nút nộp + flood
 * server (code-review F1).
 */
export const QUIZ_DRAIN_MAX_WAVES = 2;

/** localStorage key của mirror: `quiz-attempt:{attemptId}` (RT#11/#14). */
export const quizAttemptMirrorKey = (attemptId: string): string =>
	`quiz-attempt:${attemptId}`;
/** #574: mirror riêng cho bài luận trên đề gộp (tách khỏi key 0 của answers). */
export const quizAttemptEssayMirrorKey = (attemptId: string): string =>
	`quiz-attempt:${attemptId}:essay`;

export type QuizSaveState = "saving" | "saved" | "error";

/** Lý do dừng hàng đợi autosave — mỗi lý do có luồng xử lý riêng (RT#11). */
export type QuizAttemptHaltReason =
	| "auth"
	| "submitted"
	| "org_mismatch"
	| "finalized";

export interface QuizAttemptSnapshot {
	revision: number;
	answers: Record<number, string>;
	saveState: QuizSaveState;
	halted: QuizAttemptHaltReason | null;
}

export type QuizAnswerSender = (
	q: number,
	value: string,
	opts?: { keepalive?: boolean },
) => Promise<void>;

type MirrorStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

interface MirrorPayloadV2 {
	v: 2;
	t: number;
	answers: Record<string, string>;
	base: Record<string, string>;
	sent?: Record<string, string[]>;
}

interface ParsedMirror {
	version: 1 | 2;
	answers: Record<string, string>;
	base: Record<string, string>;
	sent: Record<string, string[]>;
}

const MAX_UNCONFIRMED_SENT_PER_KEY = 3;

interface QuizAttemptStoreOptions {
	attemptId: string;
	/** Answers từ GET quiz lúc mount — baseline cho resume reconciliation. */
	serverAnswers: Readonly<Record<string, string>>;
	send: QuizAnswerSender;
	/** 401 trên PATCH: halt + banner + redirect reauth (route wiring). */
	onAuthError?: () => void;
	/** 409 `submitted` trên PATCH: redirect cứng sang attempt route. */
	onAlreadySubmitted?: () => void;
	/** 403 `STUDENT_ORG_MISMATCH` trên PATCH (#675): halt giữ nguyên mirror + báo reload, không tự gửi tiếp sang org mặc định. */
	onOrgMismatch?: () => void;
	/** 404 trên PATCH: attempt không còn trên server (bài bị thu hồi hoặc thay). */
	onAttemptMissing?: () => void;
	/** Cap ký tự setAnswer clamp trước khi queue PATCH — mặc định
	 * `QUIZ_ANSWER_VALUE_MAX` (500); đề Writing dùng `QUIZ_ESSAY_MAX`
	 * (#304). Bất biến theo attempt vì 1 attempt gắn 1 skill. */
	valueMax?: number;
	/** #574: ghi đè key localStorage khi chạy song song store thứ hai (essay). */
	mirrorKey?: string;
	debounceMs?: number;
	/** Đang bảo trì: giữ câu trả lời lại, không gửi lặp. Nơi gọi tự `flush` khi hết. */
	isPaused?: () => boolean;
	storage?: MirrorStorage;
	now?: () => number;
}

function defaultStorage(): MirrorStorage | undefined {
	return typeof localStorage === "undefined" ? undefined : localStorage;
}

/** Đọc status từ error structural — store không phụ thuộc HttpError/repo. */
function httpStatus(error: unknown): number | undefined {
	if (typeof error !== "object" || error === null) return undefined;
	const status = (error as { status?: unknown }).status;
	return typeof status === "number" ? status : undefined;
}

function parseQuestionIndex(key: string): number | null {
	const q = Number(key);
	return String(q) === key && Number.isInteger(q) && q >= 0 ? q : null;
}

export interface QuizAttemptStore {
	readonly attemptId: string;
	getSnapshot(): QuizAttemptSnapshot;
	subscribe(listener: () => void): () => void;
	setAnswer(q: number, value: string): void;
	getAnswer(q: number): string | undefined;
	isDirty(): boolean;
	flush(opts?: { keepalive?: boolean }): void;
	drain(): Promise<void>;
	/** Lý do dừng hiện tại (null = còn chạy) — submit gate dùng để bỏ POST
	 * * khi autosave đã halt 401/409 (code-review F5). */
	getHalted(): QuizAttemptHaltReason | null;
	halt(reason: QuizAttemptHaltReason): void;
	finalize(): void;
	dispose(): void;
}

/**
 * Autosave store cho một quiz attempt (#283 phase 3). Framework-agnostic —
 * mọi phụ thuộc (send, storage, clock, callbacks) đều inject được nên logic
 * drain/mirror/halt testable thuần ở node.
 *
 * Invariant: `answers` là truth cục bộ; `pending` là tập key chưa PATCH xong
 * (chưa gửi hoặc gửi lỗi cần retry); mirror localStorage luôn chứa toàn bộ
 * `answers` để reconciliation sau reload khôi phục đúng key chưa tới server.
 */
export function createQuizAttemptStore(
	options: QuizAttemptStoreOptions,
): QuizAttemptStore {
	const {
		attemptId,
		send,
		onAuthError,
		onAlreadySubmitted,
		onOrgMismatch,
		onAttemptMissing,
		valueMax = QUIZ_ANSWER_VALUE_MAX,
		debounceMs = QUIZ_AUTOSAVE_DEBOUNCE_MS,
		isPaused = () => false,
		storage = defaultStorage(),
		now = Date.now,
	} = options;

	const mirrorKey = options.mirrorKey ?? quizAttemptMirrorKey(attemptId);
	const answers = new Map<number, string>();
	const syncedAnswers = new Map<number, string>();
	const dirtyBase = new Map<number, string>();
	const unconfirmedSent = new Map<number, string[]>();
	const pending = new Map<number, string>();
	const inflight = new Set<Promise<void>>();
	/** Key đang có PATCH bay — key này không dispatch lần nữa (giữ thứ tự). */
	const inflightQ = new Set<number>();
	/** Key từng bị skip vì đang bay — settle xong sẽ dispatch bản mới nhất. */
	const skippedQs = new Set<number>();
	/** Lỗi send gần nhất — drain ném lại khi hết wave (mutation onError). */
	let lastSendError: unknown = null;
	const listeners = new Set<() => void>();
	let halted: QuizAttemptHaltReason | null = null;
	let saveState: QuizSaveState = "saved";
	/** Có PATCH lỗi trong wave hiện tại — sticky cho tới wave flush kế tiếp. */
	let waveFailed = false;
	let mirrorRaw: string | null = null;
	let disposing = false;
	let finalFlushDone = false;
	let timer: ReturnType<typeof setTimeout> | null = null;
	let snapshot: QuizAttemptSnapshot = {
		revision: 0,
		answers: {},
		saveState,
		halted,
	};

	const emit = (): void => {
		snapshot = {
			revision: snapshot.revision + 1,
			answers: Object.fromEntries(answers),
			saveState,
			halted,
		};
		for (const listener of listeners) listener();
	};

	const recordUnconfirmedSent = (q: number, value: string): void => {
		if (dirtyBase.get(q) === value) return;
		const existing = unconfirmedSent.get(q) ?? [];
		const next = existing.filter((entry) => entry !== value);
		next.push(value);
		if (next.length > MAX_UNCONFIRMED_SENT_PER_KEY) {
			next.splice(0, next.length - MAX_UNCONFIRMED_SENT_PER_KEY);
		}
		unconfirmedSent.set(q, next);
	};

	const removeUnconfirmedSent = (q: number, value: string): boolean => {
		const existing = unconfirmedSent.get(q);
		if (!existing) return false;
		const next = existing.filter((entry) => entry !== value);
		if (next.length === existing.length) return false;
		if (next.length === 0) {
			unconfirmedSent.delete(q);
		} else {
			unconfirmedSent.set(q, next);
		}
		return true;
	};

	const toStringRecord = (rawObj: unknown): Record<string, string> => {
		if (rawObj === null || typeof rawObj !== "object") return {};
		const out: Record<string, string> = {};
		for (const [key, value] of Object.entries(
			rawObj as Record<string, unknown>,
		)) {
			if (typeof value === "string") out[key] = value;
		}
		return out;
	};

	const readMirror = (): ParsedMirror | null => {
		const raw = storage?.getItem(mirrorKey) ?? null;
		if (!raw) return null;
		mirrorRaw = raw;
		try {
			const parsed = JSON.parse(raw) as Partial<MirrorPayloadV2> | null;
			if (parsed === null || typeof parsed !== "object") {
				return { version: 1, answers: {}, base: {}, sent: {} };
			}
			const mirrorAnswers = toStringRecord(parsed.answers);
			if (
				parsed.v === 2 &&
				parsed.base !== null &&
				typeof parsed.base === "object"
			) {
				const sent: Record<string, string[]> = {};
				if (parsed.sent !== null && typeof parsed.sent === "object") {
					for (const [key, entries] of Object.entries(parsed.sent)) {
						if (!Array.isArray(entries)) continue;
						const strings = entries
							.filter((entry): entry is string => typeof entry === "string")
							.slice(-MAX_UNCONFIRMED_SENT_PER_KEY);
						if (strings.length > 0) sent[key] = strings;
					}
				}
				return {
					version: 2,
					answers: mirrorAnswers,
					base: toStringRecord(parsed.base),
					sent,
				};
			}
			return { version: 1, answers: mirrorAnswers, base: {}, sent: {} };
		} catch {
			return { version: 1, answers: {}, base: {}, sent: {} };
		}
	};

	const clearMirror = (): void => {
		try {
			storage?.removeItem(mirrorKey);
			mirrorRaw = null;
		} catch {
			// Storage hỏng hiếm gặp — clear mirror là best-effort.
		}
	};

	const clearMirrorIfOwned = (): void => {
		try {
			if (!storage) return;
			if (mirrorRaw !== null && storage.getItem(mirrorKey) === mirrorRaw) {
				storage.removeItem(mirrorKey);
				mirrorRaw = null;
			}
		} catch {
			// Storage hỏng hiếm gặp — clear mirror là best-effort.
		}
	};

	const writeMirror = (opts?: { onlyIfOwned?: boolean }): void => {
		if (!storage) return;
		if (dirtyBase.size === 0) {
			clearMirrorIfOwned();
			return;
		}
		if (
			opts?.onlyIfOwned &&
			(mirrorRaw === null || storage.getItem(mirrorKey) !== mirrorRaw)
		) {
			return;
		}
		const dirtyAnswers: Record<string, string> = {};
		const baseObj: Record<string, string> = {};
		const sentObj: Record<string, string[]> = {};
		for (const [q, baseVal] of dirtyBase.entries()) {
			const key = String(q);
			const currentVal = answers.get(q) ?? "";
			dirtyAnswers[key] = currentVal;
			baseObj[key] = baseVal;
			const sentList = (unconfirmedSent.get(q) ?? []).filter(
				(entry) => entry !== baseVal && entry !== currentVal,
			);
			if (sentList.length > 0) sentObj[key] = sentList;
		}
		const payload: MirrorPayloadV2 = {
			v: 2,
			t: now(),
			answers: dirtyAnswers,
			base: baseObj,
			...(Object.keys(sentObj).length > 0 ? { sent: sentObj } : {}),
		};
		try {
			const nextRaw = JSON.stringify(payload);
			storage.setItem(mirrorKey, nextRaw);
			mirrorRaw = nextRaw;
		} catch {
			// Quota/private-mode: mirror là best-effort, không break UI.
		}
	};

	const cancelTimer = (): void => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
	};

	const flushPending = (opts?: { keepalive?: boolean }): void => {
		if (halted !== null || pending.size === 0) return;
		const batch: Array<[number, string]> = [];
		for (const entry of Array.from(pending.entries())) {
			if (inflightQ.has(entry[0])) {
				// PATCH cho q đang bay: giữ lại pending, đợi settle rồi gửi
				// BẢN MỚI NHẤT — hai PATCH cùng q không thể đảo thứ tự ở
				// server (last-write-wins phải là value mới hơn, code-review F3).
				skippedQs.add(entry[0]);
				continue;
			}
			batch.push(entry);
		}
		for (const [q] of batch) {
			pending.delete(q);
			skippedQs.delete(q);
		}
		if (batch.length === 0) return;
		saveState = "saving";
		for (const [q, value] of batch) {
			recordUnconfirmedSent(q, value);
			inflightQ.add(q);
			const promise = (async () => {
				try {
					await send(q, value, opts);
					syncedAnswers.set(q, value);
					unconfirmedSent.delete(q);
					if (answers.get(q) === value && !pending.has(q)) {
						dirtyBase.delete(q);
					} else if (dirtyBase.has(q)) {
						dirtyBase.set(q, value);
					}
					if (dirtyBase.size === 0) {
						clearMirrorIfOwned();
					} else {
						writeMirror({ onlyIfOwned: disposing });
					}
				} catch (error) {
					const status = httpStatus(error);
					if (status === 401) {
						// Halt giữ nguyên pending + mirror: sau reauth + reload,
						// reconciliation khôi phục đúng key chưa tới server.
						const removed = removeUnconfirmedSent(q, value);
						halted = "auth";
						saveState = "error";
						waveFailed = true;
						cancelTimer();
						if (answers.get(q) === value) pending.set(q, value);
						if (removed && answers.get(q) !== value) {
							writeMirror({ onlyIfOwned: disposing });
						}
						onAuthError?.();
						return;
					}
					if (isTeacherOnStudentPortalError(error)) {
						// Halt giữ nguyên pending + mirror để không mất bài làm;
						// chuyển về /login không gọi signOut().
						const removed = removeUnconfirmedSent(q, value);
						halted = "auth";
						saveState = "error";
						waveFailed = true;
						lastSendError = error;
						cancelTimer();
						if (answers.get(q) === value) pending.set(q, value);
						if (removed && answers.get(q) !== value) {
							writeMirror({ onlyIfOwned: disposing });
						}
						redirectToLoginForWrongRole();
						return;
					}
					if (status === 409) {
						// Tab khác đã nộp — mirror stale: clear + redirect cứng.
						halted = "submitted";
						saveState = "error";
						waveFailed = true;
						cancelTimer();
						pending.clear();
						skippedQs.clear();
						dirtyBase.clear();
						unconfirmedSent.clear();
						clearMirror();
						onAlreadySubmitted?.();
						return;
					}
					if (isStudentOrgMismatchError(error)) {
						const removed = removeUnconfirmedSent(q, value);
						halted = "org_mismatch";
						saveState = "error";
						waveFailed = true;
						lastSendError = error;
						cancelTimer();
						if (answers.get(q) === value) pending.set(q, value);
						if (removed && answers.get(q) !== value) {
							writeMirror({ onlyIfOwned: disposing });
						}
						onOrgMismatch?.();
						return;
					}
					waveFailed = true;
					saveState = "error";
					lastSendError = error;
					const retryable =
						status === undefined || status === 408 || status >= 500;
					if (!retryable) {
						// 400/404/413/415… là lỗi tất định (contract/owner) —
						// KHÔNG debounce-retry nóng, nhưng GIỮ key trong pending:
						// drain sẽ throw (không nộp bài thiếu câu một cách im lặng),
						// mirror vẫn có value để reconcile sau reload.
						const removed = removeUnconfirmedSent(q, value);
						if (answers.get(q) === value) pending.set(q, value);
						if (removed && answers.get(q) !== value) {
							writeMirror({ onlyIfOwned: disposing });
						}
						// Đang rời trang thì không báo: học viên đã thôi làm bài này.
						if (status === 404 && !disposing) onAttemptMissing?.();
						return;
					}
					// Transient (mạng/5xx): re-queue chỉ khi value vẫn là mới
					// nhất học viên gõ; debounce làm backoff cho lần retry.
					if (answers.get(q) === value) {
						pending.set(q, value);
						if (!disposing) schedule();
					}
					return;
				}
			})();
			inflight.add(promise);
			void promise.then(() => {
				inflight.delete(promise);
				inflightQ.delete(q);
				if (inflight.size > 0) {
					// Vẫn còn PATCH đang bay — wave chưa kết luận.
					saveState = "saving";
				} else if (waveFailed) {
					// Wave có lỗi: "error" thắng cả khi pending đã được re-queue
					// để retry — kết quả cuối cùng người học thấy là lỗi lưu.
					saveState = "error";
				} else {
					saveState = pending.size === 0 ? "saved" : "saving";
				}
				emit();
				// q vừa settle mà học viên đã gõ tiếp (key từng bị skip) →
				// dispatch NGAY bản mới nhất, không đợi debounce.
				if (
					!disposing &&
					halted === null &&
					skippedQs.has(q) &&
					pending.has(q)
				) {
					flushPending();
				}
				if (disposing && inflight.size === 0) {
					if (pending.size > 0 && halted === null && !finalFlushDone) {
						finalFlushDone = true;
						flushPending({ keepalive: true });
					} else {
						if (pending.size === 0 && dirtyBase.size === 0 && halted === null) {
							clearMirrorIfOwned();
						}
						if (halted === null) {
							halted = "finalized";
							emit();
						}
					}
				}
			});
		}
		emit();
	};

	const schedule = (): void => {
		cancelTimer();
		timer = setTimeout(() => {
			timer = null;
			if (isPaused()) return;
			flush({ keepalive: false });
		}, debounceMs);
	};

	/** Gửi NGAY mọi pending — pagehide dùng `keepalive: true`. */
	const flush = (opts?: { keepalive?: boolean }): void => {
		if (pending.size > 0) waveFailed = false;
		flushPending(opts);
	};

	/**
	 * Drain-before-submit (RT#7): cancel debounce, gửi mọi pending, await
	 * toàn bộ PATCH in-flight (kể cả phát sinh trong lúc chờ) — resolves chỉ
	 * khi hàng đợi rỗng và không còn request nào đang bay.
	 */
	const drain = async (): Promise<void> => {
		cancelTimer();
		if (halted === "org_mismatch") {
			throw lastSendError ?? new Error("quiz attempt org mismatch");
		}
		if (halted !== null) return;
		waveFailed = false;
		for (let wave = 0; wave < QUIZ_DRAIN_MAX_WAVES; wave += 1) {
			flushPending();
			if (inflight.size === 0 && (pending.size === 0 || halted !== null)) {
				if (halted === "org_mismatch") break;
				return;
			}
			if (inflight.size > 0) {
				// promise trong `inflight` không bao giờ reject (catch ở trong).
				await Promise.all(Array.from(inflight));
			}
			if (halted === "org_mismatch") break;
			if (halted !== null) return;
			if (pending.size === 0) return;
		}
		// Hết wave mà vẫn còn key transient lỗi — nộp tiếp là nói dối học viên:
		// throw để submit mutation onError báo lỗi + mở lại nút "Nộp bài"
		// (code-review F1: drain phải có giới hạn).
		throw lastSendError ?? new Error("quiz autosave did not settle");
	};

	/**
	 * Resume reconciliation (RT#11/#14, #1065): chỉ khôi phục entry từ mirror
	 * khi chứng minh được quan hệ nhân quả với server (`base`/`sent` trên v2)
	 * hoặc không bị nghi là bản cũ cắt ngắn (legacy v1). Mirror lệch/cũ bị
	 * loại bỏ và dọn khỏi localStorage, tuyệt đối không PATCH đè server.
	 */
	const reconcile = (server: Readonly<Record<string, string>>): void => {
		for (const [key, value] of Object.entries(server)) {
			const q = parseQuestionIndex(key);
			if (q !== null) {
				answers.set(q, value);
				syncedAnswers.set(q, value);
			}
		}
		const mirror = readMirror();
		if (mirror === null) {
			if (answers.size > 0) emit();
			return;
		}
		let requeued = 0;
		let pruned = false;
		let rebased = false;
		for (const [key, value] of Object.entries(mirror.answers)) {
			const q = parseQuestionIndex(key);
			if (q === null) {
				pruned = true;
				continue;
			}
			const serverVal = server[key] ?? "";
			const capped = value.slice(0, valueMax);
			if (capped !== value) pruned = true;
			if (serverVal === capped) {
				pruned = true;
				continue;
			}
			if (mirror.version === 2) {
				const hasBase = Object.hasOwn(mirror.base, key);
				const baseMatches = hasBase && mirror.base[key] === serverVal;
				const sentMatches =
					!baseMatches && (mirror.sent[key] ?? []).includes(serverVal);
				if (!baseMatches && !sentMatches) {
					pruned = true;
					continue;
				}
				if (sentMatches) {
					rebased = true;
				}
			} else if (
				serverVal.trim().length > 0 &&
				capped.trim().length < serverVal.trim().length
			) {
				pruned = true;
				continue;
			}
			if (mirror.version === 2) {
				const rawSent = mirror.sent[key] ?? [];
				const sentIndex = rawSent.indexOf(serverVal);
				const slicedSent =
					sentIndex >= 0 ? rawSent.slice(sentIndex + 1) : rawSent;
				const remainingSent = slicedSent
					.filter((entry) => entry !== serverVal && entry !== capped)
					.slice(-MAX_UNCONFIRMED_SENT_PER_KEY);
				if (remainingSent.length > 0) {
					unconfirmedSent.set(q, remainingSent);
				}
			}
			answers.set(q, capped);
			pending.set(q, capped);
			dirtyBase.set(q, serverVal);
			requeued += 1;
		}
		if (requeued === 0) {
			clearMirrorIfOwned();
		} else if (pruned || rebased) {
			writeMirror();
		}
		if (requeued > 0) {
			saveState = "saving";
			schedule();
		}
		if (answers.size > 0) emit();
	};

	const store: QuizAttemptStore = {
		attemptId,
		subscribe(listener) {
			listeners.add(listener);
			return () => {
				listeners.delete(listener);
			};
		},
		getSnapshot() {
			return snapshot;
		},
		setAnswer(q, value) {
			if (disposing) return;
			// Cap bằng contract server (schema max của route đang dùng — 500
			// cho /answer, QUIZ_ESSAY_MAX cho /essay #304) — paste dài không
			// tạo PATCH 400 cứ lặp mãi (code-review F2).
			const capped = value.slice(0, valueMax);
			if (answers.get(q) === capped) return;
			if (!dirtyBase.has(q)) {
				dirtyBase.set(q, syncedAnswers.get(q) ?? "");
			}
			answers.set(q, capped);
			pending.set(q, capped);
			writeMirror();
			if (halted === null) {
				saveState = "saving";
				schedule();
			}
			emit();
		},
		getAnswer(q) {
			return answers.get(q);
		},
		isDirty() {
			return pending.size > 0;
		},
		flush,
		drain,
		getHalted: () => halted,
		halt(reason) {
			if (halted !== null) return;
			cancelTimer();
			halted = reason;
			if (reason === "submitted" || reason === "finalized") {
				pending.clear();
				skippedQs.clear();
				dirtyBase.clear();
				unconfirmedSent.clear();
				clearMirror();
			}
			emit();
		},
		/** Sau submit thành công: dừng hẳn + xoá mirror (attempt đã đóng). */
		finalize() {
			cancelTimer();
			pending.clear();
			skippedQs.clear();
			dirtyBase.clear();
			unconfirmedSent.clear();
			halted = "finalized";
			clearMirror();
			emit();
		},
		/** Unmount/org-switch: best-effort keepalive flush, giữ mirror nếu còn bay/lỗi. */
		dispose() {
			cancelTimer();
			if (halted === "auth" || halted === "org_mismatch") return;
			if (halted !== null) {
				if (dirtyBase.size === 0) clearMirrorIfOwned();
				return;
			}
			disposing = true;
			flushPending({ keepalive: true });
			if (pending.size === 0 && inflight.size === 0) {
				if (dirtyBase.size === 0) {
					clearMirrorIfOwned();
				}
				halted = "finalized";
			}
		},
	};

	reconcile(options.serverAnswers);
	return store;
}

export interface UseQuizAttemptStoreOptions {
	attemptId: string | null;
	serverAnswers: Record<string, string>;
	send: QuizAnswerSender;
	onAuthError?: () => void;
	onAlreadySubmitted?: () => void;
	onOrgMismatch?: () => void;
	onAttemptMissing?: () => void;
	/** Forward xuống store (#304) — đọc một lúc tạo store, bất biến theo
	 * attemptId (deps chỉ `[attemptId]`). */
	valueMax?: number;
	mirrorKey?: string;
}

/**
 * React wiring cho store: tạo lại khi attemptId đổi (start/resume), giữ
 * latest send/callbacks qua ref, dispose (flush + clear mirror) khi unmount.
 * `serverAnswers` chỉ đọc lúc tạo store — refetch sau đó không reconcile lại
 * (đè answers cục bộ mới hơn của học viên).
 */
export function useQuizAttemptStore(
	options: UseQuizAttemptStoreOptions,
): QuizAttemptStore | null {
	const optionsRef = useRef(options);
	optionsRef.current = options;
	const attemptId = options.attemptId;
	const [store, setStore] = useState<QuizAttemptStore | null>(null);

	useEffect(() => {
		if (attemptId === null) {
			setStore(null);
			return;
		}
		const current = optionsRef.current;
		const created = createQuizAttemptStore({
			attemptId,
			serverAnswers: current.serverAnswers,
			send: (q, value, opts) =>
				(optionsRef.current.attemptId === attemptId
					? optionsRef.current.send
					: current.send)(q, value, opts),
			onAuthError: () =>
				(optionsRef.current.attemptId === attemptId
					? optionsRef.current.onAuthError
					: current.onAuthError)?.(),
			onAlreadySubmitted: () =>
				(optionsRef.current.attemptId === attemptId
					? optionsRef.current.onAlreadySubmitted
					: current.onAlreadySubmitted)?.(),
			onOrgMismatch: () =>
				(optionsRef.current.attemptId === attemptId
					? optionsRef.current.onOrgMismatch
					: current.onOrgMismatch)?.(),
			onAttemptMissing: () =>
				(optionsRef.current.attemptId === attemptId
					? optionsRef.current.onAttemptMissing
					: current.onAttemptMissing)?.(),
			valueMax: current.valueMax,
			mirrorKey: current.mirrorKey,
			isPaused: maintenanceWatch.isActive,
		});
		setStore(created);
		const stopWatching = maintenanceWatch.subscribe(() => {
			if (!maintenanceWatch.isActive()) created.flush();
		});
		return () => {
			stopWatching();
			created.dispose();
			setStore(null);
		};
	}, [attemptId]);

	return store;
}

const EMPTY_SNAPSHOT: QuizAttemptSnapshot = {
	revision: 0,
	answers: {},
	saveState: "saved",
	halted: null,
};

export function useQuizAttemptSnapshot(
	store: QuizAttemptStore | null,
): QuizAttemptSnapshot {
	const subscribe = useCallback(
		(listener: () => void) =>
			store === null ? () => undefined : store.subscribe(listener),
		[store],
	);
	const getSnapshot = useCallback(
		() => (store === null ? EMPTY_SNAPSHOT : store.getSnapshot()),
		[store],
	);
	return useSyncExternalStore(subscribe, getSnapshot, getSnapshot);
}
