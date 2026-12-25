# Đặc tả Sản phẩm (PO Spec): Dạng bài Drag & Drop phân loại theo cột (`classify`)

- **Tính năng:** Dạng bài Drag & Drop phân loại từ/cụm từ theo cột (`classify`) align với sách giáo trình lớp Giao tiếp & hệ thống Teacher OS
- **Nhánh làm việc:** `feat/drag-drop-classify-exercise` (nền `origin/develop`)
- **Ngày lập:** 2026-12-16
- **Product Owner:** Thảo (Product Owner)
- **Trạng thái:** Ready for UX Spec (`ux-spec.md`) & Tech Spec (`tech-spec.md`)
- **Tham chiếu nguyên mẫu:** [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png)

---

## Cây Ticket (Initiative → Epic → Story)

- **Initiative:** Chuẩn hóa dạng bài tập tương tác kéo thả align giáo trình lớp Giao tiếp & IELTS trên Teacher OS
  - **Epic:** Dạng bài Drag & Drop phân loại theo cột (`classify`) End-to-End (Authoring · Student Quiz · Auto-Grading/Review · Admin Library)
    - **Story 1 (Nhóm a):** Giáo viên tạo, chỉnh sửa, xem trước & chạy thử đề `classify` (`AC-1` .. `AC-12`)
    - **Story 2 (Nhóm b):** Học viên làm bài `classify` — Kéo thả, Chọn-đặt, A11y & Autosave/Khôi phục (`AC-13` .. `AC-22`)
    - **Story 3 (Nhóm c):** Chấm điểm tự động, Trang kết quả / Chi tiết (Học viên) & Xem bài làm tự chấm (Giáo viên) (`AC-23` .. `AC-29`)
    - **Story 4 (Nhóm d):** Quản trị Thư viện đề, Self-Study Plan & Đồng bộ Study Pack trên Admin (`AC-30` .. `AC-35`)

---

## Phần 1: Bối cảnh, Mục tiêu, Phạm vi & Phân tích Align Codebase

### 1.1 Bối cảnh & Nhu cầu sư phạm

Giáo viên lớp Giao tiếp cần một dạng bài tập kéo thả phân loại theo cột tái hiện chính xác bài tập trong sách giáo trình (nguyên mẫu [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png)):
- **Header mẫu trong sách:** `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` · `Track 1.1` · `Whole class · 2 min`.
- **Hướng dẫn:** `Listen to Track 1.1. Repeat each word and write it in the correct vowel column.`
- **Word Bank (khung viền nét đứt bo góc):** `built · hundreds · long · say · under · space · rock · bridge · lunch · strange` (10 từ).
- **4 cột phân loại có tiêu đề nổi bật:**
  1. `/eɪ/` — ví dụ mẫu điền sẵn: `place` (đáp án đúng: `say`, `space`, `strange` — 3 từ)
  2. `/ɒ/` — ví dụ mẫu điền sẵn: `hot` (đáp án đúng: `long`, `rock` — 2 từ)
  3. `/ɪ/` — ví dụ mẫu điền sẵn: `quick` (đáp án đúng: `built`, `bridge` — 2 từ)
  4. `/ʌ/` — ví dụ mẫu điền sẵn: `up` (đáp án đúng: `hundreds`, `under`, `lunch` — 3 từ)

**Yêu cầu sư phạm cốt lõi:**
1. **Không để lộ số đáp án từng cột (anti-spoiler):** Số lượng đáp án đúng giữa các cột có thể không đều (`3-2-2-3`, hoặc thậm chí có cột `0` đáp án), nhưng vùng thả của các cột phải hiển thị đồng đều, không hiện số ô trống/giới hạn khớp với số đáp án đúng của từng cột.
2. **Ví dụ mẫu cố định theo cột:** Mỗi cột có thể có hoặc không có ví dụ mẫu (như `place`, `hot`, `quick`, `up`); ví dụ mẫu chỉ để minh hoạ, hiển thị tách biệt trực quan, không kéo thả và không tính vào điểm số.
3. **Thứ tự bên trong cùng một cột không ảnh hưởng kết quả chấm:** Chỉ cần từ được đặt vào đúng cột (hoặc một trong các cột thay thế hợp lệ) là được tính đúng.
4. **Đa phương thức tương tác:** Hỗ trợ đồng thời kéo thả (Drag & Drop), chạm/bấm chọn rồi bấm cột để đặt (Click/Tap-to-place + nút `×` trả về Word Bank) và điều hướng bàn phím (a11y) mượt mà trên Desktop, Tablet và Mobile.

### 1.2 Mục tiêu sản phẩm

