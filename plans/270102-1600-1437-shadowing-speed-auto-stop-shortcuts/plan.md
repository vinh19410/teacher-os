---
title: "Shadowing: 8 mức tốc độ, tự động dừng và bảng phím tắt"
description: "Học viên chỉnh tốc độ 0.25×–2×, chọn dừng cuối câu hay phát liền mạch, và luyện trọn bài bằng bàn phím với phím tự đổi được."
status: in-progress
priority: P2
effort: "1d"
issue: 1437
branch: vinh19410/feat-shadowing-mo-rong-toc-do-them-tu-dong-dung
tags: [feature, frontend]
blockedBy: []
blocks: []
created: 2027-01-02
---

# Shadowing: 8 mức tốc độ, tự động dừng và bảng phím tắt

## Overview

Nguồn: issue #1437. Phụ thuộc #1433 đã có trên `develop` (ff4abd35). Chỉ sửa `packages/ui`, spec E2E và tài liệu. Không đổi API, không migration.

## Key Decisions

- **Cài đặt là một khóa localStorage** `teacher-os:shadowing-settings` chứa `{ rate, loops, autoStop, keys }`. Phần thuần ở `packages/ui/src/lib/shadowing-settings.ts`, hook ở `components/quiz/use-shadowing-settings.ts`. Mỗi trường được kiểm riêng; trường hỏng lấy mặc định, các trường khác giữ nguyên. Khi ghi thì đọc lại bản đang lưu rồi mới vá, để hai tab không xóa lựa chọn của nhau.
- **Menu tốc độ là `<select>` gốc.** Bài còn nằm trong modal «Làm thử» có bẫy focus và z-index riêng; `<select>` không cần portal và mở bộ chọn gốc trên điện thoại. Số lượt lặp giữ dạng nút.
- **Giọng máy:** `utterance.rate = rate × 0.95`, không còn sàn 0.5 (chỉ chặn trong khoảng 0.1–2). Giữ 0.95 để 1× nghe như cũ. Tốc độ mới có hiệu lực từ lượt phát kế tiếp, kể cả lượt lặp kế tiếp.
- **Focus sau khi dùng thanh điều khiển:** bấm bằng chuột vào bất kỳ nút nào trên thanh này thì focus về khung bài, để `Space` không bấm lại nút đó. Dùng bàn phím thì focus ở lại, `Esc` đưa về khung bài. Quy tắc «không chạy khi đứng trên nút» giữ nguyên.
- **Liền mạch thật, không dừng rồi tua.** Khi hết câu, bộ phát hỏi trang câu kế tiếp. Khoảng cách tính **giữa hai mốc** (`next.startMs - current.endMs`), không tính từ vị trí hiện tại, vì giờ hẹn trễ ở 2× trông giống mốc chồng nhau. Chồng nhau không quá 100 ms và khoảng trống nghe không quá 2 giây **theo giờ thật** (`gap / rate`) thì media chạy tiếp, chỉ đổi mốc cuối; ngoài khoảng đó thì dừng rồi tua, đúng thứ tự lệnh đang dùng khi bấm câu khác. (Bài thật có khoảng trống từ 0 đến 13 giây.)
- **Lặp trước, rồi mới dừng hoặc sang câu.** Câu kế tiếp cũng được lặp đủ số lượt đang chọn.
- **Câu không có mốc trong bài có mốc** đọc bằng giọng máy rồi bài chạy tiếp. Bài không còn giọng gốc (chưa từng có, hoặc video và MP3 đều hỏng) thì ẩn công tắc và luôn dừng cuối câu.
- **Đang gõ dở thì dừng ở cuối câu** dù công tắc đang tắt: focus nằm trong biểu mẫu gõ, có chữ chưa chấm, hoặc đang chờ tự đánh giá bản vừa ghi. Nếu không, chữ bị xóa hoặc bị chấm vào câu sau.
- **Không sang câu** khi đang ở «Tổng kết», khi hộp thoại nộp bài, thoát hay xóa tiến độ đang mở.
- **Câu không có nguồn phát nào** (không mốc, trình duyệt không có giọng máy) thì bỏ qua, sang câu phát được kế tiếp.
- **Kéo thanh thời gian của YouTube ra ngoài câu** vẫn là nghe tự do như hiện nay: danh sách không bám theo nữa. Giới hạn được chấp nhận.
- **Phím mặc định:** `Space`, `←`, `→`, `R` giữ nguyên; thêm `P` (phát lại câu từ đầu) và `L` (nghe lại bản ghi). Cả ba chữ cái không phải nguyên âm, nên bộ gõ Telex không biến chúng thành dấu.
- **Đổi phím:** nhận một ký tự nhìn thấy được, `Space`, `←`, `→`. Từ chối phím của trình duyệt (`Tab`, `Enter`, `Esc`, phím cuộn, phím F, `/` và `'` của Firefox) và mọi tổ hợp Ctrl/Cmd/Alt. Trùng phím thì báo tên thao tác đang giữ và không đổi.
- **Đóng bảng «Phím tắt» luôn trả focus về khung bài**, để phím vừa đổi chạy ngay.
- **Trả bàn phím từ iframe:** đã trả khi trạng thái video đổi; thêm lúc chuột rời video, cho trường hợp bấm vào nút âm lượng hay cài đặt.

