// @vitest-environment jsdom
import type { KernelViewer } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
} from "@/lib/mock-data";

const routeBridge = vi.hoisted(() => ({
	search: {} as Record<string, string | undefined>,
	setSearch: null as
		| ((next: Record<string, string | undefined>) => void)
		| null,
	data: {
		assignmentPrompts: [] as AssignmentPrompt[],
		classAssignments: [] as ClassAssignment[],
		classes: [] as ClassGroup[],
		viewer: { role: "teacher", canAccessFinance: true } as KernelViewer,
	},
	dispatch: vi.fn(),
	refresh: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: unknown) => options,
	useNavigate:
		() =>
		(opts: { to: string; search?: Record<string, string | undefined> }) => {
			if (opts.to === "/assignments" && routeBridge.setSearch) {
				routeBridge.setSearch(opts.search ?? {});
			}
		},
	useSearch: () => routeBridge.search,
	Link: (props: { to: string; children?: React.ReactNode }) => (
		<a href={props.to}>{props.children}</a>
	),
}));

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: routeBridge.data,
		dispatch: routeBridge.dispatch,
		refresh: routeBridge.refresh,
	}),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		info: vi.fn(),
		error: vi.fn(),
	},
}));

import { Route as AssignmentsRouteDef } from "./index";

const AssignmentsRoute =
	(
		AssignmentsRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(AssignmentsRouteDef as unknown as { component: React.ComponentType })
		.component;

const readyPrompt: AssignmentPrompt = {
	id: "ap-ready",
	skill: "writing",
	part: "task2",
	type: "opinion",
	task: "task2",
	genre: "opinion",
	title: "Opinion Essay Ready",
	band: "7.0",
	source: "Cambridge 14",
	prompt: "<p>Do you agree or disagree?</p>",
	questions: [],
	note: "",
	status: "ready",
	createdAt: "2026-11-26T08:00:00.000Z",
};

const classesFixture: ClassGroup[] = [
	{
		id: "cl-1",
		name: "IELTS 6.5 · K12",
		level: "6.5",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-1"],
		invitedStudentIds: [],
		schedule: "T3 & T5",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
	{
		id: "cl-2",
		name: "IELTS 7.0 · K14",
		level: "7.0",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-2"],
		invitedStudentIds: [],
		schedule: "T2 & T4",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
];

const originalMatchMedia = window.matchMedia;

function stubViewport(matches: boolean) {
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		writable: true,
		value: vi.fn().mockImplementation((query: string) => ({
			matches,
			media: query,
			onchange: null,
			addEventListener: vi.fn(),
			removeEventListener: vi.fn(),
			addListener: vi.fn(),
			removeListener: vi.fn(),
			dispatchEvent: vi.fn(),
		})),
	});
}

const stubNarrowViewport = () => stubViewport(false);
const stubWideViewport = () => stubViewport(true);

function TestHost({
	initialSearch = {},
}: {
	initialSearch?: Record<string, string | undefined>;
}) {
	const [search, setSearch] =
		useState<Record<string, string | undefined>>(initialSearch);
	const [classAssignments, setClassAssignments] = useState<ClassAssignment[]>(
		[],
	);

	const pendingRef = useState<{ list: ClassAssignment[] }>(() => ({
		list: [],
	}))[0];

	routeBridge.search = search;
	routeBridge.setSearch = setSearch;
	routeBridge.data = {
		assignmentPrompts: [readyPrompt],
		classAssignments,
		classes: classesFixture,
		viewer: { role: "teacher", canAccessFinance: true },
	};
	routeBridge.dispatch.mockImplementation(
		async (action: {
			type: string;
			payload: { classId: string; promptId: string; due: string };
		}) => {
			if (action.type === "assign-class-prompt") {
				pendingRef.list.push({
					id: `ca-${pendingRef.list.length + 1}`,
					classId: action.payload.classId,
					promptId: action.payload.promptId,
					title: readyPrompt.title,
					due: action.payload.due,
					note: "",
					createdAt: "2026-11-30T09:00:00.000Z",
					targets: [{ studentId: "st-1", submittedAt: null }],
				});
			}
			return { kind: "committed", id: `ca-${pendingRef.list.length}` };
		},
	);
	routeBridge.refresh.mockImplementation(async () => {
		if (pendingRef.list.length > 0) {
			const added = pendingRef.list.splice(0, pendingRef.list.length);
			setClassAssignments((prev) => [...prev, ...added]);
		}
		return true;
	});

	return <AssignmentsRoute />;
}

afterEach(() => {
	cleanup();
	routeBridge.dispatch.mockReset();
	routeBridge.refresh.mockReset();
	routeBridge.setSearch = null;
	routeBridge.search = {};
	Object.defineProperty(window, "matchMedia", {
		configurable: true,
		writable: true,
		value: originalMatchMedia,
	});
});

describe("AssignmentsRoute — narrow (< 1360px) drawer lifecycle", () => {
	it("resets drawerOpen when assigned prompt leaves status=ready and does not reopen on Xóa bộ lọc", async () => {
		stubNarrowViewport();
		render(<TestHost initialSearch={{ status: "ready" }} />);

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		expect(drawer).toBeTruthy();

		fireEvent.click(
			within(drawer).getByRole("button", { name: "Giao cho lớp" }),
		);
		const assignDialog = screen.getByRole("dialog", {
			name: "Giao đề cho lớp",
		});
		const firstCheckbox = within(assignDialog).getAllByRole("checkbox")[0];
		if (!firstCheckbox) throw new Error("Missing class checkbox");
		fireEvent.click(firstCheckbox);
		fireEvent.click(
			within(assignDialog).getByRole("button", { name: "Giao đề" }),
		);

		await waitFor(() => {
			expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();
		});
		expect(screen.getByText("Không có đề khớp bộ lọc")).toBeTruthy();

		const clearFiltersBtn = screen.getAllByRole("button", {
			name: "Xóa bộ lọc",
		})[0];
		if (!clearFiltersBtn) throw new Error("Missing Xóa bộ lọc button");
		fireEvent.click(clearFiltersBtn);

		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Opinion Essay Ready" }),
			).toBeTruthy();
		});
		expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();
		fireEvent.keyDown(document, { key: "Escape" });
		expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		expect(screen.getByRole("dialog", { name: "Xem trước đề" })).toBeTruthy();
	});

	it("keeps drawer closed when switching KPI tile to Đang giao cho lớp after assigning under status=ready", async () => {
		stubNarrowViewport();
		render(<TestHost initialSearch={{ status: "ready" }} />);

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Giao cho lớp" }),
		);

		const assignDialog = screen.getByRole("dialog", {
			name: "Giao đề cho lớp",
		});
		const firstCheckbox = within(assignDialog).getAllByRole("checkbox")[0];
		if (!firstCheckbox) throw new Error("Missing class checkbox");
		fireEvent.click(firstCheckbox);
		fireEvent.click(
			within(assignDialog).getByRole("button", { name: "Giao đề" }),
		);

		await waitFor(() => {
			expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();
		});

		const usedTile = screen
			.getAllByRole("button")
			.find((btn) => btn.textContent?.includes("Đang giao cho lớp"));
		expect(usedTile).toBeTruthy();
		if (!usedTile) throw new Error("Missing Đang giao cho lớp tile");
		fireEvent.click(usedTile);

		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Opinion Essay Ready" }),
			).toBeTruthy();
		});
		expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();
	});

	it("keeps drawer open on Lịch sử giao tab when prompt stays in list under status=all", async () => {
		stubNarrowViewport();
		render(<TestHost initialSearch={{}} />);

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Giao cho lớp" }),
		);

		const assignDialog = screen.getByRole("dialog", {
			name: "Giao đề cho lớp",
		});
		const firstCheckbox = within(assignDialog).getAllByRole("checkbox")[0];
		if (!firstCheckbox) throw new Error("Missing class checkbox");
		fireEvent.click(firstCheckbox);
		fireEvent.click(
			within(assignDialog).getByRole("button", { name: "Giao đề" }),
		);

		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Giao đề cho lớp" }),
			).toBeNull();
		});

		const openDrawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		const historyTab = within(openDrawer).getByRole("tab", {
			name: /Lịch sử giao/,
		});
		expect(historyTab.getAttribute("aria-selected")).toBe("true");
		expect(within(openDrawer).getByText("IELTS 6.5 · K12")).toBeTruthy();
	});

	it("handles partial failure under status=ready without stealing modal focus or reopening drawer after cancel", async () => {
		stubNarrowViewport();

		function PartialFailureHost() {
			const [search, setSearch] = useState<Record<string, string | undefined>>({
				status: "ready",
			});
			const [classAssignments, setClassAssignments] = useState<
				ClassAssignment[]
			>([]);
			const pendingRef = useState<{ list: ClassAssignment[] }>(() => ({
				list: [],
			}))[0];

			routeBridge.search = search;
			routeBridge.setSearch = setSearch;
			routeBridge.data = {
				assignmentPrompts: [readyPrompt],
				classAssignments,
				classes: classesFixture,
				viewer: { role: "teacher", canAccessFinance: true },
			};
			routeBridge.dispatch.mockImplementation(
				async (action: {
					type: string;
					payload: { classId: string; promptId: string; due: string };
				}) => {
					if (action.payload.classId === "cl-1") {
						pendingRef.list.push({
							id: "ca-ok",
							classId: action.payload.classId,
							promptId: action.payload.promptId,
							title: readyPrompt.title,
							due: action.payload.due,
							note: "",
							createdAt: "2026-11-30T09:00:00.000Z",
							targets: [{ studentId: "st-1", submittedAt: null }],
						});
						return { kind: "committed", id: "ca-ok" };
					}
					return {
						kind: "definite-failure",
						status: 400,
						error: new Error("fail"),
						reason: "Lỗi lớp 2",
					};
				},
			);
			routeBridge.refresh.mockImplementation(async () => {
				if (pendingRef.list.length > 0) {
					const added = pendingRef.list.splice(0, pendingRef.list.length);
					setClassAssignments((prev) => [...prev, ...added]);
				}
				return true;
			});

			return <AssignmentsRoute />;
		}

		render(<PartialFailureHost />);

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		fireEvent.click(
			within(drawer).getByRole("button", { name: "Giao cho lớp" }),
		);

		const assignDialog = screen.getByRole("dialog", {
			name: "Giao đề cho lớp",
		});
		const checkboxes = within(assignDialog).getAllByRole("checkbox");
		if (!checkboxes[0] || !checkboxes[1]) {
			throw new Error("Missing class checkboxes");
		}
		fireEvent.click(checkboxes[0]);
		fireEvent.click(checkboxes[1]);
		const submitAssignBtn = within(assignDialog).getByRole("button", {
			name: "Giao đề",
		});
		submitAssignBtn.focus();
		fireEvent.click(submitAssignBtn);

		await waitFor(() => {
			expect(screen.getByText(/Có 1 lớp chưa giao được:/)).toBeTruthy();
		});
		expect(
			screen.getByRole("dialog", { name: "Giao đề cho lớp" }),
		).toBeTruthy();
		expect(assignDialog.contains(document.activeElement)).toBe(true);
		expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();

		fireEvent.click(within(assignDialog).getByRole("button", { name: "Hủy" }));
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Giao đề cho lớp" }),
			).toBeNull();
		});

		const clearFiltersBtn = screen.getAllByRole("button", {
			name: "Xóa bộ lọc",
		})[0];
		if (!clearFiltersBtn) throw new Error("Missing Xóa bộ lọc button");
		fireEvent.click(clearFiltersBtn);
		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Opinion Essay Ready" }),
			).toBeTruthy();
		});
		expect(screen.queryByRole("dialog", { name: "Xem trước đề" })).toBeNull();
	});

	it("recalls 0-submitted assignment from Lịch sử giao tab inside mobile drawer with Escape isolation and updates history", async () => {
		stubNarrowViewport();

		function RecallDrawerHost() {
			const [search, setSearch] = useState<Record<string, string | undefined>>(
				{},
			);
			const [classAssignments, setClassAssignments] = useState<
				ClassAssignment[]
			>([
				{
					id: "ca-hist-0",
					classId: "cl-1",
					promptId: readyPrompt.id,
					title: readyPrompt.title,
					due: "2030-12-08",
					sessionDate: "2026-12-07",
					note: "",
					createdAt: "2026-12-07T08:00:00.000Z",
					targets: [{ studentId: "st-1", submittedAt: null }],
				},
				{
					id: "ca-hist-sub",
					classId: "cl-2",
					promptId: readyPrompt.id,
					title: readyPrompt.title,
					due: "2030-12-09",
					note: "",
					createdAt: "2026-12-06T08:00:00.000Z",
					targets: [
						{
							studentId: "st-2",
							submittedAt: "2026-12-06T10:00:00.000Z",
							attemptId: "att-2",
						},
					],
				},
			]);
			routeBridge.search = search;
			routeBridge.setSearch = setSearch;
			routeBridge.data = {
				assignmentPrompts: [readyPrompt],
				classAssignments,
				classes: classesFixture,
				viewer: { role: "teacher", canAccessFinance: true },
			};
			routeBridge.dispatch.mockImplementation(
				async (action: { type: string; assignmentId?: string }) => {
					if (action.type === "recall-class-assignment") {
						setClassAssignments((prev) =>
							prev.filter((ca) => ca.id !== action.assignmentId),
						);
						return {
							kind: "refreshed",
							id: action.assignmentId,
							deletedDraftCount: 0,
						};
					}
					return { kind: "refreshed" };
				},
			);
			return <AssignmentsRoute />;
		}

		render(<RecallDrawerHost />);

		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		fireEvent.click(within(drawer).getByRole("tab", { name: /Lịch sử giao/ }));

		expect(
			within(drawer).getByTestId("history-recall-btn-ca-hist-0"),
		).toBeTruthy();
		expect(
			within(drawer).queryByTestId("history-recall-btn-ca-hist-sub"),
		).toBeNull();
		expect(drawer.textContent).toContain("Buổi Thứ Hai, 07/12");

		fireEvent.click(within(drawer).getByTestId("history-recall-btn-ca-hist-0"));
		const confirmModal = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		expect(confirmModal).toBeTruthy();

		// Escape while confirm modal open must keep drawer mounted
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Thu hồi bài tập đã giao?" }),
			).toBeNull();
		});
		expect(screen.getByRole("dialog", { name: "Xem trước đề" })).toBeTruthy();

		// Re-open & confirm recall
		fireEvent.click(within(drawer).getByTestId("history-recall-btn-ca-hist-0"));
		const confirmModal2 = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		fireEvent.click(
			within(confirmModal2).getByRole("button", { name: "Thu hồi bài tập" }),
		);

		await waitFor(() => {
			expect(routeBridge.dispatch).toHaveBeenCalledWith({
				type: "recall-class-assignment",
				classId: "cl-1",
				assignmentId: "ca-hist-0",
			});
		});
		expect(
			within(drawer).queryByTestId("history-recall-btn-ca-hist-0"),
		).toBeNull();
		expect(
			within(drawer).getByRole("tab", { name: /Lịch sử giao/ }).textContent,
		).toContain("(1)");
	});

	it("under status=used, moves wide selection and focus to the adjacent prompt instead of row 0 when recalling the last assignment of a non-first prompt", async () => {
		stubWideViewport();
		const prompts = [
			{ ...readyPrompt, id: "pr-used-1", title: "Used Prompt 1" },
			{ ...readyPrompt, id: "pr-used-2", title: "Used Prompt 2" },
			{ ...readyPrompt, id: "pr-used-3", title: "Used Prompt 3" },
		];
		const initialAssignments = [
			{
				id: "ca-used-1",
				classId: "cl-1",
				promptId: "pr-used-1",
				title: "Used Prompt 1",
				due: "2030-12-08",
				note: "",
				createdAt: "2026-12-07T08:00:00.000Z",
				targets: [{ studentId: "st-1", submittedAt: null }],
			},
			{
				id: "ca-used-2",
				classId: "cl-1",
				promptId: "pr-used-2",
				title: "Used Prompt 2",
				due: "2030-12-09",
				note: "",
				createdAt: "2026-12-07T08:00:00.000Z",
				targets: [{ studentId: "st-1", submittedAt: null }],
			},
			{
				id: "ca-used-3",
				classId: "cl-2",
				promptId: "pr-used-3",
				title: "Used Prompt 3",
				due: "2030-12-10",
				note: "",
				createdAt: "2026-12-07T08:00:00.000Z",
				targets: [{ studentId: "st-1", submittedAt: null }],
			},
		];

		function UsedFilterHost() {
			const [search, setSearch] = useState<Record<string, string | undefined>>({
				status: "used",
			});
			const [assignments, setAssignments] = useState(initialAssignments);
			routeBridge.search = search;
			routeBridge.setSearch = setSearch;
			routeBridge.data = {
				assignmentPrompts: prompts,
				classAssignments: assignments,
				classes: classesFixture,
				viewer: { role: "teacher", canAccessFinance: true },
			};
			routeBridge.dispatch.mockImplementation(
				async (action: { type: string; assignmentId?: string }) => {
					if (action.type === "recall-class-assignment") {
						setAssignments((prev) =>
							prev.filter((ca) => ca.id !== action.assignmentId),
						);
						return {
							kind: "refreshed",
							id: action.assignmentId,
							deletedDraftCount: 0,
						};
					}
					return { kind: "refreshed" };
				},
			);
			return <AssignmentsRoute />;
		}

		render(<UsedFilterHost />);

		fireEvent.click(screen.getByRole("button", { name: "Used Prompt 2" }));
		fireEvent.click(screen.getByRole("tab", { name: /Lịch sử giao/ }));
		fireEvent.click(screen.getByTestId("history-recall-btn-ca-used-2"));

		const dialog = await screen.findByRole("dialog", {
			name: "Thu hồi bài tập đã giao?",
		});
		fireEvent.click(
			within(dialog).getByRole("button", { name: "Thu hồi bài tập" }),
		);

		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Thu hồi bài tập đã giao?" }),
			).toBeNull();
		});

		const prompt3RowBtn = screen.getByRole("button", { name: "Used Prompt 3" });
		await waitFor(() => {
			expect(document.activeElement).toBe(prompt3RowBtn);
		});
		expect(screen.getByText("Used Prompt 3", { selector: "p" })).toBeTruthy();
	});
});
