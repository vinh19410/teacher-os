// @vitest-environment jsdom

import { assignmentPromptUpdateSchema } from "@teacher-os/api/contracts";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const submitFixture = {
	saving: false,
	error: undefined as string | undefined,
	notice: undefined as { kind: "unknown" } | undefined,
	submitBlocked: false,
	run: vi.fn(),
	reconcile: vi.fn(),
	reset: vi.fn(),
};

const uploadAudioMock = vi.fn();
vi.mock("@tanstack/react-router", () => ({
	useNavigate: () => vi.fn(),
}));
vi.mock("@/lib/use-kernel-form-submit", () => ({
	useKernelFormSubmit: () => submitFixture,
}));
vi.mock("@/lib/repos/assignment-audio", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/assignment-audio")>();
	return {
		...actual,
		uploadAssignmentAudio: (...args: unknown[]) => uploadAudioMock(...args),
	};
});

afterEach(() => {
	cleanup();
	submitFixture.run.mockReset();
	uploadAudioMock.mockReset();
	submitFixture.reconcile.mockReset();
	submitFixture.notice = undefined;
	promptCopies.length = 0;
});

const questions = (count: number) =>
	Array.from({ length: count }, (_, index) => ({
		stem: `Q${index + 1}`,
		answer: "TRUE",
		opts: null,
		alts: "",
	}));

const promptP1 = {
	id: "prompt-p1",
	skill: "reading",
	part: "p1",
	type: "tfng",
	task: "p1",
	genre: "tfng",
	title: "Passage 1 — Stepwells",
	band: "7.0",
	source: "Cambridge 18",
	prompt: "",
	passage: "Text…",
	questions: questions(13),
	status: "ready",
	createdAt: "2026-09-27T00:00:00Z",
};

// A real-world passage 2 with 12 questions after a 13-question passage 1,
// and a 14-question passage 3: the outline must number 1–13 / 14–25 / 26–39,
// not the static preset 1 / 14 / 27.
const promptP2 = {
	...promptP1,
	id: "prompt-p2",
	part: "p2",
	task: "p2",
	title: "Passage 2 — Glass",
	questions: questions(12),
};
const promptP3 = {
	...promptP1,
	id: "prompt-p3",
	part: "p3",
	task: "p3",
	title: "Passage 3 — Memory",
	questions: questions(14),
};
const promptEdit = {
	...promptP1,
	id: "prompt-edit",
	questions: questions(2).map((q, index) =>
		index === 0 ? { ...q, explanation: "<p>Giải thích gốc câu 1</p>" } : q,
	),
};
const promptL1 = {
	...promptP1,
	id: "prompt-l1",
	skill: "listening",
	part: "s1",
	task: "s1",
	type: "form",
	genre: "form",
	title: "Section 1 — Booking",
	passage: "",
	audioName: "sec1.mp3",
	audioUrl: "",
	hasAudio: true,
	questions: questions(2),
};

/** Bản sao mà máy chủ tạo khi gắn đề riêng của đồng nghiệp. */
const promptCopies: Array<typeof promptP1> = [];

vi.mock("@/lib/data-store", () => ({
	useData: () => ({
		data: {
			assignmentPrompts: [
				promptP1,
				promptP2,
				promptP3,
				promptEdit,
				promptL1,
				...promptCopies,
			],
			assignmentTests: [
				{
					id: "at-x",
					title: "Bộ đề khác",
					description: null,
					skill: "reading",
					timeLimitSeconds: 3600,
					collection: "Cambridge IELTS 18",
					testGroup: "TEST 5",
					status: "ready",
					parts: [],
				},
			],
		},
	}),
}));

import type { KernelAssignmentTestRow } from "@teacher-os/api/contracts";
import { TestBuilderShell } from "./test-builder-shell";

const editTest: KernelAssignmentTestRow = {
	id: "at-1",
	title: "IELTS Reading Mock 01",
	description: null,
	skill: "reading",
	timeLimitSeconds: 3600,
	collection: "Cambridge IELTS 18",
	testGroup: "TEST 5",
	status: "draft",
	parts: [
		{
			testId: "at-1",
			promptId: "prompt-p1",
			part: "p1",
			position: 0,
			qStartOverride: null,
		},
	],
};

