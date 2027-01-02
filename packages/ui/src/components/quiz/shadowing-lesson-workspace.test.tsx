// @vitest-environment jsdom
import {
	commitShadowingAttempt,
	type ShadowingSentenceProgress,
} from "@teacher-os/api/lib/shadowing";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
	within,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShadowingLessonWorkspace } from "./shadowing-lesson-workspace";

const SENTENCES = [
	{
		stem: "Excuse me. Do you speak English?",
		translation: "Xin lỗi. Bạn có nói tiếng Anh không?",
	},
	{
		stem: "Well — ... no, sorry!",
		translation: "À — ... không, xin lỗi nhé!",
	},
];

const TRANSLATIONS = SENTENCES.map((item) => item.translation) as [
	string,
	string,
];

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
});

beforeEach(() => {
	window.localStorage.clear();
	vi.useFakeTimers({ shouldAdvanceTime: true });
});

afterEach(() => {
	vi.useRealTimers();
});

function ControlledWorkspace({
	mode = "take",
	sentences = SENTENCES,
	onRecordAttempt,
	shortcutsDisabled = false,
	hasAudio = false,
	audioSrc,
	onCommitSpy,
	onResetSpy,
}: {
	mode?: "take" | "review";
	sentences?: ReadonlyArray<{ stem: string; translation?: string }>;
	onRecordAttempt?: () => void;
	shortcutsDisabled?: boolean;
	hasAudio?: boolean;
	audioSrc?: string | null;
	onCommitSpy?: (index: number, next: ShadowingSentenceProgress) => void;
	onResetSpy?: () => void;
}) {
	const [progress, setProgress] = useState<
		Record<number, ShadowingSentenceProgress>
	>({});
	return (
		<ShadowingLessonWorkspace
			mode={mode}
			title="Buổi 2 — Do You Speak English?"
			level="IELTS First Step"
			intro="Nghe và nhại theo từng câu."
			sentences={sentences}
			progressByIndex={progress}
			onCommitProgress={(index, next) => {
				setProgress((prev) => ({ ...prev, [index]: next }));
				onCommitSpy?.(index, next);
			}}
			onResetProgress={() => {
				setProgress({});
				onResetSpy?.();
			}}
			onRecordAttempt={onRecordAttempt}
			shortcutsDisabled={shortcutsDisabled}
			hasAudio={hasAudio}
			audioSrc={audioSrc}
		/>
	);
}

