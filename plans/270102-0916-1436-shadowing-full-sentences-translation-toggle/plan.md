---
title: "Shadowing: hiện đủ câu và bật/tắt bản dịch cho cả bài"
description: "Danh sách câu hiện trọn câu kèm bản dịch, một nút «Bản dịch» cho cả bài được nhớ trên trình duyệt, danh sách tự cuộn tới câu đang luyện"
status: completed
priority: P1
effort: "2 phases"
branch: "vinh19410/feat-shadowing-hien-du-cau-va-bat-tat-ban-dich-c"
tags: [shadowing, ui, packages-ui]
created: 2027-01-02
---

# Shadowing: hiện đủ câu và bật/tắt bản dịch cho cả bài

Nguồn: issue #1436. Ship: beta (`develop` → staging). Chỉ sửa giao diện: không migration, không đổi API.

## Outcome

Học viên đọc được trọn câu và bản dịch của mọi câu ngay trong danh sách, và ẩn/hiện toàn bộ bản dịch bằng một lần bấm. Lựa chọn giữ nguyên khi đổi câu và khi tải lại trang.

## Design

- **Một nơi sửa:** `ShadowingLessonWorkspace` (`packages/ui`) là component dùng chung của màn làm bài, màn xem lại của học viên và tab «Làm thử» của giáo viên. Cả ba đã truyền `translation` nên không phải sửa nơi gọi.
- **Nút «Bản dịch»:** nằm ở đầu danh sách, có `aria-pressed`, điều khiển cả danh sách lẫn câu đang luyện. Nút «Nghĩa tiếng Việt» bị gỡ. Nút ẩn khi không câu nào có bản dịch (chuỗi toàn khoảng trắng tính là không có).
- **Ghi nhớ:** khóa localStorage `teacher-os:shadowing-translation`, giá trị `on`/`off`. Chưa có giá trị, giá trị lạ hoặc storage bị chặn thì coi là bật. Chỉ ghi khi người dùng bấm. `/student` và `/teacher` cùng origin nên dùng chung lựa chọn trên một trình duyệt.
- **Video:** cả 13 bài thật đều có mốc và video nằm phía trên danh sách; đổi câu là video tự phát và trang có thể cuộn về video (`scrollVideoIntoView` của #1433, giữ nguyên). Mọi phép đo phải có bài kèm video.
- **Cuộn:** chỉ cuộn `<ol>`, không gọi `scrollIntoView` trên câu (hàm đó kéo cả trang).
  - «Đang thấy» nghĩa là nằm trọn trong phần `<ol>` còn lộ trên màn hình và không bị đầu trang hay video bám dính che, không chỉ trong khung `<ol>`. Phần lộ thấp hơn một câu thì thấy từ đầu câu là đạt. Nếu danh sách nằm ngoài màn hình thì tính theo khung `<ol>`.
  - Effect chỉ chạy khi `activeIndex` đổi hoặc khi danh sách vừa được dựng, không phụ thuộc mảng `sentences` (màn xem lại tạo mảng mới ở mỗi lần render).
  - Câu đang thấy thì danh sách đứng yên, để học viên bấm lại đúng câu đó được; vẫn ra lệnh cuộn tức thời tới vị trí hiện tại để hủy lần cuộn mượt dở. Câu chưa thấy thì đưa lên gần mép trên, chừa một phần câu trước. Cuộn mượt, trừ khi mới dựng danh sách hoặc máy bật giảm chuyển động.
  - Mấy câu cuối có thể kẹt dưới mép màn hình dù đã cuộn hết cỡ, nên chừa khoảng trống cuối danh sách vừa đủ rồi mới cuộn.
  - Người học tự cuộn danh sách (lăn chuột, vuốt, kéo thanh cuộn) thì ngừng bám câu đang luyện cho tới lần đổi câu kế tiếp.
  - Bấm «Bản dịch»: giữ yên câu đang luyện nếu đang bám, nếu không thì giữ câu đầu tiên đang thấy; khi đang bám thì căn lại để thấy trọn câu. `overflow-anchor: none` chỉ đặt trên `<ol>`.
  - Ở một cột, bản dịch của câu đang luyện nằm phía trên nút nên bấm nút làm trang xê dịch. Sau khi vẽ lại, đo độ lệch của nút và bù vào khung cuộn cha; trình duyệt có sẵn scroll anchoring thì độ lệch bằng 0.
  - Bề rộng `<ol>` đổi (xoay máy, đổi số cột) thì căn lại tức thời nếu đang bám.
- **Chiều cao vùng cuộn:** một công thức cho mọi màn: `clamp(16rem, 55dvh, 36rem)`. Ở 375×812 và 768×1024, video bám dính cùng cả khối danh sách vừa một màn hình; ở 1440×900 danh sách gần như lộ hết dưới video; điện thoại xoay ngang còn 256px. Cột danh sách rộng hơn khi khung đủ chỗ.
- **Không có bản dịch:** không dựng phần tử nào, nên không có khoảng trống.

## Decisions taken without asking

1. Trên điện thoại nút vẫn ở đầu danh sách, tức là nằm dưới phần luyện, đúng như issue ghi. Không thêm nút thứ hai vì issue yêu cầu tránh hai nút cùng chức năng.
2. Mặc định bật, theo đề xuất của issue.
3. Danh sách «Câu cần luyện thêm» ở màn Tổng kết giữ nguyên vì issue không nhắc tới.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Danh sách, nút bật/tắt và cuộn](./phase-01-list-and-toggle.md) | - | Completed |
| 2 | [E2E, kiểm tra giao diện, changelog](./phase-02-verify-ui.md) | 1 | Completed |

