// @vitest-environment jsdom

import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
	PREVIEW_DRAFT_KEY,
	type PreviewDraft,
	savePreviewDraft,
} from "@/lib/assignment-preview-draft";
import type { AssignmentPrompt } from "@/lib/mock-data";

const navigate = vi.fn();
const back = vi.fn();
let mockSearch: { id?: string; classId?: string } = {};
let mockState: { previewFromBank?: boolean } = {};

vi.mock("@tanstack/react-router", () => ({
	createFileRoute: () => (options: Record<string, unknown>) => ({
		...options,
		useSearch: () => mockSearch,
	}),
	useNavigate: () => navigate,
	useRouter: () => ({ history: { back } }),
	useLocation: ({
		select,
	}: {
		select: (location: { state: typeof mockState }) => unknown;
	}) => select({ state: mockState }),
}));

const bankPromptFixture: AssignmentPrompt[] = [
	{
		id: "p-bank-1",
		skill: "reading",
		part: "p3",
		type: "features",
		task: "p3",
		genre: "features",
		title: "QC-282 Bank Features",
		band: "7.0",
		level: "IELTS Academic",
		source: "Cambridge 12",
		prompt: "",
		intro: "Questions 27–30 · Match each feature with the correct person.",
		passage: "The canal builders changed the landscape forever.",
		optionBank: ["Isambard Kingdom Brunel", "Charles Darwin"],
		questions: [
			{ stem: "27 The first boat", opts: null, answer: "A", alts: "" },
		],
		note: "",
		status: "ready",
		createdAt: "2026-09-28T00:00:00.000Z",
	},
];

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: {
			assignmentPrompts: bankPromptFixture,
			classes: [
				{ id: "c-ielts", type: "ielts" },
				{ id: "c-talk", type: "communication" },
			],
		},
	}),
}));

import { Route as PreviewAssignmentRouteDef } from "./preview";

const PreviewAssignmentRoute =
	(
		PreviewAssignmentRouteDef as unknown as {
			options?: { component?: React.ComponentType };
			component?: React.ComponentType;
		}
	).options?.component ??
	(PreviewAssignmentRouteDef as unknown as { component: React.ComponentType })
		.component;

const essayDraft: PreviewDraft = {
	task: "task2",
	genre: "discuss",
	title: "Preview Essay",
	band: "7.0",
	source: "Cambridge 10, Test 2",
	prompt: "Some people think that all university students…",
	note: "",
	status: "ready",
};

const readingDraft: PreviewDraft = {
	...essayDraft,
	skill: "reading",
	part: "p1",
	type: "note",
	prompt: "",
	passage: "Stepwells are underground reservoirs.",
	items: [
		{
			stem: "The tower is made of ____.",
			opts: null,
			answer: "SECRET_KEY",
			alts: "SECRET_ALT",
		},
	],
};

const html = () => document.body.innerHTML;

function openDraft(draft: PreviewDraft) {
	savePreviewDraft(draft);
	render(<PreviewAssignmentRoute />);
}

afterEach(() => {
	cleanup();
	sessionStorage.removeItem(PREVIEW_DRAFT_KEY);
	navigate.mockReset();
	back.mockReset();
	mockSearch = {};
	mockState = {};
});

describe("trang xem trước từ trang soạn đề", () => {
	it("hiện màn làm bài của học viên cho đề Writing, không lộ nguồn đề", () => {
		openDraft(essayDraft);
		const student = screen.getByTestId("student-preview-screen");
		expect(student.textContent).toContain("Preview Essay");
		expect(student.textContent).toContain("Some people think");
		expect(html()).not.toContain("Cambridge 10, Test 2");
		expect(screen.queryByRole("button", { name: "Chỉnh sửa" })).toBeNull();
	});

	it("đề tự chấm không để lộ đáp án trước khi nộp", () => {
		openDraft(readingDraft);
		expect(html()).toContain("Stepwells are underground reservoirs.");
		expect(screen.getByLabelText("Điền đáp án câu 1")).toBeTruthy();
		expect(html()).not.toContain("SECRET");
	});

	it("quay lại đúng đề đang sửa, hoặc trang tạo mới nếu đề chưa lưu", () => {
		openDraft({ ...essayDraft, promptId: "prompt-123" });
		fireEvent.click(screen.getByRole("button", { name: "Quay lại soạn đề" }));
		expect(navigate).toHaveBeenCalledWith({
			to: "/assignments/new",
			search: { promptId: "prompt-123" },
		});
		cleanup();

		openDraft(essayDraft);
		fireEvent.click(screen.getByRole("button", { name: "Quay lại soạn đề" }));
		expect(navigate).toHaveBeenLastCalledWith({
			to: "/assignments/new",
			search: undefined,
		});
	});

	it("báo trống khi không có bản nháp hoặc bản nháp hỏng", () => {
		render(<PreviewAssignmentRoute />);
		expect(html()).toContain("Chưa có bản nháp nào để xem trước.");
		cleanup();
		sessionStorage.setItem(PREVIEW_DRAFT_KEY, "{oops");
		render(<PreviewAssignmentRoute />);
		expect(html()).toContain("Chưa có bản nháp nào để xem trước.");
	});

	it("chỉ tải ảnh https hoặc ảnh thư viện, đúng dạng đề dùng ảnh", () => {
		openDraft({
			...readingDraft,
			type: "diagram",
			imageUrl: "https://example.com/diagram.png",
		});
		expect(html()).toContain('src="https://example.com/diagram.png"');
		cleanup();

		openDraft({
			...readingDraft,
			type: "diagram",
			imageUrl: "javascript:alert(1)",
		});
		expect(html()).not.toContain("javascript:alert(1)");
		cleanup();

		openDraft({
			...readingDraft,
			skill: "listening",
			part: "s1",
			type: "form",
			passage: "",
			imageUrl: "https://example.com/leftover.png",
		});
		expect(html()).not.toContain("leftover.png");
		cleanup();

		openDraft({
			...readingDraft,
			type: "tfng",
			imageUrl: "/public/library-images/hw-preview-1.webp",
		});
		expect(screen.getByTestId("reading-passage-illustration")).toBeTruthy();
	});
});

