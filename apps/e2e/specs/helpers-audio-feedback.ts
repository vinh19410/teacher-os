import { expect, type Page } from "@playwright/test";

/** Micro giả phát một âm đều để trình ghi âm chạy thật mà không cần thiết bị. */
export async function installSyntheticMediaRecorder(page: Page): Promise<void> {
	await page.addInitScript(() => {
		const createSyntheticAudioStream = async (
			constraints?: MediaStreamConstraints,
		) => {
			if (constraints?.video) {
				throw new Error("Audio-only recorder must not request video track");
			}
			const audioCtx = new AudioContext();
			if (audioCtx.state === "suspended") {
				await audioCtx.resume();
			}
			const osc = audioCtx.createOscillator();
			const gain = audioCtx.createGain();
			gain.gain.value = 0.02;
			osc.connect(gain);
			const dest = audioCtx.createMediaStreamDestination();
			gain.connect(dest);
			osc.start();

			const tracks = [...dest.stream.getAudioTracks()];
			const combined = new MediaStream(tracks);
			for (const track of tracks) {
				const origStop = track.stop.bind(track);
				track.stop = () => {
					audioCtx.close().catch(() => {});
					origStop();
				};
			}
			return combined;
		};

		Object.defineProperty(navigator, "mediaDevices", {
			configurable: true,
			value: {
				getUserMedia: (constraints?: MediaStreamConstraints) =>
					createSyntheticAudioStream(constraints),
			},
		});
	});
}

export async function recordAudioFeedback(
	page: Page,
	triggerTestId:
		| "audio-feedback-record-btn"
		| "audio-feedback-re-record-btn" = "audio-feedback-record-btn",
	durationMs = 1_400,
): Promise<void> {
	await page.getByTestId(triggerTestId).click();
	const stopBtn = page.getByTestId("audio-feedback-stop-btn");
	await expect(stopBtn).toBeVisible({ timeout: 10_000 });
	await page.waitForTimeout(durationMs);
	await stopBtn.click();
	await expect(page.getByTestId("audio-feedback-recorder")).toHaveAttribute(
		"data-state",
		"ready",
		{ timeout: 15_000 },
	);
}