## Success Criteria

- [x] AC1: Đọc được trọn câu và bản dịch của mọi câu mà không phải bấm vào từng câu.
- [x] AC2: Một lần bấm ẩn hoặc hiện toàn bộ bản dịch; giữ nguyên khi đổi câu và khi tải lại trang.
- [x] AC3: Bài 40 câu «Talking About Your Job» cuộn mượt, câu đang luyện luôn nằm trong vùng nhìn thấy, kể cả khi có video phía trên; việc cuộn danh sách không kéo trang theo.
- [x] AC4: Bài không có bản dịch hiển thị bình thường, không có nút; câu thiếu bản dịch không để khoảng trống.
- [x] AC5: Màn xem lại và tab «Làm thử» giống màn làm bài.
- [x] AC6: Có test cho nút bật/tắt, việc ghi nhớ và câu thiếu bản dịch.
- [x] AC7: Kiểm tra 1440×900, 768×1024, 375×812, light và dark (thêm 812×375, 1280×720, 720×800). Kết quả `pnpm design:compare` ghi trong PR.
- [x] AC8: Số thứ tự, huy hiệu điểm và trạng thái đạt/cần luyện của từng câu không đổi.

## Risks

| Rủi ro | Cách xử lý |
|---|---|
| Bản dịch giờ xuất hiện hai lần (danh sách và câu đang luyện) làm `getByText` cũ báo trùng | Chạy test ui/student/web; sửa spec E2E `shadowing-lesson.spec.ts` |
| jsdom không có layout nên test đơn vị không chứng minh được cuộn | Test đơn vị cho phép tính vị trí bằng khung giả; đo thật bằng Chromium với bài 40 câu |
| Danh sách cao lên đẩy video hoặc phần luyện | Danh sách ở cột riêng, `items-start`; xem ảnh ở 3 viewport |
| Safari iOS không có máy để thử | Giả lập trong Chromium bằng cách tắt `overflow-anchor` của trang; nêu trong POT là cần thử trên iPhone |

Lùi lại: revert một commit. Khóa localStorage còn sót lại vô hại.

## Red Team Review

Hai lượt soát độc lập trước khi viết code: red-team (giả định + bảo mật/lỗi) và `kongming` (CONDITIONAL, 3 điều kiện). 8 phát hiện: 3 High, 5 Medium. Nhận cả 8, không phát hiện nào đảo quyết định của issue.

