---
title: "Shadowing: chế độ xem video và ẩn transcript"
description: "Tab «Xem» phát trọn video với phụ đề chạy theo, nút ẩn transcript cho cả «Xem» và «Luyện», công tắc video lớn"
status: completed
priority: P1
effort: "2 phases"
branch: "vinh19410/feat-shadowing-them-che-do-xem-video-va-an-trans"
tags: [shadowing, ui, packages-ui]
issue: 1438
created: 2027-01-02
---

# Shadowing: chế độ xem video và ẩn transcript

Nguồn: issue #1438. Ship: beta (`develop` → staging). Chỉ sửa giao diện: không migration, không đổi API. Phụ thuộc #1433 đã có trên `develop` (`ff4abd35`).

## Outcome

Học viên xem trọn video với phụ đề chạy theo trước khi luyện, và ẩn được lời thoại để tự thử nghe.

## Design

- **Một nơi sửa:** `ShadowingLessonWorkspace` dùng chung cho màn làm bài, màn xem lại và «Làm thử» của giáo viên. Không sửa nơi gọi.
- **Cùng một iframe:** `ShadowingVideoPanel` giữ nguyên vị trí trong cây React ở cả ba chế độ. Bố cục đổi bằng CSS. Khung bọc là `flex flex-col` (video bám dính cần khung cha cao hơn nó; ô lưới thì không cho bám dính) và chỉ thành lưới hai cột từ `@[760px]/workspace` ở «Xem» khi đang hiện transcript: video và phụ đề bên trái, danh sách câu bên phải.
- **Phát liền mạch:** `YoutubeEmbedController` thêm `playFrom(startMs)` và `resume()`. `playFrom` dùng lại bước tua của `playSegment` (chờ tới nơi, báo chậm, báo chặn, phát lại khi trình nhúng sẵn sàng) với `endMs: null`; tới nơi thì bỏ đoạn đang giữ để video chạy tự do, không hẹn giờ dừng. Không gửi tốc độ. `resume` chính là `playFrom` từ chỗ đang dừng, hoặc từ 0 khi video đã hết, nên cũng xóa cờ `settling` và có đủ báo chặn.
- **Bám theo video:** hook `useShadowingWatch` đọc `currentMs()` mỗi 100 ms và chỉ ghi khi trạng thái là `playing`; lúc khác không bao giờ đổi câu. Câu hiện tại là câu có `startMs` lớn nhất không vượt quá vị trí, nên khoảng lặng giữ câu vừa nói. Trước câu đầu thì cờ `lineShown` tắt: chưa có phụ đề, danh sách không tô câu nào. Tua tới sớm hơn mốc tối đa 500 ms vẫn tính là câu vừa chọn.
- **Câu không có mốc:** ở «Xem», hàng đó bị khóa và `←/→` bỏ qua. Đã qua `endMs` mà câu kế tiếp không có mốc thì bỏ trống phụ đề.
- **Nguồn sự thật:** vẫn là `currentIdx` của workspace; «Xem» chỉ ghi vào đó. Chuyển sang «Luyện» vì vậy vào đúng câu.
- **Đổi tab:** `changeView` là nơi duy nhất đổi tab. Vào «Xem»: `resetSentenceUi()` (dừng âm thanh, hủy ghi âm, xóa ô gõ và lời nhắc tự đánh giá), tốc độ về 1×. Rời «Xem»: dừng video, trả tốc độ của «Luyện».
- **Lần phát đầu sau khi vào:** luôn từ đầu câu đang luyện, không phải từ chỗ video dừng (câu kết thúc sát câu sau nên video có thể đã nằm ở câu sau). Câu 1 mà video chưa từng tới đó thì từ giây 0. Bấm tab bằng chuột thì phát ngay; đi qua bằng mũi tên thì không. `Enter`/`Space` trên tab «Xem» đang chọn là phát/dừng.
- **Điều khiển ở «Xem»:** nút «Phát video»/«Tạm dừng» dưới video, vẫn có khi ẩn transcript. `Space` phát/dừng, `←/→` tới câu trước/sau; `R` không có tác dụng. Bấm tab hay câu bằng chuột thì trả focus về khung bài để phím tắt chạy; bằng bàn phím thì giữ focus.
- **Nhóm tab:** tách `ShadowingViewTabs`, roving `tabIndex`, `←/→/Home/End` chuyển cả lựa chọn và focus.
- **Khung video ở «Xem»:** có lời báo riêng cho bị chặn, chậm, đã tắt và hỏng; không mời đổi sang MP3 hay giọng máy; có «Thử lại video»/«Bật lại video».
- **Phụ đề:** theo công tắc «IPA» của câu đang luyện (nút có ngay trên phụ đề) và «Bản dịch». IPA tải ở cả «Xem». Không đặt `aria-live` vì sẽ đọc đè lên video.
- **Ẩn transcript:** gỡ khỏi DOM chứ không giấu bằng CSS. «Xem»: gỡ phụ đề và danh sách. «Luyện»: gỡ danh sách. Cả hai: gỡ chữ trong khung toàn bài, audio vẫn nghe được; bài không có audio thì gỡ cả khung. «Tổng kết»: «Câu cần luyện thêm» chỉ ghi số câu. Nút nằm cùng hàng với thanh tiến độ và có ở cả ba tab, để luôn bật lại được. Khi danh sách bị gỡ ở «Luyện», nút «Bản dịch» chuyển lên thẻ luyện. Phụ đề của chính YouTube cũng bị tắt (`setCaptionsOff`), vì trình duyệt tiếng Anh được YouTube tự bật phụ đề máy.
- **Video lớn:** công tắc ở «Luyện», hiện từ bề rộng khung 600px. Trần chiều cao: 60dvh ở «Luyện» để còn thấy thẻ luyện, `100dvh - 19rem` ở «Xem» để còn thấy nút phát.
- **Ghi nhớ:** `useStoredFlag` với khóa `shadowing-transcript-hidden` và `shadowing-video-large`, mặc định tắt. Tab không được nhớ.

