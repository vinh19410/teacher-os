---
title: "Shadowing: chấm theo phiên âm và nhận diện dự phòng"
description: "Từ gần đúng được nửa điểm theo phiên âm; trình duyệt không có nhận diện giọng nói dùng Whisper chạy trên máy học viên"
status: in-progress
priority: P1
effort: "4 phases"
branch: "vinh19410/feat-shadowing-cham-phat-am-theo-phien-am-voi-mu"
tags: [shadowing, scoring, ipa, whisper]
created: 2027-01-02
---

# Shadowing: chấm theo phiên âm và nhận diện dự phòng

Nguồn: issue #1435 (cần #1434, đã merge ở `61b8ed0f`). Ship: beta (`develop` → staging).

## Outcome

Học viên thấy từng từ là đúng, gần đúng hay chưa đúng theo phiên âm, và nhận được điểm tự động cả trên trình duyệt không có nhận diện giọng nói. Bài nộp cũ giữ nguyên điểm, trạng thái và màu.

## Evidence

- `scoreShadowingAttempt` (`packages/api/src/lib/shadowing.ts:295`) so chữ bằng LCS. Hai nơi tính lại màu từ chữ đã lưu: `shadowing-lesson-workspace.tsx:505` và `auto-submission-view.tsx:237`.
- `parseShadowingProgress` bắt `v === 1` nhưng bỏ qua khóa lạ. Giữ `v: 1` và thêm khóa mới thì code cũ vẫn đọc được bản mới, kể cả khi lùi Worker.
- `gradeQuiz` (`grade-quiz.ts:390`) chỉ đọc `status` đã lưu, không cần đổi.
- transformers.js 4.4.0 mặc định tải WASM từ jsDelivr và đổi `.mjs` thành `blob:`; bản WASM mặc định nặng 28,7 MB, vượt trần 25 MiB mỗi tệp của Worker assets. Bản thường nặng 14,8 MB.
- Worker có URL thường dùng CSP của chính phản hồi trả về script đó, không thừa hưởng của trang. `'wasm-unsafe-eval'` cần Chrome 97, Firefox 102, Safari 16.
- Đo trên 40 câu giọng người thật, người học tiếng Anh (speechocean762, CC BY 4.0), 19 câu không phải dãy số và được chấm từ 8/10: `base.en` đủ đạt khoảng 15 câu, `tiny.en` khoảng 11. `base.en` chậm hơn khoảng 2,7 lần. Dung lượng q8: 73 MiB và 39 MiB.

## Design

### Chấm điểm
- **Hai cách chấm cùng tồn tại.** `scoreShadowingAttempt` (cũ, ngưỡng 75) giữ nguyên để đọc bài cũ. `scoreShadowingPhonetic(target, spoken, lookupIpa | null)` là cách mới, ngưỡng 80.
- **Khoảng cách phiên âm:** tách IPA thành âm vị, bỏ trọng âm và dấu dài, coi `ɜ`, `ʌ`, `ə` là một, rồi lấy Levenshtein chia cho độ dài lớn hơn. Từ nhiều cách đọc lấy khoảng cách nhỏ nhất. 0 là đúng, ≤ 0,34 là gần đúng. Thiếu phiên âm một bên thì so chữ.
- **Ghép từ:** quy hoạch động chạy trên từ con (`state-of-the-art` là bốn), rồi gộp về từ hiển thị. Thứ tự ưu tiên: tổng điểm, số từ đúng, tổng khoảng cách nhỏ hơn, ít từ bị gộp hơn, từ bên trái. Nhóm tối đa 3 từ mẫu với 3 từ nói tính đúng khi phiên âm ghép lại giống hệt; chỉ so chữ ghép khi một bên không có phiên âm, và giữ dấu nháy (`now here`/`nowhere`, `we'll`/`well` không được tính đúng). Một từ mẫu ghép với nhiều từ nói được tính gần đúng; nhiều từ mẫu ghép một từ nói thì chỉ tính khi đúng hẳn, vì không biết từ nào lệch.
- **Lý do:** mọi chỗ lệch đều là nguyên âm → `vowel`; đều là phụ âm → `consonant`; lẫn lộn → không nêu.
- **Lưu phán quyết từng từ:** chuỗi `w` gồm `c`/`s`/`m` cho mỗi từ. Màu lấy từ đây nên luôn khớp điểm, kể cả khi chưa tải được phiên âm hoặc từ điển phiên âm đổi về sau. Phiên âm mong đợi, phiên âm nhận được và lý do tính lại khi hiển thị, chỉ hiện khi phán quyết tính lại khớp với `w`. Từ nói thừa được trả về từ bộ chấm và hiện thành một dòng, không lưu riêng.

