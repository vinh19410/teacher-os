---
title: "Shadowing: phiên âm IPA và bấm vào từ để tra"
description: "Phiên âm giọng Mỹ dưới từng từ của câu đang luyện, và bấm vào từ để xem nghĩa mà không rời bài"
status: completed
priority: P1
effort: "4 phases"
branch: "vinh19410/feat-shadowing-hien-phien-am-ipa-va-bam-vao-tu-d"
tags: [shadowing, ipa, dictionary]
created: 2027-01-02
---

# Shadowing: phiên âm IPA và bấm vào từ để tra

Nguồn: issue #1434. Ship: beta (`develop` → staging).

## Outcome

Học viên thấy phiên âm dưới từng từ của câu đang luyện, và bấm vào một từ để xem nghĩa, nghe phát âm mà không rời bài.

## Evidence already gathered

- Kho câu hiện có: 14 bài (13 bài cũ và trailer Kiki), 2.764 từ, 774 từ khác nhau.
- CMUdict (<https://github.com/cmusphinx/cmudict>, commit `74790861f652b15e4ac49015a90074ad62a27690`): 126.052 từ, giấy phép BSD 2 điều khoản. Tra thẳng thiếu 13 trên 774 từ; tách từ ghép theo gạch nối thì còn thiếu 9. Tệp phiên âm đã chuyển nặng 2,8 MB, nén còn khoảng 0,9 MB ở mức brotli 4.
- `open-dict-data/ipa-dict` bị loại: dữ liệu `en_US` lấy từ `cmudict-ipa` không nêu rõ giấy phép.
- Thứ tự phát âm của CMUdict không theo độ phổ biến: `read` ra thì quá khứ, `lead` ra kim loại chì, `excuse` ra danh từ.
- Kho từ vựng của app ghi phiên âm kiểu Mỹ của Oxford: `/ˈtiːtʃər/`, `/lɜːrn/`, `/desk/`.
- Đối chiếu bản chuyển đổi thử với 4.237 từ trong kho từ vựng của app: không thấy lỗi hệ thống; phần lệch là quy ước ghi (`ʃən` và `ʃn`) hoặc CMUdict xếp cách đọc hiếm lên trước (`wind`, `record`, `address`).
- Nghĩa tiếng Việt trên D1 thiếu cho 111 trên 774 từ, 248 trên 2.764 lượt. Nhóm lớn nhất là dạng viết tắt (`I'm`, `you're`, `what's`) và dạng thêm `s`. Từ điển công khai trả «không tìm thấy» cho `I'm` và `name's`.

## Design

- **Dữ liệu:** `packages/ui/src/data/english-ipa.txt`, mỗi dòng `từ<TAB>phiên âm`, sắp theo mã ký tự, đầu tệp là nguyên văn giấy phép CMU. Tệp do `packages/ui/scripts/build-english-ipa.mjs` sinh từ CMUdict, kiểm sha256 đầu vào. Giấy phép nằm trong chính tệp dữ liệu nên đi cùng bản build gửi xuống trình duyệt.
- **Cách ghi:** kiểu Mỹ của Oxford như kho từ vựng của app. Dấu trọng âm đặt trước phụ âm đầu dài nhất hợp lệ; từ một âm tiết không có dấu trọng âm.
- **Từ có nhiều cách đọc:** mỗi dòng dữ liệu giữ các cách đọc ở các cột riêng. Từ có một cách đọc phổ biến hơn hẳn thì chỉ giữ cách đó, theo bảng chọn tay trong script. Từ mà chữ viết không đủ để biết cách đọc (`read`, `live`, `use`, `close`, `record`…) giữ cả hai, cách phổ biến đứng trước, và màn hình hiện cả hai.
- **Module dùng chung:** `packages/ui/src/lib/english-ipa.ts`. `createEnglishIpa(text)` là phần thuần, trả `lookup(word): readonly string[] | null`; `loadEnglishIpa()` tải tệp một lần. Tra bằng tìm nhị phân trên chuỗi.
- **Cách tải:** `import … ?url` rồi `fetch()`. Không dùng `import()` cho dữ liệu vì Chromium nhớ lần tải lỗi và không thử lại trong cùng trang. `HASHED_BUILD_ASSET_REGEX` trong `apps/lms/src/routes-matcher.ts` nhận thêm `.txt` để tệp có hash được lưu lâu dài.
- **Quy tắc tra:** bỏ dấu câu ở hai đầu, đổi nháy cong, viết thường. Tra nguyên từ trước, rồi tách gạch nối và ghép khi mọi phần đều có. Số nguyên từ 0 đến 99 đọc thành chữ. Còn lại (`1900s`, `$5`, `7:30`) trả `null`.
- **Khi nào tải:** chỉ khi `ShadowingLessonWorkspace` đang hiện và có công tắc IPA bật hoặc popover đang mở. Tải lỗi thì để trống và thử lại ở lần bật hoặc bấm từ sau.
- **Một giọng:** giọng máy và nhận diện của bài shadowing xin giọng `en-US` thay cho `en-GB`. Máy chỉ có giọng Anh chất lượng cao thì vẫn dùng giọng đó. Màn hình ghi «Phiên âm giọng Mỹ».
- **Bấm từ:** từ hợp lệ với `normalizeDictionaryWord` là `<button>`, kể cả khi thiếu phiên âm; chữ khác (`9-to-5`, `1900s`, dấu câu) là chữ thường. Bài tính giờ không có nút và hiện huy hiệu «Từ điển đã khóa»; phiên âm vẫn hiện.
- **Popover:** `ShadowingLessonWorkspace` nhận `dictionary` (hàm tra và hàm đổi URL) rồi tự giữ trạng thái và tự vẽ popover, nên hai màn học viên và «Làm thử» chạy giống nhau. Popover nhận thêm phiên âm trực tiếp từ bài và focus khi mở. Chỉ trả focus khi đóng bằng Esc hoặc nút X, luôn kèm `preventScroll`: mở bằng bàn phím thì về nút từ, mở bằng chuột thì về khung bài để `Space` vẫn là «Nghe mẫu». Video bắt đầu phát thì popover đóng.
- **Nghĩa cho từ còn thiếu:** server thêm một bước sau kho nội bộ và trước cache: bảng nghĩa viết tay cho dạng viết tắt và các từ thường gặp mà D1 thiếu, rồi từ gốc của `'s` và `-s`. Thử `-s` trước; chỉ thử `-es` sau `s`, `x`, `z`, `ch`, `sh`, `o`. Mỗi từ có nhiều nhất hai ứng viên, tra lần lượt và chỉ khi từ nguyên dạng không có. Nghĩa viết tay trả `source: "vocab_library"`; từ gốc giữ `source` của dòng tìm thấy. Không thêm giá trị `source` mới vì bundle cũ kiểm schema chặt. Bước này áp dụng cho cả ô tra từ ở bài Reading và Listening.

## Decisions taken without asking

1. Dùng IPA kiểu Mỹ và đổi giọng máy cùng nhận diện sang `en-US`, theo đề xuất trong issue.
2. Chỉ tách `'s` và `-s`. Dạng `-ed`, `-ing` và bất quy tắc vẫn theo từ điển ngoài, trừ các từ có trong bảng viết tay. Bảng này do máy soạn, cần người đọc lại trước khi lên production.
3. Tab «Làm thử» theo quyết định trong `DESIGN.md` là không tra từ. Quyết định mới: popover vẫn mở và có phiên âm, phần nghĩa báo «Bản xem trước không tra từ.».

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Dữ liệu và module IPA](./phase-01-ipa-data.md) | - | Completed |
| 2 | [Hiển thị và công tắc](./phase-02-display.md) | 1 | Completed |
| 3 | [Tra từ](./phase-03-word-lookup.md) | 2 | Completed |
| 4 | [Bằng chứng và tài liệu](./phase-04-proof-and-docs.md) | 1, 2, 3 | Completed |

