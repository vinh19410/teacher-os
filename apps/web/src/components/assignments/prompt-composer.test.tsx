// @vitest-environment jsdom

import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";

const uploadAudioMock = vi.fn();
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
	uploadAudioMock.mockReset();
});

import { emptyComposer } from "./assignment-presets";
import { PromptComposer } from "./prompt-composer";

function readingComposer() {
	return {
		skill: "reading",
		part: "p1",
		type: "tfng",
		band: "7.0",
		...emptyComposer("reading", "tfng"),
		title: "Passage 1 TFNG",
	};
}

describe("PromptComposer lockPart (phase-03 Task 3.2)", () => {
	it("mặc định (không lockPart) vẫn render ChipFilter skill/part như cũ", () => {
		const html = renderToStaticMarkup(
			<PromptComposer
				value={readingComposer()}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(html).toContain("Kỹ năng");
		expect(html).toContain("Writing");
		expect(html).toContain("Listening");
		expect(html).toContain("Speaking");
		expect(html).toContain("Passage 2");
		expect(html).toContain("Passage 3");
		expect(html).toContain('aria-pressed="true"');
	});

	it("lockPart: chip tĩnh skill/part, không ChipFilter đổi skill/part", () => {
		const html = renderToStaticMarkup(
			<PromptComposer
				value={readingComposer()}
				showErrors={false}
				status="ready"
				lockPart
				onFieldChange={vi.fn()}
			/>,
		);
		// Label tĩnh từ value: đúng skill + part của slot.
		expect(html).toContain("Reading");
		expect(html).toContain("Passage 1");
		// Không còn chip đổi skill/part: option các skill/part khác biến mất.
		expect(html).not.toContain("Writing");
		expect(html).not.toContain("Listening");
		expect(html).not.toContain("Speaking");
		expect(html).not.toContain("Passage 2");
		expect(html).not.toContain("Passage 3");
		// Dạng câu hỏi vẫn đổi được (ChipFilter type giữ nguyên).
		expect(html).toContain("True / False / NG");
	});
});

describe("PromptComposer — lựa chọn Khác", () => {
	function renderComposer(skill: string, part: string, type: string) {
		const onFieldChange = vi.fn();
		render(
			<PromptComposer
				value={{
					skill,
					part,
					type,
					band: "7.0",
					...emptyComposer(skill, type),
				}}
				showErrors={false}
				status="ready"
				onFieldChange={onFieldChange}
			/>,
		);
		return onFieldChange;
	}
	const clickOther = (row: string) =>
		fireEvent.click(
			within(screen.getByRole("group", { name: row })).getByRole("button", {
				name: "Khác",
			}),
		);

	it.each([
		["writing", "task1", "chart", "Dạng bài", "Dạng đề"],
		["reading", "p1", "tfng", "Phần thi", "Dạng câu hỏi"],
		["listening", "s1", "form", "Phần thi", "Dạng câu hỏi"],
		["speaking", "part1", "work", "Phần thi", "Dạng đề"],
		["grammar", "g1", "mcq", "Phần thi", "Dạng câu hỏi"],
		["vocabulary", "v1", "mcq", "Phần thi", "Dạng câu hỏi"],
	])(
		"%s: chọn được Khác ở cả hai hàng",
		(skill, part, type, partRow, typeRow) => {
			const onFieldChange = renderComposer(skill, part, type);
			clickOther(partRow);
			expect(onFieldChange).toHaveBeenLastCalledWith({
				part: `${skill}_other`,
				type: "other",
			});
			clickOther(typeRow);
			expect(onFieldChange).toHaveBeenLastCalledWith({ type: "other" });
		},
	);

	it("khối Writing đi kèm: chọn được Khác ở cả hai hàng và giữ nguyên đề bài", () => {
		const onFieldChange = vi.fn();
		const prompt = "<p>Write about your city.</p>";
		render(
			<PromptComposer
				value={{
					...readingComposer(),
					writing: { part: "task2", type: "discuss", prompt },
				}}
				showErrors={false}
				status="ready"
				onFieldChange={onFieldChange}
			/>,
		);
		clickOther("Dạng bài Writing");
		expect(onFieldChange).toHaveBeenLastCalledWith({
			writing: { part: "writing_other", type: "other", prompt },
		});
		clickOther("Dạng đề Writing");
		expect(onFieldChange).toHaveBeenLastCalledWith({
			writing: { part: "task2", type: "other", prompt },
		});
	});
});

describe("PromptComposer showExplanation (#571)", () => {
	it("render ô Giải thích câu 1 cho kỹ năng chấm tự động (reading, grammar) và ẩn ở writing", () => {
		const readingHtml = renderToStaticMarkup(
			<PromptComposer
				value={readingComposer()}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(readingHtml).toContain("Giải thích câu 1");

		const grammarHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "grammar",
					part: "g1",
					type: "mcq",
					band: "6.5",
					...emptyComposer("grammar", "mcq"),
					title: "Grammar MCQ",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(grammarHtml).toContain("Giải thích câu 1");

		const writingHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "writing",
					part: "task2",
					type: "discuss",
					band: "7.0",
					...emptyComposer("writing", "discuss"),
					title: "Writing Task 2",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(writingHtml).not.toContain("Giải thích câu");
	});
});

describe("PromptComposer — optional Writing section on auto skills (#574)", () => {
	it("shows 'Thêm phần Writing' on auto skills when !lockPart, hides on writing/speaking and when lockPart=true", () => {
		const autoHtml = renderToStaticMarkup(
			<PromptComposer
				value={readingComposer()}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(autoHtml).toContain("Thêm phần Writing");

		const lockedHtml = renderToStaticMarkup(
			<PromptComposer
				value={readingComposer()}
				showErrors={false}
				status="ready"
				lockPart
				onFieldChange={vi.fn()}
			/>,
		);
		expect(lockedHtml).not.toContain("Thêm phần Writing");

		const withWritingHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					...readingComposer(),
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Write about urbanization.</p>",
					},
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(withWritingHtml).toContain("Phần Writing đi kèm");
		expect(withWritingHtml).toContain("Bỏ phần Writing");
	});
});

describe("PromptComposer writing type selection (#577)", () => {
	it("không chọn sẵn dạng đề nào khi type rỗng và hiển thị lỗi khi showErrors=true", () => {
		const htmlNoErrors = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "writing",
					part: "task2",
					type: "",
					band: "7.0",
					...emptyComposer("writing", ""),
					title: "Writing Task 2",
				}}
				showErrors={false}
				status="ready"
				errors={{ type: "Chọn dạng đề trước khi lưu sẵn sàng giao." }}
				onFieldChange={vi.fn()}
			/>,
		);
		expect(htmlNoErrors).toContain("Discuss both views");
		expect(htmlNoErrors).toContain("Opinion");
		expect(htmlNoErrors).toContain("Advantages");
		expect(htmlNoErrors).toContain("Problem / Solution");
		expect(htmlNoErrors).not.toMatch(
			/aria-pressed="true"[^>]*>Discuss both views/,
		);
		expect(htmlNoErrors).not.toMatch(/aria-pressed="true"[^>]*>Opinion/);
		expect(htmlNoErrors).not.toMatch(/aria-pressed="true"[^>]*>Advantages/);
		expect(htmlNoErrors).not.toMatch(
			/aria-pressed="true"[^>]*>Problem \/ Solution/,
		);
		expect(htmlNoErrors).not.toContain(
			"Chọn dạng đề trước khi lưu sẵn sàng giao.",
		);

		const htmlWithErrors = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "writing",
					part: "task2",
					type: "",
					band: "7.0",
					...emptyComposer("writing", ""),
					title: "Writing Task 2",
				}}
				showErrors={true}
				status="ready"
				errors={{ type: "Chọn dạng đề trước khi lưu sẵn sàng giao." }}
				onFieldChange={vi.fn()}
			/>,
		);
		expect(htmlWithErrors).toContain(
			"Chọn dạng đề trước khi lưu sẵn sàng giao.",
		);
	});

	it("kích hoạt chip khi type được chọn", () => {
		const html = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "writing",
					part: "task2",
					type: "discuss",
					band: "7.0",
					...emptyComposer("writing", "discuss"),
					title: "Writing Task 2",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(html).toMatch(/aria-pressed="true"[^>]*>Discuss both views/);
		expect(html).toMatch(/aria-pressed="false"[^>]*>Opinion/);
	});

	it("renders SpeakingWordBankEditor and Speaking note guidance only when skill is speaking", () => {
		const speakingHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "speaking",
					part: "part1",
					type: "hometown",
					band: "7.0",
					...emptyComposer("speaking", "hometown"),
					title: "Speaking Part 1",
					wordBank: ["born and raised in …", "vibrant city"],
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(speakingHtml).toContain('id="assignment-field-wordBank"');
		expect(speakingHtml).toContain("Word Bank — Chunks gợi ý");
		expect(speakingHtml).toContain("vibrant city");
		expect(speakingHtml).toContain("Answer key:");

		const readingHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "reading",
					part: "p1",
					type: "tfng",
					band: "7.0",
					...emptyComposer("reading", "tfng"),
					title: "Reading TFNG",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(readingHtml).not.toContain('id="assignment-field-wordBank"');
	});
});

