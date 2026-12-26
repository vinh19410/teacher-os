// @vitest-environment jsdom
import type { VocabProgressOverviewResponse } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	classRow,
	enrollmentRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
} from "@/test/kernel-harness";
import {
	buildVocabSearchParams,
	type VocabSearchParams,
} from "./vocab-progress-helpers";
import { VocabProgressTab } from "./vocab-progress-tab";

function makeActivity30(
	todayISO: string,
	entries: Array<{ offset: number; sessions: number; correct: number }>,
) {
	const map = new Map(entries.map((e) => [e.offset, e]));
	const base = Date.parse(`${todayISO}T00:00:00Z`);
	return Array.from({ length: 30 }, (_, i) => {
		const offset = i - 29;
		const dateISO = new Date(base + offset * 86_400_000)
			.toISOString()
			.slice(0, 10);
		const e = map.get(offset);
		return {
			dateISO,
			sessions: e?.sessions ?? 0,
			correct: e?.correct ?? 0,
		};
	});
}

function buildOverviewFixture(): VocabProgressOverviewResponse {
	const today = "2026-12-01";
	return {
		todayISO: today,
		scope: "class",
		classId: "cl-1",
		students: [
			{
				studentId: "st-ok",
				name: "Nguyễn Minh Anh",
				phone: "0901",
				email: "",
				streak: 5,
				lastActivityAt: "2026-12-01T02:00:00.000Z",
				decks: [
					{
						deckId: "d-env",
						title: "IELTS Topic: Environment",
						classId: "cl-1",
						className: "IELTS 6.5",
						source: "class",
						total: 60,
						byLevel: [5, 5, 10, 15, 15],
						dueToday: 3,
						stateNew: 10,
						stateReview: 50,
						lastActivityAt: "2026-12-01T02:00:00.000Z",
					},
				],
				activity30Days: makeActivity30(today, [
					{ offset: 0, sessions: 12, correct: 10 },
					{ offset: -1, sessions: 10, correct: 9 },
					{ offset: -2, sessions: 8, correct: 7 },
					{ offset: -3, sessions: 6, correct: 5 },
					{ offset: -12, sessions: 4, correct: 3 },
				]),
			},
			{
				studentId: "st-warn",
				name: "Trần Quốc Bảo",
				phone: "0902",
				email: "",
				streak: 1,
				lastActivityAt: "2026-11-30T02:00:00.000Z",
				decks: [
					{
						deckId: "d-env",
						title: "IELTS Topic: Environment",
						classId: "cl-1",
						className: "IELTS 6.5",
						source: "class",
						total: 60,
						byLevel: [12, 8, 5, 2, 1],
						dueToday: 24,
						stateNew: 32,
						stateReview: 28,
						lastActivityAt: "2026-11-30T02:00:00.000Z",
					},
				],
				activity30Days: makeActivity30(today, [
					{ offset: -1, sessions: 8, correct: 4 },
					{ offset: -20, sessions: 50, correct: 45 },
				]),
			},
			{
				studentId: "st-danger",
				name: "Phạm Đức Huy",
				phone: "0903",
				email: "",
				streak: 0,
				lastActivityAt: "2026-11-23T02:00:00.000Z",
				decks: [
					{
						deckId: "d-sug",
						title: "Writing Task 2 Mistakes",
						classId: null,
						className: "",
						source: "suggested",
						total: 20,
						byLevel: [4, 2, 2, 0, 0],
						dueToday: 8,
						stateNew: 12,
						stateReview: 8,
						lastActivityAt: "2026-11-23T02:00:00.000Z",
					},
				],
				activity30Days: makeActivity30(today, [
					{ offset: -8, sessions: 6, correct: 5 },
				]),
			},
			{
				studentId: "st-idle",
				name: "Đỗ Khánh Toàn",
				phone: "0904",
				email: "",
				streak: 0,
				lastActivityAt: null,
				decks: [],
				activity30Days: makeActivity30(today, []),
			},
		],
	};
}

function VocabProgressTabHost({
	initialSearch = { tab: "progress" },
}: {
	initialSearch?: VocabSearchParams;
}) {
	const [search, setSearch] = useState<VocabSearchParams>(initialSearch);
	return (
		<VocabProgressTab
			search={search}
			onUpdateSearch={(patch) =>
				setSearch(buildVocabSearchParams({ ...search, ...patch }))
			}
		/>
	);
}

