import { describe, expect, test } from "vitest";
import { classSessionProgress, classSubmissionStat } from "./class-card-stats";

describe("class card stats (#973)", () => {
	test("progress counts sessions that already happened, and names attendance separately", () => {
		const progress = classSessionProgress({
			sessionsDone: 0,
			sessionsElapsed: 8,
			sessionsTotal: 12,
		});
		expect(progress.headline).toBe("Đã diễn ra 8/12 buổi");
		expect(progress.detail).toBe("Đã điểm danh 0/8");
	});

	test("hides the attendance line when every elapsed session is marked", () => {
		const progress = classSessionProgress({
			sessionsDone: 4,
			sessionsElapsed: 4,
			sessionsTotal: 12,
		});
		expect(progress.detail).toBeNull();
	});

	test("clamps elapsed to at least attended sessions", () => {
		const progress = classSessionProgress({
			sessionsDone: 3,
			sessionsElapsed: 1,
			sessionsTotal: 12,
		});
		expect(progress.elapsed).toBe(3);
		expect(progress.headline).toBe("Đã diễn ra 3/12 buổi");
		expect(progress.detail).toBeNull();
	});

	test("submission stat uses the same denominator as the assignment row", () => {
		expect(
			classSubmissionStat({
				submitted: 3,
				totalSlots: 4,
				assignmentCount: 1,
			}),
		).toEqual({
			num: "3/4",
			label: "đã nộp",
			sub: "1/4 còn lại",
		});
	});

	test("empty class has no pending-assignment count", () => {
		expect(
			classSubmissionStat({
				submitted: 0,
				totalSlots: 0,
				assignmentCount: 0,
			}),
		).toEqual({ num: "—", label: "đã nộp", sub: "Chưa giao bài" });
		expect(
			classSubmissionStat({
				submitted: 0,
				totalSlots: 0,
				assignmentCount: 0,
				lockedCount: 2,
			}).sub,
		).toBe("Chưa mở bài nào");
	});
});
