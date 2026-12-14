---
title: "Giải thích tiếng Việt và highlight cho đề thư viện"
description: "Đề thư viện có giải thích tiếng Anh được AI viết lại bằng tiếng Việt kèm dẫn chứng được highlight."
status: completed
priority: P1
effort: "1d"
tags: [quiz-explanation, bugfix]
created: 2026-12-12
---

# Giải thích tiếng Việt và highlight cho đề thư viện

## Vấn đề (đã xác nhận)

`questions[].explanation` của đề thư viện thường là đoạn trích tiếng Anh (IELTS Bridge 511 câu,
Listening khoảng 4.660 câu). `resolveAttemptExplanations` coi mọi giải thích có sẵn là chuẩn, nên
không gọi AI và không có `explanationRefs` để highlight. Route chấm bài của giáo viên còn chạy với
`triggerIfMissing: false`. Màn người dùng báo: `/teacher/grading/:attemptId`, bài
"Buổi 5 — The True Cost of Food".

## Quyết định của người dùng (2026-12-12)

- Phạm vi: đề người dùng đang gặp là Reading; quy tắc áp dụng cho mọi đề thư viện.
- Giải thích tiếng Anh từ đề thư viện: AI viết lại bằng tiếng Việt, chấp nhận phí OpenAI.
- Giải thích thư viện đã viết tiếng Việt: giữ nguyên chữ, chỉ thêm highlight từ câu trích có sẵn.
- Giải thích của đề giáo viên tự soạn (không có `libraryRef`): không đụng.

## Non-goals

Không migration, không sửa seed/dữ liệu, không nút "tạo lại", không đổi contract API.

## Acceptance criteria

1. Part có `libraryRef`: giải thích tiếng Anh được thay bằng giải thích tiếng Việt kèm refs đã neo,
   ở cả màn học viên và màn giáo viên.
2. Đang tạo thì không lộ đoạn tiếng Anh; AI không dùng được thì hiện lại text gốc kèm refs.
3. Giải thích tiếng Việt có sẵn giữ nguyên chữ và có refs khi có câu trích.
4. Đề không có `libraryRef` giữ hành vi cũ.
5. Giải thích HTML có refs không hiện thẻ HTML nguyên văn.

## Phases

| # | Phase | Status |
|---|-------|--------|
| 1 | [Server, UI và kiểm chứng](./phase-01-start.md) | Completed |

## Red-team (rà soát đối kháng thiết kế bởi `kongming`, 2026-12-12)

| Phát hiện | Xử lý |
|---|---|
| Regex `[ăđơư + U+1EA0–U+1EF9]` phân loại nhầm giải thích tiếng Việt chỉ có dấu Latin-1 | Nhận: bỏ câu trích rồi xét, thêm luật ≥2 từ có dấu Latin-1 |
| Chỉ sửa `missingIndices` thì kết quả AI không bao giờ được ghép | Nhận: gỡ tiếng Anh ngay ở bước merge |
| HTML kèm refs hiện thẻ nguyên văn | Nhận: luôn render HTML qua `RichTextBody` |
| Đoạn trích dài không neo được (cap 240) | Nhận: tách câu trước khi neo |
| Hint lấy từ snapshot làm phân mảnh cache | Nhận: lấy từ đề hiện hành, cắt 1.000 ký tự |
| Teacher view bỏ cache v:2 khi bật trigger | Nhận: đọc cache v:2 trước khi claim |
| Snapshot lệch đề hiện hành (`aligned=false`) vẫn tiếng Anh | Giữ nguyên, ghi là giới hạn đã biết |
| Bảo mật: hint là nội dung đề thư viện đi vào prompt; output vẫn qua sanitize và grounding | Không cần thay đổi |

`kongming` đề nghị tăng phiên bản payload hash. Không tăng: `sourceHint` chỉ vào hash khi có, và
part có hint luôn có `missingIndices` khác trước, nên cache cũ của part khác không phải sinh lại.

## Validation log

Ba câu hỏi quyết định (loại bài, cách xử lý giải thích có sẵn, tên đề) đã được người dùng trả lời ở
trên. Không còn câu hỏi mở.

## Rủi ro sau khi ship

- Lượt sinh AI tăng vọt khi mở lại bài cũ; theo dõi job `failed`/429 của `quiz_explanation_cache`.
- Part lỗi lặp lại: text gốc hiện trong thời gian cooldown rồi ẩn khi thử lại (cứ 2 phút một lượt gọi
  có phí khi có người mở bài). Cơ chế thử lại có từ trước, chưa thay đổi.

## Điều chỉnh khi thực hiện

- Bỏ fallback cache v:2: nơi gọi duy nhất là màn giáo viên, nay đã tự tạo giải thích, và cache v:2
  không có dẫn chứng.
- Nhận diện tiếng Việt dùng danh sách từ chức năng thay cho luật đếm từ có dấu (đoạn tiếng Anh có hai
  chữ "café" từng bị nhận nhầm).

<!-- slug: vietnamese-library-explanations -->
