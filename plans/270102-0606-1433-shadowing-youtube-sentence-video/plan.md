---
title: "Shadowing: video YouTube và giọng gốc theo từng câu"
description: "Mỗi câu shadowing có mốc thời gian; bấm câu là video gốc phát đúng đoạn, tự dừng, và tự lùi về MP3 rồi giọng máy khi video lỗi"
status: pending
priority: P1
effort: "4 phases"
branch: "vinh19410/feat-shadowing-phat-video-youtube-va-giong-goc-t"
tags: [shadowing, study-pack, youtube, csp]
created: 2027-01-02
---

# Shadowing: video YouTube và giọng gốc theo từng câu

Nguồn: issue #1433. Ship: beta (`develop` → staging).

## Outcome

Học viên bấm một câu thì video gốc phát đúng đoạn của câu đó và tự dừng ở cuối câu.
Bài không có mốc thời gian giữ nguyên cách chạy hiện nay.

## Design

- **Câu:** `startMs`, `endMs` (số nguyên) nằm trong JSON `questions`. Có cả hai hoặc không có; `0 <= startMs < endMs`; hai câu được chồng nhau.
- **Bài:** cột mới `youtube_video` (text, NULL; thuộc tính TypeScript `youtubeId`) trên `study_pack_exercise` và `assignment_prompt`. Chỉ nhận mã khớp `^[A-Za-z0-9_-]{11}$`. Tên cột không kết thúc bằng `_id` vì `org-merge/inventory.ts` coi đó là tham chiếu.
- **Payload học viên:** `youtubeId`, `startMs`, `endMs` chỉ được gửi khi câu có dạng hiệu dụng `shadowing`. `youtubeId` chỉ gửi khi có ít nhất một câu có mốc. Bài khác giữ đúng shape cũ vì bundle cũ parse `.strict()`.
- **Trình phát:** nhúng `https://www.youtube-nocookie.com/embed/<id>?enablejsapi=1` và điều khiển bằng `postMessage`, không nạp script của YouTube. Đã thử trên Chromium thật: nhận `currentTime` khoảng 260 ms một lần, `seekTo` và `pauseVideo` hoạt động. Nhờ vậy `script-src` không phải mở.
- **Dừng đúng lúc:** mỗi lần nhận `currentTime`, đặt lại hẹn giờ `(endMs - hiện tại) / tốc độ`. Mốc cũ tới trước khi lệnh tua có hiệu lực phải bị bỏ qua.
- **Thứ tự nguồn:** video có mốc → MP3 có mốc → giọng máy. Nguồn lỗi bị loại tới khi học viên bấm «Thử lại video».
- **CSP:** thêm `frame-src https://www.youtube-nocookie.com` cho `/student`, `/teacher` và `/platform` trong `apps/lms/src/security-headers.ts`. Trang soạn bài của admin được phục vụ tại `/platform` bởi worker `lms`; `apps/admin/src/worker.ts` mà issue nhắc tới không được deploy. `/staff-invitation`, trang gốc và `/admin` (chủ trung tâm) không đổi.
- **Mốc và media cùng nguồn:** lượt làm đã bắt đầu giữ câu hỏi trong bản chụp, còn video và MP3 đọc từ đề hiện hành. Vì vậy mốc gửi đi cũng lấy từ đề hiện hành, và chỉ khi câu trong bản chụp có mốc và `stem` trùng. Không trùng thì bỏ cả mốc và `youtubeId`.
- **Sửa bài từ tab admin cũ:** PUT thiếu khóa `youtubeId` trong khi bài đang lưu có video hoặc mốc thì trả 409, để bản editor cũ không xóa mất mốc. `null` là xóa có chủ đích.
- **Bài Kiki:** nằm trong bộ riêng `syspack-shadowing-samples`, không chèn vào bộ 73 ngày đang dùng. Bài shadowing có mã video không bắt buộc có audio.

## Decisions taken without asking

