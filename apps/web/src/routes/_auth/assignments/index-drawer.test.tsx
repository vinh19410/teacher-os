// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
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
import { toast } from "sonner";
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
		data: {
			assignmentTests: [],
			syllabi: [],
			lessons: [],
			...routeBridge.data,
		},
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
	vi.mocked(toast.success).mockReset();
	vi.mocked(toast.info).mockReset();
	vi.mocked(toast.error).mockReset();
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

	it("edits deadline from Lịch sử giao tab (even with submissions), preserves drawer/tab/selection and focus, and hides for TA", async () => {
		stubNarrowViewport();
		function EditDeadlineDrawerHost({
			viewerRole = "teacher",
		}: {
			viewerRole?: KernelViewer["role"];
		}) {
			const [search, setSearch] = useState<Record<string, string | undefined>>(
				{},
			);
			const [classAssignments, setClassAssignments] = useState<
				ClassAssignment[]
			>([
				{
					id: "ca-hist-sub-1",
					classId: "cl-1",
					promptId: "ap-ready",
					title: "Opinion Essay Ready",
					due: "2030-12-08",
					dueAt: "2030-12-08T16:59:00.000Z",
					sessionDate: "2026-12-07",
					note: "",
					createdAt: "2026-12-07T08:00:00.000Z",
					targets: [
						{ studentId: "st-1", submittedAt: "2026-12-08T10:00:00.000Z" },
					],
				},
			]);
			routeBridge.search = search;
			routeBridge.setSearch = setSearch;
			routeBridge.data = {
				assignmentPrompts: [readyPrompt],
				classAssignments,
				classes: classesFixture,
				viewer: {
					role: viewerRole,
					canAccessFinance: viewerRole !== "ta",
				},
			};
			routeBridge.dispatch.mockImplementation(
				async (action: {
					type: string;
					assignmentId?: string;
					due?: string;
					dueTime?: string;
				}) => {
					if (action.type === "update-class-assignment-deadline") {
						const newDue = action.due ?? "2030-12-20";
						const newDueAt = `${newDue}T14:00:00.000Z`;
						setClassAssignments((prev) =>
							prev.map((ca) =>
								ca.id === action.assignmentId
									? { ...ca, due: newDue, dueAt: newDueAt }
									: ca,
							),
						);
						return {
							kind: "refreshed",
							id: action.assignmentId,
							due: newDue,
							dueAt: newDueAt,
							changed: true,
							notifiedStudentCount: 0,
						};
					}
					return { kind: "refreshed" };
				},
			);
			return <AssignmentsRoute />;
		}

		const { rerender } = render(
			<EditDeadlineDrawerHost viewerRole="teacher" />,
		);
		fireEvent.click(
			screen.getByRole("button", { name: "Opinion Essay Ready" }),
		);
		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		fireEvent.click(within(drawer).getByRole("tab", { name: /Lịch sử giao/ }));

		// Even with 1/1 submitted (recall hidden), Đổi hạn button is visible
		expect(
			within(drawer).queryByTestId("history-recall-btn-ca-hist-sub-1"),
		).toBeNull();
		const editBtn = within(drawer).getByTestId(
			"history-edit-deadline-btn-ca-hist-sub-1",
		);
		editBtn.focus();
		fireEvent.click(editBtn);

		await screen.findByRole("dialog", {
			name: "Đổi hạn nộp bài tập",
		});
		// Escape closes only edit modal, keeping drawer open
		fireEvent.keyDown(document, { key: "Escape" });
		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Đổi hạn nộp bài tập" }),
			).toBeNull();
		});
		expect(screen.getByRole("dialog", { name: "Xem trước đề" })).toBeTruthy();

		// Re-open, update deadline, save -> drawer + history tab stay open and focus returns
		const reopenEditBtn = within(drawer).getByTestId(
			"history-edit-deadline-btn-ca-hist-sub-1",
		);
		reopenEditBtn.focus();
		fireEvent.click(reopenEditBtn);
		await screen.findByRole("dialog", { name: "Đổi hạn nộp bài tập" });
		fireEvent.change(screen.getByTestId("edit-deadline-date-input"), {
			target: { value: "25/12/2030" },
		});
		fireEvent.change(screen.getByTestId("edit-deadline-time-input"), {
			target: { value: "21:00" },
		});
		fireEvent.click(screen.getByTestId("edit-deadline-submit-btn"));

		await waitFor(() => {
			expect(
				screen.queryByRole("dialog", { name: "Đổi hạn nộp bài tập" }),
			).toBeNull();
		});
		expect(screen.getByRole("dialog", { name: "Xem trước đề" })).toBeTruthy();
		expect(
			within(drawer)
				.getByRole("tab", { name: /Lịch sử giao/ })
				.getAttribute("aria-selected"),
		).toBe("true");
		expect(drawer.textContent).toContain("25/12/2030");
		const editDeadlineBtnAfterSave = within(drawer).getByTestId(
			"history-edit-deadline-btn-ca-hist-sub-1",
		);
		await waitFor(() => {
			expect(document.activeElement).toBe(editDeadlineBtnAfterSave);
		});
		// Wait past the 60ms narrow-drawer initial-focus timer to confirm focus stays on Đổi hạn
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 90);
		});
		expect(document.activeElement).toBe(editDeadlineBtnAfterSave);
		expect(document.activeElement).not.toBe(
			within(drawer).getByRole("button", { name: "Đóng xem trước" }),
		);

		// TA role must hide Đổi hạn while drawer stays open on Lịch sử giao tab
		rerender(<EditDeadlineDrawerHost viewerRole="ta" />);
		const taDrawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		expect(
			within(taDrawer)
				.getByRole("tab", { name: /Lịch sử giao/ })
				.getAttribute("aria-selected"),
		).toBe("true");
		expect(within(taDrawer).getByText("IELTS 6.5 · K12")).toBeTruthy();
		expect(taDrawer.textContent).toContain("25/12/2030");
		expect(
			within(taDrawer).queryByTestId("history-edit-deadline-btn-ca-hist-sub-1"),
		).toBeNull();
	});

	it("focuses close button after 60ms when opening narrow drawer with external focus", async () => {
		stubNarrowViewport();
		render(<TestHost initialSearch={{}} />);

		const rowBtn = screen.getByRole("button", { name: "Opinion Essay Ready" });
		rowBtn.focus();
		fireEvent.click(rowBtn);

		const drawer = screen.getByRole("dialog", { name: "Xem trước đề" });
		const closeBtn = within(drawer).getByRole("button", {
			name: "Đóng xem trước",
		});
		await waitFor(() => {
			expect(document.activeElement).toBe(closeBtn);
		});
	});

	it("does not steal focus to close button when a stacked dialog is opened within 60ms of opening narrow drawer", async () => {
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

		await waitFor(() => {
			expect(assignDialog.contains(document.activeElement)).toBe(true);
		});
		// Wait past the 60ms drawer initial-focus timer to verify focus stays inside the stacked modal
		await new Promise<void>((resolve) => {
			setTimeout(resolve, 90);
		});
		expect(assignDialog.contains(document.activeElement)).toBe(true);
		expect(document.activeElement).not.toBe(
			within(drawer).getByRole("button", { name: "Đóng xem trước" }),
		);
	});
});

