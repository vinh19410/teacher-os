import { describe, expect, it } from "vitest";
import {
	matchesVocabImageMagic,
	normalizeVocabImageMimeType,
	resolveVocabImageMimeType,
	VOCAB_IMAGE_MAX_BYTES,
	vocabImageExtensionMatches,
} from "./vocab-media";
import {
	deserializeVocabSynonyms,
	normalizeVocabSynonyms,
	parseVocabSynonymsText,
	serializeVocabSynonyms,
} from "./vocab-synonyms";

describe("vocab-media validation", () => {
	it("resolves and validates PNG/JPEG/WEBP extensions, aliases, and magic bytes", () => {
		expect(VOCAB_IMAGE_MAX_BYTES).toBe(5 * 1024 * 1024);
		expect(normalizeVocabImageMimeType("image/jpg; charset=utf-8")).toBe(
			"image/jpeg",
		);
		expect(normalizeVocabImageMimeType("image/x-png")).toBe("image/png");
		expect(normalizeVocabImageMimeType("image/svg+xml")).toBeNull();

		expect(resolveVocabImageMimeType("apple.png", "")).toBe("image/png");
		expect(resolveVocabImageMimeType("apple.jpg", "image/jpeg")).toBe(
			"image/jpeg",
		);
		expect(resolveVocabImageMimeType("apple.png", "image/jpeg")).toBeNull();
		expect(resolveVocabImageMimeType("icon.svg", "image/svg+xml")).toBeNull();

		expect(vocabImageExtensionMatches("photo.webp", "image/webp")).toBe(true);
		expect(vocabImageExtensionMatches("photo.png", "image/webp")).toBe(false);

		const pngHead = new Uint8Array([
			0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
		]);
		const jpgHead = new Uint8Array([0xff, 0xd8, 0xff, 0xe0]);
		const webpHead = new TextEncoder().encode("RIFF\x00\x00\x00\x00WEBPVP8 ");
		const htmlHead = new TextEncoder().encode("<html><svg>");

		expect(matchesVocabImageMagic("image/png", pngHead)).toBe(true);
		expect(matchesVocabImageMagic("image/jpeg", jpgHead)).toBe(true);
		expect(matchesVocabImageMagic("image/webp", webpHead)).toBe(true);
		expect(matchesVocabImageMagic("image/png", htmlHead)).toBe(false);
		expect(matchesVocabImageMagic("image/svg+xml", htmlHead)).toBe(false);
	});
});

describe("vocab-synonyms helpers", () => {
	it("normalizes, deduplicates case-insensitively, parses text, and round-trips JSON", () => {
		expect(
			normalizeVocabSynonyms(["  strong  ", "Strong", "tough", "", "  "]),
		).toEqual(["strong", "tough"]);
		expect(parseVocabSynonymsText("tough; Adaptable, tough,  firm")).toEqual([
			"tough",
			"Adaptable",
			"firm",
		]);
		expect(serializeVocabSynonyms([])).toBeNull();
		const encoded = serializeVocabSynonyms(["resilient", "hardy"]);
		expect(encoded).toBe('["resilient","hardy"]');
		expect(deserializeVocabSynonyms(encoded)).toEqual(["resilient", "hardy"]);
		expect(deserializeVocabSynonyms("not-json")).toEqual([]);
	});
});
