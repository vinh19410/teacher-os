/**
 * Sinh `src/data/english-ipa.txt` từ CMU Pronouncing Dictionary.
 *
 * Cách chạy: tải `cmudict.dict` và `LICENSE` ở commit CMUDICT_COMMIT của
 * https://github.com/cmusphinx/cmudict rồi:
 *   node scripts/build-english-ipa.mjs <thư mục chứa hai tệp>
 */
import { createHash } from "node:crypto";
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const CMUDICT_COMMIT = "74790861f652b15e4ac49015a90074ad62a27690";
const SOURCE_SHA256 = {
	"cmudict.dict":
		"81917843c7f44ce2b094ac63873c2c7a4cf802040792c455ba3ca406891c3d22",
	LICENSE: "bd4ce8e44170a5f9f481310ca85c51de3c4f851a65e679b40e603b143bd3542a",
};

const CONSONANTS = {
	B: "b",
	CH: "tʃ",
	D: "d",
	DH: "ð",
	F: "f",
	G: "ɡ",
	HH: "h",
	JH: "dʒ",
	K: "k",
	L: "l",
	M: "m",
	N: "n",
	NG: "ŋ",
	P: "p",
	R: "r",
	S: "s",
	SH: "ʃ",
	T: "t",
	TH: "θ",
	V: "v",
	W: "w",
	Y: "j",
	Z: "z",
	ZH: "ʒ",
};

/** Cách ghi kiểu Mỹ của Oxford, cùng kiểu với kho từ vựng của app. */
const VOWELS = {
	AA: "ɑː",
	AE: "æ",
	AH: "ʌ",
	AO: "ɔː",
	AW: "aʊ",
	AY: "aɪ",
	EH: "e",
	ER: "ɜːr",
	EY: "eɪ",
	IH: "ɪ",
	IY: "iː",
	OW: "oʊ",
	OY: "ɔɪ",
	UH: "ʊ",
	UW: "uː",
};
/** Nguyên âm không mang trọng âm thì đọc ngắn hoặc thành âm schwa. */
const UNSTRESSED_VOWELS = { AH: "ə", ER: "ər", IY: "i", UW: "u" };

/** Trọng âm phụ đứng sau trọng âm chính không ghi dấu, và hai âm này đọc ngắn. */
const SHORT_AFTER_PRIMARY = new Set(["IY", "UW"]);
/** CMUdict ghi trọng âm phụ cho tiền tố `in-`, `en-` ngay trước trọng âm chính. */
const WEAK_BEFORE_PRIMARY = new Set(["IH", "EH"]);

/** Cụm phụ âm được phép mở đầu một âm tiết tiếng Anh. */
const ONSET_CLUSTERS = new Set(
	[
		"P L,P R,P Y,B L,B R,B Y,T R,T W,D R,D W,K L,K R,K W,K Y,G L,G R,G W,G Y",
		"F L,F R,F Y,V Y,TH R,TH W,SH R,HH Y,HH W,M Y,S P,S T,S K,S M,S N,S L,S W,S F",
		"S P L,S P R,S P Y,S T R,S K R,S K W,S K Y",
	]
		.join(",")
		.split(","),
);

/**
 * CMUdict không xếp cách đọc theo độ phổ biến. Các từ dưới đây có một cách đọc
 * hay gặp hơn hẳn nhưng không đứng đầu.
 */
