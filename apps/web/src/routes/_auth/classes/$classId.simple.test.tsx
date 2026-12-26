// @vitest-environment jsdom

import {
	act,
	cleanup,
	fireEvent,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useReducer } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	CLASS_DETAIL_TABS,
	type ClassTabParam,
	LEGACY_TAB_VALUES,
} from "@/components/class-detail/class-detail-tabs";
import {
	classRow,
	enrollmentRow,
	type KernelServer,
	lessonRow,
	renderWithKernel,
	snapshotFixture,
	startKernelServer,
	studentRow,
	syllabusRow,
} from "@/test/kernel-harness";
import { resetRouterState, routerState } from "@/test/router-mock";

vi.mock("@tanstack/react-router", async () =>
	(await import("@/test/router-mock")).routerMock(),
);

import { Route, validateClassDetailSearch } from "./$classId";

const ClassDetail = (Route as unknown as { component: () => React.ReactNode })
	.component;

// Thứ Hai 12/10/2026, 10:00 giờ Việt Nam. Lớp học mỗi thứ Hai.
const MONDAY = new Date("2026-10-12T03:00:00Z");
const LAST_WEEK = "2026-10-05";
const TODAY = "2026-10-12";
const NEXT_WEEK = "2026-10-19";

type UiMode = "classic" | "simple";

function snapshot(uiMode: UiMode, overrides: { dated?: boolean } = {}) {
	const dated = overrides.dated ?? true;
	return snapshotFixture({
		viewer: { role: "teacher", canAccessFinance: true, uiMode },
		classes: [
			classRow({
				schedule: dated ? '{"days":[0],"start":"19:00","end":"20:30"}' : "T2",
				startDate: LAST_WEEK,
				sessionsTotal: 3,
				tuitionFee: 2_000_000,
				notes: "Ghi chú đang có",
				syllabusId: "sy-c",
			}),
		],
		syllabi: [
			syllabusRow({ id: "sy-c", name: "Giáo trình của lớp", classId: "cl-1" }),
		],
		students: [
			studentRow({ id: "st-1", name: "Học viên Một" }),
			studentRow({ id: "st-2", name: "Học viên Hai" }),
		],
		enrollments: [
			enrollmentRow({ id: "en-1", studentId: "st-1" }),
			enrollmentRow({ id: "en-2", studentId: "st-2" }),
		],
		lessons: ["en-1", "en-2"].flatMap((enrollmentId) =>
			[LAST_WEEK, TODAY, NEXT_WEEK].map((date) =>
				lessonRow({
					id: `les-${enrollmentId}-${date}`,
					enrollmentId,
					day: 1,
					date: dated ? date : null,
					type: "1:2",
				}),
			),
		),
		classAssignments: [
			{
				id: "ca-1",
				classId: "cl-1",
				promptId: "pr-1",
				title: "Bài viết tuần này",
				due: "2099-02-10",
				note: "",
				createdAt: "2026-10-01T00:00:00.000Z",
				targets: [],
			},
		],
	});
}

const STUDY_PACK = {
	id: "csp-1",
	classId: "cl-1",
	packId: "sp-1",
	title: "IELTS Bridge Pack",
	startDate: "2026-10-05",
	releaseTime: "06:00",
	dueTime: "22:00",
	status: "active",
	createdAt: "2026-10-05T00:00:00.000Z",
	cancelledAt: null,
	assignments: [
		{
			assignmentId: "ca-sp-1",
			promptId: "pr-1",
			title: "An Introduction to Film Sound",
			skill: "reading",
			dayIndex: 1,
			date: "2026-10-05",
			availableAt: "2026-10-04T23:00:00.000Z",
			dueAt: "2026-10-05T15:00:00.000Z",
			isReleased: true,
			targetsTotal: 1,
			submittedCount: 0,
			submittedLateCount: 0,
			overdueCount: 0,
			pendingCount: 1,
		},
	],
};

