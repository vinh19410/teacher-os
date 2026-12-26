import type { VocabProgressOverviewStudent } from "@teacher-os/api/contracts";
import { describe, expect, it } from "vitest";
import {
	buildVocabSearchParams,
	computeClassSummary,
	computeStudentMetrics,
	daysSinceVN,
	filterAndSortStudentRows,
	formatDeckSourceLabel,
	formatPct,
	formatRelativeDayVN,
	resolveDefaultScopeId,
	UNASSIGNED_CLASS_SCOPE,
	validateVocabSearch,
} from "./vocab-progress-helpers";

function makeActivity30(
	todayISO: string,
	entries: Array<{
		offsetFromToday: number;
		sessions: number;
		correct: number;
	}>,
) {
	const map = new Map(entries.map((e) => [e.offsetFromToday, e]));
	const baseMs = Date.parse(`${todayISO}T00:00:00Z`);
	return Array.from({ length: 30 }, (_, i) => {
		const offset = i - 29;
		const dateISO = new Date(baseMs + offset * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const match = map.get(offset);
		return {
			dateISO,
			sessions: match?.sessions ?? 0,
			correct: match?.correct ?? 0,
		};
	});
}

function makeStudent(
	overrides: Partial<VocabProgressOverviewStudent> = {},
): VocabProgressOverviewStudent {
	return {
		studentId: "st-1",
		name: "Nguyễn Minh Anh",
		phone: "0912345678",
		email: "anh@test.local",
		streak: 4,
		lastActivityAt: "2026-12-01T02:00:00.000Z",
		decks: [
			{
				deckId: "d-1",
				title: "Environment",
				classId: "cl-1",
				className: "IELTS 6.5",
				source: "class",
				total: 20,
				byLevel: [1, 2, 2, 3, 2],
				dueToday: 3,
				stateNew: 10,
				stateReview: 10,
				lastActivityAt: "2026-12-01T02:00:00.000Z",
			},
		],
		activity30Days: makeActivity30("2026-12-01", [
			{ offsetFromToday: 0, sessions: 10, correct: 8 },
			{ offsetFromToday: -1, sessions: 8, correct: 7 },
			{ offsetFromToday: -2, sessions: 6, correct: 5 },
			{ offsetFromToday: -3, sessions: 4, correct: 3 },
		]),
		...overrides,
	};
}

describe("vocab-progress-helpers", () => {
	it("validates and serializes URL search params while stripping defaults and unsafe chars", () => {
		expect(
			validateVocabSearch({
				tab: "progress",
				classId: "cl-1",
				mode: "student",
				range: "30",
				studentId: "st-2",
				filter: "attention",
				q: "  \u0007Minh\u202e Anh  ",
				sort: "due",
				dir: "desc",
			}),
		).toEqual({
			tab: "progress",
			classId: "cl-1",
			mode: "student",
			range: 30,
			studentId: "st-2",
			filter: "attention",
			q: "Minh Anh",
			sort: "due",
			dir: "desc",
		});

		expect(
			validateVocabSearch({
				tab: "unknown",
				mode: "invalid",
				range: "99",
				filter: "bogus",
				sort: "bad",
				dir: "sideways",
			}),
		).toEqual({});

		// Switching back to 'decks' clears all progress query params
		expect(
			buildVocabSearchParams({
				tab: "decks",
				classId: "cl-1",
				mode: "student",
				range: 30,
				studentId: "st-2",
				filter: "danger",
				q: "abc",
				sort: "due",
				dir: "desc",
			}),
		).toEqual({});

		// Default values are omitted on progress tab
		expect(
			buildVocabSearchParams({
				tab: "progress",
				classId: "cl-1",
				mode: "class",
				range: 7,
				filter: "all",
				q: "",
				sort: "status",
				dir: "asc",
			}),
		).toEqual({
			tab: "progress",
			classId: "cl-1",
		});
	});

	it("computes daysSinceVN using Asia/Ho_Chi_Minh across UTC midnight boundary", () => {
		// 17:30 UTC on 2026-11-30 is 00:30 VN on 2026-12-01 -> 0 days since todayISO 2026-12-01
		expect(daysSinceVN("2026-11-30T17:30:00.000Z", "2026-12-01")).toBe(0);
		// 16:30 UTC on 2026-11-30 is 23:30 VN on 2026-11-30 -> 1 day since 2026-12-01
		expect(daysSinceVN("2026-11-30T16:30:00.000Z", "2026-12-01")).toBe(1);
		expect(daysSinceVN(null, "2026-12-01")).toBeNull();
	});

	it("computes student metrics and statuses (ok, warn, danger, idle) accurately", () => {
		const today = "2026-12-01";
		const ok = computeStudentMetrics(makeStudent(), 7, today);
		expect(ok.status).toBe("ok");
		expect(ok.strong).toBe(5);
		expect(ok.sessions).toBe(28);
		expect(ok.acc).toBeCloseTo(23 / 28);

		const danger = computeStudentMetrics(
			makeStudent({
				lastActivityAt: "2026-11-25T05:00:00.000Z", // 6 days ago VN
				activity30Days: makeActivity30(today, [
					{ offsetFromToday: -6, sessions: 5, correct: 4 },
				]),
			}),
			7,
			today,
		);
		expect(danger.status).toBe("danger");
		expect(danger.reasons).toEqual(["Không học 6 ngày", "3 từ chờ ôn"]);

		const warn = computeStudentMetrics(
			makeStudent({
				decks: [
					{
						deckId: "d-1",
						title: "Env",
						classId: "cl-1",
						className: "IELTS 6.5",
						source: "class",
						total: 40,
						byLevel: [10, 10, 5, 0, 0],
						dueToday: 24,
						stateNew: 15,
						stateReview: 25,
						lastActivityAt: "2026-12-01T02:00:00.000Z",
					},
				],
				activity30Days: makeActivity30(today, [
					{ offsetFromToday: 0, sessions: 10, correct: 5 },
				]),
			}),
			7,
			today,
		);
		expect(warn.status).toBe("warn");
		expect(warn.reasons).toContain("24 từ tồn đọng");
		expect(warn.reasons).toContain("Đúng 50%");
		expect(warn.reasons).toContain("Chỉ học 1/7 ngày");

		const idleNoDeck = computeStudentMetrics(
			makeStudent({ decks: [], lastActivityAt: null }),
			7,
			today,
		);
		expect(idleNoDeck.status).toBe("idle");
		expect(idleNoDeck.reasons).toEqual(["Chưa được giao bộ từ nào"]);
	});

	it("sorts 'act' by 7-day sessions even when range is 30, and supports diacritic-insensitive Vietnamese search", () => {
		const today = "2026-12-01";
		const stHigh30Low7 = makeStudent({
			studentId: "st-high30",
			name: "Đặng Gia Khang",
			activity30Days: makeActivity30(today, [
				{ offsetFromToday: -20, sessions: 100, correct: 90 },
				{ offsetFromToday: 0, sessions: 1, correct: 1 },
			]),
		});
		const stLow30High7 = makeStudent({
			studentId: "st-high7",
			name: "Bùi Phương Linh",
			activity30Days: makeActivity30(today, [
				{ offsetFromToday: 0, sessions: 20, correct: 18 },
			]),
		});

		const rows = [
			{
				student: stHigh30Low7,
				metrics: computeStudentMetrics(stHigh30Low7, 30, today),
			},
			{
				student: stLow30High7,
				metrics: computeStudentMetrics(stLow30High7, 30, today),
			},
		];

		const sortedByAct = filterAndSortStudentRows(rows, "all", "", {
			key: "act",
			dir: "desc",
		});
		expect(sortedByAct.map((r) => r.student.studentId)).toEqual([
			"st-high7",
			"st-high30",
		]);

		const filteredVi = filterAndSortStudentRows(rows, "all", "dang gia", {
			key: "name",
			dir: "asc",
		});
		expect(filteredVi.map((r) => r.student.studentId)).toEqual(["st-high30"]);

		const summary = computeClassSummary(rows, 30);
		expect(summary.totalStudents).toBe(2);
		expect(summary.activeCount).toBe(2);
		expect(summary.series).toHaveLength(30);
	});

	it("resolves default scope priority and formats source labels & half-away-from-zero percentages", () => {
		expect(
			resolveDefaultScopeId(
				[
					{ id: "c-empty", status: "active", studentIds: [] },
					{ id: "c-paused", status: "paused", studentIds: ["s1"] },
					{ id: "c-active", status: "active", studentIds: ["s2"] },
				],
				2,
			),
		).toBe("c-active");

		expect(
			resolveDefaultScopeId(
				[{ id: "c-empty", status: "active", studentIds: [] }],
				3,
			),
		).toBe(UNASSIGNED_CLASS_SCOPE);

		expect(
			resolveDefaultScopeId(
				[{ id: "c-empty", status: "active", studentIds: [] }],
				0,
			),
		).toBe("c-empty");

		expect(formatPct(0.005)).toBe("1%");
		expect(formatPct(null)).toBe("—");
		expect(formatRelativeDayVN(0)).toBe("Hôm nay");
		expect(formatRelativeDayVN(1)).toBe("Hôm qua");
		expect(formatRelativeDayVN(null)).toBe("Chưa học");

		expect(
			formatDeckSourceLabel(
				{
					deckId: "d1",
					title: "T",
					classId: "c1",
					className: "IELTS 7.0",
					source: "class",
					total: 10,
					byLevel: [0, 0, 0, 0, 0],
					dueToday: 0,
					stateNew: 10,
					stateReview: 0,
					lastActivityAt: null,
				},
				new Map(),
			),
		).toBe("Lớp IELTS 7.0");
	});
});
