// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	ASSIGNMENT_PROMPT_ERROR_CODES,
	type AssignmentPromptUsage,
	PRIVATE_PROMPTS_CODE,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { HttpError } from "@/lib/kernel-load-state";
import type { AssignmentPrompt } from "@/lib/mock-data";

const mockDispatch = vi.fn();
const mockRefresh = vi.fn();
const mockFetchUsage = vi.fn();
const mockToastSuccess = vi.hoisted(() => vi.fn());

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		dispatch: mockDispatch,
		refresh: mockRefresh,
	}),
}));

vi.mock("sonner", () => ({
	toast: {
		success: mockToastSuccess,
		info: vi.fn(),
		error: vi.fn(),
	},
}));

vi.mock("@tanstack/react-router", () => ({
	Link: ({ to, children }: { to: string; children: ReactNode }) => (
		<a href={to}>{children}</a>
	),
}));

vi.mock("@/lib/repos/prompt-usage", () => ({
	promptUsageQueryOptions: (promptId: string) => ({
		queryKey: ["assignment-prompt-usage", promptId],
		queryFn: () => mockFetchUsage(promptId),
		staleTime: 0,
		gcTime: 0,
		retry: false,
	}),
}));

import { kernelQueryKey } from "@/lib/repos/kernel";
import { DeleteDraftPromptModal } from "./delete-draft-prompt-modal";

const NO_USAGE: AssignmentPromptUsage = {
	classAssignments: [],
	tests: [],
	studyPacks: [],
};

let queryClient: QueryClient;

beforeEach(() => {
	queryClient = new QueryClient();
	mockFetchUsage.mockResolvedValue(NO_USAGE);
});

afterEach(() => {
	cleanup();
	mockFetchUsage.mockReset();
	mockToastSuccess.mockReset();
	mockDispatch.mockReset();
	mockRefresh.mockReset();
});

const draftPrompt: AssignmentPrompt = {
	id: "ap-draft-1",
	skill: "writing",
	part: "task2",
	type: "discuss",
	task: "task2",
	genre: "discuss",
	title: "Draft Essay",
	band: "6.5",
	source: "Tự soạn",
	prompt: "<p>Prompt</p>",
	note: "",
	status: "draft",
	createdAt: "2026-11-20T10:00:00.000Z",
};

function renderModal(prompts: AssignmentPrompt[] = [], prompt = draftPrompt) {
	const onClose = vi.fn();
	const onDeleted = vi.fn();
	render(
		<QueryClientProvider client={queryClient}>
			<DeleteDraftPromptModal
				prompt={prompt}
				prompts={prompts}
				onClose={onClose}
				onDeleted={onDeleted}
			/>
		</QueryClientProvider>,
	);
	return { onClose, onDeleted };
}

async function findEnabledButton(name: string): Promise<HTMLButtonElement> {
	const button = (await screen.findByRole("button", {
		name,
	})) as HTMLButtonElement;
	await waitFor(() => expect(button.disabled).toBe(false));
	return button;
}

