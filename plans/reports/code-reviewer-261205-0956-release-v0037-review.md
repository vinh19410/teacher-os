# Code review — release delta `dbff829a..HEAD` (v0.0.37 candidate)

Ngày: 2026-12-05 (Europe/London). Reviewer: code-reviewer (chỉ đọc source).

## Phạm vi
- 11 commit: #1138 (bound `vocab_review_log` scan), #1139 (index due của `class_assignment`), #1140 (plan), #1142 (grammar guide HTML), #1143 (speaking word bank), #1146 (speaking guide card), #1147 (ảnh minh hoạ reading Disney), #1151 (copy link deck), #1152 (vocab audio/ảnh/synonyms), #1153 (ảnh self-study + `PUT /api/assignments/images` + CLI backfill), #1155 (copy link buổi học), cùng merge `origin/main`.
- 266 file ngoài `plans/` (phần lớn là snapshot drizzle `meta/*` và 73 ảnh WebP). Code chính: `apps/server/src/routes/{assignments/index,vocab-teacher,vocab,student,student-practice,grading,snapshot,admin-library,vocab-library}.ts`, `apps/server/src/lib/{vocab/vocab-media,vocab/vocab-service,study-pack-clone,assignments/assignment-service,mcp/*}.ts`, `packages/api/src/{contracts,lib/speaking-word-bank,lib/vocab-*}.ts`, `packages/db/src/{migrations/0111–0118,seed/homework-reading-images,seed/promote-study-packs,seed/study-packs}.ts`, `packages/ui/src/lib/study-pack-images.ts`.
- Không chạy type check, test hay build (controller đang chạy đủ bộ gate). Lượt biome read-only trên các file đổi bị huỷ vì trùng với gate của controller.

## Kết luận
Không có lỗi critical hay blocking ở tầng code. Các migration dữ liệu (0113, 0116, 0117, 0118) đều có guard, nên không ghi đè nội dung giáo viên đã sửa. Endpoint upload mới kiểm tra đủ role, độ dài, MIME, đuôi file, magic bytes và tự sinh key ở server. Rủi ro lớn nhất khi lên production nằm ở vận hành: runbook chưa có mục nào cho 0113–0118, trong khi 3 migration thêm cột làm rollback riêng Worker về v0.0.36 bị `/readyz` 503 (mục 1).

## Pass 1 — Critical (bảo mật, auth, mất dữ liệu, race)
Không có.

Các điểm đã kiểm chứng bằng đọc code và không phải lỗi:
- **0113 (grammar guide HTML):** mỗi `UPDATE` chỉ ăn khi `REPLACE(passage, CHAR(13), '')` khớp **chính xác** văn bản cũ, áp cho `study_pack_exercise` và `assignment_prompt` (cả active lẫn `@superseded:`). Độ dài `SUBSTR` đã đối chiếu: 17 + 18 + 12 = 47 cho `sysex-foun-gt1-bNN`. Bản giáo viên đã sửa sẽ được giữ nguyên.
- **0116/0118 (ảnh reading):** chỉ ghi khi `TRIM(image_url) = ''`. Bên `assignment_prompt` có thêm điều kiện `skill='reading' AND type<>'diagram'`. Độ dài `SUBSTR` đúng: 53 cho b01, `17 + LENGTH(id) + 12` cho 0118.
  - Đã parse seed: cả 72 id trong 0118 đều là `reading/mcq` (68) hoặc `reading/tfng` (4), không id nào là `diagram`.
  - Vì vậy exercise và clone được set cùng một giá trị, và `isExercisePromptSynced` (`study-pack-clone.ts:795-826`, giờ so cả `imageUrl`) vẫn trả `true` sau migration. Lần materialize kế tiếp không supersede hàng loạt.
- **0117 (vocab ảnh/synonyms):** 3 cột mới đều nullable nên `ALTER` an toàn. Backfill chỉ ghi `image_url` khi `image_url IS NULL AND image_key IS NULL`; vì cột vừa được tạo nên không đè dữ liệu nào. Subquery tương quan dùng `vocab_library_word_deck_idx` và PK của `vocab_deck`. Có test tại `packages/db/src/schema/vocab.test.ts:1034`.
- **0114/0115:** `ADD ... DEFAULT ... NOT NULL` hợp lệ trên SQLite. **0111/0112:** chỉ thêm index.
- **`PUT /api/assignments/images`** (`apps/server/src/routes/assignments/index.ts:262-365`):
  - Có `kernelCtx` và `canPublishGrade`, cùng mẫu với `PATCH /prompts/:id`.
  - `Content-Length` bắt buộc, ≤ 5 MB. Allowlist PNG/JPEG/WebP, kiểm đuôi file bằng `materialExtensionMatches` và magic bytes bằng `matchesMaterialMagic` qua `peekStream`. `MediaSizeMismatchError` được map về 400.
  - Key do server sinh (`library-images/hw-<uuid>.<ext>`), không lấy từ tên file người dùng.
  - Không dính `bodyLimit` 256 KB vì middleware chỉ áp cho POST/PATCH (`index.ts:70-75`). CORS đã có `PUT` và `X-File-Name` (`app.ts:443-452`). Không có route `/:id` nào chặn trước `/images`.
