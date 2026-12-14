export const SPEAKING_ANALYSIS_USER_LIMIT = 5;
export const SPEAKING_ANALYSIS_USER_WINDOW_MS = 60_000;
export const SPEAKING_ANALYSIS_ATTEMPT_LIMIT = 10;
export const SPEAKING_ANALYSIS_ATTEMPT_WINDOW_MS = 3_600_000;

export interface SpeakingAnalysisRateLimitOptions {
	now?: () => number;
	userLimit?: number;
	userWindowMs?: number;
	attemptLimit?: number;
	attemptWindowMs?: number;
}

export type SpeakingAnalysisRateLimitResult =
	| { allowed: true }
	| {
			allowed: false;
			scope: "user" | "attempt";
			retryAfterSeconds: number;
	  };

export interface SpeakingAnalysisRateLimiter {
	consume(input: {
		userId: string;
		attemptId: string;
	}): SpeakingAnalysisRateLimitResult;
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
 * Sliding-window rate limiter cho `POST /api/grading/:attemptId/speaking-analysis`:
 * - 5 req/phút/user (`userId`)
 * - 10 req/giờ/attempt (`attemptId`)
 * Kiểm tra cả hai cửa sổ trước khi ghi nhận để request bị chặn 429 không trừ quota.
 */
export function createSpeakingAnalysisRateLimiter(
	options: SpeakingAnalysisRateLimitOptions = {},
): SpeakingAnalysisRateLimiter {
	const nowFn = options.now ?? Date.now;
	const userLimit = options.userLimit ?? SPEAKING_ANALYSIS_USER_LIMIT;
	const userWindowMs = options.userWindowMs ?? SPEAKING_ANALYSIS_USER_WINDOW_MS;
	const attemptLimit = options.attemptLimit ?? SPEAKING_ANALYSIS_ATTEMPT_LIMIT;
	const attemptWindowMs =
		options.attemptWindowMs ?? SPEAKING_ANALYSIS_ATTEMPT_WINDOW_MS;

	const userBuckets = new Map<string, number[]>();
	const attemptBuckets = new Map<string, number[]>();
	let opCount = 0;

	function sweepExpired(nowMs: number) {
		const userCutoff = nowMs - userWindowMs;
		for (const [key, list] of userBuckets) {
			const kept = pruneTimestamps(list, userCutoff);
			if (kept.length === 0) userBuckets.delete(key);
			else userBuckets.set(key, kept);
		}
		const attemptCutoff = nowMs - attemptWindowMs;
		for (const [key, list] of attemptBuckets) {
			const kept = pruneTimestamps(list, attemptCutoff);
			if (kept.length === 0) attemptBuckets.delete(key);
			else attemptBuckets.set(key, kept);
		}
	}

	return {
		consume({ userId, attemptId }) {
			const nowMs = nowFn();
			opCount += 1;
			if (opCount % 100 === 0) {
				sweepExpired(nowMs);
			}

			const userRecent = pruneTimestamps(
				userBuckets.get(userId) ?? [],
				nowMs - userWindowMs,
			);
			if (userRecent.length > 0) userBuckets.set(userId, userRecent);
			else userBuckets.delete(userId);

			const attemptRecent = pruneTimestamps(
				attemptBuckets.get(attemptId) ?? [],
				nowMs - attemptWindowMs,
			);
			if (attemptRecent.length > 0) {
				attemptBuckets.set(attemptId, attemptRecent);
			} else {
				attemptBuckets.delete(attemptId);
			}

			if (userRecent.length >= userLimit) {
				const oldest = userRecent[0] ?? nowMs;
				return {
					allowed: false,
					scope: "user",
					retryAfterSeconds: Math.max(
						1,
						Math.ceil((oldest + userWindowMs - nowMs) / 1000),
					),
				};
			}

			if (attemptRecent.length >= attemptLimit) {
				const oldest = attemptRecent[0] ?? nowMs;
				return {
					allowed: false,
					scope: "attempt",
					retryAfterSeconds: Math.max(
						1,
						Math.ceil((oldest + attemptWindowMs - nowMs) / 1000),
					),
				};
			}

			userBuckets.set(userId, [...userRecent, nowMs]);
			attemptBuckets.set(attemptId, [...attemptRecent, nowMs]);
			return { allowed: true };
		},
	};
}