1. Khu `/admin` của chủ trung tâm dùng chung app web nhưng issue chỉ cho phép học viên và giáo viên. CSP giữ đóng; bản build của khu này (`PORTAL` là center) không dựng iframe và dùng thẳng MP3. `securitypolicyviolation` và hết giờ chờ chỉ là lưới cuối. Nêu trong POT để người dùng quyết định có mở sau không.
2. Chọn câu chỉ tự phát khi câu có mốc và còn nguồn video hoặc MP3. Giọng máy không tự phát khi chọn câu, như hiện nay.
3. Mốc được đo tự động rồi đối chiếu bằng nhận dạng lại từng đoạn; người dùng nên nghe thử trên staging.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Dữ liệu và API](./phase-01-data-path.md) | - | Completed |
| 2 | [Trình phát và CSP](./phase-02-player.md) | 1 | Completed |
| 3 | [Soạn bài ở admin](./phase-03-admin-editor.md) | 1, 2 | Completed |
| 4 | [Nội dung, E2E, tài liệu](./phase-04-content-docs.md) | 1, 2 | Completed |

## Success Criteria

- [x] AC1: Bài Kiki phát được video; bấm câu nào trong 12 câu thì phát đúng câu đó.
- [x] AC2: Ở 1×, video dừng trong 300 ms quanh `endMs` (đo trên trình nhúng thật).
- [ ] AC3: 13 bài cũ có mốc cho mọi câu và phát giọng gốc theo câu. Mốc có đủ 240 câu và các câu kết thúc trước giây 58 đạt trên trình nhúng thật; câu muộn hơn chờ người thử trên staging vì YouTube ngừng gửi dữ liệu cho trình duyệt tự động sau khoảng 60 giây.
- [x] AC4: Bài không có mốc không đổi; bài đã giao và đã nộp không đổi.
- [x] AC5: Video lỗi thì chuyển nguồn và vẫn nộp được bài.
- [ ] AC6: Chạy trên Chrome, 3 viewport. Safari iOS cần người dùng thử trên máy thật.
- [x] AC7: Có test cho schema, bản sao, CSP và chọn nguồn; runbook được cập nhật.

## Risks

- **Safari iOS chặn lệnh phát đầu tiên:** hiện hướng dẫn chạm vào video; câu đang chờ được phát ngay khi trình phát chạy. Không kiểm được trên máy này.
- **Giao thức `postMessage` không có tài liệu chính thức:** nếu YouTube đổi, hết giờ chờ thì lùi sang MP3, bài vẫn làm được.
- **Rollback:** cột mới nullable nên lùi Worker không cần sửa DB. Worker cũ bỏ qua `startMs`/`endMs` ở đường đọc; `parseQuestions` cũ trong `study-pack-clone.ts` dùng schema `.strict()` nên màn giáo viên và admin hiện 0 câu với bài có mốc. Runbook phải có bước backup rồi gỡ `startMs`/`endMs` khỏi `study_pack_exercise.questions` và `assignment_prompt.questions` trước khi lùi.
- **Sửa mốc trên staging bị seed ghi đè:** lần deploy sau lấy lại từ JSON. Mốc của bài seed phải sửa trong file JSON; ghi vào runbook.
- **Production:** có migration, cần backup D1 trước khi release. Ngoài phạm vi lần ship beta này.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T07:10:04.253Z (PreCompact)
Branch: vinh19410/feat-shadowing-phat-video-youtube-va-giong-goc-t at 7726f458

Plan phases (from the plan checkboxes): 0 of 5 complete
- phase-01-data-path.md: pending
- phase-02-player.md: pending
- phase-03-admin-editor.md: pending
- phase-04-content-docs.md: pending
- plan.md: not started (0/7)

