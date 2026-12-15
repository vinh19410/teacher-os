import { describe, expect, test } from "vitest";
import { createSpeakingAnalysisRateLimiter } from "./rate-limit";

describe("speaking analysis rate limiter", () => {
	test("giới hạn 5 req/phút/user & 10 req/giờ/attempt, request 429 không trừ quota và mở lại khi hết cửa sổ", () => {
		let nowMs = 1_000_000;
		const limiter = createSpeakingAnalysisRateLimiter({
			now: () => nowMs,
		});

		// User gửi 5 lần liên tiếp trên các attempt khác nhau -> cho phép cả 5
		for (let i = 0; i < 5; i += 1) {
			expect(limiter.consume({ userId: "u-1", attemptId: "att-1" })).toEqual({
				allowed: true,
			});
			nowMs += 1_000;
		}

		// Lần thứ 6 trong 60s bị chặn ở scope "user"
		const blockedUser = limiter.consume({
			userId: "u-1",
			attemptId: "att-other",
		});
		expect(blockedUser).toEqual({
			allowed: false,
			scope: "user",
			retryAfterSeconds: 55,
		});

		// Bị chặn ở user không trừ quota của attempt "att-other": user khác vẫn gửi được
		expect(limiter.consume({ userId: "u-2", attemptId: "att-other" })).toEqual({
			allowed: true,
		});

		// Qua cửa sổ 60s -> user u-1 được mở lại
		nowMs += 56_000;
		expect(limiter.consume({ userId: "u-1", attemptId: "att-1" })).toEqual({
			allowed: true,
		});

		// Tiếp tục lấp đầy hạn mức 10 req/giờ cho att-1 bằng user khác (đã có 6 hits trên att-1)
		for (let i = 0; i < 4; i += 1) {
			expect(
				limiter.consume({ userId: `u-fill-${i}`, attemptId: "att-1" }),
			).toEqual({ allowed: true });
		}

		// Lần thứ 11 trên att-1 trong 1 giờ bị chặn ở scope "attempt" dù là user mới (không trừ quota u-fresh)
		const blockedAttempt = limiter.consume({
			userId: "u-fresh",
			attemptId: "att-1",
		});
		expect(blockedAttempt.allowed).toBe(false);
		if (!blockedAttempt.allowed) {
			expect(blockedAttempt.scope).toBe("attempt");
			expect(blockedAttempt.retryAfterSeconds).toBeGreaterThan(3500);
		}

		// u-fresh chưa bị trừ quota nên gọi attempt khác vẫn thành công
		expect(
			limiter.consume({ userId: "u-fresh", attemptId: "att-other" }),
		).toEqual({ allowed: true });

		// Qua 1 giờ kể từ hit đầu tiên -> att-1 mở lại
		nowMs += 3_600_000;
		expect(
			limiter.consume({ userId: "u-fresh-2", attemptId: "att-1" }),
		).toEqual({ allowed: true });
	});
});
