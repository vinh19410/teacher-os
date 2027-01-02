/**
 * Verifies migration 0123 safely upgrades all 142 bilingual/Vietnamese exercise
 * intros across foun-gt1-discipline (69) and first-step-gt2 (73) to English-only
 * descriptions in study_pack_exercise and untouched assignment_prompt clones
 * (active + @superseded:) with byte-for-byte seed parity, idempotency,
 * D1 statement size safety, INF-03 edit safety, and Drizzle migrator support.
 */

import { readdirSync, readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { type Client, createClient } from "@libsql/client";
import * as schema from "@teacher-os/db/schema/index";
import {
	loadStudyPackSeedData,
	seedStudyPacks,
	verifyStudyPackContentParity,
} from "@teacher-os/db/seed/study-packs";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { describe, expect, test } from "vitest";

const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

const GT2_OLD_INTRO_READING =
	"Read the news article carefully and answer the questions below (multiple choice, TRUE/FALSE/NOT GIVEN, and sentence completion).\nĐọc kỹ bài báo dưới đây và trả lời các câu hỏi (trắc nghiệm, Đúng/Sai/Không đề cập và điền từ).";
const GT2_OLD_INTRO_SHADOWING =
	"Listen sentence by sentence and shadow aloud clearly.\nNghe mẫu từng câu, thu âm giọng đọc của bạn và luyện đến khi đạt tự nhiên.";
const GT2_OLD_INTRO_NOTES =
	"Listen carefully to the audio and fill in each blank with the exact missing word(s) from what you hear (1–3 words).\nNghe kỹ bài nói và điền chính xác 1–3 từ còn thiếu vào mỗi chỗ trống.";

const OLD_INTROS: Record<string, string> = {
	"sysex-foun-gt1-b01":
		"Listen to the short talk about education and choose the best answer (A, B, or C) for each question.\nNghe bài nói ngắn về giáo dục và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b02":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b03":
		"Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.\nNghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.",
	"sysex-foun-gt1-b04":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b05":
		"Listen to the short talk about food and choose the best answer (A, B, or C) for each question.\nNghe bài nói ngắn về đồ ăn và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b06":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b07":
		"Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.\nNghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.",
	"sysex-foun-gt1-b08":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b09":
		"Listen to the short talk about clothes and choose the best answer (A, B, or C) for each question.\nNghe bài nói ngắn về quần áo và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b10":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b11":
		"Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.\nNghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.",
	"sysex-foun-gt1-b12":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b13":
		"Complete each sentence with the correct present simple form of 'to be' (am, is, are, 'm not, isn't, or aren't).\nHoàn thành mỗi câu sau với dạng đúng của động từ 'to be' ở thì hiện tại đơn (dùng dạng phủ định khi có gợi ý '(not)').",
	"sysex-foun-gt1-b14":
		"Listen to the short talk about cosmetics and choose the best answer (A, B, or C) for each question.\nNghe bài nói ngắn về mỹ phẩm và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b15":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b16":
		"Choose the best option (A, B, C, or D) to complete each future prediction with 'will' or 'won't'.\nChọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành các câu dự đoán tương lai với 'will' / 'won't'.",
	"sysex-foun-gt1-b17":
		"Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.\nNghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.",
	"sysex-foun-gt1-b18":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b19":
		"Complete each sentence using the past simple form of the verb in brackets.\nHoàn thành mỗi câu sau bằng thì quá khứ đơn của động từ trong ngoặc.",
	"sysex-foun-gt1-b20":
		"Listen to the short talk about fast food and choose the best answer (A, B, or C) for each question.\nNghe bài nói ngắn về đồ ăn nhanh và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b21":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b22":
		"Read the passage carefully and choose the best answer (A, B, C, or D) for each question.\nĐọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.",
	"sysex-foun-gt1-b23":
		"Choose the best option (A, B, C, or D) using 'was', 'were', 'wasn't', or 'weren't'.\nChọn đáp án đúng nhất (A, B, C hoặc D) với dạng quá khứ của động từ 'to be'.",
	"sysex-foun-gt1-b24":
		"Nghe đoạn audio và điền vào chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b25":
		"Chọn cụm từ thay thế đúng cho động từ khuyết thiếu (A, B, C hoặc D). / Choose the correct substitute for each modal verb.",
	"sysex-foun-gt1-b26":
		"Nghe đoạn audio và hoàn thành các câu sau. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b27":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b28":
		"Chọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành câu hỏi và câu trả lời ngắn với động từ 'to be'. / Choose the best option to complete each question or short answer with 'be'.",
	"sysex-foun-gt1-b29":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b30":
		"Hoàn thành câu bị động bằng cách điền cụm động từ đúng vào chỗ trống (____). / Complete the passive sentences with the correct verb phrase.",
	"sysex-foun-gt1-b31":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b32":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b33":
		"Chia động từ trong ngoặc ở dạng Conditional I Simple (would + V) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Simple).",
	"sysex-foun-gt1-b34":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b35":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b36":
		"Chia động từ trong ngoặc ở dạng Conditional I Progressive (would be + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Progressive).",
	"sysex-foun-gt1-b37":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b38":
		"Chia động từ trong ngoặc ở dạng Conditional II Progressive (would have been + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional II Progressive).",
	"sysex-foun-gt1-b39":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b40":
		"Đọc đoạn văn và xác định các phát biểu sau là TRUE, FALSE hay NOT GIVEN. / Do the following statements agree with the information given in the passage?",
	"sysex-foun-gt1-b41":
		"Chọn đáp án đúng nhất (A, B, C hoặc D) cho cấu trúc Conditional II Progressive. / Choose the correct form to complete each Conditional II Progressive sentence.",
	"sysex-foun-gt1-b42":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b43":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b44":
		"Chọn dạng đúng của động từ (nguyên mẫu có/không 'to' hoặc V-ing) để hoàn thành câu. / Choose the correct form (infinitive with or without 'to', or gerund).",
	"sysex-foun-gt1-b45":
		"Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b46":
		"Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b47":
		"Chọn dạng đúng của động từ (to-infinitive, bare infinitive hoặc V-ing) để hoàn thành mỗi câu sau. Choose the correct verb form.",
	"sysex-foun-gt1-b48":
		"Nghe đoạn ghi âm về cách học ngôn ngữ hiệu quả và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b49":
		"Đọc đoạn văn về Lễ Tạ Ơn (Thanksgiving) và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b50":
		"Điền cấu trúc so sánh bằng (as ... as hoặc not as ... as) dựa vào từ gợi ý trong ngoặc. Fill in each blank using as ... as.",
	"sysex-foun-gt1-b51":
		"Nghe câu chuyện về cặp tội phạm Bonnie và Clyde và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b52":
		"Đọc đoạn văn về Tòa nhà Empire State và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b53":
		"Điền dạng so sánh hơn (comparative) hoặc so sánh nhất (superlative) của tính từ trong ngoặc. Fill in the correct adjective form.",
	"sysex-foun-gt1-b54":
		"Chuyển tính từ trong ngoặc sang trạng từ ở dạng so sánh hơn hoặc so sánh nhất. Fill in the correct comparative or superlative adverb.",
	"sysex-foun-gt1-b55":
		"Đọc đoạn văn về bốn mùa trong năm ở Mỹ và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b56":
		"Nghe đoạn chia sẻ về khái niệm 'nhà' (home) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b57":
		"Đọc bài hướng dẫn giữ bàn học/làm việc gọn gàng và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).",
	"sysex-foun-gt1-b58":
		"Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b59":
		"Đọc thực đơn nhà hàng dưới đây và chọn đáp án đúng (A, B, C hoặc D). Read the menu and choose the correct answer.",
	"sysex-foun-gt1-b60":
		"Nghe đoạn ghi âm về tội phạm mạng (cyber-crime) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b61":
		"Nghe đoạn chia sẻ về môn đua xe Công thức 1 (Formula One) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b62":
		"Nghe đoạn ghi âm về chủ đề nhập cư (immigration) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b63":
		"Đọc đoạn văn khoa học phổ thông về Trái Đất và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).",
	"sysex-foun-gt1-b64":
		"Nghe đoạn ghi âm nói về Microsoft và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b65":
		"Nghe đoạn ghi âm về hiện tượng nóng giận khi lái xe (road rage) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-foun-gt1-b66":
		"Đọc bài đọc học thuật về lịch sử nhận diện dấu vân tay (đoạn A–G) và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).",
	"sysex-foun-gt1-b67":
		"Đọc đoạn văn về điện ảnh và giải trí rồi chọn đáp án đúng (A, B, C hoặc D). Read the passage and choose the correct answer.",
	"sysex-foun-gt1-b68":
		"Nghe đoạn ghi âm nói về khái niệm 'xenophobia' (tâm lý bài ngoại) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).",
	"sysex-foun-gt1-b69":
		"Nghe đoạn ghi âm bàn về chế độ quân chủ (monarchy) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.",
	"sysex-first-step-gt2-b01": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b03": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b05": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b07": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b08": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b10": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b12": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b14": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b15": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b17": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b19": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b21": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b23": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b25": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b27": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b29": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b30": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b32": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b34": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b36": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b38": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b40": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b42": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b44": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b45": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b47": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b49": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b51": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b53": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b54": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b56": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b57": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b58": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b59": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b60": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b61": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b62": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b63": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b64": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b65": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b66": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b67": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b68": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b69": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b70": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b71": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b72": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b73": GT2_OLD_INTRO_READING,
	"sysex-first-step-gt2-b02": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b04": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b06": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b09": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b20": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b22": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b24": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b26": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b28": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b39": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b41": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b43": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b46": GT2_OLD_INTRO_SHADOWING,
	"sysex-first-step-gt2-b11": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b13": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b16": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b18": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b31": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b33": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b35": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b37": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b48": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b50": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b52": GT2_OLD_INTRO_NOTES,
	"sysex-first-step-gt2-b55": GT2_OLD_INTRO_NOTES,
};

const TARGET_IDS = Object.keys(OLD_INTROS);

function migrationFiles(dir = MIGRATIONS_DIR): string[] {
	return readdirSync(dir)
		.filter((name) => /^\d{4}_.+\.sql$/.test(name))
		.sort();
}

function statements(sql: string): string[] {
	return sql
		.split("--> statement-breakpoint")
		.map((part) => part.trim())
		.filter(Boolean);
}

function migration0123File(dir = MIGRATIONS_DIR): string {
	const file = migrationFiles(dir).find((name) => name.startsWith("0123_"));
	if (!file) throw new Error("migration 0123 not found");
	return file;
}

async function applyFile(
	client: Client,
	fileName: string,
	dir = MIGRATIONS_DIR,
) {
	const sql = readFileSync(`${dir}/${fileName}`, "utf8");
	for (const statement of statements(sql)) {
		await client.execute(statement);
	}
}

async function applyBefore0123(client: Client, dir = MIGRATIONS_DIR) {
	const files = migrationFiles(dir);
	const idx0123 = files.findIndex((name) => name.startsWith("0123_"));
	if (idx0123 <= 0) {
		throw new Error("migration 0123 not found or has no preceding migration");
	}
	for (const fileName of files.slice(0, idx0123)) {
		await applyFile(client, fileName, dir);
	}
}

async function seedOrg(client: Client, id: string) {
	await client.execute({
		sql: "INSERT INTO organization (id, name) VALUES (?, ?)",
		args: [id, `Org ${id}`],
	});
}

async function seedStudyPackExercise(
	client: Client,
	opts: {
		id: string;
		skill?: string;
		intro: string;
		updatedAt?: number;
	},
) {
	await client.execute({
		sql: "INSERT INTO study_pack_exercise (id, skill, part, type, title, band, level, intro, passage, audio_url, transcript, questions, option_bank, note, status, updated_at) VALUES (?, ?, 'p1', 'mcq', ?, '5.0', 'IELTS Foundation', ?, '<p>Passage</p>', '', '', '[]', '[]', '', 'ready', ?)",
		args: [
			opts.id,
			opts.skill ?? "reading",
			`Title ${opts.id}`,
			opts.intro,
			opts.updatedAt ?? 500,
		],
	});
}

async function seedAssignmentPrompt(
	client: Client,
	opts: {
		id: string;
		orgId: string;
		skill?: string;
		intro: string;
		libraryRef?: string | null;
	},
) {
	await client.execute({
		sql: "INSERT INTO assignment_prompt (id, org_id, task, genre, skill, part, type, title, prompt, intro, passage, questions, library_ref, status) VALUES (?, ?, 'task2', '', ?, 'p1', 'mcq', ?, '', ?, '<p>Passage</p>', '[]', ?, 'ready')",
		args: [
			opts.id,
			opts.orgId,
			opts.skill ?? "reading",
			`Title ${opts.id}`,
			opts.intro,
			opts.libraryRef === undefined ? null : opts.libraryRef,
		],
	});
}

describe("migration 0123: English-only study-pack exercise intros", () => {
	test("upgrades 142/142 study_pack_exercise (incl. CRLF) and untouched assignment_prompt (active + @superseded:) with byte-for-byte seed parity", async () => {
		expect(TARGET_IDS).toHaveLength(142);
		const client = createClient({ url: "file::memory:" });
		try {
			await applyBefore0123(client);
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");

			for (const id of TARGET_IDS) {
				const oldIntro = OLD_INTROS[id] ?? "";
				await seedStudyPackExercise(client, {
					id,
					intro:
						id === "sysex-foun-gt1-b13" || id === "sysex-first-step-gt2-b01"
							? oldIntro.replace(/\n/g, "\r\n")
							: oldIntro,
				});
				await seedAssignmentPrompt(client, {
					id: `ap-active-${id}`,
					orgId: "org-1",
					intro:
						id === "sysex-foun-gt1-b16" || id === "sysex-first-step-gt2-b02"
							? oldIntro.replace(/\n/g, "\r\n")
							: oldIntro,
					libraryRef: `library_exercise:${id}`,
				});
				await seedAssignmentPrompt(client, {
					id: `ap-superseded-${id}`,
					orgId: "org-2",
					intro: oldIntro,
					libraryRef: `library_exercise:${id}@superseded:older-prompt`,
				});
			}

			await applyFile(client, migration0123File());

			const seedData = loadStudyPackSeedData();
			const expectedById = Object.fromEntries(
				seedData.exercises.map((ex) => [ex.id, ex.intro]),
			);

			for (const id of TARGET_IDS) {
				const expectedIntro = expectedById[id];
				expect(expectedIntro).toBeDefined();

				const exRes = await client.execute({
					sql: "SELECT intro, updated_at FROM study_pack_exercise WHERE id = ?",
					args: [id],
				});
				expect(exRes.rows[0]?.intro).toBe(expectedIntro);
				expect(Number(exRes.rows[0]?.updated_at)).toBeGreaterThan(500);

				const activeRes = await client.execute({
					sql: "SELECT intro FROM assignment_prompt WHERE id = ?",
					args: [`ap-active-${id}`],
				});
				expect(activeRes.rows[0]?.intro).toBe(expectedIntro);

				const supRes = await client.execute({
					sql: "SELECT intro FROM assignment_prompt WHERE id = ?",
					args: [`ap-superseded-${id}`],
				});
				expect(supRes.rows[0]?.intro).toBe(expectedIntro);
			}
		} finally {
			client.close();
		}
	});

	test("achieves verifyStudyPackContentParity() === true after upgrading downgraded seeded study packs", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyBefore0123(client);
			await applyFile(
				client,
				"0129_study_pack_exercise_groups_and_provenance.sql",
			);
			await applyFile(client, "0149_slippery_adam_destine.sql");
			await seedStudyPacks(client);

			for (const id of TARGET_IDS) {
				await client.execute({
					sql: "UPDATE study_pack_exercise SET intro = ? WHERE id = ?",
					args: [OLD_INTROS[id] ?? "", id],
				});
			}
			expect(await verifyStudyPackContentParity(client)).toBe(false);

			await applyFile(client, migration0123File());
			expect(await verifyStudyPackContentParity(client)).toBe(true);
		} finally {
			client.close();
		}
	});

	test("preserves teacher-edited, custom null-ref, library_test_part, SQLite wildcard-trap rows, and quiz_attempt snapshots", async () => {
		const client = createClient({ url: "file::memory:" });
		try {
			await applyBefore0123(client);
			await seedOrg(client, "org-1");
			await seedOrg(client, "org-2");

			const teacherEditedIntro = "<p>Teacher customized intro for b13.</p>";
			await seedStudyPackExercise(client, {
				id: "sysex-foun-gt1-b13",
				skill: "grammar",
				intro: teacherEditedIntro,
				updatedAt: 700,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-edited",
				orgId: "org-1",
				skill: "grammar",
				intro: teacherEditedIntro,
				libraryRef: "library_exercise:sysex-foun-gt1-b13",
			});
			await seedAssignmentPrompt(client, {
				id: "ap-custom-null-ref",
				orgId: "org-1",
				intro: OLD_INTROS["sysex-foun-gt1-b13"] ?? "",
				libraryRef: null,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-library-part",
				orgId: "org-2",
				intro: OLD_INTROS["sysex-foun-gt1-b13"] ?? "",
				libraryRef: "library_test_part:sysex-foun-gt1-b13",
			});
			await seedAssignmentPrompt(client, {
				id: "ap-wildcard-trap",
				orgId: "org-1",
				intro: OLD_INTROS["sysex-foun-gt1-b13"] ?? "",
				libraryRef: "libraryXexercise:sysex-foun-gt1-b13",
			});

			await client.execute({
				sql: "INSERT INTO student (id, org_id, name) VALUES ('stu-1', 'org-1', 'Student 1')",
			});
			await client.execute({
				sql: "INSERT INTO class (id, org_id, name, skills) VALUES ('cls-1', 'org-1', 'Class 1', '[]')",
			});
			await client.execute({
				sql: "INSERT INTO class_assignment (id, org_id, class_id, prompt_id, title, due) VALUES ('ca-1', 'org-1', 'cls-1', 'ap-edited', 'Assign 1', '2026-12-07')",
			});
			const frozenSnapshot = JSON.stringify({
				intro: OLD_INTROS["sysex-foun-gt1-b13"],
				questions: [{ stem: "My name ____ Minh.", answer: "is" }],
			});
			await client.execute({
				sql: "INSERT INTO quiz_attempt (id, org_id, assignment_id, student_id, mode, status, questions_snapshot) VALUES ('qa-1', 'org-1', 'ca-1', 'stu-1', 'assignment', 'submitted', ?)",
				args: [frozenSnapshot],
			});

			await applyFile(client, migration0123File());

			const exRes = await client.execute(
				"SELECT intro, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(exRes.rows[0]?.intro).toBe(teacherEditedIntro);
			expect(Number(exRes.rows[0]?.updated_at)).toBe(700);

			for (const [id, expected] of [
				["ap-edited", teacherEditedIntro],
				["ap-custom-null-ref", OLD_INTROS["sysex-foun-gt1-b13"]],
				["ap-library-part", OLD_INTROS["sysex-foun-gt1-b13"]],
				["ap-wildcard-trap", OLD_INTROS["sysex-foun-gt1-b13"]],
			] as const) {
				const res = await client.execute({
					sql: "SELECT intro FROM assignment_prompt WHERE id = ?",
					args: [id],
				});
				expect(res.rows[0]?.intro).toBe(expected);
			}

			const qaRes = await client.execute(
				"SELECT questions_snapshot FROM quiz_attempt WHERE id = 'qa-1'",
			);
			expect(qaRes.rows[0]?.questions_snapshot).toBe(frozenSnapshot);
		} finally {
			client.close();
		}
	});

	test("is idempotent, keeps every D1 statement under 50KB, validates Drizzle journal/snapshot chain, and upgrades via Drizzle migrator", async () => {
		const rawMigrationSql = readFileSync(
			`${MIGRATIONS_DIR}/${migration0123File()}`,
			"utf8",
		);
		const stmts = statements(rawMigrationSql);
		expect(stmts.length).toBe(4);
		for (const stmt of stmts) {
			expect(Buffer.byteLength(stmt, "utf8")).toBeLessThan(50_000);
		}

		const journal = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/_journal.json`, "utf8"),
		) as {
			entries: Array<{
				idx: number;
				when: number;
				tag: string;
				breakpoints: boolean;
			}>;
		};
		const entry0123Idx = journal.entries.findIndex((e) =>
			e.tag.startsWith("0123_"),
		);
		expect(entry0123Idx).toBeGreaterThan(0);
		const entryPrev = journal.entries[entry0123Idx - 1];
		const entry0123 = journal.entries[entry0123Idx];
		expect(entryPrev).toBeDefined();
		expect(entry0123).toBeDefined();
		expect(entry0123?.breakpoints).toBe(true);
		expect(entry0123?.when ?? 0).toBeGreaterThan(entryPrev?.when ?? 0);

		const prevPrefix = entryPrev?.tag.slice(0, 4) ?? "";
		const snapPrev = JSON.parse(
			readFileSync(
				`${MIGRATIONS_DIR}/meta/${prevPrefix}_snapshot.json`,
				"utf8",
			),
		) as { id: string };
		const snap0123 = JSON.parse(
			readFileSync(`${MIGRATIONS_DIR}/meta/0123_snapshot.json`, "utf8"),
		) as { id: string; prevId: string };
		expect(snap0123.prevId).toBe(snapPrev.id);
		expect(snap0123.id.length).toBeGreaterThan(0);

		const seedData = loadStudyPackSeedData();
		const expectedById = Object.fromEntries(
			seedData.exercises.map((ex) => [ex.id, ex.intro]),
		);

		// Idempotency sentinel + executeMultiple flat SQL check
		const client = createClient({ url: "file::memory:" });
		try {
			await applyBefore0123(client);
			await seedOrg(client, "org-1");
			await seedStudyPackExercise(client, {
				id: "sysex-foun-gt1-b13",
				intro: OLD_INTROS["sysex-foun-gt1-b13"] ?? "",
				updatedAt: 500,
			});
			await seedAssignmentPrompt(client, {
				id: "ap-idem-b13",
				orgId: "org-1",
				intro: OLD_INTROS["sysex-foun-gt1-b13"] ?? "",
				libraryRef: "library_exercise:sysex-foun-gt1-b13",
			});
			await client.executeMultiple(rawMigrationSql);
			const afterFirst = await client.execute(
				"SELECT intro, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(afterFirst.rows[0]?.intro).toBe(
				expectedById["sysex-foun-gt1-b13"],
			);
			expect(Number(afterFirst.rows[0]?.updated_at)).toBeGreaterThan(500);
			expect(
				(
					await client.execute(
						"SELECT intro FROM assignment_prompt WHERE id = 'ap-idem-b13'",
					)
				).rows[0]?.intro,
			).toBe(expectedById["sysex-foun-gt1-b13"]);

			await client.execute(
				"UPDATE study_pack_exercise SET updated_at = 1000 WHERE id = 'sysex-foun-gt1-b13'",
			);
			await client.executeMultiple(rawMigrationSql);
			const afterSecond = await client.execute(
				"SELECT intro, updated_at FROM study_pack_exercise WHERE id = 'sysex-foun-gt1-b13'",
			);
			expect(Number(afterSecond.rows[0]?.updated_at)).toBe(1000);
			expect(afterSecond.rows[0]?.intro).toBe(
				expectedById["sysex-foun-gt1-b13"],
			);
		} finally {
			client.close();
		}

		// Drizzle migrator upgrade prev -> 0123
		const drizzleClient = createClient({ url: "file::memory:" });
		try {
			await applyBefore0123(drizzleClient);
			await drizzleClient.execute(`
				CREATE TABLE IF NOT EXISTS "__drizzle_migrations" (
					id SERIAL PRIMARY KEY,
					hash text NOT NULL,
					created_at numeric
				)
			`);
			await drizzleClient.execute({
				sql: 'INSERT INTO "__drizzle_migrations" (hash, created_at) VALUES (?, ?)',
				args: ["seeded-before-0123", entryPrev?.when ?? 0],
			});
			await seedOrg(drizzleClient, "org-1");
			await seedStudyPackExercise(drizzleClient, {
				id: "sysex-first-step-gt2-b01",
				intro: OLD_INTROS["sysex-first-step-gt2-b01"] ?? "",
			});
			await seedAssignmentPrompt(drizzleClient, {
				id: "ap-drizzle",
				orgId: "org-1",
				intro: OLD_INTROS["sysex-first-step-gt2-b01"] ?? "",
				libraryRef: "library_exercise:sysex-first-step-gt2-b01",
			});

			const db = drizzle(drizzleClient, { schema });
			await migrate(db, { migrationsFolder: MIGRATIONS_DIR });

			expect(
				(
					await drizzleClient.execute(
						"SELECT intro FROM study_pack_exercise WHERE id = 'sysex-first-step-gt2-b01'",
					)
				).rows[0]?.intro,
			).toBe(expectedById["sysex-first-step-gt2-b01"]);
			expect(
				(
					await drizzleClient.execute(
						"SELECT intro FROM assignment_prompt WHERE id = 'ap-drizzle'",
					)
				).rows[0]?.intro,
			).toBe(expectedById["sysex-first-step-gt2-b01"]);
		} finally {
			drizzleClient.close();
		}
	});
});
