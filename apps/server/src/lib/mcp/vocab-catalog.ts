import {
	VOCAB_CSV_IMPORT_MAX_DECKS,
	VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST,
} from "@teacher-os/api/contracts";

export interface McpVocabCatalog {
	limits: {
		maxDecksPerRequest: number;
		maxWordsPerRequest: number;
		recommendedBatchWords: string;
		maxRequestBodyBytes: number;
	};
	entryTypes: readonly ["word", "chunk"];
	fields: {
		title: string;
		lessonNumber: string;
		topic: string;
		lang: string;
		groupName: string;
		word: string;
		entryType: string;
		ipa: string;
		pos: string;
		translation: string;
		example: string;
		synonyms: string;
		paraphrasePairs: string;
	};
	csv: {
		headers: readonly string[];
		acceptedAliases: Record<string, readonly string[]>;
		sampleCsv: string;
	};
	rules: {
		destination: string;
		duplicatePolicy: string;
		groupPolicy: string;
		mediaNotice: string;
		safetyNotice: string;
	};
}

const COMPACT_SAMPLE_CSV = [
	"Lesson,Topic,Type,No,Word / Chunk,IPA,Part of speech,Vietnamese,Example,Synonyms",
	'1,Friends & Introductions,Word,1,introduce,/ˌɪntrəˈdjuːs/,v.,giới thiệu,Can I introduce my friend Nam?,"present, acquaint"',
	"1,Friends & Introductions,Chunk,1,make friends with sb,,,kết bạn với ai,I make friends with people at my club.,",
].join("\n");

export function buildVocabCatalog(): McpVocabCatalog {
	return {
		limits: {
			maxDecksPerRequest: VOCAB_CSV_IMPORT_MAX_DECKS,
			maxWordsPerRequest: VOCAB_CSV_IMPORT_MAX_WORDS_PER_REQUEST,
			recommendedBatchWords:
				"100-200 words per JSON call (or use CSV) to stay well below the 512 KiB MCP HTTP body limit",
			maxRequestBodyBytes: 512 * 1024,
		},
		entryTypes: ["word", "chunk"],
		fields: {
			title:
				"Required unless lessonNumber or topic is provided (auto-formatted as 'Lesson 01 – Topic', max 200 chars)",
			lessonNumber: "Optional integer 1..9999",
			topic: "Optional topic label (max 200 chars)",
			lang: "Language code, default 'en' (max 16 chars)",
			groupName:
				"Optional group name (1..100 chars); matches existing group case-insensitively or creates a new one",
			word: "Required word or chunk text (1..200 chars)",
			entryType: "'word' (default) or 'chunk' (phrase/collocation)",
			ipa: "Optional IPA pronunciation (max 200 chars)",
			pos: "Optional part of speech, e.g. 'n.', 'v.', 'adj.', 'phr.' (max 100 chars)",
			translation: "Required Vietnamese meaning (1..500 chars)",
			example: "Optional English example sentence (max 1000 chars)",
			synonyms:
				"Optional list of up to 10 synonyms (each 1..100 chars; comma/semicolon-separated in CSV)",
			paraphrasePairs:
				"Optional list of up to 8 IELTS paraphrase pairs { source, target, note? } (source/target 1..160 chars, optional note 1..120 chars; in CSV use 'source ⇄ target [note]' separated by ';' or newline, or JSON array)",
		},
		csv: {
			headers: [
				"Lesson",
				"Topic",
				"Type",
				"No",
				"Word / Chunk",
				"IPA",
				"Part of speech",
				"Vietnamese",
				"Example",
				"Synonyms",
				"Paraphrase Pairs",
			],
			acceptedAliases: {
				lesson: ["lesson", "buổi", "buoi"],
				topic: ["topic", "chủ đề", "chu de"],
				type: ["type", "loại", "loai"],
				word: ["word / chunk", "word/chunk", "word", "từ vựng"],
				ipa: ["ipa"],
				pos: ["part of speech", "pos", "từ loại", "tu loai"],
				vietnamese: [
					"vietnamese",
					"nghĩa tiếng việt",
					"nghia tieng viet",
					"translation",
					"nghĩa",
				],
				example: ["example", "ví dụ", "vi du", "sentence"],
				synonyms: ["synonyms", "synonym", "từ đồng nghĩa", "tu dong nghia"],
				paraphrasePairs: [
					"paraphrase pairs",
					"paraphrase_pairs",
					"paraphrases",
					"paraphrase",
					"cặp paraphrase",
					"cap paraphrase",
				],
			},
			sampleCsv: COMPACT_SAMPLE_CSV,
		},
		rules: {
			destination:
				"Organization vocabulary bank only (classId = null, managed at /teacher/vocab).",
			duplicatePolicy:
				"import_vocab_decks always creates new decks and returns non-blocking duplicateTitles[] warnings when any title matches an existing bank deck in the same group (or repeats within the same batch).",
			groupPolicy:
				"group_name finds an existing org group case-insensitively (Vietnamese NFC) or creates a new group; pass group_id: null in update_vocab_deck to ungroup a deck.",
			mediaNotice:
				"Khi máy chủ cấu hình VieNeu TTS, audio phát âm tiếng Anh giọng Michael được tự sinh nền cho tối đa 20 từ duy nhất mỗi lượt import/tạo mới. Phần còn lại, file âm thanh thủ công và ảnh minh họa có thể quản lý tại /teacher/vocab.",
			safetyNotice:
				"MCP does not expose delete tools and cannot read or modify class-assigned decks, students, suggestions, or SRS progress.",
		},
	};
}