describe("trang xem trước từ ngân hàng bài tập", () => {
	it("hiện đề đã lưu, ưu tiên hơn bản nháp cũ trong trình duyệt", () => {
		mockSearch = { id: "p-bank-1" };
		openDraft(essayDraft);
		expect(html()).toContain("QC-282 Bank Features");
		expect(html()).toContain("Isambard Kingdom Brunel");
		expect(html()).not.toContain("Preview Essay");
		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
		expect(navigate).toHaveBeenCalledWith({
			to: "/assignments/new",
			search: { promptId: "p-bank-1" },
		});
	});

	it("mở từ danh sách thì lùi lịch sử để giữ bộ lọc", () => {
		mockSearch = { id: "p-bank-1" };
		mockState = { previewFromBank: true };
		render(<PreviewAssignmentRoute />);
		fireEvent.click(screen.getByRole("button", { name: "Quay lại danh sách" }));
		expect(back).toHaveBeenCalledTimes(1);
		expect(navigate).not.toHaveBeenCalled();
	});

	it("mở bằng link trực tiếp thì quay về danh sách đề", () => {
		mockSearch = { id: "p-bank-1" };
		render(<PreviewAssignmentRoute />);
		fireEvent.click(screen.getByRole("button", { name: "Quay lại danh sách" }));
		expect(navigate).toHaveBeenCalledWith({
			to: "/assignments",
			search: { view: "bank" },
		});
		expect(back).not.toHaveBeenCalled();
	});

	it("ẩn cấp độ khi lớp nhận bài là lớp giao tiếp", () => {
		const shown = () =>
			screen.getByTestId("student-preview-screen").textContent ?? "";
		mockSearch = { id: "p-bank-1", classId: "c-ielts" };
		render(<PreviewAssignmentRoute />);
		expect(shown()).toContain("IELTS Academic");
		cleanup();
		mockSearch = { id: "p-bank-1", classId: "c-talk" };
		render(<PreviewAssignmentRoute />);
		expect(shown()).not.toContain("IELTS Academic");
		cleanup();

		// Bản nháp đang soạn mang sẵn lớp sẽ nhận bài.
		mockSearch = {};
		openDraft({ ...readingDraft, level: "IELTS Academic", classId: "c-ielts" });
		expect(shown()).toContain("IELTS Academic");
		cleanup();
		openDraft({ ...readingDraft, level: "IELTS Academic", classId: "c-talk" });
		expect(shown()).not.toContain("IELTS Academic");
	});

	it("file nghe hỏng thì báo lỗi kèm nút thử lại như học viên", () => {
		openDraft({
			...readingDraft,
			skill: "listening",
			part: "s1",
			type: "form",
			passage: "",
			audioFileId: "temp-1",
		});
		fireEvent.error(screen.getByTestId("quiz-audio-player"));
		expect(screen.getByText("Không tải được file nghe.")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(screen.getByTestId("quiz-audio-player")).toBeTruthy();
	});

	it("báo không tìm thấy khi mã đề không tồn tại", () => {
		mockSearch = { id: "nope" };
		render(<PreviewAssignmentRoute />);
		expect(html()).toContain("Không tìm thấy đề này.");
		expect(html()).toContain("Quay lại danh sách");
	});
});
