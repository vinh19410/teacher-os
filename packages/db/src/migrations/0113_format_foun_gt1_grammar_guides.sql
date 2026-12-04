-- sysex-foun-gt1-b13: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Present Simple of ''to be'' (Thì hiện tại đơn với động từ ''to be'')</h3><ul><li><strong>I + am (''m) / am not (''m not)</strong> → <em>I am a student. / I''m not tired.</em></li><li><strong>He / She / It / Danh từ số ít + is (''s) / is not (isn''t)</strong> → <em>She is from Hue. / The bus isn''t late.</em></li><li><strong>You / We / They / Danh từ số nhiều + are (''re) / are not (aren''t)</strong> → <em>They are ready. / We aren''t busy today.</em></li><li><strong>Tip:</strong> Dùng <strong>''to be''</strong> để giới thiệu tên, tuổi, nghề nghiệp, tính chất và trạng thái ở hiện tại.</li></ul>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b13'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Present Simple of ''to be'' (Thì hiện tại đơn với động từ ''to be'')' || CHAR(10) || '• I + am (''m) / am not (''m not) → I am a student. / I''m not tired.' || CHAR(10) || '• He / She / It / Danh từ số ít + is (''s) / is not (isn''t) → She is from Hue. / The bus isn''t late.' || CHAR(10) || '• You / We / They / Danh từ số nhiều + are (''re) / are not (aren''t) → They are ready. / We aren''t busy today.' || CHAR(10) || '• Tip: Dùng ''to be'' để giới thiệu tên, tuổi, nghề nghiệp, tính chất và trạng thái ở hiện tại.';
--> statement-breakpoint
-- sysex-foun-gt1-b13: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Present Simple of ''to be'' (Thì hiện tại đơn với động từ ''to be'')</h3><ul><li><strong>I + am (''m) / am not (''m not)</strong> → <em>I am a student. / I''m not tired.</em></li><li><strong>He / She / It / Danh từ số ít + is (''s) / is not (isn''t)</strong> → <em>She is from Hue. / The bus isn''t late.</em></li><li><strong>You / We / They / Danh từ số nhiều + are (''re) / are not (aren''t)</strong> → <em>They are ready. / We aren''t busy today.</em></li><li><strong>Tip:</strong> Dùng <strong>''to be''</strong> để giới thiệu tên, tuổi, nghề nghiệp, tính chất và trạng thái ở hiện tại.</li></ul>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b13'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b13@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Present Simple of ''to be'' (Thì hiện tại đơn với động từ ''to be'')' || CHAR(10) || '• I + am (''m) / am not (''m not) → I am a student. / I''m not tired.' || CHAR(10) || '• He / She / It / Danh từ số ít + is (''s) / is not (isn''t) → She is from Hue. / The bus isn''t late.' || CHAR(10) || '• You / We / They / Danh từ số nhiều + are (''re) / are not (aren''t) → They are ready. / We aren''t busy today.' || CHAR(10) || '• Tip: Dùng ''to be'' để giới thiệu tên, tuổi, nghề nghiệp, tính chất và trạng thái ở hiện tại.';
--> statement-breakpoint
-- sysex-foun-gt1-b16: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — ''Will'' for Future Predictions (Dự đoán tương lai với ''will'')</h3><ul><li><strong>Khẳng định:</strong> <code>S + will (''ll) + V (nguyên mẫu)</code> → <em>People will travel in electric cars.</em></li><li><strong>Phủ định:</strong> <code>S + will not (won''t) + V (nguyên mẫu)</code> → <em>It won''t rain tomorrow.</em></li><li><strong>Nghi vấn:</strong> <code>Will + S + V (nguyên mẫu)?</code> → <em>Will robots teach in schools? — Yes, they will. / No, they won''t.</em></li><li><strong>Tip:</strong> Động từ theo sau <strong>''will / won''t''</strong> luôn ở dạng nguyên mẫu không <strong>''to''</strong>, không thêm <code>-s/-ed/-ing</code>.</li></ul>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b16'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — ''Will'' for Future Predictions (Dự đoán tương lai với ''will'')' || CHAR(10) || '• Khẳng định: S + will (''ll) + V (nguyên mẫu) → People will travel in electric cars.' || CHAR(10) || '• Phủ định: S + will not (won''t) + V (nguyên mẫu) → It won''t rain tomorrow.' || CHAR(10) || '• Nghi vấn: Will + S + V (nguyên mẫu)? → Will robots teach in schools? — Yes, they will. / No, they won''t.' || CHAR(10) || '• Tip: Động từ theo sau ''will / won''t'' luôn ở dạng nguyên mẫu không ''to'', không thêm -s/-ed/-ing.';
--> statement-breakpoint
-- sysex-foun-gt1-b16: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — ''Will'' for Future Predictions (Dự đoán tương lai với ''will'')</h3><ul><li><strong>Khẳng định:</strong> <code>S + will (''ll) + V (nguyên mẫu)</code> → <em>People will travel in electric cars.</em></li><li><strong>Phủ định:</strong> <code>S + will not (won''t) + V (nguyên mẫu)</code> → <em>It won''t rain tomorrow.</em></li><li><strong>Nghi vấn:</strong> <code>Will + S + V (nguyên mẫu)?</code> → <em>Will robots teach in schools? — Yes, they will. / No, they won''t.</em></li><li><strong>Tip:</strong> Động từ theo sau <strong>''will / won''t''</strong> luôn ở dạng nguyên mẫu không <strong>''to''</strong>, không thêm <code>-s/-ed/-ing</code>.</li></ul>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b16'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b16@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — ''Will'' for Future Predictions (Dự đoán tương lai với ''will'')' || CHAR(10) || '• Khẳng định: S + will (''ll) + V (nguyên mẫu) → People will travel in electric cars.' || CHAR(10) || '• Phủ định: S + will not (won''t) + V (nguyên mẫu) → It won''t rain tomorrow.' || CHAR(10) || '• Nghi vấn: Will + S + V (nguyên mẫu)? → Will robots teach in schools? — Yes, they will. / No, they won''t.' || CHAR(10) || '• Tip: Động từ theo sau ''will / won''t'' luôn ở dạng nguyên mẫu không ''to'', không thêm -s/-ed/-ing.';
--> statement-breakpoint
-- sysex-foun-gt1-b19: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Past Simple Sentences (Câu ở thì quá khứ đơn)</h3><ul><li><strong>Động từ có quy tắc (Regular):</strong> <code>V + -ed</code> → <em>walked, visited, studied</em> (đổi <code>y → ied</code> sau phụ âm).</li><li><strong>Động từ bất quy tắc (Irregular):</strong> <em>go → went, buy → bought, eat → ate, write → wrote</em>.</li><li><strong>Phủ định (Negative):</strong> <code>S + did not (didn''t) + V (nguyên mẫu)</code> → <em>I didn''t watch TV last night.</em></li><li><strong>Dấu hiệu thời gian:</strong> <em>yesterday, last week/summer, two days ago, in 2022</em>.</li></ul>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b19'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Past Simple Sentences (Câu ở thì quá khứ đơn)' || CHAR(10) || '• Động từ có quy tắc (Regular): V + -ed → walked, visited, studied (đổi y → ied sau phụ âm).' || CHAR(10) || '• Động từ bất quy tắc (Irregular): go → went, buy → bought, eat → ate, write → wrote.' || CHAR(10) || '• Phủ định (Negative): S + did not (didn''t) + V (nguyên mẫu) → I didn''t watch TV last night.' || CHAR(10) || '• Dấu hiệu thời gian: yesterday, last week/summer, two days ago, in 2022.';
--> statement-breakpoint
-- sysex-foun-gt1-b19: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Past Simple Sentences (Câu ở thì quá khứ đơn)</h3><ul><li><strong>Động từ có quy tắc (Regular):</strong> <code>V + -ed</code> → <em>walked, visited, studied</em> (đổi <code>y → ied</code> sau phụ âm).</li><li><strong>Động từ bất quy tắc (Irregular):</strong> <em>go → went, buy → bought, eat → ate, write → wrote</em>.</li><li><strong>Phủ định (Negative):</strong> <code>S + did not (didn''t) + V (nguyên mẫu)</code> → <em>I didn''t watch TV last night.</em></li><li><strong>Dấu hiệu thời gian:</strong> <em>yesterday, last week/summer, two days ago, in 2022</em>.</li></ul>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b19'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b19@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Past Simple Sentences (Câu ở thì quá khứ đơn)' || CHAR(10) || '• Động từ có quy tắc (Regular): V + -ed → walked, visited, studied (đổi y → ied sau phụ âm).' || CHAR(10) || '• Động từ bất quy tắc (Irregular): go → went, buy → bought, eat → ate, write → wrote.' || CHAR(10) || '• Phủ định (Negative): S + did not (didn''t) + V (nguyên mẫu) → I didn''t watch TV last night.' || CHAR(10) || '• Dấu hiệu thời gian: yesterday, last week/summer, two days ago, in 2022.';
--> statement-breakpoint
-- sysex-foun-gt1-b23: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Past Simple of ''to be'' (Quá khứ đơn với ''was / were'')</h3><ul><li><strong>I / He / She / It / Danh từ số ít + was / was not (wasn''t)</strong> → <em>She was happy yesterday. / It wasn''t cold.</em></li><li><strong>You / We / They / Danh từ số nhiều + were / were not (weren''t)</strong> → <em>We were at home. / They weren''t late.</em></li><li><strong>Nghi vấn:</strong> <code>Was / Were + S + ...?</code> → <em>Were you tired? — Yes, I was. / No, I wasn''t.</em></li><li><strong>Tip:</strong> Không bao giờ dùng trợ động từ <strong>''did / didn''t''</strong> đi cùng với <strong>''was / were''</strong>.</li></ul>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b23'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Past Simple of ''to be'' (Quá khứ đơn với ''was / were'')' || CHAR(10) || '• I / He / She / It / Danh từ số ít + was / was not (wasn''t) → She was happy yesterday. / It wasn''t cold.' || CHAR(10) || '• You / We / They / Danh từ số nhiều + were / were not (weren''t) → We were at home. / They weren''t late.' || CHAR(10) || '• Nghi vấn: Was / Were + S + ...? → Were you tired? — Yes, I was. / No, I wasn''t.' || CHAR(10) || '• Tip: Không bao giờ dùng trợ động từ ''did / didn''t'' đi cùng với ''was / were''.';
--> statement-breakpoint
-- sysex-foun-gt1-b23: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Past Simple of ''to be'' (Quá khứ đơn với ''was / were'')</h3><ul><li><strong>I / He / She / It / Danh từ số ít + was / was not (wasn''t)</strong> → <em>She was happy yesterday. / It wasn''t cold.</em></li><li><strong>You / We / They / Danh từ số nhiều + were / were not (weren''t)</strong> → <em>We were at home. / They weren''t late.</em></li><li><strong>Nghi vấn:</strong> <code>Was / Were + S + ...?</code> → <em>Were you tired? — Yes, I was. / No, I wasn''t.</em></li><li><strong>Tip:</strong> Không bao giờ dùng trợ động từ <strong>''did / didn''t''</strong> đi cùng với <strong>''was / were''</strong>.</li></ul>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b23'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b23@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = 'Grammar Guide — Past Simple of ''to be'' (Quá khứ đơn với ''was / were'')' || CHAR(10) || '• I / He / She / It / Danh từ số ít + was / was not (wasn''t) → She was happy yesterday. / It wasn''t cold.' || CHAR(10) || '• You / We / They / Danh từ số nhiều + were / were not (weren''t) → We were at home. / They weren''t late.' || CHAR(10) || '• Nghi vấn: Was / Were + S + ...? → Were you tired? — Yes, I was. / No, I wasn''t.' || CHAR(10) || '• Tip: Không bao giờ dùng trợ động từ ''did / didn''t'' đi cùng với ''was / were''.';
--> statement-breakpoint
-- sysex-foun-gt1-b47: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Infinitive &amp; Gerund</h3><ol><li><strong>Động từ + to-V:</strong> <em>manage to V, ask sb to V, used to V</em> (thói quen trong quá khứ).</li><li><strong>Giới từ / cụm có ''to'' là giới từ + V-ing:</strong> <em>insist on V-ing, be used to V-ing</em> (quen với), <em>look forward to V-ing</em>.</li><li><strong>Cụm thời gian:</strong> <code>spend + time + V-ing</code>.</li><li><strong>Động từ khuyết thiếu / thành ngữ + V nguyên mẫu (bare infinitive):</strong> <code>would rather V0</code>, <code>had better V0</code>, <code>should V0</code>.</li></ol>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b47'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Động từ + to-V: manage to V, ask sb to V, used to V (thói quen trong quá khứ).' || CHAR(10) || '2. Giới từ / cụm có ''to'' là giới từ + V-ing: insist on V-ing, be used to V-ing (quen với), look forward to V-ing.' || CHAR(10) || '3. Cụm thời gian: spend + time + V-ing.' || CHAR(10) || '4. Động từ khuyết thiếu / thành ngữ + V nguyên mẫu (bare infinitive): would rather V0, had better V0, should V0.';
--> statement-breakpoint
-- sysex-foun-gt1-b47: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Infinitive &amp; Gerund</h3><ol><li><strong>Động từ + to-V:</strong> <em>manage to V, ask sb to V, used to V</em> (thói quen trong quá khứ).</li><li><strong>Giới từ / cụm có ''to'' là giới từ + V-ing:</strong> <em>insist on V-ing, be used to V-ing</em> (quen với), <em>look forward to V-ing</em>.</li><li><strong>Cụm thời gian:</strong> <code>spend + time + V-ing</code>.</li><li><strong>Động từ khuyết thiếu / thành ngữ + V nguyên mẫu (bare infinitive):</strong> <code>would rather V0</code>, <code>had better V0</code>, <code>should V0</code>.</li></ol>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b47'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b47@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Động từ + to-V: manage to V, ask sb to V, used to V (thói quen trong quá khứ).' || CHAR(10) || '2. Giới từ / cụm có ''to'' là giới từ + V-ing: insist on V-ing, be used to V-ing (quen với), look forward to V-ing.' || CHAR(10) || '3. Cụm thời gian: spend + time + V-ing.' || CHAR(10) || '4. Động từ khuyết thiếu / thành ngữ + V nguyên mẫu (bare infinitive): would rather V0, had better V0, should V0.';
--> statement-breakpoint
-- sysex-foun-gt1-b50: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Equality Comparison (as ... as)</h3><ol><li><strong>So sánh bằng khẳng định:</strong> <code>as + adj/adv + as</code> (ví dụ: <em>as tall as, as fast as</em>).</li><li><strong>So sánh không bằng (phủ định):</strong> <code>not as/so + adj + as</code> (với <em>to be</em>) hoặc <code>don''t/doesn''t/didn''t + V + as/so + adj/adv + as</code> (với động từ thường).</li><li><strong>Với danh từ:</strong> <code>as many + danh từ đếm được số nhiều + as</code>; <code>as much + danh từ không đếm được + as</code>.</li></ol>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b50'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. So sánh bằng khẳng định: as + adj/adv + as (ví dụ: as tall as, as fast as).' || CHAR(10) || '2. So sánh không bằng (phủ định): not as/so + adj + as (với to be) hoặc don''t/doesn''t/didn''t + V + as/so + adj/adv + as (với động từ thường).' || CHAR(10) || '3. Với danh từ: as many + danh từ đếm được số nhiều + as; as much + danh từ không đếm được + as.';
--> statement-breakpoint
-- sysex-foun-gt1-b50: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Equality Comparison (as ... as)</h3><ol><li><strong>So sánh bằng khẳng định:</strong> <code>as + adj/adv + as</code> (ví dụ: <em>as tall as, as fast as</em>).</li><li><strong>So sánh không bằng (phủ định):</strong> <code>not as/so + adj + as</code> (với <em>to be</em>) hoặc <code>don''t/doesn''t/didn''t + V + as/so + adj/adv + as</code> (với động từ thường).</li><li><strong>Với danh từ:</strong> <code>as many + danh từ đếm được số nhiều + as</code>; <code>as much + danh từ không đếm được + as</code>.</li></ol>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b50'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b50@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. So sánh bằng khẳng định: as + adj/adv + as (ví dụ: as tall as, as fast as).' || CHAR(10) || '2. So sánh không bằng (phủ định): not as/so + adj + as (với to be) hoặc don''t/doesn''t/didn''t + V + as/so + adj/adv + as (với động từ thường).' || CHAR(10) || '3. Với danh từ: as many + danh từ đếm được số nhiều + as; as much + danh từ không đếm được + as.';
--> statement-breakpoint
-- sysex-foun-gt1-b53: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Comparative &amp; Superlative Adjectives</h3><ol><li><strong>Tính từ ngắn (1 âm tiết):</strong> <code>adj-er (+ than)</code> | <code>the + adj-est</code>. Nếu tận cùng bằng 1 nguyên âm + 1 phụ âm (như <em>big</em>) thì gấp đôi phụ âm cuối (<em>bigger, biggest</em>).</li><li><strong>Tính từ dài (từ 2 âm tiết trở lên):</strong> <code>more + adj (+ than)</code> | <code>the + most + adj</code>.</li><li><strong>Tính từ bất quy tắc:</strong> <em>good → better → best; bad → worse → worst</em>.</li></ol>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b53'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Tính từ ngắn (1 âm tiết): adj-er (+ than) | the + adj-est. Nếu tận cùng bằng 1 nguyên âm + 1 phụ âm (như big) thì gấp đôi phụ âm cuối (bigger, biggest).' || CHAR(10) || '2. Tính từ dài (từ 2 âm tiết trở lên): more + adj (+ than) | the + most + adj.' || CHAR(10) || '3. Tính từ bất quy tắc: good → better → best; bad → worse → worst.';
--> statement-breakpoint
-- sysex-foun-gt1-b53: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Comparative &amp; Superlative Adjectives</h3><ol><li><strong>Tính từ ngắn (1 âm tiết):</strong> <code>adj-er (+ than)</code> | <code>the + adj-est</code>. Nếu tận cùng bằng 1 nguyên âm + 1 phụ âm (như <em>big</em>) thì gấp đôi phụ âm cuối (<em>bigger, biggest</em>).</li><li><strong>Tính từ dài (từ 2 âm tiết trở lên):</strong> <code>more + adj (+ than)</code> | <code>the + most + adj</code>.</li><li><strong>Tính từ bất quy tắc:</strong> <em>good → better → best; bad → worse → worst</em>.</li></ol>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b53'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b53@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Tính từ ngắn (1 âm tiết): adj-er (+ than) | the + adj-est. Nếu tận cùng bằng 1 nguyên âm + 1 phụ âm (như big) thì gấp đôi phụ âm cuối (bigger, biggest).' || CHAR(10) || '2. Tính từ dài (từ 2 âm tiết trở lên): more + adj (+ than) | the + most + adj.' || CHAR(10) || '3. Tính từ bất quy tắc: good → better → best; bad → worse → worst.';
--> statement-breakpoint
-- sysex-foun-gt1-b54: study_pack_exercise
UPDATE `study_pack_exercise`
SET
	`passage` = '<h3>Grammar Guide — Comparative &amp; Superlative Adverbs</h3><ol><li><strong>Trạng từ đuôi ''-ly''</strong> (<em>fluently, politely, carefully, clearly, happily, gracefully</em>): so sánh hơn dùng <code>more + adv</code>, so sánh nhất dùng <code>(the) most + adv</code>.</li><li><strong>Trạng từ ngắn cùng dạng tính từ</strong> (<em>high, fast, hard</em>): thêm <code>-er</code> hoặc <code>-est</code> (<em>higher, faster, harder</em>).</li><li><strong>Bất quy tắc:</strong> <em>well → better → best; badly → worse → worst</em>.</li></ol>',
	`updated_at` = cast(unixepoch('subsecond') * 1000 as integer)