## Success Criteria

- [x] AC1: Ít nhất 95% số từ của 14 bài có phiên âm; danh sách từ thiếu có trong POT.
- [x] AC2: `don't`, `I'm`, `my name's` hiện phiên âm đúng.
- [x] AC3: Bấm một từ thì popover hiện phiên âm, nghĩa tiếng Việt và nút nghe. Danh sách từ của 14 bài còn thiếu nghĩa Việt có trong POT.
- [x] AC4: Bật/tắt IPA giữ nguyên sau khi tải lại trang.
- [x] AC5: Bài không phải shadowing không tải dữ liệu IPA.
- [x] AC6: Dùng được bằng bàn phím; không vỡ bố cục ở 1440×900, 768×1024, 375×812, cả light và dark.
- [x] AC7: Bài tính giờ vẫn khóa từ điển; phím tắt không chạy khi popover mở; mở popover thì audio dừng.

## Risks

- **Dung lượng:** khoảng 0,9 MB nén, tải một lần rồi trình duyệt giữ lâu dài. Chữ của câu hiện ngay, phiên âm điền sau vào chỗ đã chừa.
- **Phiên âm theo từ đứng riêng:** không đổi theo ngữ cảnh. Bảng chọn tay chỉ sửa các từ thường gặp.
- **Đổi sang `en-US`:** điểm nhận diện có thể lệch nhẹ so với trước; điểm đã lưu không đổi.
- **Rollback:** không có migration, không đổi dữ liệu. Lùi Worker là đủ.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T10:08:42.175Z (Stop)
Branch: vinh19410/feat-shadowing-hien-phien-am-ipa-va-bam-vao-tu-d at 4020d584