describe("ShadowingLessonWorkspace", () => {
	it("displays 'Nhấn để nói theo câu mẫu' as the idle microphone prompt label", () => {
		render(<ControlledWorkspace />);

		expect(screen.getByText("Nhấn để nói theo câu mẫu")).toBeTruthy();
		expect(screen.queryByText("Nhấn để nói đuổi theo câu mẫu")).toBeNull();
	});

	it("shows every translation at once and hides or shows them all with one button", () => {
		render(<ControlledWorkspace />);
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 01/02",
		);
		expect(screen.getByText("Excuse")).toBeTruthy();
		expect(
			screen.queryByRole("button", { name: /Nghĩa tiếng Việt/i }),
		).toBeNull();

		const toggle = screen.getByRole("button", { name: "Bản dịch" });
		expect(toggle.getAttribute("aria-pressed")).toBe("true");
		// Câu đang luyện có bản dịch ở cả thẻ luyện lẫn danh sách.
		expect(screen.getAllByText(TRANSLATIONS[0])).toHaveLength(2);
		expect(screen.getAllByText(TRANSLATIONS[1])).toHaveLength(1);

		fireEvent.click(toggle);
		expect(toggle.getAttribute("aria-pressed")).toBe("false");
		expect(screen.queryByText(TRANSLATIONS[0])).toBeNull();
		expect(screen.queryByText(TRANSLATIONS[1])).toBeNull();

		fireEvent.click(toggle);
		expect(screen.getAllByText(TRANSLATIONS[0])).toHaveLength(2);
	});

	it("keeps the translation choice across sentences, a progress reset and a reload", () => {
		const { unmount } = render(<ControlledWorkspace mode="review" />);
		fireEvent.click(screen.getByRole("button", { name: "Bản dịch" }));
		fireEvent.click(screen.getByRole("button", { name: /Câu sau/i }));
		expect(screen.queryByText(TRANSLATIONS[1])).toBeNull();
		fireEvent.click(screen.getByRole("button", { name: /Làm lại từ đầu/i }));
		expect(screen.queryByText(TRANSLATIONS[0])).toBeNull();
		unmount();

		render(<ControlledWorkspace />);
		const toggle = screen.getByRole("button", { name: "Bản dịch" });
		expect(toggle.getAttribute("aria-pressed")).toBe("false");
		expect(screen.queryByText(TRANSLATIONS[0])).toBeNull();
	});

	it("still toggles when the browser blocks storage", () => {
		vi.spyOn(Storage.prototype, "getItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
			throw new Error("blocked");
		});
		render(<ControlledWorkspace />);
		expect(screen.getAllByText(TRANSLATIONS[0])).toHaveLength(2);
		fireEvent.click(screen.getByRole("button", { name: "Bản dịch" }));
		expect(screen.queryByText(TRANSLATIONS[0])).toBeNull();
	});

	it("leaves nothing behind for a sentence without a translation, and drops the button when none has one", () => {
		const { rerender } = render(
			<ControlledWorkspace
				sentences={[
					{ stem: "First line.", translation: "   " },
					{ stem: "Second line." },
					{ stem: "Third line.", translation: "Dòng thứ ba." },
				]}
			/>,
		);
		const rows = screen.getAllByRole("listitem");
		expect(rows.map((row) => row.textContent)).toEqual([
			"01First line.",
			"02Second line.",
			"03Third line.Dòng thứ ba.",
		]);
		expect(rows[0]?.querySelector("[lang='vi']")).toBeNull();
		expect(rows[1]?.querySelector("[lang='vi']")).toBeNull();
		expect(document.querySelectorAll("[lang='vi']")).toHaveLength(1);
		expect(screen.getByRole("button", { name: "Bản dịch" })).toBeTruthy();

		rerender(
			<ControlledWorkspace
				sentences={[{ stem: "Only English line.", translation: " " }]}
			/>,
		);
		expect(screen.queryByRole("button", { name: "Bản dịch" })).toBeNull();
		expect(screen.getByText("Only English line.")).toBeTruthy();
	});

	it("scores typed check accurately, keeps punctuation-only tokens neutral, and supports self-assessment", async () => {
		const onCommitSpy = vi.fn();
		render(<ControlledWorkspace onCommitSpy={onCommitSpy} />);

		// Navigate to sentence 2 with punctuation-only tokens ("—", "...")
		fireEvent.click(screen.getByRole("button", { name: /Câu sau/i }));
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);

		fireEvent.click(
			screen.getByRole("button", { name: /Gõ câu để kiểm tra/i }),
		);
		const input = screen.getByLabelText(/Gõ lại câu bạn vừa nói/i);
		fireEvent.change(input, { target: { value: "Well no sorry" } });
		fireEvent.click(screen.getByRole("button", { name: /Chấm thử/i }));

		await waitFor(() => expect(onCommitSpy).toHaveBeenCalledTimes(1));
		expect(onCommitSpy.mock.calls[0]?.[0]).toBe(1);
		expect(onCommitSpy.mock.calls[0]?.[1]).toMatchObject({
			status: "pass",
			best: 100,
			attempts: 1,
		});
		expect(screen.getByTestId("shadowing-score").textContent).toBe("100%");

		// Punctuation-only tokens ("—", "...") stay neutral (not marked miss/destructive)
		const dashToken = screen.getByText("—");
		expect(dashToken.className).not.toContain("destructive");
		expect(dashToken.className).not.toContain("verdict-wrong");

		// Self-assessment flow
		fireEvent.click(screen.getByRole("button", { name: /Cần luyện thêm/i }));
		expect(onCommitSpy).toHaveBeenCalledTimes(2);
		expect(onCommitSpy.mock.calls[1]?.[1]).toMatchObject({
			status: "retry",
			last: { mode: "self", passed: false },
		});
	});

	it("Invariant #3a: stops MediaStream tracks immediately if getUserMedia resolves after unmount or sentence switch", async () => {
		const stopTrack = vi.fn();
		let resolveStream!: (stream: MediaStream) => void;
		const pendingStreamPromise = new Promise<MediaStream>((resolve) => {
			resolveStream = resolve;
		});

		Object.defineProperty(globalThis.navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn(() => pendingStreamPromise),
			},
		});

		render(<ControlledWorkspace />);
		fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));

		// Switch sentence BEFORE getUserMedia resolves
		fireEvent.click(screen.getByRole("button", { name: /Câu sau/i }));

		await act(async () => {
			resolveStream({
				getTracks: () => [{ stop: stopTrack }],
			} as unknown as MediaStream);
			await Promise.resolve();
		});

		expect(stopTrack).toHaveBeenCalledTimes(1);
	});

	it("Invariant #3b: handles Safari empty MediaRecorder mimeType without forcing audio/webm and revokes Blob URLs on re-record & unmount", async () => {
		const createUrl = vi.fn(() => "blob:recording-1");
		const revokeUrl = vi.fn();
		URL.createObjectURL = createUrl;
		URL.revokeObjectURL = revokeUrl;

		const blobPartsSeen: Array<{ type: string | undefined }> = [];
		const OrigBlob = globalThis.Blob;
		class SpyBlob extends OrigBlob {
			constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
				super(parts, options);
				blobPartsSeen.push({ type: options?.type });
			}
		}
		globalThis.Blob = SpyBlob as typeof Blob;

		const stopTrack = vi.fn();
		Object.defineProperty(globalThis.navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [{ stop: stopTrack }],
				}),
			},
		});

		class MockMediaRecorder {
			mimeType = "";
			state: RecordingState = "inactive";
			ondataavailable: ((e: { data: Blob }) => void) | null = null;
			onstop: (() => void) | null = null;
			start() {
				this.state = "recording";
			}
			stop() {
				this.state = "inactive";
				this.ondataavailable?.({ data: new OrigBlob(["abc"]) });
				this.onstop?.();
			}
		}
		globalThis.MediaRecorder =
			MockMediaRecorder as unknown as typeof MediaRecorder;

		const { unmount } = render(<ControlledWorkspace />);

		// Record #1
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));
			await Promise.resolve();
		});
		fireEvent.click(screen.getByRole("button", { name: /Dừng ghi âm/i }));

		expect(blobPartsSeen[0]?.type).toBeUndefined();
		expect(createUrl).toHaveBeenCalledTimes(1);
		// Self-assessment should appear automatically when SR is unavailable
		expect(
			screen.getByRole("button", { name: /Tự đánh giá đạt/i }),
		).toBeTruthy();

		// Record #2 -> revokes previous URL for same sentence
		createUrl.mockReturnValueOnce("blob:recording-2");
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));
			await Promise.resolve();
		});
		fireEvent.click(screen.getByRole("button", { name: /Dừng ghi âm/i }));
		expect(revokeUrl).toHaveBeenCalledWith("blob:recording-1");

		// Unmount revokes remaining URL
		unmount();
		expect(revokeUrl).toHaveBeenCalledWith("blob:recording-2");

		globalThis.Blob = OrigBlob;
	});

	it("keeps shortcuts working when the workspace itself sits inside an aria-modal overlay", () => {
		const { container } = render(
			<div role="dialog" aria-modal="true" aria-label="Xem trước">
				<ControlledWorkspace />
			</div>,
		);
		fireEvent.keyDown(document, { key: "ArrowRight" });
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);

		const nested = document.createElement("div");
		nested.setAttribute("aria-modal", "true");
		container.firstElementChild?.appendChild(nested);
		fireEvent.keyDown(document, { key: "ArrowLeft" });
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);
	});

	it("keeps the record button but never opens the microphone when onRecordAttempt is set", () => {
		const onRecordAttempt = vi.fn();
		render(<ControlledWorkspace onRecordAttempt={onRecordAttempt} />);
		fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));
		fireEvent.keyDown(document, { key: "r" });
		expect(onRecordAttempt).toHaveBeenCalledTimes(2);
		expect(
			screen.getByRole("button", { name: /Bắt đầu ghi âm/i }),
		).toBeTruthy();
	});

	it("Invariant #3c: cancels speechSynthesis cleanly and blocks shortcuts on shortcutsDisabled, aria-modal, or interactive targets", () => {
		const cancelSpy = vi.fn();
		const speakSpy = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: {
				cancel: cancelSpy,
				speak: speakSpy,
				getVoices: () => [{ lang: "en-GB", name: "UK" }],
				addEventListener: vi.fn(),
				removeEventListener: vi.fn(),
			},
		});
		globalThis.SpeechSynthesisUtterance = class {
			text: string;
			lang = "";
			rate = 1;
			voice: SpeechSynthesisVoice | null = null;
			onboundary: ((e: { charIndex: number; name?: string }) => void) | null =
				null;
			onend: (() => void) | null = null;
			onerror: (() => void) | null = null;
			constructor(text: string) {
				this.text = text;
			}
		} as unknown as typeof SpeechSynthesisUtterance;

		const { rerender, unmount } = render(
			<ControlledWorkspace shortcutsDisabled={true} />,
		);

		// Shortcuts disabled via prop
		fireEvent.keyDown(document, { key: " " });
		fireEvent.keyDown(document, { key: "ArrowRight" });
		expect(speakSpy).not.toHaveBeenCalled();
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 01/02",
		);

		// Enable shortcuts -> ArrowRight advances, Space speaks
		rerender(<ControlledWorkspace shortcutsDisabled={false} />);
		fireEvent.keyDown(document, { key: " " });
		expect(speakSpy).toHaveBeenCalledTimes(1);

		// Switching sentence calls cancel
		fireEvent.keyDown(document, { key: "ArrowRight" });
		expect(cancelSpy).toHaveBeenCalled();
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);

		// Aria-modal guard blocks shortcuts
		const modal = document.createElement("div");
		modal.setAttribute("aria-modal", "true");
		document.body.appendChild(modal);
		fireEvent.keyDown(document, { key: "ArrowLeft" });
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);
		modal.remove();

		// Focus on button blocks Space shortcut
		const nextBtn = screen.getByRole("button", { name: /Xem kết quả/i });
		fireEvent.keyDown(nextBtn, { key: " " });
		expect(speakSpy).toHaveBeenCalledTimes(1);

		// Focus on typed input blocks R / ArrowLeft shortcuts
		fireEvent.click(
			screen.getByRole("button", { name: /Gõ câu để kiểm tra/i }),
		);
		const typedInput = screen.getByLabelText(/Gõ lại câu bạn vừa nói/i);
		fireEvent.keyDown(typedInput, { key: "ArrowLeft" });
		expect(screen.getByTestId("shadowing-sentence-pos").textContent).toContain(
			"Câu 02/02",
		);

		unmount();
		expect(cancelSpy).toHaveBeenCalled();
	});

	it("requires confirmation before resetting in take mode", () => {
		const onResetTake = vi.fn();
		render(
			<ShadowingLessonWorkspace
				mode="take"
				title="Buổi 2"
				sentences={SENTENCES}
				progressByIndex={{
					0: commitShadowingAttempt(null, {
						mode: "typed",
						text: "Excuse me do you speak english",
						score: 100,
					}),
				}}
				onCommitProgress={vi.fn()}
				onResetProgress={onResetTake}
			/>,
		);

		// Reset in take mode asks for confirmation first
		fireEvent.click(screen.getByRole("button", { name: /Xóa tiến độ/i }));
		expect(onResetTake).not.toHaveBeenCalled();
		const confirmDialog = screen.getByRole("alertdialog");
		fireEvent.click(
			within(confirmDialog).getByRole("button", { name: /Xóa tiến độ/i }),
		);
		expect(onResetTake).toHaveBeenCalledTimes(1);
	});

	it("escapes 'scoring' state cleanly via settle timeout when browser drops onstop/onend", async () => {
		Object.defineProperty(globalThis.navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: vi.fn().mockResolvedValue({
					getTracks: () => [{ stop: vi.fn() }],
				}),
			},
		});

		class HangingMediaRecorder {
			mimeType = "";
			state: RecordingState = "inactive";
			ondataavailable: ((e: { data: Blob }) => void) | null = null;
			onstop: (() => void) | null = null;
			start() {
				this.state = "recording";
			}
			stop() {
				// Simulate Safari/WebKit dropping onstop event unexpectedly
				this.state = "inactive";
			}
		}
		globalThis.MediaRecorder =
			HangingMediaRecorder as unknown as typeof MediaRecorder;

		render(<ControlledWorkspace />);
		await act(async () => {
			fireEvent.click(screen.getByRole("button", { name: /Bắt đầu ghi âm/i }));
			await Promise.resolve();
		});
		fireEvent.click(screen.getByRole("button", { name: /Dừng ghi âm/i }));
		expect(screen.getByText(/Đang chấm điểm/i)).toBeTruthy();

		act(() => {
			vi.advanceTimersByTime(1_600);
		});
		expect(screen.queryByText(/Đang chấm điểm/i)).toBeNull();
		expect(
			screen.getByRole("button", { name: /Bắt đầu ghi âm/i }),
		).toBeTruthy();
	});

	it("LMS-FB-28: hides 'IELTS First Step' badge when level is omitted (communication class) and displays it when provided (IELTS class)", () => {
		const { rerender } = render(
			<ShadowingLessonWorkspace
				mode="take"
				title="Buổi 2: Do you speak English?"
				level={undefined}
				sentences={SENTENCES}
				progressByIndex={{}}
				onCommitProgress={vi.fn()}
				onResetProgress={vi.fn()}
			/>,
		);
		expect(screen.queryByText("IELTS First Step")).toBeNull();

		rerender(
			<ShadowingLessonWorkspace
				mode="take"
				title="Buổi 2: Do you speak English?"
				level="IELTS First Step"
				sentences={SENTENCES}
				progressByIndex={{}}
				onCommitProgress={vi.fn()}
				onResetProgress={vi.fn()}
			/>,
		);
		expect(screen.getByText("IELTS First Step")).toBeTruthy();
	});
});
