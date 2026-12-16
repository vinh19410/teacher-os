import { describe, expect, test } from "vitest";
import { LIBRARY_AUDIO_MIME } from "../library-contracts";
import {
	extensionForFeedbackAudioMime,
	feedbackAudioDownloadFilename,
	formatAudioDuration,
	formatAudioFileSize,
	GRADING_FEEDBACK_AUDIO_MAX_BYTES,
	GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC,
	GRADING_FEEDBACK_AUDIO_MIMES,
	GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC,
	isLibraryAudioMime,
	normalizeFeedbackAudioMime,
	pickSupportedFeedbackAudioMime,
	resolveFeedbackAudioUploadMeta,
} from "./feedback-audio";

function bytes(...values: number[]): Uint8Array {
	return new Uint8Array(values);
}

describe("feedback-audio helpers", () => {
	test("hằng số giới hạn khớp đặc tả 15 MB và 1..300 giây", () => {
		expect(GRADING_FEEDBACK_AUDIO_MAX_BYTES).toBe(15 * 1024 * 1024);
		expect(GRADING_FEEDBACK_AUDIO_MIN_DURATION_SEC).toBe(1);
		expect(GRADING_FEEDBACK_AUDIO_MAX_DURATION_SEC).toBe(300);
	});

	test("normalizeFeedbackAudioMime chuẩn hoá alias audio và từ chối video/HTML/SVG/rỗng", () => {
		expect(normalizeFeedbackAudioMime("audio/mp4;codecs=mp4a.40.2")).toBe(
			"audio/mp4",
		);
		expect(normalizeFeedbackAudioMime("Audio/X-M4A")).toBe("audio/mp4");
		expect(normalizeFeedbackAudioMime("audio/m4a")).toBe("audio/mp4");
		expect(normalizeFeedbackAudioMime("audio/mp4a-latm")).toBe("audio/mp4");
		expect(normalizeFeedbackAudioMime("audio/webm;codecs=opus")).toBe(
			"audio/webm",
		);
		expect(normalizeFeedbackAudioMime("audio/opus")).toBe("audio/ogg");
		expect(normalizeFeedbackAudioMime("audio/x-opus+ogg")).toBe("audio/ogg");
		expect(normalizeFeedbackAudioMime("application/ogg")).toBe("audio/ogg");
		expect(normalizeFeedbackAudioMime("audio/mp3")).toBe("audio/mpeg");
		expect(normalizeFeedbackAudioMime("audio/x-mpeg-3")).toBe("audio/mpeg");
		expect(normalizeFeedbackAudioMime("audio/vnd.wave")).toBe("audio/wav");
		expect(normalizeFeedbackAudioMime("audio/adts")).toBe("audio/aac");

		for (const rejected of [
			"",
			"   ",
			"video/mp4",
			"video/webm",
			"text/html",
			"image/svg+xml",
			"application/octet-stream",
			"application/javascript",
		]) {
			expect(normalizeFeedbackAudioMime(rejected)).toBeNull();
		}
	});

	test("resolveFeedbackAudioUploadMeta ưu tiên magic bytes hơn MIME của trình duyệt", () => {
		// Safari iOS trả video/mp4 hoặc "" cho ISO BMFF ftypM4A
		const m4aHead = bytes(
			0x00,
			0x00,
			0x00,
			0x18,
			0x66,
			0x74,
			0x79,
			0x70, // ftyp
			0x4d,
			0x34,
			0x41,
			0x20, // M4A
			0x00,
			0x00,
			0x00,
			0x00,
		);
		expect(resolveFeedbackAudioUploadMeta("video/mp4", m4aHead)).toEqual({
			contentType: "audio/mp4",
			filename: "nhan-xet-giao-vien.m4a",
		});
		expect(resolveFeedbackAudioUploadMeta("", m4aHead)).toEqual({
			contentType: "audio/mp4",
			filename: "nhan-xet-giao-vien.m4a",
		});

		// Chrome trả video/webm cho WebM EBML
		const webmHead = bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81);
		expect(resolveFeedbackAudioUploadMeta("video/webm", webmHead)).toEqual({
			contentType: "audio/webm",
			filename: "nhan-xet-giao-vien.webm",
		});

		// OggS
		const oggHead = bytes(0x4f, 0x67, 0x67, 0x53, 0x00, 0x02);
		expect(resolveFeedbackAudioUploadMeta("", oggHead)).toEqual({
			contentType: "audio/ogg",
			filename: "nhan-xet-giao-vien.ogg",
		});

		// ID3 MP3
		const mp3Head = bytes(0x49, 0x44, 0x33, 0x04, 0x00);
		expect(resolveFeedbackAudioUploadMeta("audio/mp3", mp3Head)).toEqual({
			contentType: "audio/mpeg",
			filename: "nhan-xet-giao-vien.mp3",
		});

		// RIFF....WAVE
		const wavHead = bytes(
			0x52,
			0x49,
			0x46,
			0x46,
			0x24,
			0x00,
			0x00,
			0x00,
			0x57,
			0x41,
			0x56,
			0x45,
		);
		expect(resolveFeedbackAudioUploadMeta("audio/x-wav", wavHead)).toEqual({
			contentType: "audio/wav",
			filename: "nhan-xet-giao-vien.wav",
		});
	});

	test("pickSupportedFeedbackAudioMime chọn theo thứ tự ưu tiên mp4 -> webm -> ogg", () => {
		expect(
			pickSupportedFeedbackAudioMime({
				isTypeSupported: (mime) =>
					mime === "audio/webm;codecs=opus" || mime === "audio/mp4",
			}),
		).toBe("audio/mp4");

		expect(
			pickSupportedFeedbackAudioMime({
				isTypeSupported: (mime) => mime === "audio/webm;codecs=opus",
			}),
		).toBe("audio/webm;codecs=opus");

		expect(
			pickSupportedFeedbackAudioMime({
				isTypeSupported: () => false,
			}),
		).toBe("");
		expect(pickSupportedFeedbackAudioMime(undefined)).toBe("");
	});

	test("formatAudioDuration, formatAudioFileSize và extension/filename helpers", () => {
		expect(formatAudioDuration(-5)).toBe("00:00");
		expect(formatAudioDuration(0)).toBe("00:00");
		expect(formatAudioDuration(9)).toBe("00:09");
		expect(formatAudioDuration(65)).toBe("01:05");
		expect(formatAudioDuration(300)).toBe("05:00");

		expect(formatAudioFileSize(512)).toBe("1 KB");
		expect(formatAudioFileSize(150 * 1024)).toBe("150 KB");
		expect(formatAudioFileSize(1_363_148)).toBe("1,3 MB");

		expect(extensionForFeedbackAudioMime("audio/mp4")).toBe("m4a");
		expect(feedbackAudioDownloadFilename("audio/mp4")).toBe(
			"nhan-xet-giao-vien.m4a",
		);
		expect(feedbackAudioDownloadFilename("text/html")).toBe(
			"nhan-xet-giao-vien",
		);

		expect(isLibraryAudioMime("audio/webm;codecs=opus")).toBe(true);
		expect(isLibraryAudioMime("video/mp4")).toBe(false);
		expect([...GRADING_FEEDBACK_AUDIO_MIMES].sort()).toEqual(
			Object.keys(LIBRARY_AUDIO_MIME).sort(),
		);
	});
});
