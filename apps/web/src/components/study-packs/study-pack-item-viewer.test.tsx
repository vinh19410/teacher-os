// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import type {
	StudyPackItemDetailView,
	StudyPackItemView,
} from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { StudyPackItemViewer } from "./study-pack-item-viewer";

const mockGetStudyPackItemDetail =
	vi.fn<(packId: string, itemId: string) => Promise<StudyPackItemDetailView>>();
const mockFetchStudyPackItemAudio =
	vi.fn<
		(packId: string, itemId: string, signal?: AbortSignal) => Promise<string>
	>();

vi.mock("@/lib/repos/study-pack", async (importOriginal) => {
	const actual =
		await importOriginal<typeof import("@/lib/repos/study-pack")>();
	return {
		...actual,
		getStudyPackItemDetail: (packId: string, itemId: string) =>
			mockGetStudyPackItemDetail(packId, itemId),
		studyPackItemDetailQueryOptions: (packId: string, itemId: string) => ({
			queryKey: actual.studyPackItemDetailQueryKey(packId, itemId),
			queryFn: () => mockGetStudyPackItemDetail(packId, itemId),
			staleTime: actual.STUDY_PACK_STALE_TIME_MS,
		}),
		fetchStudyPackItemAudio: (
			packId: string,
			itemId: string,
			signal?: AbortSignal,
		) => mockFetchStudyPackItemAudio(packId, itemId, signal),
	};
});

function renderWithQuery(ui: ReactNode) {
	const client = new QueryClient({
		defaultOptions: { queries: { retry: false } },
	});
	return render(
		<QueryClientProvider client={client}>{ui}</QueryClientProvider>,
	);
}

const readingItem: StudyPackItemView = {
	id: "item-read",
	dayIndex: 1,
	position: 0,
	sourceKind: "org_prompt",
	sourceId: "ap-read-1",
	title: "Reading Passage 1: Urban Trees",
	skill: "reading",
	part: "p1",
	type: "mcq",
	level: "B2",
	status: "ready",
	note: "Ghi chú riêng cho buổi 1",
};

const readingDetail: StudyPackItemDetailView = {
	...readingItem,
	band: "6.5",
	source: "Cambridge 15",
	prompt: "Answer all questions below.",
	intro: "Questions 1–3",
	passage: "Urban forests cool city streets during heatwaves.",
	transcript: "",
	audioName: "",
	hasAudio: false,
	imageUrl: "",
	optionBank: ["Cooling effect", "Air quality"],
	exerciseNote: "Đọc kỹ câu hỏi trước khi tìm đoạn văn.",
	questions: [
		{
			stem: "What do urban forests reduce?",
			opts: ["Noise only", "Street heat", "Traffic"],
			answer: "B",
			alts: "",
			type: "mcq",
			explanation: "Đoạn văn nêu rõ cây xanh làm mát đường phố.",
		},
		{
			stem: "Trees worsen heatwaves.",
			opts: null,
			answer: "FALSE",
			alts: "",
			type: "tfng",
		},
		{
			stem: "Urban forests cool [___] during summer.",
			opts: null,
			answer: "city streets",
			alts: "streets",
			type: "gap",
		},
	],
};

const listeningItem: StudyPackItemView = {
	id: "item-listen",
	dayIndex: 2,
	position: 0,
	sourceKind: "library_exercise",
	sourceId: "lib-ex-1",
	title: "Listening Part 1: Library Registration",
	skill: "listening",
	part: "p1",
	type: "mcq",
	level: "B1",
	status: "ready",
	note: "Ghi chú chung",
};

const listeningDetail: StudyPackItemDetailView = {
	...listeningItem,
	band: "6.0",
	source: "System Library",
	prompt: "",
	intro: "Listen and choose the correct answer.",
	passage: "",
	transcript: "Receptionist: Welcome to Central Library.",
	audioName: "library-part1.mp3",
	hasAudio: true,
	imageUrl: "",
	optionBank: [],
	exerciseNote: "Ghi chú chung",
	questions: [
		{
			stem: "Where is the speaker?",
			opts: ["School", "Library"],
			answer: "B",
			alts: "",
			type: "mcq",
		},
	],
};