Plan phases (from the plan checkboxes): 0 of 5 complete
- phase-01-ipa-data.md: pending
- phase-02-display.md: pending
- phase-03-word-lookup.md: pending
- phase-04-proof-and-docs.md: pending
- plan.md: not started (0/7)

Open steps in plan.md:
- open: AC1: Ít nhất 95% số từ của 14 bài có phiên âm; danh sách từ thiếu có trong POT.
- open: AC2: don't , I'm , my name's hiện phiên âm đúng.
- open: AC3: Bấm một từ thì popover hiện phiên âm, nghĩa tiếng Việt và nút nghe. Danh sách từ của 14 bài còn thiếu nghĩa Việt có trong POT.
- open: AC4: Bật/tắt IPA giữ nguyên sau khi tải lại trang.
- open: AC5: Bài không phải shadowing không tải dữ liệu IPA.
- more open steps: 2

Uncommitted files: 20
- AGENTS.md
- DESIGN.md
- apps/e2e/specs/assignment-preview-parity.spec.ts
- apps/e2e/specs/shadowing-lesson.spec.ts
- apps/server/src/lib/dictionary/english-word-forms.test.ts
- apps/server/src/lib/dictionary/english-word-forms.ts
- apps/server/src/lib/dictionary/service.ts
- apps/server/src/routes/student-dictionary.test.ts
- apps/web/src/components/assignments/student-take-preview.tsx
- docs/study-packs-runbook.md
- packages/ui/scripts/build-english-ipa.mjs
- packages/ui/scripts/build-english-ipa.test.mjs
<!-- agentkit:progress:end -->

## Red Team Review

### Session — 2027-01-02

**Findings:** 15 từ hai reviewer, cùng 6 điều kiện của kongming (CONDITIONAL). Nhận 20, bác 1.

| Finding | Severity | Disposition | Applied to |
|---|---|---|---|
| `import()` lỗi không thử lại được trong Chromium | High | Accept: dùng `?url` và `fetch` | Phase 1 |
| Trả focus khi bấm ra ngoài làm cuộn trang và mất cú bấm | High | Accept | Phase 3 |
| Tách `-es` trước `-s` ra sai từ (`cares` → `car`) | High | Accept | Phase 3 |
| Popover không có phiên âm khi tắt IPA hoặc đang tải | High | Accept | Phase 3 |
| AC3 còn thiếu nghĩa cho từ thường gặp | High | Accept: bảng viết tay và danh sách trong POT | Phase 3, 4 |
| Chưa có test cho khóa từ điển ở bài tính giờ | High | Accept | Phase 3 |
| Focus rơi về `body` khi đổi câu từ nút từ | Medium | Accept (modified): phím tắt không chạy trên nút từ, như mọi nút khác | Phase 3 |
| Bấm vào video khi popover đang mở | Medium | Accept | Phase 3 |
| Nguồn của nghĩa viết tay | Medium | Accept: `vocab_library` | Phase 3 |
| Nhiều truy vấn D1 cho mỗi ứng viên | Medium | Accept (modified): nhiều nhất hai ứng viên, chỉ chạy khi từ nguyên dạng không có | Phase 3 |
| Chuỗi `riːd, red` phá hợp đồng module | Medium | Accept: trả mảng | Phase 1 |
| Mã băm bị cắt ngắn | Medium | Accept | Phase 1 |
| Thiếu spec so màn học viên và giáo viên | Medium | Accept | Phase 4 |
| Đối chiếu bộ chuyển đổi với kho từ vựng | Condition | Accept | Phase 1 |
| Cache Turbo che test độ phủ | Condition | Accept: khai thêm input cho kho từ vựng; kho bài đã có sẵn | Phase 1 |
| Danh sách loại trừ cho `pants`, `glasses`… | Condition | Reject: kho Anh–Việt đã có đúng 50 trên 57 từ dạng này, từ gốc chỉ được thử khi từ nguyên dạng không có | - |

**Sweep:** các phase file đã được sửa theo bảng trên; không còn mâu thuẫn.

## Validation Log

### Session 1 — 2027-01-02

Không có câu hỏi phải dừng chờ người dùng: các lựa chọn đều theo đề xuất trong issue hoặc đảo lại được. Việc đổi sang `en-US` và bảng nghĩa viết tay được nêu trong PR và POT để người dùng xác nhận trên staging. Verification: Failed 0.
