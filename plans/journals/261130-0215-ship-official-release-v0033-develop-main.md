# Journal: Chuẩn bị official release v0.0.33 (`develop` → `main`)

- **Date:** 2026-11-30 02:15 (Europe/London)
- **Severity:** Medium
- **Component:** Release `develop` → `main` (study-packs, student, web, lms, payments, db migrations)
- **Review:** `plans/reports/code-reviewer-261130-0200-release-v0033-review.md`
- **Status:** Ongoing — gate local xong, PR release chưa tạo, chưa merge

## Đã gom vào release

`git log origin/main..HEAD --no-merges` cho 9 thay đổi: #1075 (thay First Step/GT2 bằng 73 bài tự học), #1077 (cờ yt-dlp EJS cho đồng bộ audio YouTube), #1069, #1070, #1068 (UX lms/giáo viên), #1065 (chặn mirror writing cũ ghi đè khi resume), #1053 (index `lesson(date, status)`), #1067 (khớp chuyển khoản VA thiếu tiền tố TKP), #1081 (redesign panel chấm placement).

Có 2 migration D1 mới, forward-only, chỉ thêm index: `0102_teacher_page_read_indexes.sql`, `0103_lesson_date_status_idx.sql`. Chỉ là index nên rủi ro thấp. Dù vậy release có migration thì người dùng phải backup D1 trước khi merge vào `main`.

## Gate local trên tree đã merge

- `pnpm check-types`: 14/14 pass.
- `pnpm test`: exit 0. Số test pass: server 1954 (+1 expected fail), web 2688, student 857, api 651 (+1 skipped), ui 446, admin 258, auth 143, db 112, lms 58, infra 54.
- Build: 7/7.
- `biome check .`: 1 error, nằm ở `docs/self-study-data/GT2/links.json`. File này bị gitignore nên CI không thấy. Không sửa, vì sửa file local ngoài scope chỉ để làm đẹp gate thì sai.

## E2E local theo spec liên quan

- Lượt đầu (23 spec): 112 passed, 5 failed, 4 không chạy. Bốn lỗi là do hộp thoại `Kiểm tra đầu vào miễn phí`: spec placement phát hành đề cho org nhận lead trong `local.db` dùng chung, học viên org khác thấy qua fallback `LEAD_ORG_ID`. Chạy tách khỏi spec placement thì bốn lỗi hết.
- Lỗi thứ năm là lỗi thật từ #1069: trang chủ học viên dựng một `StudentShell` lúc tải và một cái khác khi có dữ liệu, nên mất focus bàn phím. Sửa bằng một khung chung; assertion mới đỏ trước khi sửa, 857 test của app học viên pass sau khi sửa.
- Spec footer sidebar giáo viên fail một lần vì đo DOM trước khi vẽ xong; thêm bước chờ, chạy lặp 3 lần được 18 passed.
- Sau khi sửa: nhóm 9 spec trang học viên và sidebar 47 passed, 1 failed (chính spec footer nói trên, đã sửa sau đó); `student-placement-test` 3 passed.

## Sự thật khó chịu

Review chấp thuận, không có Critical. Nhưng mục High là loại rủi ro dữ liệu mà gate xanh không bắt được. #1075 dùng lại exercise ID của First Step/GT2. Prompt đã materialize mà còn trỏ vào các ID đó thì có thể render nội dung mới dưới ngữ cảnh cũ. Chưa ai kiểm tra prompt của org nào còn trỏ vào ID tái sử dụng. Hơn 7200 test pass cũng không trả lời được câu hỏi này, vì nó là câu hỏi về dữ liệu production, không phải về code.

Bằng chứng từ GitHub run log làm chuyện này rối thêm. Ngày 2026-11-29, run `46251962133` đã promote study pack lên production (73 bài mới, parity ok). Giữa run 08:15 và run 10:20 UTC, pack production cũ xuất hiện với tên "IELTS Bridge", 62 item, 1 lớp đang active. Đổi tên bằng cách nào thì repo không ghi lại. Một thay đổi dữ liệu production không có dấu vết trong repo chính là thứ sẽ làm người tiếp theo mất cả đêm lần ngược.

Hai mục Medium:
1. Workflow đồng bộ audio truyền Cloudflare token của staging xuống tiến trình con `yt-dlp`. Token lộ rộng hơn mức cần.
2. Mirror writing offline có thể bị bỏ. #1065 sửa hướng ghi đè, nhưng vẫn còn đường mất bản nháp.

## Quyết định

Release tiếp tục, vì review chấp thuận và migration chỉ thêm index. Phương án dừng release cho tới khi audit xong prompt bị loại: lỗi ở dữ liệu production, nằm ngoài code đang ship, nên chặn 8 thay đổi không liên quan cũng không giảm được rủi ro đó. Đổi lại, việc audit phải được theo dõi như việc riêng, không được lặng lẽ bỏ qua.

## Bài học

- Tái sử dụng ID nội dung là thay đổi dữ liệu, không phải thay đổi code. Phải audit tham chiếu ở production trước khi promote, không phải sau.
- Mọi thao tác tay trên dữ liệu production (đổi tên pack) phải để lại dấu vết trong repo: journal, issue hoặc script.
- Khi hiện file gitignore trong output của `biome check .`, hãy đối chiếu với những gì CI thấy trước khi coi đó là regression.

## Bước tiếp theo

1. Full E2E chỉ chạy trên CI của PR release; theo dõi shard có spec placement chạy trước spec trang học viên.
2. Tạo PR release (gate E2E đầy đủ đầu tiên) và chờ CI xanh. Người dùng backup D1 production trước khi merge vào `main`.
3. Query production tìm prompt của org còn trỏ vào exercise ID First Step/GT2 tái sử dụng. Ghi lại cách pack cũ được đổi tên thành "IELTS Bridge". Người làm: maintainer, trước khi đóng release.
4. Mở issue cho 2 mục Medium (thu hẹp phạm vi token với `yt-dlp`, đường mất mirror writing offline).