function startStandardOverviewServer() {
	const overview = buildOverviewFixture();
	const snapshot = snapshotFixture({
		classes: [
			classRow({ id: "cl-1", name: "IELTS 6.5", status: "active" }),
			classRow({ id: "cl-empty", name: "Foundation", status: "active" }),
		],
		students: [
			studentRow({ id: "st-ok", name: "Nguyễn Minh Anh" }),
			studentRow({ id: "st-warn", name: "Trần Quốc Bảo" }),
			studentRow({ id: "st-danger", name: "Phạm Đức Huy" }),
			studentRow({ id: "st-idle", name: "Đỗ Khánh Toàn" }),
			studentRow({ id: "st-unassigned", name: "Học viên Tự do" }),
		],
		enrollments: [
			enrollmentRow({ id: "e1", classId: "cl-1", studentId: "st-ok" }),
			enrollmentRow({ id: "e2", classId: "cl-1", studentId: "st-warn" }),
			enrollmentRow({ id: "e3", classId: "cl-1", studentId: "st-danger" }),
			enrollmentRow({ id: "e4", classId: "cl-1", studentId: "st-idle" }),
		],
	});

	startKernelServer(snapshot, (req) => {
		if (
			req.method === "GET" &&
			req.path === "/api/kernel/vocab/progress/overview?classId=cl-1"
		) {
			return { status: 200, body: overview };
		}
		if (
			req.method === "GET" &&
			req.path === "/api/kernel/vocab/progress/overview?scope=unassigned"
		) {
			return {
				status: 200,
				body: {
					todayISO: "2026-12-01",
					scope: "unassigned",
					classId: null,
					students: [
						{
							...overview.students[0],
							studentId: "st-unassigned",
							name: "Học viên Tự do",
						},
					],
				},
			};
		}
		return undefined;
	});
}

