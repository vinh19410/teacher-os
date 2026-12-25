import { SPEAKING_AUDIO_MAX_BYTES } from "@teacher-os/api/contracts";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { extractAudioFileFromVideo } from "@/lib/speaking-video-audio-extractor";

const extractAudioFromVideoSourceMock = vi.fn();
const decodeAudioBlobToMono16kWavMock = vi.fn();

vi.mock("@teacher-os/api/lib/media-audio-extract", async (importOriginal) => {
	const actual =
		await importOriginal<
			typeof import("@teacher-os/api/lib/media-audio-extract")
		>();
	return {
		...actual,
		extractAudioFromVideoSource: (...args: unknown[]) =>
			extractAudioFromVideoSourceMock(...args),
	};
});

vi.mock("@/lib/speaking-audio-merger", () => ({
	decodeAudioBlobToMono16kWav: (...args: unknown[]) =>
		decodeAudioBlobToMono16kWavMock(...args),
}));

function makeFakeWavBlob(totalSize: number): Blob {
	const size = Math.max(44, totalSize);
	const buf = new Uint8Array(44);
	const view = new DataView(buf.buffer);
	buf.set(new TextEncoder().encode("RIFF"), 0);
	view.setUint32(4, size - 8, true);
	buf.set(new TextEncoder().encode("WAVEfmt "), 8);
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true);
	view.setUint16(22, 1, true);
	view.setUint32(24, 16_000, true);
	view.setUint32(28, 32_000, true);
	view.setUint16(32, 2, true);
	view.setUint16(34, 16, true);
	buf.set(new TextEncoder().encode("data"), 36);
	view.setUint32(40, size - 44, true);

	const blob = new Blob([buf], { type: "audio/wav" });
	if (totalSize > 44) {
		Object.defineProperty(blob, "size", { value: totalSize });
	}
	return blob;
}

describe("extractAudioFileFromVideo — 2-tier client extractor", () => {
	beforeEach(() => {
		extractAudioFromVideoSourceMock.mockReset();
		decodeAudioBlobToMono16kWavMock.mockReset();
	});

	it("tách MP4/MOV/WEBM bằng pure-TS demux và đổi đuôi file đúng chuẩn", async () => {
		extractAudioFromVideoSourceMock.mockResolvedValueOnce({
			ok: true,
			bytes: new Uint8Array([0, 0, 0, 28, 0x66, 0x74, 0x79, 0x70]),
			mime: "audio/mp4",
			extension: "m4a",
			sourceContainer: "quicktime",
			audioCodec: "mp4a",
		});

		const mov = new File([new Uint8Array(1024)], "speaking.MOV", {
			type: "video/quicktime",
			lastModified: 1700000000000,
		});
		const res = await extractAudioFileFromVideo(mov, "video/quicktime");
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.method).toBe("demux");
			expect(res.type).toBe("audio/mp4");
			expect(res.file.name).toBe("speaking.m4a");
			expect(res.file.type).toBe("audio/mp4");
		}
		expect(decodeAudioBlobToMono16kWavMock).not.toHaveBeenCalled();
	});

	it("rơi về Web Audio decode → 16 kHz mono WAV khi demux trả unsupported_container trên video <= 100 MB", async () => {
		extractAudioFromVideoSourceMock.mockResolvedValueOnce({
			ok: false,
			code: "unsupported_container",
			reason: "vorbis/flac unsupported",
		});
		decodeAudioBlobToMono16kWavMock.mockResolvedValueOnce({
			blob: makeFakeWavBlob(4096),
			durationSec: 2,
		});

		const video = new File([new Uint8Array(2048)], "weird.mp4", {
			type: "video/mp4",
		});
		const res = await extractAudioFileFromVideo(video, "video/mp4");
		expect(decodeAudioBlobToMono16kWavMock).toHaveBeenCalledTimes(1);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.method).toBe("webaudio");
			expect(res.type).toBe("audio/wav");
			expect(res.file.name).toBe("weird.wav");
		}
	});

	it("KHÔNG fallback Web Audio khi demux xác định video không có âm thanh (no_audio_track)", async () => {
		extractAudioFromVideoSourceMock.mockResolvedValueOnce({
			ok: false,
			code: "no_audio_track",
			reason: "no sound track",
		});

		const silent = new File([new Uint8Array(1024)], "silent.mp4", {
			type: "video/mp4",
		});
		const res = await extractAudioFileFromVideo(silent, "video/mp4");
		expect(decodeAudioBlobToMono16kWavMock).not.toHaveBeenCalled();
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.code).toBe("no_audio_track");
			expect(res.retryable).toBe(false);
			expect(res.message).toContain("không có âm thanh");
		}
	});

	it("video > 100 MB không demux được hoặc audio > 50 MB trả lỗi non-retryable (kèm extractedSize), không bao giờ gửi video gốc", async () => {
		extractAudioFromVideoSourceMock.mockResolvedValueOnce({
			ok: false,
			code: "audio_too_large",
			reason: "too big",
			extractedSize: 55 * 1024 * 1024,
		});
		const bigVid = new File([new Uint8Array(64)], "long.mp4", {
			type: "video/mp4",
		});
		Object.defineProperty(bigVid, "size", { value: 120 * 1024 * 1024 });

		const res = await extractAudioFileFromVideo(bigVid, "video/mp4");
		expect(decodeAudioBlobToMono16kWavMock).not.toHaveBeenCalled();
		expect(res.ok).toBe(false);
		if (!res.ok) {
			expect(res.code).toBe("audio_too_large");
			expect(res.retryable).toBe(false);
			expect(res.extractedSize).toBe(55 * 1024 * 1024);
			expect(res.message).toContain("55 MB");
			expect(res.message).toContain("50 MB");
		}

		// Web Audio fallback WAV > 50 MB -> audio_too_large với extractedSize
		extractAudioFromVideoSourceMock.mockResolvedValueOnce({
			ok: false,
			code: "unsupported_container",
			reason: "codec",
		});
		decodeAudioBlobToMono16kWavMock.mockResolvedValueOnce({
			blob: makeFakeWavBlob(SPEAKING_AUDIO_MAX_BYTES + 1024),
			durationSec: 800,
		});
		const midVid = new File([new Uint8Array(1024)], "mid.webm", {
			type: "video/webm",
		});
		const resWavBig = await extractAudioFileFromVideo(midVid, "video/webm");
		expect(resWavBig.ok).toBe(false);
		if (!resWavBig.ok) {
			expect(resWavBig.code).toBe("audio_too_large");
			expect(resWavBig.retryable).toBe(false);
			expect(resWavBig.extractedSize).toBe(SPEAKING_AUDIO_MAX_BYTES + 1024);
		}
	});

	it("hủy qua AbortSignal trả aborted sạch", async () => {
		const controller = new AbortController();
		controller.abort();
		const vid = new File([new Uint8Array(1024)], "clip.mp4", {
			type: "video/mp4",
		});
		const res = await extractAudioFileFromVideo(vid, "video/mp4", {
			signal: controller.signal,
		});
		expect(res).toEqual({
			ok: false,
			code: "aborted",
			message: "",
			retryable: false,
		});
		expect(extractAudioFromVideoSourceMock).not.toHaveBeenCalled();
	});
});
