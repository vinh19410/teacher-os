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

	it("aborts and stops row 1 audio preview when row 2 preview is clicked and uses cache: no-store", async () => {
		const playSpy = vi
			.spyOn(HTMLMediaElement.prototype, "play")
			.mockResolvedValue(undefined);
		const pauseSpy = vi
			.spyOn(HTMLMediaElement.prototype, "pause")
			.mockImplementation(() => {});
		const fetchMock = vi.mocked(globalThis.fetch);

		let row1Signal: AbortSignal | undefined;
		let resolveRow1: ((res: Response) => void) | undefined;
		const cacheModes: Array<RequestCache | undefined> = [];
		fetchMock.mockImplementation((input, init) => {
			const url = typeof input === "string" ? input : input.toString();
			if (url.includes("/audio")) {
				cacheModes.push(init?.cache);
			}
			if (url.includes("/w-1/audio")) {
				return new Promise<Response>((resolve) => {
					row1Signal = init?.signal ?? undefined;
					resolveRow1 = resolve;
				});
			}
			return Promise.resolve(
				new Response(new Uint8Array([0xff, 0xfb, 0x90, 0x64]), {
					status: 200,
					headers: { "Content-Type": "audio/mpeg" },
				}),
			);
		});

		render(
			<>
				<VocabWordRow
					row={makeWord({
						id: "w-1",
						word: "first",
						audioKey: "vocab/org/w-1/a.mp3",
					})}
					saving={false}
					onSave={async () => undefined}
					onRemove={async () => undefined}
					onUploadAudio={async () => "ok"}
				/>
				<VocabWordRow
					row={makeWord({
						id: "w-2",
						word: "second",
						audioKey: "vocab/org/w-2/b.mp3",
					})}
					saving={false}
					onSave={async () => undefined}
					onRemove={async () => undefined}
					onUploadAudio={async () => "ok"}
				/>
			</>,
		);

		fireEvent.click(screen.getByTestId("vocab-preview-audio-w-1"));
		expect(row1Signal?.aborted).toBe(false);
		expect(
			screen.getByTestId("vocab-preview-audio-w-1").getAttribute("aria-busy"),
		).toBe("true");
		// Không disable theo loadingAudio để lần bấm thứ 2 vẫn huỷ được request.
		expect(
			(screen.getByTestId("vocab-preview-audio-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(false);

		// Bấm nghe thử dòng 2 khi dòng 1 đang tải -> dòng 1 bị abort, chỉ dòng 2 phát
		fireEvent.click(screen.getByTestId("vocab-preview-audio-w-2"));
		expect(row1Signal?.aborted).toBe(true);

		const row2Preview = screen.getByTestId("vocab-preview-audio-w-2");
		await waitFor(() => {
			expect(playSpy).toHaveBeenCalledTimes(1);
			expect(row2Preview.getAttribute("aria-pressed")).toBe("true");
		});
		expect(row2Preview.className).toContain("aria-pressed:bg-primary");
		expect(row2Preview.className).toContain(
			"aria-pressed:text-primary-foreground",
		);
		expect(row2Preview.className).toContain("dark:aria-pressed:bg-primary");
		expect(row2Preview.className).toContain(
			"dark:aria-pressed:text-primary-foreground",
		);
		expect(cacheModes).toEqual(["no-store", "no-store"]);

		resolveRow1?.(new Response(new Uint8Array([1, 2, 3]), { status: 200 }));
		await Promise.resolve();
		await Promise.resolve();
		expect(playSpy).toHaveBeenCalledTimes(1);
		expect(pauseSpy).not.toThrow();
	});

	it("renders AI audio generate/regenerate button states, disables on draft or non-English deck, locks rowBusy, and stops preview before regenerate", async () => {
		const onGenerateAudio = vi.fn(async () => "ok" as const);
		const onGenerateImage = vi.fn(async () => "ok" as const);
		const pauseSpy = vi
			.spyOn(HTMLMediaElement.prototype, "pause")
			.mockImplementation(() => {});

		const { rerender } = render(
			<VocabWordRow
				row={makeWord()}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onDeleteAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
				onGenerateAudio={onGenerateAudio}
			/>,
		);

		const audioBtn = screen.getByTestId(
			"vocab-generate-audio-w-1",
		) as HTMLButtonElement;
		expect(audioBtn.textContent).toContain("Tạo audio AI");
		expect(audioBtn.disabled).toBe(false);
		fireEvent.click(audioBtn);
		expect(onGenerateAudio).toHaveBeenCalledWith("w-1", { force: false });

		// Existing audio shows "Tạo lại audio" and stops active preview before calling force: true
		rerender(
			<VocabWordRow
				row={makeWord({
					audioKey: "vocab/org/w-1/vieneu-michael-abc12345.mp3",
				})}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onDeleteAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
				onGenerateAudio={onGenerateAudio}
			/>,
		);
		expect(audioBtn.textContent).toContain("Tạo lại audio");
		fireEvent.click(screen.getByTestId("vocab-preview-audio-w-1"));
		await waitFor(() => {
			expect(
				screen
					.getByTestId("vocab-preview-audio-w-1")
					.getAttribute("aria-pressed"),
			).toBe("true");
		});
		const pausesBeforeRegen = pauseSpy.mock.calls.length;
		fireEvent.click(audioBtn);
		expect(pauseSpy.mock.calls.length).toBeGreaterThan(pausesBeforeRegen);
		expect(onGenerateAudio).toHaveBeenLastCalledWith("w-1", { force: true });

		// Generating audio locks rowBusy (disables preview, delete, image generate, save, remove, paraphrase add)
		rerender(
			<VocabWordRow
				row={makeWord({
					audioKey: "vocab/org/w-1/vieneu-michael-abc12345.mp3",
				})}
				saving={false}
				generatingAudio
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onDeleteAudio={async () => "ok"}
				onGenerateImage={onGenerateImage}
				onGenerateAudio={onGenerateAudio}
			/>,
		);
		expect(audioBtn.textContent).toContain("Đang tạo...");
		expect(audioBtn.disabled).toBe(true);
		expect(audioBtn.getAttribute("aria-busy")).toBe("true");
		expect(
			(screen.getByTestId("vocab-preview-audio-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-delete-audio-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-generate-image-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-save-word-w-1") as HTMLButtonElement).disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-remove-word-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(true);
		expect(
			(screen.getByTestId("vocab-add-paraphrase-w-1") as HTMLButtonElement)
				.disabled,
		).toBe(true);

		// Non-English deck disables audio generate button with tooltip
		rerender(
			<VocabWordRow
				row={makeWord()}
				saving={false}
				isEnglishDeck={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateAudio={onGenerateAudio}
			/>,
		);
		const jaBtn = screen.getByTestId(
			"vocab-generate-audio-w-1",
		) as HTMLButtonElement;
		expect(jaBtn.disabled).toBe(true);
		expect(jaBtn.title).toBe(
			"Giọng đọc Michael hiện chỉ hỗ trợ bộ từ tiếng Anh",
		);

		// Draft word disables audio generate button with draft tooltip
		rerender(
			<VocabWordRow
				row={makeWord({ id: "draft-1" })}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
				onGenerateAudio={onGenerateAudio}
			/>,
		);
		const draftBtn = screen.getByTestId(
			"vocab-generate-audio-draft-1",
		) as HTMLButtonElement;
		expect(draftBtn.disabled).toBe(true);
		expect(draftBtn.title).toBe("Lưu từ trước khi tạo audio AI");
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

	it("edits inline IELTS paraphrase pairs with validation, dirty state, and max 8 limit (STORY-4.1b)", async () => {
		const onSave = vi.fn(async () => undefined);
		render(
			<VocabWordRow
				row={makeWord({
					paraphrasePairs: [
						{ source: "increase sharply", target: "surge", note: "Task 1" },
					],
				})}
				saving={false}
				onSave={onSave}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		const saveBtn = screen.getByTestId(
			"vocab-save-word-w-1",
		) as HTMLButtonElement;
		expect(saveBtn.disabled).toBe(true);

		// Add a 2nd pair and test self-pair validation blocks save
		const addBtn = screen.getByTestId(
			"vocab-add-paraphrase-w-1",
		) as HTMLButtonElement;
		fireEvent.click(addBtn);

		const src1 = screen.getByTestId("vocab-paraphrase-source-w-1-1");
		const tgt1 = screen.getByTestId("vocab-paraphrase-target-w-1-1");
		const note1 = screen.getByTestId("vocab-paraphrase-note-w-1-1");

		fireEvent.change(src1, { target: { value: "rise" } });
		fireEvent.change(tgt1, { target: { value: "RISE" } });
		expect(
			screen.getByTestId("vocab-paraphrase-error-w-1-1").textContent,
		).toContain("không được giống nhau");
		expect(saveBtn.disabled).toBe(true);

		// Fix 2nd pair -> Save becomes enabled and submits normalized pairs
		fireEvent.change(tgt1, { target: { value: "  climb   rapidly " } });
		fireEvent.change(note1, { target: { value: "   " } });
		expect(screen.queryByTestId("vocab-paraphrase-error-w-1-1")).toBeNull();
		expect(saveBtn.disabled).toBe(false);

		fireEvent.click(saveBtn);
		await waitFor(() => {
			expect(onSave).toHaveBeenCalledTimes(1);
		});
		expect(onSave).toHaveBeenCalledWith(
			expect.objectContaining({
				paraphrasePairs: [
					{ source: "increase sharply", target: "surge", note: "Task 1" },
					{ source: "rise", target: "climb rapidly" },
				],
			}),
		);

		// Add up to max 8 pairs -> add button disables at 8
		for (let i = 0; i < 6; i++) {
			fireEvent.click(addBtn);
		}
		expect(addBtn.disabled).toBe(true);
	});

	it("fetches preview image with versioned ?v= query without cache: no-store and updates URL when imageKey changes (#1235)", async () => {
		const fetchMock = vi.mocked(globalThis.fetch);
		fetchMock.mockClear();

		const { rerender } = render(
			<VocabWordRow
				row={makeWord({ imageKey: "vocab-img/org/w-1/v1.png" })}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		await waitFor(() => {
			expect(screen.getByTestId("vocab-image-preview-w-1")).toBeTruthy();
		});

		const firstCall = fetchMock.mock.calls.find(([u]) =>
			String(u).includes("/image"),
		);
		expect(String(firstCall?.[0])).toContain(
			"/api/kernel/vocab/words/w-1/image?v=vocab-img%2Forg%2Fw-1%2Fv1.png",
		);
		expect(firstCall?.[1]?.cache).toBeUndefined();

		rerender(
			<VocabWordRow
				row={makeWord({ imageKey: "vocab-img/org/w-1/v2.png" })}
				saving={false}
				onSave={async () => undefined}
				onRemove={async () => undefined}
				onUploadAudio={async () => "ok"}
			/>,
		);

		await waitFor(() => {
			const urls = fetchMock.mock.calls.map(([u]) => String(u));
			expect(
				urls.some((u) =>
					u.includes(
						"/api/kernel/vocab/words/w-1/image?v=vocab-img%2Forg%2Fw-1%2Fv2.png",
					),
				),
			).toBe(true);
		});
	});
});
