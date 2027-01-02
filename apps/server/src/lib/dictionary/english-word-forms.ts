/** Nghĩa tự soạn, dùng được cho cả dạng thêm `'s` hoặc `-s` của từ. */
const WRITTEN_BASES: Readonly<Record<string, string>> = {
	brainiac: "người rất thông minh",
	burger: "bánh mì kẹp thịt",
	burrito: "bánh burrito, bánh cuộn nhân thịt và đậu kiểu Mexico",
	"co-worker": "đồng nghiệp",
	eat: "ăn",
	"game-changer": "yếu tố làm thay đổi cục diện",
	problem: "vấn đề, khó khăn",
	quesadilla: "bánh quesadilla, bánh mỏng kẹp phô mai kiểu Mexico",
};

/**
 * Nghĩa tự soạn cho dạng viết tắt và các từ thường gặp mà từ điển Anh–Việt nội
 * bộ không có. Từ điển ngoài chỉ có nghĩa Anh–Anh hoặc không có mục cho chúng.
 */
const WRITTEN_MEANINGS: Readonly<Record<string, string>> = {
	// Dạng viết tắt
	"aren't": "(are not) không phải là, không",
	"can't": "(cannot) không thể",
	"couldn't": "(could not) đã không thể, không thể",
	"didn't": "(did not) đã không",
	"doesn't": "(does not) không (dùng với he, she, it)",
	"don't": "(do not) không, đừng",
	"hadn't": "(had not) đã không, chưa",
	"hasn't": "(has not) chưa, không (dùng với he, she, it)",
	"haven't": "(have not) chưa, không",
	"he'd": "(he would / he had) anh ấy sẽ, anh ấy đã",
	"he'll": "(he will) anh ấy sẽ",
	"he's": "(he is / he has) anh ấy là, anh ấy đang, anh ấy đã",
	"here's": "(here is) đây là",
	"how's": "(how is) thế nào, ra sao",
	"i'd": "(I would / I had) tôi sẽ, tôi muốn, tôi đã",
	"i'll": "(I will) tôi sẽ",
	"i'm": "(I am) tôi là, tôi đang",
	"could've": "(could have) đã có thể",
	"should've": "(should have) đáng lẽ đã nên",
	"would've": "(would have) hẳn đã, đáng lẽ sẽ",
	"i've": "(I have) tôi đã, tôi có",
	"isn't": "(is not) không phải là, không",
	"it'll": "(it will) nó sẽ",
	"it's": "(it is / it has) nó là, đó là, nó đã",
	"let's": "(let us) chúng ta hãy, mình cùng",
	"mustn't": "(must not) không được phép",
	"needn't": "(need not) không cần",
	"she'd": "(she would / she had) cô ấy sẽ, cô ấy đã",
	"she'll": "(she will) cô ấy sẽ",
	"she's": "(she is / she has) cô ấy là, cô ấy đang, cô ấy đã",
	"shouldn't": "(should not) không nên",
	"that'll": "(that will) điều đó sẽ",
	"that's": "(that is) đó là, điều đó là",
	"there's": "(there is) có",
	"they'd": "(they would / they had) họ sẽ, họ đã",
	"they'll": "(they will) họ sẽ",
	"they're": "(they are) họ là, họ đang",
	"they've": "(they have) họ đã, họ có",
	"wasn't": "(was not) đã không phải là, đã không",
	"we'd": "(we would / we had) chúng tôi sẽ, chúng tôi đã",
	"we'll": "(we will) chúng ta sẽ, chúng tôi sẽ",
	"we're": "(we are) chúng ta là, chúng tôi đang",
	"we've": "(we have) chúng ta đã, chúng tôi có",
	"weren't": "(were not) đã không phải là, đã không",
	"what's": "(what is) cái gì là, là gì",
	"when's": "(when is) khi nào",
	"where's": "(where is) ở đâu",
	"who's": "(who is / who has) ai là, ai đang, ai đã",
	"won't": "(will not) sẽ không",
	"wouldn't": "(would not) sẽ không, đã không chịu",
	"you'd": "(you would / you had) bạn sẽ, bạn đã",
	"you'll": "(you will) bạn sẽ",
	"you're": "(you are) bạn là, bạn đang",
	"you've": "(you have) bạn đã, bạn có",
	gonna: "(going to, văn nói) sẽ, sắp",
	wanna: "(want to, văn nói) muốn",
	// Từ thường gặp và dạng bất quy tắc
	am: "là, thì, ở, đang (động từ be, dùng với I)",
	best: "tốt nhất, giỏi nhất",
	came: "đã đến (quá khứ của come)",
	felt: "đã cảm thấy (quá khứ của feel)",
	having: "đang có; việc có (dạng -ing của have)",
	his: "của anh ấy, của ông ấy",
	made: "đã làm, được làm (quá khứ của make)",
	new: "mới",
	ran: "đã chạy (quá khứ của run)",
	should: "nên",
	spent: "đã tiêu, đã dành (quá khứ của spend)",
	spoke: "đã nói (quá khứ của speak)",
	these: "những cái này, những người này",
	which: "cái nào, người nào; mà",
	whose: "của ai; mà của người đó",
	written: "được viết (dạng hoàn thành của write)",
	yourself: "chính bạn, tự bạn",
	// Dạng -s mà nghĩa của từ gốc không giúp hiểu đúng
	feelings: "cảm xúc, tình cảm",
	flights: "các chuyến bay",
	guys: "các bạn, mọi người; những anh chàng",
	hers: "cái của cô ấy, cái của bà ấy",
	lots: "nhiều, rất nhiều",
	members: "các thành viên",
	officials: "các quan chức, viên chức",
	resources: "tài nguyên, nguồn lực",
	spokes: "nan hoa (của bánh xe)",
	states: "các bang, các nhà nước; trạng thái; (động từ) tuyên bố",
	towards: "về phía, hướng tới; đối với; vào khoảng (thời gian)",
	// Từ trong các bài luyện nói có sẵn
	bringing: "đang mang đến (dạng -ing của bring)",
	browsing: "đang xem qua, đang lướt xem (dạng -ing của browse)",
	corp: "(viết tắt của corporation) tập đoàn, công ty",
	earlier: "sớm hơn; trước đó",
	flavorful: "đậm đà, nhiều hương vị",
	friendliest: "thân thiện nhất",
	greasiest: "nhiều dầu mỡ nhất",
	healthiest: "lành mạnh nhất, khỏe mạnh nhất",
	negatively: "một cách tiêu cực",
	quickest: "nhanh nhất",
	saved: "đã cứu, đã tiết kiệm, đã lưu (quá khứ của save)",
	spiciest: "cay nhất",
	sushi: "sushi, món cơm trộn giấm kèm hải sản của Nhật",
	unhealthiest: "có hại cho sức khỏe nhất",
	whiz: "người rất giỏi về một việc",
};

