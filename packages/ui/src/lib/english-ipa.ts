import englishIpaUrl from "../data/english-ipa.txt?url";

/**
 * Các cách đọc kiểu Mỹ của một từ tiếng Anh, cách phổ biến đứng trước; `null`
 * khi không có dữ liệu. Nhận cả chữ lấy thẳng từ câu, còn dính dấu câu.
 */
export type EnglishIpaLookup = (word: string) => readonly string[] | null;

const EDGE_PUNCTUATION =
	/^["“”«»()[\]{}.,!?;:…–—-]+|["“”«»()[\]{}.,!?;:…–—-]+$/g;
const ONES =
	"zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split(
		" ",
	);
const TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split(" ");

/** Số từ 0 đến 99 chỉ có một cách đọc; số lớn hơn có thể là năm, giờ, số nhà. */
function numberWords(text: string): string[] | null {
	if (!/^(?:\d|[1-9]\d)$/.test(text)) return null;
	const value = Number(text);
	const small = ONES[value];
	if (small) return [small];
	const ones = ONES[value % 10];
	const tens = TENS[Math.floor(value / 10) - 2];
	if (!tens || !ones) return null;
	return value % 10 === 0 ? [tens] : [tens, ones];
}

/** `data` là nội dung `english-ipa.txt`: mỗi dòng một từ, xếp theo mã ký tự. */
export function createEnglishIpa(data: string): EnglishIpaLookup {
	// Tìm nhị phân ngay trên chuỗi để khỏi dựng bảng 126.000 phần tử.
	const find = (word: string): string[] | null => {
		let low = 0;
		let high = data.length;
		while (low < high) {
			const middle = (low + high) >> 1;
			const start = data.lastIndexOf("\n", middle - 1) + 1;
			const newline = data.indexOf("\n", middle);
			const end = newline < 0 ? data.length : newline;
			const [key = "", ...readings] = data.slice(start, end).split("\t");
			if (key === word && readings.length > 0) return readings;
			if (key < word) low = end + 1;
			else high = start;
		}
		return null;
	};
	const joinFirstReadings = (words: readonly string[]): string[] | null => {
		const parts: string[] = [];
		for (const word of words) {
			const reading = find(word)?.[0];
			if (!reading) return null;
			parts.push(reading);
		}
		return parts.length > 0 ? [parts.join(" ")] : null;
	};

	return (raw) => {
		const spelled = raw.trim().replace(/[‘’ʼ]/g, "'").toLowerCase();
		const word = spelled.replace(EDGE_PUNCTUATION, "");
		if (!word) return null;
		const unquoted = word.replace(/^'+|'+$/g, "").replace(EDGE_PUNCTUATION, "");
		return (
			// Viết tắt như `U.S.` có dấu chấm cuối là một phần của từ.
			(word.includes(".") ? find(`${word}.`) : null) ??
			find(word) ??
			find(unquoted) ??
			joinFirstReadings(
				unquoted.split(/[-–—]+/).flatMap((part) => numberWords(part) ?? [part]),
			)
		);
	};
}

let loading: Promise<EnglishIpaLookup> | null = null;

/** Tải dữ liệu phiên âm (khoảng 0,9 MB nén) một lần; tải lỗi thì lần sau thử lại. */
export function loadEnglishIpa(): Promise<EnglishIpaLookup> {
	// Dùng `fetch` vì trình duyệt nhớ một `import()` lỗi cho tới khi tải lại trang.
	loading ??= fetch(englishIpaUrl)
		.then(async (response) => {
			const data = response.ok ? await response.text() : "";
			if (!data.startsWith("#")) {
				throw new Error(`Không tải được phiên âm (HTTP ${response.status}).`);
			}
			return createEnglishIpa(data);
		})
		.catch((error: unknown) => {
			loading = null;
			throw error;
		});
	return loading;
}
