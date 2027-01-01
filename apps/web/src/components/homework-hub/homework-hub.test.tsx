// @vitest-environment jsdom
import { QueryClientProvider } from "@tanstack/react-query";
import {
	type AnyRoute,
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import type {
	GradingQueueItemV2,
	TeacherUiMode,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
} from "@/lib/mock-data";
import {
	getAppQueryClient,
	resetAppQueryClientForTest,
} from "@/lib/query-client";

function makeClass(id: string, name: string): ClassGroup {
	return {
		id,
		name,
		level: "",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-1", "st-2"],
		invitedStudentIds: [],
		schedule: "",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-09-01",
		tuitionFee: null,
		notes: "",
	};
}

const prompt: AssignmentPrompt = {
	id: "ap-1",
	skill: "writing",
	part: "task2",
	type: "opinion",
	task: "task2",
	genre: "opinion",
	title: "City life essay",
	band: "7.0",
	level: "",
	source: "",
	prompt: "Some people prefer cities.",
	questions: [],
	note: "",
	status: "ready",
	createdAt: "2026-09-16T08:00:00.000Z",
};

function makeAssignment(
	id: string,
	classId: string,
	title: string,
	targets: ClassAssignment["targets"],
	createdAt = "2026-09-17T08:00:00.000Z",
): ClassAssignment {
	return {
		id,
		classId,
		promptId: "ap-1",
		title,
		due: "2099-01-01",
		note: "",
		createdAt,
		targets,
	};
}

function makeItem(
	attemptId: string,
	over: Partial<GradingQueueItemV2> = {},
): GradingQueueItemV2 {
	return {
		attemptId,
		mode: "assignment",
		classId: "cl-a",
		className: "Lớp A",
		title: "City life essay",
		due: "2099-01-01",
		student: { id: `s-${attemptId}`, name: `Học viên ${attemptId}` },
		skill: "writing",
		part: "task2",
		submittedAt: "2026-10-20T10:00:00.000Z",
		grade: null,
		...over,
	};
}

const graded = makeItem("graded", {
	grade: {
		scores: { task: 6.5, coherence: 6.5, lexical: 6.5, grammar: 6.5 },
		band: 6.5,
		feedback: "",
		gradedAt: "2026-10-21T12:00:00.000Z",
	},
});
const auto = makeItem("auto", { skill: "reading", part: "p1" });

const store = vi.hoisted(() => ({
	uiMode: "simple" as "classic" | "simple",
	classes: [] as unknown[],
	classAssignments: [] as unknown[],
	assignmentPrompts: [] as unknown[],
	assignmentTests: [] as unknown[],
	role: "teacher",
}));

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		uiMode: store.uiMode,
		data: {
			viewer: { role: store.role, canAccessFinance: true },
			classes: store.classes,
			classAssignments: store.classAssignments,
			assignmentPrompts: store.assignmentPrompts,
			assignmentTests: store.assignmentTests,
			lessons: [],
			syllabi: [],
			students: [],
		},
		dispatch: vi.fn(),
		refresh: vi.fn(async () => true),
		studentById: () => undefined,
	}),
}));

import { Route as AssignmentsRouteDef } from "@/routes/_auth/assignments/index";
import { Route as GradingRouteDef } from "@/routes/_auth/grading/index";

const rootRoute = createRootRoute({ component: Outlet });
const authRoute = createRoute({
	getParentRoute: () => rootRoute,
	id: "/_auth",
	component: Outlet,
});
/** Gắn route thật vào cây như file sinh tự động vẫn làm. */
function mount<T>(route: T, path: string): T {
	return (route as { update: (options: unknown) => T }).update({
		id: path,
		path,
		getParentRoute: () => authRoute,
	});
}
const stub = (path: string) =>
	createRoute({
		getParentRoute: () => authRoute,
		path,
		component: () => <p>Trang khác</p>,
	});
