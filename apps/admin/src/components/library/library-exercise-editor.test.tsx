// @vitest-environment jsdom

(
	globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
).IS_REACT_ACT_ENVIRONMENT = true;

import { QueryClientProvider } from "@tanstack/react-query";
import type { LibraryExerciseView } from "@teacher-os/api/contracts";
import { act, type ReactNode } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createAdminQueryClient } from "@/lib/query-client";
import { LibraryExerciseEditor } from "./library-exercise-editor";

const mocks = vi.hoisted(() => ({
	createAdminLibraryExercise: vi.fn(),
	updateAdminLibraryExercise: vi.fn(),
	uploadAdminLibraryExerciseAudio: vi.fn(),
	deleteAdminLibraryExerciseAudio: vi.fn(),
	toastSuccess: vi.fn(),
	toastError: vi.fn(),
}));

vi.mock("@/lib/repos/library", async (importOriginal) => {
	const actual = await importOriginal<typeof import("@/lib/repos/library")>();
	return {
		...actual,
		createAdminLibraryExercise: mocks.createAdminLibraryExercise,
		updateAdminLibraryExercise: mocks.updateAdminLibraryExercise,
		uploadAdminLibraryExerciseAudio: mocks.uploadAdminLibraryExerciseAudio,
		deleteAdminLibraryExerciseAudio: mocks.deleteAdminLibraryExerciseAudio,
	};
});

vi.mock("sonner", () => ({
	toast: {
		success: mocks.toastSuccess,
		error: mocks.toastError,
	},
}));

let root: Root | null = null;
let container: HTMLDivElement | null = null;

function mount(node: ReactNode): HTMLDivElement {
	container = document.createElement("div");
	document.body.appendChild(container);
	root = createRoot(container);
	act(() => {
		root?.render(
			<QueryClientProvider client={createAdminQueryClient()}>
				{node}
			</QueryClientProvider>,
		);
	});
	return container;
}

