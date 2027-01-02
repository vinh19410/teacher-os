// @vitest-environment jsdom
import {
	parseShadowingProgress,
	type ShadowingSentenceProgress,
} from "@teacher-os/api/lib/shadowing";
import {
	createEnglishIpa,
	type EnglishIpaLookup,
	loadEnglishIpa,
} from "@teacher-os/ui/lib/english-ipa";
import {
	type ShadowingRecognizer,
	ShadowingRecognizerError,
} from "@teacher-os/ui/lib/shadowing-recognizer";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ShadowingLessonWorkspace } from "./shadowing-lesson-workspace";

vi.mock("@teacher-os/ui/lib/english-ipa", async (importOriginal) => ({
	...(await importOriginal<typeof import("@teacher-os/ui/lib/english-ipa")>()),
	loadEnglishIpa: vi.fn(),
}));

const IPA = createEnglishIpa(
	[
		"# notice",
		"big\tbɪɡ",
		"here\thiːr",
		"i\taɪ",
		"is\tɪz",
		"it\tɪt",
		"sink\tsɪŋk",
		"so\tsoʊ",
		"think\tθɪŋk",
	].join("\n"),
);
const SENTENCES = [{ stem: "I think so." }, { stem: "It is big here." }];

const onCommit = vi.fn();
const onScoringChange = vi.fn();
const getUserMedia = vi.fn();
let recorders: FakeRecorder[] = [];
let recognitions: FakeRecognition[] = [];

class FakeRecorder {
	mimeType = "audio/ogg";
	state: RecordingState = "inactive";
	ondataavailable: ((event: { data: Blob }) => void) | null = null;
	onstop: (() => void) | null = null;
	constructor() {
		recorders.push(this);
	}
	start() {
		this.state = "recording";
	}
	stop() {
		this.state = "inactive";
		this.ondataavailable?.({ data: new Blob(["voice"]) });
		this.onstop?.();
	}
}

class FakeRecognition {
	onstart: (() => void) | null = null;
	onresult: ((event: unknown) => void) | null = null;
	onerror: ((event: { error: string }) => void) | null = null;
	onend: (() => void) | null = null;
	constructor() {
		recognitions.push(this);
	}
	start() {
		this.onstart?.();
	}
	stop() {
		this.onend?.();
	}
	abort() {}
	hear(text: string) {
		this.onresult?.({
			results: [{ isFinal: true, length: 1, 0: { transcript: text } }],
		});
		this.onend?.();
	}
	fail(error: string) {
		this.onerror?.({ error });
		this.onend?.();
	}
}

function deferred<T>() {
	let resolve!: (value: T) => void;
	let reject!: (reason: unknown) => void;
	const promise = new Promise<T>((onResolve, onReject) => {
		resolve = onResolve;
		reject = onReject;
	});
	return { promise, resolve, reject };
}

function fakeRecognizer(over: Partial<ShadowingRecognizer> = {}) {
	return {
		downloadBytes: 41_000_000,
		askBeforeDownload: false,
		check: vi.fn(async () => "ready" as const),
		transcribe: vi.fn(async () => "I think so"),
		...over,
	} satisfies ShadowingRecognizer;
}

function Lesson({
	recognizer,
	initial = {},
	video = false,
}: {
	recognizer?: ShadowingRecognizer;
	video?: boolean;
	initial?: Record<number, ShadowingSentenceProgress>;
}) {
	const [progress, setProgress] =
		useState<Record<number, ShadowingSentenceProgress>>(initial);
	return (
		<ShadowingLessonWorkspace
			mode="take"
			title="Lesson"
			sentences={
				video
					? SENTENCES.map((item, index) => ({
							...item,
							startMs: index * 2_000,
							endMs: (index + 1) * 2_000,
						}))
					: SENTENCES
			}
			youtubeId={video ? "t6-fT0hjTvc" : null}
			progressByIndex={progress}
			recognizer={recognizer}
			onScoringChange={onScoringChange}
			onCommitProgress={(index, next) => {
				onCommit(index, next);
				setProgress((prev) => ({ ...prev, [index]: next }));
			}}
			onResetProgress={() => setProgress({})}
		/>
	);
}

const settle = () => act(async () => {});
const recordButton = () =>
	screen.getByRole<HTMLButtonElement>("button", { name: "Bắt đầu ghi âm" });
