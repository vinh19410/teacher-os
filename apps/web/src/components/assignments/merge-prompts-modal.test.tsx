// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AssignmentPrompt } from "@/lib/mock-data";
import { kernelQueryKey } from "@/lib/repos/kernel";

const bridge = vi.hoisted(() => ({
	dispatch: vi.fn(),
	refresh: vi.fn(),
	classScoped: false,
}));
vi.mock("@/lib/data-store", () => ({
	useData: () => ({ dispatch: bridge.dispatch, refresh: bridge.refresh }),
}));
vi.mock("@/lib/class-scope", () => ({
	useIsClassScoped: () => bridge.classScoped,
}));
vi.mock("sonner", () => ({
	toast: { success: vi.fn(), info: vi.fn(), error: vi.fn() },
}));

import { MergePromptsModal } from "./merge-prompts-modal";

const PASSAGE = `<p>${Array.from({ length: 80 }, (_, i) => `word${i}`).join(" ")}</p>`;

function makePrompt(overrides: Partial<AssignmentPrompt>): AssignmentPrompt {
	return {
		id: "ap",
		skill: "reading",
		part: "p1",
		type: "tfng",
		task: "p1",
		genre: "tfng",
		title: "Đề",
		band: "6.5",
		source: "Tự soạn",
		prompt: "",
		passage: PASSAGE,
		intro: "",
		questions: [],
		optionBank: [],
		note: "",
		status: "ready",
		writing: null,
		createdAt: "2027-01-01T00:00:00.000Z",
		...overrides,
	};
}
const rows = (count: number, answer: string, prefix: string) =>
	Array.from({ length: count }, (_, index) => ({
		stem: `${prefix} ${index + 1}`,
		opts: null,
		answer,
		alts: "",
	}));
const headings = makePrompt({
	id: "ap-headings",
	part: "p2",
	type: "headings",
	title: "Hire Me! (Matching Headings)",
	questions: rows(2, "i", "Paragraph"),
	optionBank: ["Một", "Hai", "Ba"],
});
const tfng = makePrompt({
	id: "ap-tfng",
	title: "Hire Me! (True/False/Not Given)",
	questions: rows(3, "TRUE", "Claim"),
});
const features = makePrompt({
	id: "ap-features",
	part: "p3",
	type: "features",
	title: "Hire Me! (Features)",
	questions: rows(2, "A", "Said"),
	optionBank: ["Ada", "Brunel"],
});

const onClose = vi.fn();
const onMerged = vi.fn();

function open({
	prompts = [headings, tfng],
	queryClient = new QueryClient(),
	...props
}: Partial<React.ComponentProps<typeof MergePromptsModal>> & {
	queryClient?: QueryClient;
} = {}) {
	render(
		<QueryClientProvider client={queryClient}>
			<MergePromptsModal
				prompt={headings}
				prompts={prompts}
				classes={[]}
				classCountOf={(id) => (id === "ap-tfng" ? 2 : 0)}
				onClose={onClose}
				onMerged={onMerged}
				{...props}
			/>
		</QueryClientProvider>,
	);
}
const createButton = () =>
	screen.getByRole<HTMLButtonElement>("button", { name: "Tạo bài gộp" });
const row = (name: RegExp) =>
	within(screen.getByRole("checkbox", { name }).closest("li") as HTMLElement);
const payloadOf = () => bridge.dispatch.mock.calls[0]?.[0].payload;

beforeEach(() => {
	bridge.classScoped = false;
	bridge.dispatch.mockResolvedValue({ kind: "refreshed", id: "ap-new" });
	bridge.refresh.mockResolvedValue(true);
});
afterEach(() => {
	cleanup();
	vi.clearAllMocks();
});

