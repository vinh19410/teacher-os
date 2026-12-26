import { VOCAB_ERROR_CODES } from "@teacher-os/api/contracts";
import {
	buildReadingIllustrationPrompt,
	type ReadingIllustrationPromptInput,
} from "@teacher-os/api/lib/glm-reading-image";
import {
	buildVocabIllustrationPrompt,
	GlmVocabImageError,
	type VocabImagePromptInput,
} from "@teacher-os/api/lib/glm-vocab-image";
import type {
	GeneratedReadingIllustration,
	ReadingIllustrationGenerator,
} from "../study-pack/reading-image-generator";
import type {
	GeneratedVocabImage,
	VocabImageGenerator,
} from "./image-generator";

function crc32(bytes: Uint8Array): number {
	let crc = 0xffffffff;
	for (const byte of bytes) {
		crc ^= byte;
		for (let bit = 0; bit < 8; bit += 1) {
			crc = (crc >>> 1) ^ ((crc & 1) !== 0 ? 0xedb88320 : 0);
		}
	}
	return (crc ^ 0xffffffff) >>> 0;
}

function adler32(bytes: Uint8Array): number {
	let a = 1;
	let b = 0;
	for (const byte of bytes) {
		a = (a + byte) % 65521;
		b = (b + a) % 65521;
	}
	return ((b << 16) | a) >>> 0;
}

function writeUint32BE(target: Uint8Array, offset: number, value: number) {
	target[offset] = (value >>> 24) & 0xff;
	target[offset + 1] = (value >>> 16) & 0xff;
	target[offset + 2] = (value >>> 8) & 0xff;
	target[offset + 3] = value & 0xff;
}

function pngChunk(type: string, data: Uint8Array): Uint8Array {
	const out = new Uint8Array(12 + data.byteLength);
	writeUint32BE(out, 0, data.byteLength);
	for (let i = 0; i < 4; i += 1) {
		out[4 + i] = type.charCodeAt(i);
	}
	out.set(data, 8);
	const crc = crc32(out.subarray(4, 8 + data.byteLength));
	writeUint32BE(out, 8 + data.byteLength, crc);
	return out;
}

function concatBytes(parts: readonly Uint8Array[]): Uint8Array {
	let total = 0;
	for (const part of parts) total += part.byteLength;
	const out = new Uint8Array(total);
	let offset = 0;
	for (const part of parts) {
		out.set(part, offset);
		offset += part.byteLength;
	}
	return out;
}

/**
 * Sinh ảnh PNG thuần JS (stored zlib block, không cần `node:zlib`)
 * với màu và họa tiết sọc đơn giản tất định theo nội dung.
 * Mặc định 64×64 (tổng payload ~12.3 KB); hỗ trợ kích thước 16:9 nhỏ (vd 128×72)
 * miễn `(1 + width * 3) * height <= 65535` (giới hạn 1 stored zlib block).
 */
