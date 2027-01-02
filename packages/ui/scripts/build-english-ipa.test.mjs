import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createEnglishIpa } from "../src/lib/english-ipa";
import { arpabetToIpa } from "./build-english-ipa.mjs";

const read = (relative) =>
	readFileSync(new URL(relative, import.meta.url), "utf8");

describe("arpabetToIpa", () => {
	it.each([
		["T IY1 CH ER0", "ˈtiːtʃər"],
		["P ER0 F AO1 R M", "pərˈfɔːrm"],
		["L ER1 N", "lɜːrn"],
		["D EH1 S K", "desk"],
		["IH0 K S K Y UW1 Z", "ɪkˈskjuːz"],
		["EH1 K S T R AH0", "ˈekstrə"],
		["F IH1 NG G ER0", "ˈfɪŋɡər"],
		["HH AE1 P IY0", "ˈhæpi"],
		["L AY1 B R EH2 R IY2", "ˈlaɪbreri"],
		["M AE2 TH AH0 M AE1 T IH0 K S", "ˌmæθəˈmætɪks"],
		["D AW1 N T AW1 N", "ˌdaʊnˈtaʊn"],
		["IH2 N T ER1 N AH0 L", "ɪnˈtɜːrnəl"],
		["ER0 AW1 N D", "əˈraʊnd"],
		["K ER0 IH1 R", "kəˈrɪr"],
		["V ER0 AY1 AH0 T IY0", "vəˈraɪəti"],
	])("%s -> %s", (arpabet, ipa) => {
		expect(arpabetToIpa(arpabet)).toBe(ipa);
	});

	it("rejects an unknown phone instead of dropping it", () => {
		expect(() => arpabetToIpa("XX1 T")).toThrow("XX");
	});
});

const VOWEL = "aeiouæɑɔəɜɪʊʌ";

/**
 * Bỏ khác biệt về quy ước ghi: độ dài, `əʊ` với `oʊ`, `ə` trước l/n/m, `ə` với
 * `ɪ` ở âm không nhấn, trọng âm phụ. Âm của nguyên âm được nhấn thì giữ nguyên.
 */
function comparable(ipa) {
	return ipa
		.replace(/[()\s/.]/g, "")
		.replaceAll("g", "ɡ")
		.replaceAll("əʊ", "oʊ")
		.replaceAll(":", "ː")
		.replaceAll("'", "ˈ")
		.replaceAll("ˌ", "")
		.replaceAll("iː", "I")
		.replaceAll("uː", "U")
		.replaceAll("ː", "")
		.replaceAll("l̩", "əl")
		.replace(new RegExp(`(ˈ[^${VOWEL}IU]*)([${VOWEL}IU])`, "g"), "$1<$2>")
		.replace(/(?<!<)[əɪi](?!>)/g, "ə")
		.replace(new RegExp(`ə(?=[lnm](?![${VOWEL}<IU]))`, "g"), "");
}

describe("generated data", () => {
	const data = read("../src/data/english-ipa.txt");

	it("never splits the r of an unstressed ER from the stressed vowel after it", () => {
		expect(data.match(new RegExp(`^.*ər[ˈˌ][${VOWEL}].*$`, "gm"))).toBeNull();
	});

	// Phần lệch còn lại là giọng Anh trong kho, từ có nhiều cách đọc và từ ghép
	// đánh trọng âm khác nhau. Ngưỡng nằm sát dưới số đo thật để bắt lỗi hệ thống.
	it("agrees with the IPA already in the app's vocabulary library", () => {
		const lookup = createEnglishIpa(data);
		const csv = read("../../db/seed-data/vocab-library/lesson_details.csv");
		const differing = [];
		let compared = 0;
		for (const line of csv.split("\n")) {
			const [, , word = "", ipa = ""] = line.split(",");
			if (!/^[a-z]+$/i.test(word) || !/^\/.+\/$/.test(ipa)) continue;
			const ours = lookup(word);
			if (!ours) continue;
			compared += 1;
			const theirs = comparable(ipa);
			if (!ours.some((reading) => comparable(reading) === theirs)) {
				differing.push(`${word} ${ours.join(", ")} ${ipa}`);
			}
		}
		const agreement = 1 - differing.length / compared;
		expect(compared).toBeGreaterThan(4_000);
		expect(agreement, differing.slice(0, 40).join("\n")).toBeGreaterThan(0.84);
	});
});