describe("MergePromptsModal", () => {
	it("preselects the only other exercise with this passage and creates one draft", async () => {
		open();
		expect(row(/Matching Headings/).getByText("Câu 1–2")).toBeTruthy();
		expect(row(/True\/False/).getByText("Câu 3–5")).toBeTruthy();
		expect(row(/True\/False/).getByText(/đã giao 2 lớp/)).toBeTruthy();
		expect(screen.getByLabelText<HTMLInputElement>("Tên bài gộp").value).toBe(
			"Hire Me!",
		);

		fireEvent.click(createButton());
		await waitFor(() => expect(onMerged).toHaveBeenCalledWith("ap-new"));
		expect(bridge.dispatch).toHaveBeenCalledTimes(1);
		expect(bridge.dispatch.mock.calls[0]?.[0].type).toBe(
			"create-assignment-prompt",
		);
		expect(payloadOf()).toMatchObject({ title: "Hire Me!", status: "draft" });
		expect(payloadOf().questions).toHaveLength(5);
		expect(payloadOf()).not.toHaveProperty("classId");
	});

	it("reorders the groups and keeps focus on the moved row", async () => {
		open();
		const up = screen.getByRole("button", {
			name: "Đưa Hire Me! (True/False/Not Given) lên",
		});
		up.focus();
		fireEvent.click(up);
		expect(row(/True\/False/).getByText("Câu 1–3")).toBeTruthy();
		expect(row(/Matching Headings/).getByText("Câu 4–5")).toBeTruthy();
		expect(document.activeElement?.getAttribute("aria-label")).toBe(
			"Đưa Hire Me! (True/False/Not Given) xuống",
		);
		fireEvent.click(createButton());
		await waitFor(() => expect(bridge.dispatch).toHaveBeenCalled());
		expect(payloadOf().questions[0].type).toBe("tfng");
	});

	it("explains why an exercise cannot be merged and never calls the server", () => {
		open({ prompts: [headings, features] });
		expect(screen.getByText(/hai ngân hàng lựa chọn khác nhau/)).toBeTruthy();
		expect(
			screen.getByRole<HTMLInputElement>("checkbox", { name: /Features/ })
				.disabled,
		).toBe(true);
		expect(createButton().disabled).toBe(true);
		fireEvent.click(createButton());
		expect(bridge.dispatch).not.toHaveBeenCalled();
	});

	it("does not preselect an earlier merge of the same exercise", () => {
		open({
			prompts: [
				headings,
				makePrompt({
					id: "ap-merged",
					title: "Hire Me!",
					questions: [
						...rows(2, "i", "Paragraph").map((item) => ({
							...item,
							type: "headings",
						})),
						...rows(3, "TRUE", "Claim"),
					],
					part: "reading_other",
					optionBank: headings.optionBank,
				}),
			],
		});
		expect(createButton().disabled).toBe(true);
	});

	it("lets the teacher pick the passage when they differ by a few words", async () => {
		const labelled = {
			...headings,
			passage: PASSAGE.replace("word40", "B word40"),
		};
		open({ prompt: labelled, prompts: [labelled, tfng] });
		fireEvent.click(screen.getByRole("checkbox", { name: /True\/False/ }));
		const select = screen.getByLabelText<HTMLSelectElement>("Dùng bài đọc của");
		expect(select.value).toBe("ap-headings");
		expect(screen.getByText(/bản này có thêm “B”/)).toBeTruthy();
		fireEvent.change(select, { target: { value: "ap-tfng" } });
		fireEvent.click(createButton());
		await waitFor(() => expect(bridge.dispatch).toHaveBeenCalled());
		expect(payloadOf().passage).toBe(PASSAGE);
	});

	it("offers the passage choice when only the paragraph order differs", () => {
		const words = (from: number) =>
			Array.from({ length: 100 }, (_, i) => `w${from + i}`).join(" ");
		const passage = (order: number[]) =>
			order.map((from) => `<p>${words(from)}</p>`).join("");
		const a = { ...headings, passage: passage([0, 100, 200]) };
		const b = { ...tfng, passage: passage([100, 0, 200]) };
		open({ prompt: a, prompts: [a, b] });
		fireEvent.click(screen.getByRole("checkbox", { name: /True\/False/ }));
		expect(screen.getByLabelText("Dùng bài đọc của")).toBeTruthy();
		expect(screen.getByText(/các đoạn xếp khác thứ tự/)).toBeTruthy();
	});

	it("shows the merged paper the way students see it", () => {
		open();
		fireEvent.click(screen.getByRole("button", { name: "Xem trước bài gộp" }));
		const preview = within(
			screen.getByRole("region", { name: "Xem trước bài gộp" }),
		);
		expect(preview.getByText("Questions 1–2")).toBeTruthy();
		expect(preview.getByText("Questions 3–5")).toBeTruthy();
	});

	it("says what to do when no other exercise uses the passage", () => {
		open({ prompts: [headings] });
		expect(screen.getByText(/Chưa có bài Reading nào khác/)).toBeTruthy();
		expect(createButton().disabled).toBe(true);
	});

	it("keeps private content inside its class", async () => {
		bridge.classScoped = true;
		const own = (classId: string) => ({
			ownership: {
				classId,
				shared: false,
				isMine: true,
				canEdit: true,
				ownerName: null,
			},
		});
		const classes = [{ id: "cls-a" }, { id: "cls-b" }];
		const a = { ...headings, ...own("cls-a") };
		const b = { ...tfng, ...own("cls-b") };
		open({
			prompt: a,
			prompts: [a, b],
			classes,
			currentClassId: "cls-a",
		});
		expect(screen.getByText(/chỉ mình bạn thấy/)).toBeTruthy();
		fireEvent.click(createButton());
		await waitFor(() => expect(bridge.dispatch).toHaveBeenCalled());
		expect(payloadOf().classId).toBeUndefined();
	});
});