describe("PromptComposer — reading passage illustration input", () => {
	it("shows illustration section on normal reading, renders preview + clear button, and hides on diagram/listening", () => {
		const normalReadingHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					...readingComposer(),
					imageUrl: "/public/library-images/hw-abc.webp",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(normalReadingHtml).toContain(
			'data-testid="composer-reading-illustration-section"',
		);
		expect(normalReadingHtml).toContain("Ảnh minh hoạ bài đọc (tuỳ chọn)");
		expect(normalReadingHtml).toContain("Tải ảnh từ máy");
		expect(normalReadingHtml).toContain("Xoá ảnh");
		expect(normalReadingHtml).toContain(
			'data-testid="reading-passage-illustration"',
		);

		const diagramHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "reading",
					part: "p1",
					type: "diagram",
					band: "7.0",
					...emptyComposer("reading", "diagram"),
					title: "Reading Diagram",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(diagramHtml).not.toContain(
			'data-testid="composer-reading-illustration-section"',
		);

		const listeningHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "listening",
					part: "s1",
					type: "form",
					band: "7.0",
					...emptyComposer("listening", "form"),
					title: "Listening Form",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(listeningHtml).not.toContain(
			'data-testid="composer-reading-illustration-section"',
		);
	});

	it("uploads Listening audio via composer-audio-input and calls onFieldChange with audioFileId + audioName", async () => {
		const fileId = "123e4567-e89b-12d3-a456-426614174000.mp3";
		uploadAudioMock.mockImplementation(
			async (
				file: File,
				options?: { onProgress?: (percent: number) => void },
			) => {
				options?.onProgress?.(60);
				return {
					audioFileId: fileId,
					audioName: file.name,
					contentType: "audio/mpeg",
					sizeBytes: file.size,
				};
			},
		);
		const onFieldChange = vi.fn();

		render(
			<PromptComposer
				value={{
					skill: "listening",
					part: "s1",
					type: "form",
					band: "6.5",
					...emptyComposer("listening", "form"),
					title: "Listening upload test",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={onFieldChange}
			/>,
		);

		const input = screen.getByTestId(
			"composer-audio-input",
		) as HTMLInputElement;
		const file = new File(["ID3"], "section1-real.mp3", { type: "audio/mpeg" });
		fireEvent.change(input, { target: { files: [file] } });

		await waitFor(() => {
			expect(onFieldChange).toHaveBeenCalledWith({
				audioFileId: fileId,
				audioName: "section1-real.mp3",
			});
		});
	});

	it("renders composer-listening-audio-player for uploaded audioFileId and for savedPromptId + hasSavedAudio", () => {
		const tempHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "listening",
					part: "s1",
					type: "form",
					band: "6.5",
					...emptyComposer("listening", "form"),
					title: "Temp audio",
					audioFileId: "123e4567-e89b-12d3-a456-426614174000.mp3",
					audioName: "temp.mp3",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(tempHtml).toContain('data-testid="composer-listening-audio-player"');
		expect(tempHtml).toContain(
			"/api/assignments/audio/123e4567-e89b-12d3-a456-426614174000.mp3",
		);
		expect(tempHtml).not.toContain(
			'data-testid="composer-missing-audio-warning"',
		);

		const savedHtml = renderToStaticMarkup(
			<PromptComposer
				value={{
					skill: "listening",
					part: "s1",
					type: "form",
					band: "6.5",
					...emptyComposer("listening", "form"),
					title: "Saved audio",
					audioName: "saved.mp3",
					hasSavedAudio: true,
					savedPromptId: "prompt-listen-1",
				}}
				showErrors={false}
				status="ready"
				onFieldChange={vi.fn()}
			/>,
		);
		expect(savedHtml).toContain(
			'data-testid="composer-listening-audio-player"',
		);
		expect(savedHtml).toContain(
			"/api/assignments/prompts/prompt-listen-1/audio",
		);
	});

	it("renders composer-missing-audio-warning when audioName exists without real audio and clears fields on Gỡ file", () => {
		const onFieldChange = vi.fn();

		render(
			<PromptComposer
				value={{
					skill: "listening",
					part: "s1",
					type: "form",
					band: "6.5",
					...emptyComposer("listening", "form"),
					title: "Broken legacy",
					audioName: "missing.mp3",
					hasSavedAudio: false,
				}}
				showErrors={false}
				status="ready"
				onFieldChange={onFieldChange}
			/>,
		);

		expect(
			screen.getByTestId("composer-missing-audio-warning").textContent,
		).toContain("chưa có file âm thanh trên hệ thống");
		expect(screen.queryByTestId("composer-listening-audio-player")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "Gỡ file" }));
		expect(onFieldChange).toHaveBeenCalledWith({
			audioFileId: null,
			audioName: "",
			hasSavedAudio: false,
		});
	});
});

