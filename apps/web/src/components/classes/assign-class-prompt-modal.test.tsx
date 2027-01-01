// @vitest-environment jsdom
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import type {
	AssignmentPrompt,
	ClassAssignment,
	ClassGroup,
	Student,
} from "@/lib/mock-data";
import type { KernelFormNotice } from "@/lib/use-kernel-form-submit";

const testClass: ClassGroup = {
	id: "cl-1",
	name: "IELTS 7.0 Tối",
	type: "ielts",
	level: "Band 7.0",
	skills: ["Writing", "Speaking"],
	mode: "Online",
	syllabusId: "",
	schedule: "T2, T4 19:00",
	sessionsTotal: 20,
	sessionsDone: 5,
	status: "active",
	startDate: "2026-09-01",
	tuitionFee: null,
	notes: "",
	studentIds: ["st-1", "st-2"],
	invitedStudentIds: [],
};

const testStudents: Student[] = [
	{
		id: "st-1",
		name: "Nguyễn Văn A",
		phone: "0901234567",
		zalo: "0901234567",
		email: "a@test.local",
		hasPackage: true,
		parent: { name: "", phone: "" },
		targetBand: "6.5",
		skills: [],
		examDate: "",
		tags: [],
		notes: "",
		atRisk: false,
		avatar: "NA",
		pkg: {
			total: 20,
			done: 5,
			remaining: 15,
			price: 400000,
			mode: "Online",
			start: "2026-09-01",
			expiry: "",
		},
	},
	{
		id: "st-2",
		name: "Trần Thị B",
		phone: "0901234568",
		zalo: "0901234568",
		email: "b@test.local",
		hasPackage: true,
		parent: { name: "", phone: "" },
		targetBand: "6.5",
		skills: [],
		examDate: "",
		tags: [],
		notes: "",
		atRisk: false,
		avatar: "TB",
		pkg: {
			total: 20,
			done: 5,
			remaining: 15,
			price: 400000,
			mode: "Online",
			start: "2026-09-01",
			expiry: "",
		},
	},
];

const testPrompts: AssignmentPrompt[] = [
	{
		id: "p-ready",
		skill: "writing",
		part: "task2",
		type: "opinion",
		task: "task2",
		genre: "opinion",
		title: "Writing Task 2 — Opinion",
		band: "7.0",
		source: "Cambridge 15",
		prompt: "Some people believe university education should be free.",
		questions: [],
		note: "",
		status: "ready",
		createdAt: "2026-09-18T10:00:00.000Z",
	},
	{
		id: "p-draft",
		skill: "writing",
		part: "task1",
		type: "chart",
		task: "task1",
		genre: "chart",
		title: "Writing Task 1 — Draft",
		band: "6.5",
		source: "",
		prompt: "The chart shows...",
		questions: [],
		note: "",
		status: "draft",
		createdAt: "2026-09-18T09:00:00.000Z",
	},
	{
		id: "p-reading",
		skill: "reading",
		part: "p1",
		type: "info",
		task: "task1",
		genre: "",
		title: "Reading — True/False",
		band: "6.0",
		source: "IELTS Trainer",
		passage: "Read the passage carefully.",
		prompt: "Read the passage carefully.",
		questions: [],
		note: "",
		status: "ready",
		createdAt: "2026-09-18T07:00:00.000Z",
	},
	{
		id: "p-hybrid",
		skill: "grammar",
		part: "tenses",
		type: "mcq",
		task: "task2",
		genre: "",
		title: "Grammar + Writing Homework",
		band: "6.5",
		source: "",
		prompt: "",
		questions: [],
		note: "",
		status: "ready",
		writing: {
			part: "task2",
			type: "discuss",
			prompt: "<p>Discuss technology impact.</p>",
		},
		createdAt: "2026-09-18T06:00:00.000Z",
	},
];

const testAssignments: ClassAssignment[] = [
	{
		id: "ca-existing",
		classId: "cl-1",
		promptId: "p-ready",
		title: "Writing Task 2 — Opinion",
		due: "2030-01-10",
		note: "",
		createdAt: "2026-09-10T10:00:00.000Z",
		targets: [{ studentId: "st-1", submittedAt: null }],
	},
];

let currentDataFixture = {
	classAssignments: testAssignments,
	assignmentPrompts: testPrompts,
	students: testStudents,
};

const mockToastSuccess = vi.fn();
const mockToastWarning = vi.fn();

vi.mock("sonner", () => ({
	toast: {
		success: (...args: unknown[]) => mockToastSuccess(...args),
		warning: (...args: unknown[]) => mockToastWarning(...args),
		error: vi.fn(),
	},
}));

vi.mock("@tanstack/react-router", () => ({
	Link: (props: {
		to: string;
		children?: ReactNode;
		search?: Record<string, string>;
		className?: string;
	}) => {
		const searchStr = props.search
			? `?${new URLSearchParams(props.search).toString()}`
			: "";
		return (
			<a href={`${props.to}${searchStr}`} className={props.className}>
				{props.children}
			</a>
		);
	},
}));

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: currentDataFixture,
		studentById: (id: string) =>
			currentDataFixture.students.find((s) => s.id === id),
	}),
}));

const mockSubmit = {
	saving: false,
	error: undefined as string | undefined,
	notice: undefined as KernelFormNotice | undefined,
	submitBlocked: false,
	run: vi.fn(),
	reconcile: vi.fn(),
	reset: vi.fn(),
};

vi.mock("@/lib/use-kernel-form-submit", () => ({
	useKernelFormSubmit: () => mockSubmit,
}));

import { AssignClassPromptModal } from "./assign-class-prompt-modal";

beforeAll(() => {
	if (typeof globalThis.ResizeObserver === "undefined") {
		globalThis.ResizeObserver = class ResizeObserver {
			observe() {}
			unobserve() {}
			disconnect() {}
		};
	}
});

afterEach(() => {
	cleanup();
	currentDataFixture = {
		classAssignments: testAssignments,
		assignmentPrompts: testPrompts,
		students: testStudents,
	};
	mockSubmit.saving = false;
	mockSubmit.error = undefined;
	mockSubmit.notice = undefined;
	mockSubmit.submitBlocked = false;
	mockSubmit.run.mockReset();
	mockSubmit.reconcile.mockReset();
	mockSubmit.reset.mockReset();
	mockToastSuccess.mockReset();
	mockToastWarning.mockReset();
});