### Chuỗi tiến độ
- Giữ `v: 1`, thêm `k: 2` (cách chấm), `l.w` (phán quyết), `bp: true` (điểm tốt nhất đã đạt theo ngưỡng 75). Không có `k` là bản cũ.
- `bp` chỉ có khi bản cũ đạt 75–79% rồi luyện lại bằng cách chấm mới mà chưa tới 80. Nhờ đó câu không bị xếp thành câu yếu.
- Giới hạn 500 ký tự: ưu tiên `w`, cắt chữ nhận diện; `w` quá 300 ký tự thì bỏ.

### Nhận diện dự phòng
- **Ranh giới:** `packages/ui` chỉ biết giao diện `ShadowingRecognizer`. Whisper nằm ở `apps/student`, truyền vào qua prop. Ứng dụng giáo viên không đóng gói Whisper.
- **Khi nào dùng:** không có `SpeechRecognition`, hoặc có nhưng báo lỗi khác `no-speech` và `aborted`. Khi có recognizer, lỗi nhận diện không cắt bản ghi: học viên vẫn nói hết câu. `not-allowed` (khi micro vẫn mở), `service-not-allowed` và `language-not-supported` làm các lượt sau dùng thẳng Whisper. `network`, nhận diện không khởi động được và nhận diện không kết thúc trong 1,5 giây chỉ áp dụng cho lượt đó và luôn hỏi trước khi tải: một lần chậm không được tắt nhận diện của Chrome cả phiên. Nhận diện kết thúc mà chưa từng báo `start` sau ít nhất 1 giây ghi thì coi như không dùng được và xử lý như bị chặn, nhưng chỉ khi `SpeechRecognition.available()` cũng trả `unavailable`; thiếu xác nhận đó thì chỉ mời tải. `audio-capture` không dùng Whisper.
- **Mô hình:** `base.en` trên máy tính, `tiny.en` trên thiết bị cảm ứng. Cả hai q8.
- **Tải:** máy tính tải ngay khi có bản ghi đầu tiên; thiết bị cảm ứng hoặc đang bật tiết kiệm dữ liệu thì hỏi trước kèm dung lượng. Có tiến trình và nút hủy. Hủy là `worker.terminate()`. Trọng số nằm trong Cache API. Kết quả về muộn vẫn lưu vào đúng câu đã ghi; chỉ làm lại từ đầu, hủy hoặc rời trang mới bỏ. Trong lúc chấm, nút nộp bài bị khóa kèm lý do.
- **Lọc im lặng:** bản ghi quá ngắn hoặc quá nhỏ trả chuỗi rỗng, vì Whisper hay bịa chữ từ im lặng.
- **Máy yếu:** suy luận (không tính thời gian tải) quá 60 giây thì dừng và quay về tự đánh giá. Tab bị sập khi đang chạy mô hình thì phiên đó không thử lại (cờ trong `sessionStorage`, xóa khi xong, khi hủy và ở `pagehide`).
- **Nơi đặt:** trọng số ở bucket R2 `LIBRARY_AUDIO`, tiền tố `speech-models/`, phục vụ qua `GET /public/speech-models/*` theo danh sách đường dẫn cố định, CORS chỉ cho origin của ứng dụng. WASM đi cùng bản build học viên.
- **Đưa lên R2:** một script kiểm sha256. Staging chạy trong `deploy-staging.yml`, sau mọi smoke check, bỏ qua khi đã có. Production chạy tay bằng workflow. Ứng dụng thử một tệp nhỏ trước khi mời tải; chưa có thì giữ luồng tự đánh giá hiện tại, nên bản production không hỏng khi chưa đưa mô hình lên, và xóa tệp đó chặn mọi lượt tải mới. Máy đã tải mô hình vẫn dùng bản trong cache; muốn tắt hẳn thì lùi Worker.
- **CSP:** thêm `'wasm-unsafe-eval'` cho `/student`. Không thêm `blob:`. CSP không chặn được tải từ tên miền ngoài vì `connect-src` đã mở `https:`, nên worker bọc `env.fetch` và từ chối mọi URL ngoài hai nơi trên.