function serve(uiMode: UiMode, overrides?: { dated?: boolean }): KernelServer {
	return startKernelServer(snapshot(uiMode, overrides), (req) => {
		if (req.method !== "GET") return undefined;
		if (req.path === "/api/study-packs") {
			return { status: 200, body: { packs: [] } };
		}
		if (req.path === "/api/classes/cl-1/study-packs") {
			return { status: 200, body: { holidays: [], packs: [STUDY_PACK] } };
		}
		if (req.path.endsWith("/assignments/ca-sp-1/submissions")) {
			return {
				status: 200,
				body: {
					assignmentId: "ca-sp-1",
					due: "2026-10-05",
					dueAt: "2026-10-05T15:00:00.000Z",
					targets: [],
				},
			};
		}
		if (req.path === "/api/classes/cl-1/materials") {
			return { status: 200, body: { items: [] } };
		}
		return undefined;
	});
}

/** Trang lớp với URL thật: mỗi lần điều hướng, search đi qua `validateSearch`
 * rồi mới tới trang, đúng như router làm. */
let rerenderPage: () => void = () => {};
function ClassPage() {
	const [, bump] = useReducer((n: number) => n + 1, 0);
	rerenderPage = bump;
	routerState.navigate = vi.fn((next: { search: Record<string, unknown> }) => {
		routerState.search = { ...validateClassDetailSearch(next.search) };
		bump();
	});
	return <ClassDetail />;
}

async function openPage(uiMode: UiMode, search: Record<string, unknown> = {}) {
	routerState.search = { ...validateClassDetailSearch(search) };
	const server = serve(uiMode);
	renderWithKernel(<ClassPage />);
	await screen.findByRole("heading", { name: "IELTS Writing", level: 1 });
	return server;
}

const tabLabels = () =>
	screen.getAllByRole("tab").map((tab) => tab.textContent);
const activeTab = () =>
	screen
		.getAllByRole("tab")
		.find((tab) => tab.getAttribute("aria-selected") === "true")?.textContent;
const selectedSession = () =>
	screen
		.getAllByTestId(/^session-select-/)
		.find((row) => row.getAttribute("aria-current") === "true")
		?.getAttribute("data-testid")
		?.replace("session-select-", "");

