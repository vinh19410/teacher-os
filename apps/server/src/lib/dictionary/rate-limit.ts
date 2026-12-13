export const DICTIONARY_RATE_LIMIT = 60;
export const DICTIONARY_RATE_WINDOW_MS = 60_000;

export interface DictionaryRateLimitOptions {
	now?: () => number;
	limit?: number;
	windowMs?: number;
}

export type DictionaryRateLimitResult =
	| { allowed: true }
	| { allowed: false; retryAfterSeconds: number };

export interface DictionaryRateLimiter {
	consume(userId: string): DictionaryRateLimitResult;
}

function pruneTimestamps(timestamps: number[], cutoffMs: number): number[] {
	if (timestamps.length === 0) return timestamps;
	let firstValid = 0;
	while (
		firstValid < timestamps.length &&
		(timestamps[firstValid] ?? 0) <= cutoffMs
	) {
		firstValid += 1;
	}
	return firstValid === 0 ? timestamps : timestamps.slice(firstValid);
}

/**
 * Sliding-window rate limiter cho `GET /api/student/dictionary` (LMS-FB-24):
 * mặc định 60 req/phút/user (`429` kèm `Retry-After`).
 */
export function createDictionaryRateLimiter(
	options: DictionaryRateLimitOptions = {},
): DictionaryRateLimiter {
	const nowFn = options.now ?? Date.now;
	const limit = options.limit ?? DICTIONARY_RATE_LIMIT;
	const windowMs = options.windowMs ?? DICTIONARY_RATE_WINDOW_MS;
	const buckets = new Map<string, number[]>();
	let opCount = 0;

	function sweepExpired(nowMs: number) {
		const cutoff = nowMs - windowMs;
		for (const [key, list] of buckets) {
			const kept = pruneTimestamps(list, cutoff);
			if (kept.length === 0) {
				buckets.delete(key);
			} else {
				buckets.set(key, kept);
			}
		}
	}

	return {
		consume(userId: string): DictionaryRateLimitResult {
			const nowMs = nowFn();
			opCount += 1;
			if (opCount % 100 === 0) {
				sweepExpired(nowMs);
			}
			const recent = pruneTimestamps(
				buckets.get(userId) ?? [],
				nowMs - windowMs,
			);
			if (recent.length > 0) {
				buckets.set(userId, recent);
			} else {
				buckets.delete(userId);
			}

			if (recent.length >= limit) {
				const oldest = recent[0] ?? nowMs;
				const retryAfterSeconds = Math.max(
					1,
					Math.ceil((oldest + windowMs - nowMs) / 1000),
				);
				return { allowed: false, retryAfterSeconds };
			}

			buckets.set(userId, [...recent, nowMs]);
			return { allowed: true };
		},
	};
}
