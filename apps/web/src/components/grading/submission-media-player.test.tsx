// @vitest-environment jsdom
import {
	cleanup,
	fireEvent,
	render,
	screen,
	waitFor,
} from "@testing-library/react";
import { afterEach, describe, expect, test, vi } from "vitest";
import { SubmissionMediaPlayer } from "./submission-media-player";

const fetchSubmissionMediaObjectUrlMock = vi.fn();

vi.mock("@/lib/repos/grading", () => ({
	fetchSubmissionMediaObjectUrl: (...args: unknown[]) =>
		fetchSubmissionMediaObjectUrlMock(...args),
}));

vi.mock("@/lib/reauth", () => ({
	reauth: vi.fn(),
}));

afterEach(() => {
	cleanup();
	vi.restoreAllMocks();
	fetchSubmissionMediaObjectUrlMock.mockReset();
});

const audioMedia = {
	name: "part1.mp3",
	type: "audio/mpeg",
	size: 512 * 1024,
	uploadedAt: "2026-12-17T08:00:00.000Z",
};

const videoMedia = {
	name: "part2.mp4",
	type: "video/mp4",
	size: 4 * 1024 * 1024,
	uploadedAt: "2026-12-17T08:01:00.000Z",
};

describe("SubmissionMediaPlayer", () => {
	test("bấm Nghe tải blob qua mediaId và gọi onUrlLoaded", async () => {
		fetchSubmissionMediaObjectUrlMock.mockResolvedValueOnce(
			"blob:http://localhost/audio-1",
		);
		const onUrlLoaded = vi.fn();
		render(
			<SubmissionMediaPlayer
				media={audioMedia}
				attemptId="att-1"
				mediaId="qam-1"
				cachedUrl={null}
				onUrlLoaded={onUrlLoaded}
				playButtonAriaLabel="Nghe File 1: part1.mp3"
			/>,
		);

		const playBtn = screen.getByRole("button", {
			name: "Nghe File 1: part1.mp3",
		});
		fireEvent.click(playBtn);

		await waitFor(() => {
			expect(onUrlLoaded).toHaveBeenCalledWith("blob:http://localhost/audio-1");
		});
		expect(fetchSubmissionMediaObjectUrlMock).toHaveBeenCalledWith("att-1", {
			mediaId: "qam-1",
			signal: expect.any(AbortSignal),
		});
	});

	test("khi có cachedUrl thì render thẳng <audio>/<video> không fetch lại và onPlay gọi pauseOtherMediaElements", () => {
		const otherAudio = document.createElement("audio");
		Object.defineProperty(otherAudio, "paused", {
			value: false,
			configurable: true,
		});
		const otherPauseSpy = vi.fn();
		otherAudio.pause = otherPauseSpy;
		document.body.appendChild(otherAudio);

		const { container, rerender } = render(
			<SubmissionMediaPlayer
				media={audioMedia}
				attemptId="att-1"
				mediaId="qam-1"
				cachedUrl="blob:http://localhost/cached-audio"
			/>,
		);

		expect(fetchSubmissionMediaObjectUrlMock).not.toHaveBeenCalled();
		const audioEl = container.querySelector("audio") as HTMLAudioElement;
		expect(audioEl).toBeTruthy();
		expect(audioEl.getAttribute("src")).toBe(
			"blob:http://localhost/cached-audio",
		);
		fireEvent.play(audioEl);
		expect(otherPauseSpy).toHaveBeenCalledTimes(1);

		otherPauseSpy.mockClear();
		rerender(
			<SubmissionMediaPlayer
				media={videoMedia}
				attemptId="att-1"
				mediaId="qam-2"
				cachedUrl="blob:http://localhost/cached-video"
			/>,
		);
		const videoEl = container.querySelector("video") as HTMLVideoElement;
		expect(videoEl).toBeTruthy();
		expect(videoEl.getAttribute("src")).toBe(
			"blob:http://localhost/cached-video",
		);
		fireEvent.play(videoEl);
		expect(otherPauseSpy).toHaveBeenCalledTimes(1);

		otherAudio.remove();
	});
});