describe("AssignmentsRoute — quick publish & unpublish actions", () => {
	function renderQuickStatusHost({
		prompts,
		assignments = [],
	}: {
		prompts: AssignmentPrompt[];
		assignments?: ClassAssignment[];
	}) {
		function QuickStatusHost() {
			const [search, setSearch] = useState<Record<string, string | undefined>>(
				{},
			);
			const [list, setList] = useState(prompts);
			routeBridge.search = search;
			routeBridge.setSearch = setSearch;
			routeBridge.data = {
				assignmentPrompts: list,
				classAssignments: assignments,
				classes: classesFixture,
				viewer: { role: "teacher", canAccessFinance: true },
			};
			routeBridge.dispatch.mockImplementation(
				async (action: {
					type: string;
					promptId?: string;
					payload?: { status?: "draft" | "ready" };
				}) => {
					if (
						action.type === "update-assignment-prompt" &&
						action.promptId &&
						action.payload?.status
					) {
						const nextStatus = action.payload.status;
						setList((prev) =>
							prev.map((item) =>
								item.id === action.promptId
									? { ...item, status: nextStatus }
									: item,
							),
						);
						return { kind: "refreshed", id: action.promptId };
					}
					return { kind: "refreshed" };
				},
			);
			return <AssignmentsRoute />;
		}

		render(<QuickStatusHost />);
	}

	it("publishes a complete draft quickly from row action", async () => {
		stubWideViewport();
		const completeDraft: AssignmentPrompt = {
			...readyPrompt,
			id: "ap-complete-draft",
			title: "Complete Draft Essay",
			status: "draft",
		};
		renderQuickStatusHost({ prompts: [completeDraft] });

		const publishBtn = screen.getByRole("button", {
			name: "Chuyển sang Sẵn sàng",
			description: "Complete Draft Essay",
		});
		fireEvent.click(publishBtn);

		await waitFor(() => {
			expect(routeBridge.dispatch).toHaveBeenCalledWith({
				type: "update-assignment-prompt",
				promptId: "ap-complete-draft",
				payload: { status: "ready" },
			});
		});
		expect(toast.success).toHaveBeenCalledWith("Đã chuyển đề sang Sẵn sàng.");
		expect(
			screen.queryByRole("button", {
				name: "Chuyển sang Sẵn sàng",
				description: "Complete Draft Essay",
			}),
		).toBeNull();
	});

	it("blocks publishing an incomplete draft and shows actionable error toast", async () => {
		stubWideViewport();
		const incompleteReadingDraft: AssignmentPrompt = {
			...readyPrompt,
			id: "ap-incomplete-reading",
			skill: "reading",
			part: "p1",
			type: "tfng",
			task: "task2",
			genre: "tfng",
			title: "Incomplete Reading Draft",
			prompt: "",
			passage: "<p>Passage body</p>",
			questions: [{ stem: "Q1?", opts: null, answer: "", alts: "" }],
			status: "draft",
		};
		const incompleteNoTypeDraft: AssignmentPrompt = {
			...readyPrompt,
			id: "ap-no-type-draft",
			type: "",
			genre: "",
			title: "Draft Missing Type",
			status: "draft",
		};
		renderQuickStatusHost({
			prompts: [incompleteReadingDraft, incompleteNoTypeDraft],
		});

		const readingBtn = screen.getByRole("button", {
			name: "Chuyển sang Sẵn sàng",
			description: "Incomplete Reading Draft",
		});
		fireEvent.click(readingBtn);
		expect(routeBridge.dispatch).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith(
			expect.stringContaining("Chưa thể chuyển sang Sẵn sàng:"),
			expect.objectContaining({
				action: expect.objectContaining({ label: "Mở chỉnh sửa" }),
			}),
		);

		vi.mocked(toast.error).mockReset();
		const noTypeBtn = screen.getByRole("button", {
			name: "Chuyển sang Sẵn sàng",
			description: "Draft Missing Type",
		});
		fireEvent.click(noTypeBtn);
		expect(routeBridge.dispatch).not.toHaveBeenCalled();
		expect(toast.error).toHaveBeenCalledWith(
			expect.stringContaining("Chọn dạng đề"),
			expect.objectContaining({
				action: expect.objectContaining({ label: "Mở chỉnh sửa" }),
			}),
		);
	});

	it("reverts ready prompt to draft from row and preview panel (with assigned-class notice)", async () => {
		stubWideViewport();
		const unassignedReady: AssignmentPrompt = {
			...readyPrompt,
			id: "ap-unassigned",
			title: "Unassigned Ready",
		};
		const assignedReady: AssignmentPrompt = {
			...readyPrompt,
			id: "ap-assigned",
			title: "Assigned Ready",
		};
		renderQuickStatusHost({
			prompts: [unassignedReady, assignedReady],
			assignments: [
				{
					id: "ca-1",
					classId: "cl-1",
					promptId: "ap-assigned",
					title: "Assigned Ready",
					due: "2026-12-20",
					note: "",
					createdAt: "2026-11-30T09:00:00.000Z",
					targets: [{ studentId: "st-1", submittedAt: null }],
				},
			],
		});

		// Revert unassigned prompt from row quick action
		const rowRevertBtn = screen.getByRole("button", {
			name: "Hạ về bản nháp",
			description: "Unassigned Ready",
		});
		fireEvent.click(rowRevertBtn);
		await waitFor(() => {
			expect(routeBridge.dispatch).toHaveBeenCalledWith({
				type: "update-assignment-prompt",
				promptId: "ap-unassigned",
				payload: { status: "draft" },
			});
		});
		expect(toast.success).toHaveBeenCalledWith("Đã hạ đề về bản nháp.");

		// Select assigned prompt and revert from preview panel footer
		fireEvent.click(screen.getByRole("button", { name: "Assigned Ready" }));
		const previewAside = screen.getByRole("complementary", {
			name: "Xem trước đề",
		});
		fireEvent.click(
			within(previewAside).getByRole("button", { name: "Hạ về bản nháp" }),
		);
		await waitFor(() => {
			expect(routeBridge.dispatch).toHaveBeenCalledWith({
				type: "update-assignment-prompt",
				promptId: "ap-assigned",
				payload: { status: "draft" },
			});
		});
		expect(toast.success).toHaveBeenCalledWith(
			"Đã hạ đề về bản nháp. Các lớp đã giao trước đó vẫn giữ bài bình thường.",
		);
	});
});