const startRecording = async () => {
	fireEvent.click(recordButton());
	await settle();
};
const stopRecording = async () => {
	fireEvent.click(screen.getByRole("button", { name: "Dừng ghi âm" }));
	await settle();
};
const click = async (name: string | RegExp) => {
	fireEvent.click(screen.getByRole("button", { name }));
	await settle();
};
const typeAndScore = (text: string) => {
	fireEvent.click(screen.getByRole("button", { name: /Gõ câu để kiểm tra/ }));
	fireEvent.change(screen.getByLabelText(/Gõ lại câu/), {
		target: { value: text },
	});
	fireEvent.click(screen.getByRole("button", { name: "Chấm thử" }));
};
const useSpeechRecognition = () =>
	vi.stubGlobal("SpeechRecognition", FakeRecognition);

beforeEach(() => {
	window.localStorage.clear();
	recorders = [];
	recognitions = [];
	vi.mocked(loadEnglishIpa).mockResolvedValue(IPA);
	getUserMedia.mockResolvedValue({ getTracks: () => [{ stop: vi.fn() }] });
	Object.defineProperty(navigator, "mediaDevices", {
		configurable: true,
		value: { getUserMedia },
	});
	vi.stubGlobal("MediaRecorder", FakeRecorder);
	URL.createObjectURL = vi.fn(() => "blob:clip");
	URL.revokeObjectURL = vi.fn();
});

afterEach(() => {
	cleanup();
	vi.useRealTimers();
	vi.unstubAllGlobals();
	vi.restoreAllMocks();
	vi.clearAllMocks();
});

describe("phonetic scoring in the lesson", () => {
	it("marks a similar word with its own look, both readings and the reason", async () => {
		render(<Lesson />);
		await settle();
		typeAndScore("I sink so");
		expect(screen.getByTestId("shadowing-score").textContent).toBe("83%");
		expect(onCommit.mock.calls[0]?.[1]).toMatchObject({
			status: "pass",
			scoring: 2,
			last: { mode: "typed", verdicts: "csc" },
		});

		const word = screen.getByText("think", { selector: "p span" });
		expect(word.className).toContain("bg-warn-soft");
		expect(word.className).toContain("decoration-dashed");
		expect(word.nextElementSibling?.textContent).toBe(" (gần đúng)");
		expect(
			document.querySelector("[data-slot='similar-word']")?.textContent,
		).toBe("think: cần /θɪŋk/, nghe được «sink» /sɪŋk/, lệch phụ âm");
		expect(screen.getByText("Gần đúng (nửa điểm)")).toBeTruthy();
	});

	it("keeps the colours and the 75% threshold of a result scored the old way", async () => {
		const old = parseShadowingProgress(
			'{"v":1,"s":"pass","b":78,"n":1,"l":{"m":"speech","p":true,"sc":78,"t":"I sink so"}}',
		);
		if (!old) throw new Error("unreadable progress");
		render(<Lesson initial={{ 0: old }} />);
		await settle();
		expect(screen.getByText("Đạt ngưỡng >= 75%")).toBeTruthy();
		expect(
			screen.getAllByText("think", { selector: "p span" })[0]?.className,
		).toContain("bg-verdict-wrong-soft");
		expect(screen.queryByText("Gần đúng (nửa điểm)")).toBeNull();
	});

	it("explains a similar word of a reopened result even with IPA switched off", async () => {
		window.localStorage.setItem("shadowing-ipa-sentence", "0");
		const saved = parseShadowingProgress(
			'{"v":1,"k":2,"s":"pass","b":83,"n":1,"l":{"m":"speech","p":true,"sc":83,"t":"I sink so","w":"csc"}}',
		);
		if (!saved) throw new Error("unreadable progress");
		render(<Lesson initial={{ 0: saved }} />);
		await settle();
		expect(
			document.querySelector("[data-slot='similar-word']")?.textContent,
		).toContain("lệch phụ âm");
	});

	it("still scores by spelling when the IPA cannot be loaded", async () => {
		vi.mocked(loadEnglishIpa).mockRejectedValue(new Error("offline"));
		render(<Lesson />);
		await settle();
		typeAndScore("I sink so");
		await settle();
		expect(screen.getByTestId("shadowing-score").textContent).toBe("67%");
	});

	it("saves a late result to the sentence it belongs to and reports the wait", async () => {
		const ipa = deferred<EnglishIpaLookup>();
		vi.mocked(loadEnglishIpa).mockReturnValue(ipa.promise);
		render(<Lesson />);
		typeAndScore("I think so");
		expect(onScoringChange).toHaveBeenLastCalledWith(true);
		expect(recordButton().disabled).toBe(true);
		await click(/Câu sau/);
		expect(screen.getByText("Câu 1: Đang chấm điểm…")).toBeTruthy();

		await act(async () => ipa.resolve(IPA));
		expect(onCommit).toHaveBeenCalledTimes(1);
		expect(onCommit.mock.calls[0]?.[0]).toBe(0);
		expect(onCommit.mock.calls[0]?.[1]).toMatchObject({ best: 100 });
		expect(onScoringChange).toHaveBeenLastCalledWith(false);
	});

	it("never writes a pending result back after the progress is cleared", async () => {
		const ipa = deferred<EnglishIpaLookup>();
		vi.mocked(loadEnglishIpa).mockReturnValue(ipa.promise);
		render(<Lesson />);
		typeAndScore("I think so");
		await click("Xóa tiến độ");
		fireEvent.click(
			screen.getAllByRole("button", { name: "Xóa tiến độ" }).at(-1) as Element,
		);
		await act(async () => ipa.resolve(IPA));
		expect(onCommit).not.toHaveBeenCalled();
		expect(recordButton().disabled).toBe(false);
	});
});

