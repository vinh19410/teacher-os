import { readdirSync, readFileSync } from "node:fs";
import { tokenizeShadowingSentence } from "@teacher-os/api/lib/shadowing";
import { afterEach, describe, expect, it, vi } from "vitest";
import { createEnglishIpa } from "./english-ipa";

// Đường dẫn đi qua tham số: Vite đổi `new URL("chuỗi", import.meta.url)` thành URL của asset.
const locate = (relative: string) => new URL(relative, import.meta.url);
const read = (relative: string) => readFileSync(locate(relative), "utf8");
const data = read("../data/english-ipa.txt");
const lookup = createEnglishIpa(data);

describe("createEnglishIpa", () => {
	it.each([
		["don't", "doʊnt"],
		["don’t,", "doʊnt"],
		["I'm", "aɪm"],
		["my", "maɪ"],
		["name's", "neɪmz"],
		["“English?”", "ˈɪŋɡlɪʃ"],
		["'Hello'", "həˈloʊ"],
		["'em", "əm"],
		["Kiki", "ˈkiːki"],
		["Dr.", "ˈdɑːktər"],
		["T-shirt", "ˈtiːʃɜːrt"],
		["co-workers?", "ˌkoʊˈwɜːrkərz"],
		["world-famous.", "wɜːrld ˈfeɪməs"],
		["9-to-5", "naɪn tuː faɪv"],
		["42", "ˈfɔːrti tuː"],
		["U.S.", "ˌjuːˈes"],
	])("reads %s as %s", (word, ipa) => {
		expect(lookup(word)?.[0]).toBe(ipa);
	});

	it.each([
		"1900s",
		"2024",
		"05",
		"$5",
		"50%",
		"7:30",
		"—",
		"...",
		"",
		"#",
		"# Copyright",
		"blorptastic",
		"well-blorptastic",
	])("leaves %j blank instead of guessing", (word) => {
		expect(lookup(word)).toBeNull();
	});

	it("keeps both readings when the spelling cannot tell them apart", () => {
		expect(lookup("read")).toEqual(["riːd", "red"]);
		expect(lookup("Excuse")).toEqual(["ɪkˈskjuːz"]);
	});

	it("finds every line of the data file, and never the licence text", () => {
		const lines = data.trimEnd().split("\n");
		const entries = lines.filter((line) => !line.startsWith("#"));
		expect(entries.length).toBeGreaterThan(126_000);
		expect(data).toContain("Carnegie Mellon University. All rights reserved.");
		const broken = entries.filter((line) => {
			const [word = "", ...readings] = line.split("\t");
			// `u.s` luôn được đọc là `u.s.`; từ mở hoặc kết bằng dấu câu tra bằng dạng đã bỏ dấu.
			return (
				/^[a-z]/.test(word) &&
				!word.endsWith(".") &&
				word !== "u.s" &&
				lookup(word)?.join() !== readings.join()
			);
		});
		expect(broken).toEqual([]);
	});
});

interface SeedLesson {
	id: string;
	questions: { stem: string; type?: string }[];
}

function shadowingLessons(): SeedLesson[] {
	const found: SeedLesson[] = [];
	const visit = (node: unknown) => {
		if (Array.isArray(node)) {
			node.forEach(visit);
			return;
		}
		if (!node || typeof node !== "object") return;
		const { questions } = node as Partial<SeedLesson>;
		if (
			Array.isArray(questions) &&
			questions.some((question) => question.type === "shadowing")
		) {
			found.push(node as SeedLesson);
			return;
		}
		Object.values(node).forEach(visit);
	};
	const packs = locate("../../../db/seed-data/study-packs/");
	for (const file of readdirSync(packs)) {
		if (!file.endsWith(".json") || file.includes("manifest")) continue;
		visit(JSON.parse(readFileSync(new URL(file, packs), "utf8")));
	}
	return found;
}

describe("coverage of the shadowing lessons", () => {
	const lessons = shadowingLessons();

	it("finds the lessons to check", () => {
		expect(lessons.length).toBeGreaterThanOrEqual(14);
	});

	it.each(lessons.map((lesson) => [lesson.id, lesson] as const))(
		"has IPA for at least 95%% of the words of %s",
		(_id, lesson) => {
			const words = lesson.questions
				.flatMap((question) => tokenizeShadowingSentence(question.stem))
				.filter((token) => !token.isPunctuationOnly)
				.map((token) => token.raw);
			const missing = words.filter((word) => lookup(word) === null);
			expect(
				1 - missing.length / words.length,
				missing.join(" "),
			).toBeGreaterThanOrEqual(0.95);
		},
	);
});

describe("loadEnglishIpa", () => {
	afterEach(() => vi.unstubAllGlobals());

	it("fetches once, and tries again after a failure", async () => {
		vi.resetModules();
		const { loadEnglishIpa } = await import("./english-ipa");
		const fetchMock = vi
			.fn()
			.mockResolvedValueOnce(new Response("", { status: 503 }))
			.mockResolvedValueOnce(new Response("<!doctype html>"))
			.mockResolvedValue(new Response("# notice\nhello\thəˈloʊ\n"));
		vi.stubGlobal("fetch", fetchMock);
		await expect(loadEnglishIpa()).rejects.toThrow("503");
		await expect(loadEnglishIpa()).rejects.toThrow();
		const loaded = await loadEnglishIpa();
		expect(loaded("Hello")).toEqual(["həˈloʊ"]);
		await loadEnglishIpa();
		expect(fetchMock).toHaveBeenCalledTimes(3);
	});
});