describe("TestBuilderShell (phase-03 Tasks 3.3/3.4/3.5)", () => {
	it("create mode: outline 0/3 parts, 3 slot từ preset reading, header form + datalist", () => {
		const html = renderToStaticMarkup(<TestBuilderShell mode="create" />);
		// Outline trái theo mẫu Selfomy "N parts, N questions".
		expect(html).toContain("0/3 parts · 0 questions");
		expect(html).toContain("Bộ đề chưa đặt tên");
		expect(html).toContain("Passage 1");
		expect(html).toContain("Passage 2");
		expect(html).toContain("Passage 3");
		expect(html).toContain("Trống");
		// Slot trống có 2 đường vào.
		expect(html.match(/Chọn từ ngân hàng/g)?.length).toBe(3);
		expect(html.match(/Soạn mới/g)?.length).toBe(3);
		// Header form + save.
		expect(html).toContain("Thông tin bộ đề");
		expect(html).toContain("Time limit");
		expect(html).toContain("60:00");
		expect(html).toContain("Tạo bộ đề");
		// Datalist distinct từ snapshot.assignmentTests.
		expect(html).toContain('value="Cambridge IELTS 18"');
		expect(html).toContain('value="TEST 5"');
	});

	it("edit mode: part đã gán hiển thị title, số câu theo computeTestRanges, nút gỡ", () => {
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={editTest} />,
		);
		expect(html).toContain("IELTS Reading Mock 01");
		expect(html).toContain("1/3 parts · 13 questions");
		expect(html).toContain("Passage 1 — Stepwells");
		// 13 câu thật → Câu 1–13 (computeTestRanges, không qStart tĩnh).
		expect(html).toContain("Câu 1–13");
		// Nút gỡ render icon ✕ — accessible name giữ nhãn đầy đủ.
		expect(html).toContain('aria-label="Gỡ khỏi test"');
		expect(html).toContain("Chỉnh sửa");
		// Skill khóa ở edit mode.
		expect(html).toContain("Kỹ năng cố định theo parts đã gắn.");
		// Còn 2 slot trống.
		expect(html.match(/Chọn từ ngân hàng/g)?.length).toBe(2);
	});

	it("numbers every part from the real question counts, not the preset starts", () => {
		const fullTest: KernelAssignmentTestRow = {
			...editTest,
			parts: (["p1", "p2", "p3"] as const).map((part, position) => ({
				testId: "at-1",
				promptId: `prompt-${part}`,
				part,
				position,
				qStartOverride: null,
			})),
		};
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={fullTest} />,
		);
		expect(html).toContain("3/3 parts · 39 questions");
		expect(html).toContain("Câu 1–13");
		expect(html).toContain("Câu 14–25");
		expect(html).toContain("Câu 26–39");
		expect(html).not.toContain("Câu 27–");
	});

	it("phase-04 Task 4.3: nút Xem trước có mặt ở cả create lẫn edit", () => {
		const createHtml = renderToStaticMarkup(<TestBuilderShell mode="create" />);
		expect(createHtml).toContain("Xem trước");
		const editHtml = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={editTest} />,
		);
		expect(editHtml).toContain("Xem trước");
	});

	it("phase-05 Task 5.2: nút Soát đáp án có mặt ở cả create lẫn edit", () => {
		const createHtml = renderToStaticMarkup(<TestBuilderShell mode="create" />);
		expect(createHtml).toContain("Soát đáp án");
		const editHtml = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={editTest} />,
		);
		expect(editHtml).toContain("Soát đáp án");
		// Mặc định đóng — panel không render cho đến khi bấm toggle.
		expect(createHtml).not.toContain("View All Answers");
	});
});