describe("AssignClassPromptModal", () => {
	it("hiển thị Modal 2 cột, ẩn bản nháp, giữ link + Tạo đề mới kèm classId (#585) và ẩn số điện thoại học viên", () => {
		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		const dialog = screen.getByRole("dialog", {
			name: "Giao bài tập · IELTS 7.0 Tối",
		});
		expect(dialog).toBeTruthy();

		// Cột trái: 1. Chọn đề sẵn sàng + link + Tạo đề mới
		expect(screen.getByText("1. Chọn đề sẵn sàng")).toBeTruthy();
		const createLink = screen.getByRole("link", { name: "+ Tạo đề mới" });
		expect(createLink.getAttribute("href")).toBe(
			"/assignments/new?classId=cl-1",
		);
		expect(screen.getByText("Writing Task 2 — Opinion")).toBeTruthy();
		expect(screen.queryByText("Writing Task 1 — Draft")).toBeNull();

		// Xem trước đề ẩn khi chưa chọn đề
		expect(screen.queryByText("Xem trước phía học viên")).toBeNull();

		// Cột phải: 2. Hạn nộp & học viên, không lộ SĐT
		expect(screen.getByText("2. Hạn nộp & học viên")).toBeTruthy();
		expect(screen.getByText("(2/2)")).toBeTruthy();
		expect(screen.getByText("Nguyễn Văn A")).toBeTruthy();
		expect(screen.getByText("Trần Thị B")).toBeTruthy();
		expect(screen.queryByText("0901234567")).toBeNull();
		expect(screen.queryByText("0901234568")).toBeNull();

		// Footer
		expect(screen.getByText("Chưa chọn đề")).toBeTruthy();
		expect(screen.getByRole("button", { name: "Huỷ" })).toBeTruthy();
		expect(screen.getByRole("button", { name: "Giao bài tập" })).toBeTruthy();
	});

	it("tìm kiếm theo tiêu đề/nguồn, đếm counts trên ChipFilter với aria-hidden và bung/thu xem trước khi chọn đề (#574)", () => {
		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		// ChipFilter giữ exact accessible name "Grammar" và badge số lượng có aria-hidden
		const grammarChip = screen.getByRole("button", {
			name: "Grammar",
		});
		expect(grammarChip.textContent).toContain("1");
		const hiddenBadge = grammarChip.querySelector('[aria-hidden="true"]');
		expect(hiddenBadge?.textContent).toBe("1");
		expect(screen.getByRole("button", { name: "Vocabulary" })).toBeTruthy();

		// Tìm theo nguồn "Cambridge" -> chỉ còn Writing Task 2 — Opinion
		const searchInput = screen.getByLabelText("Tìm đề sẵn sàng");
		fireEvent.change(searchInput, { target: { value: "cambridge" } });
		expect(screen.getByText("Writing Task 2 — Opinion")).toBeTruthy();
		expect(screen.queryByText("Reading — True/False")).toBeNull();

		// Chọn đề -> card có ring-1 ring-primary (không có ring-fg), hiện cảnh báo giao lại + xem trước thu gọn
		const promptBtn = screen.getByRole("button", {
			name: /Writing Task 2 — Opinion/,
		});
		fireEvent.click(promptBtn);
		expect(promptBtn.className).toContain("ring-1");
		expect(promptBtn.className).toContain("ring-primary");
		expect(promptBtn.className).not.toContain("ring-fg");
		expect(screen.getByText(/Đề này đã giao lớp này, hạn/)).toBeTruthy();

		const previewToggle = screen.getByRole("button", {
			name: /Xem trước phía học viên/,
		});
		expect(previewToggle.getAttribute("aria-expanded")).toBe("false");
		expect(
			screen.queryByText(
				"Some people believe university education should be free.",
			),
		).toBeNull();

		fireEvent.click(previewToggle);
		expect(previewToggle.getAttribute("aria-expanded")).toBe("true");
		expect(
			screen.getByText(
				"Some people believe university education should be free.",
			),
		).toBeTruthy();

		// Tìm kiếm không có kết quả -> hiện nút Xoá bộ lọc tìm kiếm
		fireEvent.change(searchInput, { target: { value: "khong-ton-tai" } });
		expect(screen.getByText("Không có đề sẵn sàng khớp bộ lọc.")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "Xoá bộ lọc tìm kiếm" }),
		);
		expect(screen.getByText("Grammar + Writing Homework")).toBeTruthy();
	});

	it("hỗ trợ dd/mm/yyyy DatePickerInput, giờ 24h, kiểm tra quá khứ khi bấm Giao và reset submit.error (#572)", () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			vi.setSystemTime(new Date("2026-11-06T14:00:00+07:00"));
			mockSubmit.error = "Không thể giao bài do giờ hạn nộp đã qua.";

			render(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);

			fireEvent.click(
				screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
			);
			expect(screen.getByRole("alert").textContent).toContain(
				"Không thể giao bài",
			);

			const dueInput = document.getElementById(
				"assignment-due-input",
			) as HTMLInputElement;
			const timeInput = document.getElementById(
				"assignment-due-time-input",
			) as HTMLInputElement;

			fireEvent.focus(dueInput);
			// Default is already today (#983); change away and back so the
			// picker emits onChange and the rest of the case stays on 06/11.
			fireEvent.change(dueInput, { target: { value: "07/11/2026" } });
			expect(mockSubmit.reset).toHaveBeenCalled();
			mockSubmit.error = undefined;
			fireEvent.change(dueInput, { target: { value: "06/11/2026" } });

			fireEvent.focus(timeInput);
			fireEvent.change(timeInput, { target: { value: "13:59" } });
			expect(screen.queryByTestId("assignment-due-preview")).toBeNull();
			expect(
				screen.getByText("Giờ hạn nộp hôm nay phải sau thời điểm hiện tại."),
			).toBeTruthy();
			expect(screen.getByText("Giờ hạn nộp đã qua")).toBeTruthy();

			// 14:01 hợp lệ lúc 14:00, nhưng đến 14:02 bấm nút submit phải chặn lại
			fireEvent.change(timeInput, { target: { value: "14:01" } });
			expect(screen.getByTestId("assignment-due-preview")).toBeTruthy();

			vi.setSystemTime(new Date("2026-11-06T14:02:00+07:00"));
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
			expect(mockSubmit.run).not.toHaveBeenCalled();
			expect(
				screen.getByText("Giờ hạn nộp hôm nay phải sau thời điểm hiện tại."),
			).toBeTruthy();
		} finally {
			vi.useRealTimers();
		}
	});

	it("hỗ trợ đủ 4 cách huỷ/đóng (Huỷ, nút Đóng, Escape, backdrop) và đóng Modal + toast khi giao thành công", async () => {
		const onClose = vi.fn();
		const onAssigned = vi.fn();
		mockSubmit.run.mockResolvedValue({ kind: "refreshed" });

		const { rerender } = render(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		// 1. Nút Huỷ
		fireEvent.click(screen.getByRole("button", { name: "Huỷ" }));
		// 2. Nút Đóng (✕)
		fireEvent.click(screen.getByRole("button", { name: "Đóng" }));
		// 3. Phím Escape
		fireEvent.keyDown(document, { key: "Escape" });
		// 4. Click backdrop
		const dialog = screen.getByRole("dialog", {
			name: "Giao bài tập · IELTS 7.0 Tối",
		});
		const overlay = dialog.parentElement as HTMLElement;
		fireEvent.click(overlay);
		expect(onClose).toHaveBeenCalledTimes(4);

		// Đóng rồi mở lại -> reset sạch trạng thái
		rerender(
			<AssignClassPromptModal
				open={false}
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		// Chọn đề & giao thành công
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		});

		await waitFor(() => {
			expect(mockSubmit.run).toHaveBeenCalledWith(
				expect.objectContaining({
					type: "assign-class-prompt",
					payload: expect.objectContaining({
						classId: "cl-1",
						promptId: "p-reading",
						studentIds: ["st-1", "st-2"],
					}),
				}),
			);
			expect(mockToastSuccess).toHaveBeenCalledWith(
				"Đã giao “Reading — True/False” cho 2 học viên.",
			);
			expect(onAssigned).toHaveBeenCalledWith(
				expect.objectContaining({
					promptId: "p-reading",
					promptTitle: "Reading — True/False",
					studentCount: 2,
					baselineIds: new Set(["ca-existing"]),
				}),
			);
			expect(onClose).toHaveBeenCalledTimes(5);
		});
	});

	it("hiển thị hướng dẫn và nút + Thêm học viên vào lớp khi lớp chưa có học viên", () => {
		const onRequestAddStudent = vi.fn();
		const emptyClass: ClassGroup = { ...testClass, studentIds: [] };

		render(
			<AssignClassPromptModal
				open
				onClose={vi.fn()}
				classGroup={emptyClass}
				onRequestAddStudent={onRequestAddStudent}
			/>,
		);

		expect(screen.getByText("Lớp chưa có học viên đang học.")).toBeTruthy();
		fireEvent.click(
			screen.getByRole("button", { name: "+ Thêm học viên vào lớp" }),
		);
		expect(onRequestAddStudent).toHaveBeenCalledTimes(1);
	});

	it("không báo thành công giả khi reconcile từ trạng thái unknown và chỉ hoàn tất khi đã committed", async () => {
		const onClose = vi.fn();
		const onAssigned = vi.fn();
		mockSubmit.run.mockResolvedValueOnce({ kind: "unknown" });
		mockSubmit.reconcile.mockResolvedValue(true);

		const { rerender } = render(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		});

		mockSubmit.notice = { kind: "unknown" };
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		await act(async () => {
			fireEvent.click(
				screen.getByRole("button", { name: "Tải lại & kiểm tra" }),
			);
		});
		expect(mockSubmit.reconcile).toHaveBeenCalledTimes(1);
		expect(mockToastSuccess).not.toHaveBeenCalled();
		expect(onAssigned).not.toHaveBeenCalled();
		expect(onClose).not.toHaveBeenCalled();

		// Khi outcome trước đó là committed và reconcile() thành công -> đóng Modal + toast + onAssigned
		mockSubmit.run.mockResolvedValueOnce({ kind: "committed" });
		mockSubmit.notice = undefined;
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		});
		mockSubmit.notice = { kind: "committed" };
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Tải lại" }));
		});
		expect(mockToastSuccess).toHaveBeenCalledWith(
			"Đã giao “Reading — True/False” cho 2 học viên.",
		);
		expect(onAssigned).toHaveBeenCalledWith(
			expect.objectContaining({
				promptId: "p-reading",
				promptTitle: "Reading — True/False",
				studentCount: 2,
				baselineIds: new Set(["ca-existing"]),
			}),
		);
		expect(onClose).toHaveBeenCalledTimes(1);
	});

	it("hiện lỗi inline và aria-invalid ngay khi xoá trắng ngày hoặc giờ hạn nộp bắt buộc", () => {
		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		const dueInput = document.getElementById(
			"assignment-due-input",
		) as HTMLInputElement;
		const timeInput = document.getElementById(
			"assignment-due-time-input",
		) as HTMLInputElement;

		fireEvent.change(dueInput, { target: { value: "" } });
		expect(dueInput.getAttribute("aria-invalid")).toBe("true");
		expect(
			screen.getByText(
				"Ngày không hợp lệ — nhập theo định dạng dd/mm/yyyy (ví dụ 06/11/2026).",
			),
		).toBeTruthy();

		fireEvent.change(dueInput, { target: { value: "20/11/2099" } });
		expect(dueInput.getAttribute("aria-invalid")).toBeNull();

		fireEvent.change(timeInput, { target: { value: "" } });
		expect(timeInput.getAttribute("aria-invalid")).toBe("true");
		expect(
			screen.getByText(
				"Giờ không hợp lệ — nhập theo định dạng 24h HH:mm (ví dụ 23:59).",
			),
		).toBeTruthy();
	});

	it("xem trước chính xác nội dung Speaking Part 2, Listening, Grammar/Vocab và Hybrid", () => {
		currentDataFixture = {
			...currentDataFixture,
			assignmentPrompts: [
				...testPrompts.slice(0, 3),
				{
					id: "p-hybrid-q",
					skill: "grammar",
					part: "tenses",
					type: "mcq",
					task: "task2",
					genre: "",
					title: "Grammar + Writing Có Câu Hỏi",
					band: "6.5",
					source: "",
					prompt: "",
					questions: [
						{
							stem: "She ____ to school daily.",
							answer: "goes",
							opts: ["go", "goes"],
							alts: "",
						},
					],
					note: "",
					status: "ready",
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Discuss technology impact.</p>",
					},
					createdAt: "2026-09-18T06:00:00.000Z",
				},
				{
					id: "p-sp2",
					skill: "speaking",
					part: "part2",
					type: "cue",
					task: "part2",
					genre: "cue",
					title: "Speaking Part 2 — Neighbor",
					band: "7.0",
					source: "",
					prompt: "",
					cueTopic: "a helpful neighbor",
					cuePoints: "Who the person is\nHow you know them",
					questions: [],
					note: "",
					status: "ready",
					createdAt: "2026-09-18T05:00:00.000Z",
				},
				{
					id: "p-list",
					skill: "listening",
					part: "s1",
					type: "form",
					task: "s1",
					genre: "form",
					title: "Listening S1 — Booking",
					band: "6.5",
					source: "",
					prompt: "",
					audioName: "cam18-test1-part1.mp3",
					questions: [
						{
							stem: "Caller name: [1]",
							answer: "Taylor",
							opts: null,
							alts: "",
						},
					],
					note: "",
					status: "ready",
					createdAt: "2026-09-18T04:00:00.000Z",
				},
				{
					id: "p-vocab",
					skill: "vocabulary",
					part: "collocations",
					type: "cloze",
					task: "collocations",
					genre: "cloze",
					title: "Vocab — Collocations",
					band: "6.0",
					source: "",
					prompt: "",
					passage: "<p>Grammar context passage here.</p>",
					intro: "Fill in the missing words",
					questions: [
						{
							stem: "Make a [1] decision",
							answer: "quick",
							opts: null,
							alts: "",
						},
					],
					note: "",
					status: "ready",
					createdAt: "2026-09-18T03:00:00.000Z",
				},
				{
					id: "p-mixed",
					skill: "reading",
					part: "p1",
					type: "tfng",
					task: "p1",
					genre: "tfng",
					title: "Reading — Mixed Question Types",
					band: "7.0",
					source: "",
					prompt: "",
					passage: "<p>City planning passage.</p>",
					optionBank: ["Urban transport", "Green roofs"],
					questions: [
						{
							stem: "Paragraph A heading",
							answer: "ii",
							type: "headings",
							opts: null,
							alts: "",
						},
						{
							stem: "[table] r1 c2: Main / Transit [1]",
							answer: "bus",
							type: "tablecomp",
							opts: null,
							alts: "",
						},
					],
					note: "",
					status: "ready",
					createdAt: "2026-09-18T02:00:00.000Z",
				},
			],
		};

		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		// 1. Speaking Part 2
		fireEvent.click(
			screen.getByRole("button", { name: /Speaking Part 2 — Neighbor/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Xem trước phía học viên/ }),
		);
		expect(screen.getByText("Describe a helpful neighbor.")).toBeTruthy();
		expect(screen.getByText("Who the person is")).toBeTruthy();
		expect(screen.getByText("How you know them")).toBeTruthy();

		// 2. Listening đơn (không gán cứng "Phần 1 ·" hay "trắc nghiệm")
		fireEvent.click(
			screen.getByRole("button", { name: /Listening S1 — Booking/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Xem trước phía học viên/ }),
		);
		expect(screen.getByText(/cam18-test1-part1\.mp3/)).toBeTruthy();
		expect(screen.queryByText(/Phần 1 ·/)).toBeNull();
		expect(screen.queryByText(/trắc nghiệm/)).toBeNull();
		expect(screen.getByLabelText("Điền đáp án câu 1")).toBeTruthy();

		// 3. Vocabulary đơn + passage ngữ cảnh (#286)
		fireEvent.click(
			screen.getByRole("button", { name: /Vocab — Collocations/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Xem trước phía học viên/ }),
		);
		expect(screen.getByText("Grammar context passage here.")).toBeTruthy();
		expect(screen.getByText("Fill in the missing words")).toBeTruthy();
		expect(screen.getByText(/Make a/)).toBeTruthy();

		// 4. Reading trộn dạng (#286): optionBank từ câu headings + ClozeStemText tablecomp
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — Mixed Question Types/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Xem trước phía học viên/ }),
		);
		expect(screen.getByText("City planning passage.")).toBeTruthy();
		expect(screen.getByText(/Green roofs/)).toBeTruthy();
		expect(screen.getByText(/Hàng 1 — Cột 2:/)).toBeTruthy();

		// 5. Hybrid Grammar + Writing
		fireEvent.click(
			screen.getByRole("button", { name: /Grammar \+ Writing Có Câu Hỏi/ }),
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Xem trước phía học viên/ }),
		);
		expect(screen.getByText("Phần 2 · Writing (Task 2)")).toBeTruthy();
		expect(screen.getByText("Discuss technology impact.")).toBeTruthy();
	}, 15_000);

	it("giới hạn tối đa 100 học viên khi lớp đông và ẩn + Thêm học viên khi lớp tạm dừng trống", () => {
		const manyStudents: Student[] = Array.from({ length: 105 }, (_, idx) => ({
			...testStudents[0],
			id: `st-bulk-${idx + 1}`,
			name: `Học viên ${idx + 1}`,
			avatar: "HV",
		}));
		currentDataFixture = {
			...currentDataFixture,
			students: manyStudents,
		};
		const bigClass: ClassGroup = {
			...testClass,
			studentIds: manyStudents.map((s) => s.id),
		};

		const { rerender } = render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={bigClass} />,
		);

		expect(screen.getByText("(100/105)")).toBeTruthy();
		expect(screen.getByText("Mỗi lượt giao tối đa 100 học viên.")).toBeTruthy();
		expect(
			(
				screen.getByRole("checkbox", {
					name: /Học viên 101$/,
				}) as HTMLInputElement
			).disabled,
		).toBe(true);

		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chọn lọc",
		);
		const selectAll = screen.getByRole("checkbox", {
			name: "Chọn tất cả",
		}) as HTMLInputElement;
		fireEvent.click(selectAll);
		expect(screen.getByText("(0/105)")).toBeTruthy();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chưa chọn",
		);
		fireEvent.click(selectAll);
		expect(screen.getByText("(100/105)")).toBeTruthy();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chọn lọc",
		);

		const pausedEmptyClass: ClassGroup = {
			...testClass,
			status: "paused",
			studentIds: [],
		};
		rerender(
			<AssignClassPromptModal
				open
				onClose={vi.fn()}
				classGroup={pausedEmptyClass}
			/>,
		);
		expect(
			screen.queryByRole("button", { name: "+ Thêm học viên vào lớp" }),
		).toBeNull();
		expect(
			screen.getByText("Mở lại lớp để thêm học viên trước khi giao bài."),
		).toBeTruthy();
	}, 15_000);

	it("ẩn chip Band trong khối Xem trước phía học viên nhưng vẫn giữ Band trong danh sách chọn đề", () => {
		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
		);
		const previewTrigger = screen.getByRole("button", {
			name: /Xem trước phía học viên/,
		});
		fireEvent.click(previewTrigger);
		expect(previewTrigger.getAttribute("aria-expanded")).toBe("true");
		const previewCard = previewTrigger.parentElement;
		expect(previewCard).not.toBeNull();
		expect(previewCard?.textContent).toContain(
			"Some people believe university education should be free.",
		);
		expect(previewCard?.textContent).not.toContain("Band 7.0");
		// Danh sách chọn đề phía giáo viên vẫn hiển thị Band
		expect(screen.getByText(/Bài 2 · 250 từ · Band 7\.0/)).toBeTruthy();
	});

	it("chọn được buổi học để gắn bài tập và đồng bộ defaultSessionDate khi mở lại", async () => {
		mockSubmit.run.mockResolvedValue({ kind: "refreshed", id: "ca-new" });
		const sessions = [
			{ dateISO: "2026-11-16", label: "Buổi 1 · 16/11 — Mở bài" },
			{ dateISO: "2026-11-19", label: "Buổi 2 · 19/11 — Thân bài" },
		];
		const { rerender } = render(
			<AssignClassPromptModal
				open={false}
				onClose={vi.fn()}
				classGroup={testClass}
				sessions={sessions}
				defaultSessionDate="2026-11-19"
			/>,
		);
		rerender(
			<AssignClassPromptModal
				open
				onClose={vi.fn()}
				classGroup={testClass}
				sessions={sessions}
				defaultSessionDate="2026-11-19"
			/>,
		);
		const select = screen.getByLabelText(
			"Gắn với buổi học (không bắt buộc)",
		) as HTMLSelectElement;
		expect(select.value).toBe("2026-11-19");

		fireEvent.change(select, { target: { value: "2026-11-16" } });
		fireEvent.click(
			screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
		);
		fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));

		await waitFor(() => expect(mockSubmit.run).toHaveBeenCalled());
		expect(mockSubmit.run).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "assign-class-prompt",
				payload: expect.objectContaining({
					sessionDate: "2026-11-16",
				}),
			}),
		);
	});

	it("hạn nộp mặc định là hôm sau của buổi được gắn, đổi theo buổi cho tới khi giáo viên tự chọn hạn", () => {
		vi.useFakeTimers({ toFake: ["Date"] });
		try {
			vi.setSystemTime(new Date("2026-11-18T14:00:00+07:00"));
			const props = {
				onClose: vi.fn(),
				classGroup: testClass,
				sessions: [
					{ dateISO: "2026-11-10", label: "Buổi 1" },
					{ dateISO: "2026-11-19", label: "Buổi 2" },
					{ dateISO: "2026-11-30", label: "Buổi 3" },
				],
			};
			const { rerender } = render(
				<AssignClassPromptModal {...props} open={false} />,
			);
			rerender(
				<AssignClassPromptModal
					{...props}
					open
					defaultSessionDate="2026-11-19"
				/>,
			);
			const value = (id: string) =>
				(document.getElementById(id) as HTMLInputElement).value;
			const select = screen.getByLabelText("Gắn với buổi học (không bắt buộc)");
			const todayChip = screen.getByRole("button", { name: "Hôm nay" });

			expect(value("assignment-due-input")).toBe("20/11/2026");
			expect(value("assignment-due-time-input")).toBe("23:59");
			expect(todayChip.getAttribute("aria-pressed")).toBe("false");

			fireEvent.change(select, { target: { value: "2026-11-30" } });
			expect(value("assignment-due-input")).toBe("01/12/2026");

			// Buổi đã qua hoặc không gắn buổi: không đặt hạn trong quá khứ.
			for (const session of ["2026-11-10", ""]) {
				fireEvent.change(select, { target: { value: session } });
				expect(value("assignment-due-input")).toBe("18/11/2026");
				expect(todayChip.getAttribute("aria-pressed")).toBe("true");
			}

			fireEvent.click(screen.getByRole("button", { name: "Một tuần" }));
			fireEvent.change(select, { target: { value: "2026-11-30" } });
			expect(value("assignment-due-input")).toBe("25/11/2026");
			expect(value("assignment-due-time-input")).toBe("21:00");
		} finally {
			vi.useRealTimers();
		}
	});

	it("cảnh báo học viên đang chờ xác nhận và gửi đúng targetScope ('class' vs 'selected')", async () => {
		const onClose = vi.fn();
		mockSubmit.run.mockResolvedValue({ kind: "refreshed" });
		const classWithInvited: ClassGroup = {
			...testClass,
			invitedStudentIds: ["st-invited-1"],
		};

		render(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={classWithInvited}
			/>,
		);

		expect(
			screen.getByText(
				"Còn 1 học viên đang chờ xác nhận — sẽ tự nhận bài khi kích hoạt trước hạn nộp.",
			),
		).toBeTruthy();

		// Chọn đủ toàn bộ học viên đang học -> targetScope = "class"
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		});

		await waitFor(() => {
			expect(mockSubmit.run).toHaveBeenCalledWith(
				expect.objectContaining({
					type: "assign-class-prompt",
					payload: expect.objectContaining({
						studentIds: ["st-1", "st-2"],
						targetScope: "class",
					}),
				}),
			);
		});

		// Bỏ tick 1 học viên -> banner đổi copy đúng thực tế và gửi targetScope = "selected"
		mockSubmit.run.mockClear();
		fireEvent.click(screen.getByRole("checkbox", { name: /Trần Thị B/ }));
		expect(
			screen.getByText(
				"Còn 1 học viên đang chờ xác nhận — đang giao chọn lọc nên sẽ không tự nhận bài khi kích hoạt.",
			),
		).toBeTruthy();
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		});

		await waitFor(() => {
			expect(mockSubmit.run).toHaveBeenCalledWith(
				expect.objectContaining({
					type: "assign-class-prompt",
					payload: expect.objectContaining({
						studentIds: ["st-1"],
						targetScope: "selected",
					}),
				}),
			);
		});
	});

	it("hiển thị checkbox học viên trực tiếp không sr-only/span che, tên truy cập sạch không dính avatar và Chọn tất cả 3 trạng thái (#982)", () => {
		const { rerender } = render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		const st1 = screen.getByRole("checkbox", {
			name: "Nguyễn Văn A",
		}) as HTMLInputElement;
		const st2 = screen.getByRole("checkbox", {
			name: "Trần Thị B",
		}) as HTMLInputElement;
		const selectAll = screen.getByRole("checkbox", {
			name: "Chọn tất cả",
		}) as HTMLInputElement;

		for (const cb of [selectAll, st1, st2]) {
			expect(cb.className).not.toContain("sr-only");
			const svgs = cb.parentElement?.querySelectorAll("svg") ?? [];
			expect(svgs.length).toBeGreaterThan(0);
			for (const svg of svgs) {
				expect(svg.getAttribute("aria-hidden")).toBe("true");
				expect(svg.getAttribute("class") ?? "").toContain(
					"pointer-events-none",
				);
			}
		}

		// Trạng thái ban đầu (chưa chọn đề): chọn tất cả, badge Cả lớp, footer Chưa chọn đề
		expect(selectAll.checked).toBe(true);
		expect(selectAll.indeterminate).toBe(false);
		expect(selectAll.getAttribute("aria-checked")).toBeNull();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Cả lớp",
		);
		expect(screen.getByText("(2/2)")).toBeTruthy();
		expect(screen.getByText("Chưa chọn đề")).toBeTruthy();

		// Chọn 1 đề sẵn sàng để kiểm chứng chính xác trạng thái Chưa chọn học viên & nút disabled
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		const submitBtn = screen.getByRole("button", {
			name: "Giao bài tập",
		}) as HTMLButtonElement;
		expect(screen.getByText("Giao cho 2 học viên")).toBeTruthy();
		expect(submitBtn.disabled).toBe(false);

		// Bỏ tick 1 học viên -> indeterminate + aria-checked="mixed" + Chọn lọc
		fireEvent.click(st2);
		expect(st2.checked).toBe(false);
		expect(selectAll.checked).toBe(false);
		expect(selectAll.indeterminate).toBe(true);
		expect(selectAll.getAttribute("aria-checked")).toBe("mixed");
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chọn lọc",
		);
		expect(screen.getByText("(1/2)")).toBeTruthy();
		expect(screen.getByText("Giao cho 1 học viên")).toBeTruthy();

		// Click "Chọn tất cả" từ trạng thái indeterminate -> chọn lại toàn bộ
		fireEvent.click(selectAll);
		expect(st2.checked).toBe(true);
		expect(selectAll.checked).toBe(true);
		expect(selectAll.indeterminate).toBe(false);
		expect(selectAll.getAttribute("aria-checked")).toBeNull();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Cả lớp",
		);
		expect(screen.getByText("(2/2)")).toBeTruthy();
		expect(screen.getByText("Giao cho 2 học viên")).toBeTruthy();

		// Click "Chọn tất cả" khi đang chọn hết -> bỏ chọn tất cả + không còn icon tick/minus
		fireEvent.click(selectAll);
		expect(st1.checked).toBe(false);
		expect(st2.checked).toBe(false);
		expect(selectAll.checked).toBe(false);
		expect(selectAll.indeterminate).toBe(false);
		expect(selectAll.getAttribute("aria-checked")).toBeNull();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chưa chọn",
		);
		expect(screen.getByText("(0/2)")).toBeTruthy();
		expect(screen.getByText("Chưa chọn học viên")).toBeTruthy();
		expect(submitBtn.disabled).toBe(true);
		for (const cb of [selectAll, st1, st2]) {
			expect(cb.parentElement?.querySelectorAll("svg").length ?? 0).toBe(0);
		}

		// Tick từng học viên trở lại -> indeterminate rồi checked toàn bộ
		fireEvent.click(st1);
		expect(screen.getByText("(1/2)")).toBeTruthy();
		expect(selectAll.indeterminate).toBe(true);
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Chọn lọc",
		);
		expect(submitBtn.disabled).toBe(false);

		fireEvent.click(st2);
		expect(screen.getByText("(2/2)")).toBeTruthy();
		expect(selectAll.checked).toBe(true);
		expect(selectAll.indeterminate).toBe(false);
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Cả lớp",
		);

		// Đóng rồi mở lại -> reset về chọn hết (2/2), badge Cả lớp, và Chưa chọn đề
		rerender(
			<AssignClassPromptModal
				open={false}
				onClose={vi.fn()}
				classGroup={testClass}
			/>,
		);
		rerender(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);
		expect(
			(
				screen.getByRole("checkbox", {
					name: "Chọn tất cả",
				}) as HTMLInputElement
			).checked,
		).toBe(true);
		expect(screen.getByText("(2/2)")).toBeTruthy();
		expect(screen.getByTestId("assign-students-scope-badge").textContent).toBe(
			"Cả lớp",
		);
		expect(screen.getByText("Chưa chọn đề")).toBeTruthy();
	});

	it("hides Band labels on prompt cards for communication classes while keeping them for IELTS classes", () => {
		const commClass: ClassGroup = {
			...testClass,
			type: "communication",
			level: "",
			skills: [],
		};
		const { rerender } = render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={commClass} />,
		);

		const commPromptBtn = screen.getByRole("button", {
			name: /Writing Task 2 — Opinion/,
		});
		expect(commPromptBtn.textContent).toContain("Bài 2 · 250 từ");
		expect(commPromptBtn.textContent).not.toContain("Band 7.0");

		rerender(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);
		const ieltsPromptBtn = screen.getByRole("button", {
			name: /Writing Task 2 — Opinion/,
		});
		expect(ieltsPromptBtn.textContent).toContain("Bài 2 · 250 từ · Band 7.0");
	});

	it("renders SpeakingWordBankCard in prompt preview and strips Answer key lines from visible preview & extra-note tag", () => {
		const prev = currentDataFixture;
		currentDataFixture = {
			...prev,
			assignmentPrompts: [
				...prev.assignmentPrompts,
				{
					id: "p-speaking-wb-modal",
					skill: "speaking",
					part: "part1",
					type: "hometown",
					task: "part1",
					genre: "hometown",
					title: "Speaking Part 1 — Word Bank Preview",
					band: "6.5",
					source: "",
					intro: "<p>Answer out loud in 30 seconds.</p>",
					prompt: "<p>Describe your hometown.</p>",
					questions: [],
					wordBank: ["born and raised in …", "bustling city center"],
					note: "<p>Answer key: Model response hidden from students.</p>",
					status: "ready",
					createdAt: "2026-09-18T11:00:00.000Z",
				},
			],
		};
		try {
			render(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);
			const btn = screen.getByRole("button", {
				name: /Speaking Part 1 — Word Bank Preview/,
			});
			fireEvent.click(btn);
			fireEvent.click(
				screen.getByRole("button", { name: /Xem trước phía học viên/ }),
			);

			expect(screen.getByTestId("speaking-word-bank").textContent).toContain(
				"born and raised in",
			);
			expect(screen.getByText("Answer out loud in 30 seconds.")).toBeTruthy();
			expect(screen.queryByText(/Model response hidden/)).toBeNull();
			expect(screen.queryByText("Có hướng dẫn thêm")).toBeNull();
		} finally {
			currentDataFixture = prev;
		}
	}, 20_000);

	it("bỏ toàn bộ hàng tag metadata bên dưới phần xem trước phía học viên nhưng giữ tag ở danh sách chọn đề", () => {
		const prev = currentDataFixture;
		currentDataFixture = {
			...prev,
			assignmentPrompts: [
				...prev.assignmentPrompts,
				{
					id: "p-speaking-no-tags",
					skill: "speaking",
					part: "part1",
					type: "hometown",
					task: "part1",
					genre: "hometown",
					title: "Lesson 1 Homework 5.1 — No Preview Tags",
					band: "6.5",
					source: "Communication English Level 1 – Lesson 1, Homework 5.1",
					intro: "<p>Answer the 6 questions.</p>",
					prompt: "<p>1. Can you introduce yourself?</p>",
					questions: [],
					wordBank: ["tell you a little bit about myself"],
					note: "<p>Send audio to teacher.</p>",
					status: "ready",
					createdAt: "2026-09-18T11:30:00.000Z",
				},
				{
					id: "p-hybrid-no-tags",
					skill: "grammar",
					part: "tenses",
					type: "",
					task: "tenses",
					genre: "",
					title: "Hybrid Grammar Essay — No Preview Tags",
					band: "6.5",
					source: "Cambridge Grammar",
					prompt: "",
					questions: [
						{
							stem: "She ____ to school every day.",
							opts: ["go", "goes"],
							answer: "B",
							alts: "",
						},
					],
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Discuss remote work.</p>",
					},
					note: "",
					status: "ready",
					createdAt: "2026-09-18T11:35:00.000Z",
				},
			],
		};
		try {
			render(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);
			const promptRowBtn = screen.getByRole("button", {
				name: /Lesson 1 Homework 5\.1 — No Preview Tags/,
			});
			// Teacher picker row still keeps metadata tags & source
			expect(promptRowBtn.textContent).toContain("Speaking");
			expect(promptRowBtn.textContent).toContain("Sẵn sàng");
			expect(promptRowBtn.textContent).toContain(
				"Communication English Level 1 – Lesson 1, Homework 5.1",
			);

			fireEvent.click(promptRowBtn);
			const noteInput = screen.getByLabelText(/Nhắn học viên/i);
			fireEvent.change(noteInput, {
				target: { value: "Nhớ nộp trước 20h" },
			});
			const previewTrigger = screen.getByRole("button", {
				name: /Xem trước phía học viên/,
			});
			fireEvent.click(previewTrigger);

			const previewCard = previewTrigger.parentElement;
			expect(previewCard).not.toBeNull();
			const text = previewCard?.textContent ?? "";
			expect(text).toContain("1. Can you introduce yourself?");
			expect(text).toContain("Send audio to teacher.");
			expect(text).not.toContain("Part 1 · Phỏng vấn");
			expect(text).not.toContain("Hometown");
			expect(text).not.toContain(
				"Communication English Level 1 – Lesson 1, Homework 5.1",
			);
			expect(text).not.toContain("Có hướng dẫn thêm");
			expect(text).not.toContain("Có lời nhắn");

			// Auto-graded + hybrid prompt: keeps auto-graded count header while omitting bottom tags
			const hybridBtn = screen.getByRole("button", {
				name: /Hybrid Grammar Essay — No Preview Tags/,
			});
			fireEvent.click(hybridBtn);
			const hybridPreviewTrigger = screen.getByRole("button", {
				name: /Xem trước phía học viên/,
			});
			fireEvent.click(hybridPreviewTrigger);
			const hybridCardText =
				hybridPreviewTrigger.parentElement?.textContent ?? "";
			expect(hybridCardText).toContain("to school every day.");
			expect(hybridCardText).toContain("Phần 2 · Writing (Task 2)");
			expect(hybridCardText).not.toContain("Chấm tự động");
			expect(hybridCardText).not.toContain("+ Writing");
			expect(hybridCardText).not.toContain("Chưa chọn dạng");
			expect(hybridCardText).not.toContain("Cambridge Grammar");
		} finally {
			currentDataFixture = prev;
		}
	}, 20_000);

	it("cho phép chọn nhiều đề xuyên suốt bộ lọc kỹ năng/tìm kiếm, xem chỉ đề đã chọn, bỏ chọn và lọc bỏ đề đã không còn sẵn sàng (#1219)", () => {
		const prev = currentDataFixture;
		try {
			const { rerender } = render(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);

			// Chọn đề Writing qua chip Writing
			fireEvent.click(screen.getByRole("button", { name: "Writing" }));
			fireEvent.click(
				screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
			);

			// Chuyển sang Reading -> hiển thị 1 ngoài bộ lọc & vẫn giữ lựa chọn trước đó
			fireEvent.click(screen.getByRole("button", { name: "Reading" }));
			expect(screen.getByText(/Đã chọn 1 đề/)).toBeTruthy();
			expect(screen.getByText(/1 ngoài bộ lọc/)).toBeTruthy();

			// Chọn thêm Reading -> Đã chọn 2 đề, CTA đổi sang Giao 2 bài tập
			fireEvent.click(
				screen.getByRole("button", { name: /Reading — True\/False/ }),
			);
			expect(screen.getByText(/Đã chọn 2 đề/)).toBeTruthy();
			expect(screen.getByText("Giao 2 đề cho 2 học viên")).toBeTruthy();
			expect(
				screen.getByRole("button", { name: "Giao 2 bài tập" }),
			).toBeTruthy();

			// Bật "Chỉ xem đã chọn" -> thấy đủ cả 2 đề từ 2 kỹ năng khác nhau
			const showSelectedBtn = screen.getByRole("button", {
				name: "Chỉ xem đã chọn",
			});
			fireEvent.click(showSelectedBtn);
			expect(showSelectedBtn.getAttribute("aria-pressed")).toBe("true");
			const promptListGroup = screen.getByRole("group", { name: "Chọn đề" });
			expect(
				within(promptListGroup).getByRole("button", {
					name: /Writing Task 2 — Opinion/,
				}),
			).toBeTruthy();
			expect(
				within(promptListGroup).getByRole("button", {
					name: /Reading — True\/False/,
				}),
			).toBeTruthy();

			// Refresh làm 1 đề biến mất khỏi danh sách ready -> tự prune khỏi selection
			currentDataFixture = {
				...prev,
				assignmentPrompts: prev.assignmentPrompts.filter(
					(p) => p.id !== "p-ready",
				),
			};
			rerender(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);
			expect(screen.getByText(/Đã chọn 1 đề/)).toBeTruthy();
			expect(screen.getByRole("button", { name: "Giao bài tập" })).toBeTruthy();

			// Bấm Bỏ chọn hết -> về Chưa chọn đề
			fireEvent.click(screen.getByRole("button", { name: "Bỏ chọn hết" }));
			expect(screen.getByText("Chưa chọn đề")).toBeTruthy();
		} finally {
			currentDataFixture = prev;
		}
	}, 20_000);

	it("hỗ trợ chuyển đề xem trước khi chọn >= 2 đề, giữ preview card cô lập và lùi về đề còn lại khi bỏ chọn (#1219)", () => {
		render(
			<AssignClassPromptModal open onClose={vi.fn()} classGroup={testClass} />,
		);

		fireEvent.click(
			screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
		);
		// Khi mới chọn 1 đề, chưa hiện bộ chọn đề xem trước
		expect(screen.queryByLabelText("Chọn đề để xem trước")).toBeNull();

		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		const switcher = screen.getByLabelText(
			"Chọn đề để xem trước",
		) as HTMLSelectElement;
		expect(switcher.value).toBe("p-reading");

		const previewTrigger = screen.getByRole("button", {
			name: /Xem trước phía học viên/,
		});
		expect(previewTrigger.parentElement?.contains(switcher)).toBe(false);

		fireEvent.change(switcher, { target: { value: "p-ready" } });
		expect(switcher.value).toBe("p-ready");
		fireEvent.click(previewTrigger);
		expect(
			screen.getByText(
				"Some people believe university education should be free.",
			),
		).toBeTruthy();

		// Bỏ chọn đề đang xem trước (p-ready) -> lùi về đề còn lại (p-reading)
		const promptListGroup = screen.getByRole("group", { name: "Chọn đề" });
		fireEvent.click(
			within(promptListGroup).getByRole("button", {
				name: /Writing Task 2 — Opinion/,
			}),
		);
		expect(screen.queryByLabelText("Chọn đề để xem trước")).toBeNull();
		expect(
			screen.getByRole("button", { name: /Xem trước phía học viên/ })
				.textContent,
		).toContain("Reading — True/False");
	});

	it("hiển thị cảnh báo giao lại cho 1 hoặc nhiều đề trùng và kiểm tra giới hạn 20 đề/lượt + 200 bài/lớp (#1219)", () => {
		const prev = currentDataFixture;
		const manyReadyPrompts: AssignmentPrompt[] = Array.from(
			{ length: 22 },
			(_, idx) => ({
				id: `p-cap-${idx + 1}`,
				skill: "writing",
				part: "task2",
				type: "opinion",
				task: "task2",
				genre: "opinion",
				title: `Cap Prompt ${String(idx + 1).padStart(2, "0")}`,
				band: "6.5",
				source: "",
				prompt: `Prompt ${idx + 1}`,
				questions: [],
				note: "",
				status: "ready",
				createdAt: `2026-09-18T10:${String(idx).padStart(2, "0")}:00.000Z`,
			}),
		);
		const seededAssignments: ClassAssignment[] = [
			...testAssignments,
			{
				id: "ca-existing-2",
				classId: "cl-1",
				promptId: "p-reading",
				title: "Reading — True/False",
				due: "2030-01-12",
				note: "",
				createdAt: "2026-09-11T10:00:00.000Z",
				targets: [{ studentId: "st-1", submittedAt: null }],
			},
		];
		try {
			currentDataFixture = {
				...prev,
				classAssignments: seededAssignments,
			};
			const { rerender } = render(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);

			// Chọn 1 đề đã giao + 1 đề mới -> cảnh báo nêu tên đề trùng
			fireEvent.click(
				screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
			);
			fireEvent.click(
				screen.getByRole("button", { name: /Grammar \+ Writing Homework/ }),
			);
			expect(
				screen.getByText(/Đề “Writing Task 2 — Opinion” đã giao lớp này/),
			).toBeTruthy();

			// Chọn thêm đề Reading cũng từng giao -> cảnh báo nhiều đề trùng
			fireEvent.click(
				screen.getByRole("button", { name: /Reading — True\/False/ }),
			);
			expect(
				screen.getByText(/2 đề đã chọn từng được giao lớp này/),
			).toBeTruthy();

			// Kiểm tra trần 20 đề/lượt: chọn 20 đề thì đề thứ 21 bị disable, nhưng đề đã chọn vẫn bỏ chọn được
			currentDataFixture = {
				...prev,
				assignmentPrompts: manyReadyPrompts,
			};
			rerender(
				<AssignClassPromptModal
					open={false}
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);
			rerender(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);

			for (let i = 1; i <= 20; i += 1) {
				const btn = screen.getByRole("button", {
					name: new RegExp(`Cap Prompt ${String(i).padStart(2, "0")}`),
				});
				fireEvent.click(btn);
			}
			expect(screen.getByText(/Đã chọn 20\/20 đề/)).toBeTruthy();
			const btn21 = screen.getByRole("button", {
				name: /Cap Prompt 21/,
			}) as HTMLButtonElement;
			const btn1 = screen.getByRole("button", {
				name: /Cap Prompt 01/,
			}) as HTMLButtonElement;
			expect(btn21.disabled).toBe(true);
			expect(btn1.disabled).toBe(false);

			// Bỏ chọn 1 đề -> đề 21 mở lại
			fireEvent.click(btn1);
			expect(btn21.disabled).toBe(false);

			// Kiểm tra giới hạn 200 bài/lớp: lớp đang có 199 bài -> chọn 2 đề phải bị chặn
			const almostFull: ClassAssignment[] = Array.from(
				{ length: 199 },
				(_, idx) => ({
					id: `ca-limit-${idx + 1}`,
					classId: "cl-1",
					promptId: "p-cap-1",
					title: `Limit ${idx + 1}`,
					due: "2030-01-10",
					note: "",
					createdAt: "2026-09-10T10:00:00.000Z",
					targets: [],
				}),
			);
			currentDataFixture = {
				...prev,
				assignmentPrompts: manyReadyPrompts,
				classAssignments: almostFull,
			};
			rerender(
				<AssignClassPromptModal
					open={false}
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);
			rerender(
				<AssignClassPromptModal
					open
					onClose={vi.fn()}
					classGroup={testClass}
				/>,
			);

			fireEvent.click(screen.getByRole("button", { name: /Cap Prompt 01/ }));
			fireEvent.click(screen.getByRole("button", { name: /Cap Prompt 02/ }));
			expect(screen.getByText("Vượt giới hạn bài tập của lớp")).toBeTruthy();
			expect(
				(
					screen.getByRole("button", {
						name: "Giao 2 bài tập",
					}) as HTMLButtonElement
				).disabled,
			).toBe(true);
		} finally {
			currentDataFixture = prev;
		}
	}, 20_000);

	it("gửi assign-class-prompts-bulk theo đúng thứ tự chọn, hỗ trợ committed -> reconcile, reset khi đổi classGroup.id và xoá error khi đổi đề (#1219)", async () => {
		const onClose = vi.fn();
		const onAssigned = vi.fn();
		mockSubmit.error = "Lỗi trước đó";
		mockSubmit.run.mockResolvedValueOnce({
			kind: "committed",
			ids: ["ca-bulk-1", "ca-bulk-2"],
			count: 2,
		});
		mockSubmit.reconcile.mockResolvedValueOnce(true);

		const { rerender } = render(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);

		// Chọn đề -> reset lỗi submit.error không bị khoá
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		expect(mockSubmit.reset).toHaveBeenCalled();

		fireEvent.click(
			screen.getByRole("button", { name: /Grammar \+ Writing Homework/ }),
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Giao 2 bài tập" }));
		});

		expect(mockSubmit.run).toHaveBeenCalledWith(
			expect.objectContaining({
				type: "assign-class-prompts-bulk",
				payload: expect.objectContaining({
					classId: "cl-1",
					promptIds: ["p-reading", "p-hybrid"],
					studentIds: ["st-1", "st-2"],
					targetScope: "class",
				}),
			}),
		);

		// Khi outcome là committed -> reconcile thành công vẫn phải toast bulk theo promptCount
		mockSubmit.notice = { kind: "committed" };
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: "Tải lại" }));
		});

		expect(mockToastSuccess).toHaveBeenCalledWith(
			"Đã giao 2 bài tập cho 2 học viên.",
		);
		expect(onAssigned).toHaveBeenCalledWith(
			expect.objectContaining({
				promptId: "p-reading",
				promptIds: ["p-reading", "p-hybrid"],
				promptCount: 2,
				studentCount: 2,
				assignedId: "ca-bulk-1",
				assignedIds: ["ca-bulk-1", "ca-bulk-2"],
			}),
		);
		expect(onClose).toHaveBeenCalledTimes(1);

		// Đổi classGroup.id trong khi open === true -> reset sạch lựa chọn
		mockSubmit.notice = undefined;
		mockSubmit.run.mockResolvedValueOnce({
			kind: "refreshed",
			ids: ["ca-bulk-3", "ca-bulk-4"],
			count: 2,
		});
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={testClass}
				onAssigned={onAssigned}
			/>,
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Reading — True\/False/ }),
		);
		expect(screen.getByText(/Đã chọn 1 đề/)).toBeTruthy();
		rerender(
			<AssignClassPromptModal
				open
				onClose={onClose}
				classGroup={{ ...testClass, id: "cl-2", name: "IELTS 8.0" }}
				onAssigned={onAssigned}
			/>,
		);
		expect(screen.queryByText(/Đã chọn/)).toBeNull();
		expect(screen.getByText("Chưa chọn đề")).toBeTruthy();
	});

	it("explains that a test paper stays hidden until the session and needs a later deadline", async () => {
		mockSubmit.run.mockResolvedValue({
			kind: "refreshed",
			id: "ca-new",
			examLock: { opensAt: "2030-11-30T12:30:00.000Z" },
		});
		render(
			<AssignClassPromptModal
				open
				onClose={vi.fn()}
				classGroup={testClass}
				sessions={[
					{ dateISO: "2030-11-28", label: "Buổi 2", examStartMs: null },
					{
						dateISO: "2030-11-30",
						label: "Buổi 3",
						examStartMs: Date.parse("2030-11-30T12:00:00.000Z"),
					},
				]}
				defaultSessionDate="2030-11-28"
			/>,
		);
		expect(screen.queryByTestId("assign-exam-lock-note")).toBeNull();
		fireEvent.change(
			screen.getByLabelText("Gắn với buổi học (không bắt buộc)"),
			{ target: { value: "2030-11-30" } },
		);
		expect(screen.getByTestId("assign-exam-lock-note").textContent).toContain(
			"tự mở lúc 19:00 30/11/2030",
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
		);

		// «Hôm nay» là trước giờ thi.
		fireEvent.click(screen.getByRole("button", { name: "Hôm nay" }));
		expect(
			screen.getByText(/Hạn nộp phải sau giờ bắt đầu buổi thi/),
		).toBeTruthy();
		const submit = screen.getByRole("button", {
			name: "Giao bài tập",
		}) as HTMLButtonElement;
		expect(submit.disabled).toBe(true);

		const date = screen.getByLabelText(/Ngày/);
		fireEvent.change(date, { target: { value: "01/12/2030" } });
		fireEvent.blur(date);
		fireEvent.click(submit);
		await waitFor(() =>
			expect(mockToastSuccess).toHaveBeenCalledWith(
				expect.stringContaining("Học viên sẽ thấy đề lúc 19:30 30/11/2030."),
			),
		);
	});

	it("warns when the server did not hold a paper the dialog expected to be held", async () => {
		mockSubmit.run.mockResolvedValue({
			kind: "refreshed",
			id: "ca-new",
			examLock: null,
		});
		render(
			<AssignClassPromptModal
				open
				onClose={vi.fn()}
				classGroup={testClass}
				sessions={[
					{
						dateISO: "2030-11-30",
						label: "Buổi 3",
						examStartMs: Date.parse("2030-11-30T12:00:00.000Z"),
					},
				]}
				defaultSessionDate="2030-11-30"
			/>,
		);
		fireEvent.click(
			screen.getByRole("button", { name: /Writing Task 2 — Opinion/ }),
		);
		const date = screen.getByLabelText(/Ngày/);
		fireEvent.change(date, { target: { value: "01/12/2030" } });
		fireEvent.blur(date);
		fireEvent.click(screen.getByRole("button", { name: "Giao bài tập" }));
		await waitFor(() =>
			expect(mockToastWarning).toHaveBeenCalledWith(
				expect.stringContaining("học viên đã thấy đề"),
			),
		);
		expect(mockToastSuccess).not.toHaveBeenCalled();
	});
});