const PREFERRED = {
	abstract: "AE1 B S T R AE2 K T",
	accept: "AH0 K S EH1 P T",
	address: "AH0 D R EH1 S",
	africa: "AE1 F R IH0 K AH0",
	an: "AH0 N",
	and: "AE1 N D",
	audience: "AO1 D IY0 AH0 N S",
	awesome: "AO1 S AH0 M",
	awkward: "AO1 K W ER0 D",
	buffet: "B AH0 F EY1",
	cause: "K AO1 Z",
	combine: "K AH0 M B AY1 N",
	concrete: "K AA1 N K R IY0 T",
	convert: "K AH0 N V ER1 T",
	costume: "K AA1 S T UW0 M",
	decade: "D EH1 K EY0 D",
	detour: "D IY1 T UH0 R",
	discount: "D IH1 S K AW0 N T",
	dr: "D AA1 K T ER0",
	"dr.": "D AA1 K T ER0",
	escort: "EH1 S K AO0 R T",
	excuse: "IH0 K S K Y UW1 Z",
	impact: "IH1 M P AE0 K T",
	import: "IH1 M P AO2 R T",
	incense: "IH1 N S EH2 N S",
	overcome: "OW2 V ER0 K AH1 M",
	perfect: "P ER1 F IH2 K T",
	recall: "R IH0 K AO1 L",
	refund: "R IY1 F AH2 N D",
	sometimes: "S AH1 M T AY2 M Z",
	sow: "S OW1",
	subject: "S AH1 B JH IH0 K T",
	survey: "S ER1 V EY2",
	undertake: "AH2 N D ER0 T EY1 K",
	underwater: "AH2 N D ER0 W AO1 T ER0",
	upgrade: "AH1 P G R EY1 D",
	was: "W AH1 Z",
	wind: "W IH1 N D",
	wound: "W UW1 N D",
};

/**
 * Nhìn chữ không biết đọc cách nào vì còn tùy nghĩa hoặc từ loại, và cả hai đều
 * hay gặp. Giữ cả hai, cách phổ biến đứng trước.
 */
const TWO_READINGS = {
	alternate: ["AO1 L T ER0 N AH0 T", "AO1 L T ER0 N EY2 T"],
	associate: ["AH0 S OW1 S IY0 EY2 T", "AH0 S OW1 S IY0 AH0 T"],
	bow: ["B AW1", "B OW1"],
	close: ["K L OW1 Z", "K L OW1 S"],
	content: ["K AA1 N T EH0 N T", "K AH0 N T EH1 N T"],
	deliberate: ["D IH0 L IH1 B R AH0 T", "D IH0 L IH1 B ER0 EY2 T"],
	duplicate: ["D UW1 P L AH0 K AH0 T", "D UW1 P L AH0 K EY2 T"],
	elaborate: ["IH0 L AE1 B R AH0 T", "IH0 L AE1 B ER0 EY2 T"],
	estimate: ["EH1 S T AH0 M AH0 T", "EH1 S T AH0 M EY2 T"],
	graduate: ["G R AE1 JH UW0 AH0 T", "G R AE1 JH UW0 EY2 T"],
	increase: ["IH0 N K R IY1 S", "IH1 N K R IY2 S"],
	lead: ["L IY1 D", "L EH1 D"],
	live: ["L IH1 V", "L AY1 V"],
	lives: ["L IH1 V Z", "L AY1 V Z"],
	object: ["AA1 B JH EH0 K T", "AH0 B JH EH1 K T"],
	objects: ["AA1 B JH EH0 K T S", "AH0 B JH EH1 K T S"],
	permit: ["P ER0 M IH1 T", "P ER1 M IH2 T"],
	present: ["P R EH1 Z AH0 N T", "P R IH0 Z EH1 N T"],
	presents: ["P R EH1 Z AH0 N T S", "P R IH0 Z EH1 N T S"],
	read: ["R IY1 D", "R EH1 D"],
	record: ["R EH1 K ER0 D", "R IH0 K AO1 R D"],
	records: ["R EH1 K ER0 D Z", "R IH0 K AO1 R D Z"],
	separate: ["S EH1 P R AH0 T", "S EH1 P ER0 EY2 T"],
	tear: ["T EH1 R", "T IH1 R"],
	tears: ["T IH1 R Z", "T EH1 R Z"],
	use: ["Y UW1 Z", "Y UW1 S"],
	uses: ["Y UW1 Z IH0 Z", "Y UW1 S IH0 Z"],
};