describe("TestBuilderShell preset extensibility (phase-06 Task 6.3)", () => {
	/**
	 * Slot layout phải đến từ ASSIGNMENT_TEST_PRESETS — render shell với test
	 * row của từng skill (edit mode khởi tạo header theo skill của test) và
	 * chứng minh cùng MỘT component cho ra 4 layout, không hard-code reading.
	 */
	const presetCase = (skill: string): KernelAssignmentTestRow => ({
		id: `at-${skill}`,
		title: `${skill} shell`,
		description: null,
		skill,
		timeLimitSeconds: null,
		collection: null,
		testGroup: null,
		status: "draft",
		parts: [],
	});

	it("reading: 3 slot Passage 1–3", () => {
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={presetCase("reading")} />,
		);
		expect(html).toContain("Parts (3 slot)");
		expect(html).toContain("0/3 parts · 0 questions");
		expect(html).toContain("Passage 1");
		expect(html).toContain("Passage 2");
		expect(html).toContain("Passage 3");
	});

	it("listening: 4 slot Section 1–4", () => {
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={presetCase("listening")} />,
		);
		expect(html).toContain("Parts (4 slot)");
		expect(html).toContain("0/4 parts · 0 questions");
		expect(html).toContain("Section 1");
		expect(html).toContain("Section 2");
		expect(html).toContain("Section 3");
		expect(html).toContain("Section 4");
	});

	it("writing: 2 slot Task 1/Task 2", () => {
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={presetCase("writing")} />,
		);
		expect(html).toContain("Parts (2 slot)");
		expect(html).toContain("0/2 parts · 0 questions");
		expect(html).toContain("Task 1");
		expect(html).toContain("Task 2");
	});

	it("speaking: 3 slot Part 1–3, time limit null hiển thị trống", () => {
		const html = renderToStaticMarkup(
			<TestBuilderShell mode="edit" test={presetCase("speaking")} />,
		);
		expect(html).toContain("Parts (3 slot)");
		expect(html).toContain("0/3 parts · 0 questions");
		expect(html).toContain("Part 1");
		expect(html).toContain("Part 2");
		expect(html).toContain("Part 3");
		// timeLimitSeconds null → input rỗng (để trống được, contract nullable).
		const timeInput = html.match(
			/input[^>]*placeholder="60:00"[^>]*value="([^"]*)"/,
		);
		expect(timeInput).not.toBeNull();
		expect(timeInput?.[1]).toBe("");
	});
});

describe("TestBuilderShell — Chỉnh sửa & Cập nhật đề bảo toàn explanation (#571)", () => {
	it("bấm Chỉnh sửa nạp explanation vào composer và Cập nhật đề gửi PATCH không kèm skill/part", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "refreshed",
			id: "prompt-edit",
		});
		const smallEditTest: KernelAssignmentTestRow = {
			...editTest,
			parts: [
				{
					testId: "at-1",
					promptId: "prompt-edit",
					part: "p1",
					position: 0,
					qStartOverride: null,
				},
			],
		};
		render(<TestBuilderShell mode="edit" test={smallEditTest} />);

		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
		expect(screen.getByText("Giải thích câu 1")).toBeTruthy();

		// #630 field-diff: chỉ câu hỏi THẬT SỰ đổi mới nằm trên PATCH —
		// đổi đáp án câu 1 (TRUE → FALSE) qua lưới đáp án.
		fireEvent.click(screen.getByRole("button", { name: "Câu 1: FALSE" }));
		fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" }));
		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		const action = submitFixture.run.mock.calls[0]?.[0] as {
			type: string;
			promptId: string;
			payload: Record<string, unknown>;
		};
		expect(action.type).toBe("update-assignment-prompt");
		expect(action.promptId).toBe("prompt-edit");
		expect("skill" in action.payload).toBe(false);
		expect("part" in action.payload).toBe(false);
		expect(assignmentPromptUpdateSchema.safeParse(action.payload).success).toBe(
			true,
		);
		const patchedQuestions = action.payload.questions as Array<{
			explanation?: string;
		}>;
		expect(patchedQuestions[0]?.explanation).toBe(
			"<p>Giải thích gốc câu 1</p>",
		);
		expect("explanation" in (patchedQuestions[1] ?? {})).toBe(false);
		// Các field khóa nội dung khác không đổi → omitted khỏi PATCH (#630).
		for (const key of [
			"type",
			"prompt",
			"passage",
			"intro",
			"transcript",
			"cueTopic",
			"cuePoints",
			"audioName",
			"imageUrl",
			"optionBank",
			"note",
			"writing",
		]) {
			expect(key in action.payload).toBe(false);
		}
	}, 20_000);

	it("#630: Cập nhật đề KHÔNG sửa gì → PATCH chỉ còn title/band/source/status, writing omitted", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "refreshed",
			id: "prompt-edit",
		});
		const smallEditTest: KernelAssignmentTestRow = {
			...editTest,
			parts: [
				{
					testId: "at-1",
					promptId: "prompt-edit",
					part: "p1",
					position: 0,
					qStartOverride: null,
				},
			],
		};
		render(<TestBuilderShell mode="edit" test={smallEditTest} />);

		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
		fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" }));

		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		const action = submitFixture.run.mock.calls[0]?.[0] as {
			type: string;
			promptId: string;
			payload: Record<string, unknown>;
		};
		expect(action.type).toBe("update-assignment-prompt");
		expect(action.promptId).toBe("prompt-edit");
		expect(Object.keys(action.payload).sort()).toEqual([
			"band",
			"source",
			"status",
			"title",
		]);
		// prompt-edit không có phần writing → writing phải omitted, không
		// bao giờ gửi `writing: null` vô điều kiện như trước.
		expect("writing" in action.payload).toBe(false);
		expect(assignmentPromptUpdateSchema.safeParse(action.payload).success).toBe(
			true,
		);
	}, 20_000);

	it("Cập nhật đề KHÔNG sửa gì khi câu hỏi chỉ lệch null/undefined (#632)", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "refreshed",
			id: "prompt-edit",
		});
		const smallEditTest: KernelAssignmentTestRow = {
			...editTest,
			parts: [
				{
					testId: "at-1",
					promptId: "prompt-edit",
					part: "p1",
					position: 0,
					qStartOverride: null,
				},
			],
		};
		render(<TestBuilderShell mode="edit" test={smallEditTest} />);

		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
		fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" }));

		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		const action = submitFixture.run.mock.calls[0]?.[0] as {
			type: string;
			promptId: string;
			payload: Record<string, unknown>;
		};
		expect("questions" in action.payload).toBe(false);
	}, 20_000);
});

