// @vitest-environment jsdom
import {
	CLASS_SCOPE_FORBIDDEN_CODE,
	type KernelAssignmentTestRow,
	UNREADABLE_TEST_PARTS_CODE,
} from "@teacher-os/api/contracts";
import { vietnamTodayISO } from "@teacher-os/api/vietnam-date";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { toast } from "sonner";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import type { AssignSessionOption } from "@/lib/assign-sessions";
import { HttpError } from "@/lib/kernel-load-state";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
} from "@/lib/mock-data";

const mockData = {
	assignmentPrompts: [] as AssignmentPrompt[],
	lessons: [],
	syllabi: [],
};
const mockSessions: AssignSessionOption[] = [];
const mockDispatch = vi.fn();
const mockToastWarning = vi.fn();
const mockStore = { dataOutdated: false };
const mockRefresh = vi.fn();

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: mockData,
		dataOutdated: mockStore.dataOutdated,
		dispatch: mockDispatch,
		refresh: mockRefresh,
	}),
}));

vi.mock("sonner", () => ({
	toast: {
		success: vi.fn(),
		info: vi.fn(),
		error: vi.fn(),
		warning: (message: string) => mockToastWarning(message),
	},
}));

vi.mock("@/lib/assign-sessions", async (importOriginal) => ({
	...(await importOriginal<typeof import("@/lib/assign-sessions")>()),
	useAssignableSessions: (cls: ClassGroup | null) =>
		cls?.id === "c1" ? mockSessions : [],
}));

import { AssignPromptToClassesModal } from "./assign-prompt-to-classes-modal";

afterEach(() => {
	cleanup();
	mockDispatch.mockReset();
	mockRefresh.mockReset();
});

const promptFixture: AssignmentPrompt = {
	id: "ap-1",
	skill: "writing",
	part: "task2",
	type: "discuss",
	task: "task2",
	genre: "discuss",
	title: "Remote work in big cities",
	band: "6.5",
	source: "Tự soạn",
	prompt: "<p>Essay prompt</p>",
	note: "",
	status: "ready",
	createdAt: "2026-11-20T10:00:00.000Z",
};