export function arpabetToIpa(arpabet) {
	const phones = arpabet.split(" ").map((phone) => {
		const stress = phone.match(/\d$/)?.[0] ?? null;
		return { base: phone.replace(/\d$/, ""), stress };
	});
	const syllables = phones.filter((phone) => phone.stress !== null).length;
	// Từ ghép như `downtown` có hai trọng âm chính: âm sau giữ vai chính.
	const primary = phones.findLastIndex((phone) => phone.stress === "1");
	const nextVowel = (index) =>
		phones.findIndex((phone, at) => at > index && phone.stress !== null);
	const out = phones.map(({ base, stress }, index) => {
		const short =
			stress === "0" ||
			(stress === "2" && index > primary && SHORT_AFTER_PRIMARY.has(base));
		const symbol =
			stress === null
				? CONSONANTS[base]
				: ((short ? UNSTRESSED_VOWELS[base] : null) ?? VOWELS[base]);
		if (!symbol) throw new Error(`Âm lạ: ${base}`);
		return symbol;
	});
	phones.forEach(({ base, stress }, index) => {
		if (syllables < 2 || stress === null || stress === "0") return;
		if (index > primary) return;
		const weak =
			stress === "2" &&
			WEAK_BEFORE_PRIMARY.has(base) &&
			nextVowel(index) === primary;
		if (weak) return;
		let start = index;
		while (start > 0 && phones[start - 1].stress === null) {
			const onset = phones.slice(start - 1, index).map((phone) => phone.base);
			const legal =
				onset.length === 1
					? onset[0] !== "NG"
					: ONSET_CLUSTERS.has(onset.join(" "));
			if (!legal) break;
			start -= 1;
		}
		const mark = index === primary ? "ˈ" : "ˌ";
		// Âm ER mang theo /r/ của chính nó. Khi nguyên âm có trọng âm đứng ngay
		// sau, /r/ đó mở âm tiết mới: `around` là `əˈraʊnd`, không phải `ərˈaʊnd`.
		if (start === index && phones[index - 1]?.base === "ER") {
			out[index - 1] = out[index - 1].slice(0, -1);
			out[index] = `${mark}r${out[index]}`;
			return;
		}
		out[start] = mark + out[start];
	});
	return out.join("");
}

/** @returns {[word: string, readings: string[]][]} xếp theo mã ký tự */
export function buildEntries(cmudict) {
	const entries = new Map();
	for (const line of cmudict.split("\n")) {
		const [word, ...phones] = line.split(" #")[0].trim().split(" ");
		if (!word || word.endsWith(")")) continue;
		entries.set(word, [arpabetToIpa(phones.join(" "))]);
	}
	for (const [word, reading] of Object.entries(PREFERRED)) {
		entries.set(word, [arpabetToIpa(reading)]);
	}
	for (const [word, readings] of Object.entries(TWO_READINGS)) {
		entries.set(word, readings.map(arpabetToIpa));
	}
	return [...entries].sort(([a], [b]) => (a < b ? -1 : 1));
}

function readSource(sourceDir, name) {
	const bytes = readFileSync(path.join(sourceDir, name));
	const sha256 = createHash("sha256").update(bytes).digest("hex");
	if (sha256 !== SOURCE_SHA256[name]) {
		throw new Error(`${name} không đúng bản đã chọn: ${sha256}`);
	}
	return bytes.toString("utf8");
}

function main(sourceDir) {
	const entries = buildEntries(readSource(sourceDir, "cmudict.dict"));
	// Giấy phép phải đi cùng bản gửi xuống trình duyệt, nên nằm ngay trong tệp.
	const header = [
		"Derived from the CMU Pronouncing Dictionary",
		`https://github.com/cmusphinx/cmudict at ${CMUDICT_COMMIT}`,
		"Converted from ARPABET to IPA by packages/ui/scripts/build-english-ipa.mjs.",
		"",
		...readSource(sourceDir, "LICENSE").trimEnd().split("\n"),
	].map((line) => `# ${line}`.trimEnd());
	const body = entries.map(([word, readings]) =>
		[word, ...readings].join("\t"),
	);
	const target = fileURLToPath(
		new URL("../src/data/english-ipa.txt", import.meta.url),
	);
	writeFileSync(target, `${[...header, ...body].join("\n")}\n`);
	console.log(`${body.length} từ -> ${target}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
	main(process.argv[2] ?? ".");
}