| # | Mức | Phát hiện | Xử lý |
|---|---|---|---|
| F1 | High | Có video thì câu đang luyện rơi dưới mép màn hình 1440×900 | Tính vùng thấy theo màn hình; `clamp(16rem, 55dvh, 36rem)`; AC3 trả về đúng lời issue |
| F2 | High | `scrollY` không đổi là phép thử sai | Đo vị trí thẻ luyện và câu đang luyện; đổi câu bằng phím |
| F3 | High | Điện thoại xoay ngang chỉ còn khoảng 200px | Sàn 16rem; thêm lượt kiểm 812×375 |
| F4 | Medium | «Làm thử» có thanh phụ nên đáy danh sách bị cắt | Công thức mới dư chỗ; chạy thêm spec parity |
| F5 | Medium | Bật bản dịch hoặc xoay máy đẩy câu ra khỏi khung | Căn lại sau khi giữ chỗ; theo dõi bề rộng. Bỏ phần chờ font: bài luôn mở ở câu 1 nên vị trí cuộn là 0 |
| F6 | Medium | Mảng `sentences` mới ở màn xem lại | Effect chỉ theo `activeIndex`; có test |
| F7 | Medium | Chụp POT ghi đè ảnh cũ, thiếu dark | Chụp ra thư mục tạm, chép đủ 6 ảnh |
| F8 | Medium | Nút trượt khỏi ngón tay trên Safari | Bù độ lệch vào khung cuộn cha |

Kiểm tra toàn plan: không còn nhắc `60dvh`, `10.5rem` hay `scrollY không đổi` ngoài bảng này.

## Thay đổi trong lúc làm

Đo trên Chromium và review code tìm ra các điểm plan chưa tính, đều đã sửa và có test đỏ trước:

- Màn hình cao 720px: phần danh sách còn lộ thấp hơn một câu dài.
- Hai câu cuối của bài 40 câu không cuộn lên được.
- Video bám dính che đầu danh sách ở cửa sổ hẹp và thấp (720×800), hoặc khi có dòng báo dưới video.
- Bấm nút hai lần liền nhau, hoặc đang cuộn trang thì bấm, làm trang xê dịch.

Giới hạn còn lại: ở cửa sổ hẹp và thấp, nếu trang đang cuộn hết cỡ thì câu đầu bài vẫn nằm sau video, vì danh sách không cuộn lên quá câu đầu; cuộn trang lên là thấy. Chưa thử trên iPhone thật.

## Validation Log

Phiên 1 (2027-01-02): các khẳng định về nơi gọi, dữ liệu, phím tắt, quy ước khóa localStorage và test cũ đã được đối chiếu với code, không khẳng định nào sai sau khi sửa. Không hỏi người dùng: issue đã chốt vị trí nút, mặc định bật và phạm vi; phần còn lại là chi tiết kỹ thuật. Kết luận: đủ điều kiện triển khai.

<!-- slug: 1436-shadowing-full-sentences-translation-toggle -->

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T10:00:52.427Z (PreCompact)
Branch: vinh19410/feat-shadowing-hien-du-cau-va-bat-tat-ban-dich-c at 7e7c343e

Plan phases (from the plan checkboxes): 0 of 3 complete
- phase-01-list-and-toggle.md: pending
- phase-02-verify-ui.md: pending
- plan.md: not started (0/8)

Open steps in plan.md:
- open: AC1: Đọc được trọn câu và bản dịch của mọi câu mà không phải bấm vào từng câu.
- open: AC2: Một lần bấm ẩn hoặc hiện toàn bộ bản dịch; giữ nguyên khi đổi câu và khi tải lại trang.
- open: AC3: Bài 40 câu «Talking About Your Job» cuộn mượt, câu đang luyện luôn nằm trong vùng nhìn thấy, kể cả khi có video phía trên; việc cuộn danh sách không kéo...
- open: AC4: Bài không có bản dịch hiển thị bình thường, không có nút; câu thiếu bản dịch không để khoảng trống.
- open: AC5: Màn xem lại và tab «Làm thử» giống màn làm bài.
- more open steps: 3

Uncommitted files: 20
- CHANGELOG.md
- apps/e2e/specs/shadowing-lesson.spec.ts
- packages/ui/src/components/quiz/shadowing-lesson-workspace.test.tsx
- packages/ui/src/components/quiz/shadowing-lesson-workspace.tsx
- packages/ui/src/components/quiz/shadowing-sentence-list.test.tsx
- packages/ui/src/components/quiz/shadowing-sentence-list.tsx
- packages/ui/src/components/quiz/use-sentence-list-scroll.ts
- packages/ui/src/components/quiz/use-shadowing-translation.ts
- plans/270102-0916-1436-shadowing-full-sentences-translation-toggle/phase-01-list-and-toggle.md
- plans/270102-0916-1436-shadowing-full-sentences-translation-toggle/phase-02-verify-ui.md
- plans/reports/1436-review-1440.png
- plans/reports/1436-student-1440-dark.png
<!-- agentkit:progress:end -->