## Decisions taken without asking

1. Giữ `v: 1` thay vì tăng `v`, để lùi Worker không làm mất tiến độ của học viên.
2. Hai mô hình theo loại thiết bị, dựa trên số đo ở trên.
3. Dùng lại bucket sẵn có thay vì tạo bucket mới.
4. Bài gõ chữ cũng dùng cách chấm mới, nên gõ từ đồng âm được tính đúng.

## Non-goals

Ngữ điệu, trọng âm câu, độ trôi chảy; dịch vụ trả phí; chấm lại bài cũ; đổi `gradeQuiz`; đa luồng WASM hay WebGPU.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Lõi chấm điểm và chuỗi tiến độ](./phase-01-scoring-core.md) | - | Pending |
| 2 | [Hiển thị ba trạng thái](./phase-02-display.md) | 1 | Pending |
| 3 | [Nhận diện dự phòng](./phase-03-speech-fallback.md) | 1, 2 | Pending |
| 4 | [Bằng chứng, tài liệu, phát hành](./phase-04-proof-and-ship.md) | 1, 2, 3 | Pending |

## Success Criteria

- [ ] AC1: Bộ test cố định gồm đúng hoàn toàn, đồng âm, sai một nguyên âm, sai một phụ âm, thiếu từ, thừa từ, viết tắt, không có phiên âm; mỗi trường hợp ghi điểm mong đợi.
- [ ] AC2: 10 từ với 8 đúng và 2 gần đúng cho 90%; 7 đúng, 1 gần đúng, 2 thiếu cho 75% và chưa đạt.
- [ ] AC3: Bài nộp cũ giữ điểm, trạng thái và màu ở cả hai phía; câu cũ đạt 75–79% không thành câu yếu.
- [ ] AC4: Trên Firefox, học viên ghi âm và nhận điểm tự động, dưới đúng CSP của production.
- [ ] AC5: Trình duyệt có nhận diện hoạt động thì không có yêu cầu nào tới `/public/speech-models/`.
- [ ] AC6: Giáo viên thấy cùng ba trạng thái ở `/grading/$attemptId`.
- [ ] AC7: Đã thử bằng giọng người thật trên Chrome, Safari iOS và Firefox; thêm một trình duyệt iOS không phải Safari vì đó mới là nơi nhánh Whisper chạy trên iPhone. Kết quả ghi trong POT. Máy này không có iPhone, nên phần iOS cần người dùng làm trên staging; issue để mở tới khi xong.

## Risks

- **iOS thiếu bộ nhớ:** chưa có bằng chứng Whisper chạy ổn trên iPhone. Giảm thiểu bằng `tiny.en`, WASM thường, hỏi trước khi tải và cờ chống sập lặp. Safari iOS có `SpeechRecognition`; trình duyệt iOS khác có thể bị chặn và rơi vào nhánh này.
- **Whisper tự sửa lời nói:** mô hình có thể đoán ra từ đúng dù học viên nói lệch. Giao diện ghi rõ là chấm theo chữ nhận diện được.
- **Rollback:** không có migration. Code cũ đọc được bản mới; màu từng từ khi đó theo cách chấm cũ.
- **Tab cũ hoặc Worker đã lùi ghi đè:** các khóa mới bị bỏ, bản ghi thành bản cũ với điểm và trạng thái vẫn đúng. Có test.

## Red Team Review