describe("DeleteDraftPromptModal", () => {
	test("dispatches delete-assignment-prompt and calls onDeleted on refreshed", async () => {
		mockDispatch.mockResolvedValue({ kind: "refreshed", id: "ap-draft-1" });
		const { onDeleted } = renderModal();

		expect(screen.getByRole("dialog", { name: "Xóa bản nháp?" })).toBeTruthy();
		fireEvent.click(await findEnabledButton("Xóa bản nháp"));

		await waitFor(() => {
			expect(mockDispatch).toHaveBeenCalledWith({
				type: "delete-assignment-prompt",
				promptId: "ap-draft-1",
			});
		});
		expect(onDeleted).toHaveBeenCalledWith("ap-draft-1");
	});

	test("shows alert error and keeps modal open on 409 definite-failure", async () => {
		mockDispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "conflict", {
				code: ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED,
			}),
			reason: "DELETE_REFERENCED",
		});
		mockRefresh.mockResolvedValue(true);
		const { onDeleted } = renderModal();

		fireEvent.click(await findEnabledButton("Xóa bản nháp"));
		await waitFor(() => {
			expect(screen.getByRole("alert").textContent).toContain(
				"Bản nháp đang được dùng trong lớp học",
			);
		});
		expect(mockRefresh).toHaveBeenCalledTimes(1);
		expect(onDeleted).not.toHaveBeenCalled();
	});

	test("surfaces KernelSubmitNotice and blocks repeat delete on outcome-unknown", async () => {
		mockDispatch.mockResolvedValue({ kind: "outcome-unknown" });
		mockRefresh.mockResolvedValue(true);
		const { onDeleted } = renderModal();

		const deleteBtn = await findEnabledButton("Xóa bản nháp");
		fireEvent.click(deleteBtn);

		await waitFor(() => {
			expect(deleteBtn.disabled).toBe(true);
		});
		expect(onDeleted).not.toHaveBeenCalled();
		const reconcileBtn = screen.getByRole("button", {
			name: /Tải lại & kiểm tra/i,
		});
		fireEvent.click(reconcileBtn);
		await waitFor(() => {
			expect(onDeleted).toHaveBeenCalledWith("ap-draft-1");
		});
	});
});