describe("AssignmentsRoute — merging exercises that share a passage", () => {
	const passage = `<p>${Array.from({ length: 40 }, (_, i) => `word${i}`).join(" ")}</p>`;
	const reading = (overrides: Partial<AssignmentPrompt>): AssignmentPrompt => ({
		...readyPrompt,
		skill: "reading",
		part: "p1",
		type: "tfng",
		task: "p1",
		genre: "tfng",
		prompt: "",
		passage,
		...overrides,
	});
	const headings = reading({
		id: "ap-headings",
		title: "Hire Me! (Headings)",
		part: "p2",
		type: "headings",
		questions: [{ stem: "Paragraph A", opts: null, answer: "i", alts: "" }],
		optionBank: ["Một", "Hai"],
	});
	const tfng = reading({
		id: "ap-tfng",
		title: "Hire Me! (TFNG)",
		questions: [{ stem: "Claim", opts: null, answer: "TRUE", alts: "" }],
	});

	function MergeHost({ prompts }: { prompts: AssignmentPrompt[] }) {
		const [search, setSearch] = useState<Record<string, string | undefined>>({
			status: "ready",
			part: "p2",
			q: "Hire",
		});
		const [list, setList] = useState(prompts);
		routeBridge.search = search;
		routeBridge.setSearch = setSearch;
		routeBridge.data = {
			assignmentPrompts: list,
			classAssignments: [],
			classes: classesFixture,
			viewer: { role: "teacher", canAccessFinance: true },
		};
		routeBridge.dispatch.mockImplementation(
			async (action: { payload: Partial<AssignmentPrompt> }) => {
				setList((current) => [
					...current,
					{ ...readyPrompt, ...action.payload, id: "ap-merged" },
				]);
				return { kind: "refreshed", id: "ap-merged" };
			},
		);
		return (
			<QueryClientProvider client={new QueryClient()}>
				<AssignmentsRoute />
			</QueryClientProvider>
		);
	}

	it("opens the merged draft even when the active filters would hide it", async () => {
		stubWideViewport();
		render(<MergeHost prompts={[headings, tfng, readyPrompt]} />);
		const panel = () =>
			screen.getByRole("complementary", { name: "Xem trước đề" });
		fireEvent.click(within(panel()).getByRole("button", { name: "Gộp bài" }));
		fireEvent.click(screen.getByRole("button", { name: "Tạo bài gộp" }));

		await waitFor(() =>
			expect(
				within(panel()).getByText("Hire Me!", { selector: "p" }),
			).toBeTruthy(),
		);
		expect(within(panel()).getByText("Bản nháp")).toBeTruthy();
		expect(routeBridge.search).toEqual({ skill: "reading" });
		for (const title of [headings.title, tfng.title])
			expect(screen.getByRole("button", { name: title })).toBeTruthy();
	});

	it("offers merging only for reading exercises", () => {
		stubWideViewport();
		routeBridge.data = {
			assignmentPrompts: [readyPrompt],
			classAssignments: [],
			classes: classesFixture,
			viewer: { role: "teacher", canAccessFinance: true },
		};
		render(<AssignmentsRoute />);
		expect(screen.queryByRole("button", { name: "Gộp bài" })).toBeNull();
	});
});