## Decisions taken without asking

1. Phụ đề ở «Xem» là chữ thường, không bấm tra từ: issue không yêu cầu và câu đổi liên tục dưới con trỏ.
2. Bài có mã video nhưng không câu nào có mốc thì không có tab «Xem», vì hiện tại bài đó cũng không hiện video.
3. «Xem» luôn vào ở 1×, không có nút tốc độ riêng; đổi tốc độ bằng menu của YouTube.
4. Đổi qua lại «Xem» thì file «Audio toàn bài» đang nghe dở về đầu. Giữ được vị trí thì phải xếp khung này bằng CSS, làm thứ tự bàn phím lệch với thứ tự nhìn thấy.
5. Lượt ghi âm đã nói xong và đang chấm khi chuyển sang «Xem» vẫn được tính, vì đó là lượt luyện thật.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Trình phát, chế độ xem, ẩn transcript](./phase-01-watch-mode.md) | - | Completed |
| 2 | [E2E, kiểm tra giao diện, tài liệu](./phase-02-verify-ui.md) | 1 | Completed |

## Success Criteria

- [x] AC1: Xem trọn trailer Kiki, phụ đề và danh sách chuyển đúng cả 12 câu, lệch không quá 300 ms.
- [x] AC2: Ẩn transcript thì không còn lời thoại của câu khác trong DOM.
- [x] AC3: Chuyển qua lại «Xem»/«Luyện» giữ đúng câu và cùng một phần tử iframe, không tải lại.
- [x] AC4: Xem hết video mà không luyện thì không có lệnh ghi tiến độ nào.
- [x] AC5: Bài không có video không có tab «Xem» và hoạt động như cũ.
- [x] AC6: Ba tab dùng được bằng bàn phím; đúng ở 1440×900, 768×1024, 375×812, light và dark.
- [x] AC7: Có test cho ba tab, đồng bộ phụ đề, ẩn transcript và việc không ghi tiến độ khi xem.
- [x] AC8: Trạng thái ẩn transcript và video lớn còn sau khi tải lại; mở bài luôn vào «Luyện».

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T16:22:19.286Z (Stop)
Branch: vinh19410/feat-shadowing-them-che-do-xem-video-va-an-trans at 5f72d7c8