describe("VocabProgressTab redesigned UI", () => {
	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("renders class KPIs, mastery breakdown, attention list, chip filters, sorting, and debounced search", async () => {
		startStandardOverviewServer();

		renderWithKernel(<VocabProgressTabHost />);

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-ok"),
			).toBeDefined();
		});

		// Class KPIs
		expect(
			screen.getByTestId("vocab-progress-kpi-active").textContent,
		).toContain("2");
		expect(screen.getByTestId("vocab-progress-kpi-due").textContent).toContain(
			"35",
		);

		// Attention list shows st-danger and st-warn
		expect(
			screen.getByTestId("vocab-progress-attention-st-danger"),
		).toBeDefined();
		expect(
			screen.getByTestId("vocab-progress-attention-st-warn"),
		).toBeDefined();

		// Filter chip "Ngừng học"
		fireEvent.click(screen.getByRole("button", { name: "Ngừng học" }));
		expect(screen.queryByTestId("vocab-progress-student-row-st-ok")).toBeNull();
		expect(
			screen.getByTestId("vocab-progress-student-row-st-danger"),
		).toBeDefined();

		// Reset to "Tất cả"
		fireEvent.click(screen.getByRole("button", { name: "Tất cả" }));
		expect(
			screen.getByTestId("vocab-progress-student-row-st-ok"),
		).toBeDefined();

		// Switch range to 30 days and sort by "Hoạt động 7 ngày" -> st-ok (36 sessions in 7d) beats st-warn (8 in 7d, 58 in 30d)
		fireEvent.click(screen.getByTestId("vocab-progress-range-30"));
		const actSortBtn = screen.getByRole("button", { name: "Hoạt động 7 ngày" });
		fireEvent.click(actSortBtn);
		const rowsAfterSort = screen.getAllByTestId(/^vocab-progress-student-row-/);
		expect(rowsAfterSort[0]?.getAttribute("data-testid")).toBe(
			"vocab-progress-student-row-st-ok",
		);

		// Combined chip filter + debounced search + atomic clear filters
		fireEvent.click(screen.getByRole("button", { name: "Ngừng học" }));
		const searchInput = screen.getByPlaceholderText("Tìm theo tên");
		fireEvent.change(searchInput, { target: { value: "khong-ton-tai" } });
		await waitFor(() => {
			expect(screen.getByText("Không có học viên phù hợp")).toBeDefined();
		});
		fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc" }));
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-ok"),
			).toBeDefined();
			expect(
				screen.getByTestId("vocab-progress-student-row-st-danger"),
			).toBeDefined();
		});
		expect((searchInput as HTMLInputElement).value).toBe("");
	});

	it("opens slide-over sheet with focus trap and switches to student mode and unassigned scope", async () => {
		startStandardOverviewServer();

		renderWithKernel(<VocabProgressTabHost />);

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-ok"),
			).toBeDefined();
		});

		// Open sheet from row button -> focus moves into close button, Tab stays trapped, Escape restores focus
		const triggerBtn = screen.getByTestId("vocab-progress-student-row-st-ok");
		triggerBtn.focus();
		fireEvent.click(triggerBtn);

		const dialog = await screen.findByRole("dialog");
		expect(dialog).toBeDefined();
		expect(
			within(dialog).getByTestId("vocab-progress-deck-source-d-env")
				.textContent,
		).toBe("Lớp IELTS 6.5");

		const closeBtn = within(dialog).getByRole("button", {
			name: "Đóng chi tiết học viên",
		});
		expect(document.activeElement).toBe(closeBtn);

		// jsdom-safe Tab trap: pressing Shift+Tab wraps to last focusable (or stays on closeBtn if single)
		fireEvent.keyDown(document, { key: "Tab", shiftKey: true });
		expect(dialog.contains(document.activeElement)).toBe(true);

		// Backdrop pointerdown + click closes sheet, while drag from inside dialog to backdrop does NOT close
		fireEvent.pointerDown(dialog);
		fireEvent.click(dialog.parentElement as HTMLElement);
		expect(screen.queryByRole("dialog")).not.toBeNull();

		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(screen.queryByRole("dialog")).toBeNull();
		});
		expect(document.activeElement).toBe(triggerBtn);

		// Switching class before 300ms search debounce must discard draft query instead of leaking to new class
		const searchBeforeSwitch = screen.getByPlaceholderText("Tìm theo tên");
		fireEvent.change(searchBeforeSwitch, { target: { value: "minh" } });
		fireEvent.change(screen.getByTestId("vocab-progress-class-select"), {
			target: { value: "unassigned" },
		});
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-unassigned"),
			).toBeDefined();
		});
		expect(
			(screen.getByPlaceholderText("Tìm theo tên") as HTMLInputElement).value,
		).toBe("");

		// Switch back to cl-1 then test "Từng học viên" mode & "Chưa xếp lớp"
		fireEvent.change(screen.getByTestId("vocab-progress-class-select"), {
			target: { value: "cl-1" },
		});
		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-ok"),
			).toBeDefined();
		});

		// Switch to "Từng học viên" mode
		fireEvent.click(screen.getByTestId("vocab-progress-mode-student"));
		expect(screen.getByTestId("vocab-progress-student-select")).toBeDefined();
		expect(screen.getByTestId("vocab-progress-stat-due")).toBeDefined();

		// Switch class dropdown to "Chưa xếp lớp"
		fireEvent.change(screen.getByTestId("vocab-progress-class-select"), {
			target: { value: "unassigned" },
		});
		await waitFor(() => {
			expect(screen.getByDisplayValue("Học viên Tự do")).toBeDefined();
		});
	});

	it("shows error state with retry, empty class state, empty org state, and mobile card layout (<768px)", async () => {
		let failFirst = true;
		const overview = buildOverviewFixture();
		const snapshot = snapshotFixture({
			classes: [
				classRow({ id: "cl-1", name: "IELTS 6.5", status: "active" }),
				classRow({ id: "cl-empty", name: "Empty Class", status: "active" }),
			],
			students: [studentRow({ id: "st-ok", name: "Nguyễn Minh Anh" })],
			enrollments: [
				enrollmentRow({ id: "e1", classId: "cl-1", studentId: "st-ok" }),
			],
		});

		startKernelServer(snapshot, (req) => {
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab/progress/overview?classId=cl-1"
			) {
				if (failFirst) {
					failFirst = false;
					return { status: 500, body: { error: "boom" } };
				}
				return {
					status: 200,
					body: { ...overview, students: [overview.students[0]] },
				};
			}
			if (
				req.method === "GET" &&
				req.path === "/api/kernel/vocab/progress/overview?classId=cl-empty"
			) {
				return {
					status: 200,
					body: {
						todayISO: "2026-12-01",
						scope: "class",
						classId: "cl-empty",
						students: [],
					},
				};
			}
			return undefined;
		});

		// Simulate mobile viewport (< 768px)
		vi.stubGlobal("matchMedia", (query: string) => ({
			matches: !query.includes("min-width: 768px"),
			media: query,
			onchange: null,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn(),
		}));

		renderWithKernel(<VocabProgressTabHost />);

		await waitFor(() => {
			expect(
				screen.getByText("Không tải được tiến độ của lớp này"),
			).toBeDefined();
		});

		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));

		await waitFor(() => {
			expect(
				screen.getByTestId("vocab-progress-student-row-st-ok"),
			).toBeDefined();
		});
		// Mobile renders list cards instead of desktop <table>
		expect(screen.queryByRole("table")).toBeNull();
		expect(screen.getByTestId("vocab-progress-mobile-list")).toBeDefined();

		// Empty class
		fireEvent.change(screen.getByTestId("vocab-progress-class-select"), {
			target: { value: "cl-empty" },
		});
		await waitFor(() => {
			expect(screen.getByText("Lớp chưa có học viên")).toBeDefined();
		});

		cleanup();
		vi.unstubAllGlobals();

		// Empty org
		startKernelServer(snapshotFixture({ students: [], classes: [] }));
		renderWithKernel(<VocabProgressTabHost />);
		await waitFor(() => {
			expect(
				screen.getByText(
					"Chưa có học viên nào trong trung tâm để theo dõi tiến độ.",
				),
			).toBeDefined();
		});
	});
});