describe("DeleteDraftPromptModal — bản nháp đang được dùng", () => {
	const ready = (
		id: string,
		title: string,
		overrides: Partial<AssignmentPrompt> = {},
	): AssignmentPrompt => ({
		...draftPrompt,
		id,
		title,
		status: "ready",
		...overrides,
	});
	const essayA = ready("ap-a", "Essay A");
	const essayB = ready("ap-b", "Essay B");
	const bank = [
		draftPrompt,
		essayA,
		essayB,
		ready("ap-c", "Essay C"),
		ready("ap-d", "Essay D"),
		ready("ap-draft", "Bản nháp khác", { status: "draft" }),
		ready("ap-reading", "Reading", { skill: "reading" }),
		ready("ap-task1", "Task 1", { part: "task1" }),
		ready("ap-hybrid", "Đề kèm Writing", {
			writing: { part: "task2", type: "opinion", prompt: "<p>W</p>" },
		}),
	];
	const classUsage = (
		overrides: Partial<AssignmentPromptUsage["classAssignments"][number]> = {},
	): AssignmentPromptUsage["classAssignments"][number] => ({
		id: "ca-1",
		classId: "cls-1",
		className: "IELTS A",
		sessionDate: "2026-12-18",
		due: "2026-12-20",
		studyPackTitle: null,
		locked: false,
		inProgressCount: 0,
		...overrides,
	});
	const usedInClass: AssignmentPromptUsage = {
		...NO_USAGE,
		classAssignments: [classUsage()],
	};
	const select = () => screen.getByLabelText("Thay bằng") as HTMLSelectElement;
	const optionTitles = () =>
		Array.from(select().options, (option) => option.text);

	test("liệt kê nơi dùng, chỉ gợi ý bài hợp lệ, thay thế rồi xóa bản nháp", async () => {
		mockFetchUsage.mockResolvedValue({
			classAssignments: [classUsage()],
			tests: [
				{ id: "atp-1", title: "Full test", part: "task2", locked: false },
			],
			studyPacks: [{ id: "spi-1", title: "Lộ trình", dayIndex: 3 }],
		} satisfies AssignmentPromptUsage);
		mockDispatch.mockResolvedValue({
			kind: "refreshed",
			id: draftPrompt.id,
			updated: 3,
			skipped: 0,
			deleted: 1,
		});
		const { onDeleted } = renderModal(bank);

		const list = await screen.findByRole("list", {
			name: "Nơi đang dùng bản nháp",
		});
		expect(list.textContent).toContain("Lớp IELTS A");
		expect(list.textContent).toContain("Full test");
		expect(list.textContent).toContain("Lộ trình");
		expect(screen.queryByRole("button", { name: "Xóa bản nháp" })).toBeNull();
		expect(optionTitles()).toEqual([
			"Chọn bài thay thế",
			"Essay A",
			"Essay B",
			"Essay C",
			"Essay D",
		]);
		const confirm = screen.getByRole("button", {
			name: "Thay thế và xóa",
		}) as HTMLButtonElement;
		expect(confirm.disabled).toBe(true);

		fireEvent.change(select(), { target: { value: "ap-a" } });
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("ap-draft-1"));
		expect(mockDispatch).toHaveBeenCalledWith({
			type: "replace-assignment-prompt",
			promptId: "ap-draft-1",
			payload: { replacementId: "ap-a", confirmedInProgressCount: 0 },
		});
	});

	test("phần của bộ đề Other nhận bài khác phần thi và đề kèm Writing", async () => {
		mockFetchUsage.mockResolvedValue({
			...NO_USAGE,
			tests: [{ id: "atp-1", title: "Bộ tự do", part: "o3", locked: false }],
		} satisfies AssignmentPromptUsage);
		renderModal(bank);
		const list = await screen.findByRole("list", {
			name: "Nơi đang dùng bản nháp",
		});
		expect(list.textContent).toContain("Bộ tự do");
		expect(list.textContent).not.toContain("o3");
		expect(optionTitles()).toContain("Task 1");
		expect(optionTitles()).toContain("Đề kèm Writing");
		expect(optionTitles()).not.toContain("Reading");
	});

	test("không giữ lựa chọn đã bị ô tìm kiếm lọc mất", async () => {
		mockFetchUsage.mockResolvedValue(usedInClass);
		renderModal(bank);
		await screen.findByLabelText("Thay bằng");
		fireEvent.change(select(), { target: { value: "ap-a" } });
		await findEnabledButton("Thay thế và xóa");
		expect(screen.getByText(/Bài sẽ dùng/).textContent).toContain("Essay A");

		fireEvent.change(screen.getByLabelText("Tìm bài tập"), {
			target: { value: "essay b" },
		});
		expect(select().value).toBe("");
		expect(screen.queryByText(/Bài sẽ dùng/)).toBeNull();
		const confirm = screen.getByRole("button", {
			name: "Thay thế và xóa",
		}) as HTMLButtonElement;
		expect(confirm.disabled).toBe(true);
	});

	test("cảnh báo bản làm dở, giữ nơi đã nộp và báo bản nháp còn lại", async () => {
		mockFetchUsage.mockResolvedValue({
			...NO_USAGE,
			classAssignments: [
				classUsage({ inProgressCount: 2 }),
				classUsage({
					id: "ca-2",
					className: "IELTS B",
					locked: true,
					inProgressCount: 5,
				}),
			],
		});
		mockDispatch.mockResolvedValue({
			kind: "refreshed",
			id: draftPrompt.id,
			updated: 1,
			skipped: 1,
			deleted: 0,
			deletedDraftCount: 2,
		});
		const { onClose, onDeleted } = renderModal(bank);

		expect((await screen.findByRole("note")).textContent).toContain(
			"2 bản làm dở",
		);
		expect(screen.getByText("Đã có bài nộp, giữ bài cũ")).toBeTruthy();
		fireEvent.change(select(), { target: { value: "ap-b" } });
		fireEvent.click(await findEnabledButton("Thay thế ở 1 nơi"));

		await waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(mockDispatch.mock.calls[0]?.[0].payload).toEqual({
			replacementId: "ap-b",
			confirmedInProgressCount: 2,
		});
		expect(onDeleted).not.toHaveBeenCalled();
		expect(mockToastSuccess).toHaveBeenCalledWith(
			"Đã thay bài ở 1 nơi. Bản nháp được giữ vì còn 1 nơi đã có bài làm. 2 bản làm dở đã bị xóa.",
		);
	});

	test("chỉ giải thích khi nơi nào cũng đã có bài làm", async () => {
		mockFetchUsage.mockResolvedValue({
			...NO_USAGE,
			classAssignments: [classUsage({ locked: true })],
		});
		renderModal(bank);
		await screen.findByText(/1 nơi đã có bài làm của học viên/);
		expect(screen.queryByLabelText("Thay bằng")).toBeNull();
		expect(screen.queryByRole("button", { name: /Thay thế|Xóa/ })).toBeNull();
	});

	test("dẫn tới trang tạo bài khi ngân hàng chưa có bài phù hợp", async () => {
		mockFetchUsage.mockResolvedValue(usedInClass);
		renderModal([draftPrompt]);
		await screen.findByText(/Chưa có bài Sẵn sàng/);
		expect(
			screen
				.getByRole("link", { name: "Tạo bài tập mới" })
				.getAttribute("href"),
		).toBe("/assignments/new");
	});

	test("không gợi ý đề matching thiếu ngân hàng lựa chọn", async () => {
		mockFetchUsage.mockResolvedValue(usedInClass);
		const headings = {
			skill: "reading",
			part: "p1",
			type: "headings",
			questions: [{ stem: "Đoạn A", opts: null, answer: "ii", alts: "" }],
		} satisfies Partial<AssignmentPrompt>;
		const draft = { ...draftPrompt, ...headings };
		renderModal(
			[
				ready("ap-no-bank", "Thiếu ngân hàng", headings),
				ready("ap-bank", "Đủ ngân hàng", {
					...headings,
					optionBank: ["Early growth", "A new harbour"],
				}),
			],
			draft,
		);
		await screen.findByLabelText("Thay bằng");
		expect(optionTitles()).toEqual(["Chọn bài thay thế", "Đủ ngân hàng"]);
	});

	test("có thêm học viên bắt đầu làm bài thì hiện số mới và cho xác nhận lại", async () => {
		mockFetchUsage.mockResolvedValueOnce(usedInClass).mockResolvedValue({
			...NO_USAGE,
			classAssignments: [classUsage({ inProgressCount: 1 })],
		});
		mockDispatch
			.mockResolvedValueOnce({
				kind: "definite-failure",
				status: 409,
				error: new HttpError(409, "conflict", {
					code: ASSIGNMENT_PROMPT_ERROR_CODES.REPLACEMENT_IN_PROGRESS,
				}),
			})
			.mockResolvedValue({ kind: "refreshed", updated: 1, deleted: 1 });
		const { onDeleted } = renderModal(bank);
		await screen.findByLabelText("Thay bằng");
		fireEvent.change(select(), { target: { value: "ap-a" } });
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		expect((await screen.findByRole("note")).textContent).toContain(
			"1 bản làm dở",
		);
		expect(screen.getByRole("alert").textContent).toContain(
			"Vừa có thêm học viên bắt đầu làm bài",
		);
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		await waitFor(() => expect(onDeleted).toHaveBeenCalled());
		expect(mockDispatch.mock.calls[1]?.[0].payload).toEqual({
			replacementId: "ap-a",
			confirmedInProgressCount: 1,
		});
	});

	test("bài thay thế bị máy chủ từ chối thì hiện đúng lý do máy chủ nêu", async () => {
		mockFetchUsage.mockResolvedValue(usedInClass);
		mockDispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "conflict", {
				code: PRIVATE_PROMPTS_CODE,
				privatePrompts: {
					error: "Hãy chia sẻ các đề đó trước.",
					code: PRIVATE_PROMPTS_CODE,
					privatePrompts: [{ id: "ap-a", title: "Bài A" }],
				},
			}),
		});
		const { onDeleted } = renderModal(bank);
		await screen.findByLabelText("Thay bằng");
		fireEvent.change(select(), { target: { value: "ap-a" } });
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		expect((await screen.findByRole("alert")).textContent).toBe(
			"Hãy chia sẻ các đề đó trước. Đề cần chia sẻ: “Bài A”.",
		);
		expect(onDeleted).not.toHaveBeenCalled();
	});

	test("đã ghi nhưng chưa tải lại được thì sau khi tải vẫn báo đúng kết quả thay một phần", async () => {
		mockFetchUsage.mockResolvedValue({
			...NO_USAGE,
			classAssignments: [
				classUsage(),
				classUsage({ id: "ca-2", locked: true }),
			],
		});
		mockDispatch.mockResolvedValue({
			kind: "committed",
			updated: 1,
			skipped: 1,
			deleted: 0,
		});
		mockRefresh.mockResolvedValue(true);
		const { onClose, onDeleted } = renderModal(bank);
		await screen.findByLabelText("Thay bằng");
		fireEvent.change(select(), { target: { value: "ap-a" } });
		fireEvent.click(await findEnabledButton("Thay thế ở 1 nơi"));
		fireEvent.click(await findEnabledButton("Tải lại"));
		await waitFor(() => expect(onClose).toHaveBeenCalled());
		expect(onDeleted).not.toHaveBeenCalled();
		expect(mockToastSuccess).toHaveBeenCalledWith(
			"Đã thay bài ở 1 nơi. Bản nháp được giữ vì còn 1 nơi đã có bài làm.",
		);
	});

	test("bản nháp vừa được dùng ở nơi khác thì chuyển sang thay thế", async () => {
		mockFetchUsage
			.mockResolvedValueOnce(NO_USAGE)
			.mockResolvedValue(usedInClass);
		mockRefresh.mockResolvedValue(true);
		mockDispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
			error: new HttpError(409, "conflict", {
				code: ASSIGNMENT_PROMPT_ERROR_CODES.DELETE_REFERENCED,
			}),
		});
		renderModal(bank);
		fireEvent.click(await findEnabledButton("Xóa bản nháp"));
		await screen.findByLabelText("Thay bằng");
		expect(screen.queryByRole("alert")).toBeNull();
	});

	test("không tải được nơi đang dùng thì vẫn xóa được, không khẳng định bài chưa giao", async () => {
		mockFetchUsage.mockRejectedValue(new HttpError(500, "boom"));
		renderModal(bank);
		await findEnabledButton("Xóa bản nháp");
		expect(screen.queryByText(/chưa giao cho lớp nào/)).toBeNull();
	});

	test("sau kết quả không rõ, đọc dữ liệu mới để biết bản nháp còn hay mất", async () => {
		mockFetchUsage.mockResolvedValue(usedInClass);
		mockDispatch.mockResolvedValue({ kind: "outcome-unknown" });
		const setBank = (ids: string[]) =>
			queryClient.setQueryData(kernelQueryKey, {
				assignmentPrompts: ids.map((id) => ({ id })),
			});
		mockRefresh.mockImplementation(async () => {
			setBank([draftPrompt.id, "ap-a"]);
			return true;
		});
		const { onDeleted } = renderModal(bank);
		await screen.findByLabelText("Thay bằng");
		fireEvent.change(select(), { target: { value: "ap-a" } });
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		fireEvent.click(await findEnabledButton("Tải lại & kiểm tra"));
		await screen.findByText(/Bản nháp vẫn còn/);
		expect(onDeleted).not.toHaveBeenCalled();

		mockRefresh.mockImplementation(async () => {
			setBank(["ap-a"]);
			return true;
		});
		fireEvent.click(await findEnabledButton("Thay thế và xóa"));
		fireEvent.click(await findEnabledButton("Tải lại & kiểm tra"));
		await waitFor(() => expect(onDeleted).toHaveBeenCalledWith("ap-draft-1"));
	});
});
