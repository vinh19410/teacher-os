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
	])("%s -> %s", (arpabet, ipa) => {
		expect(arpabetToIpa(arpabet)).toBe(ipa);
	});

	it("rejects an unknown phone instead of dropping it", () => {
		expect(() => arpabetToIpa("XX1 T")).toThrow("XX");
	});
});

/** Bỏ khác biệt về cách ghi, giữ lại khác biệt về âm và vị trí trọng âm. */
function comparable(ipa) {
	return ipa
		.replace(/[()\s/]/g, "")
		.replaceAll("g", "ɡ")
		.replaceAll("əʊ", "oʊ")
		.replaceAll(":", "ː")
		.replaceAll("'", "ˈ")
		.replace(/ə(?=[lnm](?![aeiouæɑɔəɜɪʊʌ]))/g, "")
		.replace(/əl|l̩/g, "l")
		.replace(/[ɪiəʌ]ː?/g, "ə")
		.replace(/[ˌː]/g, "")
		.replace(/^ˈ(?=[^aeiouæɑɔəɜɪʊʌ]*[aeiouæɑɔəɜɪʊʌ]+[^aeiouæɑɔəɜɪʊʌ]*$)/, "");
}

describe("generated data", () => {
	it("agrees with the American IPA already in the app's vocabulary library", () => {
		const lookup = createEnglishIpa(read("../src/data/english-ipa.txt"));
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
		expect(compared).toBeGreaterThan(4_000);
		expect(
			1 - differing.length / compared,
			differing.slice(0, 40).join("\n"),
		).toBeGreaterThan(0.8);
	});
});