export function buildDeterministicTestPng(
	seedText: string,
	variant = 0,
	dimensions?: { width?: number; height?: number },
): Uint8Array {
	let hash = 2166136261 ^ variant;
	for (let i = 0; i < seedText.length; i += 1) {
		hash ^= seedText.charCodeAt(i);
		hash = Math.imul(hash, 16777619);
	}
	const r = 60 + ((hash >>> 0) % 140);
	const g = 60 + ((hash >>> 8) % 140);
	const b = 60 + ((hash >>> 16) % 140);

	const width = dimensions?.width ?? 64;
	const height = dimensions?.height ?? 64;
	const rowSize = 1 + width * 3;
	const rawLength = rowSize * height;
	if (rawLength > 65535) {
		throw new Error("buildDeterministicTestPng dimensions exceed 1 zlib block");
	}
	const raw = new Uint8Array(rawLength);
	const xMin = Math.floor(width / 4);
	const xMax = Math.floor((width * 3) / 4);
	const yMin = Math.floor(height / 4);
	const yMax = Math.floor((height * 3) / 4);
	for (let y = 0; y < height; y += 1) {
		const rowOffset = y * rowSize;
		raw[rowOffset] = 0; // filter None
		for (let x = 0; x < width; x += 1) {
			const px = rowOffset + 1 + x * 3;
			const inCenter = x >= xMin && x < xMax && y >= yMin && y < yMax;
			raw[px] = inCenter ? Math.min(255, r + 45) : r;
			raw[px + 1] = inCenter ? Math.min(255, g + 45) : g;
			raw[px + 2] = inCenter ? Math.min(255, b + 45) : b;
		}
	}

	// Uncompressed zlib stream (raw length = 12352 < 65535 -> 1 block)
	const len = raw.byteLength;
	const nlen = ~len & 0xffff;
	const zlib = new Uint8Array(2 + 5 + len + 4);
	zlib[0] = 0x78;
	zlib[1] = 0x01;
	zlib[2] = 0x01; // BFINAL=1, BTYPE=00 (uncompressed)
	zlib[3] = len & 0xff;
	zlib[4] = (len >>> 8) & 0xff;
	zlib[5] = nlen & 0xff;
	zlib[6] = (nlen >>> 8) & 0xff;
	zlib.set(raw, 7);
	writeUint32BE(zlib, 7 + len, adler32(raw));

	const signature = new Uint8Array([
		0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
	]);
	const ihdr = new Uint8Array(13);
	writeUint32BE(ihdr, 0, width);
	writeUint32BE(ihdr, 4, height);
	ihdr[8] = 8; // bit depth
	ihdr[9] = 2; // RGB

	return concatBytes([
		signature,
		pngChunk("IHDR", ihdr),
		pngChunk("IDAT", zlib),
		pngChunk("IEND", new Uint8Array(0)),
	]);
}

function throwFakeGlmMarkerError(markerSource: string): void {
	const marker = markerSource.toLowerCase();
	if (marker.includes("__glm_rate_limit__")) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_RATE_LIMITED,
			"fake rate limited",
			429,
			5_000,
		);
	}
	if (marker.includes("__glm_blocked__")) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_CONTENT_BLOCKED,
			"fake content blocked",
			400,
		);
	}
	if (marker.includes("__glm_timeout__")) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_TIMEOUT,
			"fake timeout",
		);
	}
	if (marker.includes("__glm_fail__")) {
		throw new GlmVocabImageError(
			VOCAB_ERROR_CODES.IMAGE_GEN_FAILED,
			"fake generation failure",
			502,
		);
	}
}

/**
 * Fake generator offline cho E2E & unit test (#1171).
 * Hỗ trợ trigger lỗi deterministic qua từ khoá trong `input.word`:
 * - `__glm_fail__` -> IMAGE_GEN_FAILED
 * - `__glm_rate_limit__` -> IMAGE_GEN_RATE_LIMITED
 * - `__glm_blocked__` -> IMAGE_GEN_CONTENT_BLOCKED
 * - `__glm_timeout__` -> IMAGE_GEN_TIMEOUT
 */
export function createFakeVocabImageGenerator(): VocabImageGenerator & {
	calls: VocabImagePromptInput[];
} {
	const calls: VocabImagePromptInput[] = [];
	return {
		calls,
		async generate(input): Promise<GeneratedVocabImage> {
			calls.push(input);
			throwFakeGlmMarkerError(input.word);

			return {
				bytes: buildDeterministicTestPng(input.word, calls.length),
				contentType: "image/png",
				prompt: buildVocabIllustrationPrompt(input),
			};
		},
	};
}

/**
 * Fake generator 16:9 (128×72) offline cho ảnh minh hoạ bài Reading Self Study trong E2E & unit test.
 * Hỗ trợ trigger lỗi deterministic qua từ khoá trong `title` hoặc `customPrompt`.
 */
export function createFakeReadingIllustrationGenerator(): ReadingIllustrationGenerator & {
	calls: ReadingIllustrationPromptInput[];
} {
	const calls: ReadingIllustrationPromptInput[] = [];
	return {
		calls,
		async generate(input): Promise<GeneratedReadingIllustration> {
			calls.push(input);
			throwFakeGlmMarkerError(`${input.title} ${input.customPrompt ?? ""}`);

			return {
				bytes: buildDeterministicTestPng(
					`${input.title}:${input.customPrompt ?? ""}`,
					calls.length,
					{ width: 128, height: 72 },
				),
				contentType: "image/png",
				prompt: buildReadingIllustrationPrompt(input),
			};
		},
	};
}
