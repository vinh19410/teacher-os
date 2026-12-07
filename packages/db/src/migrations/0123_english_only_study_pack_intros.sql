-- Update foun-gt1-discipline (69 exercises) study_pack_exercise.intro to English-only
WITH `intro_updates`(`exercise_id`, `old_intro`, `new_intro`) AS (
	VALUES
		('sysex-foun-gt1-b01', 'Listen to the short talk about education and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về giáo dục và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about education and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b02', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b03', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b04', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b05', 'Listen to the short talk about food and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về đồ ăn và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about food and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b06', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b07', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b08', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b09', 'Listen to the short talk about clothes and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về quần áo và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about clothes and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b10', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b11', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b12', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b13', 'Complete each sentence with the correct present simple form of ''to be'' (am, is, are, ''m not, isn''t, or aren''t).' || CHAR(10) || 'Hoàn thành mỗi câu sau với dạng đúng của động từ ''to be'' ở thì hiện tại đơn (dùng dạng phủ định khi có gợi ý ''(not)'').', 'Complete each sentence with the correct present simple form of ''to be'' (am, is, are, ''m not, isn''t, or aren''t).'),
		('sysex-foun-gt1-b14', 'Listen to the short talk about cosmetics and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về mỹ phẩm và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about cosmetics and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b15', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b16', 'Choose the best option (A, B, C, or D) to complete each future prediction with ''will'' or ''won''t''.' || CHAR(10) || 'Chọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành các câu dự đoán tương lai với ''will'' / ''won''t''.', 'Choose the best option (A, B, C, or D) to complete each future prediction with ''will'' or ''won''t''.'),
		('sysex-foun-gt1-b17', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b18', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b19', 'Complete each sentence using the past simple form of the verb in brackets.' || CHAR(10) || 'Hoàn thành mỗi câu sau bằng thì quá khứ đơn của động từ trong ngoặc.', 'Complete each sentence using the past simple form of the verb in brackets.'),
		('sysex-foun-gt1-b20', 'Listen to the short talk about fast food and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về đồ ăn nhanh và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about fast food and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b21', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b22', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b23', 'Choose the best option (A, B, C, or D) using ''was'', ''were'', ''wasn''t'', or ''weren''t''.' || CHAR(10) || 'Chọn đáp án đúng nhất (A, B, C hoặc D) với dạng quá khứ của động từ ''to be''.', 'Choose the best option (A, B, C, or D) using ''was'', ''were'', ''wasn''t'', or ''weren''t''.'),
		('sysex-foun-gt1-b24', 'Nghe đoạn audio và điền vào chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b25', 'Chọn cụm từ thay thế đúng cho động từ khuyết thiếu (A, B, C hoặc D). / Choose the correct substitute for each modal verb.', 'Choose the correct substitute for each modal verb.'),
		('sysex-foun-gt1-b26', 'Nghe đoạn audio và hoàn thành các câu sau. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b27', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b28', 'Chọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành câu hỏi và câu trả lời ngắn với động từ ''to be''. / Choose the best option to complete each question or short answer with ''be''.', 'Choose the best option to complete each question or short answer with ''be''.'),
		('sysex-foun-gt1-b29', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b30', 'Hoàn thành câu bị động bằng cách điền cụm động từ đúng vào chỗ trống (____). / Complete the passive sentences with the correct verb phrase.', 'Complete the passive sentences with the correct verb phrase.'),
		('sysex-foun-gt1-b31', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b32', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b33', 'Chia động từ trong ngoặc ở dạng Conditional I Simple (would + V) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Simple).', 'Put the verbs into the correct form (Conditional I Simple).'),
		('sysex-foun-gt1-b34', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b35', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b36', 'Chia động từ trong ngoặc ở dạng Conditional I Progressive (would be + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Progressive).', 'Put the verbs into the correct form (Conditional I Progressive).'),
		('sysex-foun-gt1-b37', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b38', 'Chia động từ trong ngoặc ở dạng Conditional II Progressive (would have been + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional II Progressive).', 'Put the verbs into the correct form (Conditional II Progressive).'),
		('sysex-foun-gt1-b39', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b40', 'Đọc đoạn văn và xác định các phát biểu sau là TRUE, FALSE hay NOT GIVEN. / Do the following statements agree with the information given in the passage?', 'Do the following statements agree with the information given in the passage?'),
		('sysex-foun-gt1-b41', 'Chọn đáp án đúng nhất (A, B, C hoặc D) cho cấu trúc Conditional II Progressive. / Choose the correct form to complete each Conditional II Progressive sentence.', 'Choose the correct form to complete each Conditional II Progressive sentence.'),
		('sysex-foun-gt1-b42', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b43', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b44', 'Chọn dạng đúng của động từ (nguyên mẫu có/không ''to'' hoặc V-ing) để hoàn thành câu. / Choose the correct form (infinitive with or without ''to'', or gerund).', 'Choose the correct form (infinitive with or without ''to'', or gerund).'),
		('sysex-foun-gt1-b45', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b46', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b47', 'Chọn dạng đúng của động từ (to-infinitive, bare infinitive hoặc V-ing) để hoàn thành mỗi câu sau. Choose the correct verb form.', 'Choose the correct verb form.'),
		('sysex-foun-gt1-b48', 'Nghe đoạn ghi âm về cách học ngôn ngữ hiệu quả và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b49', 'Đọc đoạn văn về Lễ Tạ Ơn (Thanksgiving) và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b50', 'Điền cấu trúc so sánh bằng (as ... as hoặc not as ... as) dựa vào từ gợi ý trong ngoặc. Fill in each blank using as ... as.', 'Fill in each blank using as ... as.'),
		('sysex-foun-gt1-b51', 'Nghe câu chuyện về cặp tội phạm Bonnie và Clyde và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b52', 'Đọc đoạn văn về Tòa nhà Empire State và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b53', 'Điền dạng so sánh hơn (comparative) hoặc so sánh nhất (superlative) của tính từ trong ngoặc. Fill in the correct adjective form.', 'Fill in the correct adjective form.'),
		('sysex-foun-gt1-b54', 'Chuyển tính từ trong ngoặc sang trạng từ ở dạng so sánh hơn hoặc so sánh nhất. Fill in the correct comparative or superlative adverb.', 'Fill in the correct comparative or superlative adverb.'),
		('sysex-foun-gt1-b55', 'Đọc đoạn văn về bốn mùa trong năm ở Mỹ và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b56', 'Nghe đoạn chia sẻ về khái niệm ''nhà'' (home) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b57', 'Đọc bài hướng dẫn giữ bàn học/làm việc gọn gàng và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the guide and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b58', 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b59', 'Đọc thực đơn nhà hàng dưới đây và chọn đáp án đúng (A, B, C hoặc D). Read the menu and choose the correct answer.', 'Read the menu and choose the correct answer.'),
		('sysex-foun-gt1-b60', 'Nghe đoạn ghi âm về tội phạm mạng (cyber-crime) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b61', 'Nghe đoạn chia sẻ về môn đua xe Công thức 1 (Formula One) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b62', 'Nghe đoạn ghi âm về chủ đề nhập cư (immigration) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b63', 'Đọc đoạn văn khoa học phổ thông về Trái Đất và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the passage and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b64', 'Nghe đoạn ghi âm nói về Microsoft và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b65', 'Nghe đoạn ghi âm về hiện tượng nóng giận khi lái xe (road rage) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b66', 'Đọc bài đọc học thuật về lịch sử nhận diện dấu vân tay (đoạn A–G) và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the passage (paragraphs A–G) and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b67', 'Đọc đoạn văn về điện ảnh và giải trí rồi chọn đáp án đúng (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b68', 'Nghe đoạn ghi âm nói về khái niệm ''xenophobia'' (tâm lý bài ngoại) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b69', 'Nghe đoạn ghi âm bàn về chế độ quân chủ (monarchy) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.')
)
UPDATE `study_pack_exercise`
SET
	`intro` = (
		SELECT `m`.`new_intro`
		FROM `intro_updates` AS `m`
		WHERE `m`.`exercise_id` = `study_pack_exercise`.`id`
			AND REPLACE(`study_pack_exercise`.`intro`, CHAR(13), '') = `m`.`old_intro`
		LIMIT 1
	),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE EXISTS (
	SELECT 1
	FROM `intro_updates` AS `m`
	WHERE `m`.`exercise_id` = `study_pack_exercise`.`id`
		AND REPLACE(`study_pack_exercise`.`intro`, CHAR(13), '') = `m`.`old_intro`
);
--> statement-breakpoint
-- Propagate foun-gt1-discipline English-only intros to untouched active & @superseded: assignment_prompt clones
WITH `intro_updates`(`exercise_id`, `old_intro`, `new_intro`) AS (
	VALUES
		('sysex-foun-gt1-b01', 'Listen to the short talk about education and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về giáo dục và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about education and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b02', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b03', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b04', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b05', 'Listen to the short talk about food and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về đồ ăn và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about food and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b06', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b07', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b08', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b09', 'Listen to the short talk about clothes and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về quần áo và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about clothes and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b10', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b11', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b12', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b13', 'Complete each sentence with the correct present simple form of ''to be'' (am, is, are, ''m not, isn''t, or aren''t).' || CHAR(10) || 'Hoàn thành mỗi câu sau với dạng đúng của động từ ''to be'' ở thì hiện tại đơn (dùng dạng phủ định khi có gợi ý ''(not)'').', 'Complete each sentence with the correct present simple form of ''to be'' (am, is, are, ''m not, isn''t, or aren''t).'),
		('sysex-foun-gt1-b14', 'Listen to the short talk about cosmetics and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về mỹ phẩm và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about cosmetics and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b15', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b16', 'Choose the best option (A, B, C, or D) to complete each future prediction with ''will'' or ''won''t''.' || CHAR(10) || 'Chọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành các câu dự đoán tương lai với ''will'' / ''won''t''.', 'Choose the best option (A, B, C, or D) to complete each future prediction with ''will'' or ''won''t''.'),
		('sysex-foun-gt1-b17', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.' || CHAR(10) || 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b18', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b19', 'Complete each sentence using the past simple form of the verb in brackets.' || CHAR(10) || 'Hoàn thành mỗi câu sau bằng thì quá khứ đơn của động từ trong ngoặc.', 'Complete each sentence using the past simple form of the verb in brackets.'),
		('sysex-foun-gt1-b20', 'Listen to the short talk about fast food and choose the best answer (A, B, or C) for each question.' || CHAR(10) || 'Nghe bài nói ngắn về đồ ăn nhanh và chọn đáp án đúng nhất (A, B hoặc C) cho mỗi câu hỏi.', 'Listen to the short talk about fast food and choose the best answer (A, B, or C) for each question.'),
		('sysex-foun-gt1-b21', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b22', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.' || CHAR(10) || 'Đọc kỹ đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D) cho mỗi câu hỏi.', 'Read the passage carefully and choose the best answer (A, B, C, or D) for each question.'),
		('sysex-foun-gt1-b23', 'Choose the best option (A, B, C, or D) using ''was'', ''were'', ''wasn''t'', or ''weren''t''.' || CHAR(10) || 'Chọn đáp án đúng nhất (A, B, C hoặc D) với dạng quá khứ của động từ ''to be''.', 'Choose the best option (A, B, C, or D) using ''was'', ''were'', ''wasn''t'', or ''weren''t''.'),
		('sysex-foun-gt1-b24', 'Nghe đoạn audio và điền vào chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b25', 'Chọn cụm từ thay thế đúng cho động từ khuyết thiếu (A, B, C hoặc D). / Choose the correct substitute for each modal verb.', 'Choose the correct substitute for each modal verb.'),
		('sysex-foun-gt1-b26', 'Nghe đoạn audio và hoàn thành các câu sau. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b27', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b28', 'Chọn đáp án đúng nhất (A, B, C hoặc D) để hoàn thành câu hỏi và câu trả lời ngắn với động từ ''to be''. / Choose the best option to complete each question or short answer with ''be''.', 'Choose the best option to complete each question or short answer with ''be''.'),
		('sysex-foun-gt1-b29', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b30', 'Hoàn thành câu bị động bằng cách điền cụm động từ đúng vào chỗ trống (____). / Complete the passive sentences with the correct verb phrase.', 'Complete the passive sentences with the correct verb phrase.'),
		('sysex-foun-gt1-b31', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b32', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b33', 'Chia động từ trong ngoặc ở dạng Conditional I Simple (would + V) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Simple).', 'Put the verbs into the correct form (Conditional I Simple).'),
		('sysex-foun-gt1-b34', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b35', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b36', 'Chia động từ trong ngoặc ở dạng Conditional I Progressive (would be + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional I Progressive).', 'Put the verbs into the correct form (Conditional I Progressive).'),
		('sysex-foun-gt1-b37', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b38', 'Chia động từ trong ngoặc ở dạng Conditional II Progressive (would have been + V-ing) và điền vào chỗ trống (____). / Put the verbs into the correct form (Conditional II Progressive).', 'Put the verbs into the correct form (Conditional II Progressive).'),
		('sysex-foun-gt1-b39', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b40', 'Đọc đoạn văn và xác định các phát biểu sau là TRUE, FALSE hay NOT GIVEN. / Do the following statements agree with the information given in the passage?', 'Do the following statements agree with the information given in the passage?'),
		('sysex-foun-gt1-b41', 'Chọn đáp án đúng nhất (A, B, C hoặc D) cho cấu trúc Conditional II Progressive. / Choose the correct form to complete each Conditional II Progressive sentence.', 'Choose the correct form to complete each Conditional II Progressive sentence.'),
		('sysex-foun-gt1-b42', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b43', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b44', 'Chọn dạng đúng của động từ (nguyên mẫu có/không ''to'' hoặc V-ing) để hoàn thành câu. / Choose the correct form (infinitive with or without ''to'', or gerund).', 'Choose the correct form (infinitive with or without ''to'', or gerund).'),
		('sysex-foun-gt1-b45', 'Nghe đoạn audio và chọn đáp án đúng (A, B hoặc C). / Listen to the audio and choose the correct answer (A, B, or C).', 'Listen to the audio and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b46', 'Đọc đoạn văn và chọn đáp án đúng nhất (A, B, C hoặc D). / Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b47', 'Chọn dạng đúng của động từ (to-infinitive, bare infinitive hoặc V-ing) để hoàn thành mỗi câu sau. Choose the correct verb form.', 'Choose the correct verb form.'),
		('sysex-foun-gt1-b48', 'Nghe đoạn ghi âm về cách học ngôn ngữ hiệu quả và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b49', 'Đọc đoạn văn về Lễ Tạ Ơn (Thanksgiving) và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b50', 'Điền cấu trúc so sánh bằng (as ... as hoặc not as ... as) dựa vào từ gợi ý trong ngoặc. Fill in each blank using as ... as.', 'Fill in each blank using as ... as.'),
		('sysex-foun-gt1-b51', 'Nghe câu chuyện về cặp tội phạm Bonnie và Clyde và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b52', 'Đọc đoạn văn về Tòa nhà Empire State và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b53', 'Điền dạng so sánh hơn (comparative) hoặc so sánh nhất (superlative) của tính từ trong ngoặc. Fill in the correct adjective form.', 'Fill in the correct adjective form.'),
		('sysex-foun-gt1-b54', 'Chuyển tính từ trong ngoặc sang trạng từ ở dạng so sánh hơn hoặc so sánh nhất. Fill in the correct comparative or superlative adverb.', 'Fill in the correct comparative or superlative adverb.'),
		('sysex-foun-gt1-b55', 'Đọc đoạn văn về bốn mùa trong năm ở Mỹ và chọn đáp án đúng nhất (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b56', 'Nghe đoạn chia sẻ về khái niệm ''nhà'' (home) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b57', 'Đọc bài hướng dẫn giữ bàn học/làm việc gọn gàng và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the guide and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b58', 'Nghe đoạn ghi âm và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b59', 'Đọc thực đơn nhà hàng dưới đây và chọn đáp án đúng (A, B, C hoặc D). Read the menu and choose the correct answer.', 'Read the menu and choose the correct answer.'),
		('sysex-foun-gt1-b60', 'Nghe đoạn ghi âm về tội phạm mạng (cyber-crime) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b61', 'Nghe đoạn chia sẻ về môn đua xe Công thức 1 (Formula One) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b62', 'Nghe đoạn ghi âm về chủ đề nhập cư (immigration) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b63', 'Đọc đoạn văn khoa học phổ thông về Trái Đất và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the passage and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b64', 'Nghe đoạn ghi âm nói về Microsoft và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b65', 'Nghe đoạn ghi âm về hiện tượng nóng giận khi lái xe (road rage) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.'),
		('sysex-foun-gt1-b66', 'Đọc bài đọc học thuật về lịch sử nhận diện dấu vân tay (đoạn A–G) và chọn TRUE (Đúng), FALSE (Sai) hoặc NOT GIVEN (Không đề cập).', 'Read the passage (paragraphs A–G) and decide whether each statement is TRUE, FALSE, or NOT GIVEN.'),
		('sysex-foun-gt1-b67', 'Đọc đoạn văn về điện ảnh và giải trí rồi chọn đáp án đúng (A, B, C hoặc D). Read the passage and choose the correct answer.', 'Read the passage and choose the correct answer.'),
		('sysex-foun-gt1-b68', 'Nghe đoạn ghi âm nói về khái niệm ''xenophobia'' (tâm lý bài ngoại) và chọn đáp án đúng (A, B hoặc C). Listen and choose the correct answer (A, B, or C).', 'Listen and choose the correct answer (A, B, or C).'),
		('sysex-foun-gt1-b69', 'Nghe đoạn ghi âm bàn về chế độ quân chủ (monarchy) và điền MỘT TỪ DUY NHẤT vào mỗi chỗ trống. Write ONE WORD ONLY for each answer.', 'Listen to the recording and complete each sentence. Write ONE WORD ONLY for each answer.')
)
UPDATE `assignment_prompt`
SET `intro` = (
	SELECT `m`.`new_intro`
	FROM `intro_updates` AS `m`
	WHERE (
			`assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
			OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
		)
		AND REPLACE(`assignment_prompt`.`intro`, CHAR(13), '') = `m`.`old_intro`
	LIMIT 1
)
WHERE SUBSTR(`library_ref`, 1, 17) = 'library_exercise:'
	AND EXISTS (
		SELECT 1
		FROM `intro_updates` AS `m`
		WHERE (
				`assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
				OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
			)
			AND REPLACE(`assignment_prompt`.`intro`, CHAR(13), '') = `m`.`old_intro`
	);
--> statement-breakpoint
-- Update first-step-gt2 (73 exercises) study_pack_exercise.intro to English-only
WITH
	`gt2_pairs`(`kind`, `old_intro`, `new_intro`) AS (
		VALUES
		('r', 'Read the news article carefully and answer the questions below (multiple choice, TRUE/FALSE/NOT GIVEN, and sentence completion).' || CHAR(10) || 'Đọc kỹ bài báo dưới đây và trả lời các câu hỏi (trắc nghiệm, Đúng/Sai/Không đề cập và điền từ).', 'Read the news article carefully and answer the questions below (multiple choice, TRUE/FALSE/NOT GIVEN, and sentence completion).'),
		('s', 'Listen sentence by sentence and shadow aloud clearly.' || CHAR(10) || 'Nghe mẫu từng câu, thu âm giọng đọc của bạn và luyện đến khi đạt tự nhiên.', 'Listen sentence by sentence and shadow aloud clearly.'),
		('n', 'Listen carefully to the audio and fill in each blank with the exact missing word(s) from what you hear (1–3 words).' || CHAR(10) || 'Nghe kỹ bài nói và điền chính xác 1–3 từ còn thiếu vào mỗi chỗ trống.', 'Listen carefully to the audio and fill in each blank with the exact missing word(s) from what you hear (1–3 words).')
	),
	`gt2_targets`(`exercise_id`, `kind`) AS (
		VALUES
		('sysex-first-step-gt2-b01', 'r'),
		('sysex-first-step-gt2-b02', 's'),
		('sysex-first-step-gt2-b03', 'r'),
		('sysex-first-step-gt2-b04', 's'),
		('sysex-first-step-gt2-b05', 'r'),
		('sysex-first-step-gt2-b06', 's'),
		('sysex-first-step-gt2-b07', 'r'),
		('sysex-first-step-gt2-b08', 'r'),
		('sysex-first-step-gt2-b09', 's'),
		('sysex-first-step-gt2-b10', 'r'),
		('sysex-first-step-gt2-b11', 'n'),
		('sysex-first-step-gt2-b12', 'r'),
		('sysex-first-step-gt2-b13', 'n'),
		('sysex-first-step-gt2-b14', 'r'),
		('sysex-first-step-gt2-b15', 'r'),
		('sysex-first-step-gt2-b16', 'n'),
		('sysex-first-step-gt2-b17', 'r'),
		('sysex-first-step-gt2-b18', 'n'),
		('sysex-first-step-gt2-b19', 'r'),
		('sysex-first-step-gt2-b20', 's'),
		('sysex-first-step-gt2-b21', 'r'),
		('sysex-first-step-gt2-b22', 's'),
		('sysex-first-step-gt2-b23', 'r'),
		('sysex-first-step-gt2-b24', 's'),
		('sysex-first-step-gt2-b25', 'r'),
		('sysex-first-step-gt2-b26', 's'),
		('sysex-first-step-gt2-b27', 'r'),
		('sysex-first-step-gt2-b28', 's'),
		('sysex-first-step-gt2-b29', 'r'),
		('sysex-first-step-gt2-b30', 'r'),
		('sysex-first-step-gt2-b31', 'n'),
		('sysex-first-step-gt2-b32', 'r'),
		('sysex-first-step-gt2-b33', 'n'),
		('sysex-first-step-gt2-b34', 'r'),
		('sysex-first-step-gt2-b35', 'n'),
		('sysex-first-step-gt2-b36', 'r'),
		('sysex-first-step-gt2-b37', 'n'),
		('sysex-first-step-gt2-b38', 'r'),
		('sysex-first-step-gt2-b39', 's'),
		('sysex-first-step-gt2-b40', 'r'),
		('sysex-first-step-gt2-b41', 's'),
		('sysex-first-step-gt2-b42', 'r'),
		('sysex-first-step-gt2-b43', 's'),
		('sysex-first-step-gt2-b44', 'r'),
		('sysex-first-step-gt2-b45', 'r'),
		('sysex-first-step-gt2-b46', 's'),
		('sysex-first-step-gt2-b47', 'r'),
		('sysex-first-step-gt2-b48', 'n'),
		('sysex-first-step-gt2-b49', 'r'),
		('sysex-first-step-gt2-b50', 'n'),
		('sysex-first-step-gt2-b51', 'r'),
		('sysex-first-step-gt2-b52', 'n'),
		('sysex-first-step-gt2-b53', 'r'),
		('sysex-first-step-gt2-b54', 'r'),
		('sysex-first-step-gt2-b55', 'n'),
		('sysex-first-step-gt2-b56', 'r'),
		('sysex-first-step-gt2-b57', 'r'),
		('sysex-first-step-gt2-b58', 'r'),
		('sysex-first-step-gt2-b59', 'r'),
		('sysex-first-step-gt2-b60', 'r'),
		('sysex-first-step-gt2-b61', 'r'),
		('sysex-first-step-gt2-b62', 'r'),
		('sysex-first-step-gt2-b63', 'r'),
		('sysex-first-step-gt2-b64', 'r'),
		('sysex-first-step-gt2-b65', 'r'),
		('sysex-first-step-gt2-b66', 'r'),
		('sysex-first-step-gt2-b67', 'r'),
		('sysex-first-step-gt2-b68', 'r'),
		('sysex-first-step-gt2-b69', 'r'),
		('sysex-first-step-gt2-b70', 'r'),
		('sysex-first-step-gt2-b71', 'r'),
		('sysex-first-step-gt2-b72', 'r'),
		('sysex-first-step-gt2-b73', 'r')
	),
	`intro_updates`(`exercise_id`, `old_intro`, `new_intro`) AS (
		SELECT `t`.`exercise_id`, `p`.`old_intro`, `p`.`new_intro`
		FROM `gt2_targets` AS `t`
		INNER JOIN `gt2_pairs` AS `p` ON `p`.`kind` = `t`.`kind`
	)
UPDATE `study_pack_exercise`
SET
	`intro` = (
		SELECT `m`.`new_intro`
		FROM `intro_updates` AS `m`
		WHERE `m`.`exercise_id` = `study_pack_exercise`.`id`
			AND REPLACE(`study_pack_exercise`.`intro`, CHAR(13), '') = `m`.`old_intro`
		LIMIT 1
	),
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE EXISTS (
	SELECT 1
	FROM `intro_updates` AS `m`
	WHERE `m`.`exercise_id` = `study_pack_exercise`.`id`
		AND REPLACE(`study_pack_exercise`.`intro`, CHAR(13), '') = `m`.`old_intro`
);
--> statement-breakpoint
-- Propagate first-step-gt2 English-only intros to untouched active & @superseded: assignment_prompt clones
WITH
	`gt2_pairs`(`kind`, `old_intro`, `new_intro`) AS (
		VALUES
		('r', 'Read the news article carefully and answer the questions below (multiple choice, TRUE/FALSE/NOT GIVEN, and sentence completion).' || CHAR(10) || 'Đọc kỹ bài báo dưới đây và trả lời các câu hỏi (trắc nghiệm, Đúng/Sai/Không đề cập và điền từ).', 'Read the news article carefully and answer the questions below (multiple choice, TRUE/FALSE/NOT GIVEN, and sentence completion).'),
		('s', 'Listen sentence by sentence and shadow aloud clearly.' || CHAR(10) || 'Nghe mẫu từng câu, thu âm giọng đọc của bạn và luyện đến khi đạt tự nhiên.', 'Listen sentence by sentence and shadow aloud clearly.'),
		('n', 'Listen carefully to the audio and fill in each blank with the exact missing word(s) from what you hear (1–3 words).' || CHAR(10) || 'Nghe kỹ bài nói và điền chính xác 1–3 từ còn thiếu vào mỗi chỗ trống.', 'Listen carefully to the audio and fill in each blank with the exact missing word(s) from what you hear (1–3 words).')
	),
	`gt2_targets`(`exercise_id`, `kind`) AS (
		VALUES
		('sysex-first-step-gt2-b01', 'r'),
		('sysex-first-step-gt2-b02', 's'),
		('sysex-first-step-gt2-b03', 'r'),
		('sysex-first-step-gt2-b04', 's'),
		('sysex-first-step-gt2-b05', 'r'),
		('sysex-first-step-gt2-b06', 's'),
		('sysex-first-step-gt2-b07', 'r'),
		('sysex-first-step-gt2-b08', 'r'),
		('sysex-first-step-gt2-b09', 's'),
		('sysex-first-step-gt2-b10', 'r'),
		('sysex-first-step-gt2-b11', 'n'),
		('sysex-first-step-gt2-b12', 'r'),
		('sysex-first-step-gt2-b13', 'n'),
		('sysex-first-step-gt2-b14', 'r'),
		('sysex-first-step-gt2-b15', 'r'),
		('sysex-first-step-gt2-b16', 'n'),
		('sysex-first-step-gt2-b17', 'r'),
		('sysex-first-step-gt2-b18', 'n'),
		('sysex-first-step-gt2-b19', 'r'),
		('sysex-first-step-gt2-b20', 's'),
		('sysex-first-step-gt2-b21', 'r'),
		('sysex-first-step-gt2-b22', 's'),
		('sysex-first-step-gt2-b23', 'r'),
		('sysex-first-step-gt2-b24', 's'),
		('sysex-first-step-gt2-b25', 'r'),
		('sysex-first-step-gt2-b26', 's'),
		('sysex-first-step-gt2-b27', 'r'),
		('sysex-first-step-gt2-b28', 's'),
		('sysex-first-step-gt2-b29', 'r'),
		('sysex-first-step-gt2-b30', 'r'),
		('sysex-first-step-gt2-b31', 'n'),
		('sysex-first-step-gt2-b32', 'r'),
		('sysex-first-step-gt2-b33', 'n'),
		('sysex-first-step-gt2-b34', 'r'),
		('sysex-first-step-gt2-b35', 'n'),
		('sysex-first-step-gt2-b36', 'r'),
		('sysex-first-step-gt2-b37', 'n'),
		('sysex-first-step-gt2-b38', 'r'),
		('sysex-first-step-gt2-b39', 's'),
		('sysex-first-step-gt2-b40', 'r'),
		('sysex-first-step-gt2-b41', 's'),
		('sysex-first-step-gt2-b42', 'r'),
		('sysex-first-step-gt2-b43', 's'),
		('sysex-first-step-gt2-b44', 'r'),
		('sysex-first-step-gt2-b45', 'r'),
		('sysex-first-step-gt2-b46', 's'),
		('sysex-first-step-gt2-b47', 'r'),
		('sysex-first-step-gt2-b48', 'n'),
		('sysex-first-step-gt2-b49', 'r'),
		('sysex-first-step-gt2-b50', 'n'),
		('sysex-first-step-gt2-b51', 'r'),
		('sysex-first-step-gt2-b52', 'n'),
		('sysex-first-step-gt2-b53', 'r'),
		('sysex-first-step-gt2-b54', 'r'),
		('sysex-first-step-gt2-b55', 'n'),
		('sysex-first-step-gt2-b56', 'r'),
		('sysex-first-step-gt2-b57', 'r'),
		('sysex-first-step-gt2-b58', 'r'),
		('sysex-first-step-gt2-b59', 'r'),
		('sysex-first-step-gt2-b60', 'r'),
		('sysex-first-step-gt2-b61', 'r'),
		('sysex-first-step-gt2-b62', 'r'),
		('sysex-first-step-gt2-b63', 'r'),
		('sysex-first-step-gt2-b64', 'r'),
		('sysex-first-step-gt2-b65', 'r'),
		('sysex-first-step-gt2-b66', 'r'),
		('sysex-first-step-gt2-b67', 'r'),
		('sysex-first-step-gt2-b68', 'r'),
		('sysex-first-step-gt2-b69', 'r'),
		('sysex-first-step-gt2-b70', 'r'),
		('sysex-first-step-gt2-b71', 'r'),
		('sysex-first-step-gt2-b72', 'r'),
		('sysex-first-step-gt2-b73', 'r')
	),
	`intro_updates`(`exercise_id`, `old_intro`, `new_intro`) AS (
		SELECT `t`.`exercise_id`, `p`.`old_intro`, `p`.`new_intro`
		FROM `gt2_targets` AS `t`
		INNER JOIN `gt2_pairs` AS `p` ON `p`.`kind` = `t`.`kind`
	)
UPDATE `assignment_prompt`
SET `intro` = (
	SELECT `m`.`new_intro`
	FROM `intro_updates` AS `m`
	WHERE (
			`assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
			OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
		)
		AND REPLACE(`assignment_prompt`.`intro`, CHAR(13), '') = `m`.`old_intro`
	LIMIT 1
)
WHERE SUBSTR(`library_ref`, 1, 17) = 'library_exercise:'
	AND EXISTS (
		SELECT 1
		FROM `intro_updates` AS `m`
		WHERE (
				`assignment_prompt`.`library_ref` = 'library_exercise:' || `m`.`exercise_id`
				OR SUBSTR(`assignment_prompt`.`library_ref`, 1, 17 + LENGTH(`m`.`exercise_id`) + 12) = 'library_exercise:' || `m`.`exercise_id` || '@superseded:'
			)
			AND REPLACE(`assignment_prompt`.`intro`, CHAR(13), '') = `m`.`old_intro`
	);