describe("TestBuilderShell — rollback state khi persistParts thất bại (#633)", () => {
	it("gỡ part bị từ chối 409 definite-failure → slot hoàn nguyên về prompt cũ", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
		});
		render(<TestBuilderShell mode="edit" test={editTest} />);

		expect(screen.getByText("Passage 1 — Stepwells")).toBeDefined();

		const removeBtn = screen.getByRole("button", { name: "Gỡ khỏi test" });
		fireEvent.click(removeBtn);

		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		await waitFor(() => {
			// Do rollback, "Passage 1 — Stepwells" vẫn tồn tại trong outline
			expect(screen.getByText("Passage 1 — Stepwells")).toBeDefined();
		});
	});

	it("gán part bị từ chối 409 definite-failure → slot hoàn nguyên về trống", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "definite-failure",
			status: 409,
		});
		render(<TestBuilderShell mode="edit" test={editTest} />);

		const pickButtons = screen.getAllByRole("button", {
			name: "Chọn từ ngân hàng",
		});
		const firstPick = pickButtons[0];
		if (!firstPick) throw new Error("pick button not found");
		fireEvent.click(firstPick);
		const promptOption = screen.getByText("Passage 2 — Glass");
		fireEvent.click(promptOption);

		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		await waitFor(() => {
			// Do rollback, Passage 2 vẫn là slot trống với nút Chọn từ ngân hàng
			expect(
				screen.getAllByRole("button", { name: "Chọn từ ngân hàng" }).length,
			).toBe(2);
		});
	});

	it("gỡ part trả outcome-unknown → KHÔNG rollback state (chờ reconcile)", async () => {
		submitFixture.run.mockResolvedValue({
			kind: "outcome-unknown",
		});
		render(<TestBuilderShell mode="edit" test={editTest} />);

		const removeBtn = screen.getByRole("button", { name: "Gỡ khỏi test" });
		fireEvent.click(removeBtn);

		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		await act(async () => {});
		// Không rollback → slot 1 trở thành trống
		expect(screen.queryByText("Passage 1 — Stepwells")).toBeNull();
	});

	it("tạo đề Speaking từ composer trong Full Test Builder: giữ wordBank qua slot, bỏ qua confirm khi chỉ có wordBank", () => {
		render(<TestBuilderShell mode="create" />);
		// Chuyển Preset của bộ đề sang Academic IELTS Speaking
		fireEvent.change(screen.getByLabelText("Preset"), {
			target: { value: "Academic IELTS Speaking" },
		});
		const createButtons = screen.getAllByRole("button", {
			name: "Soạn mới",
		});
		const firstCreate = createButtons[0];
		if (!firstCreate) throw new Error("create prompt button not found");
		fireEvent.click(firstCreate);

		const titleInput = document.getElementById(
			"assignment-field-title",
		) as HTMLInputElement;
		fireEvent.change(titleInput, { target: { value: "Speaking Slot 1" } });

		const wbInput = screen.getByLabelText(/Word Bank — Chunks gợi ý/);
		fireEvent.change(wbInput, { target: { value: "born and raised in …" } });
		fireEvent.keyDown(wbInput, { key: "Enter" });

		// Đổi dạng trong cùng Part 1 khi chỉ mới nhập wordBank -> KHÔNG bật ConfirmDialog
		fireEvent.click(screen.getByRole("button", { name: "Work & study" }));
		expect(screen.queryByText(/Đổi dạng đề sẽ xóa/)).toBeNull();
		expect(
			screen.getByTestId("speaking-word-bank-editor-list").textContent,
		).toContain("born and raised in");
	});

	it("tạo và sửa đề Listening trong TestBuilderShell gửi audioFileId và giữ hasSavedAudio", async () => {
		const fileId = "323e4567-e89b-12d3-a456-426614174000.mp3";
		uploadAudioMock.mockResolvedValueOnce({
			audioFileId: fileId,
			audioName: "slot1.mp3",
			contentType: "audio/mpeg",
			sizeBytes: 512,
		});

		// 1. Edit existing saved Listening prompt -> preserves hasSavedAudio + player, no warning
		const { unmount } = render(
			<TestBuilderShell
				mode="edit"
				test={{
					id: "at-listen",
					title: "IELTS Listening Mock",
					description: null,
					skill: "listening",
					timeLimitSeconds: 1800,
					collection: "Cambridge 18",
					testGroup: "TEST 1",
					status: "draft",
					parts: [
						{
							testId: "at-listen",
							promptId: "prompt-l1",
							part: "s1",
							position: 0,
							qStartOverride: null,
						},
					],
				}}
			/>,
		);
		fireEvent.click(screen.getByRole("button", { name: "Chỉnh sửa" }));
		expect(screen.getByTestId("composer-listening-audio-player")).toBeTruthy();
		expect(screen.queryByTestId("composer-missing-audio-warning")).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" }));
		expect(submitFixture.run).toHaveBeenCalledTimes(1);
		const updateAction = submitFixture.run.mock.calls[0]?.[0] as {
			type: string;
			payload: Record<string, unknown>;
		};
		expect(updateAction.type).toBe("update-assignment-prompt");
		expect("audioFileId" in updateAction.payload).toBe(false);
		unmount();
		submitFixture.run.mockReset();

		// 2. Create new Listening prompt from slot -> upload MP3 -> Lưu vào ngân hàng sends audioFileId
		render(
			<TestBuilderShell
				mode="edit"
				test={{
					id: "at-listen-empty",
					title: "IELTS Listening Empty",
					description: null,
					skill: "listening",
					timeLimitSeconds: 1800,
					collection: "Cambridge 18",
					testGroup: "TEST 1",
					status: "draft",
					parts: [],
				}}
			/>,
		);
		fireEvent.click(
			screen.getAllByRole("button", { name: "Soạn mới" })[0] as HTMLElement,
		);
		fireEvent.click(screen.getByRole("button", { name: /^Form completion$/ }));
		fireEvent.change(
			document.getElementById("assignment-field-title") as HTMLInputElement,
			{ target: { value: "Listening Slot 1" } },
		);
		fireEvent.change(screen.getByLabelText("Nội dung câu hỏi phía học viên"), {
			target: { value: "Code: ____" },
		});
		fireEvent.change(screen.getByLabelText("Đáp án chấm tự động"), {
			target: { value: "XY99" },
		});
		const input = screen.getByTestId(
			"composer-audio-input",
		) as HTMLInputElement;
		const file = new File(["ID3"], "slot1.mp3", { type: "audio/mpeg" });
		fireEvent.change(input, { target: { files: [file] } });
		await waitFor(() => {
			expect(
				screen.getByTestId("composer-listening-audio-player"),
			).toBeTruthy();
		});
		fireEvent.click(screen.getByRole("button", { name: "Lưu vào ngân hàng" }));
		await waitFor(() => {
			expect(submitFixture.run).toHaveBeenCalledTimes(1);
		});
		const createAction = submitFixture.run.mock.calls[0]?.[0] as {
			type: string;
			payload: Record<string, unknown>;
		};
		expect(createAction.type).toBe("create-assignment-prompt");
		expect(createAction.payload.audioFileId).toBe(fileId);
		expect(createAction.payload.audioName).toBe("slot1.mp3");
	}, 20_000);
});

