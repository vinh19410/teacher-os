// @vitest-environment jsdom
import { stopAllAppAudio } from "@teacher-os/ui/lib/audio-playback-coordinator";
import { maintenanceWatch } from "@teacher-os/ui/lib/maintenance-watch";
import {
	act,
	cleanup,
	fireEvent,
	render,
	screen,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlacementSpeakingStep } from "./placement-speaking-step";

const speak = vi.fn();
const audioInstances: FakeAudio[] = [];

class FakeAudio {
	onerror: (() => void) | null = null;
	duration = Number.NaN;
	constructor() {
		audioInstances.push(this);
	}
	pause() {}
	play() {
		return Promise.reject(new DOMException("bad", "NotSupportedError"));
	}
}

class FakeUtterance {
	voice: { name: string } | null = null;
	text: string;
	constructor(text: string) {
		this.text = text;
	}
}

async function startSpeaking(src?: string) {
	render(
		<PlacementSpeakingStep
			tasks={[
				{
					id: "task-1",
					partLabel: "Part 1",
					level: "A1",
					prompt: "Tell me about your home town.",
					prepSeconds: 15,
					answerSeconds: 30,
					src,
				},
			]}
			recordedAudio={null}
			onRecordedAudioChange={vi.fn()}
			onBusyChange={vi.fn()}
		/>,
	);
	await act(async () => {
		fireEvent.click(
			screen.getByRole("button", { name: "Bắt đầu làm bài Speaking" }),
		);
	});
}

describe("PlacementSpeakingStep prompt playback", () => {
	beforeEach(() => {
		speak.mockClear();
		audioInstances.length = 0;
		vi.stubGlobal("speechSynthesis", {
			speak,
			cancel: vi.fn(),
			addEventListener: vi.fn(),
			getVoices: () => [
				{ name: "Albert", lang: "en-US", default: true },
				{ name: "Samantha", lang: "en-US" },
			],
		});
		vi.stubGlobal("SpeechSynthesisUtterance", FakeUtterance);
		vi.stubGlobal("MediaRecorder", class {});
		vi.stubGlobal("Audio", FakeAudio);
		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: async () => ({
					getTracks: () => [],
					getAudioTracks: () => [],
				}),
			},
		});
	});

	afterEach(() => {
		cleanup();
		vi.unstubAllGlobals();
		Reflect.deleteProperty(navigator, "mediaDevices");
	});

	it("chuyển sang pha chuẩn bị khi nguồn âm thanh khác ngắt lượt đọc đề", async () => {
		await startSpeaking();
		expect(speak).toHaveBeenCalledTimes(1);
		expect(speak.mock.calls[0]?.[0].voice.name).toBe("Samantha");
		expect(screen.queryByTestId("speaking-prep-stage")).toBeNull();

		act(() => stopAllAppAudio());
		expect(screen.getByTestId("speaking-prep-stage")).toBeTruthy();
	});

	it("dừng câu đang làm khi bảo trì và đọc lại đề khi mở lại", async () => {
		await startSpeaking();
		act(() => stopAllAppAudio());
		expect(screen.getByTestId("speaking-prep-stage")).toBeTruthy();
		vi.useFakeTimers();
		const realFetch = globalThis.fetch;
		let enabled = true;
		globalThis.fetch = vi.fn(
			async () =>
				new Response(JSON.stringify({ enabled, startsAt: null, endsAt: null })),
		);
		const stop = maintenanceWatch.start("http://api.test");
		try {
			await act(() => vi.advanceTimersByTimeAsync(0));
			expect(maintenanceWatch.isActive()).toBe(true);
			// Quá 15 giây chuẩn bị mà vẫn chưa tự sang phần ghi âm.
			await act(() => vi.advanceTimersByTimeAsync(20_000));
			expect(speak).toHaveBeenCalledTimes(1);

			enabled = false;
			await act(() => maintenanceWatch.check());
			expect(speak).toHaveBeenCalledTimes(2);
			expect(screen.queryByTestId("speaking-prep-stage")).toBeNull();
		} finally {
			stop();
			globalThis.fetch = realFetch;
			vi.useRealTimers();
		}
	});

	it("chỉ đọc dự phòng một lần khi audio đề lỗi qua cả onerror lẫn play()", async () => {
		await startSpeaking("/api/student/placement-test/media/prompt.mp3");
		expect(audioInstances).toHaveLength(1);
		await act(async () => audioInstances[0]?.onerror?.());
		expect(speak).toHaveBeenCalledTimes(1);
	});
});