function read(
	table: Readonly<Record<string, string>>,
	word: string,
): string | null {
	return Object.hasOwn(table, word) ? (table[word] ?? null) : null;
}

/** Nghĩa tự soạn của đúng từ này. */
export function writtenMeaning(word: string): string | null {
	return read(WRITTEN_MEANINGS, word) ?? writtenBaseMeaning(word);
}

/** Nghĩa tự soạn của một từ gốc: `spokes` không phải là «đã nói» (`spoke`). */
export function writtenBaseMeaning(word: string): string | null {
	return read(WRITTEN_BASES, word);
}

/** Động từ thường gặp mà dạng `-s` gần như luôn là động từ: `says`, `gets`. */
const COMMON_VERBS = new Set(
	"allow appear become begin believe break bring build buy carry choose come contain decide draw eat explain feel find follow get give go grow happen hear hold include keep know learn leave let lose make mean meet need operate pay play prefer provide put read receive remember require run say see seem sell send show sing sit sleep speak spend stand start stop suggest take teach tell think throw try turn understand use wait want wear win write".split(
		" ",
	),
);

/** Từ loại nên hiện trước khi giải nghĩa `word` bằng từ gốc `base`. */
export function likelyPartOfSpeech(
	word: string,
	base: string,
): "noun" | "verb" {
	return !word.endsWith("'s") && COMMON_VERBS.has(base) ? "verb" : "noun";
}

/**
 * Các từ gốc có thể có của dạng `'s` và `-s`, khả năng cao đứng trước. Nơi gọi
 * phải kiểm từng từ có thật hay không: `catches` cho ra cả `catche` và `catch`.
 */
export function baseWordCandidates(word: string): string[] {
	if (word.endsWith("'s")) return [word.slice(0, -2)];
	if (word.length < 4 || !word.endsWith("s") || word.endsWith("ss")) return [];
	const candidates = [word.slice(0, -1)];
	if (word.endsWith("ies")) candidates.unshift(`${word.slice(0, -3)}y`);
	// Chỉ các âm này mới thêm `-es`; bỏ `-es` bừa thì `cares` thành `car`.
	if (/(?:s|x|z|ch|sh|o)es$/.test(word)) candidates.push(word.slice(0, -2));
	return candidates;
}