Plan phases (from the plan checkboxes): 0 of 3 complete
- phase-01-watch-mode.md: pending
- phase-02-verify-ui.md: pending
- plan.md: not started (0/8)

Open steps in plan.md:
- open: AC1: Xem trọn trailer Kiki, phụ đề và danh sách chuyển đúng cả 12 câu, lệch không quá 300 ms.
- open: AC2: Ẩn transcript thì không còn lời thoại của câu khác trong DOM.
- open: AC3: Chuyển qua lại «Xem»/«Luyện» giữ đúng câu và cùng một phần tử iframe, không tải lại.
- open: AC4: Xem hết video mà không luyện thì không có lệnh ghi tiến độ nào.
- open: AC5: Bài không có video không có tab «Xem» và hoạt động như cũ.
- more open steps: 3

Uncommitted files: 16
- CHANGELOG.md
- DESIGN.md
- apps/e2e/specs/shadowing-lesson.spec.ts
- packages/ui/src/components/quiz/shadowing-ipa-toggle.tsx
- packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx
- packages/ui/src/components/quiz/shadowing-sentence-list.tsx
- packages/ui/src/components/quiz/shadowing-video-panel.tsx
- packages/ui/src/components/quiz/use-shadowing-segment.ts
- packages/ui/src/lib/youtube-embed.test.ts
- packages/ui/src/lib/youtube-embed.ts
- apps/e2e/specs/zz-real-trailer.spec.ts
- packages/ui/src/components/quiz/shadowing-lesson-media.tsx
<!-- agentkit:progress:end -->

## Red Team Review

Hai người đánh giá độc lập: `code-reviewer` (giả định, tình huống hỏng) và `kongming` (Advisory verdict: CONDITIONAL). Góc nhìn bảo mật được thay bằng tình huống hỏng vì thay đổi không chạm dữ liệu hay quyền.

| # | Mức | Phát hiện | Kết quả |
|---|-----|-----------|---------|
| 1 | High | «Chỉ đổi khi khác lần đọc trước» làm phụ đề kẹt ở câu sai | Nhận: chỉ ghi khi `playing` |
| 2 | High | Phím tắt không chạy sau khi bấm tab hoặc câu; không có nút dừng | Nhận: trả focus, thêm nút phát/dừng |
| 3 | High | Ô gõ của câu cũ bị chấm cho câu mới; video chạy tiếp khi rời «Xem» | Nhận: `changeView` |
| 4 | High | Lượt đang chấm vẫn ghi điểm khi vào «Xem» | Bác: lượt đó đã nói xong trước khi xem, và hủy nó còn làm mất điểm khi học viên bấm «Câu sau» ngay (`use-shadowing-speech.ts:384`) |
| 5 | High | Bài chỉ có mốc ở một số câu | Nhận: khóa hàng, bỏ trống phụ đề |
| 6 | High | `resume` bị chính trình phát dừng lại | Nhận: dùng `playFrom` |
| 7 | Medium | Nút «Bản dịch» mất khi ẩn danh sách; IPA không tải ở «Xem» | Nhận |
| 8 | Medium | Lời báo của khung video sai ở «Xem» | Nhận |

Danh sách vẫn bám lại mỗi lần đổi câu, đúng yêu cầu «tự cuộn theo video».

## Validation Log

- Tier Light. Đã đối chiếu 10 khẳng định với mã nguồn qua hai lượt đánh giá; 3 khẳng định sai (#1, #6, #7) đã sửa ở Design.
- Không hỏi người dùng: không còn quyết định nào thay đổi phạm vi. Tốc độ 1× ở «Xem» là lựa chọn dễ đổi và đã ghi ở trên.
- Whole-plan sweep: Phase 1 đã theo Design mới; không còn mâu thuẫn.