let urlCounter = 0;
let createObjectUrlSpy: ReturnType<typeof vi.spyOn>;
let revokeObjectUrlSpy: ReturnType<typeof vi.spyOn>;

beforeEach(() => {
	mockGetStudyPackItemDetail.mockReset();
	mockFetchStudyPackItemAudio.mockReset();
	urlCounter = 0;
	createObjectUrlSpy = vi
		.spyOn(URL, "createObjectURL")
		.mockImplementation(() => `blob:mock-${++urlCounter}`);
	revokeObjectUrlSpy = vi
		.spyOn(URL, "revokeObjectURL")
		.mockImplementation(() => {});
});

afterEach(() => {
	cleanup();
	createObjectUrlSpy.mockRestore();
	revokeObjectUrlSpy.mockRestore();
});

/** Nộp như học viên: bấm nút rồi xác nhận trong hộp thoại. */
function submitAttempt() {
	fireEvent.click(
		screen.getAllByRole("button", { name: "Nộp bài" })[0] as HTMLElement,
	);
	const buttons = within(screen.getByRole("alertdialog")).getAllByRole(
		"button",
	);
	fireEvent.click(buttons[buttons.length - 1] as HTMLElement);
}

describe("StudyPackItemViewer", () => {
	it("renders passage, option bank, deduplicated notes, highlighted keys, and explanations in Đề & Đáp án tab", async () => {
		mockGetStudyPackItemDetail.mockResolvedValue(readingDetail);

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={readingItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		expect(
			await screen.findByText("Reading Passage 1: Urban Trees"),
		).toBeTruthy();
		expect(
			screen.getByText("Urban forests cool city streets during heatwaves."),
		).toBeTruthy();
		expect(screen.getByText("Ghi chú buổi học")).toBeTruthy();
		expect(screen.getByText("Ghi chú bài tập")).toBeTruthy();
		expect(screen.getByText("Cooling effect")).toBeTruthy();
		expect(screen.getAllByText("Đáp án đúng").length).toBeGreaterThanOrEqual(2);
		expect(screen.getByText("city streets")).toBeTruthy();
		expect(screen.getByText("(Chấp nhận: streets)")).toBeTruthy();
		expect(screen.getByText("Giải thích")).toBeTruthy();
		expect(
			screen.getByText("Đoạn văn nêu rõ cây xanh làm mát đường phố."),
		).toBeTruthy();
	});

	it("loads listening blob audio via Nghe thử, toggles transcript, and revokes blob URLs on item switch/unmount", async () => {
		mockGetStudyPackItemDetail
			.mockResolvedValueOnce(listeningDetail)
			.mockResolvedValueOnce(readingDetail);
		mockFetchStudyPackItemAudio.mockResolvedValue("blob:audio-1");

		const onTabChange = vi.fn();
		const { rerender, unmount } = renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={listeningItem}
				activeTab="key"
				onTabChange={onTabChange}
			/>,
		);

		await screen.findByText("Listening Part 1: Library Registration");
		// Deduplicated identical note shows a single "Ghi chú" heading
		expect(screen.getAllByText("Ghi chú")).toHaveLength(1);

		fireEvent.click(screen.getByRole("button", { name: "Nghe thử" }));
		await waitFor(() => {
			expect(mockFetchStudyPackItemAudio).toHaveBeenCalledWith(
				"pack-1",
				"item-listen",
				expect.any(AbortSignal),
			);
		});

		const audioEl = (await screen.findByTestId(
			"study-pack-preview-audio",
		)) as HTMLAudioElement;
		expect(audioEl.getAttribute("src")).toBe("blob:audio-1");

		// Toggle collapsible transcript
		const transcriptBtn = screen.getByRole("button", { name: /Transcript/ });
		expect(transcriptBtn.getAttribute("aria-expanded")).toBe("false");
		fireEvent.click(transcriptBtn);
		expect(transcriptBtn.getAttribute("aria-expanded")).toBe("true");
		expect(screen.getByTestId("transcript-speaker").textContent).toBe(
			"Receptionist:",
		);
		expect(screen.getByTestId("transcript-body").textContent).toBe(
			"Receptionist: Welcome to Central Library.",
		);

		// Switch item -> revokes old blob URL
		rerender(
			<QueryClientProvider
				client={
					new QueryClient({ defaultOptions: { queries: { retry: false } } })
				}
			>
				<StudyPackItemViewer
					packId="pack-1"
					item={readingItem}
					activeTab="key"
					onTabChange={onTabChange}
				/>
			</QueryClientProvider>,
		);

		await waitFor(() => {
			expect(revokeObjectUrlSpy).toHaveBeenCalledWith("blob:audio-1");
		});
		unmount();
	});

	it("auto-loads audio and grades interactive simulation in Làm thử tab", async () => {
		mockGetStudyPackItemDetail.mockResolvedValue(listeningDetail);
		mockFetchStudyPackItemAudio.mockResolvedValue("blob:audio-sim");

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={listeningItem}
				activeTab="sim"
				onTabChange={vi.fn()}
			/>,
		);

		await waitFor(() => {
			expect(mockFetchStudyPackItemAudio).toHaveBeenCalledWith(
				"pack-1",
				"item-listen",
				expect.any(AbortSignal),
			);
		});

		const simAudioTake = await screen.findByTestId("quiz-audio-player");
		expect(simAudioTake.getAttribute("src")).toBe("blob:audio-sim");
		expect(simAudioTake.getAttribute("aria-label")).toBe("Bài nghe");
		expect(screen.queryByText(/library-part1\.mp3/)).toBeNull();
		expect(screen.queryByText(/🔊/)).toBeNull();

		// Answer question B (Library) and submit simulation
		const libraryRadio = await screen.findByRole("radio", { name: /Library/ });
		fireEvent.click(libraryRadio);
		submitAttempt();

		const correctCount = await screen.findByTestId("attempt-correct-count");
		expect(correctCount.textContent?.trim()).toBe("1");
		expect(screen.getByText(/trên tổng 1 câu/)).toBeTruthy();
		expect(screen.getByTestId("transcript-speaker").textContent).toBe(
			"Receptionist:",
		);
		expect(screen.getByTestId("transcript-body").textContent).toBe(
			"Receptionist: Welcome to Central Library.",
		);
		const simAudioReview = screen.getByTestId("quiz-audio-player");
		expect(simAudioReview.getAttribute("aria-label")).toBe("Bài nghe");
		expect(screen.queryByText(/library-part1\.mp3/)).toBeNull();
		expect(screen.queryByText(/🔊/)).toBeNull();
	});

	it("opens the student screen over the page and returns to the key tab on close", async () => {
		mockGetStudyPackItemDetail.mockResolvedValue(readingDetail);
		const onTabChange = vi.fn();

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={readingItem}
				activeTab="sim"
				onTabChange={onTabChange}
			/>,
		);

		const overlay = await screen.findByRole("dialog", {
			name: /Xem trước phía học viên/,
		});
		expect(
			overlay.querySelector('[data-slot="quiz-take-layout"]'),
		).not.toBeNull();
		fireEvent.click(within(overlay).getByRole("button", { name: "Đóng" }));
		expect(onTabChange).toHaveBeenCalledWith("key");
	});

	it("shows error state with retry button when detail query fails", async () => {
		mockGetStudyPackItemDetail
			.mockRejectedValueOnce(new Error("boom"))
			.mockResolvedValueOnce(readingDetail);

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={readingItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		expect(
			await screen.findByText("Không tải được chi tiết bài tập này."),
		).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: "Thử lại" }));
		expect(
			await screen.findByText("Reading Passage 1: Urban Trees"),
		).toBeTruthy();
	});

	it("renders rich-text HTML exerciseNote cleanly and skips auto audio fetch in Làm thử for non-listening items", async () => {
		mockGetStudyPackItemDetail.mockResolvedValue({
			...readingDetail,
			hasAudio: true,
			exerciseNote: "<p><strong>Mẹo đọc:</strong> Tìm từ khoá trước</p>",
		});

		const { container } = renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={readingItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		await screen.findByText("Mẹo đọc:");
		expect(container.textContent).not.toContain("<strong>");

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={readingItem}
				activeTab="sim"
				onTabChange={vi.fn()}
			/>,
		);

		await screen.findAllByRole("button", { name: "Nộp bài" });
		expect(mockFetchStudyPackItemAudio).not.toHaveBeenCalled();
	});

	it("preserves MCQ choices in Làm thử when detail.type is empty, supports blank-stem answerable questions, and revokes aborted audio fetches", async () => {
		mockGetStudyPackItemDetail.mockResolvedValue({
			...readingDetail,
			type: "",
			intro: "<p><strong>Hướng dẫn HTML</strong></p>",
			prompt: "<p>Yêu cầu đề HTML</p>",
			passage: "<p>Đoạn văn HTML</p>",
			transcript: "",
			questions: [
				{
					stem: "",
					opts: ["Option X", "Option Y"],
					answer: "B",
					alts: "",
					type: "mcq",
					pin: null,
					explanation: "",
				},
			],
		});

		const { container } = renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={{ ...readingItem, type: "" }}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		await screen.findByText("Hướng dẫn HTML");
		expect(container.textContent).not.toContain("<strong>");
		expect(container.textContent).not.toContain("<p>");
		const simView = renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={{ ...readingItem, type: "" }}
				activeTab="sim"
				onTabChange={vi.fn()}
			/>,
		);
		expect(
			await simView.findByRole("radio", { name: /Option X/ }),
		).toBeTruthy();

		// Aborted in-flight audio request must revoke its resolved blob URL
		let resolveAudio!: (url: string) => void;
		let capturedSignal: AbortSignal | undefined;
		mockGetStudyPackItemDetail.mockResolvedValue(listeningDetail);
		mockFetchStudyPackItemAudio.mockImplementationOnce(
			(_packId, _itemId, signal) => {
				capturedSignal = signal;
				return new Promise<string>((resolve) => {
					resolveAudio = resolve;
				});
			},
		);

		const revokeSpy = vi.fn();
		Object.defineProperty(URL, "revokeObjectURL", {
			writable: true,
			configurable: true,
			value: revokeSpy,
		});

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={listeningItem}
					activeTab="sim"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);

		await waitFor(() => {
			expect(mockFetchStudyPackItemAudio).toHaveBeenCalledTimes(1);
		});

		rerender(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={readingItem}
					activeTab="key"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);
		expect(capturedSignal?.aborted).toBe(true);

		resolveAudio("blob:aborted-url");
		await waitFor(() => {
			expect(revokeSpy).toHaveBeenCalledWith("blob:aborted-url");
		});
	});

	it("renders numbered EN/VI sentence list in Đề & Đáp án tab and the student shadowing screen without recording in Làm thử tab", async () => {
		const shadowItem: StudyPackItemView = {
			id: "item-shadow",
			dayIndex: 2,
			position: 0,
			sourceKind: "org_prompt",
			sourceId: "ap-shadow-1",
			title: "Buổi 2 — Do You Speak English?",
			skill: "listening",
			part: "s1",
			type: "shadowing",
			level: "IELTS First Step",
			status: "ready",
			note: "",
		};
		const shadowDetail: StudyPackItemDetailView = {
			...shadowItem,
			band: "",
			source: "First Step",
			prompt: "",
			intro: "Nghe và nói đuổi.",
			passage: "",
			transcript: "",
			audioName: "",
			hasAudio: false,
			imageUrl: "",
			optionBank: [],
			exerciseNote: "",
			questions: [
				{
					stem: "Excuse me. Do you speak English?",
					translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
					opts: null,
					answer: "",
					alts: "",
					type: "shadowing",
				},
				{
					stem: "Yes, a little.",
					translation: "Có, một chút.",
					opts: null,
					answer: "",
					alts: "",
					type: "shadowing",
				},
			],
		};

		mockGetStudyPackItemDetail.mockResolvedValue(shadowDetail);

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={shadowItem}
					activeTab="key"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);

		expect(
			await screen.findByText(/Danh sách câu shadowing \(2\)/i),
		).toBeTruthy();
		expect(screen.getByText("Excuse me. Do you speak English?")).toBeTruthy();
		expect(
			screen.getByText("Xin lỗi. Bạn có nói tiếng Anh không?"),
		).toBeTruthy();
		expect(
			screen.queryByText(/Bài tập này chưa có danh sách câu hỏi tự chấm/i),
		).toBeNull();

		rerender(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={shadowItem}
					activeTab="sim"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);

		expect(await screen.findByTestId("shadowing-sentence-pos")).toBeTruthy();
		fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));
		expect(screen.getByText(/Bản xem trước không ghi âm/)).toBeTruthy();
		expect(screen.queryByTestId("shadowing-mic-disabled-hint")).toBeNull();

		// Typed check works & resets immediately via Làm lại từ đầu
		fireEvent.click(
			screen.getByRole("button", { name: /Gõ câu để kiểm tra/i }),
		);
		fireEvent.change(screen.getByLabelText(/Gõ lại câu bạn vừa nói/i), {
			target: { value: "Excuse me do you speak English" },
		});
		fireEvent.click(screen.getByRole("button", { name: /Chấm thử/i }));
		expect(screen.getByTestId("shadowing-score").textContent).toBe("100%");

		// Cùng nút và cùng bước xác nhận như màn làm bài của học viên.
		fireEvent.click(screen.getByRole("button", { name: /Xóa tiến độ/i }));
		const confirmReset = within(screen.getByRole("alertdialog")).getAllByRole(
			"button",
		);
		fireEvent.click(confirmReset[confirmReset.length - 1] as HTMLElement);
		expect(screen.queryByTestId("shadowing-score")).toBeNull();
	});

	it("renders reading passage illustration inside Nội dung bài đọc without duplicating top diagram image", async () => {
		const illustratedItem: StudyPackItemView = {
			...readingItem,
			id: "item-read-disney",
			title: "Buổi 1 — Disney will open theme park in Middle East",
			type: "tfng",
		};
		mockGetStudyPackItemDetail.mockResolvedValueOnce({
			...readingDetail,
			...illustratedItem,
			imageUrl: "/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
		});

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={illustratedItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		const img = await screen.findByRole("img", {
			name: "Hình minh hoạ Buổi 1 — Disney will open theme park in Middle East",
		});
		expect(img).toBeTruthy();
		expect(screen.getAllByRole("img")).toHaveLength(1);
	});

	it("renders WordBankCard in Hướng dẫn when Vocabulary Gap-fill intro contains Chunks:", async () => {
		const vocabItem: StudyPackItemView = {
			...readingItem,
			id: "item-vocab-chunks",
			title: "Vocabulary Gap-fill: Housing",
			skill: "vocabulary",
			part: "v1",
			type: "gap",
		};
		mockGetStudyPackItemDetail.mockResolvedValueOnce({
			...readingDetail,
			...vocabItem,
			passage: "",
			optionBank: [],
			intro: [
				"1.1 Complete each sentence with a suitable chunk from the Word Bank.",
				"Chunks: live in a large house / an apartment · share the rent and other expenses · expand the dining area",
			].join("\n"),
			questions: [
				{
					stem: "My flatmate and I ____ every month.",
					opts: null,
					answer: "share the rent and other expenses",
					alts: "",
					type: "gap",
				},
			],
		});

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={vocabItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		const card = await screen.findByTestId("word-bank-card");
		expect(card.textContent).toContain("3 cụm");
		expect(card.textContent).toContain("live in a large house / an apartment");
		expect(
			screen.getByText(
				"1.1 Complete each sentence with a suitable chunk from the Word Bank.",
			),
		).toBeTruthy();
		expect(screen.queryByText(/Chunks: live in a large house/)).toBeNull();
	});

	it("renders classify StudyPackItemViewer with ClassifyPreviewBoard in Đề & Đáp án tab without raw tabs", async () => {
		const classifyItem: StudyPackItemView = {
			...readingItem,
			id: "item-classify",
			title: "4.2 Vowel sounds /eɪ/ /ɒ/",
			skill: "vocabulary",
			part: "v1",
			type: "classify",
		};
		mockGetStudyPackItemDetail.mockResolvedValueOnce({
			...readingDetail,
			...classifyItem,
			passage: "",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			questions: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: "classify",
					explanation: "<p>Chứa nguyên âm đôi /eɪ/.</p>",
				},
				{
					stem: "rock",
					opts: null,
					answer: "B",
					alts: "",
					type: "classify",
				},
			],
		});

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={classifyItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		const board = await screen.findByTestId("classify-board");
		expect(board.textContent).toContain("place");
		expect(board.textContent).toContain("say");
		expect(board.textContent).not.toContain("\t");
		expect(screen.getByText("Chứa nguyên âm đôi /eɪ/.")).toBeTruthy();
	});

	it("renders flat mixed-type library_test_part starting with classify without pulling tfng questions into Từ chưa gán cột", async () => {
		const mixedFlatItem: StudyPackItemView = {
			...readingItem,
			id: "item-mixed-flat",
			sourceKind: "library_test_part",
			sourceId: "lib-part-flat-1",
			title: "Part 1: Mixed Classify + TFNG (Flat)",
			skill: "reading",
			part: "p1",
			type: "classify",
		};
		mockGetStudyPackItemDetail.mockResolvedValueOnce({
			...readingDetail,
			...mixedFlatItem,
			passage: "",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			questions: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: "classify",
				},
				{
					stem: "rock",
					opts: null,
					answer: "B",
					alts: "",
					type: "classify",
				},
				{
					stem: "The earth orbits the sun.",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
				},
				{
					stem: "Water freezes at 100°C.",
					opts: null,
					answer: "FALSE",
					alts: "",
					type: "tfng",
				},
			],
		});

		const { container } = renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={mixedFlatItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		expect(
			await screen.findByText("Part 1: Mixed Classify + TFNG (Flat)"),
		).toBeTruthy();
		expect(screen.queryByText(/Từ chưa gán cột/)).toBeNull();
		expect(screen.queryByTestId("classify-board")).toBeNull();
		const questionSection = screen.getByRole("region", {
			name: "Danh sách câu hỏi và đáp án",
		});
		expect(questionSection.textContent).toContain("say");
		expect(questionSection.textContent).toContain("/eɪ/");
		expect(questionSection.textContent).toContain("rock");
		expect(questionSection.textContent).toContain("/ɒ/");
		expect(questionSection.textContent).toContain("The earth orbits the sun.");
		expect(questionSection.textContent).toContain("TRUE");
		expect(questionSection.textContent).toContain("Water freezes at 100°C.");
		expect(questionSection.textContent).toContain("FALSE");
		expect(container.textContent).not.toContain("\t");
		expect(screen.getAllByText("Đáp án đúng:")).toHaveLength(2);
		expect(screen.getAllByText("Đáp án đúng")).toHaveLength(2);
	});

	it("renders grouped mixed library_test_part (classify + tfng) per group without leaking tfng into Từ chưa gán cột", async () => {
		const mixedGroupedItem: StudyPackItemView = {
			...readingItem,
			id: "item-mixed-grouped",
			sourceKind: "library_test_part",
			sourceId: "lib-part-grouped-1",
			title: "Part 1: Mixed Classify + TFNG (Grouped)",
			skill: "reading",
			part: "p1",
			type: "classify",
		};
		mockGetStudyPackItemDetail.mockResolvedValueOnce({
			...readingDetail,
			...mixedGroupedItem,
			passage: "",
			optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
			questions: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: "classify",
				},
				{
					stem: "rock",
					opts: null,
					answer: "B",
					alts: "",
					type: "classify",
				},
				{
					stem: "The sky is blue.",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
				},
				{
					stem: "Fish breathe fire.",
					opts: null,
					answer: "FALSE",
					alts: "",
					type: "tfng",
				},
			],
			groups: [
				{
					id: "g-classify",
					type: "classify",
					instruction: "Sort words into vowel columns.",
					startIndex: 0,
					count: 2,
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					answersInline: false,
					splitContent: false,
					dragDrop: true,
				},
				{
					id: "g-tfng",
					type: "tfng",
					instruction: "Decide TRUE or FALSE.",
					startIndex: 2,
					count: 2,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
			],
		});

		renderWithQuery(
			<StudyPackItemViewer
				packId="pack-1"
				item={mixedGroupedItem}
				activeTab="key"
				onTabChange={vi.fn()}
			/>,
		);

		const board = await screen.findByTestId("classify-board");
		expect(board.textContent).toContain("say");
		expect(board.textContent).toContain("rock");
		expect(board.textContent).not.toContain("The sky is blue.");
		expect(board.textContent).not.toContain("Fish breathe fire.");
		expect(screen.queryByText(/Từ chưa gán cột/)).toBeNull();
		expect(screen.getByText("The sky is blue.")).toBeTruthy();
		expect(screen.getByText("Fish breathe fire.")).toBeTruthy();
	});

	it("renders grouped library_exercise with empty top-level optionBank in both Đề & Đáp án and Làm thử simulation", async () => {
		const groupedExItem: StudyPackItemView = {
			...readingItem,
			id: "item-grouped-ex-classify",
			sourceKind: "library_exercise",
			sourceId: "lib-ex-grouped-1",
			title: "Grouped Classify Exercise",
			skill: "vocabulary",
			part: "v1",
			type: "classify",
		};
		const groupedExDetail: StudyPackItemDetailView = {
			...readingDetail,
			...groupedExItem,
			passage: "",
			intro: "",
			prompt: "",
			optionBank: [],
			questions: [
				{
					stem: "say",
					opts: null,
					answer: "A",
					alts: "",
					type: "classify",
					explanation: "<p>Có âm /eɪ/.</p>",
				},
				{
					stem: "rock",
					opts: null,
					answer: "B",
					alts: "",
					type: "classify",
				},
			],
			groups: [
				{
					id: "g1",
					type: "classify",
					instruction: "<p>Xếp từ vào cột phù hợp.</p>",
					startIndex: 0,
					count: 2,
					optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
					answersInline: false,
					splitContent: false,
					dragDrop: true,
				},
			],
		};
		mockGetStudyPackItemDetail.mockResolvedValue(groupedExDetail);

		const client = new QueryClient({
			defaultOptions: { queries: { retry: false } },
		});
		const { rerender } = render(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={groupedExItem}
					activeTab="key"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);

		const keyBoard = await screen.findByTestId("classify-board");
		expect(keyBoard.textContent).toContain("/eɪ/");
		expect(keyBoard.textContent).toContain("place");
		expect(keyBoard.textContent).toContain("say");
		expect(keyBoard.textContent).toContain("/ɒ/");
		expect(keyBoard.textContent).toContain("hot");
		expect(keyBoard.textContent).toContain("rock");
		expect(keyBoard.textContent).not.toContain("\t");
		expect(screen.queryByText("Chưa có cột phân loại.")).toBeNull();
		expect(screen.getByText("→ /eɪ/")).toBeTruthy();

		rerender(
			<QueryClientProvider client={client}>
				<StudyPackItemViewer
					packId="pack-1"
					item={groupedExItem}
					activeTab="sim"
					onTabChange={vi.fn()}
				/>
			</QueryClientProvider>,
		);

		const simBoard = await screen.findByTestId("classify-board");
		expect(simBoard.textContent).toContain("/eɪ/");
		expect(simBoard.textContent).toContain("/ɒ/");
		expect(screen.queryByText("Chưa có cột phân loại.")).toBeNull();

		fireEvent.click(screen.getByTestId("classify-word-chip-0"));
		fireEvent.click(screen.getByTestId("classify-col-place-btn-A"));
		fireEvent.click(screen.getByTestId("classify-word-chip-1"));
		fireEvent.click(screen.getByTestId("classify-col-place-btn-B"));
		submitAttempt();

		expect(
			(await screen.findByTestId("attempt-correct-count")).textContent,
		).toBe("2");
		const compactText =
			screen.getByTestId("attempt-compact-list").textContent ?? "";
		expect(compactText).toContain("/eɪ/");
		expect(compactText).toContain("/ɒ/");
		expect(compactText).not.toContain("\t");
		expect(compactText).not.toMatch(/\bĐáp án:\s*[AB]\b/);
	});
});