const routeTree = rootRoute.addChildren([
	authRoute.addChildren([
		mount(AssignmentsRouteDef, "/assignments/"),
		mount(GradingRouteDef, "/grading/"),
		stub("/assignments/new"),
		stub("/assignments/packs"),
		stub("/assignments/tests/new"),
		stub("/assignments/tests/$id"),
		stub("/grading/$attemptId"),
		stub("/classes/$classId"),
	] as AnyRoute[]),
]);

let queueItems: GradingQueueItemV2[] = [];
let queueStatus = 200;

async function open(url: string, uiMode: TeacherUiMode = "simple") {
	store.uiMode = uiMode;
	const router = createRouter({
		routeTree,
		history: createMemoryHistory({ initialEntries: [url] }),
	});
	render(
		<QueryClientProvider client={getAppQueryClient()}>
			<RouterProvider router={router as never} />
		</QueryClientProvider>,
	);
	await waitFor(() => expect(router.state.status).toBe("idle"));
	return router;
}

const viewTab = (name: string) =>
	within(
		screen.getByRole("navigation", { name: "Khu bài tập và chấm bài" }),
	).getByRole("link", { name });
const expectView = async (name: string) =>
	waitFor(() =>
		expect(viewTab(name).getAttribute("aria-current")).toBe("page"),
	);
const chip = (group: string, name: string) =>
	within(screen.getByRole("group", { name: group })).getByRole("button", {
		name,
	});

beforeEach(() => {
	resetAppQueryClientForTest();
	queueItems = [];
	queueStatus = 200;
	store.role = "teacher";
	store.classes = [makeClass("cl-a", "Lớp A"), makeClass("cl-b", "Lớp B")];
	store.assignmentPrompts = [prompt];
	store.assignmentTests = [];
	store.classAssignments = [
		makeAssignment("ca-a", "cl-a", "City life essay", [
			{
				studentId: "st-1",
				submittedAt: "2026-09-20T10:00:00.000Z",
				attemptId: "a1",
			},
			{ studentId: "st-2", submittedAt: null },
		]),
		makeAssignment(
			"ca-b",
			"cl-b",
			"Remote work essay",
			[{ studentId: "st-1", submittedAt: null }],
			"2026-09-18T08:00:00.000Z",
		),
	];
	window.scrollTo = vi.fn() as never;
	vi.stubGlobal(
		"fetch",
		vi.fn(
			async () =>
				new Response(JSON.stringify({ items: queueItems }), {
					status: queueStatus,
				}),
		),
	);
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
});

describe("homework hub default view", () => {
	it("opens the waiting submissions from /assignments when some are waiting", async () => {
		queueItems = [makeItem("w1"), graded, auto];
		const router = await open("/assignments");
		await expectView("Cần chấm");
		expect(router.state.location.pathname).toBe("/grading");
		expect(
			await screen.findByRole("link", { name: "Chấm bài của Học viên w1" }),
		).toBeTruthy();
		expect(screen.queryByText("Học viên graded")).toBeNull();
		expect(screen.queryByText("Học viên auto")).toBeNull();
	});

	it("opens the given assignments when nothing is waiting and pins that view in the URL", async () => {
		queueItems = [graded, auto];
		const router = await open("/assignments");
		await expectView("Đã giao");
		expect(router.state.location.search).toEqual({ view: "assigned" });
		expect(screen.getByTestId("hub-assignment-ca-a")).toBeTruthy();
	});

	it("still reaches the given assignments when the queue fails to load", async () => {
		queueStatus = 500;
		await open("/assignments");
		await expectView("Đã giao");
	});

	it("decides by the filtered class and keeps it", async () => {
		queueItems = [makeItem("w1")];
		const router = await open("/assignments?classId=cl-b");
		await expectView("Đã giao");
		expect(router.state.location.search).toEqual({
			view: "assigned",
			classId: "cl-b",
		});
	});

	it("applies the default view even when the menu is used from a page of the bank", async () => {
		queueItems = [makeItem("w1")];
		const router = await open("/assignments/new");
		await router.navigate({ to: "/assignments" } as never);
		await expectView("Cần chấm");
	});

	it("notices submissions that arrived since the queue was last read", async () => {
		const router = await open("/grading");
		await screen.findByTestId("grading-empty-state");
		await router.navigate({
			to: "/classes/$classId",
			params: { classId: "cl-a" },
		} as never);
		await screen.findByText("Trang khác");
		queueItems = [makeItem("w1")];
		vi.useFakeTimers({ toFake: ["Date"] });
		vi.setSystemTime(Date.now() + 60_000);
		await router.navigate({
			to: "/assignments",
			search: { view: "assigned" },
		} as never);
		await waitFor(() =>
			expect(viewTab("Cần chấm").textContent).toBe("Cần chấm1"),
		);
	});

	it("does not trap the Back button on the redirecting URL", async () => {
		queueItems = [makeItem("w1")];
		const router = await open("/classes/cl-a");
		await router.navigate({ to: "/assignments" } as never);
		await expectView("Cần chấm");
		router.history.back();
		await waitFor(() =>
			expect(router.state.location.pathname).toBe("/classes/cl-a"),
		);
	});
});

