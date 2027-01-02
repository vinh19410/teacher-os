// @vitest-environment jsdom

import type {
	StudentAssignment,
	StudentTestDeliveryResponse,
} from "@teacher-os/api/contracts";
import { cleanup, render, screen, within } from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { TestDeliveryView, TestNextStep } from "./test-delivery-view";

vi.mock("@tanstack/react-router", () => ({
	Link: ({
		children,
		to,
		params,
		search,
		...props
	}: {
		children: ReactNode;
		to: string;
		params?: Record<string, string>;
		search?: Record<string, string>;
	}) => {
		const path = Object.entries(params ?? {}).reduce(
			(acc, [k, v]) => acc.replace(`$${k}`, v),
			to,
		);
		const query = search ? `?${new URLSearchParams(search)}` : "";
		return (
			<a href={`${path}${query}`} {...props}>
				{children}
			</a>
		);
	},
}));

afterEach(cleanup);

const TODAY = "2026-12-10";
const NOW_MS = Date.parse("2026-12-10T03:00:00Z");
const RETURN = `returnTo=${encodeURIComponent("/learn/tests/key-1")}`;

function part(
	position: number,
	overrides: Partial<StudentAssignment> = {},
): StudentAssignment {
	return {
		id: `ca-${position}`,
		title: `Đề số ${position + 1}`,
		source: "class_assignment",
		classId: "cls-1",
		className: "Lớp A",
		due: "2026-12-20",
		submittedAt: null,
		scores: null,
		testDelivery: { key: "key-1", title: "Đề giữa khóa", position },
		...overrides,
	};
}

const delivery = (
	assignments: StudentAssignment[],
): StudentTestDeliveryResponse => ({
	key: "key-1",
	title: "Đề giữa khóa",
	assignments,
});

const SUBMITTED = { submittedAt: "2026-12-09T01:00:00Z" };

describe("TestDeliveryView", () => {
	it("lists the parts in order with skill, state, own score and a way in", () => {
		render(
			<TestDeliveryView
				delivery={delivery([
					part(0, {
						skill: "reading",
						objectiveScore: { correctCount: 8, totalQuestions: 10 },
						...SUBMITTED,
					}),
					part(1, {
						skill: "writing",
						gradedAt: "2026-12-09T05:00:00Z",
						scores: { task: 6, coherence: 6, lexical: 6, grammar: 6 },
						...SUBMITTED,
					}),
					part(2, { skill: "listening" }),
				])}
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expect(
			screen.getByRole("heading", { level: 1, name: "Đề giữa khóa" }),
		).toBeTruthy();
		expect(screen.getByText(/Đã nộp 2\/3 phần/)).toBeTruthy();
		expect(screen.getByText(/được làm và nộp riêng/)).toBeTruthy();

		const rows = within(
			screen.getByRole("region", { name: "Các phần của bộ đề" }),
		).getAllByRole("listitem");
		expect(rows).toHaveLength(3);
		const [reading, writing, listening] = rows.map((row) => within(row));
		expect(reading?.getByText("Phần 1 · Reading · Đúng 8/10 câu")).toBeTruthy();
		expect(reading?.getByText("Đã nộp")).toBeTruthy();
		expect(writing?.getByText("Điểm: 6")).toBeTruthy();
		expect(listening?.getByText("Chưa nộp")).toBeTruthy();
		expect(
			listening
				?.getByRole("link", { name: "Làm bài: Phần 3, Đề số 3" })
				.getAttribute("href"),
		).toBe(`/learn/quizzes/ca-2?${RETURN}`);
		expect(
			reading
				?.getByRole("link", { name: "Xem lại kết quả: Phần 1, Đề số 1" })
				.getAttribute("href"),
		).toBe(`/learn/quizzes/ca-0?${RETURN}`);
	});

	it("says so when every part is handed in", () => {
		render(
			<TestDeliveryView
				delivery={delivery([part(0, SUBMITTED), part(1, SUBMITTED)])}
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expect(screen.getByText(/Bạn đã nộp tất cả các phần/)).toBeTruthy();
		expect(screen.queryByRole("link", { name: /^Làm bài/ })).toBeNull();
	});

	it("does not call a half-locked test finished", () => {
		const testDelivery = {
			key: "key-1",
			title: "Đề giữa khóa",
			position: 0,
			lockedParts: 3,
		};
		render(
			<TestDeliveryView
				delivery={delivery([part(0, { ...SUBMITTED, testDelivery })])}
				todayISO={TODAY}
				nowMs={NOW_MS}
			/>,
		);
		expect(screen.getByText(/Đã nộp 1\/4 phần/)).toBeTruthy();
		expect(screen.getByText(/Còn 3 phần đang khóa/)).toBeTruthy();
		expect(screen.getByTestId("milestone-locked-notice")).toBeTruthy();
		expect(screen.queryByText(/đã nộp tất cả/)).toBeNull();
	});
});

describe("TestNextStep", () => {
	it("leads to the first part not handed in and keeps the way back", () => {
		render(
			<TestNextStep
				delivery={delivery([part(0, SUBMITTED), part(1), part(2)])}
			/>,
		);
		expect(
			screen
				.getByRole("link", { name: "Làm phần tiếp theo" })
				.getAttribute("href"),
		).toBe(`/learn/quizzes/ca-1?${RETURN}`);
		expect(
			screen.getByRole("link", { name: "Về bộ đề" }).getAttribute("href"),
		).toBe("/learn/tests/key-1");
		expect(screen.getByText(/Tiếp theo: Phần 2, Đề số 2/)).toBeTruthy();
	});

	it("only offers the way back after the last part", () => {
		render(
			<TestNextStep
				delivery={delivery([part(0, SUBMITTED), part(1, SUBMITTED)])}
			/>,
		);
		expect(
			screen.queryByRole("link", { name: "Làm phần tiếp theo" }),
		).toBeNull();
		expect(screen.getByRole("link", { name: "Về bộ đề" })).toBeTruthy();
	});
});