describe("PromptComposer — classify skill & hybrid writing coverage", () => {
	it("shows Phân loại cột chip on all 4 auto-gradable skills, hides on writing/speaking, and preserves hybrid writing (#574)", () => {
		for (const [skill, part] of [
			["listening", "s1"],
			["vocabulary", "v1"],
			["grammar", "g1"],
			["reading", "p1"],
		] as const) {
			cleanup();
			render(
				<PromptComposer
					value={{
						skill,
						part,
						type: "classify",
						band: "6.5",
						...emptyComposer(skill, "classify"),
						optionBank: ["/eɪ/\tplace", "/ɒ/\thot"],
						writing: {
							part: "task2",
							type: "discuss",
							prompt: "<p>Write a summary.</p>",
						},
					}}
					showErrors={false}
					status="ready"
					onFieldChange={vi.fn()}
				/>,
			);
			expect(
				screen.getByRole("button", { name: "Phân loại cột" }),
			).toBeTruthy();
			expect(screen.getByTestId("classify-editor")).toBeTruthy();
			expect(screen.getByTestId("composer-writing-section")).toBeTruthy();
		}

		for (const [skill, part, type] of [
			["writing", "task2", "discuss"],
			["speaking", "part1", "hometown"],
		] as const) {
			cleanup();
			render(
				<PromptComposer
					value={{
						skill,
						part,
						type,
						band: "6.5",
						...emptyComposer(skill, type),
					}}
					showErrors={false}
					status="ready"
					onFieldChange={vi.fn()}
				/>,
			);
			expect(
				screen.queryByRole("button", { name: "Phân loại cột" }),
			).toBeNull();
		}
	});
});