const classesFixture: ClassGroup[] = [
	{
		id: "c1",
		name: "IELTS 6.5 · K12",
		level: "6.5",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-1", "st-2"],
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
		id: "c2",
		name: "IELTS 5.5 · K08",
		level: "5.5",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-3"],
		invitedStudentIds: [],
		schedule: "T2 & T4",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
	{
		id: "c3",
		name: "Lớp đã giao",
		level: "6.0",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-4"],
		invitedStudentIds: [],
		schedule: "",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
	{
		id: "c4",
		name: "Lớp tạm dừng",
		level: "6.0",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: ["st-5"],
		invitedStudentIds: [],
		schedule: "",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "paused",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
	{
		id: "c5",
		name: "Lớp trống",
		level: "6.0",
		type: "ielts",
		skills: ["Writing"],
		mode: "Online",
		syllabusId: "",
		studentIds: [],
		invitedStudentIds: ["st-6"],
		schedule: "",
		sessionsDone: 0,
		sessionsTotal: 12,
		status: "active",
		startDate: "2026-11-01",
		tuitionFee: null,
		notes: "",
	},
];

const existingAssignments: ClassAssignment[] = [
	{
		id: "ca-1",
		classId: "c3",
		promptId: "ap-1",
		title: "Remote work in big cities",
		due: "2026-12-01",
		note: "",
		createdAt: "2026-11-25T10:00:00.000Z",
		targets: [{ studentId: "st-4", submittedAt: null }],
	},
];

describe("AssignPromptToClassesModal", () => {
	test("renders <Modal> dialog (not native <dialog>) and disables assigned/paused/empty classes", () => {
		const { container } = render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={vi.fn()}
				onAssigned={vi.fn()}
			/>,
		);

		expect(container.querySelector("dialog")).toBeNull();
		expect(
			screen.getByRole("dialog", { name: "Giao đề cho lớp" }),
		).toBeTruthy();

		const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
		expect(checkboxes[0]?.disabled).toBe(false);
		expect(checkboxes[1]?.disabled).toBe(false);
		expect(checkboxes[2]?.disabled).toBe(true); // c3 already assigned
		expect(checkboxes[3]?.disabled).toBe(true); // c4 paused
		expect(checkboxes[4]?.disabled).toBe(true); // c5 0 active students

		expect(screen.getByText("Đã giao · hạn 01/12")).toBeTruthy();
		expect(screen.getByText("Lớp đang tạm dừng")).toBeTruthy();
		expect(
			screen.getByText("Chưa có học viên hoạt động (1 chờ tham gia)"),
		).toBeTruthy();
	});

	test("dispatches sequential assign-class-prompt with skipRefresh: true and single refresh() on success", async () => {
		mockDispatch.mockResolvedValue({ kind: "committed", id: "ca-new" });
		mockRefresh.mockResolvedValue(true);
		const onAssigned = vi.fn();
		const onClose = vi.fn();

		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={onClose}
				onAssigned={onAssigned}
			/>,
		);

		const checkboxes = screen.getAllByRole("checkbox");
		fireEvent.click(checkboxes[0]!);
		fireEvent.click(checkboxes[1]!);
		fireEvent.click(screen.getByRole("button", { name: "Giao đề" }));

		await waitFor(() => {
			expect(mockDispatch).toHaveBeenCalledTimes(2);
		});

		expect(mockDispatch).toHaveBeenNthCalledWith(
			1,
			expect.objectContaining({
				type: "assign-class-prompt",
				payload: expect.objectContaining({
					classId: "c1",
					promptId: "ap-1",
					dueTime: "23:59",
					note: "",
					studentIds: ["st-1", "st-2"],
					targetScope: "class",
				}),
			}),
			{ skipRefresh: true },
		);
		expect(mockDispatch).toHaveBeenNthCalledWith(
			2,
			expect.objectContaining({
				type: "assign-class-prompt",
				payload: expect.objectContaining({
					classId: "c2",
					promptId: "ap-1",
					note: "",
					studentIds: ["st-3"],
					targetScope: "class",
				}),
			}),
			{ skipRefresh: true },
		);
		expect(mockRefresh).toHaveBeenCalledTimes(1);
		expect(onAssigned).toHaveBeenCalledWith(2, expect.any(String));
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	test("unchecks succeeded class and keeps failed class checked on partial failure", async () => {
		mockDispatch
			.mockResolvedValueOnce({ kind: "committed", id: "ca-ok" })
			.mockResolvedValueOnce({
				kind: "definite-failure",
				status: 400,
				error: new Error("fail"),
				reason: "Lỗi dữ liệu lớp 2",
			});
		mockRefresh.mockResolvedValue(true);
		const onClose = vi.fn();

		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={onClose}
				onAssigned={vi.fn()}
			/>,
		);

		const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
		fireEvent.click(checkboxes[0]!);
		fireEvent.click(checkboxes[1]!);
		fireEvent.click(screen.getByRole("button", { name: "Giao đề" }));

		await waitFor(() => {
			expect(screen.getByText(/Lỗi dữ liệu lớp 2/)).toBeTruthy();
		});
		expect(onClose).not.toHaveBeenCalled();
		expect(checkboxes[0]?.checked).toBe(false);
		expect(checkboxes[1]?.checked).toBe(true);
	});

	test.each([
		[
			UNREADABLE_TEST_PARTS_CODE,
			"Chưa giao được vì có phần đang dùng đề riêng của giáo viên khác: Phần 2 của bộ đề “Bộ A”.",
			/Phần 2 của bộ đề “Bộ A”/,
		],
		[CLASS_SCOPE_FORBIDDEN_CODE, "forbidden", /không còn quyền/],
	])("explains the refusal %s in words", async (code, reason, message) => {
		mockDispatch.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 403,
			reason,
			error: new HttpError(403, "assign failed: 403", { code, reason }),
		});
		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={vi.fn()}
				onAssigned={vi.fn()}
			/>,
		);
		fireEvent.click(screen.getAllByRole("checkbox")[0]!);
		fireEvent.click(screen.getByRole("button", { name: "Giao đề" }));
		expect(await screen.findByText(message)).toBeTruthy();
		expect(screen.queryByText(/forbidden/)).toBeNull();
	});

	test("blocks re-submit when all classes return outcome-unknown and refresh fails until sync succeeds", async () => {
		mockDispatch.mockResolvedValueOnce({ kind: "outcome-unknown" });
		mockRefresh.mockResolvedValueOnce(false).mockResolvedValueOnce(true);

		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={vi.fn()}
				onAssigned={vi.fn()}
			/>,
		);

		const checkboxes = screen.getAllByRole("checkbox") as HTMLInputElement[];
		fireEvent.click(checkboxes[0]!);
		fireEvent.click(screen.getByRole("button", { name: "Giao đề" }));

		await waitFor(() => {
			expect(
				screen.getByRole("button", { name: "Tải lại dữ liệu" }),
			).toBeTruthy();
		});
		const submitBtn = screen.getByRole("button", {
			name: "Giao đề",
		}) as HTMLButtonElement;
		expect(submitBtn.disabled).toBe(true);

		fireEvent.click(screen.getByRole("button", { name: "Tải lại dữ liệu" }));
		await waitFor(() => {
			expect(mockRefresh).toHaveBeenCalledTimes(2);
		});
		await waitFor(() => {
			expect(submitBtn.disabled).toBe(false);
		});
	});

	test("shows validation error when submitting with 0 selected classes", async () => {
		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={classesFixture}
				classAssignments={existingAssignments}
				onClose={vi.fn()}
				onAssigned={vi.fn()}
			/>,
		);

		fireEvent.click(screen.getByRole("button", { name: "Ngày mai" }));
		fireEvent.click(screen.getByRole("button", { name: "Giao đề" }));

		await waitFor(() => {
			expect(screen.getByText("Chọn ít nhất một lớp để giao đề.")).toBeTruthy();
		});
		expect(mockDispatch).not.toHaveBeenCalled();
	});

	test("applies shared due presets (Hôm nay, Ngày mai, Cuối buổi, Một tuần) (#983)", () => {
		const scheduledClasses: ClassGroup[] = [
			{
				...classesFixture[0]!,
				schedule: JSON.stringify({
					days: [0, 1, 2, 3, 4, 5, 6],
					start: "19:00",
					end: "20:30",
				}),
			},
		];
		render(
			<AssignPromptToClassesModal
				open
				prompt={promptFixture}
				classes={scheduledClasses}
				classAssignments={[]}
				onClose={vi.fn()}
				onAssigned={vi.fn()}
			/>,
		);

		const sessionBtn = screen.getByRole("button", {
			name: "Cuối buổi",
		}) as HTMLButtonElement;
		expect(sessionBtn.disabled).toBe(true);

		fireEvent.click(screen.getAllByRole("checkbox")[0]!);
		expect(sessionBtn.disabled).toBe(false);

		const readTime = () =>
			(screen.getByLabelText("Giờ hạn nộp") as HTMLInputElement).value;
		expect(readTime()).toBe("23:59");

		fireEvent.click(screen.getByRole("button", { name: "Ngày mai" }));
		expect(readTime()).toBe("21:00");

		fireEvent.click(sessionBtn);
		expect(readTime()).toBe("20:30");

		fireEvent.click(screen.getByRole("button", { name: "Một tuần" }));
		expect(readTime()).toBe("21:00");

		fireEvent.click(screen.getByRole("button", { name: "Hôm nay" }));
		expect(readTime()).toBe("23:59");
	});
});