beforeEach(() => {
	vi.useFakeTimers({ toFake: ["Date"] });
	vi.setSystemTime(MONDAY);
	resetRouterState();
	routerState.params = { classId: "cl-1" };
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("simple class page tabs", () => {
	const CONTENT: Record<
		ClassTabParam,
		{ tab: string; shows: () => Promise<unknown> }
	> = {
		sessions: {
			tab: "Buổi học",
			shows: () => screen.findByTestId("session-detail"),
		},
		"sessions-practice": {
			tab: "Buổi học",
			shows: () => screen.findByTestId("session-detail"),
		},
		curriculum: {
			tab: "Buổi học",
			shows: () => screen.findByText("Giáo trình của lớp"),
		},
		assignments: {
			tab: "Bài tập",
			shows: () => screen.findByRole("article", { name: "Bài viết tuần này" }),
		},
		"study-pack": {
			tab: "Bài tập",
			shows: () => screen.findByText("IELTS Bridge Pack"),
		},
		stats: {
			tab: "Bài tập",
			shows: () => screen.findByTestId("stats-filter-student"),
		},
		roster: {
			tab: "Học viên",
			shows: () => screen.findByText("Học viên Một"),
		},
		notes: {
			tab: "Học viên",
			shows: () => screen.findByDisplayValue("Ghi chú đang có"),
		},
		materials: {
			tab: "Học liệu",
			shows: () => screen.findByTestId("class-shared-materials-empty"),
		},
		vocab: {
			tab: "Học liệu",
			shows: () => screen.findByText("Từ vựng SRS"),
		},
	};

	it.each([...CLASS_DETAIL_TABS, ...LEGACY_TAB_VALUES])(
		"opens the content of ?tab=%s without rewriting the URL",
		async (tab) => {
			await openPage("simple", { tab });
			expect(tabLabels()).toEqual([
				"Buổi học",
				"Bài tập",
				"Học viên",
				"Học liệu",
			]);
			expect(activeTab()).toBe(CONTENT[tab].tab);
			expect(await CONTENT[tab].shows()).toBeTruthy();
			expect(routerState.navigate).not.toHaveBeenCalled();
			expect(routerState.search).toEqual({ tab });
		},
	);

	it("opens the Self Study Plan assignment named by ?assignmentId=", async () => {
		await openPage("simple", { tab: "study-pack", assignmentId: "ca-sp-1" });
		expect(
			await screen.findByRole("dialog", { name: "Ngày 1 — 05/10/2026" }),
		).toBeTruthy();
	});

	it("applies the stats filters from the URL and keeps the chosen session", async () => {
		const server = await openPage("simple", {
			tab: "stats",
			studentId: "st-2",
			period: "90d",
			session: LAST_WEEK,
		});
		await waitFor(() => {
			const request = server.writes.find((w) =>
				w.path.startsWith("/api/analytics/question-types"),
			);
			expect(request?.path).toContain("studentId=st-2");
			expect(request?.path).toContain("period=90d");
		});
		fireEvent.change(screen.getByTestId("stats-filter-student"), {
			target: { value: "st-1" },
		});
		expect(routerState.search).toMatchObject({
			tab: "stats",
			studentId: "st-1",
			session: LAST_WEEK,
		});
	});

	it("writes tab values the full interface also understands", async () => {
		await openPage("simple");
		fireEvent.click(screen.getByRole("tab", { name: "Học viên" }));
		expect(routerState.search).toEqual({ tab: "roster" });
		fireEvent.click(screen.getByRole("tab", { name: "Bài tập" }));
		expect(routerState.search).toEqual({ tab: "assignments" });
		fireEvent.click(screen.getByRole("button", { name: "Self Study Plan" }));
		expect(routerState.search).toEqual({ tab: "study-pack" });
		fireEvent.click(screen.getByRole("tab", { name: "Buổi học" }));
		expect(routerState.search).toEqual({});
	});

	it.each(["simple", "classic"] as const)(
		"never carries an unsaved note over to another class (%s)",
		async (uiMode) => {
			routerState.search = { tab: "notes" };
			const server = serve(uiMode);
			server.snapshot.classes.push(
				classRow({ id: "cl-2", name: "Lớp thứ hai", notes: "Ghi chú lớp hai" }),
			);
			renderWithKernel(<ClassPage />);
			fireEvent.change(await screen.findByDisplayValue("Ghi chú đang có"), {
				target: { value: "Đang gõ cho lớp một" },
			});

			// Cùng một route nên trang không mount lại khi chỉ đổi lớp.
			routerState.params = { classId: "cl-2" };
			act(() => rerenderPage());
			await screen.findByRole("heading", { name: "Lớp thứ hai", level: 1 });
			expect(screen.queryByDisplayValue("Đang gõ cho lớp một")).toBeNull();
			fireEvent.click(screen.getByRole("button", { name: "Lưu ghi chú" }));
			await waitFor(() =>
				expect(
					server.writes.filter((w) => w.method !== "GET").map((w) => w.body),
				).toEqual([expect.objectContaining({ notes: "Ghi chú lớp hai" })]),
			);

			routerState.params = { classId: "cl-1" };
			act(() => rerenderPage());
			expect(await screen.findByDisplayValue("Ghi chú đang có")).toBeTruthy();
		},
	);

	it("keeps an unsaved note while switching tabs", async () => {
		await openPage("simple", { tab: "roster" });
		fireEvent.change(await screen.findByDisplayValue("Ghi chú đang có"), {
			target: { value: "Đang gõ dở" },
		});
		fireEvent.click(screen.getByRole("tab", { name: "Buổi học" }));
		fireEvent.click(screen.getByRole("tab", { name: "Học viên" }));
		expect(await screen.findByDisplayValue("Đang gõ dở")).toBeTruthy();
	});
});

describe("simple class page header", () => {
	async function menuItems() {
		fireEvent.click(screen.getByTestId("class-more-actions"));
		const items = await screen.findAllByRole("menuitem");
		return items.map((item) => item.textContent);
	}

	it("shows one main action per tab and moves class management into Thêm", async () => {
		await openPage("simple");
		expect(
			screen.getByRole("button", { name: "Điểm danh hôm nay" }),
		).toBeTruthy();
		for (const name of ["Sắp xếp buổi", "Chỉnh sửa", "Tạm dừng lớp"]) {
			expect(screen.queryByRole("button", { name })).toBeNull();
		}
		expect(await menuItems()).toEqual([
			"Sắp xếp buổi",
			"Chỉnh sửa",
			"Chốt khai giảng",
			"Tạm dừng lớp",
		]);
	});

	it("sums the class up in one line, including its start date", async () => {
		await openPage("simple");
		expect(screen.getByText(/^2 học viên · Từ 05\/10\/2026 · /)).toBeTruthy();
	});

	it.each([
		["simple", /Mở menu “Thêm” ở góc trên rồi chọn “Sắp xếp buổi”/],
		["classic", /Nhấn “Sắp xếp buổi” ở góc trên/],
	] as const)(
		"points at where the arrange action really is (%s)",
		async (uiMode, text) => {
			const server = serve(uiMode);
			Object.assign(server.snapshot, { lessons: [], enrollments: [] });
			Object.assign(server.snapshot.classes[0] ?? {}, {
				schedule: "",
				startDate: "",
				sessionsTotal: 0,
			});
			renderWithKernel(<ClassPage />);
			expect(await screen.findByText(text)).toBeTruthy();
		},
	);

	it("offers assigning and adding students exactly once on their tabs", async () => {
		await openPage("simple", { tab: "assignments" });
		expect(
			screen.getAllByRole("button", { name: "+ Giao bài tập" }),
		).toHaveLength(1);
		fireEvent.click(screen.getByRole("tab", { name: "Học viên" }));
		expect(
			screen.getAllByRole("button", { name: "+ Thêm học viên vào lớp" }),
		).toHaveLength(1);
		expect(screen.getByText(/^Học phí:/)).toBeTruthy();
	});

	it("opens the material picker from the Học liệu action", async () => {
		await openPage("simple", { tab: "materials" });
		fireEvent.click(
			screen.getByRole("button", { name: "Chọn từ kho tài liệu" }),
		);
		expect(
			await screen.findByRole("dialog", { name: "Chọn từ kho tài liệu" }),
		).toBeTruthy();
	});

	it.each(["Chỉnh sửa", "Tạm dừng lớp", "Chốt khai giảng", "Sắp xếp buổi"])(
		"returns focus to Thêm after closing the dialog opened from %s",
		async (item) => {
			await openPage("simple");
			const trigger = screen.getByTestId("class-more-actions");
			trigger.focus();
			fireEvent.click(trigger);
			const menuItem = await screen.findByRole("menuitem", { name: item });
			menuItem.focus();
			fireEvent.click(menuItem);
			const dialog = await screen.findByRole("dialog");
			await waitFor(() =>
				expect(dialog.contains(document.activeElement)).toBe(true),
			);
			fireEvent.keyDown(document, { key: "Escape" });
			await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
			expect(document.activeElement).toBe(trigger);
		},
	);

	it("keeps today's role checks: a teaching assistant cannot pause or open the class", async () => {
		const server = serve("simple");
		server.snapshot.viewer = {
			role: "ta",
			canAccessFinance: false,
			uiMode: "simple",
		};
		renderWithKernel(<ClassPage />);
		await screen.findByRole("heading", { name: "IELTS Writing", level: 1 });
		expect(await menuItems()).toEqual(["Sắp xếp buổi", "Chỉnh sửa"]);
	});
});

describe("session deep link", () => {
	it.each(["simple", "classic"] as const)(
		"opens the session named in the URL (%s)",
		async (uiMode) => {
			await openPage(uiMode, { session: LAST_WEEK });
			expect(selectedSession()).toBe(LAST_WEEK);
			expect(
				within(screen.getByTestId("session-detail")).getByRole("heading", {
					level: 2,
					name: /05\/10/,
				}),
			).toBeTruthy();
		},
	);

	it.each([
		["malformed", "12-10-2026"],
		["impossible", "2026-02-30"],
		["unknown", "2026-10-13"],
	])("falls back to the default session for a %s date", async (_, session) => {
		await openPage("simple", { session, action: "attendance" });
		expect(selectedSession()).toBe(TODAY);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("opens the session list of a class whose lessons have no dates", async () => {
		routerState.search = {
			...validateClassDetailSearch({
				tab: "sessions",
				session: TODAY,
				action: "attendance",
			}),
		};
		serve("simple", { dated: false });
		renderWithKernel(<ClassPage />);
		await screen.findByRole("heading", { name: "IELTS Writing", level: 1 });
		expect(activeTab()).toBe("Buổi học");
		expect(screen.getByRole("columnheader", { name: "Ngày" })).toBeTruthy();
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it.each(["simple", "classic"] as const)(
		"stays on the newly picked session after a reload (%s)",
		async (uiMode) => {
			await openPage(uiMode, { session: LAST_WEEK });
			fireEvent.click(screen.getByTestId(`session-select-${NEXT_WEEK}`));
			expect(selectedSession()).toBe(NEXT_WEEK);
			expect(routerState.search).toEqual({ session: NEXT_WEEK });

			cleanup();
			renderWithKernel(<ClassPage />);
			await screen.findByTestId("session-detail");
			expect(selectedSession()).toBe(NEXT_WEEK);
		},
	);

	it.each([
		["simple", "Học liệu", "Buổi học"],
		["classic", "Tài liệu chung", "Buổi học & luyện tập"],
	] as const)(
		"keeps the session across tab changes (%s)",
		async (uiMode, other, home) => {
			await openPage(uiMode, { session: LAST_WEEK });
			fireEvent.click(screen.getByRole("tab", { name: other }));
			expect(routerState.search).toEqual({
				tab: "materials",
				session: LAST_WEEK,
			});
			fireEvent.click(screen.getByRole("tab", { name: home }));
			expect(routerState.search).toEqual({ session: LAST_WEEK });
			expect(selectedSession()).toBe(LAST_WEEK);
		},
	);

	it.each(["simple", "classic"] as const)(
		"opens the attendance dialog and drops the action once closed (%s)",
		async (uiMode) => {
			await openPage(uiMode, { session: LAST_WEEK, action: "attendance" });
			const dialog = screen.getByRole("dialog", { name: /Điểm danh.*05\/10/ });
			expect(within(dialog).getByText("Học viên Một")).toBeTruthy();
			fireEvent.click(
				within(dialog).getAllByRole("button", { name: "Đóng" })[0],
			);
			expect(screen.queryByRole("dialog")).toBeNull();
			expect(routerState.search).toEqual({ session: LAST_WEEK });
		},
	);

	it("does not open attendance for a session that has not arrived", async () => {
		await openPage("simple", { session: NEXT_WEEK, action: "attendance" });
		expect(selectedSession()).toBe(NEXT_WEEK);
		expect(screen.queryByRole("dialog")).toBeNull();
	});

	it("follows a session to its new date after it is moved", async () => {
		const server = await openPage("simple", { session: NEXT_WEEK });
		server.onWrite = (req, srv) => {
			if (req.method === "GET") return undefined;
			for (const lesson of srv.snapshot.lessons) {
				if (lesson.date === NEXT_WEEK) lesson.date = "2026-10-20";
			}
			return { status: 200, body: { updated: 2, skipped: 0 } };
		};
		fireEvent.click(
			screen.getByRole("button", { name: "Dời, sửa hoặc hủy buổi" }),
		);
		const dialog = screen.getByRole("dialog");
		fireEvent.change(within(dialog).getByLabelText("Dời sang ngày"), {
			target: { value: "20/10/2026" },
		});
		fireEvent.click(within(dialog).getByRole("button", { name: /^Lưu/ }));
		await waitFor(() =>
			expect(routerState.search).toEqual({ session: "2026-10-20" }),
		);
		expect(selectedSession()).toBe("2026-10-20");
	});
});

describe("full class page", () => {
	it("keeps its seven tabs, header buttons and an untouched URL when picking a session", async () => {
		await openPage("classic");
		expect(tabLabels()).toEqual([
			"Buổi học & luyện tập",
			"Học viên",
			"Thống kê dạng bài",
			"Giáo trình",
			"Tài liệu chung",
			"Từ vựng",
			"Ghi chú",
		]);
		for (const name of ["Sắp xếp buổi", "Chỉnh sửa", "Tạm dừng lớp"]) {
			expect(screen.getByRole("button", { name })).toBeTruthy();
		}
		expect(screen.queryByTestId("class-more-actions")).toBeNull();
		fireEvent.click(screen.getByTestId(`session-select-${LAST_WEEK}`));
		expect(selectedSession()).toBe(LAST_WEEK);
		expect(routerState.search).toEqual({});
		expect(routerState.navigate).not.toHaveBeenCalled();
	});
});