Open steps in plan.md:
- open: AC1: Bài Kiki phát được video; bấm câu nào trong 12 câu thì phát đúng câu đó.
- open: AC2: Ở 1×, video dừng trong 300 ms quanh endMs (đo trên trình nhúng thật).
- open: AC3: 13 bài cũ có mốc cho mọi câu và phát giọng gốc theo câu.
- open: AC4: Bài không có mốc không đổi; bài đã giao và đã nộp không đổi.
- open: AC5: Video lỗi thì chuyển nguồn và vẫn nộp được bài.
- more open steps: 2

Uncommitted files: 66
- AGENTS.md
- apps/admin/src/components/library/library-exercise-editor.test.tsx
- apps/admin/src/components/library/library-exercise-editor.tsx
- apps/admin/src/components/library/shadowing-questions-editor.test.tsx
- apps/admin/src/components/library/shadowing-questions-editor.tsx
- apps/admin/src/routes/_auth/library/packs/$packId.test.tsx
- apps/admin/src/routes/_auth/library/packs/index.test.tsx
- apps/e2e/specs/helpers-quiz.ts
- apps/e2e/specs/shadowing-lesson.spec.ts
- apps/lms/src/security-headers.ts
- apps/lms/src/worker.test.ts
- apps/server/src/lib/assignments/assignment-service.ts
<!-- agentkit:progress:end -->

## Red Team Review

### Session — 2027-01-02
**Findings:** 14 (14 accepted, 0 rejected)
**Severity breakdown:** 1 Critical, 6 High, 7 Medium

| # | Finding | Severity | Disposition | Applied To |
|---|---------|----------|-------------|------------|
| 1 | CSP admin nhắm vào worker không được deploy | Critical | Accept | Task 2.4 |
| 2 | Tab admin cũ lưu bài làm mất mốc | High | Accept | Task 1.4 |
| 3 | Mốc trong bản chụp đi với video mới (hai lượt phản biện cùng nêu) | High | Accept | Task 1.4 |
| 4 | Video phát muộn đè lên nguồn dự phòng | High | Accept | Task 2.1, 2.3 |
| 5 | Ghi âm không loại trừ được nút phát của YouTube | High | Accept | Task 2.3 |
| 6 | Bị chặn tự phát bị coi là nguồn hỏng | High | Accept | Task 2.1, 2.3 |
| 7 | Mốc cũ làm dừng sớm khi phát lại cùng câu hoặc câu chồng nhau | High | Accept | Task 2.1 |
| 8 | Đề tự luyện nhiều phần dùng video của phần 1 | Medium | Accept | Task 1.4 |
| 9 | Route PATCH trạng thái bị bỏ sót | Medium | Accept | Task 1.4 |
| 10 | Mốc sửa trên staging bị seed ghi đè | Medium | Accept | Task 4.3 |
| 11 | Rủi ro lùi bản bị nói nhẹ | Medium | Accept | Task 4.3 |
| 12 | MP3 theo câu không có element và không xử lý lỗi | Medium | Accept | Task 2.3 |
| 13 | «Nghe mẫu» bị khóa khi không có giọng máy; mất bàn phím sau khi bấm video | Medium | Accept | Task 2.3 |
| 14 | Số đếm 204 bài cố định trong test | Medium | Accept | Task 4.1 |

## Advisory

- Cổng plan: CONDITIONAL (`kongming`). Năm điều kiện đã đưa vào Task 2.1, 2.3, 4.1 và quyết định số 1.

## Validation Log

### Session 1 — 2027-01-02
Không hỏi người dùng vì lượt chạy tự động và issue đã chốt phạm vi; các lựa chọn tự quyết nằm ở "Decisions taken without asking".
- **Verified:** admin được phục vụ tại `/platform` bởi worker `lms`; PUT ghi cả thư viện và bản sao trong một batch; lượt làm đọc câu hỏi từ bản chụp và media từ đề hiện hành; `assignment_prompt` có 32 cột nên thêm một cột vẫn dưới 100 bind mỗi lượt ba dòng.
- **Whole-plan consistency sweep:** không còn chỗ nào nhắc `youtube_id` hay worker admin như đích sửa; không còn mâu thuẫn mở.