describe("an attempt that is still settling after Stop", () => {
	const stall = () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		useSpeechRecognition();
		vi.spyOn(FakeRecognition.prototype, "stop").mockImplementation(() => {});
	};
	const settleTimeout = () =>
		act(async () => {
			await vi.advanceTimersByTimeAsync(1_600);
		});

	it("is thrown away when the progress is cleared", async () => {
		stall();
		render(<Lesson recognizer={fakeRecognizer()} />);
		await startRecording();
		await stopRecording();
		await click("Xóa tiến độ");
		fireEvent.click(
			screen.getAllByRole("button", { name: "Xóa tiến độ" }).at(-1) as Element,
		);
		await settleTimeout();
		expect(onCommit).not.toHaveBeenCalled();
	});

	it("never offers a download or self-assessment on another sentence", async () => {
		stall();
		const recognizer = fakeRecognizer({
			check: vi.fn(async () => "download" as const),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		await click(/Câu sau/);
		await settleTimeout();
		expect(screen.queryByTestId("shadowing-model-offer")).toBeNull();
		expect(screen.getByText(/Câu 1 chưa có điểm/)).toBeTruthy();
	});

	it("leaves the next recording running and scores both sentences", async () => {
		stall();
		const first = deferred<string>();
		const recognizer = fakeRecognizer({
			transcribe: vi
				.fn()
				.mockReturnValueOnce(first.promise)
				.mockResolvedValueOnce("It is big here"),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		await click(/Câu sau/);
		await startRecording();
		await settleTimeout();
		expect(recognizer.transcribe).toHaveBeenCalledTimes(1);

		const stop = screen.getByRole<HTMLButtonElement>("button", {
			name: "Dừng ghi âm",
		});
		expect(stop.disabled).toBe(false);
		await stopRecording();
		await settleTimeout();
		expect(onCommit).not.toHaveBeenCalled();
		await act(async () => first.resolve("I think so"));
		await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
		expect(onCommit.mock.calls.map(([index]) => index)).toEqual([0, 1]);
	});
});

describe("recognition on the device", () => {
	it("scores the recording when the browser has no speech recognition", async () => {
		const recognizer = fakeRecognizer();
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));
		expect(onCommit.mock.calls[0]?.[1]).toMatchObject({
			best: 100,
			last: { mode: "speech", text: "I think so" },
		});
	});

	it("never touches the recognizer while the browser recognises speech", async () => {
		useSpeechRecognition();
		const recognizer = fakeRecognizer();
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await act(async () => recognitions[0]?.hear("I think so"));
		expect(onCommit).toHaveBeenCalledTimes(1);

		await startRecording();
		await act(async () => recognitions[1]?.fail("no-speech"));
		expect(screen.getByText(/Chưa nhận ra lời bạn nói/)).toBeTruthy();
		expect(recognizer.check).not.toHaveBeenCalled();
		expect(recognizer.transcribe).not.toHaveBeenCalled();
	});

	it("keeps recording after recognition is blocked, then skips it next time", async () => {
		useSpeechRecognition();
		const recognizer = fakeRecognizer();
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await act(async () => recognitions[0]?.fail("service-not-allowed"));
		expect(recorders[0]?.state).toBe("recording");
		await stopRecording();
		await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(1));

		await startRecording();
		await stopRecording();
		await waitFor(() => expect(onCommit).toHaveBeenCalledTimes(2));
		expect(recognitions).toHaveLength(1);
	});

	it("asks before downloading after a single network error", async () => {
		useSpeechRecognition();
		const recognizer = fakeRecognizer({
			check: vi.fn(async () => "download" as const),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await act(async () => recognitions[0]?.fail("network"));
		await stopRecording();
		expect(screen.getByTestId("shadowing-model-offer").textContent).toContain(
			"41 MB",
		);
		expect(recognizer.transcribe).not.toHaveBeenCalled();
		await startRecording();
		expect(recognitions).toHaveLength(2);
	});

	it("recovers when the browser never ends its recognition", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		useSpeechRecognition();
		vi.spyOn(FakeRecognition.prototype, "stop").mockImplementation(() => {});
		const recognizer = fakeRecognizer();
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_600);
		});
		expect(onCommit).toHaveBeenCalledTimes(1);
	});

	it("names the sentence being scored while watching, and lets it be cancelled", async () => {
		const transcribe = vi.fn(() => new Promise<string>(() => {}));
		render(<Lesson video recognizer={fakeRecognizer({ transcribe })} />);
		await startRecording();
		await stopRecording();
		fireEvent.click(screen.getByRole("tab", { name: "Xem" }));
		await settle();
		expect(
			screen.getByTestId("shadowing-scoring-status").textContent,
		).toContain("Câu 1: ");
		await click("Hủy");
		expect(onScoringChange).toHaveBeenLastCalledWith(false);
		expect(onCommit).not.toHaveBeenCalled();
	});

	it("still says which sentence has no score after watching", async () => {
		const heard = deferred<string>();
		render(
			<Lesson
				video
				recognizer={fakeRecognizer({ transcribe: () => heard.promise })}
			/>,
		);
		await startRecording();
		await stopRecording();
		fireEvent.click(screen.getByRole("tab", { name: "Xem" }));
		await act(async () => heard.resolve(""));
		expect(screen.getByText(/^Câu 1 chưa có điểm/)).toBeTruthy();
		fireEvent.click(screen.getByRole("tab", { name: "Luyện từng câu" }));
		await settle();
		expect(screen.getByText(/^Câu 1 chưa có điểm/)).toBeTruthy();
	});

	it("says on the summary tab that the last recording got no score", async () => {
		const heard = deferred<string>();
		render(
			<Lesson
				recognizer={fakeRecognizer({ transcribe: () => heard.promise })}
			/>,
		);
		await startRecording();
		await stopRecording();
		fireEvent.click(screen.getByRole("tab", { name: "Tổng kết" }));
		await act(async () => heard.resolve(""));
		expect(screen.getByText(/^Câu 1: Chưa nhận ra lời bạn nói/)).toBeTruthy();
	});

	it("keeps the cancel button within reach on the summary tab", async () => {
		const recognizer = fakeRecognizer({
			transcribe: vi.fn(() => new Promise<string>(() => {})),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		fireEvent.click(screen.getByRole("tab", { name: /Tổng kết/ }));
		await click("Hủy");
		expect(onScoringChange).toHaveBeenLastCalledWith(false);
	});

	const neverListens = (available?: () => Promise<string>) => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		vi.stubGlobal(
			"SpeechRecognition",
			class extends FakeRecognition {
				static available = available;
				start() {}
			},
		);
	};

	it.each([
		["says it is available", async () => "available"],
		["cannot say", undefined],
		["fails to say", () => Promise.reject(new Error("blocked"))],
	])(
		"only offers a download when recognition stays silent but the browser %s",
		async (_case, available) => {
			neverListens(available);
			const recognizer = fakeRecognizer({
				check: vi.fn(async () => "download" as const),
			});
			render(<Lesson recognizer={recognizer} />);
			for (const takes of [1, 2]) {
				await startRecording();
				await act(async () => {
					await vi.advanceTimersByTimeAsync(1_100);
				});
				await stopRecording();
				expect(screen.getByTestId("shadowing-model-offer")).toBeTruthy();
				expect(recognitions).toHaveLength(takes);
			}
			expect(recognizer.transcribe).not.toHaveBeenCalled();
		},
	);

	it("scores on the device when recognition stays silent and the browser says it has none", async () => {
		neverListens(async () => "unavailable");
		const recognizer = fakeRecognizer({
			check: vi.fn(async () => "download" as const),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(1_100);
		});
		await stopRecording();
		await waitFor(() =>
			expect(screen.getByTestId("shadowing-score").textContent).toBe("100%"),
		);
		expect(recognitions).toHaveLength(1);

		await startRecording();
		await stopRecording();
		expect(recognitions).toHaveLength(1);
		expect(recognizer.transcribe).toHaveBeenCalledTimes(2);
	});

	it("keeps the browser's recognition after a take too short for it to start, or one with no speech", async () => {
		vi.useFakeTimers({ shouldAdvanceTime: true });
		useSpeechRecognition();
		const start = vi
			.spyOn(FakeRecognition.prototype, "start")
			.mockImplementationOnce(() => {});
		const recognizer = fakeRecognizer();
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		await startRecording();
		await act(async () => {
			await vi.advanceTimersByTimeAsync(3_000);
		});
		await stopRecording();
		expect(start).toHaveBeenCalledTimes(2);
		expect(recognizer.check).not.toHaveBeenCalled();
	});

	it("only offers a download when the browser fails to start its recognition", async () => {
		useSpeechRecognition();
		vi.spyOn(FakeRecognition.prototype, "start").mockImplementation(() => {
			throw new Error("busy");
		});
		const recognizer = fakeRecognizer({
			check: vi.fn(async () => "download" as const),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		expect(screen.getByTestId("shadowing-model-offer").textContent).toContain(
			"Lượt này trình duyệt chưa nhận diện được",
		);
		expect(recognizer.transcribe).not.toHaveBeenCalled();
	});

	it("states the size on a phone, shows progress and can be cancelled", async () => {
		const result = deferred<string>();
		let signal: AbortSignal | undefined;
		const recognizer = fakeRecognizer({
			askBeforeDownload: true,
			check: vi.fn(async () => "download" as const),
			transcribe: vi.fn((_clip, options) => {
				signal = options.signal;
				options.onProgress({
					stage: "download",
					loaded: 10_250_000,
					total: 41_000_000,
				});
				return result.promise;
			}),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		expect(recognizer.transcribe).not.toHaveBeenCalled();
		await click("Tải và chấm câu này");
		expect(screen.getByRole("progressbar").getAttribute("aria-valuenow")).toBe(
			"25",
		);
		expect(onScoringChange).toHaveBeenLastCalledWith(true);

		await click("Hủy");
		expect(signal?.aborted).toBe(true);
		await act(async () => result.resolve("I think so"));
		expect(onCommit).not.toHaveBeenCalled();
		expect(onScoringChange).toHaveBeenLastCalledWith(false);
		expect(screen.getByText(/tự đánh giá:/)).toBeTruthy();
	});

	it.each([
		["download" as const, /Chưa tải được bộ nhận diện/],
		["device" as const, /Máy này không chạy được/],
	])("falls back to self-assessment after a %s failure", async (code, text) => {
		const recognizer = fakeRecognizer({
			transcribe: vi.fn(async () => {
				throw new ShadowingRecognizerError(code, "failed");
			}),
		});
		render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		expect(await screen.findByText(text)).toBeTruthy();
		await click("Tự đánh giá đạt");
		expect(onCommit.mock.calls[0]?.[1]).toMatchObject({ status: "pass" });
	});

	it("asks the student to repeat when nothing was heard", async () => {
		render(
			<Lesson
				recognizer={fakeRecognizer({ transcribe: vi.fn(async () => " ") })}
			/>,
		);
		await startRecording();
		await stopRecording();
		expect(await screen.findByText(/Chưa nhận ra lời bạn nói/)).toBeTruthy();
		expect(onCommit).not.toHaveBeenCalled();
	});

	it("behaves as before when the recognizer is missing or unavailable", async () => {
		const recognizer = fakeRecognizer({
			check: vi.fn(async () => "unavailable" as const),
		});
		const { unmount } = render(<Lesson recognizer={recognizer} />);
		await startRecording();
		await stopRecording();
		expect(screen.getByText(/Trình duyệt chưa chấm tự động/)).toBeTruthy();
		expect(screen.queryByTestId("shadowing-model-offer")).toBeNull();
		fireEvent.click(screen.getByRole("tab", { name: "Tổng kết" }));
		expect(
			screen.getByText(/^Câu 1: Lượt ghi vừa rồi chưa có điểm/),
		).toBeTruthy();
		unmount();

		render(<Lesson />);
		await startRecording();
		await stopRecording();
		expect(screen.getByText(/Trình duyệt chưa chấm tự động/)).toBeTruthy();
		expect(onCommit).not.toHaveBeenCalled();
	});
});