describe("MergePromptsModal — unclear results", () => {
	it("stays open with the reason after a refusal", async () => {
		bridge.dispatch.mockResolvedValue({
			kind: "definite-failure",
			status: 500,
			error: new Error("x"),
		});
		open();
		fireEvent.click(createButton());
		expect(await screen.findByText(/Không lưu được/)).toBeTruthy();
		expect(createButton().disabled).toBe(false);
		expect(onMerged).not.toHaveBeenCalled();
	});

	it("does not allow a second create until the data is reloaded", async () => {
		bridge.dispatch.mockResolvedValue({ kind: "committed", id: "ap-new" });
		open();
		fireEvent.click(createButton());
		const reload = await screen.findByRole("button", { name: "Tải lại" });
		expect(createButton().disabled).toBe(true);
		fireEvent.click(reload);
		await waitFor(() => expect(onMerged).toHaveBeenCalledWith("ap-new"));
		expect(bridge.dispatch).toHaveBeenCalledTimes(1);
	});

	it("looks for the merged exercise when the answer was lost", async () => {
		const queryClient = new QueryClient();
		bridge.dispatch.mockResolvedValue({
			kind: "outcome-unknown",
			error: new Error("x"),
		});
		open({ queryClient });
		fireEvent.click(createButton());
		const reload = await screen.findByRole("button", {
			name: "Tải lại & kiểm tra",
		});
		expect(createButton().disabled).toBe(true);
		// Sửa form lúc này sẽ làm lần kiểm tra không nhận ra bài đã lưu.
		expect(
			screen.getByLabelText<HTMLInputElement>("Tên bài gộp").disabled,
		).toBe(true);
		expect(
			screen.getByRole<HTMLInputElement>("checkbox", { name: /True\/False/ })
				.disabled,
		).toBe(true);

		queryClient.setQueryData(kernelQueryKey, {
			assignmentPrompts: [headings, tfng],
		});
		fireEvent.click(reload);
		expect(await screen.findByText(/chưa có trong ngân hàng/)).toBeTruthy();
		expect(createButton().disabled).toBe(false);

		fireEvent.click(createButton());
		const again = await screen.findByRole("button", {
			name: "Tải lại & kiểm tra",
		});
		const { title, intro } = bridge.dispatch.mock.calls[1]?.[0].payload ?? {};
		queryClient.setQueryData(kernelQueryKey, {
			assignmentPrompts: [headings, tfng, { id: "ap-late", title, intro }],
		});
		fireEvent.click(again);
		await waitFor(() => expect(onMerged).toHaveBeenCalledWith("ap-late"));
	});
});
