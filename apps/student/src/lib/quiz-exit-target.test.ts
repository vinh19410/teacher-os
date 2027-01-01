import { describe, expect, it } from "vitest";
import {
	resolveQuizExitLabel,
	resolveQuizExitTarget,
} from "./quiz-exit-target";

describe("leaving a part of a test", () => {
	it("goes back to the test page and names it", () => {
		const target = resolveQuizExitTarget({
			sourceKind: "assignment",
			classId: "cls-1",
			returnTo: "/learn/tests/key-1",
		});
		expect(target).toEqual({ to: "returnTo", href: "/learn/tests/key-1" });
		expect(resolveQuizExitLabel(target)).toBe("Về bộ đề");
	});

	it("keeps the class list for an assignment on its own", () => {
		const target = resolveQuizExitTarget({
			sourceKind: "assignment",
			classId: "cls-1",
		});
		expect(target.to).toBe("/classes/$classId");
		expect(resolveQuizExitLabel(target)).toBe("Danh sách bài tập");
	});
});
