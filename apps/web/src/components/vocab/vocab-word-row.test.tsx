// @vitest-environment jsdom
import type { VocabTeacherWord } from "@teacher-os/api/contracts";
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { VocabWordRow } from "./vocab-word-row";

function makeWord(overrides: Partial<VocabTeacherWord> = {}): VocabTeacherWord {
	return {
		id: "w-1",
		deckId: "deck-1",
		word: "resilient",
		entryType: "word",
		ipa: "/rɪˈzɪl.i.ənt/",
		pos: "adj.",
		translation: "kiên cường",
		example: "She is resilient.",
		audioKey: null,
		audioUrl: null,
		imageKey: null,
		imageUrl: null,
		synonyms: ["tough"],
		sortOrder: 0,
		...overrides,
	};
}

describe("VocabWordRow (#1149 synonyms, audio preview/delete, image preview/upload/delete)", () => {
	const originalCreateObjectURL = URL.createObjectURL;
	const originalRevokeObjectURL = URL.revokeObjectURL;

	beforeEach(() => {
		URL.createObjectURL = vi.fn(() => "blob:http://localhost/mock-media");
		URL.revokeObjectURL = vi.fn();
		vi.spyOn(globalThis, "fetch").mockResolvedValue(
			new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
		);
		vi.spyOn(HTMLMediaElement.prototype, "play").mockResolvedValue(undefined);
		vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => {});
	});

	afterEach(() => {
		cleanup();
		vi.restoreAllMocks();
		URL.createObjectURL = originalCreateObjectURL;
		URL.revokeObjectURL = originalRevokeObjectURL;
	});

	it("manages synonym chips (add via comma/Enter, remove, auto-commit draft on Save)", async () => {
		const onSave = vi.fn(async () => undefined);
		render(
			<VocabWordRow
				row={makeWord()}
				saving={false}
				onSave={onSave}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		expect(
			screen.getByTestId("vocab-synonyms-chips-w-1").textContent,
		).toContain("tough");

		const synInput = screen.getByTestId("vocab-synonyms-w-1");
		// Comma-separated input commits chips immediately
		fireEvent.change(synInput, {
			target: { value: "adaptable, TOUGH, strong," },
		});
		expect(
			screen.getByTestId("vocab-synonyms-chips-w-1").textContent,
		).toContain("adaptable");
		expect(
			screen.getByTestId("vocab-synonyms-chips-w-1").textContent,
		).toContain("strong");

		// Remove chip "tough"
		fireEvent.click(screen.getByTestId("vocab-remove-synonym-w-1-tough"));
		expect(screen.queryByTestId("vocab-remove-synonym-w-1-tough")).toBeNull();

		// Leave un-committed draft text and click Save -> auto-commits into synonyms payload
		fireEvent.change(synInput, { target: { value: "hardy" } });
		fireEvent.click(screen.getByTestId("vocab-save-word-w-1"));

		await waitFor(() => {
			expect(onSave).toHaveBeenCalledTimes(1);
		});
		expect(onSave).toHaveBeenCalledWith(
			expect.objectContaining({
				synonyms: ["adaptable", "strong", "hardy"],
			}),
		);
	});

	it("uploads valid image, shows preview thumbnail, and invokes delete audio/image callbacks", async () => {
		const onDeleteAudio = vi.fn(async () => "ok" as const);
		const onUploadImage = vi.fn(async () => "ok" as const);
		const onDeleteImage = vi.fn(async () => "ok" as const);

		render(
			<VocabWordRow
				row={makeWord({
					audioKey: "vocab/org/w-1/a.mp3",
					imageKey: "vocab-img/org/w-1/p.png",
				})}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onDeleteAudio={onDeleteAudio}
				onUploadImage={onUploadImage}
				onDeleteImage={onDeleteImage}
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("vocab-image-preview-w-1")).toBeTruthy();
		});

		fireEvent.click(screen.getByTestId("vocab-delete-audio-w-1"));
		expect(onDeleteAudio).toHaveBeenCalledWith("w-1");

		fireEvent.click(screen.getByTestId("vocab-delete-image-w-1"));
		expect(onDeleteImage).toHaveBeenCalledWith("w-1");

		const imgInput = screen.getByTestId(
			"vocab-image-input-w-1",
		) as HTMLInputElement;

		// Reject SVG
		const svgFile = new File(["<svg/>"], "bad.svg", { type: "image/svg+xml" });
		fireEvent.change(imgInput, { target: { files: [svgFile] } });
		expect(onUploadImage).not.toHaveBeenCalled();

		// Accept PNG
		const pngFile = new File(
			[new Uint8Array([0x89, 0x50, 0x4e, 0x47])],
			"pic.png",
			{
				type: "image/png",
			},
		);
		fireEvent.change(imgInput, { target: { files: [pngFile] } });
		expect(onUploadImage).toHaveBeenCalledWith("w-1", pngFile);
	});

	it("aborts in-flight preview audio fetch on toggle or unmount without playing or leaking blob URL", async () => {
		const playSpy = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		const fetchMock = vi.mocked(globalThis.fetch);

		let capturedAudioSignal: AbortSignal | undefined;
		let resolveAudioFetch: ((res: Response) => void) | undefined;
		fetchMock.mockImplementation((input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.endsWith("/audio")) {
				return new Promise<Response>((resolve) => {
					capturedAudioSignal = init?.signal ?? undefined;
					resolveAudioFetch = resolve;
				});
			}
			return Promise.resolve(
				new Response(new Uint8Array([1, 2, 3]), { status: 200 }),
			);
		});

		const { unmount } = render(
			<VocabWordRow
				row={makeWord({
					audioKey: "vocab/org/w-1/a.mp3",
				})}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		const previewBtn = screen.getByTestId("vocab-preview-audio-w-1");
		fireEvent.click(previewBtn);
		expect(capturedAudioSignal?.aborted).toBe(false);

		// Second click while loading cancels the in-flight request instead of starting a second fetch
		fireEvent.click(previewBtn);
		expect(capturedAudioSignal?.aborted).toBe(true);
		const audioCallsBefore = fetchMock.mock.calls.filter(([u]) =>
			String(u).endsWith("/audio"),
		);
		expect(audioCallsBefore).toHaveLength(1);

		// Clicking again starts a fresh fetch; unmounting aborts it cleanly before blob/play runs
		fireEvent.click(previewBtn);
		expect(capturedAudioSignal?.aborted).toBe(false);
		unmount();
		expect(capturedAudioSignal?.aborted).toBe(true);

		resolveAudioFetch?.(
			new Response(new Uint8Array([4, 5, 6]), { status: 200 }),
		);
		await Promise.resolve();
		await Promise.resolve();
		expect(playSpy).not.toHaveBeenCalled();
	});

	it("renders AI image generate/regenerate button states and disables on draft or busy (#1171)", () => {
		const onGenerateImage = vi.fn(async () => "ok" as const);
		const { rerender } = render(
			<VocabWordRow
				row={makeWord()}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
			/>,
		);

		const genBtn = screen.getByTestId(
			"vocab-generate-image-w-1",
		) as HTMLButtonElement;
		expect(genBtn.textContent).toContain("Tạo ảnh AI");
		expect(genBtn.disabled).toBe(false);
		fireEvent.click(genBtn);
		expect(onGenerateImage).toHaveBeenCalledWith("w-1", { force: false });

		// Existing image shows "Tạo lại AI" and sends force: true
		rerender(
			<VocabWordRow
				row={makeWord({ imageKey: "vocab-img/org/w-1/1.png" })}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
			/>,
		);
		expect(genBtn.textContent).toContain("Tạo lại AI");
		fireEvent.click(genBtn);
		expect(onGenerateImage).toHaveBeenCalledWith("w-1", { force: true });

		// Generating state disables button and shows loading label
		rerender(
			<VocabWordRow
				row={makeWord({ imageKey: "vocab-img/org/w-1/1.png" })}
				saving={false}
				generatingImage
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
			/>,
		);
		expect(genBtn.textContent).toContain("Đang tạo...");
		expect(genBtn.disabled).toBe(true);

		// Draft word disables AI generate button
		rerender(
			<VocabWordRow
				row={makeWord({ id: "draft-1" })}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
			/>,
		);
		const draftBtn = screen.getByTestId(
			"vocab-generate-image-draft-1",
		) as HTMLButtonElement;
		expect(draftBtn.disabled).toBe(true);
	});
});