describe("giving a whole test", () => {
	const second: AssignmentPrompt = {
		...promptFixture,
		id: "ap-2",
		title: "Grammar check",
		skill: "grammar",
	};
	const testRow: KernelAssignmentTestRow = {
		id: "t-1",
		title: "Đề giữa kỳ",
		description: null,
		skill: "other",
		timeLimitSeconds: 3600,
		collection: null,
		testGroup: null,
		status: "ready",
		parts: ["ap-1", "ap-2"].map((promptId, position) => ({
			testId: "t-1",
			promptId,
			part: `o${position + 1}`,
			position,
			qStartOverride: null,
		})),
	};
	const given = (
		classId: string,
		position: number,
		key: string | null,
	): ClassAssignment => ({
		id: `${classId}-${position}`,
		classId,
		promptId: `ap-${position + 1}`,
		title: "",
		due: "2026-12-20",
		note: "",
		createdAt: "2026-12-01T00:00:00.000Z",
		targets: [],
		...(key ? { testDelivery: { key, title: "Đề giữa kỳ", position } } : {}),
	});

	function open({
		test = testRow,
		classAssignments = [] as ClassAssignment[],
	} = {}) {
		const onAssigned = vi.fn();
		render(
			<AssignPromptToClassesModal
				open
				test={test}
				classes={classesFixture}
				classAssignments={classAssignments}
				onClose={vi.fn()}
				onAssigned={onAssigned}
			/>,
		);
		return { onAssigned };
	}
	const pick = (name: RegExp) =>
		fireEvent.click(screen.getByRole("checkbox", { name }));
	const submit = () =>
		fireEvent.click(screen.getByRole("button", { name: "Giao bộ đề" }));
	const sent = () => mockDispatch.mock.calls.map(([action]) => action.payload);

	beforeEach(() => {
		mockData.assignmentPrompts = [promptFixture, second];
		mockSessions.length = 0;
		mockStore.dataOutdated = false;
		mockToastWarning.mockReset();
		mockRefresh.mockReset();
		mockRefresh.mockResolvedValue(true);
	});

	test("lists the parts and says the time limit does not apply yet", () => {
		open();
		const parts = screen.getByRole("region", { name: "Các phần sẽ giao" });
		expect(parts.textContent).toContain("Part 1: Remote work in big cities");
		expect(parts.textContent).toContain("Part 2: Grammar check");
		expect(parts.textContent).toContain("Thời gian 60:00");
		expect(parts.textContent).toContain("chưa được áp dụng");
		expect(parts.textContent).not.toContain("đánh số câu lại từ 1");
	});

	test("warns that the fixed presets renumber questions in every part", () => {
		open({ test: { ...testRow, skill: "reading", timeLimitSeconds: null } });
		const parts = screen.getByRole("region", { name: "Các phần sẽ giao" });
		expect(parts.textContent).toContain("đánh số câu lại từ 1");
		expect(parts.textContent).not.toContain("chưa được áp dụng");
	});

	test("names the draft parts and does not let the test be given", () => {
		mockData.assignmentPrompts = [
			promptFixture,
			{ ...second, status: "draft" },
		];
		open();
		expect(screen.getByRole("alert").textContent).toContain("Part 2");
		expect(
			(screen.getByRole("button", { name: "Giao bộ đề" }) as HTMLButtonElement)
				.disabled,
		).toBe(true);
	});

	test("gives each class its own delivery key and keeps it when a class is tried again", async () => {
		mockDispatch.mockImplementation(async ({ payload }) =>
			payload.classId === "c2" && mockDispatch.mock.calls.length < 3
				? {
						kind: "definite-failure",
						status: 500,
						error: new HttpError(500, "boom"),
					}
				: { kind: "committed", ids: ["x", "y"], count: 2 },
		);
		const { onAssigned } = open();
		pick(/K12/);
		pick(/K08/);
		submit();
		await waitFor(() =>
			expect(screen.getByText(/Có 1 lớp chưa giao được/)).toBeTruthy(),
		);
		submit();
		await waitFor(() => expect(onAssigned).toHaveBeenCalled());
		const [first, failed, retried] = sent();
		expect(mockDispatch.mock.calls[0]?.[0].type).toBe("assign-class-test");
		expect(first).toMatchObject({ classId: "c1", testId: "t-1" });
		expect(first.deliveryKey).not.toBe(failed.deliveryKey);
		expect(retried).toMatchObject({
			classId: "c2",
			deliveryKey: failed.deliveryKey,
		});
	});

	test("locks a class that already has this test until giving it again is chosen", async () => {
		mockDispatch.mockResolvedValue({ kind: "committed" });
		open({ classAssignments: [given("c1", 0, "k"), given("c1", 1, "k")] });
		const box = screen.getByRole("checkbox", {
			name: /K12/,
		}) as HTMLInputElement;
		expect(box.disabled).toBe(true);
		fireEvent.click(
			screen.getByRole("button", { name: "Giao lại cho IELTS 6.5 · K12" }),
		);
		expect(box.disabled).toBe(false);
		expect(box.checked).toBe(true);
		expect(box.closest("label")?.textContent).toContain(
			"Giao lại sẽ thêm một lượt mới",
		);
		submit();
		await waitFor(() => expect(sent()).toHaveLength(1));
		expect(sent()[0].deliveryKey).not.toBe("k");
	});

	test("warns about a part the class already got alone, and still allows it", () => {
		open({ classAssignments: [given("c1", 0, null)] });
		const box = screen.getByRole("checkbox", {
			name: /K12/,
		}) as HTMLInputElement;
		expect(box.disabled).toBe(false);
		expect(box.closest("label")?.textContent).toContain(
			"Đã giao riêng cho lớp: Remote work in big cities",
		);
	});

	test("ties the test to an exam session of one class, due after it starts", async () => {
		const startMs = Date.now() + 3 * 86_400_000;
		const dateISO = vietnamTodayISO(new Date(startMs));
		mockSessions.push({
			dateISO,
			label: "Buổi 8 — Thi giữa kỳ",
			examStartMs: startMs,
		});
		mockDispatch.mockResolvedValue({ kind: "committed" });
		open();
		expect(screen.queryByLabelText(/Gắn với buổi học/)).toBeNull();
		pick(/K12/);
		fireEvent.change(screen.getByLabelText(/Gắn với buổi học/), {
			target: { value: dateISO },
		});
		expect(screen.getByTestId("assign-exam-lock-note")).toBeTruthy();
		// Hạn sớm hơn giờ thi: chưa giao được.
		fireEvent.click(screen.getByRole("button", { name: "Ngày mai" }));
		submit();
		await screen.findByText(/phải sau giờ bắt đầu buổi thi/);
		expect(mockDispatch).not.toHaveBeenCalled();
		fireEvent.click(screen.getByRole("button", { name: "Một tuần" }));
		submit();
		await waitFor(() =>
			expect(sent()[0]).toMatchObject({ classId: "c1", sessionDate: dateISO }),
		);
	});

	test("says several classes see the test at once and sends no session", async () => {
		mockSessions.push({ dateISO: "2099-01-01", label: "Buổi 1" });
		mockDispatch.mockResolvedValue({ kind: "committed" });
		open();
		pick(/K12/);
		pick(/K08/);
		expect(screen.queryByLabelText(/Gắn với buổi học/)).toBeNull();
		expect(screen.getByText(/học viên thấy bộ đề ngay/)).toBeTruthy();
		submit();
		await waitFor(() => expect(sent()).toHaveLength(2));
		expect(sent()[0]).not.toHaveProperty("sessionDate");
	});

	test("asks for a reload first when the screen may not show what was already given", async () => {
		mockStore.dataOutdated = true;
		open();
		const give = () =>
			screen.getByRole("button", { name: "Giao bộ đề" }) as HTMLButtonElement;
		expect(give().disabled).toBe(true);
		fireEvent.click(screen.getByRole("button", { name: /Tải lại/ }));
		await waitFor(() => expect(give().disabled).toBe(false));
		expect(mockDispatch).not.toHaveBeenCalled();
	});

	test("giving again after a lost answer is a new delivery, not a replay", async () => {
		mockDispatch.mockResolvedValueOnce({ kind: "outcome-unknown" });
		const props = {
			open: true,
			test: testRow,
			classes: classesFixture,
			onClose: vi.fn(),
			onAssigned: vi.fn(),
		};
		const { rerender } = render(
			<AssignPromptToClassesModal {...props} classAssignments={[]} />,
		);
		pick(/K12/);
		submit();
		await waitFor(() => expect(sent()).toHaveLength(1));
		const key = sent()[0].deliveryKey;
		rerender(
			<AssignPromptToClassesModal
				{...props}
				classAssignments={[given("c1", 0, key), given("c1", 1, key)]}
			/>,
		);
		fireEvent.click(
			await screen.findByRole("button", {
				name: "Giao lại cho IELTS 6.5 · K12",
			}),
		);
		mockDispatch.mockResolvedValue({ kind: "outcome-unknown" });
		submit();
		await waitFor(() => expect(sent()).toHaveLength(2));
		const second = sent()[1].deliveryKey;
		expect(second).not.toBe(key);

		// Lần giao lại cũng mất phản hồi nhưng đã tới: lớp khóa lại như đã giao.
		rerender(
			<AssignPromptToClassesModal
				{...props}
				classAssignments={[key, second].flatMap((k) => [
					given("c1", 0, k),
					given("c1", 1, k),
				])}
			/>,
		);
		const box = screen.getByRole("checkbox", {
			name: /K12/,
		}) as HTMLInputElement;
		await waitFor(() => expect(box.disabled).toBe(true));
		expect(screen.queryByText(/Có 1 lớp chưa giao được/)).toBeNull();
		submit();
		expect(sent()).toHaveLength(2);
	});

	test("tells the teacher when the class keeps the deadline of an earlier attempt", async () => {
		mockDispatch.mockResolvedValue({
			kind: "committed",
			dueAt: "2099-03-05T13:00:00.000Z",
		});
		open();
		pick(/K12/);
		submit();
		await waitFor(() =>
			expect(mockToastWarning).toHaveBeenCalledWith(
				expect.stringMatching(/đã nhận bộ đề từ lần gửi trước, hạn .*05\/03/),
			),
		);
		expect(vi.mocked(toast.success).mock.lastCall?.[0]).not.toContain("hạn");
	});

	test("warns when the server did not hold the test for the exam", async () => {
		const startMs = Date.now() + 3 * 86_400_000;
		const dateISO = vietnamTodayISO(new Date(startMs));
		mockSessions.push({ dateISO, label: "Buổi 8", examStartMs: startMs });
		mockDispatch.mockResolvedValue({ kind: "committed", examLock: null });
		open();
		pick(/K12/);
		fireEvent.change(screen.getByLabelText(/Gắn với buổi học/), {
			target: { value: dateISO },
		});
		fireEvent.click(screen.getByRole("button", { name: "Một tuần" }));
		submit();
		await waitFor(() =>
			expect(mockToastWarning).toHaveBeenCalledWith(
				expect.stringContaining("Đề không được giữ kín"),
			),
		);
	});

	test("reloads after a refusal so the next try starts from current data", async () => {
		mockDispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 404,
			error: new HttpError(404, "gone"),
		});
		open();
		pick(/K12/);
		submit();
		await waitFor(() => expect(mockRefresh).toHaveBeenCalledTimes(1));
	});

	test("unticking a class while its result is unknown does not revive the old key", async () => {
		mockDispatch.mockResolvedValueOnce({ kind: "outcome-unknown" });
		mockRefresh.mockResolvedValueOnce(false);
		const props = {
			open: true,
			test: testRow,
			classes: classesFixture,
			onClose: vi.fn(),
			onAssigned: vi.fn(),
		};
		const { rerender } = render(
			<AssignPromptToClassesModal {...props} classAssignments={[]} />,
		);
		pick(/K12/);
		submit();
		const reload = await screen.findByRole("button", { name: /Tải lại/ });
		const key = sent()[0].deliveryKey;
		pick(/K12/);
		fireEvent.click(reload);
		rerender(
			<AssignPromptToClassesModal
				{...props}
				classAssignments={[given("c1", 0, key), given("c1", 1, key)]}
			/>,
		);
		const again = (await screen.findByRole("button", {
			name: "Giao lại cho IELTS 6.5 · K12",
		})) as HTMLButtonElement;
		await waitFor(() => expect(again.disabled).toBe(false));
		mockDispatch.mockResolvedValue({ kind: "committed" });
		fireEvent.click(again);
		submit();
		await waitFor(() => expect(sent()).toHaveLength(2));
		expect(sent()[1].deliveryKey).not.toBe(key);
	});
});