describe("homework hub /grading", () => {
	it("shows the waiting view with an explanation when nothing is waiting", async () => {
		queueItems = [graded];
		const router = await open("/grading");
		await expectView("Cần chấm");
		expect(await screen.findByText("Không còn bài nào chờ chấm.")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Xem các bài đã nộp" }));
		expect(await screen.findByText("Học viên graded")).toBeTruthy();
		expect(router.state.location.search).toMatchObject({ status: "all" });
	});

	it("keeps the hub usable when the queue fails to load", async () => {
		queueStatus = 500;
		await open("/grading");
		expect(
			await screen.findByText(
				"Không tải được hàng chờ chấm. Thử tải lại trang.",
			),
		).toBeTruthy();
		expect(viewTab("Đã giao")).toBeTruthy();
	});

	it.each([
		["?status=graded", ["graded", "prac"]],
		["?status=awaiting", ["w1"]],
		["?status=auto", ["auto"]],
		["?skill=reading", ["auto"]],
		["?mode=practice", ["prac"]],
		["?program=ielts", ["w1", "graded", "auto", "prac"]],
		["?q=auto", ["auto"]],
	])("honours the existing link /grading%s", async (search, expected) => {
		queueItems = [
			makeItem("w1"),
			graded,
			auto,
			makeItem("prac", {
				mode: "practice",
				classId: "",
				className: "Luyện tập",
				grade: graded.grade,
			}),
		];
		await open(`/grading${search}`);
		await screen.findByTestId("grading-queue-table");
		const shown = queueItems
			.map((i) => i.attemptId)
			.filter((id) => screen.queryByText(`Học viên ${id}`));
		expect(shown).toEqual(expected);
	});

	it("filters by class through the URL and keeps it across views", async () => {
		queueItems = [
			makeItem("w1"),
			makeItem("w2", { classId: "cl-b", className: "Lớp B" }),
		];
		const router = await open("/grading?classId=cl-b");
		expect(await screen.findByText("Học viên w2")).toBeTruthy();
		expect(screen.queryByText("Học viên w1")).toBeNull();
		expect(chip("Lớp", "Lớp B").getAttribute("aria-pressed")).toBe("true");
		// Badge đếm không lẫn vào tên chip nhưng vẫn đếm cả lớp chưa chọn.
		expect(chip("Lớp", "Lớp A").textContent).toBe("Lớp A1");

		fireEvent.click(viewTab("Đã giao"));
		await expectView("Đã giao");
		expect(router.state.location.search).toMatchObject({ classId: "cl-b" });
		expect(screen.queryByTestId("hub-assignment-ca-a")).toBeNull();
		expect(screen.getByTestId("hub-assignment-ca-b")).toBeTruthy();
	});

	it("starts with the filters folded on a narrow screen so the list stays in view", async () => {
		vi.stubGlobal("innerWidth", 375);
		queueItems = [makeItem("w1")];
		await open("/grading?classId=cl-a");
		const toggle = await screen.findByRole("button", { name: /^Bộ lọc/ });
		expect(toggle.getAttribute("aria-expanded")).toBe("false");
		expect(toggle.textContent).toContain("1");
	});

	it("keeps showing only waiting work when another filter is added", async () => {
		queueItems = [makeItem("w1"), graded];
		const router = await open("/grading");
		await screen.findByText("Học viên w1");
		fireEvent.click(chip("Kỹ năng", "Writing"));
		await waitFor(() =>
			expect(router.state.location.search).toMatchObject({
				skill: "writing",
				status: "awaiting",
			}),
		);
		expect(screen.queryByText("Học viên graded")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Xóa bộ lọc" }));
		await waitFor(() => expect(router.state.location.searchStr).toBe(""));
		expect(screen.queryByText("Học viên graded")).toBeNull();
	});
});

describe("homework hub /assignments", () => {
	it.each([
		"?q=city",
		"?skill=writing",
		"?part=task2",
		"?status=used",
		"?sort=az",
	])(
		"opens the exercise bank for the existing link /assignments%s",
		async (search) => {
			queueItems = [makeItem("w1")];
			await open(`/assignments${search}`);
			await expectView("Kho đề");
			expect(
				screen.getAllByRole("button", { name: "City life essay" }).length,
			).toBeGreaterThan(0);
		},
	);

	it("stays in the exercise bank after its filters are cleared", async () => {
		queueItems = [makeItem("w1")];
		const router = await open("/assignments?status=used&classId=cl-a");
		await expectView("Kho đề");
		fireEvent.click(
			screen.getAllByRole("button", { name: "Xóa bộ lọc" })[0] as HTMLElement,
		);
		await waitFor(() =>
			expect(router.state.location.search).toEqual({
				view: "bank",
				classId: "cl-a",
			}),
		);
		await expectView("Kho đề");
	});

	it("keeps every bank entry point and opens the assign dialog in place", async () => {
		const router = await open("/assignments?view=bank");
		await expectView("Kho đề");
		expect(
			screen.getByRole("button", { name: "Self Study Plan" }),
		).toBeTruthy();
		expect(screen.getByRole("button", { name: "Tạo bài tập" })).toBeTruthy();
		fireEvent.click(
			screen.getAllByRole("button", { name: "Giao cho lớp" })[0] as HTMLElement,
		);
		expect(
			await screen.findByRole("dialog", { name: /Giao đề cho lớp/ }),
		).toBeTruthy();
		expect(router.state.location.pathname).toMatch(/^\/assignments/);
	});

	it("filters the given assignments by class and progress through the URL", async () => {
		const router = await open("/assignments?view=assigned");
		await expectView("Đã giao");
		fireEvent.click(chip("Lớp", "Lớp A"));
		await waitFor(() =>
			expect(router.state.location.search).toEqual({
				view: "assigned",
				classId: "cl-a",
			}),
		);
		expect(screen.queryByTestId("hub-assignment-ca-b")).toBeNull();
		fireEvent.click(chip("Lớp", "Tất cả"));
		fireEvent.click(chip("Tiến độ", "Cần chấm"));
		await waitFor(() =>
			expect(router.state.location.search).toMatchObject({ work: "to-grade" }),
		);
	});

	it("sends waiting work to the grading view of the same hub", async () => {
		queueItems = [makeItem("a1"), makeItem("other", { title: "Another" })];
		const router = await open("/assignments?view=assigned");
		await expectView("Đã giao");
		fireEvent.click(
			screen.getByRole("link", { name: "Chấm 1 bài: City life essay" }),
		);
		await expectView("Cần chấm");
		expect(router.state.location.search).toMatchObject({
			q: "City life essay",
			classId: "cl-a",
			status: "awaiting",
		});
		expect(await screen.findByText("Học viên a1")).toBeTruthy();
		expect(screen.queryByText("Học viên other")).toBeNull();
	});

	it("hides giving and changing assignments from roles that cannot publish", async () => {
		store.role = "ta";
		await open("/assignments?view=assigned");
		await expectView("Đã giao");
		expect(screen.queryByRole("link", { name: "Giao bài tập" })).toBeNull();
		expect(
			screen.queryByRole("button", { name: /Thao tác khác với bài/ }),
		).toBeNull();
	});
});

describe("classic interface", () => {
	it("keeps the exercise bank at /assignments even when work is waiting", async () => {
		queueItems = [makeItem("w1")];
		const router = await open("/assignments", "classic");
		expect(screen.getByRole("heading", { name: "Bài tập" })).toBeTruthy();
		expect(screen.queryByTestId("homework-hub")).toBeNull();
		expect(router.state.location.href).toBe("/assignments");
	});

	it("keeps every submission at /grading and ignores the class filter", async () => {
		queueItems = [makeItem("w1"), graded, auto];
		await open("/grading?classId=cl-b", "classic");
		expect(
			await screen.findByRole("heading", { name: "Chấm bài" }),
		).toBeTruthy();
		for (const id of ["w1", "graded", "auto"]) {
			expect(screen.getByText(`Học viên ${id}`)).toBeTruthy();
		}
		expect(screen.queryByTestId("homework-hub")).toBeNull();
		expect(screen.queryByRole("group", { name: "Lớp" })).toBeNull();
	});
});

describe("saved tests", () => {
	const draftPrompt = { ...prompt, id: "ap-2", status: "draft" };
	const makeTest = (id: string, title: string, promptIds: string[]) => ({
		id,
		title,
		description: null,
		skill: "other",
		timeLimitSeconds: null,
		collection: null,
		testGroup: null,
		status: "ready",
		parts: promptIds.map((promptId, position) => ({
			testId: id,
			promptId,
			part: `o${position + 1}`,
			position,
			qStartOverride: null,
		})),
	});

	beforeEach(() => {
		store.assignmentPrompts = [prompt, draftPrompt];
		store.assignmentTests = [
			makeTest("t-1", "Đề giữa kỳ", ["ap-1"]),
			makeTest("t-2", "Đề cuối kỳ", ["ap-1", "ap-2"]),
		];
	});

	for (const uiMode of ["simple", "classic"] as const) {
		it(`are listed in the ${uiMode} interface with what still blocks giving them`, async () => {
			await open("/assignments?view=tests", uiMode);
			const ready = await screen.findByTestId("test-row-t-1");
			expect(ready.textContent).toContain("1 phần");
			expect(ready.textContent).not.toContain("chưa sẵn sàng");
			const blocked = screen.getByTestId("test-row-t-2");
			expect(blocked.textContent).toContain("2 phần");
			expect(blocked.textContent).toContain("1 phần chưa sẵn sàng");
			expect(
				within(ready)
					.getByRole("link", { name: "Mở bộ đề Đề giữa kỳ" })
					.getAttribute("href"),
			).toBe("/assignments/tests/t-1");
			fireEvent.click(
				within(ready).getByRole("button", {
					name: "Giao cho lớp: Đề giữa kỳ",
				}),
			);
			expect(
				await screen.findByRole("dialog", { name: "Giao bộ đề cho lớp" }),
			).toBeTruthy();
		});
	}

	it("are one click away from the bank of the classic interface", async () => {
		await open("/assignments", "classic");
		fireEvent.click(await screen.findByRole("link", { name: "Bộ đề" }));
		expect(await screen.findByTestId("test-row-t-1")).toBeTruthy();
	});

	it("are found by name without diacritics, through the URL", async () => {
		const router = await open("/assignments?view=tests");
		fireEvent.change(
			await screen.findByRole("searchbox", { name: "Tìm bộ đề" }),
			{ target: { value: "cuoi" } },
		);
		await waitFor(() =>
			expect(router.state.location.search).toEqual({
				view: "tests",
				q: "cuoi",
			}),
		);
		expect(screen.queryByTestId("test-row-t-1")).toBeNull();
		expect(screen.getByTestId("test-row-t-2")).toBeTruthy();
	});

	it("are given as they are now, not as they were when the dialog opened", async () => {
		await open("/assignments?view=tests");
		// Kho dữ liệu giả không tự báo thay đổi: gõ ô tìm để trang đọc lại.
		const reread = (value: string) =>
			fireEvent.change(
				screen.getByRole("searchbox", { name: "Tìm bộ đề", hidden: true }),
				{ target: { value } },
			);
		const give = () =>
			within(screen.getByTestId("test-row-t-1")).getByRole("button", {
				name: "Giao cho lớp: Đề giữa kỳ",
			});
		await screen.findByTestId("test-row-t-1");
		fireEvent.click(give());
		const dialog = await screen.findByRole("dialog");
		expect(within(dialog).getAllByText(/^Part \d/)).toHaveLength(1);
		store.assignmentTests = [makeTest("t-1", "Đề giữa kỳ", ["ap-1", "ap-2"])];
		reread("giua");
		await waitFor(() =>
			expect(within(dialog).getAllByText(/^Part \d/)).toHaveLength(2),
		);
		store.assignmentTests = [];
		reread("giua k");
		await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
	});

	it("lead to the builder when there are none", async () => {
		store.assignmentTests = [];
		await open("/assignments?view=tests");
		expect(
			(
				await screen.findByRole("link", { name: "Tạo bộ đề đầu tiên" })
			).getAttribute("href"),
		).toBe("/assignments/tests/new");
	});

	it("cannot be given by roles that cannot publish", async () => {
		store.role = "ta";
		await open("/assignments?view=tests");
		const row = await screen.findByTestId("test-row-t-1");
		expect(within(row).queryByRole("button")).toBeNull();
	});
});

describe("a test given to a class", () => {
	const submitted = (attemptId: string) => ({
		studentId: "st-1",
		submittedAt: "2026-09-20T10:00:00.000Z",
		attemptId,
	});
	const waiting = { studentId: "st-2", submittedAt: null };
	const part = (
		position: number,
		title: string,
		targets: ClassAssignment["targets"],
	): ClassAssignment => ({
		...makeAssignment(`k-${position}`, "cl-a", title, targets),
		testDelivery: { key: "k", title: "Đề giữa kỳ", position },
	});

	it("is one row whose parts each lead to their own grading", async () => {
		store.classAssignments = [
			part(0, "Bài viết một", [submitted("x1"), waiting]),
			part(1, "Bài viết hai", [{ studentId: "st-1", submittedAt: null }]),
		];
		await open("/assignments?view=assigned");
		const row = await screen.findByTestId("hub-assignment-k-0");
		expect(viewTab("Đã giao").textContent).toBe("Đã giao1");
		expect(
			within(row).getByRole("heading", { name: "Đề giữa kỳ" }),
		).toBeTruthy();
		expect(row.textContent).toContain("Bộ đề · 2 phần");
		expect(row.textContent).toContain("Xong cả bộ 0/2");
		expect(
			within(row)
				.getAllByRole("link", { name: /^(Chấm|Xem bài nộp)/ })
				.map((link) => link.getAttribute("aria-label")),
		).toEqual(["Chấm 1 bài: Bài viết một"]);
		// Một phần đã có bài nộp: cả bộ không thu hồi được nữa.
		fireEvent.click(
			within(row).getByRole("button", {
				name: "Thao tác khác với bộ đề Đề giữa kỳ",
			}),
		);
		expect(
			await screen.findByRole("menuitem", { name: "Đổi hạn nộp" }),
		).toBeTruthy();
		expect(screen.queryByRole("menuitem", { name: /Thu hồi/ })).toBeNull();
	});
});