## Phases

| # | Phase | Depends | Status |
|---|-------|---------|--------|
| 1 | [Cài đặt được nhớ và 8 mức tốc độ](./phase-01-speed-and-settings.md) | - | Completed |
| 2 | [Tự động dừng và phát liền mạch](./phase-02-auto-stop.md) | 1 | Completed |
| 3 | [Phím tắt](./phase-03-shortcuts.md) | 1, 2 | Completed |
| 4 | [Bằng chứng và tài liệu](./phase-04-proof-and-docs.md) | 1, 2, 3 | In Progress |

## Success Criteria

- [ ] AC1: Cả 8 mức hoạt động trên video và MP3; giọng máy nhận ba tốc độ khác nhau ở 0.25×, 0.5×, 1× (test), và nghe khác nhau rõ (người nghe trên staging).
- [x] AC2: Tắt «Tự động dừng» thì bài phát từ câu đầu đến câu cuối, danh sách chuyển theo.
- [x] AC3: Nghe, ghi âm, nghe lại, sang câu trọn bài chỉ bằng bàn phím.
- [x] AC4: Đổi phím có hiệu lực ngay và còn sau khi tải lại trang.
- [x] AC5: Không phím tắt nào chạy khi đang gõ trong ô «Gõ lại câu bạn vừa nói».
- [x] AC6: Có test cho tốc độ, tự động dừng kết hợp lặp, trùng phím, dữ liệu lưu bị hỏng.
- [x] AC7: Không tràn ở 375×812, 768×1024, 1440×900, sáng và tối.

## Risks

- **Giọng máy có thể tự giới hạn tốc độ.** Chuẩn Web Speech cho phép từng giọng chặn riêng. Test chỉ chứng minh giá trị gửi đi; phải nghe thử trên staging.
- **Chrome tự cắt giọng mạng của Google sau khoảng 15 giây** (theo nhiều báo cáo, chưa rõ đã sửa chưa). Dưới 0.75× thì chọn giọng không thuộc nhóm này nếu máy có. Không thử được ở môi trường headless; cần nghe thử trên staging, ghi trình duyệt, hệ điều hành và tên giọng.
- **Xung đột merge:** #1435 và #1438 đang mở worktree trên cùng màn hình. Giảm va chạm bằng cách đưa phần mới ra tệp riêng; rebase lên `origin/develop` trước khi ship.
- **Rollback:** lùi Worker là đủ. Khóa localStorage mới bị bản cũ bỏ qua.

## Red Team Review

### Session — 2027-01-02

**Findings:** 17 từ hai reviewer và 8 từ kongming (CONDITIONAL). Trùng nhau thì gộp. Bỏ góc nhìn bảo mật: thay đổi chỉ ở client, không có API hay dữ liệu của người khác.