- **Route ảnh vocab:** cả 3 route đều scope đúng.
  - `GET /api/student/vocab/image/:wordId` (`vocab.ts:1195-1290`) dùng `studentCanAccessDeckCondition`. Với `libword-*` thì bắt buộc có `vocab_card` của chính học viên.
  - `PUT/GET/DELETE /api/kernel/vocab/words/:wordId/image` lọc theo `vocabDeck.orgId = ctx.orgId`. PUT dùng optimistic concurrency `WHERE image_key = oldKey` và trả 409 khi đổi đồng thời.
- **Proxy media thư viện** (`apps/server/src/lib/vocab/vocab-media.ts:25-160`): bản cũ `proxyRemoteAudio` dùng `redirect: "follow"`, nên vòng kiểm host theo từng hop không bao giờ chạy. Bản mới dùng `redirect: "manual"` và kiểm allowlist ở mọi hop, tức là siết chặt hơn trước. Ảnh có thêm kiểm magic.
- **Ẩn đáp án Speaking:** `stripSpeakingAnswerKeyLines` được áp cho `intro`/`note` ở `student.ts:2645-2661, 3881` và `student-practice.ts:386-401`. Trước đây toàn bộ `note` của Speaking lộ cho học viên, nên thay đổi này giảm bề mặt lộ, không làm tăng. HTML dựng lại vẫn đi qua `RichTextBody`; diff không có `dangerouslySetInnerHTML` mới.
- **Bind var của D1:** `vocab_word` giờ có 16 cột, chunk 6 → 96 < 100 (`vocab-service.ts:39`, `vocab-teacher.ts:106`). Insert trong `vocab-library.ts:339` chỉ 1 hàng.
- **Copy link** (`apps/web/src/lib/student-portal-url.ts`): origin được chuẩn hoá và fallback về domain prod. Segment bị chặn `..`, `/`, `\` và ký tự điều khiển, ngày dùng `parseStartDateStrict`. Hai route đích tồn tại trong `apps/student/src/routes/_auth/`.

## Pass 2 — Informational

### Medium
1. **Runbook chưa có mục cho 0113–0118; rollback Worker về v0.0.36 sẽ làm `/readyz` 503.** Vị trí: `docs/production-release-runbook.md:1142-1154` (chỉ có 0111, 0112), `apps/server/src/routes/readiness.ts:49, 103-105`.
   - 0114 (`assignment_prompt.word_bank`), 0115 (`study_pack_exercise.image_url`) và 0117 (`vocab_word.image_key/image_url/synonyms`) thêm tổng 5 cột.
   - Probe so `columnsPresent === REQUIRED_COLUMN_TOTAL` bằng phép bằng tuyệt đối. Khi lùi riêng Worker về v0.0.36 trên D1 đã migrate, bundle cũ đếm thừa 5 cột, nên `/readyz` trả 503 dù DB vẫn đúng.
   - Mục 0111/0112 trong runbook lại ghi "lùi riêng Worker vẫn giữ `/readyz` 200". Câu này sai với đợt release này.
   - 4 migration dữ liệu (0113, 0116, 0117, 0118) không có ghi chú preimage hay rollback. Nếu cần hoàn tác thì phải khôi phục từ bookmark Time Travel hoặc bản export.
   - Khuyến nghị: thêm mục runbook cho 0113–0118, nêu rõ (a) cần backup D1 trước khi merge vào `main` (theo quy ước release có migration), (b) không lùi riêng Worker, ưu tiên forward-fix, (c) data migration có guard nên chạy lại cũng an toàn (idempotent).
2. **Dọn R2 khi xoá deck, word hay media: N+1 truy vấn tuần tự trên cột không có index, và lỗi xảy ra sau khi đã commit.** Vị trí: `apps/server/src/lib/vocab/vocab-media.ts:169-214`, được gọi ở `apps/server/src/routes/vocab-teacher.ts:727-732` (xoá deck), `:1771`, `:1972`, `:2069`, `:2264`, `:2367`.
   - Mỗi key khác nhau chạy một `SELECT ... WHERE audio_key = ?` hoặc `WHERE image_key = ?`. Schema `vocab_word` chỉ có `vocab_word_deck_idx` (`packages/db/src/schema/vocab.ts:139`), nên mỗi truy vấn là full scan bảng `vocab_word` toàn hệ thống.
   - Kịch bản: giáo viên xoá deck 300 từ, từ nào cũng có audio và ảnh upload. Request chạy 600 lượt full scan tuần tự sau `db.batch`, latency và số rows-read D1 tăng theo tích (số key × số dòng `vocab_word`).
   - Các truy vấn này không nằm trong try/catch. Nếu một `SELECT` lỗi (D1 timeout), route trả 500 dù deck đã bị xoá. Client báo lỗi và người dùng dễ thử lại, lúc đó nhận 404.
   - Khuyến nghị: gom key bằng một query `IN (...)` theo chunk ≤ 90 bind và bọc try/catch (fail-open, chỉ log). Nếu muốn giữ query theo key thì thêm partial index `WHERE audio_key IS NOT NULL` / `image_key IS NOT NULL`. Có thể chuyển bước dọn sang `runInBackground`.
   - Hiện tại số từ có media upload thường nhỏ nên không chặn release.

### Low
3. **Ảnh homework upload là public, không gắn với prompt và không bao giờ được dọn.** Vị trí: `apps/server/src/routes/assignments/index.ts:341-365`, phục vụ qua `apps/server/src/routes/public-library-images.ts:28-63`.
   - Mọi teacher hoặc owner upload được tối đa 5 MB mỗi request vào bucket `LIBRARY_AUDIO` (dùng chung với thư viện admin). Không có rate limit và không có bản ghi DB nào tham chiếu object.
   - Object đọc được không cần auth, cache `immutable` 1 năm.
   - Kịch bản: giáo viên upload nhiều lần khi soạn bài hoặc huỷ draft, object mồ côi tích tụ vĩnh viễn. Ảnh học viên chụp (nếu có PII) vẫn truy cập được qua URL sau khi đề bị xoá.
   - Header phục vụ đã an toàn (`nosniff`, CSP `sandbox`) và tên file là UUID khó đoán. Ghi nhận để có kế hoạch GC (ví dụ quét `library-images/hw-*` không còn được `assignment_prompt.image_url` tham chiếu).
4. **CLI backfill dùng chung namespace `hw-` với endpoint upload và bỏ qua upload khi object đã tồn tại.** Vị trí: `packages/db/src/seed/homework-reading-images.ts:17, 236-247`.
   - Manifest nhận mọi filename khớp `^hw-[a-z0-9-]+\.webp$`. Nếu object cùng tên đã có trên R2, `needsR2Upload=false` và prompt trỏ vào object có sẵn mà không so nội dung.
   - Endpoint upload sinh `hw-<uuid>.webp` cùng prefix, nên nếu manifest tình cờ dùng đúng tên một ảnh giáo viên đã upload thì prompt hiển thị nhầm ảnh. Xác suất rất thấp vì UUID; nên dùng prefix riêng (ví dụ `hwb-`) hoặc so hash/size khi object đã tồn tại.
   - Lệnh chạy prod đã được gate bằng `--allow-prod --confirm-prod prod`, có preimage và rollback SQL ghi vào tmpdir, và `UPDATE` vẫn có guard `TRIM(image_url) = ''`.
5. **Race giữa clone deck và dọn media.** Vị trí: `vocab-teacher.ts:576-581` (clone copy `audioKey/imageKey`), `vocab-media.ts:186-214`.
   - Clone đọc từ nguồn trước, rồi request khác xoá từ đó, chạy kiểm reference và xoá object R2, rồi batch insert của clone mới commit. Bản sao trỏ vào key đã mất, và học viên gặp 404 audio/ảnh (UI đã xử lý `onError`).
   - Cửa sổ race hẹp, không mất dữ liệu DB.
6. **Proxy ảnh thư viện buffer toàn bộ body khi upstream không gửi `Content-Length`.** Vị trí: `vocab-media.ts:134`. `arrayBuffer()` đọc hết rồi mới so `maxBytes`. Mẫu này có sẵn từ proxy audio cũ, nhưng nay áp thêm cho mỗi thẻ có ảnh trong phiên học, nên số subrequest tới mochidemy tăng. Nên đọc theo stream có giới hạn.
7. **Ảnh minh hoạ thương hiệu trong repo public.** Vị trí: `packages/ui/src/assets/study-pack-images/first-step-gt2/*.webp`, gồm b01 Disney, b40 Mickey Mouse, b72 Disneyland, cùng các ảnh Apple, Samsung, Netflix… Manifest ghi license "Original editorial illustration". Repo GitHub đang public; nên xác nhận ảnh là bản vẽ gốc, không chứa nhân vật hoặc logo có bản quyền.

### Dead code, trùng lặp
8. Logic chọn đuôi file theo `contentType` cho response ảnh bị lặp nguyên văn ở `vocab.ts:1234-1239` và `vocab-teacher.ts:2307-2313`. Có thể gom về `resolveVocabImageMimeType` hoặc một helper trong `vocab-media`.
9. Đã thay `proxyRemoteAudio` bằng `proxyAllowedLibraryMedia`; grep xác nhận không còn tham chiếu tới hàm cũ.

### Thiếu test
- Chưa có test cho trường hợp `SELECT` trong `deleteUnreferencedVocabMediaKeys` lỗi sau khi batch xoá deck đã commit (mục 2).
- Chưa có test cho `/readyz` khi DB có nhiều cột hơn bundle (kịch bản rollback ở mục 1). Hiện chỉ có test cho chiều thiếu cột.
- Có test cho migration 0113, 0116, 0117 và 0118 (`apps/server/src/{foun-gt1-grammar-guide,disney-reading-illustration,reading-illustrations-backfill}-migration.test.ts`, `packages/db/src/schema/vocab.test.ts:1034`), cho upload (`routes/assignments/images.test.ts`), cho dọn R2 khi xoá deck clone (`vocab-teacher.test.ts:3632`) và cho streak qua biên 30 ngày (`vocab-teacher.test.ts:2764`). Các test này assert hành vi cụ thể, không phải phantom test.

## Kết quả scout edge case
- **Prompt có `imageUrl` cũ:** grouped prompt có part `diagram` không bị lặp ảnh. Student detail luôn gửi `type` hiệu dụng cho từng câu (`student.ts:2663-2672`), nên `shouldShowReadingIllustration` loại được đúng các đề này.
- **Đổi type trong composer:** chỉ giữ ảnh minh hoạ khi đi từ reading thường sang reading thường. Ảnh diagram/map vẫn bị xoá như cũ (`composer-transitions.ts:152-168`).
- **PATCH `wordBank` trên đề đã có lượt làm:** bị khoá qua `contentChanged` (`assignment-service.ts:534-539`). Web gửi `[]` cho đề cũ thì so bằng nhau nên không bị khoá nhầm.
- **`vocabWordUpsertSchema.synonyms` mặc định `[]` (PUT replace):** tab web cũ trước deploy không gửi `synonyms`, nhưng vì cột mới nên không có gì để mất. Web mới luôn gửi đủ (`vocab-word-row.tsx:758`).
- **CSV không có cột Synonyms:** `colSynonyms = -1` nên cell rỗng, vẫn tương thích ngược.
- **Streak:** cửa sổ 30 ngày lấy mốc nửa đêm giờ VN, phần mở rộng đi lùi theo bước `86_400_000` ms từ `startOf30DaysVN`, cùng hệ quy chiếu với `dayExpr` (+7h). `STUDENT_LAST_REVIEWED_AT_EXPR` qualify `"student"."id"` để tránh drizzle bỏ qualifier.

## Đề xuất hành động
1. **(Trước khi merge vào `main`, chỉ sửa docs)** Bổ sung runbook cho 0113–0118 theo mục 1. Đồng thời yêu cầu người dùng backup D1 (Time Travel bookmark hoặc `wrangler d1 export --remote`) vì đợt này có 4 migration dữ liệu.
2. (Follow-up) Gom truy vấn reference trong `deleteUnreferencedVocabMediaKeys`, bọc lỗi fail-open hoặc chuyển sang chạy nền (mục 2).
3. (Follow-up) Lên kế hoạch GC cho `library-images/hw-*` mồ côi và cân nhắc rate limit upload (mục 3).
4. (Tuỳ chọn) Dùng prefix riêng cho ảnh backfill (mục 4), đọc stream có giới hạn trong proxy (mục 6), gom helper đuôi ảnh (mục 8).

## Số liệu
- Lint, type check, test, build: không chạy ở phiên review này (controller đang chạy đủ bộ gate).
- Migration: 8 file. 2 chỉ thêm index (0111, 0112), 2 thêm cột (0114, 0115), 1 vừa thêm cột vừa backfill (0117), 3 data migration có guard (0113, 0116, 0118).

## Câu hỏi còn mở
- 73 ảnh trong `packages/ui/src/assets/study-pack-images/` (đặc biệt các bài về Disney/Mickey) đã được xác nhận là ảnh vẽ gốc, dùng được trong repo public chưa?
- Có chấp nhận việc ảnh homework upload tồn tại vĩnh viễn và public (không có GC) ở giai đoạn single-org này không?