describe("TestBuilderShell — đề của đồng nghiệp được gắn bằng bản sao", () => {
	type Action = {
		type: string;
		promptId?: string;
		parts?: Array<{ part: string; promptId: string }>;
	};
	const actions = () =>
		submitFixture.run.mock.calls.map(([action]) => action as Action);
	const sentIds = () =>
		actions()
			.filter(({ type }) => type === "set-assignment-test-parts")
			.map(({ parts }) => parts?.map((item) => item.promptId));

	const copyOf = (id: string, copyId: string) => {
		const source = [promptP2, promptP3].find((prompt) => prompt.id === id);
		if (!source) throw new Error(`no prompt ${id}`);
		promptCopies.push({
			...source,
			id: copyId,
			title: `${source.title} (${copyId})`,
		});
		return copyId;
	};
	/** Như máy chủ: đề của đồng nghiệp thành bản sao, đề khác giữ nguyên mã. */
	const attach = (action: Action, mark = "copy") => ({
		kind: "refreshed" as const,
		id: "at-1",
		promptIds: action.parts?.map(({ promptId }) =>
			promptId === "prompt-p2" || promptId === "prompt-p3"
				? copyOf(promptId, `${mark}-${promptId}`)
				: promptId,
		),
	});
	const answerAsServer = () =>
		submitFixture.run.mockImplementation(async (action: Action) =>
			action.type === "set-assignment-test-parts"
				? attach(action)
				: { kind: "refreshed", id: action.promptId },
		);

	const pick = async (title: string) => {
		const empty = screen.getAllByRole("button", { name: "Chọn từ ngân hàng" });
		// Part 2 rồi tới part 3: part đã gắn không còn nút này.
		fireEvent.click(
			empty[title === promptP3.title ? empty.length - 1 : 0] as HTMLElement,
		);
		await act(async () => fireEvent.click(screen.getByText(title)));
	};
	const editPart = (index: number) =>
		fireEvent.click(
			screen.getAllByRole("button", { name: "Chỉnh sửa" })[
				index
			] as HTMLElement,
		);
	const removeFirst = () =>
		act(async () =>
			fireEvent.click(
				screen.getAllByRole("button", {
					name: "Gỡ khỏi test",
				})[0] as HTMLElement,
			),
		);

	it("gắn rồi sửa ngay: đề mở ra và đáp án sửa là của bản sao", async () => {
		answerAsServer();
		vi.spyOn(window, "confirm").mockReturnValue(true);
		render(<TestBuilderShell mode="edit" test={editTest} />);
		await pick(promptP2.title);
		expect(
			screen.getAllByText(/Passage 2 — Glass \(copy-prompt-p2\)/).length,
		).toBeGreaterThan(0);

		editPart(1);
		fireEvent.click(screen.getByRole("button", { name: "Câu 14: FALSE" }));
		await act(async () =>
			fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" })),
		);
		expect(actions().at(-1)).toMatchObject({
			type: "update-assignment-prompt",
			promptId: "copy-prompt-p2",
		});

		fireEvent.click(screen.getByRole("button", { name: "Soát đáp án" }));
		fireEvent.change(screen.getByLabelText("Nội dung key dán vào"), {
			target: { value: "14. FALSE" },
		});
		await act(async () =>
			fireEvent.click(screen.getByRole("button", { name: /^Áp dụng 1/ })),
		);
		expect(actions().at(-1)).toMatchObject({
			type: "update-assignment-prompt",
			promptId: "copy-prompt-p2",
		});
	}, 20_000);

	it("gắn hai lần: không gửi lại mã gốc, kể cả sau một lần bị từ chối", async () => {
		answerAsServer();
		render(<TestBuilderShell mode="edit" test={editTest} />);
		await pick(promptP2.title);
		await pick(promptP3.title);
		submitFixture.run.mockResolvedValueOnce({
			kind: "definite-failure",
			status: 409,
		});
		await removeFirst();
		await removeFirst();
		expect(sentIds()).toEqual([
			["prompt-p1", "prompt-p2"],
			["prompt-p1", "copy-prompt-p2", "prompt-p3"],
			["copy-prompt-p2", "copy-prompt-p3"],
			["copy-prompt-p2", "copy-prompt-p3"],
		]);
	});

	it("hai lần lưu chồng nhau: chỉ dùng mã của câu trả lời cuối", async () => {
		const waiting: Array<() => void> = [];
		submitFixture.run.mockImplementation(
			(action: Action) =>
				new Promise((resolve) => {
					const mark = `save${waiting.length + 1}`;
					waiting.push(() => resolve(attach(action, mark)));
				}),
		);
		render(<TestBuilderShell mode="edit" test={editTest} />);
		await pick(promptP2.title);
		await pick(promptP3.title);
		await act(async () => waiting[0]?.());
		expect(screen.queryByText(/save1/)).toBeNull();
		await act(async () => waiting[1]?.());
		await removeFirst();
		expect(sentIds().at(-1)).toEqual(["save2-prompt-p2", "save2-prompt-p3"]);
	});

	it("đề đang mở để sửa cũng chuyển sang bản sao", async () => {
		answerAsServer();
		const withOriginal: KernelAssignmentTestRow = {
			...editTest,
			parts: [
				{
					testId: "at-1",
					promptId: "prompt-p2",
					part: "p2",
					position: 0,
					qStartOverride: null,
				},
			],
		};
		render(<TestBuilderShell mode="edit" test={withOriginal} />);
		editPart(0);
		await pick(promptP3.title);
		fireEvent.click(screen.getByRole("button", { name: "Câu 14: FALSE" }));
		await act(async () =>
			fireEvent.click(screen.getByRole("button", { name: "Cập nhật đề" })),
		);
		expect(actions().at(-1)?.promptId).toBe("copy-prompt-p2");
	}, 20_000);

	it("mất câu trả lời: không sửa được cho tới khi tải lại, rồi theo mã của máy chủ", async () => {
		submitFixture.run.mockImplementationOnce(async () => {
			submitFixture.notice = { kind: "unknown" };
			submitFixture.submitBlocked = true;
			return { kind: "outcome-unknown" };
		});
		const { rerender } = render(
			<TestBuilderShell mode="edit" test={editTest} />,
		);
		await pick(promptP2.title);
		for (const edit of screen.getAllByRole("button", { name: "Chỉnh sửa" })) {
			expect((edit as HTMLButtonElement).disabled).toBe(true);
		}
		submitFixture.reconcile.mockImplementation(async () => {
			submitFixture.notice = undefined;
			submitFixture.submitBlocked = false;
			return true;
		});
		await act(async () =>
			fireEvent.click(screen.getByRole("button", { name: /Tải lại/ })),
		);
		copyOf("prompt-p2", "copy-after-reload");
		rerender(
			<TestBuilderShell
				mode="edit"
				test={{
					...editTest,
					parts: [
						...editTest.parts,
						{
							testId: "at-1",
							promptId: "copy-after-reload",
							part: "p2",
							position: 1,
							qStartOverride: null,
						},
					],
				}}
			/>,
		);
		answerAsServer();
		await removeFirst();
		expect(sentIds().at(-1)).toEqual(["copy-after-reload"]);
	});

	it.each([
		["không có promptIds", undefined],
		["promptIds không khớp số part", ["one"]],
	])("câu trả lời %s: giữ nguyên mã đã chọn", async (_, promptIds) => {
		submitFixture.run.mockResolvedValue({
			kind: "refreshed",
			id: "at-1",
			promptIds,
		});
		render(<TestBuilderShell mode="edit" test={editTest} />);
		await pick(promptP2.title);
		await pick(promptP3.title);
		expect(sentIds()).toEqual([
			["prompt-p1", "prompt-p2"],
			["prompt-p1", "prompt-p2", "prompt-p3"],
		]);
	});
});
