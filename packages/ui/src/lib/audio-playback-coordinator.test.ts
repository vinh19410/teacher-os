// @vitest-environment jsdom
import {
	claimAudioPlayback,
	installGlobalAudioExclusivity,
	stopAllAppAudio,
} from "@teacher-os/ui/lib/audio-playback-coordinator";
import { afterEach, describe, expect, it, vi } from "vitest";

function createDomAudio(opts?: { paused?: boolean; testId?: string }): {
	el: HTMLAudioElement;
	pauseSpy: ReturnType<typeof vi.fn>;
} {
	const el = document.createElement("audio");
	if (opts?.testId) {
		el.setAttribute("data-testid", opts.testId);
	}
	let isPaused = opts?.paused ?? false;
	Object.defineProperty(el, "paused", {
		configurable: true,
		get: () => isPaused,
	});
	const pauseSpy = vi.spyOn(el, "pause").mockImplementation(() => {
		isPaused = true;
	});
	document.body.appendChild(el);
	return { el, pauseSpy };
}

describe("audio-playback-coordinator", () => {
	const cleanups: Array<() => void> = [];
	const originalSpeech = window.speechSynthesis;

	afterEach(() => {
		for (const fn of cleanups.splice(0)) {
			fn();
		}
		stopAllAppAudio();
		document.body.innerHTML = "";
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: originalSpeech,
		});
		vi.restoreAllMocks();
	});

	it("stops previously claimed handles, cancels SpeechSynthesis, and pauses other DOM <audio> elements", () => {
		const cancelSpy = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { cancel: cancelSpy },
		});

		const otherDom = createDomAudio({ paused: false });
		const targetDom = createDomAudio({ paused: false });
		const stopFirst = vi.fn();
		const stopSecond = vi.fn();

		const releaseFirst = claimAudioPlayback({ stop: stopFirst });
		expect(stopFirst).not.toHaveBeenCalled();
		expect(cancelSpy).toHaveBeenCalledTimes(1);
		expect(otherDom.pauseSpy).toHaveBeenCalledTimes(1);
		expect(targetDom.pauseSpy).toHaveBeenCalledTimes(1);

		// Giả lập cả hai DOM audio phát lại trước khi claim tiếp theo
		Object.defineProperty(otherDom.el, "paused", {
			configurable: true,
			get: () => false,
		});
		Object.defineProperty(targetDom.el, "paused", {
			configurable: true,
			get: () => false,
		});

		const releaseSecond = claimAudioPlayback({
			stop: stopSecond,
			element: targetDom.el,
		});

		expect(stopFirst).toHaveBeenCalledTimes(1);
		expect(stopSecond).not.toHaveBeenCalled();
		expect(cancelSpy).toHaveBeenCalledTimes(2);
		expect(otherDom.pauseSpy).toHaveBeenCalledTimes(2);
		// Không pause chính element vừa claim
		expect(targetDom.pauseSpy).toHaveBeenCalledTimes(1);

		// release() là idempotent và không gọi stopSecond hay cancelSpy thêm
		releaseFirst();
		releaseFirst();
		releaseSecond();
		releaseSecond();
		expect(stopSecond).not.toHaveBeenCalled();
		expect(cancelSpy).toHaveBeenCalledTimes(2);
	});

	it("honors skipPauseQuizAudio: true by leaving quiz-audio-player running while pausing other <audio>", () => {
		const cancelSpy = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { cancel: cancelSpy },
		});

		const quizAudio = createDomAudio({
			paused: false,
			testId: "quiz-audio-player",
		});
		const vocabAudio = createDomAudio({ paused: false });

		const release = claimAudioPlayback({
			stop: vi.fn(),
			skipPauseQuizAudio: true,
		});

		expect(quizAudio.pauseSpy).not.toHaveBeenCalled();
		expect(vocabAudio.pauseSpy).toHaveBeenCalledTimes(1);
		expect(cancelSpy).toHaveBeenCalledTimes(1);
		release();
	});

	it("installGlobalAudioExclusivity is idempotent and pauses other <audio>/handles on capture-phase play without stopping the playing element handle", () => {
		const cancelSpy = vi.fn();
		Object.defineProperty(window, "speechSynthesis", {
			configurable: true,
			value: { cancel: cancelSpy },
		});

		const addSpy = vi.spyOn(document, "addEventListener");
		const uninstall1 = installGlobalAudioExclusivity();
		const uninstall2 = installGlobalAudioExclusivity();
		cleanups.push(uninstall1, uninstall2);

		const playListenerRegistrations = addSpy.mock.calls.filter(
			([type]) => type === "play",
		);
		expect(playListenerRegistrations).toHaveLength(1);
		expect(playListenerRegistrations[0]?.[2]).toBe(true);

		const listeningQuiz = createDomAudio({
			paused: true,
			testId: "quiz-audio-player",
		});
		const activeOther = createDomAudio({ paused: false });
		const detachedStop = vi.fn();
		const quizStop = vi.fn();

		claimAudioPlayback({ stop: detachedStop });
		Object.defineProperty(activeOther.el, "paused", {
			configurable: true,
			get: () => false,
		});

		// Đăng ký entry gắn trực tiếp với listeningQuiz (giống VocabPronunciationButtons)
		const releaseQuiz = claimAudioPlayback({
			element: listeningQuiz.el,
			stop: quizStop,
		});
		expect(detachedStop).toHaveBeenCalledTimes(1);

		// Khi listeningQuiz thực sự bắt đầu phát và bắn native "play" lên document (capture phase)
		Object.defineProperty(activeOther.el, "paused", {
			configurable: true,
			get: () => false,
		});
		const stopNewDetached = vi.fn();
		claimAudioPlayback({ stop: stopNewDetached });
		const releaseOwner = claimAudioPlayback({
			element: listeningQuiz.el,
			stop: quizStop,
		});
		expect(stopNewDetached).toHaveBeenCalledTimes(1);
		Object.defineProperty(activeOther.el, "paused", {
			configurable: true,
			get: () => false,
		});

		listeningQuiz.el.dispatchEvent(new Event("play", { bubbles: false }));

		// Không được tự dừng chính listeningQuiz
		expect(quizStop).not.toHaveBeenCalled();
		expect(listeningQuiz.pauseSpy).not.toHaveBeenCalled();
		// Các <audio> khác đang chạy bị pause và speechSynthesis bị cancel
		expect(activeOther.pauseSpy).toHaveBeenCalled();
		expect(cancelSpy).toHaveBeenCalled();

		releaseQuiz();
		releaseOwner();
		uninstall1();
		uninstall2();
	});
});