Ba lượt phản biện ngày 2027-01-02: giả định và lỗi vận hành (8 phát hiện), bảo mật và hạ tầng (7), cố vấn plan (CONDITIONAL). Tất cả được chấp nhận và đã đưa vào các mục trên. Đáng kể nhất: lỗi nhận diện cắt mất bản ghi mà Whisper cần; kết quả về muộn bị bỏ khi đổi câu hay nộp bài; ghép theo chữ cho điểm đủ nhầm; tệp decoder 51,2 MiB vượt trần 50 MiB của hàm tải R2; đường dẫn `onnx/` của thư viện không khớp route hai đoạn; bước đưa mô hình đặt trước smoke check.

Đề xuất thêm cờ build-time để tắt nhánh dự phòng không áp dụng: việc có hay không có tệp mô hình đã quyết định ai tải được, còn tắt hẳn thì lùi Worker.

## Validation Log

Kiểm trong trình duyệt thật, dưới đúng chuỗi CSP của `/student`:
- Thiếu `'wasm-unsafe-eval'`: Firefox 153 chặn WASM, không khởi tạo được.
- Alias sang `onnxruntime-web/wasm`: bản build chỉ còn một tệp `.wasm` 14,8 MB. Không alias thì có thêm tệp 28,7 MB.
- Chromium, `tiny.en`, máy đang tải nặng: khởi tạo 3,5 giây, 4,0–4,4 giây cho câu 3 giây. Mọi yêu cầu cùng gốc.
- Firefox desktop từ bản 160 có `SpeechRecognition` chạy trên máy (ghi chú phát hành trên MDN). `start()` không tự tải gói ngôn ngữ, chỉ `install()` mới tải. Đo trên 162.0.2 khi chưa có gói: `start()` không phát sự kiện nào, chỉ có `end` sau `stop()`. Vì vậy không được suy ra «Firefox không có API».
- Firefox chính thức 162, máy đang quá tải khoảng 2,5 lần: `tiny.en` 4,2–6,1 giây, `base.en` 9,2–13,2 giây cho câu 3 giây. Trên máy rảnh ước còn khoảng một nửa, nên giữ `base.en` cho máy tính.
- Bản Firefox đi kèm Playwright không có trình biên dịch WASM tối ưu nên mất 43–51 giây cho cùng câu đó. Bằng chứng AC4 phải lấy từ Firefox chính thức.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T17:11:46.420Z (Stop)
Branch: vinh19410/feat-shadowing-cham-phat-am-theo-phien-am-voi-mu at c0e66649

Plan phases (from the plan checkboxes): 0 of 5 complete
- phase-01-scoring-core.md: pending
- phase-02-display.md: pending
- phase-03-speech-fallback.md: pending
- phase-04-proof-and-ship.md: pending
- plan.md: not started (0/7)

Open steps in plan.md:
- open: AC1: Bộ test cố định gồm đúng hoàn toàn, đồng âm, sai một nguyên âm, sai một phụ âm, thiếu từ, thừa từ, viết tắt, không có phiên âm; mỗi trường hợp ghi điểm ...
- open: AC2: 10 từ với 8 đúng và 2 gần đúng cho 90%; 7 đúng, 1 gần đúng, 2 thiếu cho 75% và chưa đạt.
- open: AC3: Bài nộp cũ giữ điểm, trạng thái và màu ở cả hai phía; câu cũ đạt 75–79% không thành câu yếu.
- open: AC4: Trên Firefox, học viên ghi âm và nhận điểm tự động, dưới đúng CSP của production.
- open: AC5: Trình duyệt có nhận diện hoạt động thì không có yêu cầu nào tới /public/speech-models/ .
- more open steps: 2

Uncommitted files: 50
- .github/workflows/deploy-staging.yml
- AGENTS.md
- CHANGELOG.md
- DESIGN.md
- apps/e2e/specs/shadowing-lesson.spec.ts
- apps/lms/scripts/assemble-dist.mjs
- apps/lms/scripts/assemble-dist.test.ts
- apps/lms/src/security-headers.ts
- apps/lms/src/worker.test.ts
- apps/server/src/app.ts
- apps/student/package.json
- apps/student/src/components/quiz/quiz-take-view.tsx
<!-- agentkit:progress:end -->
