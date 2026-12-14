export const COMMENT_SUGGEST_USER_LIMIT = 10;
export const COMMENT_SUGGEST_USER_WINDOW_MS = 60_000;
export const COMMENT_SUGGEST_TARGET_LIMIT = 30;
export const COMMENT_SUGGEST_TARGET_WINDOW_MS = 3_600_000;

export interface CommentSuggestionRateLimitOptions {
	now?: () => number;
	userLimit?: number;
	userWindowMs?: number;
	targetLimit?: number;
	targetWindowMs?: number;
}

export type CommentSuggestionRateLimitResult =
	| { allowed: true }
	| {
			allowed: false;
			scope: "user" | "target";
			retryAfterSeconds: number;
	  };

export interface CommentSuggestionRateLimiter {
	consume(input: {
		userId: string;
		targetKey: string;
	}): CommentSuggestionRateLimitResult;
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
 * Sliding-window rate limiter cho endpoint gợi ý nhận xét AI (#1180):
 * - 10 req/phút/user (`userId`)
 * - 30 req/giờ/bài (`targetKey`, vd `placement:<subId>` hoặc `grading:<attemptId>`)
 * Kiểm tra cả hai cửa sổ trước khi ghi nhận để request bị chặn 429 không tiêu
 * hụt hạn mức.
 */
export function createCommentSuggestionRateLimiter(
	options: CommentSuggestionRateLimitOptions = {},
): CommentSuggestionRateLimiter {
	const nowFn = options.now ?? Date.now;
	const userLimit = options.userLimit ?? COMMENT_SUGGEST_USER_LIMIT;
	const userWindowMs = options.userWindowMs ?? COMMENT_SUGGEST_USER_WINDOW_MS;
	const targetLimit = options.targetLimit ?? COMMENT_SUGGEST_TARGET_LIMIT;
	const targetWindowMs =
		options.targetWindowMs ?? COMMENT_SUGGEST_TARGET_WINDOW_MS;

	const userBuckets = new Map<string, number[]>();
	const targetBuckets = new Map<string, number[]>();
	let opCount = 0;

	function sweepExpired(nowMs: number) {
		const userCutoff = nowMs - userWindowMs;
		for (const [key, list] of userBuckets) {
			const kept = pruneTimestamps(list, userCutoff);
			if (kept.length === 0) {
				userBuckets.delete(key);
			} else {
				userBuckets.set(key, kept);
			}
		}
		const targetCutoff = nowMs - targetWindowMs;
		for (const [key, list] of targetBuckets) {
			const kept = pruneTimestamps(list, targetCutoff);
			if (kept.length === 0) {
				targetBuckets.delete(key);
			} else {
				targetBuckets.set(key, kept);
			}
		}
	}

	return {
		consume({ userId, targetKey }) {
			const nowMs = nowFn();
			opCount += 1;
			if (opCount % 100 === 0) {
				sweepExpired(nowMs);
			}

			const userRecent = pruneTimestamps(
				userBuckets.get(userId) ?? [],
				nowMs - userWindowMs,
			);
			if (userRecent.length > 0) {
				userBuckets.set(userId, userRecent);
			} else {
				userBuckets.delete(userId);
			}

			const targetRecent = pruneTimestamps(
				targetBuckets.get(targetKey) ?? [],
				nowMs - targetWindowMs,
			);
			if (targetRecent.length > 0) {
				targetBuckets.set(targetKey, targetRecent);
			} else {
				targetBuckets.delete(targetKey);
			}

			if (userRecent.length >= userLimit) {
				const oldest = userRecent[0] ?? nowMs;
				const retryAfterSeconds = Math.max(
					1,
					Math.ceil((oldest + userWindowMs - nowMs) / 1000),
				);
				return {
					allowed: false,
					scope: "user",
					retryAfterSeconds,
				};
			}

			if (targetRecent.length >= targetLimit) {
				const oldest = targetRecent[0] ?? nowMs;
				const retryAfterSeconds = Math.max(
					1,
					Math.ceil((oldest + targetWindowMs - nowMs) / 1000),
				);
				return {
					allowed: false,
					scope: "target",
					retryAfterSeconds,
				};
			}

			userBuckets.set(userId, [...userRecent, nowMs]);
			targetBuckets.set(targetKey, [...targetRecent, nowMs]);
			return { allowed: true };
		},
	};
}