function setInputValue(
	el: HTMLInputElement | HTMLSelectElement,
	value: string,
) {
	const proto =
		el instanceof HTMLSelectElement
			? HTMLSelectElement.prototype
			: HTMLInputElement.prototype;
	const setter = Object.getOwnPropertyDescriptor(proto, "value")?.set;
	act(() => {
		setter?.call(el, value);
		el.dispatchEvent(new Event("input", { bubbles: true }));
		el.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

function selectFile(input: HTMLInputElement, file: File) {
	Object.defineProperty(input, "files", {
		configurable: true,
		value: [file],
	});
	act(() => {
		input.dispatchEvent(new Event("change", { bubbles: true }));
	});
}

afterEach(() => {
	act(() => {
		root?.unmount();
	});
	container?.remove();
	root = null;
	container = null;
	vi.clearAllMocks();
});

beforeEach(() => {
	mocks.createAdminLibraryExercise.mockReset();
	mocks.updateAdminLibraryExercise.mockReset();
	mocks.uploadAdminLibraryExerciseAudio.mockReset();
	mocks.deleteAdminLibraryExerciseAudio.mockReset();
});

const readingExercise: LibraryExerciseView = {
	id: "ex-read-1",
	skill: "reading",
	part: "p1",
	type: "tfng",
	title: "Marine Ecology",
	band: "6.5",
	level: "IELTS Foundation",
	intro: "<p>Answer questions</p>",
	passage: "<p>The ocean contains diverse coral reefs.</p>",
	transcript: "",
	audioUrl: "",
	hasAudio: false,
	audioName: "",
	audioSource: "none",
	youtubeId: null,
	imageUrl: "/public/library-images/spex-keep.png",
	questions: [
		{
			stem: "Coral reefs exist in oceans.",
			opts: null,
			answer: "TRUE",
			alts: "",
			explanation: "<p>Paragraph 1</p>",
			type: null,
			pin: null,
		},
	],
	optionBank: [],
	note: "",
	status: "ready",
	createdAt: "2026-10-01T00:00:00.000Z",
	updatedAt: "2026-10-02T00:00:00.000Z",
};

const grammarExercise: LibraryExerciseView = {
	...readingExercise,
	id: "ex-gram-1",
	skill: "grammar",
	part: "g1",
	type: "gap",
	title: "Present Perfect",
	passage: "",
	imageUrl: "",
	questions: [
		{
			stem: "She ____ lived here for two years.",
			opts: null,
			answer: "has",
			alts: "",
			type: null,
			pin: null,
		},
	],
};

describe("LibraryExerciseEditor", () => {
	it("edit Reading không gửi imageUrl (#1241), giữ giải thích và hiển thị propagatedCount", async () => {
		const onSaved = vi.fn();
		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: { ...readingExercise, title: "Marine Ecology Updated" },
			propagatedCount: 4,
		});

		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={readingExercise.id}
				initialExercise={readingExercise}
				onSaved={onSaved}
			/>,
		);

		expect(host.textContent).toContain("Ảnh minh hoạ bài Reading (16:9)");
		const titleInput = host.querySelector(
			'input[placeholder="Ví dụ: Passage 1 — Marine Biology"]',
		) as HTMLInputElement;
		setInputValue(titleInput, "Marine Ecology Updated");

		const form = host.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});

		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(1);
		const sentPayload = mocks.updateAdminLibraryExercise.mock.calls[0]?.[1] as
			| Record<string, unknown>
			| undefined;
		expect(sentPayload?.title).toBe("Marine Ecology Updated");
		expect("imageUrl" in (sentPayload ?? {})).toBe(false);
		expect(onSaved).toHaveBeenCalledWith(
			expect.objectContaining({ propagatedCount: 4 }),
		);
		expect(mocks.toastSuccess).toHaveBeenCalledWith(
			expect.stringContaining("đã đồng bộ 4 bài đã giao"),
		);
	});

	it("Grammar không rơi về Reading types và đổi skill từ reading -> grammar gửi imageUrl: ''", async () => {
		const gramHost = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={grammarExercise.id}
				initialExercise={grammarExercise}
			/>,
		);
		const rowTypeSelect = gramHost.querySelector(
			'select[aria-label="Dạng bài câu 1"]',
		) as HTMLSelectElement;
		const rowTypeOptions = Array.from(rowTypeSelect.options).map(
			(o) => o.value,
		);
		expect(rowTypeOptions).toEqual(["", "mcq", "gap", "transform"]);
		expect(rowTypeOptions).not.toContain("tfng");

		act(() => {
			root?.unmount();
		});
		container?.remove();

		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: {
				...readingExercise,
				skill: "vocabulary",
				part: "v1",
				type: "gap",
				imageUrl: "",
			},
			propagatedCount: 0,
		});

		const readHost = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={readingExercise.id}
				initialExercise={readingExercise}
			/>,
		);
		const skillSelect = Array.from(readHost.querySelectorAll("select")).find(
			(s) => Array.from(s.options).some((o) => o.value === "vocabulary"),
		) as HTMLSelectElement;
		setInputValue(skillSelect, "vocabulary");

		const typeSelect = Array.from(readHost.querySelectorAll("select")).find(
			(s) => Array.from(s.options).some((o) => o.value === "gap"),
		) as HTMLSelectElement;
		setInputValue(typeSelect, "gap");

		const stemInput = readHost.querySelector(
			'input[aria-label="Nội dung câu hỏi phía học viên"]',
		) as HTMLInputElement;
		setInputValue(stemInput, "The ____ reef is fragile.");
		const ansInput = readHost.querySelector(
			'input[aria-label="Đáp án chấm tự động"]',
		) as HTMLInputElement;
		setInputValue(ansInput, "coral");

		const form = readHost.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});

		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(1);
		const payload = mocks.updateAdminLibraryExercise.mock.calls[0]?.[1] as
			| Record<string, unknown>
			| undefined;
		expect(payload?.skill).toBe("vocabulary");
		expect(payload?.imageUrl).toBe("");
	});

	it("Listening create 3 bước (POST draft -> PUT /audio -> PUT ready), nếu Bước 3 lỗi thì chuyển edit mode để retry bằng PUT", async () => {
		const createdDraft: LibraryExerciseView = {
			...readingExercise,
			id: "ex-list-new",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			title: "New Shadowing",
			passage: "",
			imageUrl: "",
			audioUrl: "",
			hasAudio: false,
			audioName: "",
			audioSource: "none",
			status: "draft",
			questions: [
				{
					stem: "Hello world",
					translation: "Xin chào",
					opts: null,
					answer: "PASS",
					alts: "",
					type: "shadowing",
					pin: null,
				},
			],
		};
		const withR2: LibraryExerciseView = {
			...createdDraft,
			hasAudio: true,
			audioName: "clip.mp3",
			audioSource: "r2",
			updatedAt: "2026-10-02T01:00:00.000Z",
		};
		const readyDone: LibraryExerciseView = {
			...withR2,
			status: "ready",
		};

		mocks.createAdminLibraryExercise.mockResolvedValue({
			exercise: createdDraft,
		});
		mocks.uploadAdminLibraryExerciseAudio.mockResolvedValue({
			exercise: withR2,
			propagatedCount: 0,
		});
		mocks.updateAdminLibraryExercise
			.mockRejectedValueOnce(new Error("Transient network error"))
			.mockResolvedValueOnce({
				exercise: readyDone,
				propagatedCount: 0,
			});

		const onSaved = vi.fn();
		const host = mount(
			<LibraryExerciseEditor
				mode="create"
				defaultSkill="listening"
				onSaved={onSaved}
			/>,
		);

		const titleInput = host.querySelector(
			'input[placeholder="Ví dụ: Passage 1 — Marine Biology"]',
		) as HTMLInputElement;
		setInputValue(titleInput, "New Shadowing");

		const typeSelect = Array.from(host.querySelectorAll("select")).find((s) =>
			Array.from(s.options).some((o) => o.value === "shadowing"),
		) as HTMLSelectElement;
		setInputValue(typeSelect, "shadowing");

		const stemInput = host.querySelector(
			"#shadowing-stem-0",
		) as HTMLInputElement;
		setInputValue(stemInput, "Hello world");
		const transInput = host.querySelector(
			"#shadowing-translation-0",
		) as HTMLInputElement;
		setInputValue(transInput, "Xin chào");

		const fileInput = host.querySelector(
			'input[type="file"]',
		) as HTMLInputElement;
		const audioFile = new File(["mp3"], "clip.mp3", { type: "audio/mpeg" });
		selectFile(fileInput, audioFile);

		const form = host.querySelector("form") as HTMLFormElement;
		// Lần submit 1: Step 1 & 2 pass, Step 3 fail -> chuyển edit mode & giữ nút "Lưu bài tập"
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
			await Promise.resolve();
		});

		expect(mocks.createAdminLibraryExercise).toHaveBeenCalledTimes(1);
		expect(mocks.uploadAdminLibraryExerciseAudio).toHaveBeenCalledTimes(1);
		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(1);
		expect(onSaved).not.toHaveBeenCalled();
		expect(host.textContent).toContain("Lưu bài tập");

		// Lần submit 2: chỉ gọi PUT /exercises/:id, KHÔNG gọi lại POST hay PUT /audio
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});

		expect(mocks.createAdminLibraryExercise).toHaveBeenCalledTimes(1);
		expect(mocks.uploadAdminLibraryExerciseAudio).toHaveBeenCalledTimes(1);
		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(2);
		expect(onSaved).toHaveBeenCalledWith({
			exercise: readyDone,
			propagatedCount: 0,
		});
	});

	const videoExercise: LibraryExerciseView = {
		...readingExercise,
		id: "ex-video",
		skill: "listening",
		part: "s1",
		type: "shadowing",
		title: "Kiki",
		passage: "",
		imageUrl: "",
		audioUrl: "",
		hasAudio: false,
		audioName: "",
		audioSource: "none",
		youtubeId: "t6-fT0hjTvc",
		status: "ready",
		optionBank: [],
		groups: [],
		questions: [
			{
				stem: "Look at this city!",
				opts: null,
				answer: "PASS",
				alts: "",
				type: "shadowing",
				pin: null,
				startMs: 10_480,
				endMs: 11_460,
			},
		],
	};

	async function submit(host: HTMLElement) {
		await act(async () => {
			host
				.querySelector("form")
				?.dispatchEvent(
					new Event("submit", { bubbles: true, cancelable: true }),
				);
			await Promise.resolve();
			await Promise.resolve();
		});
	}

	it("mở rồi lưu bài có video giữ nguyên video và mốc, không đòi thêm audio", async () => {
		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: videoExercise,
			propagatedCount: 0,
		});
		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={videoExercise.id}
				initialExercise={videoExercise}
			/>,
		);
		await submit(host);
		const payload = mocks.updateAdminLibraryExercise.mock.calls.at(-1)?.[1];
		expect(payload).toMatchObject({
			youtubeId: "t6-fT0hjTvc",
			questions: [{ startMs: 10_480, endMs: 11_460 }],
		});
	});

	it("không lưu khi câu thiếu một mốc; bỏ video của bài không có audio thì báo thiếu nguồn nghe", async () => {
		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={videoExercise.id}
				initialExercise={videoExercise}
			/>,
		);
		const end = host.querySelector("#shadowing-end-0") as HTMLInputElement;
		setInputValue(end, "");
		await submit(host);
		expect(host.textContent).toContain("Câu 1: Câu này còn thiếu mốc kết thúc");

		setInputValue(end, "11.46");
		setInputValue(
			host.querySelector('input[inputmode="url"]') as HTMLInputElement,
			"",
		);
		await submit(host);
		expect(host.textContent).toContain("Bài Shadowing ở trạng thái Sẵn sàng");
		expect(mocks.updateAdminLibraryExercise).not.toHaveBeenCalled();
	});

	it("đổi bài có video sang dạng khác thì xoá video và mốc", async () => {
		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: videoExercise,
			propagatedCount: 0,
		});
		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={videoExercise.id}
				initialExercise={{ ...videoExercise, status: "draft" }}
			/>,
		);
		const typeSelect = Array.from(host.querySelectorAll("select")).find((s) =>
			Array.from(s.options).some((o) => o.value === "shadowing"),
		) as HTMLSelectElement;
		const other = Array.from(typeSelect.options).find(
			(o) => o.value === "short",
		);
		setInputValue(
			typeSelect,
			other?.value ?? (typeSelect.options[0]?.value as string),
		);
		await submit(host);
		const payload = mocks.updateAdminLibraryExercise.mock.calls.at(-1)?.[1];
		expect(payload?.youtubeId).toBeNull();
		expect("startMs" in payload.questions[0]).toBe(false);
	});

	it("giữ nguyên nội dung đang gõ khi initialExercise cập nhật từ cache/refetch (không reset draft)", () => {
		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={readingExercise.id}
				initialExercise={readingExercise}
			/>,
		);
		const titleInput = host.querySelector(
			'input[placeholder="Ví dụ: Passage 1 — Marine Biology"]',
		) as HTMLInputElement;
		setInputValue(titleInput, "Draft đang gõ dở");

		// Mô phỏng background refetch hoặc cập nhật ảnh đẩy prop initialExercise mới với updatedAt mới
		act(() => {
			root?.render(
				<QueryClientProvider client={createAdminQueryClient()}>
					<LibraryExerciseEditor
						mode="edit"
						exerciseId={readingExercise.id}
						initialExercise={{
							...readingExercise,
							imageUrl: "/public/library-images/spex-new-ai.png",
							updatedAt: "2026-10-03T00:00:00.000Z",
						}}
					/>
				</QueryClientProvider>,
			);
		});

		const updatedTitleInput = host.querySelector(
			'input[placeholder="Ví dụ: Passage 1 — Marine Biology"]',
		) as HTMLInputElement;
		expect(updatedTitleInput.value).toBe("Draft đang gõ dở");
	});

	it("giữ nguyên answerSet khi sửa bài mcq_many", async () => {
		const mcqManyEx: LibraryExerciseView = {
			...readingExercise,
			id: "ex-mcq-many",
			type: "mcq_many",
			title: "Choose Two",
			questions: [
				{
					stem: "Choose TWO factors.",
					opts: ["Alpha", "Beta", "Gamma", "Delta"],
					answer: "A",
					alts: "",
					type: null,
					pin: null,
					answerSet: "set-1",
				},
				{
					stem: "Choose TWO factors (2).",
					opts: ["Alpha", "Beta", "Gamma", "Delta"],
					answer: "B",
					alts: "",
					type: null,
					pin: null,
					answerSet: "set-1",
				},
			],
		};
		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: mcqManyEx,
			propagatedCount: 0,
		});

		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={mcqManyEx.id}
				initialExercise={mcqManyEx}
			/>,
		);
		const form = host.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});

		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(1);
		const payload = mocks.updateAdminLibraryExercise.mock.calls[0]?.[1] as {
			questions: Array<{ answerSet?: string }>;
		};
		expect(payload.questions.map((q) => q.answerSet)).toEqual([
			"set-1",
			"set-1",
		]);
	});

	it("giữ nguyên groups và provenance (sourceUrl, sourceChecksum, contentVersion) khi sửa bài tập multi-group", async () => {
		const groupedEx: LibraryExerciseView = {
			...readingExercise,
			id: "ex-grouped-bridge",
			title: "Neuroaesthetics",
			level: "IELTS Bridge",
			type: "tfng",
			groups: [
				{
					id: "g1",
					type: "tfng",
					instruction: "Questions 1: TRUE/FALSE/NOT GIVEN",
					startIndex: 0,
					count: 1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
				{
					id: "g2",
					type: "mcq",
					instruction: "Questions 2: Choose A, B, or C",
					startIndex: 1,
					count: 1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
			],
			questions: [
				{
					stem: "Art activates reward circuits.",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
					pin: null,
				},
				{
					stem: "Which artwork was tested?",
					opts: ["Monet", "Picasso", "Dali"],
					answer: "A",
					alts: "",
					type: "mcq",
					pin: null,
				},
			],
			optionBank: [],
			sourceUrl: "https://mini-ielts.com/1191/reading/neuroaesthetics",
			sourceChecksum: "sha256:clean-neuro",
			contentVersion: 2,
		};
		mocks.updateAdminLibraryExercise.mockResolvedValue({
			exercise: { ...groupedEx, title: "Neuroaesthetics (Edited)" },
			propagatedCount: 1,
		});

		const host = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={groupedEx.id}
				initialExercise={groupedEx}
			/>,
		);
		expect(
			host.querySelector('[data-testid="exercise-groups-summary"]')
				?.textContent,
		).toContain("2 nhóm");

		const titleInput = host.querySelector(
			'input[placeholder="Ví dụ: Passage 1 — Marine Biology"]',
		) as HTMLInputElement;
		setInputValue(titleInput, "Neuroaesthetics (Edited)");

		const form = host.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});

		expect(mocks.updateAdminLibraryExercise).toHaveBeenCalledTimes(1);
		const payload = mocks.updateAdminLibraryExercise.mock.calls[0]?.[1] as {
			groups?: Array<{ id: string }>;
			sourceUrl?: string | null;
			sourceChecksum?: string | null;
			contentVersion?: number;
		};
		expect(payload.groups?.map((g) => g.id)).toEqual(["g1", "g2"]);
		expect(payload.sourceUrl).toBe(
			"https://mini-ielts.com/1191/reading/neuroaesthetics",
		);
		expect(payload.sourceChecksum).toBe("sha256:clean-neuro");
		expect(payload.contentVersion).toBe(2);
	});

	it("renders ClassifyBoardEditor with 8-col cap, formats group summary {N} cột · {M} từ, preserves leading-tab empty title error, and clears optionBank on type switch", async () => {
		const classifyEx: LibraryExerciseView = {
			...readingExercise,
			id: "ex-cls-1",
			skill: "vocabulary",
			part: "v1",
			type: "classify",
			title: "Vowel Sort",
			passage: "",
			imageUrl: "",
			optionBank: ["/eɪ/\tplace", "\thot"],
			questions: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: null,
					pin: null,
				},
				{
					stem: "top",
					opts: null,
					answer: "B",
					alts: "",
					type: null,
					pin: null,
				},
			],
		};

		const groupedClassifyEx: LibraryExerciseView = {
			...classifyEx,
			id: "ex-cls-grp",
			skill: "reading",
			part: "p1",
			passage: "<p>Reading text.</p>",
			optionBank: [],
			groups: [
				{
					id: "g1",
					type: "classify",
					instruction: "Sort words",
					startIndex: 0,
					count: 2,
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					answersInline: false,
					splitContent: false,
					dragDrop: true,
				},
			],
		};

		const host1 = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={groupedClassifyEx.id}
				initialExercise={groupedClassifyEx}
			/>,
		);
		expect(
			host1.querySelector('[data-testid="exercise-groups-summary"]')
				?.textContent,
		).toContain("(2 cột · 2 từ)");
		act(() => {
			root?.unmount();
		});
		container?.remove();

		const host2 = mount(
			<LibraryExerciseEditor
				mode="edit"
				exerciseId={classifyEx.id}
				initialExercise={classifyEx}
			/>,
		);
		expect(
			host2.querySelector('[data-testid="classify-editor-summary"]')
				?.textContent,
		).toContain("2/8 cột");

		// Submit with "\thot" -> must NOT trim "\t" away, so submit is blocked and updateAdminLibraryExercise is not called.
		const form = host2.querySelector("form") as HTMLFormElement;
		await act(async () => {
			form.dispatchEvent(
				new Event("submit", { bubbles: true, cancelable: true }),
			);
			await Promise.resolve();
		});
		expect(mocks.updateAdminLibraryExercise).not.toHaveBeenCalled();

		// Switching type away from classify clears optionBank & classify answers.
		const typeSelect = [
			...host2.querySelectorAll<HTMLSelectElement>("select"),
		].find((el) => [...el.options].some((o) => o.value === "match"));
		expect(typeSelect).toBeTruthy();
		if (typeSelect) {
			setInputValue(typeSelect, "match");
		}
		expect(host2.querySelector('[data-testid="classify-editor"]')).toBeNull();
	});
});