- **Đồng bộ 100% giáo trình lớp Giao tiếp & hệ thống Teacher OS:** Cho phép giáo viên và Admin số hóa nguyên bản các bài phân loại ngữ âm, từ vựng, ngữ pháp, đọc hiểu có hoặc không có audio đi kèm.
- **Tái sử dụng tối đa lõi hạ tầng sẵn có:** Tận dụng nguyên vẹn `questions[]`, `optionBank[]`, `gradeQuiz`, `questionsSnapshot`, `QuizAttemptStore`, `409 PROMPT_CONTENT_LOCKED`, `QuizNavigator`, `AutoSubmissionView` và cơ chế materialize/propagate Study Pack mà không tạo hệ thống bài tập tách rời.
- **Trải nghiệm học viên rõ ràng, không rò rỉ đáp án, không lỗi hiển thị:** Xáo trộn Word Bank tất định để tránh lộ đáp án theo thứ tự nhập, hiển thị tên cột thật (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`) ở màn kết quả/review thay cho chữ cái thô `A/B/C/D`, và giữ nguyên quy tắc ẩn Band/level IELTS cho lớp Giao tiếp (`classType === "communication"`).

### 1.3 Định hướng & Phản biện align với codebase hiện tại

Qua đối chiếu trực tiếp codebase tại `/data/projects/teacher-os-feat-drag-drop-classify` (`packages/api/src/contracts.ts`, `packages/api/src/lib/grade-quiz.ts`, `packages/api/src/library-contracts.ts`, `packages/ui/src/components/assignments/editor/assignment-presets.ts`, `packages/ui/src/components/quiz/quiz-paper.tsx`, `apps/web`, `apps/student`, `apps/admin`, `apps/server`), PO chốt các quyết định sản phẩm và **cảnh báo kiến trúc** cho giai đoạn UX Spec & Tech Spec như sau:

| Hạng mục | Quyết định sản phẩm & Phản biện align codebase |
| :--- | :--- |
| **Type ID & Nhãn hiển thị** | Dùng Type ID `classify` (8 ký tự ≤ giới hạn 20 ký tự của `assignmentPromptBaseSchema.type` & `assignmentQuestionSchema.type`).<br>- `QUIZ_TYPE_DISPLAY.classify` (`packages/api/src/contracts.ts`): `label: "Classify into columns"`, `instruction: "Drag and drop each word into the correct column."`.<br>- Nhãn tiếng Việt authoring trong `SKILLS` (`packages/ui/src/components/assignments/editor/assignment-presets.ts`): `"Phân loại theo cột"` (kèm mô tả hỗ trợ kéo thả trong `part.help` / `TYPE_HINTS`).<br>- `TYPE_HINTS.classify`: `"Nghe file âm thanh (nếu có), sau đó kéo thả hoặc chọn từng từ đặt vào đúng cột phân loại."`<br>- `answerKindByType.classify = "letter"` và `KIND.classify = "letter"` (đồng bộ test sync `#269` trong `assignment-presets.test.ts`). |
| **Phạm vi kỹ năng (Skills)** | **Hỗ trợ cả 4 kỹ năng trong `AUTO_GRADABLE_SKILLS`:**<br>- **Listening** (`s1`, `s2`, `s3`, `s4`): phục vụ bài nghe/ngữ âm có file MP3/R2 như `Track 1.1` (giữ nguyên rule `ready` bắt buộc audio của Listening để không phá contract hiện hành).<br>- **Vocabulary** (`v1`): phân loại từ vựng theo chủ đề, từ loại, sắc thái, âm vần (không cần audio).<br>- **Grammar** (`g1`): phân loại cấu trúc ngữ pháp, chia thì, danh từ đếm được/không đếm được, đuôi `-ed`/`-s` (không cần audio).<br>- **Reading** (`p1`, `p2`, `p3`): phân loại thông tin/đặc điểm từ bài đọc (đồng bộ tự nhiên với `LIBRARY_READING_TYPES` của Admin Library).<br>*Phản biện:* Mở đồng bộ cả 4 `AUTO_GRADABLE_SKILLS` giúp `ASSIGNMENT_PART_TYPES`, `ASSIGNMENT_OPTION_BANK_TYPES`, `LIBRARY_READING_TYPES`, `LIBRARY_LISTENING_TYPES`, `libraryExerciseAllowedTypes` và phần Writing gộp (`#574`) nhất quán hoàn toàn. Không mở cho `writing` thuần và `speaking` (kỹ năng chấm tay). |
| **Mô hình `1 từ = 1 question` (`questions[]`)** | Mỗi từ trong Word Bank là 1 phần tử trong `questions[]`: `stem` = từ/cụm từ, `answer` = mã vị trí cột (`"A".."H"`), `alts` = các cột thay thế hợp lệ phân tách bằng `ALT_SEPARATOR = " / "`, `explanation` = giải thích sau nộp. Giá trị trả lời học viên là `answers[q] = "A".."H"` hoặc `""` (còn ở Word Bank).<br>*Lợi ích:* Tái dùng nguyên vẹn `gradeQuiz` (`acceptedCandidates` + `normalize`), tự động bất biến thứ tự từ bên trong một cột, tương thích `PATCH /api/student/attempts/:attemptId/answers`, `localStorage` mirror, `questionsSnapshot`, và `QuizNavigator`. |
| **Cảnh báo kỹ thuật #1 — Nới ràng buộc bankable (QUAN TRỌNG)** | Hiện tại `assignmentPromptCreateSchema` (`contracts.ts` L1633–1644) và `optionBankIssue` (`composer-transitions.ts` L242–246) chặn `optionBank.length < bankQuestions.length` và chặn `bankQuestions.length > ASSIGNMENT_OPTION_BANK_MAX` (`8`). Với `classify`, số từ có thể lớn hơn số cột (ví dụ 10 từ → 4 cột, tối đa 40 từ → 2..8 cột). Do đó **bắt buộc** xếp `classify` vào nhóm tái sử dụng nhãn bank (`allowsBankReuse`) trên cả Teacher Composer, `assignmentPromptCreateSchema`, `library-contracts.ts` (`REUSABLE_READING_BANK_TYPES`, `REUSABLE_LISTENING_BANK_TYPES`) và `validateLibraryExercise` (`reusableTypes`). |
| **Cảnh báo kỹ thuật #2 — Lưu ví dụ mẫu theo cột tách khỏi `questions[]`** | Ví dụ mẫu (`place`, `hot`, `quick`, `up`) **tuyệt đối không** lưu thành phần tử trong `questions[]` (sẽ làm sai `totalCount`, `gradeQuiz`, `QuizNavigator`). Đồng thời không nhồi ký tự đặc biệt vào chuỗi tên cột trong `optionBank` (dễ xung đột hiển thị và `AttemptCompactList`).<br>*Đề xuất hướng align:* Bổ sung cấu trúc field optional riêng cho ví dụ mẫu theo vị trí cột (ví dụ `classifyExamples` / `columnExamples` cấp prompt & group, mảng theo index cột `0..optionBank.length - 1`), chỉ emit trên wire khi khác rỗng để tương thích ngược schema `.strict()`, được khóa bởi `409 PROMPT_CONTENT_LOCKED` và được sao chép/so sánh đầy đủ khi materialize/propagate Study Pack (`study-pack-clone.ts`, `admin-library.ts`). Kiến trúc cụ thể của cột DB / JSON wire do System Architect chốt trong `tech-spec.md`. |
| **Cảnh báo kỹ thuật #3 — Giải mã tên cột trên Summary & Compact List** | Hiện `apps/server/src/routes/student.ts` (L3893–3900), `apps/server/src/lib/quiz-review.ts` (L51–58) và `PreviewQuizSimulation` (L92–96) trả thẳng `key` và `answer` thô (`"A"`, `"B"`, `"C"`) cho `AttemptCompactList`. Với `classify`, chữ cái `A/B/C/D` vô nghĩa với học viên/giáo viên — **bắt buộc** resolve sang tên cột thực tế (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`) kèm thông tin từ tương ứng (`stem`) khi hiển thị trên `AttemptCompactList` ở cả Student Summary (`/learn/quizzes/attempt/$attemptId`), Teacher Auto-Review (`/grading/$attemptId`) và Preview Simulation. |
| **Cảnh báo kỹ thuật #4 — Cô lập trong đề trộn dạng** | Tại Teacher `PromptComposer` (chỉ có 1 `optionBank` cấp prompt, chưa có `groups[]`), không cho phép gán `classify` làm `question.type` lẻ trong một đề dạng khác (tránh xung đột `optionBank`), và trong đề `classify`, toàn bộ `questions[]` dùng chung bảng cột của đề. Đề nhiều dạng kết hợp `classify` với dạng khác (vd Reading Passage có Nhóm 1 `tfng` + Nhóm 2 `classify`) được hỗ trợ qua `groups[]` trong Admin Library (`PartForm` / `GroupCard`). |
| **Align Lớp Giao tiếp (`communication`)** | Trên cổng học viên và giáo viên, các đề `classify` giao cho lớp Giao tiếp (`classType === "communication"`) giữ nguyên rule `classTypeUsesBand`, `resolveStudentQuizLevel`, `sanitizeStudentDisplayTitle` và `estimateObjectiveIeltsBand`: ẩn nhãn level IELTS, ẩn Band IELTS ước tính trên `AttemptScoreCard` và `AutoSubmissionView`. |

### 1.4 Phạm vi Out-of-scope (v1)

- Không hỗ trợ kéo thả hình ảnh, biểu tượng đồ họa hoặc nút phát audio gắn trên từng chip từ trong Word Bank (v1 chỉ hỗ trợ văn bản text & IPA Unicode; audio dùng trình phát chung của Listening).
- Không hỗ trợ bảng phân loại 2 chiều (ma trận hàng × cột) hoặc cột lồng cột con.
- Không tích hợp TTS phát âm từng từ đơn lẻ khi chạm chip trong v1.
- Không áp dụng `classify` cho kỹ năng `writing` thuần (essay) hoặc `speaking` (nộp file nói), và không thay đổi luồng Placement Test (`/leads`).
- Không hỗ trợ cấu hình bật/tắt xáo trộn Word Bank thủ công trên form tạo đề trong v1 (mặc định luôn xáo trộn tất định lúc làm bài & chạy thử; bản xem trước tĩnh giữ thứ tự soạn để đối chiếu).

---

## Phần 2: Bảng Đối chiếu Sách giáo trình vs Teacher OS

Tham chiếu nguyên mẫu ảnh sách giáo trình `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` ([reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png)):

| STT | Thành phần trong ảnh sách giáo trình | Giá trị mẫu trong ảnh | Trường dữ liệu / Component tương ứng trên Teacher OS | Ghi chú align & Hành vi |
| :---: | :--- | :--- | :--- | :--- |
| 1 | Số mục & Tiêu đề bài học | `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` | `title` (`assignment_prompt`, `library_exercise`, `library_test_part`) → hiển thị ở `QuizRuntimeHeader`, `StudentPreviewPaper`, `QuizPaper` | Hỗ trợ đầy đủ IPA Unicode NFC. Không ép CSS `uppercase` làm biến dạng `/ɪ/`, `/ɒ/`, `/ʌ/`, `/eɪ/`. |
| 2 | Nhãn tệp âm thanh | `Track 1.1` | `audioName` + `audioKey`/`audioUrl` (`PromptComposer`, `ExerciseAudioPanel`, `AudioUploader`) → `<audio data-testid="quiz-audio-player">` trong `QuizPaper` | Áp dụng cho kỹ năng `listening`: giáo viên/admin upload MP3/R2; trình phát audio giữ ổn định không bị remount khi học viên kéo thả. |
| 3 | Nhãn hình thức & thời lượng lớp | `Whole class · 2 min` | `source` (nguồn bài / ghi chú ngữ cảnh sách, vd `"Track 1.1 · Whole class · 2 min"`); với bài tự luyện bấm giờ dùng `assignment_test.timeLimitSeconds` | Chỉ lưu làm thông tin tham khảo/nguồn đề (`source`), **không** ép đồng hồ đếm ngược 2 phút lên bài tập về nhà của học viên. |
| 4 | Biểu tượng `(i)` & Dòng hướng dẫn | `Listen to Track 1.1. Repeat each word and write it in the correct vowel column.` | `intro` (cấp prompt/exercise) hoặc `groups[].instruction` (cấp nhóm Admin Library); fallback `QUIZ_TYPE_DISPLAY.classify.instruction` khi để trống | Hiển thị ngay phía trên khối Word Bank & lưới cột thông qua `RichTextBody` / header nhóm `QuizPaper`. |
| 5 | Khung nét đứt bo góc chứa danh sách từ | `built · hundreds · long · say · under · space · rock · bridge · lunch · strange` | Tập hợp `questions[].stem` (`1..40` từ) render thành vùng **Word Bank** viền nét đứt bo góc chứa các chip từ kéo thả/chọn-đặt | Lúc làm bài (`take` & `PreviewQuizSimulation`), các chip trong Word Bank được xáo trộn tất định theo phiên làm bài; khi từ được đặt vào cột thì chip biến mất khỏi Word Bank (hoặc chuyển sang trạng thái đã dùng rõ ràng theo UX spec, đảm bảo không đặt trùng 1 từ vào 2 cột). |
| 6 | 4 cột có tiêu đề nền nổi bật | `/eɪ/` · `/ɒ/` · `/ɪ/` · `/ʌ/` | `optionBank[]` (`2..8` cột, mã vị trí `A..H`) → render thành lưới cột phân loại | Tiêu đề cột hiển thị nguyên văn Unicode IPA/text (không `uppercase`). `A..H` chỉ là mã nội bộ dùng lưu `answers` & chấm điểm, không lộ chữ cái ép buộc gây nhiễu trên mặt đề nếu không cần thiết. |
| 7 | Từ ví dụ mẫu gạch chân đầu mỗi cột | `place` (`/eɪ/`), `hot` (`/ɒ/`), `quick` (`/ɪ/`), `up` (`/ʌ/`) | Dữ liệu ví dụ mẫu theo cột (tuỳ chọn `0..3` ví dụ/cột, lưu tách khỏi `questions[]`) | Hiển thị cố định ngay đầu cột (kèm nhãn *"Ví dụ"* / kiểu hiển thị phân biệt rõ), không kéo thả, không có nút `×`, không tính vào `totalCount` hay điểm. |
| 8 | 3 dòng gạch ngang đồng đều trong mỗi cột | `________` × 3 ở cả 4 cột dù đáp án thật là `3-2-2-3` | Vùng thả (Drop Zone) của các cột trong `QuizPaper` | Mọi cột có kích thước/chiều cao tối thiểu đồng đều nhau, tự giãn theo số từ học viên thả vào; **tuyệt đối không** hiển thị số dòng/số chỗ trống cố định khớp số đáp án thật của từng cột. |
| 9 | Đáp án sách giáo viên & Ghi chú giải thích | `/eɪ/`: `say, space, strange`<br>`/ɒ/`: `long, rock`<br>`/ɪ/`: `built, bridge`<br>`/ʌ/`: `hundreds, under, lunch` | `questions[].answer` (`"A".."H"`), `questions[].alts` (đáp án nhiều cột hợp lệ), `questions[].explanation` (giải thích sau nộp), `transcript` (Listening) | `answer`/`alts`/`explanation`/`transcript` bị ẩn hoàn toàn ở `GET /quiz` và chỉ lộ ở màn review sau khi nộp (`detail`, `summary`, `AutoSubmissionView`). |

---

## Phần 3: Giới hạn Nghiệp vụ & Quy tắc Chuẩn hóa Dữ liệu

| Thông số | Giới hạn khi `draft` | Giới hạn khi `ready` | Quy tắc chuẩn hóa & Kiểm tra hợp lệ |
| :--- | :---: | :---: | :--- |
| **Số cột phân loại** | `0..8` cột | `2..8` cột | Mã cột nội bộ theo vị trí `A..H` (tối đa 8 cột khớp `ASSIGNMENT_OPTION_BANK_MAX = 8` và giới hạn chiều rộng lưới trên desktop/tablet). |
| **Tiêu đề mỗi cột** | `1..80` ký tự (nếu có dòng) | `1..80` ký tự, **không trùng** | Chuẩn hóa Unicode NFC, trim khoảng trắng đầu/cuối, gộp khoảng trắng thừa. Từ chối 2 cột có tiêu đề trùng nhau không phân biệt hoa/thường sau chuẩn hóa khi `ready` (tránh học viên không phân biệt được 2 cột giống hệt nhau). |
| **Số ví dụ mẫu mỗi cột** | `0..3` ví dụ/cột | `0..3` ví dụ/cột | Hoàn toàn tuỳ chọn (`0` = cột không có ví dụ mẫu). Cột không thể có nhiều hơn `3` ví dụ mẫu để giữ giao diện cột gọn trên mobile. |
| **Độ dài mỗi ví dụ mẫu** | `1..80` ký tự | `1..80` ký tự | Chuẩn hóa Unicode NFC + trim; không chấp nhận chuỗi rỗng/toàn khoảng trắng nếu đã tạo dòng ví dụ. |
| **Số từ cần phân loại (`questions`)** | `0..40` từ *(theo rule skill của schema)* | `1..40` từ | Giới hạn tối đa `40` khớp `QUESTION_MAX_COUNT` & `assignmentPromptBaseSchema.questions.max(40)`. **Không** yêu cầu số từ phải chia hết cho số cột hoặc `>=` số cột; cho phép một cột có `0` đáp án đúng (cột nhiễu) hoặc tất cả từ dồn vào một cột. |
| **Độ dài mỗi từ/cụm từ (`stem`)** | `0..120` ký tự | `1..120` ký tự | Chuẩn hóa Unicode NFC + trim; bắt buộc khác rỗng khi `ready`. Phục vụ cả từ đơn (`built`) lẫn cụm từ/câu ngắn (`get up early`, `have been waiting`). |
| **Đáp án chính (`answer`)** | Rỗng hoặc thuộc tập nhãn cột | Thuộc tập nhãn cột đang có (`A`..nhãn cuối) | Bắt buộc gán cho `100%` từ trước khi lưu `ready`. |
| **Đáp án thay thế (`alts`)** | Tối đa `500` ký tự | Thuộc tập nhãn cột đang có, phân tách `" / "` | Hỗ trợ trường hợp một từ hợp lệ ở nhiều cột (ví dụ âm đọc đa dạng hoặc từ loại vừa là danh từ vừa là động từ). Không trùng `answer`, không trùng lặp trong danh sách `alts`. |
| **Giải thích từng từ (`explanation`)** | Rich text `<= 2000` ký tự plain text (`<= 5000` raw) | Rich text `<= 2000` ký tự plain text (`<= 5000` raw) | Tuỳ chọn; chỉ hiện cho học viên sau khi nộp bài. |
| **Hỗ trợ IPA Unicode & Hiển thị** | Đầy đủ UTF-8 / NFC | Đầy đủ UTF-8 / NFC | Bảo toàn nguyên vẹn ký tự IPA (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`, `/æ/`, `/ə/`, `/ɜː/`, `/ɔː/`, `/uː/`, `/ɑː/`, `/θ/`, `/ð/`, `/ʃ/`, `/ʒ/`, `/tʃ/`, `/dʒ/`, `/ŋ/`, `ˈ`, `ˌ`) và dấu tiếng Việt. Cấm `text-transform: uppercase` trên tiêu đề cột, ví dụ mẫu và chip từ; render bằng JSX text node chống XSS. |

---

## Phần 4: Phân rã Stories & Acceptance Criteria (Chuẩn EARS)

### Story 1 (Nhóm a) — Giáo viên tạo, chỉnh sửa, xem trước & chạy thử đề `classify`

> **Là** giáo viên lớp Giao tiếp / IELTS, **tôi muốn** soạn bài tập kéo thả phân loại theo cột (bao gồm cột phân loại có ký tự IPA, ví dụ mẫu tuỳ chọn mỗi cột, danh sách từ cần kéo thả, file nghe nếu là Listening, giải thích đáp án) và xem trước / chạy thử như học viên thật, **để** chuẩn bị bài tập khớp 100% với giáo trình trên lớp trước khi giao cho học viên.

#### Acceptance Criteria (Story 1)

- **`AC-1` (Khai báo dạng bài `classify` đúng kỹ năng trong Teacher Composer):**
  **Khi** giáo viên tạo hoặc sửa đề trong `PromptComposer` (`/assignments/new` hoặc `/assignments/new?promptId=...`), **hệ thống phải** hiển thị lựa chọn dạng bài `"Phân loại theo cột"` (`type = "classify"`) trên toàn bộ các phần thi của 4 kỹ năng tự chấm: **Listening** (`s1`, `s2`, `s3`, `s4`), **Vocabulary** (`v1`), **Grammar** (`g1`) và **Reading** (`p1`, `p2`, `p3`); đồng thời **không** hiển thị `classify` trên `Writing` hoặc `Speaking`, và vẫn cho phép sử dụng tuỳ chọn **"Thêm phần Writing"** (`#574`) trên đề `classify` như các đề tự chấm khác.
- **`AC-2` (Thiết lập các cột phân loại & hỗ trợ Unicode IPA):**
  **Khi** đề đang ở dạng `classify`, **hệ thống phải** cung cấp trình soạn thảo danh sách cột phân loại (`2..8` cột khi `ready`), hiển thị nhãn vị trí nội bộ (`A..H`) gắn với tiêu đề cột do giáo viên nhập, hỗ trợ nhập đầy đủ ký tự phiên âm IPA Unicode (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`, `ˈ`, `ˌ`) và tiếng Việt mà **không** tự động chuyển thành chữ in hoa, đồng thời cho phép thêm hoặc xoá cột trong phạm vi giới hạn.
- **`AC-3` (Quản lý ví dụ mẫu tuỳ chọn theo từng cột):**
  **Khi** soạn từng cột phân loại, **hệ thống phải** cho phép giáo viên thêm từ `0` đến `3` ví dụ mẫu riêng cho cột đó (mỗi ví dụ `1..80` ký tự, hoàn toàn tuỳ chọn — cột không có ví dụ vẫn hợp lệ); **nếu** giáo viên nhập một từ cần phân loại trong danh sách câu hỏi trùng nguyên văn (không phân biệt hoa/thường sau chuẩn hóa) với một ví dụ mẫu đang có của cột bất kỳ, **hệ thống phải** hiển thị cảnh báo mềm (warning không chặn lưu) để giáo viên kiểm tra tránh nhầm lẫn.
- **`AC-4` (Quản lý danh sách từ cần kéo thả, đáp án theo tên cột & giải thích):**
  **Khi** giáo viên thêm hoặc chỉnh sửa các từ cần phân loại (`1..40` từ, mỗi từ `1..120` ký tự), **hệ thống phải**:
  1. Cho phép chọn đáp án chính của từng từ bằng **tên cột trực quan** (hiển thị tên cột như `/eɪ/` kèm ký hiệu vị trí, không buộc giáo viên tự nhớ chữ cái `A/B/C`).
  2. Cho phép chọn tuỳ chọn **cột thay thế hợp lệ (`alts`)** cho các từ có thể xếp vào nhiều hơn một cột (lưu chuẩn `ALT_SEPARATOR = " / "`).
  3. Hỗ trợ nhập **Giải thích đáp án (`explanation`)** rich text cho từng từ (hiển thị sau khi nộp bài) và hỗ trợ nhập hàng loạt danh sách từ/đáp án nhanh nếu giáo viên có sẵn từ giáo trình.
  4. Hiển thị cảnh báo mềm nếu phát hiện hai từ cần phân loại có nội dung `stem` trùng nhau hoàn toàn sau chuẩn hóa.
- **`AC-5` (Bảo toàn tham chiếu đáp án khi xoá cột phân loại):**
  **Khi** giáo viên xoá một cột phân loại tại vị trí `k`, **hệ thống phải**:
  1. Hiển thị cảnh báo/xác nhận rõ số lượng từ đang có đáp án chính hoặc đáp án thay thế trỏ tới cột đó nếu cột đang được tham chiếu (`>= 1` từ).
  2. Reset đáp án chính (`answer = ""`) đối với mọi từ đang chọn cột `k`, gỡ bỏ mã cột `k` khỏi `alts` của mọi từ, và **dịch lùi chính xác 1 bậc** tất cả mã vị trí `> k` trong cả `answer` lẫn `alts` của các từ còn lại (ví dụ xoá cột `B` thì `C → B`, `D → C`) để đáp án các cột sau không bị lệch sai sang cột khác.
- **`AC-6` (Validation `draft` vs `ready` đồng bộ Client & Server):**
  **Hệ thống phải** đồng bộ hoàn toàn điều kiện kiểm tra giữa UI (`missingRequirementsFor`, `optionBankIssue`, `composer-transitions.ts`) và API (`assignmentPromptCreateSchema`, `assignmentPromptUpdateSchema`):
  - Ở trạng thái **`draft`**: cho phép lưu khi chưa đủ `2` cột, chưa gán hết đáp án, hoặc chưa đính file audio (Listening); chỉ chặn các lỗi vượt trần dữ liệu (`> 8` cột, `> 3` ví dụ/cột, `> 40` từ, chuỗi vượt giới hạn ký tự, tiêu đề đề rỗng).
  - Ở trạng thái **`ready`**: bắt buộc có tiêu đề đề, từ `2..8` cột không rỗng và không trùng tên cột sau chuẩn hóa, từ `1..40` từ đều có `stem` không rỗng (`1..120` ký tự), `100%` từ có `answer` thuộc tập cột đang có, mọi giá trị `alts` (nếu có) thuộc tập cột đang có và không trùng `answer`; riêng `listening` bắt buộc có audio thật và `reading` bắt buộc có `passage`; **cho phép** tồn tại cột có `0` từ đáp án đúng và **cho phép** số lượng từ lớn hơn số lượng cột (tối đa `40` từ).
- **`AC-7` (Cảnh báo mất dữ liệu khi đổi kỹ năng / phần thi / dạng bài):**
  **Khi** giáo viên đã nhập nội dung `classify` (cột phân loại, ví dụ mẫu, từ cần phân loại hoặc giải thích) và bấm chuyển sang kỹ năng, phần thi hoặc dạng bài khác, **hệ thống phải** nhận diện qua `structuralChangeLosesContent` để bật hộp thoại xác nhận `ConfirmDialog` trước khi xoá nội dung hiện tại; **khi** giáo viên xác nhận chuyển phần thi/dạng bài trong cùng kỹ năng `listening`, **hệ thống phải** giữ nguyên file nghe (`audioFileId`, `audioName`, `hasSavedAudio`) và `transcript` theo quy tắc hiện hành.
- **`AC-8` (Cô lập dạng bài trộn trong Teacher Composer):**
  **Trong khi** giáo viên soạn đề ở dạng khác (như `tfng`, `mcq`, `gap`), danh sách chọn dạng riêng từng câu (`question.type`) trong `AnswerKeyGrid` **không** cho phép chọn `classify` để tránh xung đột `optionBank` cấp prompt; **trong khi** soạn đề `classify`, toàn bộ câu hỏi trong đề sử dụng thống nhất bộ cột của đề.
- **`AC-9` (Autosave nháp trình duyệt & Phục hồi đầy đủ cấu trúc `classify`):**
  **Trong khi** giáo viên đang soạn đề `classify` mới tại `/assignments/new`, **hệ thống phải** tự động lưu đầy đủ cột phân loại, ví dụ mẫu từng cột và danh sách từ/đáp án vào `assignment-draft-store.ts` (và khi chuyển qua `/assignments/preview`), để khi tải lại trang hoặc bấm quay lại chỉnh sửa, mọi dữ liệu `classify` được khôi phục nguyên vẹn không bị mất ví dụ mẫu.
- **`AC-10` (Xem trước tĩnh sát giao diện học viên — `StudentPreviewPaper` & `PromptPreviewPanel`):**
  **Khi** giáo viên xem bản xem trước đề `classify` ở cột bên phải `/assignments/new`, ở `/assignments/preview` (tab Đề bài) hoặc ở drawer/panel danh sách `/assignments`, **hệ thống phải** hiển thị bố cục gồm tiêu đề, trình phát audio (nếu Listening) hoặc đoạn đọc (nếu Reading), hướng dẫn đề, khung Word Bank viền nét đứt chứa các chip từ, và lưới cột phân loại có tiêu đề nổi bật + ví dụ mẫu cố định + vùng thả đồng đều, **không** hiển thị đáp án đúng hay số lượng đáp án mỗi cột.
- **`AC-11` (Chạy thử & Soi bài mô phỏng — `PreviewQuizSimulation`):**
  **Khi** giáo viên mở tab **"Làm thử & Soi bài"** trên `/assignments/preview` (hoặc chế độ chạy thử tương ứng) cho đề `classify`, **hệ thống phải** chạy `buildQuizSim` dựng mô phỏng hoàn chỉnh không lưu DB: Word Bank xáo trộn tất định theo `simKey`, giáo viên thao tác kéo thả / chọn-đặt đầy đủ như học viên, bấm **"Nộp bài"** để chấm client-side qua `gradeQuiz`, xem `AttemptScoreCard`, `AttemptCompactList` (hiển thị tên cột thay chữ cái thô), lưới cột chế độ review kèm giải thích + transcript, và bấm **"Làm lại"** để đưa toàn bộ từ về Word Bank.
- **`AC-12` (Khóa sửa nội dung khi đã có học viên làm bài — `409 PROMPT_CONTENT_LOCKED`):**
  **Khi** đề `classify` đã có ít nhất 1 `quiz_attempt` (kể cả `in_progress`), **hệ thống phải** trả về `409 PROMPT_CONTENT_LOCKED` nếu request `PATCH /api/assignments/prompts/:id` cố thay đổi cột phân loại, ví dụ mẫu của cột, danh sách từ, đáp án hoặc dạng bài; đồng thời cho phép giáo viên cập nhật metadata (`title`, `band`, `source`, `status`) thành công mà không kích hoạt lỗi 409 giả do sai lệch field-diff baseline của ví dụ mẫu.

---

### Story 2 (Nhóm b) — Học viên làm bài `classify` (Kéo thả, Chọn-đặt, A11y & Autosave)

> **Là** học viên (trên máy tính, máy tính bảng hoặc điện thoại), **tôi muốn** nghe audio hoặc đọc ngữ cảnh rồi dễ dàng kéo thả hoặc chạm chọn các từ trong Word Bank vào đúng cột phân loại, đổi cột hoặc trả về bất cứ lúc nào mà không sợ mất bài khi tải lại trang, **để** hoàn thành bài tập một cách tự nhiên như đang làm trực tiếp trên sách.

#### Acceptance Criteria (Story 2)

- **`AC-13` (Tải đề sạch & Không rò rỉ đáp án/transcript):**
  **Khi** học viên mở bài tập được giao (`/learn/quizzes/$assignmentId`) hoặc đề tự luyện (`/learn/quizzes/practice/$testId`) có dạng `classify`, payload từ server (`GET /api/student/assignments/:assignmentId/quiz` hoặc route practice) **phải** bao gồm danh sách cột, ví dụ mẫu các cột và danh sách từ `questions[].stem` theo snapshot (nếu đã start), và **tuyệt đối không** trả về `answer`, `alts`, `explanation`, `note` hay `transcript`.
- **`AC-14` (Bố cục giao diện align sách giáo trình trên `QuizPaper`):**
  **Khi** render bài `classify` ở chế độ làm bài (`mode="take"`), `QuizPaper` **phải** hiển thị theo thứ tự rõ ràng:
  1. Trình phát audio (`<audio data-testid="quiz-audio-player">`) nếu là kỹ năng `listening` (giữ ổn định instance audio, không ngắt/tải lại khi học viên kéo thả từ) hoặc đoạn đọc/ngữ cảnh (`passage`) nếu có.
  2. Dòng hướng dẫn đề (`intro` / `instruction` của nhóm, hoặc fallback `QUIZ_TYPE_DISPLAY.classify.instruction`).
  3. Khung **Word Bank** có viền nét đứt bo góc chứa các chip từ chưa được phân loại (tự ẩn thông báo nhẹ nhàng khi toàn bộ từ đã được đặt hết vào các cột nhưng vẫn giữ là vùng thả nhận lại từ).
  4. Lưới **các cột phân loại** đáp ứng đa màn hình (Desktop: tối đa 4 cột/hàng; Tablet: 2–3 cột/hàng; Mobile: 1–2 cột/hàng dễ đọc), mỗi cột có phần đầu tiêu đề nổi bật giữ nguyên chữ/IPA Unicode và danh sách **ví dụ mẫu cố định** (nếu cột có cấu hình, có nhãn *"Ví dụ"* hoặc định dạng phân biệt rõ, không kéo thả và không có nút gỡ).
- **`AC-15` (Chống spoil số lượng đáp án từng cột):**
  **Trong mọi trạng thái làm bài**, **hệ thống phải** hiển thị vùng thả của tất cả các cột với kích thước tối thiểu đồng đều nhau, **không** hiển thị số ô trống cố định hay chỉ số kiểu `(.../3 từ)` làm lộ số đáp án đúng của từng cột, và **không** khóa số lượng từ tối đa có thể thả vào một cột (cho phép học viên thả từ `0` đến toàn bộ `N` từ vào cùng một cột).
- **`AC-16` (Xáo trộn thứ tự Word Bank tất định):**
  **Khi** hiển thị các chip từ trong Word Bank ở màn hình làm bài (`take` và mô phỏng chạy thử), **hệ thống phải** xáo trộn thứ tự các từ một cách **tất định** theo hạt giống phiên làm bài (`attemptId` khi đã start, hoặc `assignmentId`/`testId`/`simKey` trước khi start) để không lộ đáp án khi giáo viên nhập từ theo từng nhóm cột, đồng thời giữ thứ tự chip ổn định suốt quá trình làm bài và sau khi F5 tải lại trang.
- **`AC-17` (Tương tác Kéo thả — Drag & Drop 3 chiều):**
  **Trong khi** làm bài trên thiết bị hỗ trợ con trỏ/kéo thả, học viên **phải** thực hiện được cả 3 thao tác kéo thả:
  1. Kéo một chip từ từ **Word Bank** thả vào bất kỳ cột phân loại nào.
  2. Kéo một chip từ đã đặt từ **cột này** thả sang **cột khác**.
  3. Kéo một chip từ đã đặt từ **cột** thả ngược về vùng **Word Bank**.
  Trong lúc kéo, hệ thống phải hiển thị phản hồi trực quan rõ ràng trên chip đang kéo và highlight viền/nền vùng thả mục tiêu đang đi qua; không bao giờ tạo ra bản sao trùng của cùng một chip ở hai nơi.
- **`AC-18` (Tương tác Chạm/Bấm Chọn-Đặt — Click/Tap-to-place & Nút `×`):**
  **Trong khi** làm bài trên cả Desktop, Tablet lẫn Mobile (màn hình cảm ứng), **hệ thống phải** hỗ trợ đầy đủ thao tác chạm/bấm không cần kéo:
  1. Bấm/chạm vào một chip từ (trong Word Bank hoặc đã nằm trong cột) sẽ đánh dấu chip đó ở trạng thái **đang chọn** (viền/màu nổi bật rõ ràng) và kích hoạt gợi ý trực quan các cột đích có thể đặt.
  2. Khi có một chip đang chọn, bấm/chạm vào bất kỳ cột phân loại nào sẽ chuyển ngay chip đó vào cột vừa chạm và tự động bỏ chọn; bấm/chạm vào vùng Word Bank (nếu chip đang nằm trong cột) sẽ trả chip về Word Bank.
  3. Bấm/chạm lại chính chip đang chọn hoặc nhấn phím `Escape` sẽ hủy trạng thái đang chọn.
  4. Mỗi chip từ đang nằm trong cột phải có nút **`×`** riêng biệt (`aria-label` rõ ràng như *"Trả từ 'built' về danh sách từ"*, vùng chạm tối thiểu thân thiện cảm ứng) để trả nhanh từ đó về Word Bank chỉ bằng một chạm mà không cần giữ kéo.
- **`AC-19` (Hỗ trợ Bàn phím & Trợ năng A11y):**
  **Hệ thống phải** đảm bảo toàn bộ bài `classify` thao tác được hoàn toàn bằng bàn phím và trình đọc màn hình:
  1. Người dùng dùng `Tab` / `Shift+Tab` để di chuyển qua từng chip từ và từng cột phân loại (không có bẫy focus).
  2. Nhấn `Enter` hoặc `Space` trên một chip từ để chọn chip đó; nhấn `Enter` hoặc `Space` khi focus vào một cột để đặt chip đang chọn vào cột đó; nhấn `Escape` để huỷ chọn; nhấn `Backspace` hoặc `Delete` (hoặc kích hoạt nút `×`) trên chip đã đặt để trả về Word Bank.
  3. Phát thông báo ngắn gọn qua vùng `aria-live="polite"` sau mỗi hành động chuyển đổi vị trí từ (ví dụ: *"Đã đặt từ 'built' vào cột /ɪ/"* hoặc *"Đã trả từ 'built' về danh sách từ"*).
- **`AC-20` (Autosave tức thì & Khôi phục nguyên vẹn sau tải lại trang):**
  **Ngay khi** học viên đặt một từ `q` vào cột (gửi `value = "A".."H"`), chuyển cột (gửi mã cột mới), hoặc trả từ về Word Bank (gửi `value = ""`), **hệ thống phải** cập nhật ngay `QuizAttemptStore` (lưu localStorage mirror và gọi `PATCH /api/student/attempts/:attemptId/answers`), đảm bảo thao tác nhanh liên tiếp trên cùng một từ hoặc nhiều từ khác nhau luôn giữ trạng thái cuối cùng chính xác; **khi** học viên F5 tải lại trang hoặc quay lại từ hộp thoại `QuizResumeDialog`, toàn bộ các từ đã đặt phải nằm lại đúng cột tương ứng và các từ chưa đặt nằm trong Word Bank.
- **`AC-21` (Đồng bộ `QuizNavigator` & Nhảy vị trí từng từ):**
  **Trong khi** làm bài, thanh `QuizNavigator` **phải** hiển thị số lượng đã trả lời chính xác bằng số từ đang nằm trong các cột (`Đã trả lời X/N câu`, không đếm ví dụ mẫu); từng nút số `1..N` đổi sang trạng thái "đã trả lời" ngay khi từ tương ứng được đặt vào cột và quay lại "chưa trả lời" khi trả về Word Bank; **khi** học viên bấm vào nút số câu `i` trên `QuizNavigator`, trang tự động cuộn mượt tới đúng vị trí chip từ `i` (dù đang ở Word Bank hay nằm trong cột nào) và tạo hiệu ứng nhấn mạnh/focus lên chip đó.
- **`AC-22` (Xác nhận Nộp bài & Xử lý nộp thiếu từ):**
  **Khi** học viên bấm **"Nộp bài"**, **nếu** còn ít nhất 1 từ đang nằm ở Word Bank (`unansweredCount > 0`), **hệ thống phải** mở `QuizSubmitGuardDialog` cảnh báo rõ số từ chưa phân loại (`Bạn còn X câu hỏi chưa làm…`) và vẫn cho phép bấm xác nhận nộp; **nếu** toàn bộ `N` từ đã được phân loại, **hệ thống phải** hiển thị hộp thoại xác nhận nộp bình thường và xử lý chống double-submit idempotent.

---

### Story 3 (Nhóm c) — Chấm điểm tự động, Xem lại bài (Học viên) & Xem bài làm (Giáo viên)

> **Là** học viên sau khi nộp bài (hoặc giáo viên xem lại bài làm tự chấm của học viên), **tôi muốn** biết chính xác điểm tổng, từ nào xếp đúng cột, từ nào xếp sai cột và đáp án đúng là cột nào kèm giải thích chi tiết bằng tên cột dễ hiểu, **để** tự rút kinh nghiệm hoặc đánh giá chính xác lỗi phát âm/kiến thức của học viên.

#### Acceptance Criteria (Story 3)

- **`AC-23` (Chấm điểm tự động trên Snapshot bất biến — `gradeQuiz`):**
  **Khi** học viên nộp bài (`POST /api/student/attempts/:attemptId/submit`), server **phải** chấm độc lập từng từ `q` trên `questionsSnapshot` đã đóng băng lúc `start`:
  1. Từ để trống / còn trong Word Bank (`value.trim() === ""`) → `skipped`.
  2. Từ đặt vào cột có mã trùng với `question.answer` hoặc một trong các mã cột thay thế `question.alts` (phân tách `ALT_SEPARATOR = " / "`) → `correct`.
  3. Từ đặt vào cột khác → `wrong`.
  4. **Thứ tự sắp xếp các từ bên trong cùng một cột tuyệt đối không ảnh hưởng kết quả chấm.**
  5. Các ví dụ mẫu của cột tuyệt đối không được tính vào `totalCount`, `correctCount`, `wrongCount`, hay `skippedCount`.
- **`AC-24` (Hiển thị tên cột thật thay chữ cái thô trên Kết quả tóm tắt & `AttemptCompactList`):**
  **Khi** hiển thị trang Kết quả tóm tắt (`/learn/quizzes/attempt/$attemptId`) cho bài `classify`, **hệ thống phải**:
  1. Hiển thị `AttemptScoreCard` với tổng điểm `correctCount/totalCount`, ẩn Band IELTS ước tính nếu là lớp Giao tiếp (`classType === "communication"`).
  2. Trong `AttemptCompactList`, **tuyệt đối không** hiển thị chữ cái thô `A`, `B`, `C`, `D` làm kết quả; thay vào đó, mỗi dòng phải hiển thị **từ cần phân loại (`stem`)**, **tên cột học viên đã chọn** (ví dụ `/ɒ/`, hoặc `"—"` nếu bỏ qua), và **tên cột đáp án đúng** (liệt kê tất cả cột hợp lệ nếu có `alts`, ví dụ `/eɪ/` hoặc `/iː/ / /aɪ/`).
- **`AC-25` (Trang Chi tiết bài làm Học viên ở chế độ chỉ đọc — `mode="review"`):**
  **Khi** học viên mở `/learn/quizzes/attempt/$attemptId/detail`, **hệ thống phải** khóa hoàn toàn thao tác kéo thả, chọn-đặt và gỡ từ (`disabled`/chỉ đọc), đồng thời hiển thị đầy đủ trạng thái đúng/sai/bỏ qua trực quan trên giao diện cột (kết hợp cả màu sắc và icon/nhãn văn bản để đảm bảo a11y):
  1. **Từ đúng (`correct`):** hiển thị trong cột học viên đã đặt với màu xanh (`verdict-correct`) + icon ✓.
  2. **Từ sai (`wrong`):** hiển thị trong cột học viên đã đặt sai với màu đỏ (`verdict-wrong`) + gạch ngang + icon ✗, kèm nhãn chỉ rõ cột đáp án đúng ngay trên/cạnh chip (ví dụ `→ /ʌ/`).
  3. **Từ bỏ qua (`skipped`):** hiển thị tập trung tại vùng *"Chưa phân loại"* với màu trung tính + icon –, kèm nhãn cột đáp án đúng tương ứng (ví dụ `Đáp án: /eɪ/`).
  4. Ví dụ mẫu vẫn hiển thị ở đầu mỗi cột với nhãn *"Ví dụ"* phân biệt rõ với các từ được chấm điểm.
- **`AC-26` (Giải thích đáp án từng từ & Mở khóa Transcript bài nghe):**
  **Khi** xem trang chi tiết `/learn/quizzes/attempt/$attemptId/detail`, **hệ thống phải** hiển thị khối giải thích (`QuizExplanationDisclosure`) cho từng từ có `explanation` (do giáo viên soạn hoặc do hệ thống tạo) và cho phép đóng/mở chi tiết theo từng từ (bao gồm hiển thị giải thích cho cả từ làm đúng, làm sai lẫn bỏ qua); **nếu** bài thuộc kỹ năng `listening` và có `transcript`, **hệ thống phải** mở khóa khối `Transcript bài nghe` cùng trình phát audio để học viên nghe và đọc đối chiếu.
- **`AC-27` (Đồng bộ `QuizNavigator` ở chế độ xem lại):**
  **Trong khi** ở màn chi tiết `mode="review"`, `QuizNavigator` **phải** tô màu và gắn icon verdict (`correct`/`wrong`/`skipped`) cho từng nút số `1..N`, và khi bấm vào nút số `i`, trang phải cuộn tới + làm nổi bật đúng chip từ `i` trên bảng cột (hoặc mục giải thích tương ứng).
- **`AC-28` (Giáo viên xem bài làm tự chấm của học viên — `/grading/$attemptId`):**
  **Khi** giáo viên / trợ giảng mở một bài nộp `classify` trên `/grading/$attemptId` (`GET /api/grading/:attemptId?v=2` trả `kind: "auto"` → `AutoSubmissionView`), **hệ thống phải** render đầy đủ chế độ chỉ đọc (không hiện `GradeForm`): gồm `AttemptScoreCard` (ẩn Band IELTS nếu `classType === "communication"`), `AttemptCompactList` đã phân giải tên cột + từ thay vì chữ cái thô `A/B/C`, `QuizPaper mode="review"` với bảng cột + trạng thái đúng/sai/bỏ qua từng từ + giải thích + audio/transcript, sử dụng nhãn `"Học viên trả lời"` / `"Học viên chọn"` thống nhất `#978`.
- **`AC-29` (Gate bảo mật 409 `in_progress` & Chống IDOR):**
  **Trong mọi trường hợp** attempt chưa nộp (`status === "in_progress"`), các endpoint summary/detail (`GET /api/student/attempts/:attemptId`, `GET .../detail`) **phải** trả về `409` để không lộ đáp án hay giải thích sớm; học viên/nhân sự ngoài tổ chức hoặc không có quyền truy cập phải nhận `404`/`401`/`403` theo đúng chính sách RBAC hiện hành.

---

### Story 4 (Nhóm d) — Admin Self-Study Plan & Thư viện đề

> **Là** Admin quản lý nội dung học liệu hệ thống, **tôi muốn** tạo, chỉnh sửa, xem trước và đưa dạng bài `classify` vào Kho bài tập tự học (`library_exercise`), Thư viện đề thi (`library_test_part`) và Self-Study Plan (`study_pack`), **để** các lớp Giao tiếp và IELTS có thể nhận bài tập phân loại chuẩn hóa và tự động đồng bộ khi cập nhật.

#### Acceptance Criteria (Story 4)

- **`AC-30` (Quản trị bài tập tự học `classify` trên `LibraryExerciseEditor`):**
  **Khi** Admin tạo hoặc chỉnh sửa bài tập trong `LibraryExerciseEditor` (`apps/admin`), `libraryExerciseAllowedTypes` **phải** cho phép dạng `classify` trên cả 4 kỹ năng (`listening`, `vocabulary`, `grammar`, `reading`); editor phải hiển thị đầy đủ phần soạn cột phân loại (2–8 cột), ví dụ mẫu mỗi cột (0–3), danh sách từ (1–40), đáp án chính/thay thế, giải thích và audio R2 / `audioUrl` (Listening); quy tắc lưu `draft` / `ready` phải khớp 100% với `libraryExerciseCreateSchema` và `libraryExerciseUpdateSchema` (cho phép nhiều từ chung 1 cột & cột có `0` đáp án).
- **`AC-31` (Quản trị `classify` trong Đề thi Thư viện & Nhóm câu — `PartForm`, `GroupCard`):**
  **Khi** Admin soạn hoặc chỉnh sửa phần thi trong `PartForm` / `GroupCard`, **hệ thống phải** hỗ trợ `classify` trong `LIBRARY_READING_TYPES`, `LIBRARY_LISTENING_TYPES`, `LIBRARY_OPTION_BANK_TYPES`, `REUSABLE_READING_BANK_TYPES` và `REUSABLE_LISTENING_BANK_TYPES`:
  1. Cho phép một part thuần `classify` hoặc một `GroupCard` dạng `classify` nằm cùng các nhóm dạng bài khác trong cùng một part (ví dụ Nhóm 1 `mcq` + Nhóm 2 `classify`).
  2. Mỗi `GroupCard` dạng `classify` sở hữu `optionBank` (tên cột), danh sách ví dụ mẫu cột, `instruction` và dải câu `startIndex..startIndex+count` độc lập, **không** bị lẫn sang các nhóm khác và **không** bị rule `optionBank.length < bankQuestions.length` chặn.
  3. Tại tab **"Thiết lập"** của `GroupCard` dạng `classify`, vô hiệu hóa hoặc ẩn tuỳ chọn không phù hợp như `answersInline` ("Ô trả lời nằm trong hướng dẫn — chỉ dùng cho dạng điền từ").
- **`AC-32` (Xem trước trên Admin — `TestPreviewOverlay`):**
  **Khi** Admin bấm **"Xem trước"** đề thư viện có part hoặc nhóm `classify`, `TestPreviewOverlay` (`test-preview-model.ts` + `libraryPartToQuizView`) **phải** render giao diện cột + Word Bank tương tác của `classify` giống màn làm bài học viên, và bảo đảm model preview không mang `answer`/`alts`/`explanation`/`transcript` qua ranh giới props (RT6).
- **`AC-33` (Materialize & Propagate Self-Study Plan sang lớp học):**
  **Khi** giáo viên gán một Self-Study Plan có bài tập `library_exercise` dạng `classify` vào lớp học (`study-pack-clone.ts`), **hệ thống phải** materialize nguyên vẹn `type = "classify"`, `optionBank` (các cột), ví dụ mẫu của các cột, `questions`, `explanation` và audio sang `assignment_prompt` của tổ chức; **khi** Admin chỉnh sửa nội dung bài tập `classify` gốc (thêm/sửa/xoá cột, ví dụ mẫu, từ hoặc đáp án), luồng propagate (`apps/server/src/routes/admin-library.ts`) **phải** kiểm tra diff đầy đủ cả ví dụ mẫu cột và chỉ đồng bộ sang các `assignment_prompt` chưa có `quiz_attempt`, giữ nguyên bản cũ (`@superseded`) cho các lớp đã có học viên làm bài.
- **`AC-34` (Xem & Chạy thử bài `classify` trong Study Pack phía Giáo viên):**
  **Khi** giáo viên mở chi tiết một mục bài tập `classify` trong Study Pack (`StudyPackItemViewer`), **hệ thống phải** cho phép xem cấu trúc cột/ví dụ/Word Bank và chạy thử mô phỏng kéo thả/chọn-đặt, xem kết quả hiển thị tên cột thật đồng nhất với `PreviewQuizSimulation`.
- **`AC-35` (Tương thích ngược Wire Contract cho dữ liệu hiện hữu):**
  **Khi** phát hành tính năng `classify`, mọi field mới (như ví dụ mẫu theo cột) **phải** là optional trên schema wire đọc/viết và chỉ phát khi khác rỗng, bảo đảm toàn bộ đề bài, bài tự luyện, và lượt làm bài cũ không bị lỗi validation `.strict()` khi rolling deploy.

---

## Phần 5: Tổng hợp Edge Cases (`EC-01` .. `EC-18`)

| Mã | Tình huống biên (Edge Case) | Điều kiện kích hoạt | Hành vi mong đợi (UI & API/DB) | AC liên kết |
| :---: | :--- | :--- | :--- | :---: |
| `EC-01` | **Hai từ trùng văn bản trong cùng Word Bank** | Đề có 2 câu có cùng `stem` (ví dụ đều là `"read"` với nghĩa/phát âm khác nhau hoặc giáo viên nhập nhầm) | Mỗi chip từ định danh duy nhất theo index `q` (không dùng `stem` làm React `key` hay map key). Khi soạn, hiển thị cảnh báo mềm không chặn lưu; học viên kéo được cả 2 chip độc lập; autosave theo `q` không ghi đè nhau. | `AC-4`, `AC-17`, `AC-20` |
| `EC-02` | **Cột rỗng (0 đáp án đúng)** | Đề có 4 cột nhưng một cột chỉ dùng làm phương án nhiễu (`0` từ nào trỏ vào cột đó) | Hợp lệ khi lưu `ready` (chỉ cần `2..8` cột hợp lệ và mọi từ đều có đáp án). Khi làm bài, học viên vẫn kéo/thả từ vào cột đó như bình thường (anti-spoiler); nếu bỏ trống cột đó lúc nộp thì toàn bộ từ đúng cột kia đều được chấm `correct`. | `AC-6`, `AC-15`, `AC-23` |
| `EC-03` | **Phân bố số lượng không đều (`3-2-2-3`, `10-0-0-0`) & thả quá số đáp án thật** | Số từ mỗi cột chênh lệch hoặc học viên kéo toàn bộ `10` từ vào cùng 1 cột | Giao diện làm bài không hiển thị giới hạn slot của cột; cột tự giãn chứa đủ mọi chip học viên thả vào mà không khóa kéo thả; chấm điểm bình thường từng từ trong cột đó. | `AC-15`, `AC-23` |
| `EC-04` | **Một từ thuộc nhiều cột hợp lệ (`alts`)** | Ví dụ từ `"either"` có `answer = "A"` (`/iː/`), `alts = "B"` (`/aɪ/`) | Giáo viên chọn được đáp án chính và các cột thay thế; `gradeQuiz` chấm `correct` khi học viên đặt vào cột `A` hoặc cột `B`. Trên summary/detail hiển thị rõ tất cả cột hợp lệ (vd `/iː/ / /aɪ/`). | `AC-4`, `AC-23`, `AC-24` |
| `EC-05` | **Từ cần phân loại trùng với ví dụ mẫu** | Ví dụ cột `/eɪ/` có ví dụ mẫu `place` và danh sách từ cần kéo thả cũng có từ `place` | Tách biệt hoàn toàn namespace dữ liệu giữa ví dụ mẫu (chỉ hiển thị cố định, không chấm) và `questions[]` (chip kéo thả có chấm). Composer hiển thị cảnh báo mềm khi trùng; nếu giáo viên vẫn cố tình giữ, chip kéo thả hoạt động bình thường không lỗi. | `AC-3`, `AC-14`, `AC-23` |
| `EC-06` | **Cột có 0 ví dụ mẫu vs cột có 1–3 ví dụ mẫu** | Đề có cột đặt `2` ví dụ mẫu, cột khác để trống `0` ví dụ | Chỉ hiển thị khối ví dụ ở cột có `>= 1` ví dụ mẫu; vùng thả của các cột vẫn căn chỉnh cân đối, không bị lệch trục hay mất vùng thả ở cột không có ví dụ mẫu. | `AC-3`, `AC-14` |
| `EC-07` | **Tiêu đề cột chứa IPA Unicode & dấu `/` gần `ALT_SEPARATOR`** | Tên cột có `/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`, `ˈ`, `ˌ` hoặc nhãn ghép kiểu `Noun / Pronoun` | Chuẩn hóa Unicode NFC, **không** áp `uppercase` CSS. `answers[q]` và `question.answer`/`alts` lưu mã vị trí `"A".."H"` (không chứa tên cột thô), nên tên cột có chứa `" / "` hoàn toàn không bị `ALT_SEPARATOR = " / "` cắt nhầm khi chấm điểm. | `AC-2`, `AC-14`, `AC-23` |
| `EC-08` | **Tiêu đề cột hoặc cụm từ dài (`60–120` ký tự)** | Bài Grammar phân loại cả mệnh đề hoặc tên cột dài (`Past Simple (Finished actions in the past)`) | Chip từ và tiêu đề cột hỗ trợ `break-words` / tự xuống dòng gọn gàng (`max-w-full`), không tràn ngang khung mobile hay che mất nút `×`. | `AC-14`, `AC-18` |
| `EC-09` | **Số cột lớn (`5–8` cột) & Số từ nhiều (`25–40` từ)** | Đề ôn tập tổng hợp 8 cột, 35–40 từ | Lưới cột tự xuống hàng tối đa 3–4 cột/hàng trên desktop (không bóp nhỏ 8 cột thành 1 hàng chật hẹp); Word Bank giữ dễ truy cập hoặc kết hợp Tap-to-place để không phải kéo chuột qua màn hình dài. | `AC-2`, `AC-14`, `AC-18` |
| `EC-10` | **Mobile / Tablet cảm ứng (`< 640px`)** | Học viên dùng điện thoại làm bài: vuốt màn hình để cuộn có thể trùng cử chỉ kéo | Chạm để chọn chip rồi chạm cột để đặt (Tap-to-place) là luồng ưu tiên mượt nhất trên touch; vùng nút `×` gỡ từ đạt kích thước chạm an toàn (không kích hoạt nhầm chọn cột khi bấm `×`); giữ cuộn trang bình thường khi không kích hoạt kéo chip. | `AC-18`, `AC-19` |
| `EC-11` | **Xoá hoặc sửa cột trong Editor sau khi đã gán đáp án** | Đang có từ chọn cột `B`, `C`, `D` → giáo viên xoá cột `B` | Yêu cầu xác nhận khi có từ bị ảnh hưởng; reset `answer` của từ từng trỏ cột `B` về `""`, loại bỏ `B` khỏi `alts`, và dịch mã `C→B`, `D→C` trên tất cả các từ còn lại. Nếu đổi thứ tự cột (nếu UI hỗ trợ kéo đổi chỗ), mã `answer`/`alts` cũng phải ánh xạ theo cột tương ứng. | `AC-5` |
| `EC-12` | **Đổi kỹ năng / phần thi / dạng bài giữa chừng khi soạn** | Đang soạn `classify` ở Listening `s1` (đã có audio + 4 cột + 10 từ) → đổi sang `s2` hoặc đổi sang `mcq` hoặc đổi sang `vocabulary` | Hiện `ConfirmDialog` cảnh báo mất dữ liệu; nếu xác nhận đổi `s1 → s2` hoặc `classify → mcq` trong Listening thì reset cột/ví dụ/từ nhưng giữ audio & transcript; nếu đổi sang `vocabulary` thì reset toàn bộ (gồm audio/transcript). | `AC-7` |
| `EC-13` | **Sửa đề sau khi học viên đã bắt đầu làm bài** | Đề đã có ít nhất 1 `quiz_attempt` (`in_progress` hoặc `submitted`) | Giáo viên sửa cột, ví dụ mẫu, từ hoặc đáp án → server chặn `409 PROMPT_CONTENT_LOCKED`; giáo viên chỉ sửa `title`/`band`/`source`/`status` → lưu `200` thành công. Admin cập nhật `library_exercise` → lớp đã có attempt giữ bản `@superseded`, lớp chưa attempt nhận bản mới. | `AC-12`, `AC-33` |
| `EC-14` | **Bài Listening có Audio vs Bài không có Audio (`Vocabulary`/`Grammar`/`Reading`)** | Bài `classify` tạo ở Listening vs Vocabulary | Listening `ready` bắt buộc có audio thật và giữ `<audio>` không bị remount khi kéo thả chip; nếu file nghe lỗi tải có nút Thử lại. Vocabulary/Grammar/Reading không yêu cầu audio và vẫn hiển thị `passage` (bắt buộc với Reading, tuỳ chọn với Grammar/Vocab). | `AC-1`, `AC-6`, `AC-14` |
| `EC-15` | **Thao tác kéo/chạm nhanh liên tiếp, F5 reload & Double-submit** | Học viên đổi cột 1 từ nhiều lần trong 1 giây, mất mạng tạm thời, F5, hoặc bấm Nộp bài 2 lần | Hàng đợi autosave theo từng `q` đảm bảo giá trị cuối cùng được lưu lên DB và `localStorage`; F5 tải lại dựng đúng vị trí tất cả chip; submit 2 lần trả cùng `QuizSubmitResult` (idempotent). | `AC-20`, `AC-22` |
| `EC-16` | **Nộp bài trắng (`0/N`) hoặc nộp dở dang** | Học viên chưa xếp từ nào hoặc còn từ trong Word Bank mà bấm Nộp | `QuizSubmitGuardDialog` cảnh báo số từ chưa làm; nếu xác nhận nộp, server chấm `skipped` cho toàn bộ từ còn ở Word Bank, summary hiển thị `"—"` kèm tên cột đáp án đúng, màn detail liệt kê ở vùng *"Chưa phân loại"* kèm đáp án đúng. | `AC-22`, `AC-23`, `AC-24`, `AC-25` |
| `EC-17` | **Đề nhiều nhóm (`groups[]`) trên Admin Library & Đề gộp Writing (`#574`)** | Part Reading có Nhóm 1 `tfng` (câu 1–5) + Nhóm 2 `classify` (câu 6–15); hoặc bài `classify` gộp `writing` Task 2 | Nhóm `classify` chỉ nhận các câu trong dải `startIndex..startIndex+count`, dùng bộ cột & ví dụ riêng của nhóm; bài gộp Writing lưu bài viết ở field `essay` riêng biệt không đụng vào `answers[0..9]` của `classify`. | `AC-1`, `AC-31`, `AC-33` |
| `EC-18` | **Lớp Giao tiếp vs Lớp IELTS, XSS & Tương thích ngược `.strict()`** | Bài giao cho lớp `communication`; dữ liệu chứa `<script>` hoặc ký tự HTML trong tên cột/ví dụ/từ; deploy rolling với schema `.strict()` | Ẩn nhãn level & Band IELTS ước tính ở màn làm bài/kết quả/review cho lớp Giao tiếp; toàn bộ tên cột, ví dụ, chip từ render bằng text node an toàn XSS; field wire mới luôn optional và chỉ emit khi khác rỗng. | `AC-24`, `AC-28`, `AC-35` |

---

## Phần 6: Fixture Dữ liệu Mẫu Chuẩn (`4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`)

Bộ fixture dưới đây khớp nguyên văn bài tập trong [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png) để sử dụng trực tiếp cho Unit Test, Contract Test và E2E Test.

> **Lưu ý về tên field ví dụ mẫu:** Trong JSON mẫu dưới đây sử dụng tên tạm `columnExamples` (mảng 2 chiều vị trí 1-1 theo `optionBank`, ví dụ `[["place"], ["hot"], ["quick"], ["up"]]`) để biểu diễn rành mạch dữ liệu nghiệp vụ. Tên trường cuối cùng trên DB/wire (có thể là `columnExamples` hoặc cấu trúc tương đương) sẽ được thống nhất và cố định trong `tech-spec.md`.

### 6.1 Fixture 1 — Payload đề bài chuẩn (`AssignmentPromptCreate`)

```json
{
  "skill": "listening",
  "part": "s1",
  "type": "classify",
  "title": "4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/",
  "band": "6.0",
  "source": "Track 1.1 · Whole class · 2 min",
  "prompt": "",
  "passage": "",
  "intro": "<p>Listen to Track 1.1. Repeat each word and write it in the correct vowel column.</p>",
  "transcript": "<p>Track 1.1: built, hundreds, long, say, under, space, rock, bridge, lunch, strange.</p>",
  "cueTopic": "",
  "cuePoints": "",
  "audioName": "Track 1.1.mp3",
  "audioFileId": "11111111-1111-4111-8111-111111111111.mp3",
  "imageUrl": "",
  "optionBank": ["/eɪ/", "/ɒ/", "/ɪ/", "/ʌ/"],
  "columnExamples": [["place"], ["hot"], ["quick"], ["up"]],
  "questions": [
    {
      "stem": "built",
      "opts": null,
      "answer": "C",
      "alts": "",
      "pin": null,
      "explanation": "<p>/bɪlt/ — nguyên âm ngắn /ɪ/, cùng nhóm với \"quick\".</p>"
    },
    {
      "stem": "hundreds",
      "opts": null,
      "answer": "D",
      "alts": "",
      "pin": null,
      "explanation": "<p>/ˈhʌndrədz/ — nguyên âm ngắn /ʌ/ ở âm tiết nhấn, cùng nhóm với \"up\".</p>"
    },
    {
      "stem": "long",
      "opts": null,
      "answer": "B",
      "alts": "",
      "pin": null,
      "explanation": "<p>/lɒŋ/ — nguyên âm ngắn /ɒ/, cùng nhóm với \"hot\".</p>"
    },
    {
      "stem": "say",
      "opts": null,
      "answer": "A",
      "alts": "",
      "pin": null,
      "explanation": "<p>/seɪ/ — nguyên âm đôi /eɪ/, cùng nhóm với \"place\".</p>"
    },
    {
      "stem": "under",
      "opts": null,
      "answer": "D",
      "alts": "",
      "pin": null,
      "explanation": "<p>/ˈʌndə(r)/ — nguyên âm ngắn /ʌ/ ở âm tiết đầu, cùng nhóm với \"up\".</p>"
    },
    {
      "stem": "space",
      "opts": null,
      "answer": "A",
      "alts": "",
      "pin": null,
      "explanation": "<p>/speɪs/ — nguyên âm đôi /eɪ/, cùng nhóm với \"place\".</p>"
    },
    {
      "stem": "rock",
      "opts": null,
      "answer": "B",
      "alts": "",
      "pin": null,
      "explanation": "<p>/rɒk/ — nguyên âm ngắn /ɒ/, cùng nhóm với \"hot\".</p>"
    },
    {
      "stem": "bridge",
      "opts": null,
      "answer": "C",
      "alts": "",
      "pin": null,
      "explanation": "<p>/brɪdʒ/ — nguyên âm ngắn /ɪ/, cùng nhóm với \"quick\".</p>"
    },
    {
      "stem": "lunch",
      "opts": null,
      "answer": "D",
      "alts": "",
      "pin": null,
      "explanation": "<p>/lʌntʃ/ — nguyên âm ngắn /ʌ/, cùng nhóm với \"up\".</p>"
    },
    {
      "stem": "strange",
      "opts": null,
      "answer": "A",
      "alts": "",
      "pin": null,
      "explanation": "<p>/streɪndʒ/ — nguyên âm đôi /eɪ/, cùng nhóm với \"place\".</p>"
    }
  ],
  "note": "",
  "status": "ready"
}
```

### 6.2 Fixture 2 — Kịch bản kiểm thử chấm điểm & hiển thị kết quả

#### Kịch bản A — Đúng 7, Sai 2, Bỏ qua 1

```json
{
  "attemptAnswers": {
    "0": "C",
    "1": "D",
    "2": "B",
    "3": "A",
    "4": "B",
    "5": "A",
    "6": "D",
    "7": "C",
    "8": "D",
    "9": ""
  },
  "expectedGrade": {
    "correctCount": 7,
    "wrongCount": 2,
    "skippedCount": 1,
    "totalCount": 10,
    "verdicts": [
      "correct",
      "correct",
      "correct",
      "correct",
      "wrong",
      "correct",
      "wrong",
      "correct",
      "correct",
      "skipped"
    ]
  },
  "expectedCompactDisplay": [
    { "word": "built", "verdict": "correct", "studentColumn": "/ɪ/", "correctColumn": "/ɪ/" },
    { "word": "hundreds", "verdict": "correct", "studentColumn": "/ʌ/", "correctColumn": "/ʌ/" },
    { "word": "long", "verdict": "correct", "studentColumn": "/ɒ/", "correctColumn": "/ɒ/" },
    { "word": "say", "verdict": "correct", "studentColumn": "/eɪ/", "correctColumn": "/eɪ/" },
    { "word": "under", "verdict": "wrong", "studentColumn": "/ɒ/", "correctColumn": "/ʌ/" },
    { "word": "space", "verdict": "correct", "studentColumn": "/eɪ/", "correctColumn": "/eɪ/" },
    { "word": "rock", "verdict": "wrong", "studentColumn": "/ʌ/", "correctColumn": "/ɒ/" },
    { "word": "bridge", "verdict": "correct", "studentColumn": "/ɪ/", "correctColumn": "/ɪ/" },
    { "word": "lunch", "verdict": "correct", "studentColumn": "/ʌ/", "correctColumn": "/ʌ/" },
    { "word": "strange", "verdict": "skipped", "studentColumn": "—", "correctColumn": "/eɪ/" }
  ]
}
```

#### Kịch bản B — Bất biến thứ tự trong cột (10/10 đúng)
- Học viên kéo các từ vào cột `/eɪ/` theo thứ tự ngược (`strange` → `space` → `say`), vào cột `/ʌ/` theo thứ tự `lunch` → `under` → `hundreds`, và đặt đúng `long`, `rock` vào `/ɒ/`, `built`, `bridge` vào `/ɪ/`.
- **Kỳ vọng:** `answers` gửi đủ `{ "0": "C", "1": "D", "2": "B", "3": "A", "4": "D", "5": "A", "6": "B", "7": "C", "8": "D", "9": "A" }` → `correctCount: 10`, `wrongCount: 0`, `skippedCount: 0`, `totalCount: 10`.

#### Kịch bản C — Từ thuộc nhiều cột hợp lệ (`alts`)
- Mở rộng một từ như `{ "stem": "either", "answer": "A", "alts": "B" }` với 2 cột `A: "/iː/"`, `B: "/aɪ/"`.
- **Kỳ vọng:** Cả `answers["0"] = "A"` lẫn `answers["0"] = "B"` đều trả `verdict: "correct"`; hiển thị đáp án đúng ở review là `/iː/ / /aɪ/`.

---

## Phần 7: Tiêu chí Kiểm thử & Định nghĩa Hoàn thành (Definition of Done)

### 7.1 Tiêu chí Kiểm thử (Test Criteria)

1. **Unit & Contract Tests:**
   - Xác thực catalog sync (`assignment-presets.test.ts` — cập nhật tổng số types khi thêm `classify` vào `reading`, `listening`, `grammar`, `vocabulary`, và `answerKindByType.classify === KIND.classify === "letter"`).
   - Xác thực `assignmentPromptCreateSchema`, `assignmentPromptUpdateSchema`, `libraryExerciseCreateSchema`, `libraryExerciseUpdateSchema`, `libraryPartUpsertSchema`, `validatePartForReady`: cho phép `questions.length > optionBank.length` (tối đa `40`), cho phép cột có `0` đáp án, kiểm tra `2..8` cột không trùng tên khi `ready`, kiểm tra `0..3` ví dụ mẫu/cột (`1..80` ký tự), và giữ nguyên rule Listening audio / Reading passage.
   - Xác thực `gradeQuiz` với Fixture 1 & 2 (bao gồm đáp án `alts`, thứ tự đảo lộn trong cột, bỏ qua Word Bank).
   - Xác thực `removeColumn` dịch lùi đúng mã vị trí trong `answer` và `alts` (`AC-5`).
   - Xác thực xáo trộn tất định Word Bank theo `attemptId`/`simKey` luôn cho cùng một thứ tự khi tải lại.
2. **Component & A11y UI Tests:**
   - Teacher Composer (`PromptComposer` / `QuestionKeyEditor`): tạo mới, thêm/xoá cột, thêm/xoá ví dụ mẫu, gán đáp án bằng tên cột, chuyển tab `StudentPreviewPaper` & `PreviewQuizSimulation`, cảnh báo `ConfirmDialog` khi đổi skill/part/type.
   - Student `QuizPaper` (`mode="take"` & `mode="review"`): kiểm tra Drag & Drop, Click/Tap-to-place, nút `×`, điều hướng bàn phím (`Tab`, `Enter`/`Space`, `Escape`, `Backspace`/`Delete`), vùng `aria-live="polite"`, đồng bộ `QuizNavigator`, và chế độ review hiển thị đúng badge/tên cột + giải thích.
   - `AttemptCompactList` & `AutoSubmissionView`: xác nhận hiển thị tên cột thật (`/eɪ/`, `/ɒ/`, `/ɪ/`, `/ʌ/`) + từ thay cho chữ cái thô `A/B/C/D`.
   - Admin `LibraryExerciseEditor`, `PartForm` / `GroupCard` (nhiều nhóm hỗn hợp `mcq` + `classify`) & `TestPreviewOverlay`.
3. **API Integration & E2E Tests:**
   - Chạy xuyên suốt luồng **Fixture `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/`**:
     1. Giáo viên tạo đề `classify` Listening có audio MP3 + 4 cột + 4 ví dụ mẫu + 10 từ → lưu `ready` → giao cho lớp Giao tiếp (`classType = "communication"`).
     2. Xác nhận `PATCH` đổi cột hoặc ví dụ mẫu sau khi có attempt trả `409 PROMPT_CONTENT_LOCKED`.
     3. Học viên mở đề → kiểm tra không lộ đáp án/transcript, Word Bank xáo trộn, vùng thả không spoil số lượng 3-2-2-3 → kéo thả & chọn-đặt trên Desktop và Mobile viewport → F5 reload kiểm tra khôi phục đúng cột → nộp bài → kiểm tra `AttemptScoreCard` (ẩn Band lớp Giao tiếp), `AttemptCompactList` (tên cột), trang `/detail` (verdict, giải thích, transcript) và trang `/grading/$attemptId` phía giáo viên.
     4. Admin tạo `library_exercise` dạng `classify`, gán vào `study_pack`, gán vào lớp học (`study-pack-clone`) → xác nhận `assignment_prompt` được materialize đầy đủ cột & ví dụ mẫu.

### 7.2 Định nghĩa Hoàn thành (Definition of Done)

- Toàn bộ `AC-1` .. `AC-35` được triển khai đầy đủ trên `packages/api`, `packages/db` (nếu cần cột/migration), `packages/ui`, `apps/server`, `apps/web`, `apps/student`, và `apps/admin`.
- Tất cả `EC-01` .. `EC-18` có test bao phủ (unit, component hoặc integration/E2E) và vượt qua trên CI (`biome check`, typecheck, vitest, build).
- Bộ fixture `4.2 Vowel sounds /eɪ/ /ɒ/ /ɪ/ /ʌ/` chạy thông suốt end-to-end khớp nguyên mẫu [reference-book.png](file:///data/projects/teacher-os-feat-drag-drop-classify/plans/261216-drag-drop-classify-exercise/reference-book.png) trên cả Desktop và Mobile.