| Finding | Severity | Disposition | Applied to |
|---|---|---|---|
| Nối câu theo vị trí hiện tại làm câu sát nhau bị tua lại | High | Accept: tính giữa hai mốc | Phase 2 |
| Chữ đang gõ bị xóa hoặc chấm vào câu sau | High | Accept | Phase 2 |
| Phím bấm lúc chuyển câu tác động câu cũ | High | Accept: mọi thao tác đọc ref | Phase 2 |
| Focus kẹt ở nút sau khi dùng thanh điều khiển | High | Accept | Phase 1 |
| Giọng mạng bị cắt ở 15 giây, im lặng tới 68 giây | High | Accept: đổi giọng dưới 0.75×, hủy câu kẹt, không sang câu khi hết giờ chờ | Phase 1, 2 |
| Nhánh tua phải dừng trước | Medium | Accept | Phase 2 |
| 2 giây media thành 8 giây ở 0.25× | Medium | Accept: tính theo giờ thật | Phase 2 |
| Bài chạy tiếp sau «Tổng kết» và hộp thoại | Medium | Accept | Phase 2, 3 |
| Câu không có nguồn phát | Medium | Accept: bỏ qua câu đó | Phase 2 |
| Bộ đếm lỗi MP3, closure cũ, tự cuộn trang | Medium | Accept | Phase 2 |
| localStorage rò giữa các test; thiếu `design:compare` | Medium | Accept | Phase 1, 4 |
| `Space` nhả ra bấm lại nút «Đổi» | Medium | Accept: chặn luôn `keyup` | Phase 3 |
| Kéo thanh thời gian thì danh sách không bám theo | Medium | Reject: giữ hành vi hiện nay, ghi thành giới hạn | plan.md |
| Hỏi `speechSynthesis.speaking` định kỳ | Medium | Reject: đổi giọng đã tránh nguyên nhân | - |
| Danh sách không tự cuộn theo câu | Medium | Reject: đã có `useSentenceListScroll` tại `shadowing-sentence-list.tsx:57` | - |

### Whole-Plan Consistency Sweep
- Đã đọc lại plan.md và bốn phase file; không còn mâu thuẫn.

## Validation Log

### Session 1 — 2027-01-02

Không có câu hỏi phải dừng chờ người dùng: phím mặc định, mức 2 giây và cách xử lý câu không mốc đều đảo lại được, và được nêu trong PR. Verification (Standard, lấy từ red-team): mọi tệp, hàm và số liệu trong plan đã khớp code. Failed 0.

<!-- agentkit:progress:start -->
## Progress snapshot (AgentKit)

Written by an AgentKit hook; edits inside this block are replaced.
Updated: 2027-01-02T17:28:12.850Z (PreCompact)
Branch: vinh19410/feat-shadowing-mo-rong-toc-do-them-tu-dong-dung at b7400de1

Plan phases (from the plan checkboxes): 4 of 5 complete
- phase-01-speed-and-settings.md: completed
- phase-02-auto-stop.md: completed
- phase-03-shortcuts.md: completed
- phase-04-proof-and-docs.md: completed
- plan.md: in progress (6/7)

Open steps in plan.md:
- open: AC1: Cả 8 mức hoạt động trên video và MP3; giọng máy nhận ba tốc độ khác nhau ở 0.25×, 0.5×, 1× (test), và nghe khác nhau rõ (người nghe trên staging).

Uncommitted files: 18
- CHANGELOG.md
- plans/270102-1600-1437-shadowing-speed-auto-stop-shortcuts/phase-01-speed-and-settings.md
- plans/270102-1600-1437-shadowing-speed-auto-stop-shortcuts/phase-02-auto-stop.md
- plans/270102-1600-1437-shadowing-speed-auto-stop-shortcuts/phase-03-shortcuts.md
- plans/270102-1600-1437-shadowing-speed-auto-stop-shortcuts/phase-04-proof-and-docs.md
- plans/journals/270102-1437-shadowing-speed-shortcuts.md
- plans/reports/1437-controls-1440-dark.png
- plans/reports/1437-controls-1440-light.png
- plans/reports/1437-controls-375-dark.png
- plans/reports/1437-controls-375-light.png
- plans/reports/1437-controls-768-dark.png
- plans/reports/1437-controls-768-light.png
<!-- agentkit:progress:end -->