WHERE `id` = 'sysex-foun-gt1-b54'
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Trạng từ đuôi ''-ly'' (fluently, politely, carefully, clearly, happily, gracefully): so sánh hơn dùng ''more + adv'', so sánh nhất dùng ''(the) most + adv''.' || CHAR(10) || '2. Trạng từ ngắn cùng dạng tính từ (high, fast, hard): thêm ''-er'' hoặc ''-est'' (higher, faster, harder).' || CHAR(10) || '3. Bất quy tắc: well → better → best; badly → worse → worst.';
--> statement-breakpoint
-- sysex-foun-gt1-b54: assignment_prompt (active & @superseded: clones; no updated_at column)
UPDATE `assignment_prompt`
SET `passage` = '<h3>Grammar Guide — Comparative &amp; Superlative Adverbs</h3><ol><li><strong>Trạng từ đuôi ''-ly''</strong> (<em>fluently, politely, carefully, clearly, happily, gracefully</em>): so sánh hơn dùng <code>more + adv</code>, so sánh nhất dùng <code>(the) most + adv</code>.</li><li><strong>Trạng từ ngắn cùng dạng tính từ</strong> (<em>high, fast, hard</em>): thêm <code>-er</code> hoặc <code>-est</code> (<em>higher, faster, harder</em>).</li><li><strong>Bất quy tắc:</strong> <em>well → better → best; badly → worse → worst</em>.</li></ol>'
WHERE (
		`library_ref` = 'library_exercise:sysex-foun-gt1-b54'
		OR SUBSTR(`library_ref`, 1, 47) = 'library_exercise:sysex-foun-gt1-b54@superseded:'
	)
	AND `skill` = 'grammar'
	AND REPLACE(`passage`, CHAR(13), '') = '1. Trạng từ đuôi ''-ly'' (fluently, politely, carefully, clearly, happily, gracefully): so sánh hơn dùng ''more + adv'', so sánh nhất dùng ''(the) most + adv''.' || CHAR(10) || '2. Trạng từ ngắn cùng dạng tính từ (high, fast, hard): thêm ''-er'' hoặc ''-est'' (higher, faster, harder).' || CHAR(10) || '3. Bất quy tắc: well → better → best; badly → worse → worst.';
