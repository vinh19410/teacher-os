# Changelog

Nhật ký thay đổi của **teacher-os**, group theo **ngày** (mới nhất lên đầu) thay vì theo version.

Quy ước khi cập nhật:

- Mỗi ngày làm việc tạo một mục `## YYYY-MM-DD`, các thay đổi trong ngày chia theo nhóm: `### Added` (tính năng mới), `### Changed` (thay đổi/sửa hành vi hiện có), `### Fixed` (sửa lỗi), `### Removed`, `### CI/Infra`, `### Docs`.
- Ghi kèm số issue/PR ở cuối dòng nếu có, ví dụ `(#216)`.
- Merge commit, commit format/style thuần và commit docs(plan) nhỏ không cần liệt kê — chỉ ghi ý nghĩa thay đổi cho người dùng/dev.
- **Lưu ý bảo mật:** nội dung từ `## YYYY-MM-DD` trở xuống được nhúng vào trang Nhật ký cập nhật của cổng giáo viên (`/teacher/changelog`, phục vụ qua static JS chunk); tuyệt đối không ghi secret, token, thông tin cá nhân (PII) hay chi tiết lỗ hổng bảo mật chưa vá.

---

## 2027-01-03

### Changed
- **Email hóa đơn ghi rõ khoản này trả cho những buổi nào (`apps/server`, `packages/api`):** với hóa đơn học phí lần 1 hoặc lần 2, email tạo hóa đơn và email nhắc học phí có thêm lần đóng, các buổi được học và lịch dự kiến. Lần 1 là buổi 1 đến buổi thi giữa kỳ, lần 2 là các buổi sau đó đến hết khóa. Lớp chưa có buổi giữa kỳ trong lịch thì email chỉ ghi lần đóng. Hóa đơn tự nhập số tiền giữ nguyên như cũ. (#1490)

### Fixed
- **Mở nhiều tab học viên cùng lúc không còn bị nhảy qua trang đăng nhập (`apps/student`, `packages/auth`):** tab đang tải vẫn vào thẳng trang của nó khi tab khác vừa nhận ra cùng học viên; nội dung đang hiện hoặc đang tải cũng không bị xóa. Đăng xuất hoặc đổi tài khoản ở tab khác vẫn được nhận ra như trước. (#1412)

## 2027-01-02

### Added
- **Gộp các bài Reading cùng bài đọc thành một bài (`apps/web`):** ở ngân hàng bài tập, chọn một bài Reading rồi bấm «Gộp bài». Hệ thống tìm các bài dùng cùng bài đọc; giáo viên chọn bài, sắp thứ tự nhóm câu, đặt tên, xem trước rồi tạo một bản nháp mới có một bài đọc và nhiều nhóm câu hỏi. Mỗi nhóm giữ hướng dẫn và đáp án riêng, số câu đánh nối tiếp. Bài gốc và bài đã giao không đổi. Hai bài có hai ngân hàng lựa chọn khác nhau thì chưa gộp được và màn hình nói rõ lý do. (#1446)
- **Shadowing phát video gốc trên YouTube theo từng câu (`apps/student`, `apps/web`, `apps/admin`, `apps/server`):** bấm một câu là video phát đúng đoạn đó rồi tự dừng, chỉnh tốc độ và lặp lại như trước. Video bị gỡ hay bị chặn thì bài tự chuyển sang file MP3 rồi giọng máy, học viên vẫn nộp bài được. 13 bài cũ của First Step (GT2) có giọng gốc cho từng câu, và có thêm bộ đề mẫu từ trailer *Kiki's Delivery Service*. Trong trang quản trị, admin dán link YouTube, lấy mốc và nghe thử từng đoạn. (#1433)
- **Xem trọn video và ẩn transcript trong bài Shadowing (`packages/ui`, `apps/student`, `apps/web`):** bài có video thì có thêm tab «Xem»: video phát liền mạch, câu đang nói hiện ngay bên dưới kèm bản dịch và phiên âm, danh sách câu tô sáng theo. Bấm một câu thì video nhảy tới đó; chuyển sang «Luyện từng câu» thì vào đúng câu đang xem. Xem video không tính là đã luyện. Nút «Ẩn transcript» giấu lời thoại để tự thử nghe, khi luyện thì chỉ giữ câu đang luyện. Nút «Video lớn» phóng to video lúc luyện. Hai lựa chọn này được nhớ trên trình duyệt. (#1438)
- **Phiên âm và tra từ ngay trong bài Shadowing (`apps/student`, `apps/web`, `apps/server`, `packages/ui`):** dưới mỗi từ của câu đang luyện có phiên âm IPA giọng Mỹ, và bấm vào một từ là hiện nghĩa tiếng Việt cùng nút nghe mà không rời bài. Nút «IPA» bật hoặc tắt phiên âm, riêng cho câu đang luyện và cho danh sách câu, và được nhớ cho lần sau. Từ không có dữ liệu thì để trống. Bài tính giờ vẫn khóa từ điển. Giọng máy và nhận diện giọng nói của bài Shadowing chuyển sang giọng Mỹ cho khớp phiên âm. Ô tra từ ở bài Reading và Listening cũng có nghĩa cho dạng viết tắt (`I'm`, `don't`) và dạng thêm `s` (`problems`). (#1434)
- **Tốc độ, phát liền mạch và phím tắt ở bài Shadowing (`apps/student`, `apps/web`, `packages/ui`):** có tám mức tốc độ từ 0.25× đến 2× cho video, file MP3 và giọng máy. Tắt «Tự động dừng» thì bài phát liền từ câu này sang câu khác và danh sách câu chạy theo; lặp đủ số lượt rồi mới sang câu. Nút «Phím tắt» mở bảng liệt kê các phím, cho đổi phím và khôi phục mặc định, có thêm phím `P` phát lại câu từ đầu và `L` nghe lại bản ghi của mình. Các lựa chọn được nhớ trên trình duyệt. (#1437)

- **Shadowing chấm phát âm theo phiên âm, và chấm được trên mọi trình duyệt (`apps/student`, `apps/web`, `apps/server`, `packages/ui`, `packages/api`):** mỗi từ có ba mức đúng, gần đúng và chưa đúng. Từ gần đúng được nửa điểm, kèm phiên âm cần đọc, phiên âm nghe được và chỗ lệch là nguyên âm hay phụ âm. Từ đồng âm không còn bị tính sai. Ngưỡng đạt của lượt mới là 80%; bài đã làm giữ nguyên điểm, trạng thái và màu. Trình duyệt không tự nhận diện được giọng nói, như Firefox, tải một lần bộ nhận diện để chấm tự động; điện thoại hỏi trước và ghi rõ dung lượng. Bộ nhận diện này chạy ngay trên máy và không gửi bản ghi đi đâu. Giáo viên thấy cùng ba mức khi chấm bài. (#1435)

### Changed
- **Xem trước bộ đề bằng đúng màn làm bài của học viên (`apps/web`):** nút «Xem trước» ở trang soạn bộ đề mở cùng giao diện với xem trước bài tập, có nút chuyển giữa các phần, làm thử và nộp thử được từng phần. Trước đây cả bộ dồn vào một tờ chỉ để đọc, không có ảnh và trình phát file nghe. Số câu ở mỗi phần tính từ 1 như học viên thấy. Đóng bản xem trước thì nội dung đang soạn vẫn còn. (#1486)
- **Nhắc học phí lần 2 đúng lúc (`apps/student`):** ở «Hành trình học», dòng «Hoàn thành học phí lần 2 để mở khóa» chỉ hiện sau khi buổi ngay trước buổi giữa kỳ kết thúc, không còn hiện từ đầu khóa. Các buổi sau giữa kỳ vẫn có ổ khóa như trước. (#1487)
- **Danh sách câu Shadowing hiện trọn câu kèm bản dịch (`packages/ui`, `apps/student`, `apps/web`):** đọc được mọi câu và nghĩa tiếng Việt ngay trong danh sách, không phải bấm vào từng câu. Nút «Bản dịch» ở đầu danh sách ẩn hoặc hiện nghĩa cho cả bài, thay cho nút «Nghĩa tiếng Việt» của từng câu; lựa chọn được nhớ trên trình duyệt. Đổi câu thì danh sách tự cuộn tới câu đang luyện. Màn xem lại và tab «Làm thử» của giáo viên cũng vậy. (#1436)

### Fixed
- **Soạn bài Reading có nhiều dạng câu hỏi (`apps/web`, `apps/admin`, `apps/student`):** câu Summary nằm cùng bài với Matching Headings nhập đáp án bằng chữ như bình thường, trước đây ô đáp án chỉ cho chọn chữ cái. Xóa một lựa chọn không còn xóa đáp án của câu trắc nghiệm. Khi số câu không còn khớp các dòng «Questions X–Y» trong hướng dẫn, trang soạn báo ngay. Danh sách tiêu đề ở đúng nhóm của nó khi câu Summary dùng câu lệnh chuẩn tiếng Việt. (#1446)
- **Thẻ lớp học viên hiện đúng số buổi đã học (`apps/student`, `apps/server`, `packages/api`):** thẻ lớp trên `/student/` và `/student/classes` giờ tính số buổi đã diễn ra và tổng số buổi trực tiếp từ bảng `lesson` theo từng ghi danh (qua hàm dùng chung `computeStudentSessionProgress`) thay vì đọc cột cũ `class.sessions_done`, nên luôn khớp với vòng tròn «Buổi học» ở trang chi tiết lớp kể cả khi có buổi vắng, nghỉ lễ, dời lịch, đã huỷ hay lớp tạm dừng. (#1447)
- **Học viên vào lớp sau khi một buổi đã dời nhận đúng ngày mới (`apps/server`):** ở lớp xếp lịch tự động, học viên mới giờ theo đúng các ngày lớp đang học. Trước đây họ nhận buổi đó ở ngày cũ, lớp dư một ngày, số thứ tự các buổi sau bị lệch và buổi thi có thể mất nhãn. Cách tìm các lớp đã bị dư ngày nằm trong `docs/production-release-runbook.md`. (#1423)

## 2027-01-01

### Added
- **Thẻ nhắc khảo sát chưa hoàn thành ở trang tổng quan (`apps/student`, `apps/server`):** học viên lỡ tắt khảo sát thì bấm thẻ đỏ ở trang tổng quan để làm tiếp, câu trả lời đang nhập dở vẫn còn nếu chưa tải lại trang. Thẻ hiện cho tới khi gửi xong. (#1427)
- **Bộ đề tự do «Other» và giao cả bộ đề cho lớp (`apps/web`, `apps/student`, `apps/server`):** trang tạo bộ đề có thêm preset «Other»: tự chọn số phần (1 đến 10), mỗi phần là một đề bất kỳ trong ngân hàng, kỹ năng nào cũng được. Mục Bài tập có danh sách «Bộ đề» để mở lại, tìm và giao cả bộ cho một hoặc nhiều lớp, với mọi preset. Học viên thấy một dòng cho cả bộ kèm số phần đã nộp, làm và nộp từng phần, nộp xong có nút sang phần tiếp theo; mỗi phần có điểm riêng, chưa có điểm tổng. Đổi hạn, thu hồi và mở sớm áp dụng cho cả bộ. Thời gian làm bài của bộ đề chưa được áp dụng cho học viên. Mỗi phần tính là một bài trong giới hạn 200 bài của lớp. (#1425)
- **Bài của buổi thi chỉ hiện khi tới giờ (`apps/web`, `apps/student`, `apps/server`):** bài giao cho buổi thi giữa kỳ hoặc cuối kỳ được giữ kín tới giờ bắt đầu buổi, sau đó tự hiện và học viên mới nhận thông báo. Khi cả lớp thống nhất làm vào giờ khác, giáo viên bấm «Mở sớm» để mở ngay cho cả lớp. Buổi thi bị hủy hoặc dời thì bài chờ giáo viên mở; trang Hôm nay và Tổng quan có mục nhắc dẫn thẳng tới lớp. Hạn nộp phải sau giờ thi. Bộ đề tự luyện có chứa đề đang giữ cũng ẩn với học viên được giao đề đó. Bài đã giao trước đây không đổi. (#1418)
- **Khóa chặng 2 theo học phí đã đóng (`apps/web`, `apps/student`, `apps/server`):** khi lớp có học phí và có buổi thi giữa kỳ, học viên đóng chưa quá một nửa học phí sẽ thấy các buổi sau giữa kỳ bị khóa ở «Hành trình học»: tên và ngày buổi vẫn hiện, còn phòng học Zoom, recording, tài liệu và bài tập của buổi thì không mở được. Chặng 2 tự mở khi đã đóng quá một nửa. Chủ trung tâm và giáo viên đứng lớp mở tay được bằng nút «Mở chặng 2» ở tab Học viên của lớp, kể cả khi học viên chưa đóng đủ. Áp dụng cho cả học viên đang học: khoản đã thu mà chưa ghi vào hệ thống được tính là chưa đóng. (#1442)
- **Tạo hóa đơn theo lần đóng (`apps/web`, `apps/server`):** form «Tạo hóa đơn» có hai lựa chọn: chọn học viên, khóa học và học phí lần 1 hoặc lần 2 để hệ thống tự tính tiền, hoặc tự nhập số tiền như trước. (#1442)

### Changed
- **Khảo sát học viên là bắt buộc (`apps/student`, `apps/server`, `packages/ui`):** không còn nút «Bỏ qua», kể cả với biểu mẫu tạo trước đây, và phải trả lời ít nhất một câu mới gửi được. Học viên vẫn đóng khảo sát để làm sau được. Công tắc «Cho phép học viên bỏ qua hoàn toàn» đã gỡ khỏi màn soạn. (#1427)
- **Xem trước bài tập giống hệt màn làm bài của học viên (`apps/web`, `apps/student`, `packages/ui`, `packages/api`):** nút «Xem trước» ở trang soạn và ngân hàng bài tập mở đúng màn hình học viên thấy khi làm bài, cho mọi kỹ năng và mọi cỡ màn hình. Hai tab «Đề bài» và «Làm thử & Soi bài» gộp thành một màn; nộp thử đề tự chấm vẫn xem được điểm, đáp án và giải thích. Tab «Làm thử» của Self Study Plan mở cùng màn này. Panel ở ngân hàng và hộp giao bài hiện đề đúng như học viên thấy. Quay lại ngân hàng giữ nguyên bộ lọc. Bản xem trước không lưu bài làm, không tra từ điển và không mở micro. (#1419)
- **Mô tả mở đầu của form khảo sát dài tới 2000 ký tự (`apps/web`, `apps/admin`, `apps/student`, `packages/api`, `packages/ui`):** trước đây tối đa 500 ký tự. Trong khảo sát của học viên và bản xem trước, mô tả giờ cuộn cùng câu hỏi, nên tiêu đề và nút «Gửi phản hồi» luôn trên màn hình dù mô tả dài. (#1426)

### Fixed
- **Học viên vào lớp sau nhận đúng lịch của lớp (`apps/server`):** buổi giáo viên đã hủy hoặc đã đổi giờ cho cả lớp giờ cũng hủy hoặc đổi giờ với học viên mới vào. Trước đây học viên mới nhận lại lịch gốc. (#1418)
- **Số buổi ở cổng học viên (`apps/server`):** buổi thêm tay giờ được tính khi đánh số, nên bài học và tài liệu của buổi khớp với những gì giáo viên thấy. (#1418)

## 2026-12-31

### Fixed
- **Buổi thi trong danh sách buổi học (`apps/web`):** buổi được đánh dấu thi giữa kỳ hoặc cuối kỳ trong giáo trình giờ hiện đúng «Thi giữa kỳ» hoặc «Thi cuối kỳ» trong danh sách buổi và ở phần chi tiết. Trước đây buổi này hiện tên module như một buổi học thường. (#1415)

### CI/Infra
- **Cắt buổi thừa khi khóa kết thúc sớm (`sync-class-sessions-prod.yml`):** thêm tùy chọn gỡ liên kết tài liệu ở các buổi bị cắt, mặc định tắt. File vẫn ở kho tài liệu và gắn lại được. Khi ghi lên production kèm tùy chọn này phải truyền mã đối chiếu của lượt xem trước; dữ liệu đã đổi thì công cụ từ chối ghi. (#1415)

## 2026-12-30

### Added
- **Vào xem khi đang bảo trì (`apps/server`, `packages/ui`, `packages/infra`):** một số tài khoản kiểm tra được chọn trước vẫn mở được cổng giáo viên và học viên để xem khi hệ thống đang bảo trì; mọi thao tác lưu vẫn bị từ chối. Những người khác vẫn thấy trang bảo trì. (#1409)

### CI/Infra
- **Chụp và so dữ liệu khi gộp thử giáo viên (`merge-trial-snapshot-prod.yml`, `staging-test-accounts.yml`):** chụp toàn bộ cơ sở dữ liệu ở ba thời điểm, chỉ đọc và có mã hóa, rồi báo mọi dòng thiếu hoặc thay đổi chưa giải thích được. Kịch bản gộp thử rồi hoàn tác nằm trong runbook. (#1409)

## 2026-12-29

### Added
- **Trang thông báo bảo trì (`apps/admin`, `apps/web`, `apps/student`, `apps/lms`, `apps/server`):** super admin bật bảo trì tại `/platform/maintenance` và nhập giờ bắt đầu, giờ dự kiến xong. Giáo viên, chủ trung tâm và học viên thấy trang bảo trì với đúng giờ đó, kể cả khi đang mở sẵn trang, và hệ thống không nhận thay đổi cho tới khi tắt. Trang tự mở lại khi xong, nội dung đang nhập dở vẫn còn. Trang đăng nhập có báo trước. (#1407)

### Fixed
- **Sắp xếp bộ từ vựng theo lớp và thứ tự buổi ở trang của giáo viên (`apps/web`):** `/vocab`, tab Từ vựng trong trang lớp, `/vocab/groups/$groupId`, từng thư mục (kể cả «Chưa phân nhóm»), danh sách nguồn khi gán nhóm vào lớp và tab «Bộ từ đã tạo» giờ xếp bộ độc lập trước, rồi theo tên lớp tự nhiên (kèm tie-break theo `classId`), sau đó theo thứ tự buổi dùng chung `compareVocabDecksByLesson` (Buổi 2 đứng trước Buổi 10; bộ đã gắn `lessonNumber` tường minh đứng trước bộ chỉ ghi số buổi trong tiêu đề; bộ không có buổi xếp cuối). Sửa `lessonNumber` tự đổi vị trí ngay trên danh sách mà không cần tải lại trang. Tab «Tiến độ» giữ nguyên ưu tiên từ đến hạn. (#1178)
- **Ổn định thao tác và kiểm thử phụ thuộc thời điểm (`apps/web`, `apps/e2e`):** hủy hẹn giờ nút «Đã sao chép Zalo» khi đóng panel chấm bài đầu vào (chống lỗi sau unmount), đặt lại con trỏ đồng bộ khi chèn biến nhanh trong trình soạn mẫu tin nhắn và tránh hộp thoại cướp tiêu điểm khi đã chọn ô nhập, đồng thời giữ nguyên nội dung chưa lưu, tiêu điểm và trạng thái hộp kiểm khi đổi kích thước màn hình lúc nhập đề AI. (#1364)

## 2026-12-28

### Fixed
- **Nút bấm lúc mất mạng (`apps/web`, `apps/admin`):** thao tác như xóa mẫu tin nhắn, gửi báo cáo tuần, mời học viên hay gửi điểm giờ báo lỗi ngay khi mất mạng. Khi có mạng lại, trình duyệt không tự gửi thao tác cũ; muốn làm tiếp thì bấm lại. Tạo link thu tiền mới, đánh dấu tất cả đã đọc và yêu cầu AI chấm lại giờ cũng báo khi máy chủ từ chối, trước đây không hiện gì. Tự lưu nháp khi chấm bài giữ nguyên. (#1380)
- **Bảng danh sách bộ đề thư viện (`apps/admin`):** bọc vùng cuộn ngang `TestTable` bằng `relative` để nhãn ẩn `Thao tác` (`sr-only`) không còn kéo tràn ngang toàn trang ở viewport ≤ 768px (`768×1024`, `375×812`, `320×568`). (#848)
- **Điểm danh cả ca lớp đông (`apps/server`):** lưu điểm danh cả ca và hoàn tác trạng thái vắng dời buổi cho lớp từ ~75–150 học viên không còn báo lỗi 500 trên Cloudflare D1; vẫn giữ nguyên tính nguyên tử và bảo vệ ghi đồng thời. (#1127)
- **Ca học khuya qua nửa đêm (`apps/server`, `apps/student`, `packages/api`):** buổi bắt đầu trước 00:00 mà chưa hết giờ vẫn là Buổi tới và vẫn có nút Vào lớp (Zoom) trên Trang chủ, thẻ lớp, trang lớp và Lịch học. Hết giờ thì Trang chủ và Lịch học đang mở tự chuyển sang buổi kế tiếp. (#841)
- **Khôi phục mẫu tin nhắn mặc định (`apps/server`):** chọn chỉ thêm mẫu còn thiếu cho mọi nhóm không còn báo lỗi. Số mẫu vừa được thêm hiện đúng, mẫu đã sửa giữ nguyên. (#1377)
- **Tìm kiếm bằng từ khóa dài (`apps/server`):** tìm khách tiềm năng, nhật ký thông báo, đề, bộ đề và bộ từ vựng không còn báo lỗi khi từ khóa dài hơn khoảng 20 đến 40 ký tự. Gửi lại hàng loạt thông báo theo từ khóa dài cũng chạy được. Kết quả với từ khóa ngắn giữ nguyên. (#1376)
- **Phần tóm tắt che form khi soạn bộ đề (`apps/web`):** trên tablet và điện thoại, phần tóm tắt «Bộ đề» giờ cuộn theo trang nên không còn đè lên các ô nhập. Trên máy tính phần này vẫn được ghim như trước. (#1379)
- **Minh họa ở màn đăng nhập (`packages/ui`):** chữ «7.5» trên tờ bài dùng đúng font chữ của hệ thống thay vì một giá trị font không hợp lệ. Hình hiển thị không đổi. (#771)

### Changed
- **Tối ưu API caching P2 (`apps/web`, `apps/student`, `apps/admin`, `apps/server`, `packages/api`):** chuẩn hoá `staleTime: 60_000` toàn cục ở cổng giáo viên kèm đồng bộ invalidate và `HttpError`/`reauth()`, tái dùng cache từ vựng trong `VocabDeckEditorDialog`, bật HTTP cache có phiên bản (`?v=`) cho ảnh từ vựng, chuyển `ExamImportScreen` sang React Query + memoize PDF/đề gốc, tối ưu cache lịch sử & prefetch không chặn ở cổng học viên, và thêm endpoint `/api/admin/library/tests/facets` kèm guard `401` cho quản trị. (#1235)
- **Giới hạn kích thước body JSON trên API lead và chấm bài kiểm tra đầu vào (`apps/server`):** áp dụng kiểm tra dung lượng theo byte thực trên stream và định dạng `application/json` trước khi phân tích JSON, trả HTTP 413 sớm khi vượt ngưỡng cho phép. (#864)

### CI/Infra
- **Deploy (`packages/infra`, `deploy.yml`, `deploy-staging.yml`):** cập nhật cơ sở dữ liệu lỗi thì bản đang chạy được giữ nguyên, không còn cảnh mã mới chạy với cơ sở dữ liệu cũ. Deploy lỗi vẫn kiểm tra API còn phục vụ hay không, và staging có chế độ diễn tập tình huống này. (#1366)

## 2026-12-27

### Added
- **Khu chủ trung tâm (`apps/web`, `apps/lms`, `apps/admin`, `packages/auth`, `packages/infra`):** chủ trung tâm được quản trị viên bật khu riêng làm việc ở `lms.<domain>/admin` với menu của người điều hành. Trang Tổng quan cho biết hôm nay cần làm gì và các bước bắt đầu cho trung tâm mới. Link cũ dưới `/teacher` tự mở đúng trang tương ứng. Tài khoản giáo viên hiện có và giáo viên đứng lớp vẫn dùng `/teacher` như trước. (#1362)
- **Trang Giáo viên (`apps/web`, `apps/server`, `packages/api`):** chủ trung tâm xem ai đang đứng lớp nào, còn bao nhiêu bài chờ chấm, rồi gán hoặc gỡ giáo viên. Lớp chủ trung tâm tự dạy thì không cần gán ai. Gỡ người cuối cùng của một lớp thì được nhắc trước; bài đã nộp vẫn ở lớp và chủ trung tâm chấm tiếp được. (#1362)
- **Tạo lớp trọn gói (`apps/web`):** tạo lớp, gán giáo viên và thêm học viên trong một lần ở khu chủ trung tâm, có đếm số học viên đã thêm và hỏi lại nếu rời trang giữa chừng. Hết phiên đăng nhập giữa chừng thì được báo còn bao nhiêu học viên chưa thêm, và đăng nhập xong về thẳng trang của lớp mới. Bước nào chưa xong thì chỉ làm lại đúng bước đó, lớp đã tạo giữ nguyên. (#1362)
- **Khảo sát học viên cho từng trung tâm (`apps/web`, `apps/server`, `packages/ui`, `packages/api`):** chủ trung tâm tự soạn biểu mẫu hoặc sao chép biểu mẫu có sẵn của nền tảng, gửi ngay hoặc gửi tự động theo buổi học, và xem câu trả lời của học viên trung tâm mình. (#1362)
- **Gộp một giáo viên vào trung tâm (`apps/admin`, `apps/server`, `packages/api`, `packages/db`):** ở `/platform/centers/merge`, quản trị viên chuyển lớp, học viên và học liệu từ không gian riêng của một giáo viên sang một trung tâm. Xem trước cho biết cái gì chuyển, cái gì ở lại, việc nào phải xử lý trước và học viên nào đã có hồ sơ ở cả hai nơi để duyệt ghép; hai hồ sơ trùng email mà khác tên được cảnh báo riêng, kèm cách giữ thành hai người. Hộp xác nhận nêu tên từng cặp sẽ ghép. Màn hình luôn kèm email của giáo viên, tìm được giáo viên theo tên hay email khi danh sách dài, và cho biết các hóa đơn sắp chuyển còn nợ bao nhiêu. Trong lúc chuyển, giáo viên chỉ xem được, còn học viên vẫn học bình thường; màn hình đếm giờ chờ, mở lại ở máy nào cũng thấy đúng chỗ đang dở, và người quản trị bấm Hoàn tất thì giáo viên lưu lại được. Nếu trong lúc chờ có người ở trung tâm sửa hoặc xóa dữ liệu vừa chuyển, màn hình liệt kê từng chỗ lệch: chỗ nào được phép thì người quản trị đọc, xem ví dụ để biết hỏi ai, rồi xác nhận từng dòng, chỗ còn lại phải sửa xong mới mở khóa. Bộ đề thư viện mà giáo viên đã thay phần bằng đề của mình vẫn là của riêng giáo viên sau khi gộp; học viên của trung tâm luyện tập với bản sạch của thư viện. (#1362)
- **Hoàn tác lần gộp (`apps/admin`, `apps/server`):** kiểm tra trước rồi trả lớp, học viên, học liệu, vai trò và tài khoản nhận học phí về như cũ, kể cả bài làm và nhận xét phát sinh sau khi gộp. Còn việc phải xử lý thì màn hình nêu rõ là việc gì, học viên nào và ai làm. Trước khi xác nhận, người quản trị thấy học viên nào rời trung tâm, hóa đơn nào cần gửi mã QR mới và những gì không trở lại như cũ: kết nối ứng dụng AI phải tạo lại, nội dung dùng chung tạo sau khi gộp ở lại trung tâm. Nếu một người khác vừa kiểm tra lại, hộp thoại đang mở yêu cầu đọc kết quả mới trước khi hoàn tác. (#1362)
- **Mở khóa cho giáo viên khi chưa đối chiếu được (`apps/admin`, `apps/server`):** nếu bước Hoàn tất của lần gộp hay hoàn tác không qua được mà giáo viên cần làm việc, người quản trị ghi lý do rồi mở khóa trước. Lần đó vẫn nằm trong danh sách với nhãn «Chưa đối chiếu», kèm ai mở khóa, lúc nào, lần chạy hỏng gần nhất, những chỗ đã lệch từ trước khi mở khóa và số dòng còn nằm sai nơi. Sau này bấm khóa lại, chờ hết giờ rồi hoàn tất như bình thường. Trong lúc đó giáo viên và trung tâm ấy chưa có lần gộp mới; màn hình xem trước dẫn thẳng tới lần cần đối chiếu. Trước khi hoàn tác cũng có cảnh báo khi trung tâm đã lớn hơn nhiều so với lúc gộp. (#1362)
- **Sổ công nợ (`apps/web`):** học viên đã sang nơi khác mà còn hóa đơn chưa thu đủ vẫn có một dòng trong sổ, ghi «Không còn học ở đây», để mở hóa đơn và ghi nhận tiền thu. Tổng trong sổ vì vậy khớp với «Còn phải thu». Thu đủ thì dòng đó mất; những người này không được chọn để nhắc học phí, không có nút soạn tin ở trang hóa đơn và không tính vào số học viên. (#1362)
- **Học liệu riêng của giáo viên đứng lớp (`apps/web`, `apps/server`, `packages/api`, `packages/db`):** Self Study Plan, giáo trình mẫu và bộ từ vựng của giáo viên đứng lớp giờ là của riêng họ, như đề và tài liệu trước đây; đồng nghiệp không thấy. Họ nhân bản nội dung của trung tâm thành bản riêng rồi sửa, và có nhóm menu Học liệu ở `/teacher`. Chủ trung tâm thấy ai soạn nội dung nào và bấm Đưa vào kho chung để mọi giáo viên dùng được, sau một hộp xác nhận vì việc này không rút lại được và người soạn không sửa được nữa; đề hay tài liệu riêng nằm bên trong thì được nhắc đưa vào trước. Tài khoản giáo viên hiện có không thay đổi gì. (#1362)

### Changed
- **Gắn đề riêng của đồng nghiệp vào bộ đề của mình (`apps/server`, `apps/web`):** bộ đề nhận một bản sao đứng tên người gắn, thay vì dùng thẳng đề gốc. Đồng nghiệp sửa đề gốc sau đó thì bản sao không đổi theo. Trong lúc soạn bộ đề mới, nút Chỉnh sửa của đề đó khóa cho tới khi bộ đề được tạo. (#1362)
- **Khảo sát ở cổng quản trị nền tảng (`apps/admin`, `apps/server`):** `/platform/feedback` chỉ còn biểu mẫu dùng chung và khảo sát của các tổ chức chưa phải trung tâm; khảo sát của mỗi trung tâm do trung tâm đó quản lý. (#1362)
- **Lưu dữ liệu khi tài khoản đang được chuyển (`apps/web`):** giáo viên được báo rõ là tạm thời chưa lưu được và nên thử lại sau ít phút. Nội dung đang nhập giữ nguyên trên trang; bản chấm đang soạn tự lưu lại khi chuyển xong. File tải lên quá lâu trong lúc đó cũng được báo như vậy, thay vì mất mà không ai biết. (#1362)
- **Nút «Đã nhận» khi dữ liệu vừa chuyển chưa đối chiếu xong (`apps/web`, `apps/server`):** nút tạm không dùng được và trang nói rõ lý do; hóa đơn giữ nguyên trạng thái. Tiền đã thu ghi bằng nút «Thu» ở trang Công nợ. (#1362)
- **Xóa khảo sát ở cổng quản trị nền tảng (`apps/server`, `packages/ui`):** quản trị viên tạm thời chưa xóa được biểu mẫu, quy tắc tự động hay câu hỏi khảo sát của một tổ chức có lần gộp hoặc hoàn tác chưa đối chiếu xong. Trang nói rõ lý do và giữ nguyên những gì đang soạn. (#1362)

### Fixed
- **Lời báo khi không lưu được giáo trình và Self Study Plan (`apps/web`):** lý do máy chủ từ chối chỉ hiện một lần ở cuối form, không còn lặp lại dưới ô tên. Self Study Plan vừa được đưa vào kho chung trong lúc đang sửa thì được báo đúng như vậy, kèm cách nhân bản để sửa tiếp. (#1362)
- **Mất part khi mạng lỗi ngay sau khi tạo bộ đề (`apps/web`):** trang sửa có thể mở ra với các part trống dù part đã được lưu, và lần lưu tiếp theo xóa mất chúng. Nay trang khóa việc lưu, nói rõ lý do và có nút Tải lại; tải xong thì hiện đủ part rồi mới sửa được. (#1362)
- **Giao đề có phần không còn mở được (`apps/web`, `apps/server`):** lời báo nêu tên bộ đề và phần cần thay, thay vì chỉ báo không giao được. (#1362)
- **Hóa đơn và khảo sát khi dữ liệu của trung tâm đang được chuyển (`apps/server`):** tiền học phí vào đúng lúc đó và câu trả lời khảo sát học viên vừa gửi vẫn được ghi đủ, đúng hóa đơn và đúng trung tâm. (#1362)
- **Nhân bản Self Study Plan (`apps/server`):** bản sao có luôn các bộ đề riêng nằm bên trong, nên người nhân bản giao được cả bộ. (#1362)
- **Hộp thoại bật, tắt khu chủ trung tâm (`apps/admin`):** luôn giữ đúng thao tác đã chọn khi dữ liệu được tải lại lúc hộp thoại đang mở. (#1362)
- **Tạo lớp khi mạng chập chờn (`apps/web`):** nếu chưa rõ lớp đã được tạo hay chưa mà lại có lớp trùng tên nhưng khác lịch, loại lớp hoặc ngày bắt đầu, form cho xem lớp đó và hỏi trước khi tiếp tục. (#1362)
- **Hộp thoại xác nhận trên màn hình thấp (`packages/ui`):** nội dung dài thì cuộn được, không còn che mất nút bấm. (#1362)

## 2026-12-26

### Added
- **Chọn giao diện cho từng giáo viên (`apps/admin`, `apps/server`, `apps/web`, `packages/db`, `packages/api`):** quản trị viên bật hoặc tắt giao diện gọn cho từng tài khoản, hoặc tắt cho tất cả, không cần phát hành lại. Thay đổi áp dụng ở lần tải trang kế tiếp; trang đang mở giữ nguyên giao diện cùng nội dung đang gõ, và nhắc tải lại sau lần đồng bộ dữ liệu kế tiếp. Bản này mới có công tắc; giao diện gọn sẽ có ở bản sau. (#1362)
- **Giao diện gọn cho giáo viên (`apps/web`, `packages/ui`, `apps/server`):** chỉ hiện với tài khoản được quản trị viên bật và với giáo viên đứng lớp. Menu còn 5 mục (Hôm nay, Lịch dạy, Lớp học, Học viên, Bài tập & chấm bài), các mục khác nằm trong nhóm "Quản lý". Trang Hôm nay mở thẳng đúng buổi, phòng Zoom và điểm danh bằng một lần bấm, kèm việc cần làm. Trang lớp còn 4 tab. Bài tập và chấm bài gộp thành một khu, lọc được theo lớp. Mọi đường dẫn cũ vẫn dùng được. (#1362)
- **Đường dẫn tới một buổi học (`apps/web`):** link buổi học tải lại hoặc chia sẻ được, và có thể mở sẵn hộp điểm danh; dùng được ở cả hai giao diện. (#1362)
- **Vai trò giáo viên đứng lớp (`apps/server`, `apps/web`, `packages/auth`, `packages/api`, `packages/db`):** chỉ thấy và thao tác trên lớp được phân công. Không thấy số tiền, chỉ thấy nhãn "Đã đóng phí" hoặc "Chưa đóng phí". Bài tự soạn là của riêng lớp cho tới khi trung tâm bấm "Đưa vào kho chung"; đề riêng phải được đưa vào kho trước khi vào bộ đề chung. Chưa ai được gán vai trò này. (#1362)
- **Trung tâm (`apps/admin`, `apps/server`, `packages/db`, `packages/api`):** trang quản trị có mục "Trung tâm" để tạo, đổi tên và chọn trung tâm nhận học viên mới cùng khách đăng ký từ website. Khi chưa chọn trung tâm nào, việc nhận học viên giữ như trước. (#1362)
- **Lời mời nhân sự (`apps/admin`, `apps/lms`, `apps/server`, `packages/auth`):** quản trị viên mời chủ trung tâm hoặc giáo viên đứng lớp qua email, gửi lại hoặc thu hồi được. Người được mời đăng nhập bằng đúng email đó rồi bấm nhận; các cách đăng nhập cũ của tài khoản được gỡ, lần sau dùng Google với cùng email hoặc "Quên mật khẩu". (#1362)
- **Ngưng và khôi phục thành viên (`apps/admin`, `apps/server`, `apps/web`):** quản trị viên ngưng một thành viên kèm lý do và khôi phục khi cần, lớp học và dữ liệu giữ nguyên. Người bị ngưng thấy rõ lý do không vào được. (#1362)

### Changed
- **Cổng quản trị chuyển sang địa chỉ `/platform` (`apps/admin`, `apps/lms`, `packages/auth`, `packages/infra`):** trang quản trị nền tảng nay ở `lms.<domain>/platform`. Địa chỉ cũ `/admin` và tên miền `admin.<domain>` tự chuyển sang đúng trang tương ứng, giữ nguyên đường dẫn và bộ lọc. API `/api/admin` không đổi. (#1362)
- **Tên giáo viên trong app học viên (`apps/student`, `apps/server`):** hiện đủ giáo viên được phân công của lớp. (#1362)
- **Tạo lại phòng Zoom (`apps/server`):** chủ trung tâm chỉ kết thúc phòng của trung tâm mình. (#1362)

### Fixed
- **Kho mẫu tin nhắn của trung tâm mới (`apps/server`):** mở được ngay từ lần đầu. (#1362)
- **Ghi chú lớp (`apps/web`):** ghi chú đang gõ dở ở một lớp không còn theo sang lớp khác khi chuyển lớp, tránh lưu đè nhầm. (#1362)
- **Từ điển của học viên (`apps/server`):** không còn tra ra bộ từ của lớp mà học viên không học. (#1362)
- **Tạo bộ đề mới (`apps/web`):** khi gán phần thi bị từ chối, lý do hiện ra thay vì biến mất. (#1362)

### CI/Infra
- **Kiểm tra sẵn sàng chấp nhận cơ sở dữ liệu mới hơn bản đang chạy (`apps/server`):** `/readyz` so số cột theo từng bảng thay vì so tổng, nên deploy lại một bản cũ không còn báo lỗi chỉ vì bản mới đã thêm cột; thiếu bảng, index hoặc cột vẫn báo 503. (#1362)

## 2026-12-25

### Added
- **Lựa chọn "Khác" khi tạo bài tập (`apps/web`, `apps/server`, `apps/student`, `packages/api`, `packages/ui`):** cả 6 kỹ năng có thêm "Khác" ở hàng Dạng bài/Phần thi và hàng Dạng đề/Dạng câu hỏi, dùng khi không có loại phù hợp. Phần "Khác" chọn được mọi dạng câu hỏi của kỹ năng đó; câu dạng "Khác" nhận đáp án chữ và chấm tự động, câu trắc nghiệm vẫn dùng dạng Trắc nghiệm. (#1355)
- **Thay thế bài tập đang được dùng khi xóa bản nháp (`apps/web`, `apps/server`, `apps/student`, `packages/api`):** hộp thoại xóa cho biết bản nháp đang nằm ở lớp, bộ đề thi hay Self Study Plan nào và cho chọn một bài Sẵn sàng khác thế chỗ rồi mới xóa. Hạn nộp và danh sách học viên giữ nguyên; nơi đã có bài nộp giữ bài cũ, bản làm dở chỉ bị xóa sau khi giáo viên xác nhận. Học viên đang làm bài bị thay hoặc thu hồi được báo ngay thay vì gõ tiếp vào bản làm không còn lưu. (#1358)

### Changed
- **Bảng đáp án sau khi nộp bài hiện cả câu hỏi (`apps/student`, `apps/web`, `apps/server`, `packages/ui`, `packages/api`):** mỗi dòng có nội dung câu hỏi nằm trên đáp án của học viên và đáp án đúng, nên không cần mở chi tiết để nhớ mình đã trả lời câu nào. Bản làm thử của giáo viên hiển thị giống học viên. (#1347)
- **Bố trí lại phần buổi học và bài giao trong chi tiết lớp (`apps/web`, `apps/e2e`):** chọn một buổi ở danh sách bên trái, mọi thao tác và bài giao của đúng buổi đó hiện ở khung bên phải nên không còn dễ bấm nhầm buổi. Dải "Việc cần làm" dẫn thẳng tới buổi chưa điểm danh và bài chờ chấm; "Tất cả bài giao" nhóm theo buổi và lọc được theo "Cần chấm", "Còn thiếu bài nộp", "Đang mở". Nút "Điều chỉnh" đổi tên thành "Dời, sửa hoặc hủy buổi"; đổi hạn và thu hồi bài chuyển vào menu của từng bài.
- **Hạn nộp mặc định theo ngày của buổi học (`apps/web`, `apps/e2e`):** giao bài cho một buổi thì hạn nộp mặc định là 23:59 ngày hôm sau của buổi đó thay vì 23:59 hôm nay, và đổi theo khi chọn buổi khác. Hạn giáo viên đã tự chọn được giữ nguyên; bài không gắn buổi hoặc giao bù cho buổi đã qua vẫn mặc định 23:59 hôm nay.

### Fixed
- **Bổ sung được ngân hàng lựa chọn bị thiếu ở đề matching (`apps/server`, `apps/web`, `packages/api`, `packages/db`):** giáo viên nhập được danh sách heading/lựa chọn còn trống kể cả khi học viên đã mở bài; bài đang làm dở thấy danh sách sau khi tải lại, đáp án và điểm giữ nguyên, các nội dung khác vẫn khoá. Đề nhập bằng AI có phần matching chưa đủ lựa chọn được lưu ở bản nháp thay vì sẵn sàng giao. (#1348)
- **Bỏ viền focus bị cắt quanh ô nhập của hộp tìm kiếm ⌘K (`packages/ui`, `apps/e2e`):** ô nhập không còn vẽ khung xám dính vào mép hộp thoại; con trỏ nhập vẫn báo vị trí focus. (#1341)
- **Phát âm rõ hơn khi tra từ nhanh và làm bài Speaking đầu vào (`apps/server`, `apps/student`, `packages/ui`):** hai màn này dùng chung cách chọn giọng đọc với phần từ vựng, loại các giọng kém chất lượng của máy, và không để hai nguồn âm thanh phát chồng nhau; bài nghe vẫn không tự dừng khi tra từ nếu học viên chưa bật tùy chọn. Đề Speaking không còn bị cắt sớm khi file audio lỗi. Audio từ vựng hỗ trợ tải từng phần và tự thử lại một lần khi nguồn thư viện lỗi tạm thời. (#1343)

## 2026-12-24

### Changed
- **Trình xem PDF cuộn liên tục thay cho nút Trước/Sau (`packages/ui`, `apps/web`, `apps/e2e`):** cuộn dọc qua toàn bộ tài liệu trong một khung, số trang cập nhật theo vị trí cuộn và đổi zoom giữ nguyên trang đang đọc. Áp dụng cho tài liệu lớp học, kho tài liệu, nhập đề AI và cắt sách; chỉ các trang gần vùng nhìn được vẽ nên tài liệu hàng trăm trang vẫn nhẹ. (#1339)

## 2026-12-12

### Fixed
- **Giải thích đáp án của đề thư viện hiển thị tiếng Việt và highlight được dẫn chứng (`apps/server`, `packages/ui`):** đoạn trích tiếng Anh đi kèm đề được viết lại thành giải thích tiếng Việt ở cả màn học viên và màn chấm của giáo viên; giải thích tiếng Việt có sẵn được giữ nguyên và thêm highlight từ câu trích (#1275).

## 2026-12-09

### Added
- **Công cụ và workflow vận hành để kiểm tra và khởi tạo tài khoản quản trị đăng nhập bằng Email/Mật khẩu (`packages/auth`, `.github/workflows`, `docs`):** bổ sung module, CLI và workflow thủ công (`audit` / `dry-run` / `apply`) kiểm tra trạng thái tài khoản theo danh sách cho phép, cấp quyền quản trị kèm xác thực email và thu hồi phiên cũ mà vẫn giữ nguyên lớp chặn tự đăng ký công khai (#1248).

## 2026-12-08

### Added
- **Tùy chọn "Ghi nhớ đăng nhập" (`Remember me`) cho cả Email/Mật khẩu và Google OAuth trên toàn bộ 4 cổng đăng nhập (`packages/db`, `packages/auth`, `apps/lms`, `apps/web`, `apps/student`, `apps/admin`, `apps/server`, `apps/e2e`, `docs`):** bổ sung cột `session.remember_me` (`DEFAULT false NOT NULL`) qua migration `0127_session_remember_me.sql` và nút chọn **"Ghi nhớ đăng nhập"** (mặc định bật sẵn, đồng bộ cho cả form Email/Mật khẩu lẫn Google OAuth); khi chọn, phiên có hạn 400 ngày (`Max-Age=34560000`, trần cookie RFC 6265bis) và tự gia hạn trượt đồng bộ DB + cookie mỗi 24 giờ hoạt động qua `GET /api/auth/get-session` cho tới khi người dùng bấm **Đăng xuất** hoặc đặt lại mật khẩu, trong khi bỏ chọn giữ nguyên hạn 30 ngày (`Max-Age=2592000`) mà không rơi về cookie 24h `dont_remember` (#1228).
- **Cho phép giáo viên xem kết quả nộp bài và chi tiết bài làm Self Study Plan của từng học viên (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`, `docs`):** bổ sung lazy endpoint `GET /api/classes/:classId/study-packs/assignments/:assignmentId/submissions` (`loadStudyPackAssignmentSubmissions` bảo vệ bởi `canReviewGrade`, khóa `orgId` + `classId` + `isNotNull(classStudyPackId)`, đồng bộ loại `demo-student:%` trên `study-pack-assign.ts`, đếm `totalQuestions` an toàn bằng SQLite JSON1 và hỗ trợ flip-first `score: null`, shadowing, học viên rời lớp và gói đã huỷ), nâng cấp `ClassStudyPackSection` sang danh sách single-DOM responsive (`xl:` lưới 6 cột, `< 1280px` xếp thẻ) kèm nút **Xem kết quả** / **Xem danh sách**, `Modal size="lg"` liệt kê trạng thái từng học viên (`Tự chấm · X/Y` hoặc `Đã nộp`), link mở `/grading/$attemptId?from=study-pack` và nút **Về Self Study Plan** khôi phục đúng sub-tab `?tab=study-pack&assignmentId=` và Modal ngày học vừa xem (#1221).
- **Cho phép Admin chỉnh sửa, tải lên và tạo ảnh minh họa AI (16:9) cho bài Reading Self Study Plan (`packages/api`, `apps/server`, `apps/admin`, `apps/e2e`, `AGENTS.md`):** bổ sung không gian **"Ảnh minh hoạ bài Reading (Self Study)"** trên `/admin/library/packs` (thêm mục `"Self Study Plan"` trong sidebar `AdminShell`, lọc theo bộ Self Study Plan lazy, tìm kiếm debounce 300ms, chip trạng thái ảnh, xem trước 16:9, sửa/xóa link, tải ảnh `PNG/JPG/WebP ≤ 5 MB` lên R2 `library-images/spex-*`, và tạo/tạo lại ảnh AI `1728x960` via GLM Image API kèm gợi ý mô tả tuỳ chọn), 3 endpoint `PATCH`/`PUT`/`POST .../image/generate` bảo vệ bằng `isStoredExerciseIllustrationEligible` fail-closed (chỉ Reading non-diagram/non-pin), CAS + đồng bộ nguyên tử `db.batch` sang `assignment_prompt` (bảo toàn ảnh giáo viên tự tùy biến) cùng thu dọn R2 ref-counted (`spex-*`), và sửa `libraryErrorMessage` đọc đúng `HttpError.code` (#1241).

### Changed
- **Chuyển các truy vấn đọc P0/P1 phía client sang React Query, sửa polling `/pay/:token` và dọn sạch cache phiên (`apps/web`, `apps/student`, `apps/admin`, `apps/lms`):** chuyển các luồng đọc Study Packs, Thư viện đề/Từ vựng, Lịch học/Phiên từ vựng học viên và tài khoản liên kết sang `useQuery` / `useMutation` kèm invalidation nhất quán; sửa điều kiện dừng polling trên `/pay/:token` khi lỗi; và dọn sạch session cache + `QueryClient` khi đăng xuất, đổi role hoặc đổi tài khoản (#1234).

### Fixed
- **Sửa lỗi không tải được hàng chờ chấm (`/grading`) và truy vấn điểm danh theo lô trên Cloudflare D1 (`apps/server`):** bổ sung SQL alias tường minh cho các cột trùng tên (`id`, `name`, `status`, `total_count`) trong các truy vấn `db.batch()` của `loadGradingQueue` và `daily-attendance`, tránh hiện tượng ghi đè cột theo khóa object trên Cloudflare D1 khiến API trả lệch trường và giao diện báo lỗi tải dữ liệu (#1232).
- **Trả về HTTP 401 đúng chuẩn khi thiếu `kernelCtx` trên `/api/teacher-notifications/*` (`apps/server`):** bổ sung guard xác thực trên 3 endpoint inbox thông báo giáo viên thay vì destructure `undefined` gây HTTP 500 khi hết phiên (#1193).

## 2026-12-07

### Added
- **Thông báo giáo viên khi học viên nộp bài & tích hợp Cloudflare Email Service (`packages/db`, `packages/api`, `packages/auth`, `packages/infra`, `apps/server`, `apps/web`, `apps/e2e`, `docs`):** bổ sung bảng `teacher_notification` qua migration `0122_teacher_notification.sql` ghi nhận idempotent sự kiện nộp bài tập, Self Study Plan và kiểm tra đầu vào (cùng RBAC parity theo role `teacher`/`class_teacher`/`ta`, loại bỏ `user.role=admin` và `demo-student:*`), chuông thông báo trên `Topbar` / `NotifPanel` ở cổng giáo viên, và tùy chọn gửi email hybrid qua Cloudflare Email Service binding `EMAIL` (fail-open về `log` hoặc fallback `Resend` khi chưa onboard domain) (#1193).
- **Quản lý pool nhiều tài khoản Zoom Workspace Pro & tự xoay vòng (`packages/db`, `packages/api`, `packages/infra`, `apps/server`, `apps/admin`, `apps/e2e`, `AGENTS.md`):** bổ sung bảng `zoom_account` và các cột ghim khung giờ trên `class_session_meeting` qua migration `0121_zoom_account_pool.sql` (mã hóa AES-256-GCM khóa HKDF-SHA256 từ `ZOOM_CREDENTIALS_ENCRYPTION_KEY` hoặc fallback `BETTER_AUTH_SECRET`), trang quản trị `/admin/zoom` (thêm/sửa/bật-tắt/kiểm tra kết nối/xóa an toàn), tự chọn tài khoản tránh trùng lịch kèm buffer 15 phút, xoay vòng `lastUsedAt` và cooldown failover khi gặp 429/lỗi auth/5xx (tự fallback env cũ khi pool rỗng) (#1189).
- **Chọn nhiều bài tập để giao hàng loạt một lần cho lớp (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):** nâng cấp modal `Giao bài tập` (`AssignClassPromptModal`) cho phép chọn `1..20` đề sẵn sàng xuyên suốt các bộ lọc kỹ năng/tìm kiếm với checkbox vuông, thanh tóm tắt kèm lọc `"Chỉ xem đã chọn"`, bộ chọn xem trước từng đề và cảnh báo giao lại/giới hạn `200` bài của lớp; bổ sung `POST /api/classes/:id/assignments/bulk` (`assign-class-prompts-bulk`) kiểm tra all-or-nothing trước khi ghi, đóng gói Batch #1 an toàn giới hạn D1 (`<= 50` statement/batch, `<= 100` binds/stmt), dọn bù khi Batch #2+ lỗi, catch-up `targetScope: "class"` theo lô và gộp thành 1 thông báo/email digest danh sách bài mới cho mỗi học viên (giữ nguyên đường dẫn đơn lẻ khi chọn `1` đề) (#1219).
- **Thu hồi bài tập đã giao dư hoặc giao trùng cho lớp học (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`, `DESIGN.md`):** bổ sung endpoint nguyên tử `DELETE /api/classes/:id/assignments/:assignmentId` (`recallClassAssignment` dùng 1 `db.batch` kèm guard chống nộp song song `409 ASSIGNMENT_HAS_SUBMISSIONS`, loại trừ Self Study Plan và `demo-student:%`, dọn bản nháp `in_progress`, annotation, `ai_grading_draft` và file Speaking trên R2, thu hồi âm thầm thông báo `assignment_published` ở `notification_record` mà giữ nguyên log email đã gửi và đề gốc trong Ngân hàng bài tập), đếm `inProgressCount` trong `loadSnapshot`, và gắn nút **Thu hồi** kèm modal xác nhận dùng chung `RecallClassAssignmentModal` trên 3 bề mặt giáo viên (`Bài đã giao lớp này`, `SessionMaterialsModal`, tab `Lịch sử giao` ở `/assignments`) (#1217).
- **Phân tách phương thức chấm Speaking & Writing cho lớp Giao tiếp (thang điểm 100 theo Rubric FOU&FT) và lớp IELTS (Band 0–9) (`packages/api`, `packages/db`, `apps/server`, `apps/web`, `apps/student`, `apps/e2e`):** bổ sung cột `grade_scale` trên `quiz_attempt` và `ai_grading_draft` qua migration `0126_quiz_attempt_grade_scale.sql` (mặc định `"ielts"` bảo toàn toàn bộ bài cũ); tự động chọn phương thức chấm theo `class.type` (`communication` dùng thang điểm nguyên `0–100`, tổng `Math.round(avg)`, rubric FOU&FT 6 mức trong `communication-rubric.ts`, thanh kéo + ô nhập số + nút chọn mốc `0/20/40/60/80/100` và modal **Xem bảng Rubric** trên `/grading/$attemptId`; AI draft, bộ lọc **Phương thức** trên `/grading`, tab bài tập lớp/học viên, `AttemptGradeCard`, `WritingReview`, `ClassAssignmentsTab` và RingStat **Điểm trung bình** trên cổng học viên hiển thị đồng nhất `XX/100`, trong khi bài lớp Giao tiếp từng chấm theo IELTS trước đó vẫn tiếp tục giữ ẩn Band ở mọi bề mặt) (#1214).
- **Tách nút Lưu nháp và Gửi điểm kèm popup xác nhận khi giáo viên chấm bài (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):** tách hai nút hành động **Lưu nháp** và **Gửi điểm** (chuyển thành **Cập nhật điểm** sau khi đã trả bài) trên `/grading/$attemptId`; cho phép lưu nháp chấm dang dở (0–4 tiêu chí IELTS và nhận xét, kể cả khi `AI_ENABLED=false`) vào `ai_grading_draft` (`gradingMode: "manual"`, guard `INSERT ... SELECT ... WHERE graded_at IS NULL ON CONFLICT DO NOTHING` và CAS `version`, cô lập hoàn toàn với học viên), hiển thị badge **Đã lưu nháp** trên hàng chờ `/grading` không trùng với badge AI, bật `PublishGradeConfirmModal` tóm tắt thông tin điểm trước khi công bố kết quả cuối cùng, và đồng bộ `version + 1` trên `POST /api/grading/:attemptId/grade` để giáo viên vẫn chỉnh sửa điểm sau publish an toàn (#1202).
- **Xóa hàng loạt bộ từ vựng ra khỏi lớp và ngân hàng từ vựng (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):** bổ sung endpoint `POST /api/kernel/vocab/decks/delete-bulk` (`deleteVocabDecks`, tối đa `50` bộ/lô trong 1 `db.batch` tường minh với kiểm tra quyền sở hữu org, bảo toàn `vocab_review_log`, thẻ thư viện `libword-%`, bản gốc ở Ngân hàng riêng/Thư viện và dọn media R2 không còn tham chiếu theo lô `<= 50` qua `runInBackground`), đồng thời thêm nút xoá ngữ cảnh (`"Xoá khỏi lớp"` / `"Xoá bộ từ"`) trên thanh chọn nhiều của `VocabDeckList` kèm modal xem trước danh sách, tự chia lô `> 50` bộ và đồng bộ modal xoá lẻ (#1188).
- **Gán nhóm bộ từ vựng hai chiều cho lớp học và giữ hiển thị gọn theo nhóm phía học viên (`packages/api`, `apps/server`, `apps/web`, `apps/student`, `apps/e2e`):** nâng cấp `POST /api/kernel/vocab/decks/clone` và `POST /api/kernel/vocab-library/clone` hỗ trợ `skipDuplicates` (khớp canonical provenance + intra-batch dedup an toàn D1) và `groupByCourse` (tự tìm/tạo `vocab_group` theo tên khóa trong `db.batch`); phía giáo viên bổ sung modal `VocabAssignGroupToClassModal` (**"Gán vào lớp"**) tại `/vocab` và `/vocab/groups/$groupId`, đồng thời nâng cấp `VocabLibraryDialog` + `VocabTeacherDecksTab` (mặc định `"Ngân hàng riêng"` ở ngữ cảnh lớp, chọn cả nhóm 1 click, **"Chọn cả khóa"**, tự chia lô >500 từ và khóa bộ đã có); phía học viên giới hạn preview tối đa `8` bộ mỗi thư mục trên `/practice/vocabulary` khi chưa lọc kèm liên kết xem chi tiết nhóm (#1182).

### Changed
- **Bỏ nhãn `"Ví dụ"` / `"Ví dụ:"` và làm sạch tiền tố `Paraphrase:` cùng thẻ kỹ năng trên thẻ từ vựng học viên (`packages/db`, `apps/student`):** loại bỏ nhãn `"Ví dụ"` / `"Ví dụ:"` khỏi cả 4 bề mặt từ vựng học viên (`LearnIntroCard`, `PromptSelfCheck`, `VocabFeedbackPanel`, `VocabDeckDetailPage`), bổ sung migration D1 idempotent `0125_clean_paraphrase_vocab_examples.sql` kèm helper phòng thủ `formatVocabExample` để bóc tiền tố `Paraphrase:` và thẻ kỹ năng cuối dòng `(Reading)` / `(Listening)` / `(Basic Listening)` / `(Writing)` / `(Speaking)` (giữ nguyên ngoặc nội dung thực và nhãn nhập liệu của giáo viên) (#1215).
- **Đổi toàn bộ tên gọi `Mô hình Kỷ luật` / `Bộ đề tự học` (và `mô hình self-study` trên trang hồ sơ) sang `Self Study Plan` (`packages/db`, `apps/server`, `apps/web`, `apps/student`, `apps/admin`, `apps/profile`, `apps/e2e`, `.github`, `docs`):** cập nhật 2 bộ built-in (`First Step/GT2 — Self Study Plan (15 phút/ngày)`, `Course Foun/GT1 — Self Study Plan (15 phút/ngày)`) cùng mô tả `"duy trì thói quen tự học"` (giữ nguyên toàn bộ `intro` tiếng Anh từ `#1200`), bổ sung migration idempotent `0124_rename_study_packs_to_self_study_plan.sql` để đổi dữ liệu đã có trong `study_pack`, `class_study_pack`, `study_pack_exercise`, `study_pack_item`, `assignment_prompt`, `class_assignment`, và đồng bộ toàn bộ nhãn giao diện, breadcrumb, nút bấm, email nhắc hạn, thông báo nộp bài và tài liệu vận hành (giữ nguyên `"bộ đề"` của Full Test IELTS, Kiểm tra đầu vào và bộ lọc catalog Luyện tập) (#1201).
- **Loại bỏ khung `"Hướng dẫn làm bài"` ở màn hình làm bài Speaking của học viên (`apps/student`, `apps/e2e`):** gỡ bỏ `SpeakingGuideCard` (`<section aria-label="Hướng dẫn làm bài">` cùng khối `<details>` mẹo quay video/định dạng hỗ trợ) khỏi `QuizTakeView`, bỏ `mt-2` dư trên `SpeakingSubmissionView` để giữ khoảng cách `mt-6` gọn dưới đề bài `QuizPaper`, đồng thời dọn các export chỉ dùng cho card này trong `speaking-upload-state.ts` (`SPEAKING_FORMAT_LABELS`, `PART_GUIDES`, `speakingPartGuide`); giữ nguyên đề bài/Word Bank/hướng dẫn của giáo viên trong `QuizPaper`, vùng tải file `Bài nói của bạn`, dòng `"Tải file bài nói lên để nộp bài."` và `QuizSpeakingFooter` (#1199).
- **Chỉ giữ mô tả tiếng Anh trong phần `intro` của 142 bài tập tự học (`packages/db`, `packages/api`, `apps/server`):** loại bỏ phần hướng dẫn tiếng Việt khỏi trường `intro` của toàn bộ 69 bài `foun-gt1-discipline` và 73 bài `first-step-gt2`, bổ sung migration `0123_english_only_study_pack_intros.sql` đồng bộ `study_pack_exercise` và `assignment_prompt` chưa chỉnh sửa (active + `@superseded:`) theo exact-match guard, giữ nguyên `Grammar Guide` trong `passage` và các trường khác (#1200).
- **Bỏ hàng tag metadata bên dưới câu hỏi trong các khối xem trước phía học viên (`apps/web`):** gỡ hàng `<Tag>` (kỹ năng, phần thi, dạng bài, nguồn, `Chấm tự động`, `+ Writing`, `Có hướng dẫn thêm`, `Bản nháp`/`Sẵn sàng giao`, `Có lời nhắn`) khỏi `StudentPreviewPaper` (`/assignments/preview`), khối xem trước mở rộng trong `AssignClassPromptModal`, và `PromptPreviewAside` để đồng nhất với giao diện làm bài thực tế của học viên; giữ nguyên dòng đếm từ Writing, hàng tag header giáo viên ở `PromptPreviewPanel`, tag trên danh sách chọn đề và Word Bank/lọc `Answer key:` (#1184).

### Fixed
- **Thoát phiên học từ vựng không chặn giao diện kèm trạng thái đang tải (`apps/student`, `apps/server`):** chuyển thao tác thoát/hoàn tất phiên học từ vựng sang non-blocking với loading state ổn định và invalidate cache nhất quán, tránh kẹt UI khi mạng chậm (#1211).
- **Kéo dài thời hạn phiên đăng nhập lên 30 ngày và sửa lỗi API nuốt `Set-Cookie` khi gia hạn trượt (`packages/auth`, `apps/server`, `docs`):** cấu hình tường minh `session.expiresIn` = `30 ngày` (`2592000s`) và `session.updateAge` = `24 giờ` (`86400s`) trong `createAuth` (nâng cấp tự động các phiên 7 ngày cũ ngay lần gọi `/api/auth/get-session` đầu tiên, giữ nguyên hạn 1 giờ cho token xác thực email/đặt lại mật khẩu và tắt `cookieCache` để bảo toàn thu hồi phiên tức thì), đồng thời truyền `query: { disableRefresh: true }` trong `getSessionUser` để các route `/api/*` không âm thầm gia hạn DB `expiresAt` mà bỏ rơi `Set-Cookie`, giúp `GET /api/auth/get-session` luôn gia hạn đồng bộ cả DB lẫn cookie trình duyệt (#1212).
- **Phân bổ lại bố cục section `Bài đã giao lớp này` ở cổng giáo viên theo `@container` (`apps/web`, `apps/e2e`, `DESIGN.md`):** chuyển `ClassAssignmentsTab` (`/classes/$classId`, tab *Buổi học & luyện tập*) sang `@container` với nút accordion 2 tầng (tầng 1 hiển thị đầy đủ tiêu đề `break-words` không `truncate`, hạn nộp, tiến độ nộp và `Giao X/Y HV`; tầng 2 hiển thị `StatusTag`, tag `Buổi ...`, `+ Writing` và thanh tiến độ ở mọi kích thước màn hình), chuyển `.sub-row` sang `@xl:flex-row` với tên học viên `break-words` và thêm `basis-[12rem]` cho thanh bổ sung học viên để tránh cắt chữ hoặc chồng lấn ở cột 50% (`1280px`–`1440px`) và màn hình nhỏ (`320px`–`768px`) (#1196).

## 2026-12-06

### Added
- **Trang chi tiết nhóm bộ từ vựng và sao chép link thư mục gửi học viên (`apps/web`, `apps/lms`, `apps/student`, `apps/e2e`):** giữ nguyên accordion thư mục (#1164) kèm nút **"Xem chi tiết"** mở trang chi tiết nhóm ở cả cổng giáo viên (`/teacher/vocab/groups/$groupId`) và cổng học viên (`/student/practice/vocabulary/groups/$groupId` / `/courses/$courseId`); phía giáo viên bổ sung nút **"Sao chép link"** ở header thư mục và header trang chi tiết **chỉ** khi nhóm có tên chứa ít nhất 1 bộ từ gắn lớp trong phạm vi lọc (ẩn ở Ngân hàng riêng thuần và cụm *"Chưa phân nhóm"*); phía học viên bổ sung tổng quan tiến độ, CTA học/ôn nhanh, lọc `?q=&f=`, trạng thái `vocab-group-not-found` anti-oracle và giữ ngữ cảnh `?group=` xuyên suốt `$deckId` ↔ `$deckId/session` theo ưu tiên `course > group > overview` (#1170).
- **Tạo ảnh minh họa AI bằng GLM Image API cho các bộ từ vựng tự tạo (`packages/api`, `packages/db`, `packages/infra`, `apps/server`, `apps/web`, `apps/e2e`):** bổ sung endpoint `POST /api/kernel/vocab/words/:wordId/image/generate` tải ảnh do GLM tạo (kiểm tra HTTPS + magic bytes ≤ 5 MB) về lưu vĩnh viễn trên Cloudflare R2 (`vocab-img/{orgId}/{wordId}/{uuid}`), kèm nút **"Tạo ảnh AI"** / **"Tạo lại AI"** theo từng từ và **"Tạo ảnh AI (N từ thiếu)"** hàng loạt tuần tự có thanh tiến trình và nút **"Dừng"** trong `VocabDeckEditorDialog`; đồng thời bổ sung CLI và GitHub Actions workflow (`backfill-vocab-images.yml`) hỗ trợ `audit` / `dry-run` / `apply` để backfill ảnh cho các bộ từ tự tạo đang có (#1171).
- **Backfill ảnh minh họa từ vựng từ thư viện và bảo toàn ảnh/từ đồng nghĩa qua promote, dedup, import (`packages/db`):** bổ sung migration `0120_backfill_vocab_word_library_images.sql` điền `vocab_word.image_url` từ `vocab_library_word.picture_url` theo deck gốc rồi fallback toàn cục cho các từ chưa có ảnh, đồng thời giữ nguyên `image_url`, `image_key` và `synonyms` khi promote, dedup hoặc import từ vựng.

### Fixed
- **Kiểm tra magic bytes thực tế khi proxy ảnh từ vựng thư viện (`apps/server`, `apps/student`):** đọc magic bytes PNG/JPEG/WEBP/GIF thay vì tin header `Content-Type` từ CDN khi proxy ảnh thư viện, vẫn chặn HTML/SVG/payload không hợp lệ.
- **Ổn định client tải ảnh GLM và workflow backfill ảnh từ vựng (`packages/api`, `packages/db`, `.github/workflows/backfill-vocab-images.yml`):** xác định định dạng PNG/JPEG/WEBP theo magic bytes (vẫn chặn MIME chủ động như SVG/HTML/JS), retry tối đa 3 lần khi CDN trả `404` hoặc lỗi tải tức thời, tăng timeout lên 90 giây, bổ sung prompt tiếng Anh tối giản dự phòng khi gặp lọc nội dung `1301`, tôn trọng header `Retry-After`, và giảm mặc định concurrency backfill xuống `1` kèm giãn cách/cooldown giữa các lượt gọi (#1171, #1176).

## 2026-12-05

### Changed
- **Bỏ section chi tiết mở rộng `Tài liệu:` / `Mục tiêu:` trên danh sách buổi học giáo viên (`apps/web`, `apps/e2e`, `DESIGN.md`):** gỡ khối chi tiết mở rộng `SessionExpandedDetails` (`Tài liệu:` / `Mục tiêu:` / `Ghi chú giáo trình:` bên dưới `border-t`, thay thế phần bung chi tiết của `#1157`), nút chevron mở/thu gọn (`Mở rộng chi tiết bài học` / `Thu gọn chi tiết bài học`), spacer `w-5 shrink-0` và state/handler chết khỏi `ClassSessionsSection` (`/classes/$classId`, tab *Buổi học & luyện tập*); giữ nguyên nút `[paperclip] Tài liệu` mở `SessionMaterialsModal`, `Sao chép link`, `Điều chỉnh`, badge `moduleTitle`, `info.title`, `sessionLessonInfo`, cũng như giữ nguyên bản vá invalidation cache `sessionMaterialsAllQueryKey` (`DataProvider`, `materials.ts`) và helper dùng chung (`formatMaterialSliceBadge`, `partitionSessionMaterials`) cho `SessionMaterialsModal`, kèm unit test TDD và E2E đa viewport (#1158).

### Added
- **Trang Nhật ký cập nhật (`CHANGELOG.md`) ở cổng giáo viên (`apps/web`, `apps/lms`, `packages/ui`, `packages/infra`, `apps/e2e`):** bổ sung route lazy `/teacher/changelog` đọc trực tiếp `CHANGELOG.md` lúc build qua plugin Vite `virtual:changelog-raw` (tách riêng chunk lazy, đồng bộ cache Turbo và hash build Alchemy), kèm tìm kiếm tiếng Việt không dấu debounce 300ms (`/`), lọc theo loại thay đổi (`ChipFilter`) và tháng lưu trên URL (`?q=&type=&month=`), phân lô 10 ngày/lượt, lối vào từ sidebar (**"Nhật ký cập nhật"**), ⌘K và `VersionBadge` có thể bấm (tự đóng drawer trên mobile) (#1165).
- **Ngân hàng mẫu tin nhắn (Gửi học phí, Xin feedback, Gửi bài học daily) (`packages/api`, `packages/db`, `packages/auth`, `packages/ui`, `apps/server`, `apps/web`, `apps/lms`, `apps/e2e`):** thêm kho mẫu tin nhắn dùng chung theo tổ chức tại `/templates` (Sidebar `"Mẫu tin nhắn"`) với migration `0119` (`message_template`, `message_template_seed`), lazy-seed 9 mẫu tiếng Việt mặc định (3 mẫu/nhóm), engine điền biến `{{snake_case}}` một lượt (23 biến thật kèm danh sách biến thiếu), tìm kiếm/lọc qua URL `?category=&q=` (debounce 300ms), chip chèn biến nhanh khi soạn, CRUD + nhân bản + khôi phục mặc định an toàn (`missing_only` / `restore_all` luôn giữ mẫu tự tạo), và modal soạn tin nhanh `TemplateComposerModal` kèm sao chép 1-click và link `Mở Zalo` tại `/tuition/$invoiceId`, từng buổi học trong `ClassSessionsSection`, và `/students/$studentId`; chặn TOS-17 `tuition` fail-closed ở cả API lẫn UI cho `class_teacher`/`ta` (#1163).
- **Gom nhóm bộ từ vựng theo thư mục cho giáo viên và học viên (`packages/api`, `apps/server`, `apps/web`, `apps/student`, `apps/e2e`):** tái sử dụng bảng `vocab_group` và cột `vocab_deck.group_id` (0 DB migration) để nhóm danh sách bộ từ thành các thư mục đóng/mở được; bổ sung endpoint `POST /api/kernel/vocab/decks/move-group` kèm thanh chọn nhiều và chuyển thư mục hàng loạt phía giáo viên (kể cả tạo nhanh bộ từ theo thư mục), đồng thời hiển thị thư mục read-only theo nhóm giáo viên và khóa thư viện (`library:<courseId>`) kèm bộ lọc chip đồng bộ URL `?g=` phía học viên (#1164).
- **Nút sao chép link buổi học của lớp để gửi cho học viên (`apps/web`, `apps/e2e`):** bổ sung nút hành động gọn **"Sao chép link"** cạnh **"Tài liệu"** trên từng dòng buổi học trong `ClassSessionsSection` (`/classes/$classId`, tab *Buổi học & luyện tập*) cho các buổi v2 đang hoạt động (sắp tới, hôm nay, đã học, kể cả lớp tạm dừng) và ẩn với buổi đã hủy, nghỉ lễ/đã dời lễ, toàn bộ vắng bảo lưu (`excused_shift`), dự kiến hoặc lớp legacy; mở rộng `student-portal-url.ts` với `buildStudentClassSessionUrl` (tái sử dụng chuẩn hoá origin và `parseStartDateStrict`) tạo URL `/student/classes/<classId>/sessions/<YYYY-MM-DD>`, đồng bộ trạng thái `"Đã sao chép"` trong 2 giây kèm `aria-label` chuẩn WCAG 2.5.3 và 1 vùng `aria-live="polite"` duy nhất (#1154).
- **Âm thanh, ảnh minh hoạ và từ đồng nghĩa cho từ vựng (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`):** giáo viên nghe thử và xoá audio của từ, tải ảnh minh hoạ (R2 `vocab-img/`, PNG/JPEG/WEBP ≤ 5 MB) và nhập từ đồng nghĩa (chip trong trình soạn, cột `Synonyms` / `Từ đồng nghĩa` khi import CSV, tool MCP); học viên có nút **Nghe 1x / Nghe chậm 0.6x** (fallback Web Speech API khi không có audio), xem ảnh và từ đồng nghĩa sau khi lật thẻ hoặc trả lời. Migration `0117` thêm cột `image_key`, `image_url`, `synonyms` kèm backfill ảnh cho các bộ từ đã clone từ thư viện (#1149).

### Fixed
- **Đồng bộ tài liệu buổi học khi mở rộng ngoài danh sách với popup Tài liệu buổi học (`apps/web`):** phần mở rộng chi tiết buổi trong `ClassSessionsSection` (`SessionExpandedDetails`) truy vấn và dùng chung logic phân loại/dedupe/badge cắt trang (`session-materials-display.ts`) với `SessionMaterialsModal` qua `sessionMaterialsQueryKey` (tách riêng dòng **Ghi chú giáo trình:** khi có ghi chú text khác `"—"`, hiển thị `bankMaterials` cho buổi dự kiến, hỗ trợ buổi manual không giáo trình, và invalidate `sessionMaterialsAllQueryKey` sau mỗi ghi kernel trong `DataProvider`) (#1157).

## 2026-12-04

### Added
- **Ảnh minh hoạ cho toàn bộ 72 bài Reading Self-study còn lại, tải ảnh R2 trên `/assignments/new` và CLI backfill Homework (`packages/api`, `packages/db`, `packages/ui`, `apps/server`, `apps/web`, `apps/e2e`):** chuẩn hoá 72 ảnh WebP `960×540` (`≤ 90 KB`, sạch chữ/watermark theo thứ tự nguồn gốc → kho ảnh mở → AI) kèm manifest xuất xứ và migration `0118` backfill `study_pack_exercise` + `assignment_prompt`; mở endpoint `PUT /api/assignments/images` (kiểm tra magic bytes PNG/JPEG/WebP bằng `matchesMaterialMagic` + `peekStream`, lưu vào R2 `library-images/`), thêm vùng **"Ảnh minh hoạ bài đọc (tuỳ chọn)"** (upload từ máy + dán URL + xem trước 16:9 + xoá) trên `/assignments/new`, và bổ sung CLI `backfill-homework-reading-images.ts` (preimage backup JSON + rollback SQL) (#1150).
- **Nút sao chép link bộ từ vựng của lớp học để gửi cho học viên (`apps/web`, `apps/e2e`):** bổ sung nút **"Sao chép link"** trên `DeckListRow` cho các bộ từ thuộc lớp (`classId` không rỗng) ở `/classes/$classId?tab=vocab` và `/vocab`, ẩn với bộ từ ngân hàng riêng (`classId === null`); chuẩn hoá origin cổng học viên qua `student-portal-url.ts` tạo URL `/student/practice/vocabulary/<deckId>`, đồng bộ trạng thái `"Đã sao chép"` trong 2 giây kèm `aria-label` chuẩn WCAG 2.5.3 và vùng `aria-live="polite"` duy nhất (#1148).
- **Hỗ trợ ảnh minh hoạ bài đọc và gắn ảnh cho bài Buổi 1 — Disney will open theme park in Middle East (`packages/api`, `packages/db`, `packages/ui`, `apps/server`, `apps/student`, `apps/web`, `apps/admin`):** bổ sung cột `study_pack_exercise.image_url` (`0115`), migration backfill `0116` cho `sysex-first-step-gt2-b01` và các `assignment_prompt` đã clone, truyền `imageUrl` qua `study-pack-clone` và `admin-library`, đóng gói ảnh editorial WebP `960×540` qua registry Vite `?url` (`@teacher-os/ui`) kèm `ReadingIllustrationFigure` ngoài vùng tô sáng ở màn làm bài/soi bài học viên và các màn xem trước (#1145).
- **Word Bank (chunks gợi ý) có cấu trúc cho bài Speaking và ẩn Answer key khỏi học viên (`packages/db`, `packages/api`, `packages/ui`, `apps/server`, `apps/web`):** thêm cột `assignment_prompt.word_bank` (`0114`, tối đa 40 cụm × 200 ký tự, chỉ cho Speaking), trình soạn `SpeakingWordBankEditor` và card `SpeakingWordBankCard` ở màn làm bài, xem trước và chấm bài; bài cũ ghi `Chunks gợi ý (...)` / `Word Bank (...)` trong phần hướng dẫn được tự tách làm word bank, các dòng `Answer key:` / `Đáp án:` được lọc khỏi giao diện học viên (#1140).

### Changed
- **Rút gọn card "Hướng dẫn làm bài" của Speaking và gập mẹo quay video vào mục mở rộng (`apps/student`):** giữ card `SpeakingGuideCard` gọn 2 gạch đầu dòng tự nhiên (hướng dẫn theo part và yêu cầu tải lên 1 file tối đa 50 MB), đồng thời gom lưu ý quay video 720p, cài đặt iPhone `"Tương thích nhất"` và danh sách định dạng hỗ trợ (`SPEAKING_FORMAT_LABELS`) vào khối `<details>` đóng mặc định (#1144).

### Fixed
- **In đậm và định dạng phần hướng dẫn ngữ pháp của 8 bài Foun GT1 còn lại (`packages/db`, `packages/api`, `packages/ui`, `apps/server`):** chuyển `b13, b16, b19, b23, b47, b50, b53, b54` sang rich HTML (tiêu đề, danh sách, in đậm, công thức) trong seed và migration `0113`; migration chỉ cập nhật `study_pack_exercise` và bản sao `assignment_prompt` còn khớp nguyên văn nội dung cũ, nên bài giáo viên đã sửa được giữ nguyên (#1141).

## 2026-12-03

### Changed
- **Index `due_at` và `due` trên `class_assignment` cùng test hồi quy giãn nhịp gửi lại thông báo (`packages/db`, `apps/server`, `docs`):** bổ sung migration thuần cộng thêm `0112_class_assignment_due_indexes.sql` tạo 2 non-unique index `class_assignment_due_at_idx(due_at)` và `class_assignment_due_idx(due)` giúp `runDailyDeadlineReminderCron` chạy `MULTI-INDEX OR` thay vì quét bảng, đồng thời bổ sung test hồi quy khoá cạnh biên cho cơ chế giãn nhịp `sendIntervalMs` trong `POST /api/notification-logs/resend-failed` (phần production đã giao ở #1110) (#906).
- **Bỏ quét toàn bộ lịch sử `vocab_review_log` ở `GET /api/kernel/vocab/progress/overview` (`packages/db`, `apps/server`):** thêm index `vocab_review_log_student_deck_reviewed_idx` (`0111`), tính `lastActivityAt` bằng `MAX(reviewed_at)` theo index và tính streak từ cửa sổ 30 ngày, chỉ truy vấn lùi khi streak chạm biên cửa sổ; kết quả hiển thị giữ nguyên, đo local nhanh hơn 3.8–10.3 lần (#1128).

## 2026-12-02

### Added
- **Công cụ MCP nhập và soạn ngân hàng từ vựng từ xa (`apps/server`):** thêm bộ tool MCP để nhập, tạo và chỉnh sửa từ vựng, dùng chung `vocab-service` với các route giáo viên (#1133).
- **Công cụ MCP giao bài theo buổi học của lớp (`apps/server`):** thêm tool MCP giao và quản lý bài tập theo buổi, dùng chung `class-assignment-service` (#1135). **Lưu ý:** scope MCP là nhãn tĩnh nên token MCP của giáo viên tạo trước bản này tự động có quyền giao bài cho cả lớp (tối đa 100 học viên) và gửi email ngay; thu hồi và cấp lại token nếu không muốn mở quyền này.

### Changed
- **Tab bài về nhà của buổi học đổi thành "Tài liệu mở rộng" và tách riêng bài được giao (`apps/web`, `apps/student`):** giáo viên và học viên thấy rõ tài liệu mở rộng khác bài tập được giao (#1131).

### Fixed
- **Ổn định test gửi lại email xác thực ở `apps/lms` và đóng modal xem trước PDF bằng `Escape` ở `apps/student` (`apps/lms`, `apps/student`, `apps/e2e`):** đổi `login.test.tsx` và `verify-email.test.tsx` sang chờ kết quả DOM (`findByText`) và `toast.error` kèm trạng thái nút sau `finally` thay vì đọc DOM ngay sau lời gọi mock tiền-`await`; chuyển gắn listener `Escape` và quản lý focus trong `StudentPreviewDialog` sang `useLayoutEffect` (tôn trọng `event.defaultPrevented`, kèm unit test `MutationObserver` kiểm chứng chu kỳ commit) và bổ sung kiểm tra hai lượt (fast-`Escape` và trạng thái PDF sẵn sàng `"Trang 1 / 2"` + focus nút `"Đóng"`) trong `class-shared-materials.spec.ts` (#1129).

## 2026-12-01

### Added
- **Cơ chế dọn và phục hồi bản ghi `notification_record` kẹt ở trạng thái `queued` (`packages/db`, `apps/server`, `docs`):** bổ sung cột nullable `notification_record.queued_at` và index `notification_record_status_queued_idx` (migration cộng thêm `0109_notification_record_queued_at.sql`), cập nhật `requeueSingleFailedNotification` / `requeueFailedNotifications` đặt `queued_at` và `sent_at = null` khi gửi lại thủ công, mở rộng `deliverNotifications` với `maxPasses` / `budgetMs` / `monotonicNow` / `now` / giữ thứ tự `ids`, và thêm `runStuckNotificationRecoveryCron` trên lịch `*/10 * * * *` (thu hồi ngay tối đa `50` dòng `>= 2h`/hết lượt/thiếu email hoặc hoàn tất thuần `in_app`, đồng thời tự thử gửi lại tối đa `15` dòng trong cửa sổ `[15m, 2h)` giữ nguyên `resend_epoch` với `maxPasses: 1` + `25s` budget và xác thực quyền sống `session_link_reminder`) (#905).
- **Điểm danh 5 trạng thái kèm buổi bù tự động (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`, `DESIGN.md`):** mỗi học viên trong buổi được chọn **Có mặt**, **Đi muộn**, **Vắng dời buổi** (tối đa 3 lần/enrollment, tự sinh 1 buổi bù cuối khóa), **Vắng không bù** hoặc **Bảo lưu buổi**; liên kết buổi gốc ↔ buổi bù lưu ở bảng mới `attendance_absence_shift` (migration cộng thêm `0110_attendance_absence_shift.sql`); cổng học viên hiển thị nhãn vắng/buổi bù tương ứng; tab web mở từ trước deploy (không gửi `?v=2`) lưu lại ca không làm mất buổi bù (#948).

### Changed
- **Lịch dạy gom ca theo buổi Sáng / Trưa-Chiều / Tối và làm rõ nút tab Buổi học (`apps/web`, `DESIGN.md`):** view Ngày ở `/schedule` nhóm ca theo 3 khung giờ, view Tuần thu gọn ô ngày trống; tab Buổi học của lớp đổi nhãn thành **"Tạo link Zoom tự động (N)"** và **"+ Thêm buổi thủ công"** kèm dòng giải thích (#948).
- **Thiết kế lại tab Tiến độ ở `/teacher/vocab` (`apps/web`, `apps/server`, `packages/api`, `packages/ui`, `DESIGN.md`):** xem tiến độ từ vựng theo lớp (kể cả phạm vi `"Chưa xếp lớp"`), biểu đồ hoạt động 7/30 ngày, danh sách học viên cần chú ý và slide-over chi tiết từng học viên (#1122).
- **Chuẩn hoá và phóng to nút quay lại (`packages/ui`, `apps/web`, `apps/student`, `apps/admin`, `apps/lms`, `DESIGN.md`):** mọi link quay lại dùng chung `BackButton` dạng nút viền, vùng chạm ≥ 44px trên mobile (#1123).
- **Skeleton khi tải panel bài kiểm tra đầu vào và trạng thái rỗng rõ hơn ở trang học viên (`apps/web`):** panel chấm placement hiển thị skeleton thay cho chữ đang tải; mục placement trên `/students/:id` là một region có nhãn và trạng thái rỗng đầy đủ hơn.
- **Gỡ cụm metadata `Band · Kỹ năng · Hình thức` trên card lớp học khu vực giáo viên (`apps/web`, `DESIGN.md`):** thu gọn dòng tiêu đề phụ trên thẻ lớp tại `/classes` chỉ còn `STT · Loại lớp` (`01 · IELTS`, `02 · Giao tiếp`) bằng cách bỏ `classMeta(c)` khỏi card; giữ nguyên bộ lọc chip theo `mode`, `classMeta(c)` ở các trang học viên (`/students`, `/students/$studentId`), và bổ sung unit/E2E test kiểm chứng (#1117).
- **Giãn nhịp gửi lại thông báo nền và kẹp giới hạn lô requeue (`apps/server`):** chuẩn hoá `resolveNotificationSendIntervalMs` (`550ms` mặc định khi chạy trong `runInBackground`, `0ms` khi đồng bộ và tôn trọng override `notificationSendIntervalMs`) cho `emitNotifications`, `triggerResendDelivery` (`POST /api/notification-logs/resend-failed`), và `POST /api/debt-reminders`; đồng bộ `notificationSendIntervalMs` qua `AppDeps` và các sub-route thông báo; chuyển `POST /api/debt-reminders` sang gửi theo `queuedEmailIds` kèm `.catch` che bí mật qua `sanitizeDeliveryError` trên nhánh nền; và kẹp `filter.limit` trong `requeueFailedNotifications` vào `[1, RESEND_BATCH_LIMIT]` qua `clampRequeueBatchLimit` để bảo đảm truy vấn luôn dưới trần 100 tham số bind của Cloudflare D1 (#1110).

### Fixed
- **Sửa mất tương phản chữ tab Placement Test đang active khi bật dark mode và bổ sung tự cuộn mobile (`apps/student`, `apps/e2e`):** thay thế tablist tự viết trong `PlacementTestRunner` (`apps/student/src/components/placement/placement-test-runner.tsx`) bằng component `<Tabs>` chuẩn v2 (`apps/student/src/components/ui/tabs.tsx`) kèm `disabled?: boolean`, `shrink-0`, `disabled:pointer-events-none disabled:opacity-50` và `transition-shadow` (loại bỏ `transition-[color,box-shadow]` gây flash `1.00:1` ở frame `0ms` khi `.dark` đổi `--background` tức thì về `oklch(0.145 0 0)`), chuyển `<header>` từ `space-y-4` sang `flex flex-col gap-4` cùng `className="mb-0 self-start"` giữ nguyên khoảng cách `16px` trước banner và bảo toàn `useScrollActiveTab` cho mobile `375×812` / `320×568`, kèm unit test TDD (`85/85` files, `908/908` tests) và E2E đo tương phản composite WCAG `0ms` + `200ms` (`student-placement-test.spec.ts`) (#782).
- **Che log lỗi thô trong `triggerResendDelivery` và phần tham số `DrizzleQueryError` của `sanitizeDeliveryError` (`apps/server`):** bọc toàn thân `triggerResendDelivery` (`POST /api/notification-logs/:id/resend` và `POST /api/notification-logs/resend-failed`, cả nhánh sync lẫn `runInBackground` và `notificationDepsFrom`) bằng `try/catch` + `.catch` gọi `logResendDeliveryError` để giữ nguyên fail-open `200` và chỉ ghi log chuỗi đã lọc qua `sanitizeDeliveryError(message).rawError` thay vì object `Error` thô; đồng thời nâng cấp `sanitizeDeliveryError` bóc lặp tiền tố `E-selfomy-alignment-010:` và che đuôi `\r?\nparams: ...` thành `\nparams: [REDACTED]` khi khớp `/(?:^|:\s*)Failed query:/im` (tránh lộ email/tên học viên qua log worker hoặc `last_error`), giữ nguyên che `Bearer` / `re_...` và cắt `<= 500` ký tự (#897).
- **Cô lập cron đồng bộ & hết hạn recording Zoom theo `classId` trong E2E trên `local.db` dùng chung (`apps/server`, `apps/e2e`):** bổ sung `RecordingSyncCronOptions` (`{ classId?: string }`) tuỳ chọn kèm `resolveRecordingCronScope` fail-closed (trả về toàn `0` khi truyền object thiếu/rỗng `classId`) cho `runRecordingExpiryCron` và `runRecordingSyncCron` trên cả 3 truy vấn DB mà giữ nguyên `MAX_CRON_REUP_PER_TICK = 2` và lời gọi production 1 tham số tại `scheduled.ts`; cập nhật `POST /__e2e/run-recording-cron` trong `boot.ts` với loopback guard (`403`), parse body chặt qua `c.req.text()`, validate `nowIso` + trimmed `classId`, và bộ đếm `trashCalls` cục bộ qua `scopedZoomClient`; đồng thời gỡ vòng lặp `MAX_CRON_TICKS` trong `zoom-meeting.spec.ts`, reset đủ 5 cờ `fakeZoom` ở `beforeEach`/`finally` và bổ sung test cô lập reup/expiry/400 (#1011).
- **Ẩn ngay bảng điều khiển và hiển thị skeleton tải bài tập ngay khi điều hướng (`apps/student`):** đặt `pendingMs: 0`, `pendingMinMs: 0` và `pendingComponent` dùng `QuizRoutePending` nhẹ (tách thành chunk nhẹ dùng chung, có `role="status"` và liên kết «Thoát» hoạt động ngay cả khi dữ liệu đang tải) trên các route `/learn/quizzes/$assignmentId`, `/learn/quizzes/practice/$testId` (chỉ bật khi `PRACTICE_ROUTES_LIVE` mở), `/learn/quizzes/attempt/$attemptId` và `/detail`, đồng thời kiểm tra `abortController.signal.aborted` sau khi loader tải xong để bỏ qua redirect, dọn localStorage hoặc query nối tiếp trễ khi học viên bấm «Thoát» giữa chừng (#984).

## 2026-11-30

### Added
- **Làm bài dạng shadowing (`apps/student`, `apps/web`, `apps/server`, `packages/api`, `packages/db`):** học viên nghe, nói theo từng câu, ghi âm phát lại tại máy và tự đánh giá; tiến độ lưu theo câu; 13 bài trong bộ `First Step/GT2` dùng dạng này (#1091).
- **Giải thích từng câu khi xem lại bài (`apps/server`, `apps/student`, `apps/web`, `packages/ui`, `packages/db`, `packages/infra`):** tạo bằng OpenAI một lần cho mỗi đề rồi dùng chung, thay cho link nguồn ngoài; cache ở bảng `quiz_explanation_cache` (migration cộng thêm `0104_quiz_explanation_cache.sql`) (#1094).
- **Logo monogram Cô Mỹ cho favicon, sidebar và trang đăng nhập (`packages/ui`, `apps/lms`, `apps/web`)** (#1105).

### Changed
- **Tải trang và chuyển menu khu vực giáo viên nhanh hơn (`apps/web`, `apps/lms`, `apps/server`, `packages/auth`):** cache dài hạn cho asset có hash, preconnect tới API, khôi phục code splitting theo route và gom truy vấn snapshot vào một `db.batch` (#1092).
- **Ẩn trình độ và band điểm ở lớp, giáo trình Giao tiếp (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`):** migration `0107_clear_communication_class_syllabus_level.sql` xoá giá trị `level` cũ của lớp và giáo trình Giao tiếp; lớp IELTS giữ nguyên (#1102).
- **Sửa lịch học trước ngày khai giảng thực tế (`apps/server`, `apps/web`, `packages/api`):** đổi được ngày học và giờ học kể cả khi đã chốt khai giảng, tổng số buổi vẫn khoá (#1086, đã lên production riêng qua #1090).
- **Giới hạn và thêm backoff khi retry Zoom Trash (`packages/db`, `apps/server`, `README.md`, `docs`):** phân loại lỗi Zoom Trash theo mã lỗi có cấu trúc (`upstreamStatus` / `zoomCode`) để dừng lịch cron tự động ngay ở lần đầu khi thiếu quyền (`403`/`4711`/`104`, có tự làm mới `tokenCache` 1 lần kèm cooldown 60s cho `4711` từ token cache cũ), áp dụng exponential backoff `1h -> 24h` tối đa `8` lần trong `7 ngày` cho lỗi tạm thời (`429`/`5xx`/mạng), ưu tiên dòng `pending` trước `failed`, ngắt vòng Trash khi gặp `429`, và giữ nút `Đồng bộ recording` thử lại thủ công sau khi cấp scope (migration cộng thêm `0106_zoom_trash_retry_backoff.sql`) (#1004).
- **Cập nhật nhãn hướng dẫn ghi âm bài shadowing (`packages/ui`, `open-design`):** đổi nhãn nút micro ở trạng thái chờ từ `"Nhấn để nói đuổi theo câu mẫu"` sang `"Nhấn để nói theo câu mẫu"` (#1095).

### Fixed
- **Hỏi xác nhận trước khi nộp bài (`apps/student`):** mọi lượt bấm `Nộp bài` đều qua hộp thoại, tránh nộp nhầm (#981).
- **Giao lại bộ đề tự học không còn ghép tiêu đề mới với nội dung cũ (`apps/server`, `.github`, `docs`):** prompt đã tạo được làm mới hoặc tách phiên bản, bài đã giao giữ nguyên; thêm workflow kiểm tra D1 chỉ đọc `audit-1084` (#1084).
- **Tách khóa Resend `Idempotency-Key` theo từng đợt gửi lại thông báo (`packages/db`, `apps/server`, `docs`):** bổ sung cột `notification_record.resend_epoch` (`DEFAULT 0 NOT NULL`, migration cộng thêm `0108_notification_record_resend_epoch.sql`) tăng nguyên tử trong `requeueSingleFailedNotification` / `requeueFailedNotifications` mà giữ nguyên `idempotency_key` nghiệp vụ, `read_at` và không nhân bản thông báo in-app; `buildDeliveryIdempotencyKey` giữ `recordId` ở epoch `0` (tương thích rolling deploy và `deliverSingleClassInviteSync`) và dùng `${recordId}:resend:${epoch}` (bảo toàn hậu tố trong 255 ký tự) từ epoch `1` trở lên để tránh Resend `409 invalid_idempotent_request` khi giáo viên sửa email học viên rồi gửi lại trong 24 giờ; `deliverNotifications` và `deliverSingleClassInviteSync` bổ sung CAS guard theo `resend_epoch`, `expectedEpochById` / `pinnedEpochById` và re-check sau sleep pacing (#904).
- **Chặn tổ hợp câu trả lời mâu thuẫn trong wizard onboarding và API học viên (`packages/api`, `apps/server`, `apps/student`, `apps/e2e`):** thêm bộ kiểm tra nhất quán dùng chung `validateOnboardingConsistency` (quy tắc `LEVEL_ENTRY_SCORE_MISMATCH`, `TARGET_BELOW_ENTRY_SCORE`, `TARGET_BELOW_CURRENT_LEVEL` cho IELTS và Giao Tiếp/CEFR, fail-open với chuỗi ghép hoặc khác thang đo và bỏ qua kiểm tra trình độ khi chọn `Chưa rõ`); `POST /api/student/onboarding` tách kiểm tra cấu trúc (`400 { error: "invalid body" }`) khỏi lỗi nhất quán (`400 STUDENT_ONBOARDING_CONTRADICTION`) trên `effectiveEntryScore` và cho phép xóa điểm đầu vào có sẵn bằng `entryScore: ""`; UI Step 1 hiển thị cảnh báo `role="alert"` kèm gợi ý trình độ khớp, Step 2 khóa các mục tiêu thấp hơn ngưỡng với độ tương phản đạt chuẩn AA và hỗ trợ cờ lỗi mục tiêu cũ khi quay lại chỉnh (#898).
- **Chờ mount hoàn tất và settle đúng lúc trước khi chụp màn hình `app` trong `design:compare` (`scripts/design-compare`):** thay `settle(stepPage)` ở vòng chụp `app` của `capture.mjs` bằng hàng rào `waitForAppScreenReady` + `evaluateAppScreenReadiness` trong `harness-lib.mjs` (neo chặt `origin` và allowlist route theo `auth`, chờ qua `#boot-status`, `workspace-loading-skeleton`, `svg.animate-spin`, màn lỗi chặn, landmark nội dung và `aria-busy` / `"Đang tải…"`, rồi settle một lượt `fonts.ready` + `networkidle` có headroom `idleBudget >= 50` + double-`rAF` + re-check và reset cờ khi navigation error thay thế document), đồng thời mở rộng `redactLog` che cả token percent-encoded trong `returnUrl` và giữ nguyên `assertNonBlankPngFile` (#987).
- **Đồng bộ `AUTH_ASSUME_EMAIL_VERIFIED` cho `/mcp`, ép `Cache-Control: no-store`, cải thiện UX `403` cho trợ giảng và đẩy lọc/phân trang xuống SQLite (`apps/server`, `apps/web`):** `verifyMcpBearerToken` nhận `assumeEmailVerified` dùng chung từ `index.ts` giống `getSessionUser` (vẫn fail-closed khi cờ tắt); `mcpRoutes` gắn `Cache-Control: no-store` qua `buildMcpNoStoreResponse` (giữ `no-transform` nếu có và xử lý status không body `204`/`205`/`304`); `update_assignment_prompt` dùng thông báo từ chối riêng khi thiếu media thay vì báo đã lưu nháp; `listAssignmentPrompts` và `listAssignmentTests` đẩy lọc `query` + `LIMIT`/`OFFSET` qua `db.batch` xuống SQLite (escape `\`/`%`/`_`, hỗ trợ `COALESCE`, chữ hoa/thường tiếng Việt `Đ`/`đ` và chunk `inArray`); `McpTokenCard` ẩn form/badge/nút `"Thử lại"` và hiển thị thông báo quyền trung tính khi nhận `403`, đồng thời chống tràn ngang ở viewport `320px` (#1034).
- **Ẩn email Gmail cá nhân của giáo viên khỏi thẻ lớp và API học viên (`packages/api`, `apps/server`, `apps/student`, `apps/e2e`, `DESIGN.md`):** `loadOrgTeacher` ngừng truy vấn và trả `user.email` trên cả 4 endpoint học viên (`/overview`, `/classes/:classId`, `/classes/:classId/sessions/:date`, `/schedule`), trả `email: ""` kết hợp `studentTeacherSchema.email` dùng `.catch("")` để giữ tương thích tab trình duyệt cũ trong lúc rolling deploy; `ClassCard`, `ClassInfoCard` và header `ClassDetailView` chỉ hiển thị tên/avatar giáo viên và bỏ liên kết `mailto:` / nút `"Nhắn giáo viên"` (#967).
- **Thông báo rõ khi học viên mở `/teacher` hoặc đăng nhập sai cổng (`packages/auth`, `packages/ui`, `apps/lms`, `apps/student`, `apps/web`, `apps/admin`, `apps/e2e`):** `WrongRoleNotice` hiển thị rõ thông điệp không có quyền truy cập khu vực giáo viên/học viên/quản trị theo token cảnh báo `DESIGN.md`, giữ banner trên `/student/onboarding` và các nhánh `StudentErrorView` không bọc `StudentShell`, gắn cờ khi `returnUrl` thuộc cổng khác ở `/`, `/login` và fallback `403`, kèm E2E phủ `/teacher` và `/teacher/` (#966).
- **Hỗ trợ `OptionBankList` cho đề trộn dạng trong `PromptStudentPaper`, đồng bộ đóng drawer `< 1360px` và dọn định dạng (`apps/web`, `apps/e2e`, `CHANGELOG.md`):** `PromptStudentPaper` dùng `optionBankKindFor` để hiển thị `OptionBankList` cho cả đề trộn dạng có câu con bankable; `/teacher/assignments` reset `drawerOpen` khi `activePrompt` trở về `null` trên `< 1360px` (kèm phòng thủ trong `PromptPreviewPanel`); chuẩn hoá khoảng trắng mục `2026-11-27` và JSDoc `class-assign.spec.ts` (#1046).
- **Lời chào trang chủ học viên hiển thị đầy đủ tên học viên (`apps/student`, `apps/e2e`):** `GreetingHeader` giữ nguyên tên hiển thị đã lưu qua `resolveStudentGreetingName` (chuẩn hoá khoảng trắng, fallback `me.user?.name` rồi `"bạn"` và xuống dòng an toàn trên màn hình hẹp) thay vì cắt lấy từ cuối cùng khiến tên như `"Grok Test Student"` bị rút thành `"Chào Student"` (#969).
- **Trang chủ học viên giữ nguyên khung khi dữ liệu tải xong (`apps/student`, `apps/e2e`):** khung lúc đang tải và lúc có dữ liệu là một, nên focus bàn phím và drawer mobile đang mở không còn bị mất; kèm sửa spec footer sidebar đo DOM trước khi vẽ xong.

## 2026-11-29

### Changed
- **Thiết kế lại panel chấm bài kiểm tra đầu vào (`apps/web`, `apps/e2e`, `DESIGN.md`):** modal chi tiết lead ở `/leads` và thẻ trên `/students/:id` có thẻ tổng quan 6 chỉ số, bảng đáp án lọc câu sai, khối Writing/Speaking hai cột với nhận xét tiêu chí thu gọn, khối `Kết quả & xếp lớp` và thanh thao tác bám đáy kèm checklist tiến độ; không đổi API hay DB (#1081).
- **Thay nội dung bộ đề tự học `First Step/GT2` bằng 73 bài tự chấm và dọn thẻ bài tập học viên (`packages/db`, `packages/api`, `apps/student`, `.github`, `docs`):** 48 bài Reading và 25 bài Listening dùng chung 14 file audio trên R2; thẻ bài tập bỏ dòng thông tin phụ và badge `Có thể làm trước` ở nhóm sắp tới; thêm workflow chạy tay đồng bộ audio staging (#1075).
- **Tối ưu truy vấn cron nhắc link buổi học online bằng index `lesson_date_status_idx` (`packages/db`, `apps/server`, `docs/production-release-runbook.md`):** bổ sung composite index `lesson(date, status)` (migration cộng thêm `0103_lesson_date_status_idx.sql`) giúp `runSessionLinkReminderCron` chuyển từ quét toàn bảng (`SCAN lesson`) sang tìm theo index (`SEARCH lesson USING INDEX lesson_date_status_idx`) mỗi lượt 10 phút; `/readyz` tự động kiểm tra sự hiện diện của index mới (#1053).

### Fixed
- **Học viên bấm `Tiếp tục` không còn bị bản nháp Writing cũ ghi đè bài đã lưu (`apps/student`, `packages/ui`, `apps/server`):** bản nháp cục bộ chỉ được dùng khi khớp giá trị server đã xác nhận và được xoá sau khi lưu thành công; route tải đề trả `Cache-Control: no-store`; footer bỏ mốc cũ (#1065).
- **Cổng LMS báo rõ khi mở sai vai trò, nhận alias đăng ký và sửa bảng thư viện đề (`apps/lms`, `apps/student`, `apps/admin`, `apps/web`, `packages/auth`, `packages/ui`):** thêm màn hình chờ lúc tải; `/register`, `/signup`, `/auth/register` chuyển tới tab đăng ký; form đăng ký yêu cầu nhập lại mật khẩu và đồng ý điều khoản; thêm favicon (#891, #892, #893, #895, #896, #899).
- **Sửa cảnh báo, locale, tương phản và tải trang đầu của khu vực giáo viên (`apps/web`, `packages/ui`, `apps/server`, `packages/db`):** chỉ nhắc `nợ học phí` khi còn phải thu và tách lý do `sắp hết gói`, nhãn và ô ngày giờ theo tiếng Việt, nút Zalo bị vô hiệu khi chưa có số, chữ phụ đậm hơn; trang tải snapshot song song với kiểm tra phiên và thêm index đọc (migration `0102`) (#960, #962, #968, #970, #972).
- **Đồng bộ audio YouTube của bộ đề tự học giải được JS challenge (`packages/db`):** truyền `--remote-components ejs:github` cho `yt-dlp` (#1077).
- **Sửa một loạt lỗi giáo viên sau đợt kiểm thử tích hợp (`apps/web`, `apps/e2e`):**
  - Lưu đề vào ngân hàng hiện thẻ thành công cả khi snapshot chỉ `committed`, kèm notice tải lại để đồng bộ cache cục bộ, xóa bản nháp và không cho autosave viết lại bản nháp sai band / thiếu đáp án (#980).
  - Hạn giao bài mặc định là cuối ngày hôm nay, kèm lối chọn nhanh Hôm nay / Ngày mai / Cuối buổi / Một tuần đồng bộ trên cả hộp thoại ngân hàng và hộp thoại lớp (#983).
  - Nút Hủy và xác nhận đổi kỹ năng/dạng đề dùng hộp thoại của ứng dụng (`ConfirmDialog`), không còn `window.confirm` (#964).
  - Trang bài test đầu vào tắt khóa `beforeunload` và chặn điều hướng của `useBlocker` khi chưa có thay đổi chưa lưu (#963).
  - Form tạo lớp gắn lỗi cạnh từng ô bắt buộc ngay từ lần gửi trống và làm sạch thuộc tính ARIA trên `ChipMulti` (#965).
  - Nút Xóa giáo trình bị vô hiệu kèm tooltip khi mẫu đang được lớp sử dụng (#971).
  - Thẻ lớp tách «đã diễn ra» khỏi «đã điểm danh», đồng bộ thanh tiến độ ở trang chi tiết giáo trình, và số bài nộp dùng cùng mẫu số `đã nộp / còn lại` (#973).
  - Tinh chỉnh checkbox «Chọn tất cả» trong hộp thoại giao bài: tăng vùng chạm và bo góc 4px (tiếp nối #982/#1041).
- **Sửa xử lý chuyển khoản học phí SePay khi thiếu tiền tố `TKP<va>`, dính liền nội dung ngân hàng và cô lập STK cũ (`packages/api`, `apps/server`, `docs`):**
  - Webhook (`POST /webhooks/sepay`) và nút `Đối soát` (`POST /api/bank-link/reconcile`) vẫn gạch nợ (hoặc ghi nhận `invoice_paid` vào hàng đợi chưa khớp nếu hóa đơn đã thu đủ) khi khoản chuyển vào đúng STK gốc kèm mã thanh toán của chính tổ chức dù phụ huynh gõ thiếu tiền tố `TKP<va>` (`subAccount`/`va` rỗng), trong khi vẫn lọc bỏ tiền cá nhân không mã, mã lạ, mã tổ chức khác hoặc giao dịch mang `subAccount` của VA khác.
  - Hỗ trợ trích xuất mã `MSMY`/`TOS` khi ngân hàng dính liền (`SEVQRTKPMMYMSMY…`, `TKPMMYTOS…`, `SEVQRTKPMMYTOS…`, `SEVQRMSMY…`, `SEVQRTOS…`) và siết lookahead trong `matchesTkpVa` để tránh trùng với từ thường (`TOSHIBA123`).
  - Bỏ qua STK cũ trong `past_bank_account_xids` nếu đã có tổ chức khác (hoặc chính tổ chức) liên kết active, đồng thời trả đúng `matchStatus` thực tế từ DB ở `ingestTransaction` (#1067).

## 2026-11-28

### Added
- **Giáo viên xoá học viên khỏi lớp từ tab `Học viên` (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`, `apps/e2e`):** học viên `invited` bị xoá hẳn; học viên `active` chuyển sang `removed` (cột `enrollment.removed_at`, unique index chỉ áp cho bản ghi chưa `removed` nên ghi danh lại được — migration `0101`). Buổi đã điểm danh hoặc có ghi chú, bài đã nộp, hóa đơn, lịch sử thanh toán và hồ sơ được giữ; buổi chưa điểm danh, bài làm dở, bài giao chưa nộp bị dọn và gói buổi học bị huỷ. Chỉ vai trò được quản lý trạng thái lớp mới thao tác được (`ta` nhận `403`), thao tác đồng thời trả `409` (#1055).
- **Gửi link buổi học online trước 2 tiếng (`packages/api`, `apps/server`, `apps/web`, `packages/infra`):** email khai giảng của lớp `Online` báo trước việc này; cron `*/10` hiện có gửi email `session_link_reminder` kèm nút `Tham gia buổi học` khi còn tối đa 120 phút và buổi đã có link `https://`, chống gửi trùng theo lớp, ngày giờ và học viên (#1051).

### Changed
- **Chuyển thu học phí tự động từ SePay Bank Hub sang SePay thường (`my.sepay.vn`) (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `packages/infra`):** webhook `POST /webhooks/sepay` xác thực HMAC-SHA256, nút `Đối soát` dùng SePay API v2, mã thanh toán mới dạng `MSMY` + 8 ký tự (vẫn nhận mã `TOS...` cũ), hỗ trợ tài khoản ảo theo nội dung `TKP` (cột `org_bank_link.va_code`, migration `0100`). Giáo viên cấu hình tài khoản ngân hàng tại `/teacher/profile`; toàn bộ luồng và biến môi trường Bank Hub bị gỡ, thay bằng `SEPAY_WEBHOOK_SECRET`, `SEPAY_API_TOKEN`, `SEPAY_API_BASE_URL`. Chống ghi trùng giữa webhook và `Đối soát` được kiểm tra ngay trong batch ghi sổ, nên hai kênh chạy đồng thời không cộng một khoản chuyển hai lần; hai lệnh gán thủ công đồng thời cho cùng một giao dịch chỉ lệnh đầu thành công, lệnh sau nhận `404` (#1052, #329).
- **Thiết kế lại email hóa đơn mới và email nhắc học phí (`packages/api`, `packages/auth`, `apps/server`):** hiển thị mã hóa đơn, học viên, lớp, số tiền cần thanh toán, hạn tiếng Việt, thẻ VietQR khi tổ chức đã liên kết ngân hàng, nút tới trang thanh toán công khai và link phụ về cổng học viên; log mailer che token `/pay/<token>` (#1058).
- **Email khai giảng bỏ dòng `Trình độ` và thay `Thời lượng` bằng `Ngày kết thúc khóa học dự kiến` (`packages/api`, `apps/server`, `apps/web`):** áp dụng cho email HTML, bản chữ và khung xem trước trong hộp thoại xác nhận khai giảng (#1048).
- **Mở mục Từ vựng (`/student/practice/vocabulary`) trên PROD và giữ ẩn các đường dẫn tự luyện còn lại (`apps/student`, `AGENTS.md`, `docs/production-release-runbook.md`):** khi `VITE_STUDENT_PRACTICE_ENABLED !== "true"` (mặc định trên PROD), sidebar học viên hiển thị mục cấp 1 **Từ vựng** (`/practice/vocabulary`), `/practice` chuyển hướng về `/practice/vocabulary`, còn `/practice/$skill` (reading/listening/writing/speaking), `/history` và `/learn/quizzes/practice/$testId` trả về trang 404 (`NotFoundPage`) ngay tại `beforeLoad`; staging và E2E (`VITE_STUDENT_PRACTICE_ENABLED="true"`) giữ nguyên đầy đủ 5 kỹ năng + Lịch sử (#1054).

### Fixed
- **Đường dẫn cổng học viên trong email khai giảng và khung xem trước trỏ đủ `<origin>/student/classes` (`apps/web`, `apps/server`):** khung xem trước không còn hiện `/classes`; server chỉ nhận origin `http(s)` hợp lệ (#1066).
- **Sửa lỗi hiển thị hóa đơn học phí học viên, ẩn tiêu đề QR khi chưa liên kết ngân hàng, bỏ nháy polling 5 giây và điều hướng thẳng thông báo hóa đơn (`packages/ui`, `apps/student`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Chuẩn hóa các ô stat `"Còn lại"` / `hot` trong `apps/student` (`$invoiceId.tsx`, `tuition-list.tsx`, `stat-card.tsx`) về thẻ sáng chuẩn design v2 (`bg-card border shadow-sm`, giá trị `text-destructive` khi còn nợ > 0 và `text-foreground` khi `0đ`, hỗ trợ hóa đơn thu tay `status === "paid"` / `reason === "PAID"` / `amountDue <= 0`) để không còn tàng hình trên cả Light & Dark.
  - Cập nhật `PaymentQrPanel` (`packages/ui`) để ẩn heading `"Chuyển khoản theo QR dưới đây"` khi không có QR (`paid`, `nolink`, hoặc `payable: true` nhưng thiếu `bank` → fallback về `nolink`).
  - Loại bỏ nháy `"Đang tải…"` mỗi 5 giây trên `/student/tuition/$invoiceId` bằng `refetchInterval` của TanStack Query sau `StudentPageGate` (`queryKey: ["student", "invoice-payment", orgId, invoiceId]`, dừng khi `hidden` / `error` / quá 15 phút, tự phục hồi khi tab quay lại, giữ QR khi poll nền lỗi thoáng qua, heal/invalidate cache `["student", "invoices"]` và bổ sung nút `← Học phí` khi lỗi).
  - Trỏ thẳng `linkPath` của `invoiceIssuedEvent` và `tuitionReminderEvent` sang `/tuition/<invoiceId>` (fallback `/tuition` nếu ID rỗng hoặc `.`/`..`) (#1059).

## 2026-11-27

### Added
- **MCP Server từ xa (`/mcp`) và trang quản lý mã truy cập cá nhân (`PAT`) cho Claude Desktop để soạn đề 6 kỹ năng & Full Test (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `docs/claude-desktop-mcp.md`):**
  - Thêm bảng `mcp_token` (migration `0099`, prefix `tos_mcp_`, hash SHA-256, tối đa 10 mã/giáo viên, hạn mặc định 90 ngày, redact log tự động) và bộ API `/api/mcp-tokens` kèm service dùng chung `assignment-service.ts` giữ nguyên khóa chỉnh sửa (`CONTENT_LOCKED`, `WRITING_SECTION_LOCKED`, `PARTS_LOCKED`).
  - Mở endpoint Streamable HTTP `POST/GET/DELETE /mcp` (`@modelcontextprotocol/server` v2 stateless) với 10 tool soạn/cập nhật/xem đề 6 kỹ năng & Full Test (mặc định `draft`, tự hạ `draft` khi thiếu media ở Reading diagram / Listening / map, không có tool xoá), 1 resource catalog, 2 prompt mẫu; siết fail-closed auth (`role = 'teacher'`, `TEACHER_EMAILS`, `emailVerified`, `canPublishGrade`), kiểm tra `Origin`, và giới hạn body `512 KiB`.
  - Thêm thẻ **Kết nối Claude Desktop (MCP)** tại `/teacher/profile` tạo/thu hồi mã, che secret mặc định một lần duy nhất, sao chép `claude_desktop_config.json`, và hướng dẫn cài đặt 3 bước tại `docs/claude-desktop-mcp.md` (#1029).
- **Reup cloud recording Zoom lên bucket R2 private, tự xoá sau 90 ngày và phát ngay trong app (`packages/db`, `packages/api`, `packages/infra`, `apps/server`, `apps/web`, `apps/student`):** cron `*/10` và nút `Đồng bộ recording` tải 1 file MP4 chính sang bucket `recordings` (migration `0098`), commit D1 xong mới đưa bản gốc Zoom vào Trash; lỗi tải thì giữ link Zoom dự phòng (#994).
- **Giáo viên mở và xem chi tiết bài làm tự chấm (`packages/api`, `packages/ui`, `apps/server`, `apps/web`, `apps/e2e`):** bài Reading, Listening, Grammar, Vocabulary (bài giao lớp và Tự luyện) mở được từ tab bài tập của lớp, trang học viên và hàng chờ chấm, hiển thị câu trả lời, đáp án đúng, giải thích, thẻ điểm và audio/transcript; hợp đồng API v1 giữ nguyên để an toàn deploy skew (#978).

### Changed
- **Thiết kế lại trang tổng quan Từ vựng của học viên (`/student/practice/vocabulary`) (`packages/api`, `packages/ui`, `apps/server`, `apps/student`, `DESIGN.md`):** trang gồm 5 khối theo thứ tự ưu tiên ôn tập (`Hôm nay` kèm đếm ngược và chuỗi 7 ngày, `Trí nhớ của bạn` theo 5 cấp, `Gợi ý cho bạn`, `Bộ từ đang học` có tìm kiếm và lọc, `Thư viện từ vựng`), bộ lọc đồng bộ URL `?f=&lv=&q=`, Light + Dark; `GET /api/student/vocab/overview` bổ sung `streakDays` và `decks[].levelDistribution`, không có migration. Tab học viên mở sẵn từ trước khi deploy cần tải lại trang để xem được trang này (#1042).
- **Thiết kế lại toàn diện trang Ngân hàng bài tập (`/teacher/assignments`) theo master-detail layout kèm giao nhiều lớp, lịch sử giao thật và xóa bản nháp (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`, `DESIGN.md`):**
  - Thêm endpoint `DELETE /api/assignments/prompts/:id` nguyên tử trong `assignment-service.ts` (`403` với `ta`, `404` với org khác/`libraryRef`/`demo-prompt:`, `409 PROMPT_DELETE_NOT_DRAFT` cho đề `ready`, `409 PROMPT_DELETE_REFERENCED` khi được tham chiếu ở `class_assignment`, `assignment_test_part` hoặc `study_pack_item` để bảo vệ bài làm học viên trước cascade) và gắn action `delete-assignment-prompt` qua kernel store.
  - Redesign `/teacher/assignments` (`open-design/assignments.html`, Light + Dark): 4 thẻ KPI lọc trạng thái, thanh tìm kiếm tiếng Việt không dấu debounce 300ms (phím tắt `/`), select `Phần thi` có `<optgroup>`, `Trạng thái`, `Sắp xếp`, dải chip kỹ năng `<fieldset>` cuộn ngang với đếm `aria-hidden="true"`, đồng bộ URL query (`?q=&skill=&part=&status=&sort=`) và bảng 5 cột `@container` co về thẻ mobile.
  - Nâng cấp panel xem trước 2 tab sticky (`>= 1360px`) / drawer `role="dialog"` focus-trapped (`< 1360px`): tab `Đề phía học viên` giữ nguyên rich preview (`PinOverlay`, cloze, option bank) nhưng loại hoàn toàn `Band` và đáp án bí mật (`#847`), tab `Lịch sử giao` hiển thị lịch sử giao lớp thật từ `data.classAssignments` (`#979`), bổ sung modal `<Modal>` `Giao đề cho lớp` nhiều lớp kèm `DatePickerInput`/`TimeInput24h` (`#983`), nút `Nhân bản` sang bản nháp và `Xóa bản nháp?` (#1043).
- **Tách bài bộ đề tự học khỏi bài tập về nhà trên trang chi tiết lớp học viên (`apps/server`, `apps/student`):** tab `Bài tập` chỉ hiển thị bộ đề tự học kèm ngày `Dự kiến:` và cho làm trước; bài tập gắn buổi nằm ở tab `Hành trình học`; bài giao tay chưa tới `available_at` vẫn bị chặn (#1026).

### Fixed
- **Sửa lỗi checkbox học viên bị `span` trang trí đè lên và nâng cấp điều khiển «Chọn tất cả» 3 trạng thái trong hộp thoại giao bài (`apps/web`, `apps/e2e`):**
  - Thay cặp `<input type="checkbox" className="peer sr-only" />` + `<span aria-hidden="true">` trong `AssignClassPromptModal` (`apps/web/src/components/classes/assign-class-prompt-modal.tsx`) bằng native `<input type="checkbox">` 16×16px hiển thị trực tiếp (`appearance-none`, token `--input`/`--primary`, `focus-visible:shadow-[var(--focus-ring)]`, `forced-colors:appearance-auto`) cùng icon `<Check>`/`<Minus>` `pointer-events-none`, và bọc `<Avatar>` trong `<span aria-hidden="true">` để tên truy cập checkbox chỉ còn tên học viên.
  - Giữ mặc định chọn toàn bộ học viên đang học (tối đa 100 học viên, bảo toàn `targetScope: "class"` và cơ chế tự bù `#958`), đồng thời nâng cấp thanh đầu danh sách học viên thành header cố định có checkbox `"Chọn tất cả"` 3 trạng thái (`checked` / `indeterminate` + `aria-checked="mixed"` / `unchecked`) kèm badge phạm vi `"Cả lớp"` / `"Chọn lọc"` / `"Chưa chọn"` và kiểm chứng qua Playwright hit-test (`elementFromPoint`), bàn phím (`Tab` + `Space`) và 3 viewport Light/Dark + 320px reflow (#982).
- **Giữ video recording R2 còn hạn khi xoá, huỷ, dời buổi, áp hoặc hoàn tác kỳ nghỉ và đổi ngày khai giảng (`apps/server`, `apps/web`):** thao tác có nguy cơ xoá hoặc ghi đè video trả `409 RECORDING_LOCKED`; object R2 đã hết hạn được dọn kể cả khi chưa cấu hình Zoom (#1015).
- **Khắc phục lỗi `Zoom API lỗi 404: User does not exist: Ms My.` khi tạo link Zoom và bổ sung kiểm tra cấu hình `ZOOM_HOST_USER` (`packages/infra`, `packages/api`, `apps/server`, `README.md`, `docs/production-release-runbook.md`):**
  - Cập nhật `ZOOM_HOST_USER` trên GitHub Environment `staging` và `production` thay cho tên hiển thị; thêm `resolveZoomHostUser` trong `packages/infra/src/topology.ts` và `packages/infra/alchemy.run.ts` để chuẩn hóa `"me"` (mặc định), email tài khoản Zoom Pro hoặc Zoom User ID và chặn fail-loud ngay lúc deploy khi `ZOOM_HOST_USER` là tên hiển thị.
  - Bổ sung mã lỗi `ZOOM_ERROR_CODES.INVALID_CONFIG` (`ZOOM_INVALID_CONFIG`) trong `packages/api/src/contracts.ts`; `createZoomClient.createMeeting()` kiểm tra định dạng `hostUser` trước khi gọi mạng (`503 ZOOM_INVALID_CONFIG`) và ánh xạ Zoom `404`/`1001` sang `502 ZOOM_INVALID_CONFIG` (không ảnh hưởng `getRecording`, `updateMeeting`, `deleteMeeting`), đồng thời dừng sớm vòng lặp `autoProvisionMeetingsForNewClass` và `bulkCreateMeetingsForClass` sau lần lỗi đầu tiên (#1031).
- **Hiển thị điểm tự chấm bài trắc nghiệm (`X/Y`) phía giáo viên và thu hẹp phạm vi chỉ số «Bài tập chưa có điểm» trên Dashboard (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Thêm bộ helper dùng chung `@teacher-os/api/lib/objective-score` (`normalizeObjectiveScore` với `Number.isSafeInteger`, `formatObjectiveScore`, `hasValidGradedBand`) và mở rộng `KernelClassAssignmentRow` với các trường optional `hasGradableTask?`, `correctCount?`, `totalQuestions?` (giữ tương thích ngược deploy skew hai chiều).
  - Cập nhật `GET /api/kernel` (`apps/server/src/routes/snapshot.ts`, zero DB migration): tính `totalQuestions` bằng SQLite JSON1 đếm phần tử `object` chỉ trên kỹ năng tự chấm `AUTO_GRADABLE_SKILLS` (không đọc blob Writing/Speaking, không phát `0/0`), bổ sung `hasGradableTask` (bao gồm prompt `libraryRef != null`), lọc `demo-student:%`, và fallback `submittedAt` từ `quizAttempt.submittedAt` trong cửa sổ flip-first.
  - Cập nhật 3 bề mặt giáo viên: panel bài tập lớp (`ClassAssignmentsTab`) hiển thị `Tự chấm · X/Y` (giữ kèm `Đã nộp · trễ hạn` nếu trễ) và `Trắc nghiệm · X/Y` cho đề gộp hybrid, đồng bộ `rollupStatus`/`defaultOpenIds` và sửa tràn ngang reflow 320px tại `$classId.tsx`; trang chi tiết học viên (`$studentId.tsx`, tab **Bài tập**) đổi nhãn cột `"Band"` → `"Điểm"` và hiển thị `X/Y` + `Tự chấm` / `Band B · X/Y`; Dashboard (`Toàn trung tâm`) dùng selector `ungradedAssignmentsCount` chỉ đếm bài tự luận giao lớp đang mở đã nộp chờ chấm kèm dòng phụ `"Writing & Speaking giao lớp chờ chấm"` (#977).
- **Bảo vệ recording trước khi phát hành (#994):** không cho gán link tay (kể cả để trống) khi video R2 còn hạn (`409 RECORDING_LOCKED`, ẩn nút `Gán link tay`); không Trash bản gốc Zoom khi buổi có nhiều đoạn MP4; email nhắc hạn 06:00 (giờ VN) chạy trước lượt đồng bộ recording. Phần giữ video khi đổi lịch đã xử lý ở #1015; phần còn lại theo dõi ở #1016.

### Removed
- **Gỡ thẻ đích đến `JourneySummitCard` (`"Đích đến của bạn"`, bộ đếm chặng đã vượt và thanh tiến độ) ở đầu tab `Hành trình học` trên trang chi tiết lớp học viên (`apps/student`, `apps/e2e`, `DESIGN.md`):** tab bắt đầu thẳng bằng thẻ `JourneyNextStopHero` (`"Buổi tiếp theo"`) và `"Lộ trình chinh phục"`, tránh trùng lặp tiến độ buổi học với vòng `RingStat` phía trên (#1027).
- **Gỡ 2 mục dư thừa `Khoá` và `Số buổi đã học` khỏi thẻ thông tin chung của lớp (`ClassInfoCard`) trên `/student/classes/$classId` (`apps/student`, `apps/e2e`, `DESIGN.md`):** thu gọn lưới `<dl>` còn tối đa 4 mục (`Lịch`, `Hình thức`, `Giáo viên` + `mailto:`, `Khai giảng`), dọn props thừa (`held`, `totalSessions`) và icon imports (`BookOpen`, `ClipboardCheck`), giữ nguyên vòng `RingStat`, đồng thời sửa `fileURLToPath` cho đường dẫn worktree UTF-8 + bổ sung `classMeta?` allowlist trong `helpers-quiz.ts` và cập nhật `DESIGN.md` (#1023).

## 2026-11-26

### Added
- **Gộp tab "Hành trình học" và "Giáo trình" thành một tab thống nhất trên cổng học viên, bổ sung trang chi tiết buổi học (`/classes/$classId/sessions/$date`), cắt bài giảng PDF từ sách gốc phía trình duyệt và bài tập theo buổi (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`, `apps/e2e`, `DESIGN.md`):**
  - Thêm Drizzle migration online-safe `0097_session_materials_and_assignment_date.sql` (nối sau `0096`, chỉ `ALTER TABLE ADD` + `CREATE INDEX`): bổ sung `category` (`lecture`/`homework`, mặc định `lecture`), `source_title`, `source_page_start`, `source_page_end` trên `lesson_material`, cùng `session_date` (kèm composite index `class_assignment_class_session_idx`) trên `class_assignment`; mở rộng contracts trong `@teacher-os/api/material-contracts` và `@teacher-os/api/contracts` giữ tương thích ngược `.strict()`.
  - Nâng cấp API tài liệu buổi (`apps/server/src/routes/materials.ts`, `student-materials.ts`), giao bài lớp (`kernel.ts`) và cổng học viên (`student.ts`, `student-class.ts`, `session-curriculum-materials.ts`): hỗ trợ tải file / gắn ngân hàng / thêm liên kết / đổi phân loại `lecture` ↔ `homework` trước và sau buổi học (chặn `ta` 403, validate trước khi tải lên R2, dọn R2 khi lỗi DB, lọc ký tự điều khiển/bidi); đồng bộ nguyên tử `class_assignment.session_date` khi dời buổi (`moveDate`), dời/hoàn tác kỳ nghỉ (`holidays.ts`, `enrollment-activation.ts`), đổi ngày khai giảng (`class-start-date-reschedule.ts`) và xoá buổi thủ công (đặt `null`); mở rộng `GET /api/student/classes/:classId` kèm `syllabus` + metadata module/mục tiêu/đếm bài giảng & bài tập, bổ sung `GET /api/student/classes/:classId/sessions/:date` (cô lập org/active enrollment 404, ẩn tài liệu buổi `holiday`/`cancelled`, không rò rỉ cột nội bộ giáo viên, giữ xanh `student-projection-lock.test.ts`).
  - Xây dựng công cụ cắt PDF phía trình duyệt bằng `pdf-lib` lazy-load (`apps/web/src/lib/pdf-slicer.ts`, `SliceBookModal`) tránh giới hạn RAM 128 MB của Cloudflare Workers: chọn nguồn riêng của giáo viên (file PDF cục bộ ≤ 100 MB hoặc Ngân hàng tài liệu; tab Tài liệu chung kèm cảnh báo học viên đang thấy toàn bộ sách), nhập khoảng trang cho 1 hoặc nhiều buổi → cắt thành file PDF độc lập đúng số trang rồi tải lên làm Bài giảng kèm nguồn/số trang (báo lỗi rõ cho PDF mã hoá/hỏng, tự làm sạch tên file & `sourceTitle`, chống rò rỉ `blob:` URL). Nâng cấp `SessionMaterialsModal` với 2 tab độc lập (`Bài giảng` | `Bài tập buổi học`) và 2 hàng đợi tải lên riêng, thêm gắn buổi tùy chọn vào `AssignClassPromptModal` và thẻ buổi trên `ClassAssignmentsTab`.
  - Hợp nhất trang chi tiết lớp học viên (`ClassDetailView`, `ClassLessonList`) còn 3 tab (`Hành trình học` | `Bài tập` | `Tài liệu chung`): nhóm buổi học theo Module giáo trình kèm tiến độ hoàn thành (tự fallback timeline phẳng cho lớp không giáo trình hoặc lớp legacy `date: null`, đánh số `Buổi N` bỏ qua `holiday` khớp server), bấm mỗi buổi mở `SessionDetailView` (`/classes/$classId/sessions/$date`) hiển thị mục tiêu buổi học, **Bài giảng** (badge `Trang X–Y` + `Từ sách: ...`, xem trước PDF & tải) và **Bài tập của buổi** (bài tập tương tác `ClassAssignmentTable` + file/link bài tập), kèm bộ unit/integration/E2E (`student-session-detail.spec.ts` kiểm chứng file PDF tải về có đúng `/Count 3` trang, reflow 320px–1440px) và 10 ảnh POT 3 viewport Light/Dark (#998).
- **Hiển thị cảnh báo chi tiết và cho phép xác nhận ghi đè buổi học thủ công khi chọn giáo trình cho lớp (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Bổ sung nhóm mã lỗi `CURRICULUM_IMPORT_ERROR_CODES` (`MANUAL_SESSIONS_COMPLETED`, `CURRICULUM_INVALID_CLASS_SCHEDULE`, `CURRICULUM_HOLIDAY_SCAN_CAP`, `CLASS_STATE_CHANGED`), siết `.strict()` + các trường `overwriteManualSessions` / `overwriteHash` trên `importSyllabusSchema` và thêm module thuần `@teacher-os/api/curriculum-overwrite` (`isManualLessonSettled`, `projectCurriculumDates` trả `activeDates`/`nonHolidayDates`/`inactiveDates` không throw khi chạm `SCAN_CAP_DAYS`, `classifyManualSessionDates`).
  - Nâng cấp `POST /api/classes/:id/curriculum/import` (`apps/server/src/routes/syllabus.ts`, `apps/server/src/lib/syllabus-curriculum.ts`, `apps/server/src/routes/enrollment-activation.ts`): trả `409 MANUAL_SESSIONS_EXIST` kèm `conflictingDates`, `otherManualDates`, `manualSessionCount` và `overwriteHash` SHA-256 ràng buộc trạng thái lớp + số bài template + tập ngày dạy hiệu lực; chặn `ta` (`403 FORBIDDEN`) và chặn cứng buổi thủ công đã điểm danh/hoàn thành (`409 MANUAL_SESSIONS_COMPLETED`, kể cả dòng `date: null`); khi xác nhận ghi đè chạy `db.batch` nguyên tử với CAS khóa trước mọi `DELETE` (chunk `<= 50` dưới trần 100 bind params của D1, khóa số lượng `recordingUrl != ''` và `trim(recording_url) = ''` trong `DELETE`), chuyển hẳn lớp sang `auto` (không tạo trạng thái lai #670), giữ và upsert link Zoom cùng ngày vào `class_session_meeting` + đồng bộ Zoom Cloud qua `syncZoomMeetingsAfterReschedule`, chặn gán Zoom vào buổi `holiday`/`cancelled`, giữ `class_material` và xóa `lesson_material` thủ công, đồng thời giữ nguyên lớp `auto` cũ khi `class_session = 0`.
  - Nâng cấp `ImportSyllabusModal` (`apps/web`): luồng xác nhận 2 bước với cảnh báo ngữ nghĩa `border-warn/50 bg-warn-soft` liệt kê ngày trùng và buổi thủ công khác ngày theo định dạng `Thứ ..., dd/mm/yyyy`, ghim `footer` với nút `Quay lại` và `Đồng ý ghi đè` (`variant="danger"`), khóa vai trò `ta` / `submitBlocked` / phím `Enter`, tự cập nhật danh sách + `overwriteHash` mới khi gặp race 409, hiện toast sau khi refresh/reconcile và kiểm chứng đầy đủ unit/integration/E2E (`syllabus-class-curriculum.spec.ts`) trên 3 viewport Light/Dark + 320px reflow (#995).
- **Cho phép giáo viên thay đổi ngày khai giảng (`startDate`) khi lớp chưa bắt đầu học trên cả `Chỉnh sửa lớp học` và `Chốt / Thông báo khai giảng` (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Bổ sung mã lỗi `CLASS_ERROR_CODES.START_DATE_LOCKED` và module thuần dùng chung `@teacher-os/api/class-start-date` (`evaluateClassStartDateEditability`, `planUnstartedStartDateShift`, `topologicalUnwindShifts`, `chunkDateMappings`) làm nguồn chân lý duy nhất Web ↔ Server: cho phép đổi ngày khai giảng khi lớp chưa có buổi điểm danh/hủy tay (loại trừ `holiday_session_cancel`, không khóa theo ngày hôm nay), khóa fail-closed lớp legacy undated / `sessionsTotal > 52` / phân mảnh lịch, giữ nguyên buổi thủ công của lớp `manual`.
  - Bổ sung dịch vụ đồng bộ nguyên tử `applyClassStartDateChange` (`apps/server/src/lib/class-start-date-reschedule.ts`) và `syncZoomMeetingsAfterReschedule` tích hợp vào `PATCH /api/classes/:id` (chặn vai trò `ta` trả `403 FORBIDDEN`, giữ nguyên khóa `schedule`/`sessionsTotal` `409 CLASS_SCHEDULE_LOCKED`) và `POST /api/classes/:id/confirm-opening` (cập nhật & dời lịch trước khi dựng/gửi email HTML): chạy trong `db.batch` có CAS + chunk `<= 100` bound params của D1 (`LESSON_REMAP_CHUNK = 18`, `DATE_ONLY_REMAP_CHUNK = 30`, Statement 0b chunk 40 ngày), hoàn tác `holiday_session_cancel` trước chuỗi `holiday_session_shift` theo topological sort, dời hai-pha an toàn va chạm PK/UNIQUE bằng `substr(date, 1, 10) = '__shift__:'`, tái áp kỳ nghỉ hiện hành (tôn trọng bất biến lớp `paused`), đồng bộ `lesson_material`, `class_session_meeting` + Zoom API nền và re-mirror `lesson.zoom`.
  - Cập nhật `$classId.tsx`, `EditClassModal`, `ConfirmOpeningModal`, `use-kernel-form-submit.ts` và `class-opening.ts`: tách khóa `startDateLocked` khỏi `hasRealSessions`, chuẩn hóa `isManual` khớp server, bật cảnh báo trùng lịch realtime khi đổi ngày khai giảng lớp `auto`, hiển thị ghi chú nhắc mở `Thông báo khai giảng` nếu lớp đã từng chốt trước đó, khóa ô theo quyền `ta` và tự làm mới + đồng bộ lại ngày khi nhận `409 CLASS_START_DATE_LOCKED`, kèm bộ unit/integration/E2E (`edit-class.spec.ts`) và POT 3 viewport Light/Dark (#985).
- **Bổ sung widget Mini Calendar (`Lịch tháng`) dạng chỉ xem ở đầu cột phải trang Dashboard giáo viên (`/teacher/dashboard`, `apps/web`):**
  - Thêm tầng selector thuần `dashboard-calendar.ts` (và export `compareLessonTime` từ `dashboard-from-kernel.ts`) lập chỉ mục buổi dạy thật bằng allowlist fail-closed `activeClassById` (loại hoàn toàn lớp `paused` kể cả lịch sử `completed`/`absent` và dòng mồ côi), lọc `cancelled`/`holiday`, hỗ trợ mô hình hybrid 1-pass cho lớp legacy không ngày (tách tập con lớp trộn dated+undated sang fallback thứ trong tuần), dedup/sắp xếp theo số phút và toán học lưới tháng UTC an toàn biên `1970-01`..`2099-12`.
  - Thêm component `MonthCalendarSection` (`month-calendar-section.tsx`) đặt trên `Cần kiểm tra` và `Toàn trung tâm` trong `/teacher/dashboard`: lưới Thứ Hai → Chủ Nhật chấm ngày có buổi dạy, chọn ngày xem agenda read-only (`"buổi dạy"`, không dùng `"ca dạy"`), điều hướng `Tháng trước` / `Tháng sau` / `Hôm nay` (trả focus qua `todayBtnRef`), 1 vùng `aria-live="polite"` duy nhất, tự rollover nửa đêm giờ VN không cướp ngày đã chọn thủ công, đáp ứng reflow từ `320px` (cả `pointer: coarse`) đến `1440px` trên Light & Dark (#976).

### Fixed
- **Làm rõ trạng thái zero-state thẻ «Chấm bài» trên Dashboard giáo viên và đồng bộ mẫu số nộp bài lớp khi học viên kích hoạt muộn (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Tách nhãn zero-state theo từng thẻ trong `ReminderCards` (`/teacher/dashboard`): giữ `"Đã hoàn tất hôm nay"` cho Thẻ 1 (`Điểm danh`), đổi Thẻ 2 (`Chấm bài`) sang `"Không còn bài quá hạn chấm"` kèm dải cảnh báo `--warn` `"Còn N bài quá hạn chưa nộp (M học viên) — xem ở Cần kiểm tra"` (`aria-describedby` nối trực tiếp vào `<Link>`, giữ nền nổi bật `bg-card`, không thay đổi wire contract `.strict()` của `GET /api/dashboard/reminders`), đổi Thẻ 3 (`Học phí`) sang `"Không có khoản đến hạn"`, và cập nhật Hero summary hiển thị `"Còn N học viên cần kiểm tra."` khi `openTasks === 0 && risk.length > 0` dựa trên selector thuần `overdueUnsubmittedSummary` đồng bộ 100% với `atRiskRows`.
  - Bổ sung cột `class_assignment.target_scope` (`"class" | "selected"`) qua cặp Drizzle migration tách DDL/DML `0095_class_assignment_target_scope.sql` + `0096_backfill_class_assignment_targets.sql` (kèm chuỗi `meta/0095_snapshot.json`, `meta/0096_snapshot.json`, `_journal.json` `idx: 95–96`), đánh dấu `'selected'` cho bài giao chọn lọc lịch sử và bù bảo thủ target cho học viên `active` trong lớp `active` (loại `demo-student:%`) kích hoạt trước hạn nộp.
  - Bổ sung `backfillClassAssignmentTargetsForStudent` (nhận `now` từ `activateEnrollment(..., now)` / `deps.now`, chỉ chạy khi kích hoạt thật `'invited' -> 'active'`, join `class.status = 'active'` và `enrollment.status = 'active'`), đóng cửa sổ TOCTOU trong `POST /api/classes/:id/assignments` bằng truy vấn catch-up `db.all(... INSERT OR IGNORE ... RETURNING student_id)` tương thích `drizzle-orm/d1` và gộp thông báo `assignmentPublishedEvents`, đồng thời thêm endpoint `POST /api/classes/:id/assignments/:assignmentId/targets` (`409 CLASS_PAUSED` kèm atomic guard, RBAC `canPublishGrade` chặn `ta`, atomic `db.batch` `.returning()` chunk 15 dòng).
  - Nâng cấp `AssignClassPromptModal` (gửi `targetScope` đồng bộ với banner nhắc học viên `invited`) và `ClassAssignmentsTab` (hiển thị `"Giao X/Y HV"` kèm nút `"Giao bổ sung"` cắt lô `<= 100` HV, ẩn khi lớp tạm dừng hoặc thiếu quyền, toast phản ánh chính xác `result.added`), kèm unit/integration/D1-shim tests, targeted E2E (`class-assign.spec.ts`), `design:compare` và bộ 6 ảnh POT 3 viewport Light/Dark (#958).
- **Hiển thị và cho phép điểm danh trực tiếp các buổi đã qua chưa điểm danh trên Dashboard giáo viên và trang Điểm danh (`packages/api`, `apps/server`, `apps/web`, `apps/e2e`):**
  - Mở rộng `dashboardRemindersResponseSchema` (opt-in `?v=2` giữ nguyên tương thích `.strict()` chiều cũ cho deploy skew 2 chiều khi `serverWorker` rollout trước `lmsWorker`) tính `attendance.pending = today + overdue` cùng `today`, `overdue`, `items[].date`, và bổ sung endpoint chuyên biệt `GET /api/attendance/overdue` (`overdueAttendanceResponseSchema`, `students.min(1)`) dùng chung helper 4 bảng cô lập `orgId` (`lesson`, `class`, `enrollment`, `student`), truy vấn Bước 2 theo lô 25 cặp `(classId, date)` ăn `lesson_class_date_idx` + guard TOCTOU + `?limit=` strict (`50` mặc định, kẹp `100`, `400 invalid-limit`), loại lớp `paused`/`legacy`/enrollment không `active`/buổi `cancelled`/`holiday`.
  - Đổi `DataProvider` invalidate prefix cha `attendanceBaseQueryKey = ["kernel", "attendance"]` để không bị stale dưới `staleTime: Infinity`; nâng cấp thẻ #1 `/teacher/dashboard` (`"Ca dạy chưa điểm danh"`, dòng breakdown đỏ khi có quá hạn, preview `dd/MM · HH:mm`, smart link sang `status=overdue` khi `today === 0 && overdue > 0`) và trang `/teacher/attendance` (chip thứ 4 `"Quá hạn"` kèm badge đếm `aria-hidden`, banner đỏ trên các tab ngày, hiển thị ngày học + badge `"Quá hạn"` chỉ cho `mode === "dated"`, đồng bộ nửa đêm VN + chống clock skew qua `effectiveTodayISO`, xử lý `404 not-found`/`409`, auto-advance kèm guard `queryState`/`dataUpdatedAt` & `prevOverdueIndex`) (#959).
- **Hiển thị đúng Band điểm IELTS đã chấm và trạng thái `Đã chấm` trên tab `Bài tập` của trang chi tiết học viên (`/teacher/students/$studentId`, `apps/web`):**
  - Cập nhật selector `studentAssignmentRows` (`apps/web/src/lib/repos/student-assignments.ts`) chuyển tiếp `band` và `gradedAt` từ `classAssignments[].targets[]` sau khi kiểm tra miền điểm hợp lệ (`isBandStep`, 0–9 bước 0.5, bảo toàn `band === 0`) và mốc thời gian parse được (`Number.isFinite(Date.parse(...))`), cô lập chặt theo `studentId` và chuẩn hóa fixture thiếu/sai về `null`.
  - Cập nhật `assignmentRowCells` (`apps/web/src/routes/_auth/students/$studentId.tsx`) hiển thị `formatBand(row.band)` ở cột **Band** và `<StatusTag tone="ok">Đã chấm</StatusTag>` ở cột **Trạng thái** cho bài lớp đã chấm (bao gồm trường hợp flip-first `submittedAt === null`), giữ nguyên `"—"` cùng `studentSubmissionStatus` cho bài chưa chấm/trắc nghiệm thuần và giữ nguyên hàng legacy `kind === "grading"`; bổ sung unit test, component integration test và E2E SPA verification (`teacher-grade-submission.spec.ts`) (#957).
- **Backfill Bộ đề (`collection`), Nhóm đề (`test_group`) và Phần thi (`p1`–`p3`) cho toàn bộ kho đề Reading tự luyện, bật sắp xếp số tự nhiên cho Bộ đề và gia cố đồng bộ / sửa prompt thư viện (`packages/db`, `apps/server`, `apps/student`):**
  - Thêm module chuẩn hóa dùng chung `packages/db/src/seed/reading-library.ts` (khớp quy ước Listening, khử `"Step IELTS"` / `"Unknown"` → `"Other sources"`, đồng bộ chuẩn hóa homoglyph/whitespace 1-1 với SQLite, trích `passageClue` thuần ASCII cho 349/350 bài có đoạn đọc và tách loại trừ lẫn nhau 2 đề `"Coral reefs"`) cùng kiểm thử parity cơ học 1-1 với migration SQL trong `reading-library-dataset.test.ts`.
  - Thêm Drizzle migration `0094_backfill_reading_library_collection_and_part.sql` (kèm `meta/0094_snapshot.json` nối `0093` và `meta/_journal.json` `idx: 94`) backfill idempotent, tương thích D1 (`< 10 KB`/lệnh, không dùng `TEMP TABLE`, `COALESCE` trên cột `NOT NULL`, `IS NOT` cho cột nullable, `SUBSTR` neo đầu/cuối cho auto-title) trên 5 bảng (`library_test`, `library_test_part`, `assignment_test`, `assignment_test_part`, `assignment_prompt`), bảo toàn INF-03 (kể cả đề `p1` và bản sao multi-part giáo viên tự mở rộng) và bất biến `assignment_test_part.part === assignment_prompt.part`.
  - Bật sắp xếp số tự nhiên (`numeric: true`) cho dropdown **"Bộ đề"** ở `GET /api/student/practice` và `<SkillCatalog>` (`Cambridge IELTS 7` đứng trước `Cambridge IELTS 10`..`20`), cập nhật `materializePrompts` + `syncLibraryTestsToOrg` tôn trọng `existingPrompt.part` và slot đã chiếm để tránh lệch slot hay vòng lặp re-sync ghi thừa trên đề multi-part, và cho phép `PATCH /api/assignments/prompts/:id` chấp nhận phép hợp `slotTypes ∪ librarySkillTypes` cho prompt có `library_ref` khác rỗng (#884).

### CI/Infra
- **Chuyển bộ capture và seed của `design:compare` sang route hợp nhất `apps/lms` (`scripts/design-compare`) (#939).**

### Removed
- **Gỡ thanh footer tổng hợp dư thừa khỏi thẻ thông tin lớp học viên (`ClassInfoCard`) trên `/student/classes/$classId` (`apps/student`, `apps/e2e`, `DESIGN.md`):** loại bỏ cụm `{months} tháng`, khung giờ lặp và dòng `Buổi tới: ...` (trùng với mục **Lịch** trong `<dl>` và khối **Buổi tiếp theo** ở tab **Hành trình học**), dọn sạch mã chết (`computeCourseMonths`, `parseISODateUTC`, `ISO_DATE_RE`) cùng props `todayISO`/`now` không còn dùng trên `ClassInfoCard` và ghi nhận lệch có chủ đích so với `StudentClass.tsx` (design v2) trong `DESIGN.md` (#1013).

### Changed
- **Tái thiết kế 3 tab `Hành trình học`, `Bài tập` và `Tài liệu chung` trên trang chi tiết lớp học viên (`/student/classes/$classId`, `apps/student`, `apps/e2e`, `DESIGN.md`):**
  - Đồng bộ trạng thái tab, bộ lọc và từ khóa tìm kiếm lên URL qua `validateSearch` (`parseClassDetailSearch` / `buildClassDetailSearch` với allowlist, chặn prototype key, ép số hữu hạn, lọc ký tự điều khiển/Bidi, dọn param lệch tab và lược bỏ giá trị mặc định, `replace: true, resetScroll: false`, `key={classId}`), kèm tầng pure helpers dùng chung (`class-detail-helpers.ts`) và bảo vệ race giữa debounce với `_auth.beforeLoad` bằng `pendingSearchRef`.
  - Redesign tab **Hành trình học** (`ClassLessonList`, `JourneySummitCard`, `JourneyNextStopHero`): thẻ đích đến `JourneySummitCard` (tiến độ `held`/`total`, số chặng đã vượt nhất quán, ngày về đích/hoàn thành), thẻ `JourneyNextStopHero` (đếm ngược tới giờ học, nút `Chuẩn bị bài`, `ZoomJoinButton` mở trước 30 phút luôn bấm được — ẩn khi lớp tạm dừng; thẻ hoàn thành khi qua hết buổi), thanh lọc `Tất cả | Đã đi qua | Phía trước` + nút `Vị trí hiện tại` 2 pha, đường ray dọc 32px co/mở (solid tới pivot `Buổi tới` mở sẵn mặc định, dashed về sau; node `midterm`/`final`, tone `--warn` cho buổi vắng, tích hợp đầy đủ `RecordingPlayerModal` R2 kèm hạn lưu 90 ngày `Lưu đến` / `Recording đã hết hạn (90 ngày)` của #994, giữ nguyên nhóm Module giáo trình #998, `session-link-<date>` và nhảy sang Tab Bài tập qua `Mở trong Bài tập`).
  - Redesign tab **Bài tập** (`ClassAssignmentsTab`, giữ nguyên `ClassAssignmentTable` cho `SessionDetailView`): dải ưu tiên `Việc cần làm`, bộ lọc `Tất cả | Cần làm | Đã nộp | Đã chấm` kèm badge đếm `aria-hidden="true"`, 3 nhóm co/mở (`Đã chấm` mặc định gập) với link 1-click tới `/learn/quizzes/$assignmentId`, panel chi tiết thật (link buổi học non-holiday, bảng 4 tiêu chí IELTS khi `scores != null`, nhánh chốt trả bài khi `gradedAt != null && scores == null`) và focus 2 pha khi nhảy từ Hành trình học; cập nhật selector `role="row"` → `role="listitem"` tại `student-practice.spec.ts`.
  - Redesign tab **Tài liệu chung** (`ClassMaterialsTab`, `StudentClassMaterialPreviewButton`): tìm kiếm tiếng Việt không dấu (debounce 300ms lên `mq`), bộ lọc loại `Tất cả | Tài liệu | Audio – Video | Liên kết`, nhóm theo `kind` thật, xem trước PDF/ảnh on-demand qua portal `StudentPreviewDialog` (bảo toàn self-heal 403 `STUDENT_ORG_MISMATCH`, hydrate org ban đầu và thu hồi `blob:` khi đóng/đổi org/đăng xuất đa tab qua `ACTIVE_STUDENT_USER_KEY`), giữ `useSyncExternalStore(subscribeActiveStudentOrg)` cho `<audio>`/`<video>`/link tải và bổ sung kiểm chứng E2E mở/đóng dialog xem trước PDF trong `class-shared-materials.spec.ts` (#1010).
- **Tái thiết kế trang tổng quan cổng học viên (`/student/`) theo chuẩn design v2 với Top Grid việc tiếp theo + lịch hôm nay, thẻ tiến độ mục tiêu và cặp thẻ đáy Từ vựng + Học phí (`apps/student`):**
  - Bổ sung bộ selector thuần (`student-overview-selectors.ts`) và mở rộng `useStudentSchedule` / `fetchStudentSchedule(explicitOrgId)` đồng bộ 1-1 cache key + header `x-student-org-id` theo `me.student.orgId`; chọn bài `class_assignment` ưu tiên nhất (không bịa thời lượng/phòng học/`23:59`, tách riêng đếm quá hạn và sắp đến hạn), tổng hợp lịch hôm nay từ `/api/student/schedule` với allowlist lớp `active`, cửa sổ Zoom 30 phút (`ZOOM_EARLY_JOIN_MINUTES`), fallback nhẹ khi lỗi, parse thước IELTS `4.0–9.0` trung thực và chuẩn hóa nhãn hóa đơn (`"tuition"` → `"Học phí"`).
  - Xây dựng 4 khối mới (`NextTaskHero`, `TodayScheduleCard`, `GoalProgressCard` kèm chân thẻ `placement-highlight-banner` và fallback đứng riêng khi thiếu onboarding, `TuitionSummaryCard`), nâng cấp `GreetingHeader`, `AssignmentList` (bỏ `overflow-hidden` giữ trọn `--focus-ring` 4px, giữ 4 tab mặc định `"all"`), `AssignmentRow` và `ClassCard` (viền nét đứt cho lớp `invited`, giữ `ClassProgress` `aria-hidden="true"`), tách `StudentOverviewContent` sau auth/role/onboarding guards kèm đồng hồ 60s + `visibilitychange` + refetch qua nửa đêm VN và giữ nguyên `useStudentPlacementStatus` song song với `overviewQuery` để tránh modal bật trễ (#975).
- **Tái thiết kế trang Dashboard giáo viên (`/teacher/dashboard`) theo bản mẫu mới với Focus Card, timeline dọc và drawer chi tiết học viên (`apps/web`):**
  - Bổ sung nhóm selector thuần (`dashboard-from-kernel.ts`) vá lọc `lessonsToday` theo ngày ISO `Asia/Ho_Chi_Minh` cho buổi `dated` (ngăn rò rỉ buổi đa tuần cùng thứ), chuẩn hoá sắp xếp giờ học theo số phút (`compareLessonTime`), thêm state machine Focus Card 6 trạng thái (`resolveDashboardFocus`), `formatEndTime` an toàn và `studentRiskDetails` tổng hợp buổi quên điểm danh + bài tập quá hạn thật (tôn trọng lớp `paused` và `attemptId != null`).
  - Nâng cấp Hero 2 cột kèm `FocusSessionCard` (ca đang dạy có thanh tiến độ thời gian thực, ca kế tiếp trong ngày/tuần, tự đồng bộ theo nhịp 60 giây + `visibilitychange` + refetch khi qua nửa đêm giờ VN), hoàn thiện 3 thẻ `Việc cần làm hôm nay` (vòng tròn bước đặc chuyển xanh khi xong, số đếm mono, danh sách preview `+{N} ca khác`, nút đáy toàn chiều rộng, skeleton + `role="alert"` lỗi + nút `Làm mới`, giữ fail-closed `canAccessFinance === true` và toàn bộ hợp đồng E2E/RBAC).
  - Chuyển `Lịch hôm nay` sang vertical timeline read-only (`Đang dạy` / `Đã điểm danh` / `Chưa điểm danh` đạt tương phản WCAG AA) + `Lịch sắp tới` nhóm theo ngày (`Map`, chỉ hiện `dd/MM` khi có `lesson.date` thật), đổi `Cần kiểm tra` thành danh sách hàng responsive không tràn từ `320px` đến `1440px` mở `StudentRiskDrawer` trượt phải qua portal (`z-40`/`z-[45]` dưới `CommandDialog` `z-50`, focus trap đầy đủ, lọc chỉ lớp `active`, link sang `/students/$studentId`), và đặt khối `Toàn trung tâm` dạng `<dl>` ở cột phải (#954).
- **Dọn dẹp Dashboard giáo viên: bỏ ô KPI trùng, thêm thứ tự & nhãn chức năng 1–2–3, chuyển ngôn ngữ góc nhìn giáo viên và giới hạn bảng "Cần kiểm tra" (`apps/web`, `apps/e2e`):**
  - Bỏ ô KPI `"Buổi học hôm nay"` (trùng khối `"Lịch hôm nay"`), đổi `"Học viên"` thành `"Tổng học viên"` (phạm vi toàn org, bỏ dòng phụ) thống nhất với `"Bài tập chưa có điểm"` và `"Còn phải thu"`; đồng bộ ẩn fail-closed cả ô `"Còn phải thu"` lẫn Thẻ 3 `"Học phí"` khi `viewer.canAccessFinance !== true` và tách cache `remindersQueryKey` theo `viewerRole`.
  - Nâng cấp 3 thẻ `"Việc cần làm hôm nay"` với số bước `1`, `2`, `3`, nhãn chức năng rõ (`Điểm danh`, `Chấm bài`, `Học phí`), ngôn ngữ giáo viên (`ca dạy`), CTA ngắn gọn (`Điểm danh →`, `Chấm bài →`, `Xem học phí →`), ẩn dòng preview nhiễu khi đếm `0`, và bỏ double-padding để `--focus-ring` ôm khít viền thẻ.
  - Chuẩn hóa `atRiskRows` (`dashboard-from-kernel.ts`) và bảng `"Cần kiểm tra"` chỉ giữ đúng 2 loại vấn đề hành động (`Chưa điểm danh` và `Bài tập trễ hạn`, bỏ `Vắng`), vá so sánh ngày ISO `Asia/Ho_Chi_Minh` (`isValidISODate` + `lesson.date < todayIso`, đồng bộ `lessonDayFromDate` & `PageHead` `kicker`), chống cờ giả D1 flip-first (`attemptId != null`), lọc lớp tạm dừng (`#694`), hiển thị rõ đơn vị cột `"Còn"` (`còn N buổi` / `Chưa có gói`) với bảng responsive một bản DOM duy nhất không tràn từ `320px` đến `1440px`, giữ `"Lịch hôm nay"` / `"Lịch sắp tới"` dạng tóm tắt nhanh read-only và rút bớt chữ mô tả toàn trang (#947).

## 2026-11-25

### Added
- **Hỗ trợ giáo viên tải lên nhiều file tài liệu cùng lúc trên toàn bộ 4 bề mặt tài liệu (`apps/web`, `apps/e2e`):**
  - Bổ sung lõi hàng đợi tải lên thuần TypeScript (`material-upload-queue.ts`: kiểm định trước bằng `prepareMaterialUpload`, bỏ trùng theo dấu vân tay `name + size + lastModified`, worker pool tối đa 3 file song song qua `fetch`, dừng hàng đợi + gọi `reauth()` đúng một lần khi `401`, tính `shouldInvalidate` cho `201/404/409`) cùng hook `useMaterialUploadQueue` và component `MaterialUploadQueueList` dùng chung (`DESIGN.md` semantic tokens, một vùng `aria-live="polite"`, một `role="alert"` duy nhất, thử lại riêng file lỗi mạng/server).
  - Nâng cấp `UploadDialog` (`/materials`) với vùng kéo-thả + chọn thêm nhiều đợt, gỡ từng file trước khi tải, bỏ qua file không hợp lệ để vẫn tải các file hợp lệ, giữ modal mở để xem/thử lại file lỗi và khóa đóng modal khi đang tải; nâng cấp 3 bề mặt tải trực tiếp (`ClassSharedMaterialsTab`, `SessionMaterialsModal`, `MaterialPicker`) bật `<input type="file" multiple>` kèm bảng tiến độ gọn inline (`Progress` tổng `X/N`, nút thử lại file lỗi, nút `Ẩn`), đồng thời `MaterialPicker` chặn trước khi số file hợp lệ vượt số slot còn lại của `MATERIAL_LINKS_MAX = 20` và `SessionMaterialsModal` khóa đóng modal khi đang tải (#938).
- **Tab "Tài liệu chung" cho lớp ở cả giáo viên và học viên (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`):** giáo viên gắn/gỡ tài liệu dùng chung theo lớp, học viên đang `active` trong lớp xem và mở tài liệu qua endpoint riêng không lộ `objectKey`; `href` luôn đi qua `isSafeMaterialUrl` (#914, #918).
- **Tự cuộn tab đang chọn vào vùng nhìn thấy trong `Tabs` cuộn ngang (`packages/ui`) (#920).**
- **Màn hình giới thiệu inline trước khi bắt đầu làm bài tự luyện (`packages/api`, `apps/server`, `apps/student`, `apps/e2e`):**
  - Mở rộng `studentQuizDetailSchema` (giữ `.strict()`) và `GET /api/student/practice/:testId/quiz` với metadata đề tự luyện (`timeLimitSeconds` chuẩn hoá `null` khi không giới hạn hoặc `<= 0`, `partsCount`, `collection`, `testGroup`, `description`), đồng bộ `durationMin` tối thiểu 1 phút trên catalog.
  - Bấm thẻ đề ở `/practice/$skill` (Reading/Listening/Writing/Speaking) điều hướng thẳng sang `/learn/quizzes/practice/$testId` thay vì gọi `POST /attempts` ngay; hiển thị `PracticeIntroScreen` (số câu/định dạng bài, số phần, thời lượng, bộ sưu tập, mô tả rich-text qua `RichTextBody`, hướng dẫn chung theo kỹ năng, nút `Bắt đầu làm bài` và `Quay lại danh sách`), không hiển thị `Band` và không tải audio hay bắt đầu đồng hồ đếm ngược trước khi bấm bắt đầu.
  - Giữ trạng thái pending trên `useStartQuizAttempt` đến khi `GET /quiz` tải xong, lấy dữ liệu mới (`staleTime: 0`) ở loader, gắn `key` cho `<QuizTakeView>`, hydrate đáp án một lần an toàn khi chuyển `attempt: null → in_progress` (kể cả retake/multi-tab) mà không làm gián đoạn autosave store và giữ nguyên `QuizStartDialog` cho bài tập lớp (#883).
- **Công cụ tô sáng (highlight) và gắn ghi chú trên bài đọc IELTS Reading (`packages/ui`, `apps/student`, `apps/admin`, `apps/e2e`):**
  - Thêm semantic tokens `--reading-highlight` / `--reading-highlight-border` (Light & Dark, đạt WCAG AA ≥ 4.5:1 kể cả trong `<blockquote>` và border ≥ 3.0:1) trong `packages/ui/src/styles/globals.css`, cùng engine thuần rich-text AST + UTF-16 offset + đại số khoảng (`reading-annotations.ts`) dùng chung `isHtmlRichText` với `RichTextBody`, hỗ trợ từ ghép tiếng Việt NFC/NFD, `sanitizeReadingHref` chặn ký tự điều khiển/protocol-relative, giới hạn `colSpan`/`rowSpan`, và cảnh báo xung đột nhiều ghi chú.
  - Xây dựng `<AnnotatableReadingPassage>` tích hợp vào `<QuizReadingSplitLayout>` qua prop `annotations`: floating selection toolbar, right-click context menu (có fallback toạ độ bàn phím/Text node, xử lý `pointercancel` mobile, wrap gọn ở 320px), note popover (modal-aware portal `z-30`/`z-40`, capture `Escape` nhường `QuizDialog`, focus-trap `Tab`/`Shift+Tab`), bảng "Ghi chú" thu gọn có badge đếm `aria-hidden` + nhảy tới `<mark>` an toàn, và nút "Xoá tất cả" có xác nhận.
  - Lưu cục bộ trên trình duyệt theo `quiz-reading-annotations:{attemptId}` tách biệt khỏi answer mirror (đối chiếu FNV-1a `passageHash`, cap 256 KB, LRU 25 bài + evict khi `QuotaExceededError`, tự dọn khi đăng xuất/đổi tài khoản qua `syncActiveStudentUser`), nối vào trang làm bài (`QuizTakeView`), trang xem lại read-only sau nộp (`$attemptId.detail.tsx`), và xem trước đề in-memory theo từng tab (`TestPreviewOverlay`, 0 request ghi) (#881).

### Fixed
- **Đóng lỗ hổng tự đăng ký bằng mật khẩu cho `ADMIN_EMAILS`/`TEACHER_EMAILS` trên unified LMS và xử lý 4 hạng mục hậu kiểm v0.0.26 (`packages/auth`, `packages/db`, `packages/api`, `apps/server`, `apps/lms`, `apps/web`, `apps/student`, `apps/admin`, `apps/e2e`, `docs`):**
  - Chặn fail-closed `POST /api/auth/sign-up/email` (`403 ROLE_SIGNUP_FORBIDDEN`, 0 user row, 0 mail gửi) và mọi luồng tạo user ngoài Google OAuth callback unified (`ctx.path === "/callback/:id"` và `oauthApp === "unified"`) cho các email trong `ADMIN_EMAILS`/`TEACHER_EMAILS` (đọc live allowlist, đồng thời chặn role-poisoning `adminEmails` → `student` ở chế độ legacy); bổ sung endpoint E2E-only `POST /__e2e/seed-user` (khóa `Host` + `remoteAddress` loopback, atomic `client.batch`) và cập nhật các spec auth E2E + `docs/production-release-runbook.md`.
  - Sửa `reauth()` tại cả 3 cổng (`web`, `student`, `admin`) gọi `authClient.clearSessionCache?.()` và `authClient.signOut()` đồng bộ rồi chờ hoàn tất có giới hạn timeout 2000ms (dọn timer trong `finally`, chống bfcache ghost-redirect bằng `reauthEpoch` trên `pageshow`/`pagehide`) trước khi gọi `window.location.assign(...)`.
  - Cập nhật `resolveLegacyHostRedirect` (`apps/lms/src/legacy-redirect.ts`) tự động gắn prefix cổng (`/teacher`, `/student`, `/admin` theo ranh giới segment) cho `returnUrl` tương đối hợp lệ trên `/login` của các host legacy, bảo toàn `%26`/`%23`/`%25` trong query/hash và loại bỏ `returnUrl` độc hại/malformed/encoded dot-segment/HPP khỏi 301 redirect.
  - Sửa `POST /api/classes/:id/confirm-opening` chế độ `new_only` phân biệt bỏ qua `note` (`classConfirmOpeningSchema.note` chuyển sang `.optional()`, giữ nguyên `cls.openingNote`) với gửi tường minh `note` mới (cập nhật `class.openingNote` qua CAS khóa `status`, `openingAnnouncementVersion`, `openingNote` khi `targets.length > 0`, dùng chung `persistedNote` cho DB, response và email; giữ nguyên no-op khi `targets.length === 0`).
  - Thêm 2 expression unique index `course_category_org_name_uq` (`(org_id, lower(trim(name)))`) và `course_org_category_name_uq` (`(org_id, category_id, lower(trim(name)))`) kèm Drizzle migration `0093_orange_vin_gonzales.sql` khử trùng 2 lượt non-destructive bằng `rowid` (bảo toàn mọi `id` và FK `placement_test_submission.final_course_id`), bắt `isSqliteUniqueError` trả `409` trên cả 4 handler ghi `/api/courses`, và chỉ kiểm trùng tên ở `PATCH /items/:id` khi đổi `name` hoặc đổi nhóm (#908).
- **Sửa lỗi bị đẩy về `/login?returnUrl=` rồi tự đăng nhập lại giữa phiên khi `/api/auth/get-session` gặp lỗi tạm thời (`packages/auth`, `apps/server`, `apps/student`, `apps/web`, `apps/admin`, `apps/e2e`):**
  - Tách module browser-safe dùng chung `@teacher-os/auth/session-cache` (`packages/auth/src/session-cache.ts`): giữ phiên ngắn hạn trong RAM (`SESSION_CACHE_TTL_MS = 15s`), gộp request đồng thời (single-flight theo `requestSeq`/`cacheEpoch`), phân loại chặt lỗi tạm thời (`408`/`429`/`5xx`/lỗi mạng/timeout kể cả response resolved từ `@better-fetch/fetch`), giữ warm fallback có trần (`90s`, tối đa 3 lần liên tiếp, TTL `5s`), retry có trần khi cold reload (`[250, 600]ms` hoặc 1 lần khi timeout), dọn sạch timer/`AbortSignal` khi huỷ, và fail-closed ngay trên `200 null` / `400`/`401`/`403`/`404`.
  - Đồng bộ hoá cả 3 cổng (`apps/student`, `apps/web`, `apps/admin`) dùng chung `createSessionCache`, Proxy `Object.hasOwn` an toàn, xoá cache trước & trong `finally` của `signOut`/`resetPassword`/`updateUser`, truyền `{ allowStale: isPreload }` trên `_auth.beforeLoad` để hover preload không gọi thừa `/api/auth/get-session` hay phá `studentQueryClient`/`localStorage`, đồng thời tự xoá cache phiên + RAM `studentQueryClient` qua sự kiện `storage` khi đổi học viên đa tab và áp dụng TTL `MAX_FALLBACK_AGE_MS` + auto-clear `lastKnownAdmin` trên cổng admin.
  - Bật tường minh `rateLimit: { enabled: true }` và `trustedIpHeaders: ["cf-connecting-ip"]` trên Cloudflare Worker (`apps/server/src/index.ts`, `packages/auth/src/index.ts`) để tách bucket theo IP thật thay vì gom toàn bộ Worker vào 1 bucket chung, nâng hạn mức `/get-session` lên `120 req/10s` mỗi IP trong khi giữ chặt `3 req/10s` trên `/sign-in/email` và `/sign-up/email` và không tin header giả mạo ở runtime ngoài Cloudflare; bổ sung unit test + focused Playwright E2E `student-auth-resilience.spec.ts` (#890).
- **Định dạng transcript bài nghe IELTS theo đoạn văn và lượt người nói trên trang xem chi tiết lượt làm bài và gói học (`packages/ui`, `apps/student`, `apps/web`, `scripts`):**
  - Thêm bộ phân tích thuần không phụ thuộc DOM `packages/ui/src/lib/transcript.ts` (`classifyTranscriptInput`, `parseTranscript`, `splitMonologueParagraphs`) xử lý văn bản thuần và HTML phẳng `<p>`/`<br>` không thuộc tính từ Tiptap/`normalizeLegacyRichText`: tách lời thoại nội dòng (kể cả `NARRATOR:`, `Speaker N:`, dính dấu câu `.MARY:`/`?Dr.Twain:`/`!DR.TWAIN:` và tiền tố tiếng Việt Unicode), gỡ tiền tố kép `Speaker N: Role:`, ánh xạ nhãn `Speaker N` không nhập nhằng sang tên vai trò (bảo toàn `Speaker N` khi có ASR diarization drift cả đa dòng lẫn một dòng), hỗ trợ tiêu đề người nói đứng riêng (`LISA:\n\n...`, `Speaker 1:\n...`), gộp đoạn cùng người nói và tách đoạn độc thoại dài (`> 550` ký tự, `>= 5` câu) không cắt nhầm viết tắt (`Dr.`, `U.S.`, `a.m.`), số thập phân hay trích dẫn tiếp nối; xác minh bất biến không mất chữ trên toàn bộ `>= 558` bài nghe (`>= 498` `docs/listening_ielts` + `>= 60` study packs), khai báo cross-package Turbo test inputs tại `packages/ui/turbo.json` (kèm contract check trong `scripts/ci-workflow.test.mjs`), và kiểm thử hiệu năng tuyến tính chống ReDoS.
  - Xây dựng component dùng chung `<TranscriptBody>` (`packages/ui/src/components/quiz/transcript-body.tsx`) giữ một nguồn render HTML duy nhất qua `RichTextBody` (DOMPurify trên trình duyệt, fail-closed ở Node SSR), chống tràn ngang ở 320px (`min-w-0 break-words`, cuộn bảng ngang), và gắn vào `<QuizPaper>` (chế độ `review`, giữ nguyên ẩn tuyệt đối ở `mode="take"`) cùng tab `"Đề & Đáp án"` của `<StudyPackItemViewer>` (#888).
- **Khắc phục đề Listening "Talking about the history of bikes" bị trùng trang 1 và 42, chuẩn hóa nhãn nguồn `"Unknown"` → `"Other sources"` và đồng bộ badge thẻ học viên (`packages/db`, `apps/server`, `apps/student`):**
  - Thêm Drizzle migration `0092_fix_listening_bikes_dedup_and_unknown_source.sql` (kèm snapshot `0092` nối chuỗi từ `0091` và `_journal.json`) hạ trạng thái bản trùng legacy không mang tiền tố `lib-listen-` cùng bản sao `assignment_test` về `draft` (chỉ chạy khi canonical `lib-listen-83a7d7c9-ff79-47c3-80a2-b8bd4250a6b3` đang `ready` có đủ part `s4` + `audio_key`, gắn ghi chú `[Duplicate of ...]` chống xuất bản nhầm, không chạm đề giáo viên tự tạo) và chuẩn hóa idempotent `'Unknown'` / `'Unknown — Section 1..4'` → `'Other sources'` / `'Other sources — Section 1..4'` trên 4 bảng (`library_test`, `library_test_part`, `assignment_test`, `assignment_prompt` bảo toàn INF-03).
  - Bảo toàn màn xem chi tiết và phát audio cho bài nộp cũ trên đề `draft` trong `apps/server/src/routes/student-practice.ts` (`loadPracticeTestForRead` chỉ mở quyền đọc `GET /quiz` & `GET /audio` khi học viên có lượt `submitted` ở đúng `(orgId, studentId, testId)`, luôn trả `attempt: null` cho đề `draft` để chặn resume/nộp thêm, trả `404` cho học viên chưa nộp bài và giữ `POST /attempts` chỉ nhận đề `ready`).
  - Chuẩn hóa `/^unknown$/i` → `"Other sources"` trong `normalizeCollectionAndGroup` (`packages/db/src/seed/listening-library.ts`), bổ sung kiểm chứng `unknownCollectionMatches` & `unknownPartSourceMatches` vào `verifyListeningLibraryInDb`, thêm cảnh báo non-fatal đề non-`lib-listen-` trùng tiêu đề an toàn với `--public-logs` và chống log injection trong `import-listening-library.ts`, đồng thời đồng bộ badge nguồn trên `TestCard` (`apps/student/src/components/practice/skill-catalog.tsx`) theo quy ước trim + join của `PracticeIntroScreen` kèm `max-w-[calc(100%-1.25rem)] truncate` và `title` (#887).
- **Sửa lỗi tiêu đề đề Reading "Investment in shares..." bị lặp đôi trên thẻ học viên và thư viện đề admin (`docs/reading-ielts`, `packages/db`, `apps/server`, `scripts`):**
  - Đổi tên file JSON nguồn sang slug sạch (`Collection-investment-in-shares-versus-investment-in-other-assets-which-gives-the-greater-gain.json`), sửa `"title"` (86 ký tự) đồng bộ giữa file bài đọc và `_index.json`, bổ sung test toàn vẹn 351 bài Reading (`reading-library-dataset.test.ts`) và khai báo cross-package Turbo test inputs tại `packages/db/turbo.json`.
  - Thêm Drizzle migration `0091_fix_reading_shares_duplicated_title.sql` (kèm snapshot `0091` và `_journal.json`) làm sạch idempotent trên 4 bảng `library_test`, `assignment_test`, `library_test_part`, `assignment_prompt` (bảo toàn INF-03/provenance, hỗ trợ bản sao mồ côi, không dùng `LIKE`, an toàn `NOT NULL`, không chạm `class_assignment`/`quiz_attempt`) (#882).
- **Đảm bảo câu Choose TWO/THREE (`mcq_many`) chấm theo tập hợp không thứ tự và đồng bộ hiển thị đáp án tập hợp ở màn Kết quả & Chi tiết (`packages/api`, `packages/db`, `packages/ui`, `apps/server`, `apps/web`, `apps/student`):**
  - Thống nhất nguồn sự thật phân nhóm không thứ tự trong `packages/api/src/lib/grade-quiz.ts` (`resolveAnswerSetGroups`, `canClusterImplicitMcqMany`, `sanitizeAnswerSetKeys`, `resolveSummaryAnswerKeys`): hỗ trợ cả câu có `answerSet` lẫn snapshot/prompt legacy thiếu `answerSet` (gồm hậu tố `(lựa chọn i/K)` / `(choice i/K)` và fallback `promptType` khi `question.type` là `null`/`""`), chỉ gộp khi có `>= 2` lựa chọn không rỗng và khóa `answerSet` luôn `<= 20` ký tự.
  - Bảo toàn và cô lập `answerSet` xuyên suốt `snapshot.ts`, chuẩn hóa canonical trong `normalizeQuestions` (`assignments/index.ts`) chống lỗi `409 PROMPT_CONTENT_LOCKED` giả khi lưu lại câu hỏi từ snapshot, thêm `.max(20)` ở `study-packs.ts`, tách biên part `p{part}-s{seq}` cho cả explicit, implicit và solo `mcq_many` trong `buildMergedQuestions` (`student-practice.ts`), đồng bộ tuyệt đối `gradingPromptType` / `detailPromptType` trên `POST /submit`, `loadAttemptForReview`, `GET /attempts/:id`, `GET /attempts/:id/detail` (chặn rò `promptType` Part 1 sang Part 2+ ở bài tự luyện) và trả set key trên Summary trong khi giữ single key trên wire `/detail`.
  - Đồng bộ mô phỏng preview giáo viên (`assignment-quiz-sim.ts`, `use-quiz-simulation.ts`, `PreviewQuizSimulation`) và UI review (`QuizPaper`, `QuizMcqManyCard`, `QuizReviewItem`, `InlineAnswerSlot`, `AttemptCompactList`): chuẩn hóa chữ hoa/thường khi so khớp checkbox, bổ sung nhãn `(không tính thứ tự)` cho cả `mcq_many` lẫn câu non-`mcq_many` dùng chung `answerSet >= 2`, và tối ưu wrap `break-words` trên `AttemptCompactList` ở cả 375px / 768px / 1440px (#886).
- **Giải thích rõ lý do khóa nút "Nộp bài" khi hộp thoại "Tiếp tục bài làm" đang mở và ở mọi trạng thái disabled (`apps/student`, `apps/e2e`):**
  - Bổ sung `helperText` tách biệt (nối vào `aria-describedby`) cho `QuizDialog` / `QuizResumeDialog` giải thích nút `"Nộp bài"` mở khóa sau khi chọn `"Tiếp tục"`, nâng lớp phủ modal lên `z-[60]` (trên portal tooltip `z-50`) và vá focus trap `Tab`/`Shift+Tab` lọc bỏ đồng nhất các nút `[disabled]` và `aria-disabled="true"`.
  - Mở rộng `QuizRuntimeHeader` với `submitDisabledReason` dùng cây wrapper ổn định (`TooltipProvider` → `Tooltip` → `TooltipTrigger` → `Button`) kèm `<span className="sr-only">` thường trực và `TooltipContent` giới hạn `max-w-[calc(100vw-16px)]`; hợp nhất 7 nhánh khóa vào `resolveSubmitDisabledReason` trong `QuizTakeView` và gọi `storeRef.current?.halt("auth")` khi bài Speaking gặp lỗi 401 (#885).
- **Sửa bộ lọc "Bộ đề" trang tự luyện lấy đủ nguồn toàn catalog và bổ sung lọc Phần thi, Dạng bài, Band (`packages/api`, `packages/ui`, `apps/server`, `apps/student`, `apps/e2e`):**
  - Thêm `practiceCatalogFacetsSchema` (optional cho rolling deploy, giữ `.strict()`), `PRACTICE_FILTER_MAX_LENGTH` (`200`), `parsePracticePageParam` (`1..100_000`) và bộ chuẩn hoá/nhãn dạng bài theo kỹ năng `practice-type-catalog.ts` (gộp alias trùng nhãn `mcq`/`mcq1`/`mcq3`, `note`/`notes`, `sent`/`sent4`, `flow`/`flowchart`, `match`/`match2`/`matching`, tách nhãn `map` giữa Listening và Writing, an toàn trước khoá `Object.prototype` cả ở `quizTypeDisplay`).
  - Mở rộng `GET /api/student/practice` nhận `?facets=1` trả `facets: { collections, types, parts, bands }` trên toàn catalog `ready` của `(orgId, skill)` độc lập phân trang/bộ lọc kèm `Cache-Control: no-store`, `Vary: Cookie, x-student-org-id`; hỗ trợ lọc `part`, `type` (gồm nhóm phụ trong `groups[*].type` và fallback `questions[*].type` với guard JSON1 lồng nhau chống mảng scalar/JSON hỏng), `band` và `collection` đã trim trong một `db.batch` và một `EXISTS` tương quan duy nhất.
  - Cập nhật `apps/student` (`/practice/$skill`, `PracticeFilters`, `SkillCatalog`, `usePracticeCatalog`): đồng bộ URL (`collection`, `part`, `type`, `band`, `q`, `page`) chịu ép kiểu số của TanStack Router (`?band=6.0`, `?q=18`), tự ẩn `Band` khi `< 2` giá trị khác nhau, giữ `placeholderData` theo `skill`, đồng bộ `latestFiltersRef` tránh rơi bộ lọc qua async `beforeLoad`, thêm nút `Xóa bộ lọc`, empty state lọc phân biệt, `aria-live="polite"` và auto-clamp trang vượt biên (#884).
- **Cứng hoá luồng upload Speaking của bài kiểm tra đầu vào và thêm luồng khôi phục cho học viên (`apps/server`, `apps/student`, `apps/web`):** upload có token riêng, CAS theo trạng thái `pending_upload`/`pending_grading`, trả 409 khi bài đã chốt; hỗ trợ đuôi `.aac` cho `audioFilename` (#924, #928).
- **Phát audio nghe cho học viên bằng HTTP Range + ETag, có khôi phục lỗi phát (`apps/server`, `apps/student`) (#878).**
- **Cô lập ngân hàng đáp án theo nhóm và xử lý hướng dẫn hoàn thành xung đột trong bài Reading/Listening/Matching (`packages/db`, `packages/ui`, `apps/student`):** backfill prompt group, tách hướng dẫn nghe riêng, sửa câu trống Q5 "history of bikes" (#875, #876, #877, #879).
- **Chống lộ ngăn sidebar khi thu gọn và gia cố drawer mobile (`packages/ui`, `apps/web`, `apps/student`) (#919).**
- **Bổ sung đồng hồ đếm ngược đồng bộ giờ server trên trang làm bài tự luyện và bảo toàn tổng thời lượng sau khi tải lại (`packages/api`, `packages/db`, `apps/server`, `apps/student`, `apps/e2e`):**
  - Mở rộng `studentQuizDetailSchema` với `timeLimitSeconds` (chỉ phát ở đề tự luyện có thời lượng dương, hỗ trợ đến 4 giờ) và `attempt.startedAt`; đồng bộ độ lệch đồng hồ qua CORS-exposed header `X-Server-Now` để không thêm khóa JSON top-level mới trên `/assignments/:id/quiz` trong cửa sổ rolling deploy.
  - Thêm migration `0090_concerned_mach_iv.sql` gom trùng các lượt `in_progress` tự luyện theo độ giàu nội dung (`media_key`, số đáp án thực không rỗng an toàn JSON1, độ dài bài viết `essay`, `rowid DESC`), giữ `MIN(started_at)` trên nhóm đang làm và tạo partial unique index `quiz_attempt_practice_in_progress_uq`; chuyển sắp xếp sang `asc(startedAt), asc(id)`, khôi phục xung đột unique ở `POST /practice/:testId/attempts` và dùng chung `deps.now` trên các route quiz.
  - Xây dựng leaf component `<QuizTimerBadge>` (`role="timer"`, dừng interval tại `00:00`, cảnh báo ngưỡng `min(300s, 20%)`, banner hết giờ mềm không tự nộp bài và không re-render `QuizPaper` mỗi giây), khóa double-click `usePracticeOpenLock`, `fetchQuery` ở loader trang làm bài để chờ dữ liệu mới sau invalidation, khóa chiều cao `100svh` cho split-pane Reading và tối ưu header `320px` (#880).

## 2026-11-24

### Added
- **Hợp nhất cổng LMS trên một domain duy nhất `lms.<domain>` (`apps/lms`, `packages/auth`, `packages/infra`, `apps/web`, `apps/student`, `apps/admin`, `apps/server`, `apps/profile`):**
  - Hợp nhất 3 Worker cũ (`web`, `student`, `admin`) vào một Worker `lms` dùng `assets.runWorkerFirst: true` phục vụ `/login`, `/teacher/*`, `/student/*`, `/admin/*`, `/pay/:token`, tự phân loại vai trò theo allowlist (`ADMIN_EMAILS > TEACHER_EMAILS > student`) kèm điều hướng chéo vai trò và redirect 301 từ domain cũ `app./student./admin.<domain>` (giữ nguyên stub `/sw.js` và `/registerSW.js`).
  - Bổ sung script idempotent `packages/infra/scripts/detach-legacy-worker-domains.ts` trong `deploy.yml` / `deploy-staging.yml` và sửa chuyển tiếp `define` Vite env vào build sub-portal + smoke check bundle live (#867, #868, #869).
- **Gửi email nhắc bài tập về nhà và tự học lúc 06:00 sáng (giờ Việt Nam) mỗi ngày (`packages/api`, `packages/infra`, `apps/server`, `apps/web`):** bổ sung cron `0 23 * * *`, sự kiện `daily_deadline_reminder` (kênh email-only, digest HTML + text, giãn nhịp 550ms/email cho giới hạn 2 req/s của Resend) và nhãn lọc trong nhật ký thông báo (#901, #907).
- **Chốt thời gian khai giảng lớp và gửi email HTML thông báo cho học viên (`packages/db`, `packages/api`, `apps/server`, `apps/web`):** migration `0086_class_opening_email.sql` (cột xác nhận khai giảng trên `class`, `html_body`/`text_body` trên `notification_record`), modal xác nhận khai giảng kèm xem trước email HTML trong `<iframe sandbox="">`, chế độ `all`/`new_only` và giãn nhịp 550ms khi gửi nền qua `emitNotifications` (#874, #900).
- **Ô nhập đáp án trực tiếp (inline inputs) và chọn từ ngân hàng đáp án trong `QuizPaper` (`packages/ui`, `apps/student`):** phân tích và làm sạch hai lớp (DOMPurify + AST allowlist) để render ô điền từ và select inline bằng React JSX ở cả màn hình làm bài lẫn xem lại (#873, #903).
- **Mở rộng bài luyện nghe IELTS & công cụ import staging (`packages/db`, `packages/api`, `apps/server`, `apps/admin`, `apps/student`, `docs/listening_ielts`):** migration `0085_assignment_prompt_groups.sql`, bổ sung bộ dữ liệu luyện nghe IELTS, hỗ trợ đầy đủ dạng câu nghe + nhóm lựa chọn, endpoint `/public/library-images/:filename` (chặn `.svg`, `CSP sandbox`), CLI import idempotent và workflow `import-listening-staging.yml` (#872).
- **Xuất PDF kết quả bài kiểm tra đầu vào phía client & đồng bộ tiêu chí chấm IELTS (`packages/db`, `packages/api`, `apps/web`, `apps/student`, `apps/profile`):**
  - Migration `0083`–`0084` bổ sung danh mục khóa học 2 cấp (`course_catalog_seed`, `course_category`, `course`) và dropdown chọn khóa học gợi ý bắt buộc khi chấm đầu vào (#851, #858).
  - Xuất PDF kết quả bằng `pdfmake` + font `Be Vietnam Pro` tự host, thay thế khối chia sẻ link công khai trong panel chấm bài giáo viên (#853, #862).
  - Đồng bộ danh mục lỗi theo kỹ năng, thang màu slider IELTS và nhận xét từng tiêu chí trên Web, Student Portal, Profile và PDF (#863, #865).
- **Phân trang phía server cho trang thư viện đề quản trị (`/admin/library/tests`) (`packages/api`, `apps/server`, `apps/admin`)** (#850).
- **CLI và workflow promote bộ từ vựng từ staging sang production (`packages/db`, `.github/workflows/promote-vocab-prod.yml`):** tự định giải org giáo viên đang hoạt động qua `TEACHER_EMAILS` và hỗ trợ di chuyển org an toàn (#855, #856, #859, #860).

### Changed
- **Ẩn menu "Luyện tập" và "Lịch sử" của học viên trên production, bật sẵn trên staging (`apps/student`, `packages/infra`, `.github/workflows/deploy*.yml`):** gắn cờ `VITE_STUDENT_PRACTICE_ENABLED` fail-closed trên `PROD_APP_DOMAIN`, bật trên staging qua `STUDENT_PRACTICE_ENABLED="true"`, kèm xác thực hậu-build và smoke check live (#852, #854, #857, #870, #871).
- **Gỡ hiển thị nhãn độ khó (band) trên thẻ đề và màn hình làm bài học viên (`packages/ui`, `apps/student`, `apps/web`)** (#849).

### Fixed
- Chuyển `UserFooter` sang dùng `ShellLinkContext` (`useShellLink`) để liên kết avatar hồ sơ trong sidebar giáo viên đi đúng `/teacher/profile` trên unified LMS thay vì 404 `/profile` (`packages/ui`, `apps/web`, `apps/student`).
- Bổ sung header `Cross-Origin-Resource-Policy: same-site` và `Referrer-Policy: no-referrer` cho endpoint `/api/student/practice/:testId/audio` (`apps/server`).
- Giãn nhịp gửi email nền (`sendIntervalMs: 550`) trong `emitNotifications` khi chạy qua `runInBackground` để tránh lỗi HTTP 429 burst của Resend khi gửi thông báo cho lớp đông (`apps/server`).
- Dùng ngày tương lai theo giờ Việt Nam trong test `holiday-modal` để tránh fail theo mốc thời gian (`apps/web`).

## 2026-11-20

### Added
- **Tích hợp Zoom Pro qua API thay Google Meet cho buổi học (`packages/db`, `apps/server`, `apps/web`, `apps/student`):** migration chuyển `class_session_meeting` sang cột Zoom, tạo/đồng bộ link Zoom theo từng buổi, docs secret theo environment và cảnh báo chỉ một meeting chạy tại một thời điểm (#831).
- **Chỉ cho học viên mở link Zoom trong khung giờ buổi học (`apps/server`, `apps/student`) (#842).**
- **Nhóm bộ từ vựng (`vocab_group`) (`packages/db`, `packages/api`, `apps/server`, `apps/web`):** quản lý nhóm, chọn nhóm inline, lọc bộ từ theo nhóm, import CSV có cột nhóm và nhân bản hàng loạt vào nhóm; xử lý xoá nhóm đồng thời và lỗi từng phần của batch (#832).
- **Chọn và nhân bản bộ từ vựng do giáo viên tạo (#825); đồng bộ bộ First Step/GT2 kèm audio R2 và CLI promote lên production (#814, #817); import CSV từ vựng theo định dạng bài học kèm metadata `entryType`, `pos`, ví dụ (#815).**
- **Gộp "bộ đề của tôi" và thư viện hệ thống thành một danh sách dùng chung (#829).**
- **Cho phép xuất bản bài thi thư viện khi có ít nhất 1 phần hợp lệ (#810)** và đồng bộ bài đã xuất bản vào catalog luyện tập của học viên (#812).
- **Link Google Meet theo từng buổi kèm đồng bộ recording (#819)** — sau đó được thay bằng Zoom (#831).

### Changed
- Nâng cỡ chữ gốc từ `14px` lên `16px` và đồng bộ các assertion e2e (#766, #805).
- Đồng bộ tên thương hiệu `Cô Mỹ Dạy Tiếng Anh` cho `MAIL_FROM`, better-auth và thông báo release; đổi địa chỉ gửi sang `no-reply@msmy.io.vn` (#806, #808).

### Fixed
- Học viên bị đăng nhập nhầm vai trò (hoặc nhận `403 ACCOUNT_TEACHER_ROLE`) giờ được chuyển về `/login` thay vì kẹt ở trang lỗi (#839).
- Sửa HTTP 500 của `GET /api/admin/library/tests` do giới hạn Cloudflare D1 (#824); dùng liệt kê prefix R2 thay `HEAD` trong `headR2Object` (#814).
- Sửa input ngày/giờ và căn chỉnh trong `AddClassSessionModal` (#822); dùng `Input` primitive cho ngày của `OrgEventModal`, `DatePickerInput` cho `moveDate` và đưa icon lịch native về mép phải (#821).
- Hiển thị đúng lỗi đăng nhập admin cho mã gate/OAuth và cho phép preamble inline của Vite dev trong CSP worker.

### CI/Infra
- Thêm script và workflow dọn dữ liệu staging Step IELTS (`assignment_prompt`).

## 2026-11-18

### Added
- **Chuyển chấm bài và kết quả bài kiểm tra đầu vào (Writing/Speaking) sang thang điểm IELTS band 0.0–9.0 (`packages/db`, `packages/api`, `apps/server`, `apps/web`, `apps/student`, `apps/profile`):**
  - Migration `0074_greedy_thanos.sql` bổ sung 2 cột nullable `writing_band` và `speaking_band` (`real`) trên `placement_test_submission`; giữ tương thích đọc/hiển thị dữ liệu cũ chấm theo `/15`, `/20` và dọn điểm legacy khi giáo viên chốt lại theo thang IELTS.
  - AI chấm nháp (`openai-grader`, `grader`) chỉ trích xuất danh sách lỗi tiếng Việt (`{ errors }`), không chấm điểm thay giáo viên; giáo viên chấm từng tiêu chí IELTS và xem kết quả cập nhật trên portal học viên + link công khai (#800).
- **Chuyển mục kiểm tra đầu vào của học viên sang chuông thông báo và bổ sung thông báo nộp bài (`apps/student`, `apps/server`):** gỡ mục kiểm tra đầu vào khỏi sidemenu cổng học viên, phát thông báo in-app khi học viên nộp bài kiểm tra đầu vào và tự làm mới hộp thư thông báo (#781).
- **Gửi tóm tắt kết quả HTML kèm nút xem chi tiết trong email bài kiểm tra đầu vào (`apps/server`):** bổ sung bảng điểm từng kỹ năng, CEFR, khóa học gợi ý (đồng bộ nhãn `Grammar & Vocabulary`), và nút `Xem chi tiết kết quả` trỏ về Student Portal khi tài khoản học viên đã xác thực trong cùng org hoặc fallback về link kết quả công khai (#778, #786).
- **Hỗ trợ tùy chọn 3 hoặc 4 lựa chọn cho dạng bài `mcq` (`packages/api`, `packages/ui`, `apps/admin`, `apps/web`, `apps/server`):**
  - Thêm nút chuyển `3 lựa chọn` / `4 lựa chọn` trực tiếp trên từng câu `mcq` trong `AnswerKeyGrid` (mặc định giữ 4 lựa chọn `A–D`; thu về 3 lựa chọn cắt `opts` còn 3 phần tử `A–C`, xóa đáp án `"D"` nếu đang chọn, bỏ qua `Enter` trên nút chuyển và tự kế thừa 3 lựa chọn khi bấm `Thêm câu`).
  - Đồng bộ `BulkKeyPaste` (hỗ trợ cả `item.type` từng câu), `questionSummary`, `QuizPaper` (instruction tự động `A, B or C` / trung tính khi trộn 3 và 4 lựa chọn), panel `Soát đáp án` (`test-answer-key.ts`, `answers-checking-panel.tsx`) và save-gate ở `apps/web` (`composer-transitions.ts`, `new.tsx`, `test-builder-shell.tsx`).
  - Đồng bộ helper `effectiveAnswerChoices` và `mcqOptionsIssue` trên `contracts.ts`, `library-contracts.ts` (cả bản nháp lẫn xuất bản) và `assignments/index.ts` (#792).

### Fixed
- Khắc phục lỗi chuyển menu sidebar cổng học viên (`apps/student`) bị trễ: `/_auth.beforeLoad` gọi `authClient.getSession()` không cache ở mỗi lượt chuyển trang (và mỗi lượt hover do `defaultPreload: "intent"`), khiến mỗi cú bấm chờ một round-trip `/api/auth/get-session` truy vấn D1. Port cơ chế của cổng giáo viên (#575): `getCachedSession` cache 10 giây, gộp request đồng thời, timeout 5 giây, dọn cache khi đăng xuất/`reauth()`; router đặt `defaultPendingMs: 200` + `defaultPendingComponent: Loader` để hiện loader thay vì đứng hình (#790).
- Khắc phục lỗi tràn và lệch căn chỉnh sidemenu trong `AdminShell` (`apps/admin`) (#787).
- Bỏ cụm chữ `"gợi ý"` dư thừa trong đồng hồ đếm bài kiểm tra đầu vào (#795).
- Khôi phục cỡ chữ gốc `16px` mặc định trình duyệt (`1rem = 16px`) thay cho override `14px`, giúp input `text-base` trên mobile không bị iOS Safari tự zoom khi focus.

### Changed
- **Chuyển font sans-serif chính của giao diện sang `Be Vietnam Pro` (`packages/ui`)** (#768).
- **Thu gọn preview inline tài liệu PDF/ảnh sang thumbnail `96×72px` đặt ở đầu hàng (`packages/ui`, `apps/web`, `apps/student`):** bổ sung `BlobDocumentThumbnail` (PDF trang đầu không toolbar / ảnh `object-cover`), cập nhật `InlineDocumentPreview` thành nút thumbnail `w-24 h-[72px]` thay thế icon tĩnh ở `/materials`, modal «Tài liệu buổi …» (cả tài liệu gắn trực tiếp lẫn giáo trình) và `LessonMaterials`; bấm thumbnail vẫn mở modal xem đầy đủ dùng lại `blob:` URL không tải lại (#801).
- **Chuyển xem trước tài liệu PDF/ảnh sang hiển thị inline trực tiếp ngay trong từng item tài liệu ở cả `apps/web` (`/materials` và modal «Tài liệu buổi …») lẫn cổng học viên `apps/student` (`LessonMaterials`):** dùng chung `BlobDocumentView` và `InlineDocumentPreview` trong `@teacher-os/ui` (lazy-load qua `IntersectionObserver`, giới hạn tối đa 3 lượt tải song song, nút tải tại chỗ cho file >10 MiB, kẹp kích thước canvas chống OOM, xác thực `Content-Type` allowlist trước khi tạo `blob:` URL, giữ nút «Mở rộng» tái sử dụng `blob:` URL qua modal/portal, tự hồi phục `401`/`403 STUDENT_ORG_MISMATCH` và bổ sung `Content-Security-Policy` cho `apps/student/src/worker.ts`) (#797).
- **Bắt buộc hoàn thành phần Speaking bài kiểm tra đầu vào (Entry Test) ở cả API (`packages/api`, `apps/server`), trang công khai `/kiem-tra-dau-vao/` (`apps/profile`) và cổng học viên `/placement-test` (`apps/student`):** loại bỏ `"skipped"` khỏi `studentPlacementSubmitSchema` và `placementPublicSubmitSchema`, trả HTTP 400 `PLACEMENT_SPEAKING_REQUIRED` nếu đề có câu Speaking mà gửi `speakingMode !== "upload"` (và `PLACEMENT_SUBMIT_INVALID` ở chiều ngược lại); gỡ bỏ nút `Bỏ qua phần Speaking` và lối đi `"Vẫn nộp bài ngay"` khi chưa có bản ghi âm Speaking hợp lệ trên UI, bổ sung nút `Xóa bản ghi & ghi lại` khi file vượt quá 50 MB, giữ nguyên nút `Kết thúc phần Speaking` sớm khi đã ghi ít nhất 1 câu và giữ tương thích hiển thị lịch sử `speakingStatus === "skipped"` (#788).
- **Tinh gọn giao diện Speaking bài kiểm tra đầu vào (`apps/student`, `apps/profile`), bổ sung retry tối đa 2 lần/câu và tách nút Kết thúc phần Speaking:** bỏ đoạn mô tả dài ở header, danh sách 3 bước hướng dẫn (`<ol>`) và câu nhắc dài ở pha chuẩn bị; đưa bộ đếm giây chuẩn bị ra giữa màn hình; hiển thị nút tròn với icon Pause ở giữa màn hình khi đang ghi âm để dừng câu hiện tại, cho phép bấm `Ghi lại câu này` tối đa 2 lần/câu rồi tự ghép các segment cuối thành 1 file audio duy nhất (bỏ nút `Ghi lại từ đầu`); tách nút `Kết thúc phần Speaking` xuống footer riêng dưới đường kẻ phân cách kèm xác nhận ngắn trước khi kết thúc sớm (#780).

## 2026-11-17

### Added
- **Bài kiểm tra đầu vào trong Student Portal** (`apps/student`, `apps/web`, `apps/server`): sau onboarding, học viên được gợi ý làm bài kiểm tra đầu vào miễn phí (có highlight trên nav khi chưa làm, ẩn được gợi ý) và làm đủ 5 kỹ năng ngay trong portal; giáo viên chấm bài nộp ở trang chi tiết học viên. Migration `0073` dựng lại bảng `placement_test_submission` để `lead_id` được phép null và thêm `student_id`, kèm cột `student.placement_prompt_dismissed_at` (#748).

### Changed
- Đồng bộ toàn diện bài entry test theo bản HTML gốc: seed đề và audio, rubric 5/3/1 cho Writing/Speaking, điểm thập phân, thẻ kết quả tạm tính trên `apps/profile` và `apps/student`, hướng dẫn rubric và nút nhập lại đề + phát hành một lần bấm tại `/placement-test` trong `apps/web` (#754).

### CI/Infra
- `deploy-staging.yml` đặt `PROFILE_MAINTENANCE: "false"` để staging luôn bật trang profile đầy đủ, trong khi production vẫn giữ trang bảo trì theo `apps/profile/maintenance.json`; smoke check profile của cả hai workflow đọc chế độ bảo trì qua `isProfileMaintenanceEnabled()` (#756).

### Changed
- **Wizard onboarding portal học viên (`apps/student`, `packages/api`, `apps/server`) chỉ còn hai hướng học: IELTS và Giao Tiếp**; bỏ TOEIC khỏi lựa chọn mới. Giao Tiếp dùng thang CEFR (trình độ hiện tại A1–C1+, mục tiêu A2–C2). `POST /api/student/onboarding` từ chối `toeic`; học viên đã lưu TOEIC trước đây vẫn hiển thị đúng trình độ/mục tiêu trên dashboard, không migration DB (#767).
- **Chuyển bộ tạo đề Reading trong Admin Library (`apps/admin`, `packages/api`, `packages/ui`, `apps/server`) sang 15 dạng câu hỏi IELTS Reading chuẩn mới** (`tfng`, `summary`, `info`, `mcq`, `ynng`, `headings`, `mcq_many`, `sent`, `match_names`, `features`, `sentend`, `fill_blank`, `shortans`, `diagram`, `matching`), gỡ `note`, `tablecomp`, `flowchart` khỏi danh mục tạo mới nhưng giữ fallback đọc/xem trước dữ liệu cũ và giữ nguyên bộ công cụ `apps/web` của giáo viên:
  - Mở rộng `optionBank` của library lên tối đa 20 mục (`A–T` và chữ số La Mã `i–xx`), mở rộng `opts` lên tối đa 8 lựa chọn (`A–H`) và truyền `answerSet` cho `QuizPartQuestion` (`#762`, follow-up student wire `#764`).
  - Bổ sung `McqManyEditor` và thẻ cụm chọn nhiều trên `QuizPaper` cho `mcq_many` (1 stem dùng chung + 2–8 lựa chọn + tick nhiều đáp án đúng), chế độ nhập Cloze/Bảng (`TableGridEditor`) cho `summary` và `fill_blank`, ngân hàng từ tùy chọn cho `summary`, và ghim ảnh tùy chọn cho Reading `diagram` (#762).

### Removed
- Bỏ pill label phân loại tiếng Việt dư thừa (`Biển báo / Thông báo`, `Tin nhắn / Email`, `Bài đọc hiểu`, `Đoạn văn điền từ`) trên từng thẻ bài đọc phần Reading của bài kiểm tra đầu vào ở Student Portal (`apps/student`) và đồng bộ trang public `/kiem-tra-dau-vao` (`apps/profile`), chuẩn hóa `passage.kind` bằng `.trim().toLowerCase()`, lược bỏ header rỗng trên thẻ `sign`/`message` và giữ nguyên bộ nhãn soạn đề cho giáo viên ở `apps/web` (#775).
- Gỡ bỏ tùy chọn đăng nhập bằng mã email (Email OTP) trên cổng học viên (`apps/student`) và toàn bộ plugin/endpoint `emailOTP` ở `packages/auth`: trang `/login` học viên chỉ còn 2 tab **Đăng nhập** (email + mật khẩu cũ) và **Đăng ký**, tự động fallback về tab Đăng nhập nếu trình duyệt còn lưu `"otp"` trong `localStorage`, đồng thời map lỗi `USER_ALREADY_EXISTS*` và `INVALID_EMAIL_OR_PASSWORD` sang hướng dẫn tiếng Việt gợi ý dùng `Quên mật khẩu?` cho tài khoản từng dùng mã email (#761).

### Fixed
- **Trang `/schedule` (`apps/web`) luôn hiển thị lưới lịch khi chưa có lớp và hiển thị card buổi học full width cột ngày:** chuyển `schedule-empty-state` thành banner gọn phía trên lịch (không ẩn 3 view Tuần/Tháng/Ngày và không lặp thông báo trống bên dưới), đồng thời thêm `w-full min-w-0` / `flex-col` cho card buổi học, thẻ kỳ nghỉ và cột ngày (#769).
- Căn chỉnh lại 3 thẻ ảnh mục `"Học viên nói gì"` (`#hoc-vien-noi-gi`) trên `apps/profile/public/index.html`: thay bằng ảnh chụp phản hồi sắc nét đã crop sạch chrome và loại metadata (`feedback-global-offer.png`, `feedback-po-le.png`, `feedback-ielts-70.png`), khôi phục `.proof-img-wrap img.chat-contain` dùng `object-fit: contain; object-position: center` kèm khoảng chừa `.zoom-pill`, đồng bộ quote/tác giả/lightbox và xóa hai ảnh cũ không còn dùng (#757).

### Changed
- Bỏ toàn bộ chữ `"khách quan"` khỏi giao diện bài kiểm tra đầu vào (entry test) trên `apps/profile` (`40 câu`, `Đã trả lời X/Y câu`, `còn N câu chưa trả lời`), `apps/student` (`Đã trả lời X/Y câu`, tiêu đề `Điểm các kỹ năng` đồng bộ với trang kết quả công khai) và `apps/web` (`Chấm tự động 3 phần • giáo viên chấm Writing & Speaking`), kèm regression guard trong `apps/profile/tests/placement-test.test.mjs`, unit test và E2E specs (#751).

## 2026-11-16

### Added
- **AI chấm nháp Writing/Speaking bài kiểm tra đầu vào** (`apps/server`, `apps/web`, `apps/profile`):
  - Thí sinh nộp bài → server tự tạo job chấm qua OpenAI Responses API (background mode; model `OPENAI_GRADING_MODEL`, mặc định `gpt-6-luna`; Speaking được transcribe bằng `OPENAI_TRANSCRIBE_MODEL`, mặc định `gpt-4o-transcribe`). Kết quả được lưu khi giáo viên mở bài ở `/leads`: rubric thành phần (Writing ct/or/lg, Speaking gv/dm/pr/ic, 0–5), nhận xét và danh sách lỗi (loại, đoạn sai, cách sửa, giải thích tiếng Việt). Tính năng bật khi có secret `OPENAI_API_KEY`, không trừ Credit.
  - Panel giáo viên highlight lỗi theo màu + kiểu gạch chân, đánh số ① ② liên kết với thẻ sửa; giáo viên sửa/xoá lỗi, bôi đen để thêm lỗi, sửa điểm rồi chốt. AI lỗi/quá hạn → chờ chấm tay + nút "Chấm lại bằng AI".
  - Chốt lần đầu sinh link kết quả công khai `/kiem-tra-dau-vao/ket-qua/?t=<token>` và gửi email cho học viên (fail-open); học viên chỉ thấy kết quả sau khi giáo viên chốt.
  - Migration `0071`, `0072` (chỉ thêm cột vào `placement_test_submission`) (#730).

### Changed
- Tinh gọn màn hình kết quả ngay sau khi nộp bài kiểm tra đầu vào tại `/kiem-tra-dau-vao/` (`apps/profile`): chỉ hiển thị số câu đúng hai phần **Listening** và **Reading** (`X/Y câu đúng`, không hiển thị `%`) kèm thông báo chờ kết quả chấm **Writing & Speaking** gửi qua email đã đăng ký (`state.lead.email`), đồng thời gỡ bỏ khối `"Phân tích theo từng cấp độ câu hỏi"`, bảng tham khảo khung CEFR (`#cefrExplorerBox`), hộp điểm trung bình tạm tính và các thẻ trạng thái còn lại trong `test.js` / `test.css` (#734).
- Ẩn dòng hiển thị tên file âm thanh (`🔊 <audioName>`) bên dưới trình phát `<audio controls>` trong `QuizPaper` (`packages/ui/src/components/quiz/quiz-paper.tsx`) khi có `audioSrc` ở các màn làm bài/xem lại của học viên và tab `"Làm thử"` Study Pack của giáo viên; bổ sung `aria-label="Bài nghe"`, ưu tiên hiển thị `"Đang tải file nghe…"` ngay từ render đầu khi `audioLoading || detail.hasAudio` (sau `audioError`) để tránh nháy tên file, đồng thời giữ nguyên nhánh fallback khi `!detail.hasAudio` (#732).

### CI/Infra
- `deploy-staging.yml` / `deploy.yml` truyền `OPENAI_API_KEY` (secret), `OPENAI_GRADING_MODEL`, `OPENAI_TRANSCRIBE_MODEL` (vars) vào Worker (#730).

### Fixed
- Khắc phục lỗi lệch organization giữa các endpoint công khai (`/public/leads`, `/public/placement-test/*`) với tài khoản giáo viên allowlist `TEACHER_EMAILS` khi `LEAD_ORG_ID` trỏ vào org QA cũ (`apps/server`, `docs/production-release-runbook.md`): bổ sung `resolveLeadTargetOrg` và `loadPublishedPlacementSnapshot` (`apps/server/src/lib/resolve-lead-org.ts`) giữ nguyên cầu dao fail-closed `503` khi `LEAD_ORG_ID` rỗng, tự động định tuyến lượt ghi `POST /public/leads`, `POST /public/placement-test/submissions`, `speaking-media`, `results/:token` và `notifyNewLead` về org đang hoạt động của thành viên `FINANCE_ROLES` trong `TEACHER_EMAILS` (không lọc `user.email_verified = 1` trong SQL để tương thích `AUTH_ASSUME_EMAIL_VERIFIED="true"` trên staging), fallback đọc đề và audio công khai từ `LEAD_ORG_ID` cho tới khi org giáo viên tự phát hành (cô lập audio `LEAD_ORG_ID` sau khi phát hành), không gộp/lộ lead QA cũ, và đồng bộ cờ `isLeadOrg` trên `GET /api/placement-test` (#742).

## 2026-11-15

### Changed
- Chuyển phần thi **Speaking** của bài kiểm tra đầu vào (`/kiem-tra-dau-vao/`, `apps/profile`) sang cơ chế **tuần tự từng câu (`reading → prep → answer`, 1..N) và chỉ thu âm audio-only** (gỡ bỏ hoàn toàn chế độ `Camera + Micro` & `<video>` trên cả client lẫn server):
  - Trong `grading.js` / `test.js` / `test.css`: ẩn danh sách đề trước khi thi (`#speakingOverviewCard`), yêu cầu quyền `getUserMedia({ audio: true, video: false })` một lần đầu, hệ thống tự đọc từng câu hỏi (ưu tiên file audio tùy chọn nếu giáo viên tải lên, mặc định fallback `window.speechSynthesis` `en-US` `rate = 0.95` kèm timeout giới hạn), đếm ngược chuẩn bị (tối đa 1 lượt `"Nghe lại câu hỏi"`/câu) rồi tự ghi âm micro; `MediaRecorder` `pause()` giữa các câu và `resume()` khi trả lời để ghép thành 1 file âm thanh duy nhất (`<audio id="speakingPlaybackAudio">`), hỗ trợ nút `"■ Kết thúc sớm"`, `"Bỏ qua phần Speaking"`, `"↺ Ghi lại từ đầu"` và không hiển thị `.question-level-pill`.
  - Mở rộng `PlacementSpeakingTask` (`packages/api/src/placement-test-contracts.ts`) với trường tùy chọn `audioId`, phát hành `src` công khai (không làm lộ `audioId`, tương thích ngược snapshot cũ & `extractReferencedAudioIds`), bổ sung `ClipAudioField` tùy chọn + kiểm tra `audioId` thuộc tổ chức ở `POST /api/placement-test/publish` (`apps/web`, `apps/server`), cập nhật `PUT /public/placement-test/submissions/:id/speaking-media` chỉ nhận audio chuẩn (`resolveLibraryAudioMimeType` + magic bytes, chuẩn hóa `.webm` browser và trả `415` cho `video/mp4` / `video/quicktime`), và giữ fallback `<video>` tại `/leads` cho dữ liệu cũ (#727).
- Ẩn toàn bộ phần hiển thị nhãn cấp độ CEFR của câu hỏi, đoạn nghe và nhiệm vụ nói trong lúc thí sinh làm bài kiểm tra đầu vào tại `/kiem-tra-dau-vao/` (`apps/profile`):
  - Gỡ bỏ 4 điểm render `.question-level-pill` (Listening clip, MCQ, Gap-fill, Speaking task) cùng rule CSS `.question-level-pill` trong `test.js` / `test.css`, đồng thời không render `.clip-badges` rỗng khi thiếu `partLabel` để giữ khoảng cách tiêu đề gọn gàng.
  - Bổ sung `stripInlineCefrLabel` trong `grading.js` để tự động lược bỏ nhãn CEFR nằm trong ngoặc trên tiêu đề đoạn nghe/bài đọc (ví dụ `"Đoạn nghe 1 (A2) – ..."` → `"Đoạn nghe 1 – ..."`), trong khi giữ nguyên dữ liệu `level`, khối `"Phân tích theo từng cấp độ câu hỏi"` trên màn Kết quả tạm tính và giao diện soạn đề/chấm bài của giáo viên trên `apps/web` (#726).

### Fixed
- Khắc phục lỗi mất nội dung phần **Reading** (cùng **Writing** và **Speaking** kế tiếp) trên `/kiem-tra-dau-vao/` (`apps/profile`) khi bản ghi `placement_test.published` hoặc draft trên D1 đang lưu cấu trúc legacy `v1` 2 phần (`vocab-grammar` + `listening`):
  - Bổ sung factory dữ liệu mặc định 3 kỹ năng thuần văn bản khớp `apps/web/public/placement-seed/questions.json` (`packages/api/src/placement-test-defaults.ts`: `6` bài đọc Reading / `15` câu, Writing `Email to a friend`, `8` nhiệm vụ Speaking) với cơ chế cấp phát ID duy nhất `<= 64` ký tự (`allocateUniquePlacementId`), tôn trọng trần `PLACEMENT_MAX_QUESTIONS = 100` và không cắt dở bài `cloze` khi thiếu ngân sách câu hỏi.
  - Cập nhật `normalizePublishedPlacementSnapshot` và `upgradeLegacyPlacementContent` (`packages/api/src/placement-test-contracts.ts`) để backfill 3 kỹ năng còn thiếu khi nâng cấp `v1 -> v2` (giữ nguyên `version` trên `published` nhằm bảo toàn đáp án `localStorage` của học viên và giữ nguyên draft `v2` giáo viên đang soạn), giới hạn tối đa `PLACEMENT_MAX_BANDS = 8` + chuẩn hoá `cefr` khi nâng cấp `legacyBands`, bổ sung khôi phục phòng thủ cho snapshot `v2` thiếu nội dung hoặc `minWords`/`maxWords`/`title` bất thường, và hỗ trợ `speakingStatus === "none"` trong `buildPlacementZaloText`.
  - Bổ sung defense-in-depth trên `apps/profile/public/kiem-tra-dau-vao/` (`grading.js` + `test.js`): tách `resolveReadingRenderState`, `resolveWritingPromptState`, `resolveSpeakingStepState`, `resolveSpeakingSubmitDecision`, `resolveSpeakingStatusDisplay`, `countReadingQuestions` và `resolveRestoredAttemptStep` kèm `knownReadingCount` trong `localStorage` để tự chuyển hướng về `"reading"` khi tải lại bản đã backfill mà không chặn học viên chủ động bỏ qua Reading trên đề `v2` bình thường (#724).

## 2026-11-14

### Added
- Bổ sung trang xem chi tiết **Bộ đề tự học** (`/assignments/packs/$packId`) dành cho giáo viên (`org` & `system`), tháo bỏ modal `viewingPack` cũ trên `/assignments/packs` và chuẩn hoá trải nghiệm duyệt đề + giao bài:
  - API & bảo mật (`packages/api/src/contracts.ts`, `apps/server`): thêm contract `StudyPackItemDetailView` và 2 endpoint `GET /api/study-packs/:packId/items/:itemId`, `GET /api/study-packs/:packId/items/:itemId/audio` hỗ trợ đủ 3 nguồn `library_exercise`, `org_prompt`, `library_test_part`, bảo toàn ID item khi `PUT /api/study-packs/:id`, kiểm tra quyền `canReviewGrade` + cô lập tenant `orgId`, proxy stream audio chống SSRF kèm header `Cross-Origin-Resource-Policy: same-site` & `Referrer-Policy: no-referrer` và không làm lộ `audioUrl` thô.
  - Giao diện Teacher Web (`apps/web`): tách `packs/index.tsx` & `packs/$packId.tsx` theo bố cục Master–Detail 2 cột (desktop `lg`) / 2 màn danh sách ↔ chi tiết (mobile/tablet), đồng bộ URL `?skill=&q=&item=&tab=` (`q` debounce ~300ms, giữ chip đếm theo query, xoá `?item=` stale khi lọc/sửa), đăng ký prefix `"/assignments/packs/"` trong `routes-matcher.ts` và breadcrumb trong `AppShell`; tích hợp 2 tab `"Đề & Đáp án"` (bài đọc, audio `blob:` tự revoke khi đổi bài/abort, transcript, `PinOverlay`, ghi chú `RichTextBody`, đáp án đúng & giải thích) và `"Làm thử"` (`PreviewQuizSimulation` cho cả 4 kỹ năng tự chấm kèm `answerSet`), tách `AssignPackToClassModal` (`DatePickerInput`/`TimeInput24h`, cảnh báo xung đột lịch đang chạy, xem trước ngày nghỉ) & `StudyPackEditorModal` dùng chung, xác nhận xoá kèm xử lý `409`, và gắn link từ bảng bộ đề đã gán trong chi tiết lớp (`/classes/$classId`) sang `/assignments/packs/$packId` (#720).
- Đồng bộ toàn diện hệ thống kiểm tra đầu vào Communication English 5 kỹ năng từ bản gốc sang **Teacher OS** kết hợp giọng đọc **Kokoro TTS** (`af_heart` nữ / `am_michael` nam): thay thế bộ đề seed (`apps/web/public/placement-seed/questions.json`, 6 MP3 `clip-la.mp3`–`clip-lf.mp3`), nâng cấp schema `placement_test_submission` (migration `0070`), màn soạn đề 5 phần (`/placement-test`) kèm tương thích ngược draft & published snapshot v1 cũ, trang thi học viên `/kiem-tra-dau-vao/` chấm tự động 3 phần (hiển thị **Tạm tính**, giới hạn nghe lại, Writing đếm từ, Speaking `MediaRecorder` upload R2 một lần kèm bảo vệ lead đã chấm `status = "graded"`), và màn chấm rubric Writing (`0–15`) + Speaking (`0–20`, quy tắc hạ 1 bậc khi lệch >= 2 bậc) đồng bộ ngược `/leads` & mẫu tin nhắn Zalo (#721).
- Cho phép giáo viên tạm dừng và mở lại lớp học hai chiều (`"active"` ↔ `"paused"`) mà vẫn giữ nguyên toàn bộ buổi học (`lesson`, `class_session`) và lịch sử điểm danh qua `POST /api/classes/:id/status` (`classStatusUpdateSchema`, kiểm tra quyền `canManageClassStatus` từ chối vai trò `ta` với `403`, kích hoạt `backfillStuckEnrollments` khi mở lại lớp):
  - Khóa nguyên tử các thao tác điểm danh, check-in, hoàn thành buổi học, thêm buổi mới (`POST /api/classes/:id/sessions`), áp dụng kỳ nghỉ cho lớp (`POST /api/holidays` với `scope: "classes"`), tạo/kích hoạt tuyển sinh mới (`POST /api/students`, `POST /api/classes/:id/enroll`, `POST /api/enrollments/:id/accept`, `POST /api/student/enrollments/:id/accept`) và gửi lại lời mời học viên (`POST /api/students/:id/resend-invite` kèm rollback `lastInviteEmailAt` khi xảy ra race) bằng HTTP `409 CLASS_PAUSED`. Giữ mở thao tác sửa/hủy/xóa buổi học, sửa thông tin lớp, ghi chú, học phí, nhập/đồng bộ giáo trình (trì hoãn backfill tới lúc mở lại lớp), giao bài tập và gán bộ đề tự học cho học viên đang học, đồng thời không phát thông báo nhắc lịch/tuyển sinh khi lớp đang `paused`.
  - Ẩn các buổi sắp tới của lớp `paused` khỏi `/schedule`, cảnh báo trùng lịch, dashboard, nhắc việc điểm danh (`dashboard-reminders`), điểm danh hôm nay/tương lai và `/api/student/schedule`; riêng các bucket điểm danh lịch sử theo ngày đã có dữ liệu (`completed` / `absent`) vẫn hiển thị ở chế độ chỉ đọc (`classPaused: true`, loại khỏi `counts.pending`).
  - Cập nhật đồng bộ Teacher Web (`ClassStatusModal`, lọc URL `/classes?filter=paused`, badge trung tính `muted` / `"Đang hoạt động"`, khóa điều khiển điểm danh lịch sử read-only, vô hiệu hóa kích hoạt/gửi lại lời mời và ẩn lớp `paused` khỏi `AddStudentModal`) và Student Portal (badge `"Tạm dừng"`, banner thông báo, ẩn `"Buổi tới"` / `"Vào Zoom"`, nhãn `"Tạm hoãn"` cho buổi chưa học và khóa nút `"Tham gia lớp"`) (#694).

### Changed
- Redesign luồng giao bài tập trong chi tiết lớp (`/classes/$classId`) từ form inline toàn màn hình sang Modal 2 cột chuẩn Design v2 (`AssignClassPromptModal`), giữ nguyên ngữ cảnh bảng `Buổi học & bài giao` / `Bài đã giao lớp này`, gỡ nút mở dư thừa ở `PageHead` và nhãn `"Giao thêm đề"` (`+ Giao bài tập` khi đã có bài, `Giao bài tập` khi trống), bổ sung đủ 4 cơ chế Huỷ/Đóng (`Huỷ`, nút `✕`, `Escape` không đóng nhầm khi popover lịch `DatePickerInput` đang mở, click backdrop kèm bảo vệ popover/drag), tìm kiếm + lọc kỹ năng `ChipFilter` có số đếm `aria-hidden`, xem trước đề thu gọn chuẩn `#286`, đếm `(X/Y)` giới hạn 100 học viên, bỏ lộ SĐT và đóng Modal + `toast.success` + tự mở bài mới giao ở đầu danh sách (kèm cơ chế chờ snapshot `notifyManager` theo `assignedId`/`baselineIds`) (#717).
- Tự động đưa học viên mới đăng ký (qua Google OAuth, Email OTP hoặc liên kết xác thực Email + Mật khẩu khi `emailVerified === true`) vào tổ chức hoạt động duy nhất ngay tại auth hook (`@teacher-os/auth/student-provisioning` + fallback đồng bộ tại `apps/server`) theo chiến lược chọn org 3 tầng (`TEACHER_EMAILS` → membership quản trị `owner`/`teacher`/`admin` → org tạo sớm nhất), loại trừ `demo-student:%`, bảo toàn hồ sơ đã được giáo viên tạo sẵn qua "Thêm học viên" và tự chuyển lời mời `student_invitation` `pending` → `accepted` đúng phạm vi `orgId`; đồng thời gỡ nút "Mời học viên", tab "Lời mời đang chờ", badge "Chờ xác nhận", nút gửi lại lời mời cấp tổ chức trên `apps/web` (`/students`, `/students/$studentId`, `AddStudentModal`), gỡ phần lời mời tổ chức trong `NotificationBell` và cập nhật thông báo `NOT_LINKED` trên `apps/student` trong khi vẫn giữ nguyên luồng ghi danh theo lớp (#716).
- Tinh chỉnh lại việc áp dụng bảng màu của hệ thống **Cô Mỹ Lessons (`CoMyLessons`)** trên nguyên bản giao diện trước PR `#711` của cả 3 bề mặt `apps/profile` (`/` tại `public/index.html`, `/kiem-tra-dau-vao/` tại `test.css`/`index.html`, và `/noi-bo/index.html`): giữ nguyên toàn bộ bố cục, cặp font gốc (`Cormorant Garamond` + `Plus Jakarta Sans`), header/monogram `"M"`, footer, emoji/icon, `box-shadow` và logic `test.js` gốc; gỡ 4 ảnh mascot PNG và chỉ thay thế bảng màu sang 21 token của `CoMyLessons` (`--page: #ffffff`, `--paper: #fbfaf7`, `--butter: #fffaef`, `--slate: #e9ebf1`, `--ink: #1b2a3a`, `--ink-raised: #2a3a48`, `--muted: #57616b`, `--teal: #0d7c6b`, `--rust: #a8570f`, `--blue: #205fae`, `--amber: #f5a73b`, `--mint: #e3f1ee`, `--cream: #fdf1db`, `--sky: #e5edf9`), đảm bảo 100% hex/RGB và tương phản `:focus-visible`/nền tối (`#709`).

### Fixed
- Sửa lỗi sai tên giảng viên từ `"Đỗ Thị Thục Mỹ"` thành `"Đỗ Thục Mỹ"` (và `"Cô Đỗ Thục Mỹ"`) trên bộ tài liệu PDF công khai của `apps/profile` (`msmy.io.vn`): cập nhật metadata `/Title`, tag `/Alt` và các text stream + tọa độ `Td`/`Tm` trong `02-Ho-So-Giang-Vien-Co-Thuc-My-VN.pdf` (Trang 1, Trang 6) và `04-Bang-Gioi-Thieu-Fanpage-The-English-Corner.pdf` (Trang 1), render lại 2 thumbnail `700x470` (`thumbs/02-...jpg`, `thumbs/04-...jpg`), đồng thời bổ sung TDD regression test zero-dependency trong `apps/profile/tests/index.test.mjs` quét đủ 5 PDF và 5 thumbnail (#710).
- Sửa lỗi popup lightbox `#imgModal` trên `apps/profile` (`msmy.io.vn`) cắt ảnh chứng chỉ còn khe ~32px trên iOS Safari/WebKit: chuyển `dialog.modal-dialog[open]` sang `display: block` với `.modal-header` sticky bo góc trên, di chuyển `overflow-y: auto` lên `<dialog>`, đồng bộ kích thước ảnh từ thumbnail và reset `width`/`height` khi đóng, kiểm tra tọa độ `getBoundingClientRect()` khi click backdrop để không đóng nhầm từ thanh cuộn, đồng thời bổ sung contract test (`apps/profile/tests/index.test.mjs`) và E2E regression (`apps/e2e/specs/profile-lightbox.spec.ts`) (#706).

## 2026-11-13

### Added
- Bổ sung bộ đề Self-Study hệ thống 69 ngày **Course Foun/GT1** (`syspack-foun-gt1-discipline`, 69 bài `B1`–`B69` ở trình độ `IELTS Foundation`, band `5.0`) kèm hỗ trợ đầy đủ kỹ năng **Listening**: cột `study_pack.level` và `audio_url` qua migration `0069_study_pack_level_listening.sql`, seed idempotent cho môi trường staging (`seed-study-packs.ts` trên `deploy-staging.yml`), lọc và hiển thị badge `level` trên Web (`/assignments/packs`), Admin và danh sách giao bộ đề của lớp, streaming proxy audio có giới hạn dung lượng và chống SSRF (`streamStudyPackAudio` với `redirect: "manual"` + allowlist `listenaminute.com` / `lingua.com`), đồng thời ẩn `transcript` cho tới khi học viên nộp bài (#702).
- Cho phép giáo viên đồng bộ lại giáo trình của lớp từ syllabus template đã cập nhật ngay tại `/classes/$classId` (tab **"Giáo trình"** và popup **"Quản lý buổi của lớp"**) qua `POST /api/classes/:id/curriculum/sync`: cập nhật tại chỗ cây module, bài học và liên kết kho tài liệu (`syllabus_lesson_material`), bảo toàn trạng thái tiến độ bài học theo thứ tự `1..N`, giữ nguyên `sessionsTotal` cho lớp đã có buổi học thực tế, và hỗ trợ chọn template khác khi template gốc đã bị xóa (#700).
- Hiển thị mốc thứ tự và ngày giờ thực tế của buổi học (`Buổi N · <Thứ, dd/MM> · <HH:mm–HH:mm>`) ngay trên từng dòng bài học trong popup **"Quản lý buổi của lớp"** (`ClassSessionsManageModal`), đồng bộ nguồn buổi học qua helper dùng chung `resolveClassSessions` với `ClassSessionsSection` (tự cập nhật khi đổi thứ tự bài/module, phản ánh buổi dời ngày/giờ, bỏ qua buổi `holiday` `index = 0` sang buổi bù, gắn hậu tố `· Đã hủy` và fallback `Buổi N · Chưa có lịch` khi vượt số buổi lịch lớp hoặc lịch legacy không suy được ngày) (#697).
- Cho phép chỉnh sửa thông tin lớp học ngay trên trang chi tiết lớp `/classes/$classId` qua nút `"Chỉnh sửa"` và modal `EditClassModal`, hỗ trợ API `PATCH /api/classes/:id` (org-scoped, validate `classUpdateSchema`, khóa kỹ năng/số buổi theo giáo trình hoặc chế độ thủ công, khóa nguyên tử lịch học `409 CLASS_SCHEDULE_LOCKED` khi lớp đã có buổi học thực tế kèm race guard ở `activateEnrollment`, và cảnh báo trùng lịch realtime loại trừ chính lớp đang sửa qua `excludeClassId`) (#693).
- Bổ sung nút "Tải file mẫu" (`syllabus-template.csv` chuẩn v4, UTF-8 BOM) ngay cạnh nút "Nhập từ Excel/CSV" trên trang chi tiết giáo trình `/syllabus/$syllabusId`, dùng chung helper `downloadSyllabusSampleCsv()` với modal Tạo syllabus mới (#688).

### Changed
- Gỡ nút "+ Thêm buổi" bị lặp trên thanh tiêu đề thẻ Sessions khi lớp chưa có buổi học (0 buổi) và bổ sung nút "Nhập buổi từ syllabus" ngay trong khung empty state để mở trực tiếp hộp thoại gắn giáo trình từ template (#691).
- Chuyển đổi file mẫu và luồng nhập giáo trình từ CSV sang chỉ dùng Excel `.xlsx` (`syllabus-template.xlsx` gồm 2 sheet `Syllabus` và `Hướng dẫn`, định dạng Text `@`, ghim hàng tiêu đề, dropdown cột `Loại`), đổi nhãn UI sang `"Nhập từ Excel"` / `"Nhập nhanh từ Excel (tùy chọn)"`, từ chối `.csv`/`.xls` và gỡ `papaparse` khỏi `apps/web` (#690).

### CI/Infra
- Tự động tổng hợp danh sách commit vừa phát hành và gửi thông báo dạng Discord Embed (`Beta Release` màu vàng cho `develop`, `Official Release` màu xanh lá cho `main`) ở cuối job `deploy` của `deploy-staging.yml` và `deploy.yml` sau khi toàn bộ smoke checks pass qua `scripts/notify-discord-changelog.mjs`, sử dụng secret `DISCORD_WEBHOOK_URL` (hỗ trợ `--dry-run` / `--strict`, tự cắt trần 4.096 ký tự, retry `429`/`5xx`, che URL/token khỏi log và fail-open nếu thiếu secret hoặc Discord gián đoạn tạm thời) (#686).

### Fixed
- Bổ sung nốt bản vá giải phóng stream cho `storeUpload` trong `apps/server/src/routes/materials.ts`: dùng `await peeked.abort(...)` thay cho `peeked.stream.cancel()` khi stream đã bị `pipeThrough` khoá trong `store.put` (tránh nuốt `TypeError` và rò rỉ reader gốc khi upload lỗi), kèm unit test hồi quy trong `apps/server/src/routes/materials.test.ts` (#681).
- Sửa E2E `apps/e2e/specs/media-upload-magic-bytes.spec.ts` thực hiện đăng nhập `POST /api/auth/sign-in/email` với tài khoản admin sau `ensureAdminAccount` để giữ cookie session khi chạy nối tiếp sau `admin-auth.spec.ts` trong full suite.

### Docs
- Hoàn thiện bộ reverse-SRS cho 31/31 tính năng dưới `docs/_reverse/`, tài liệu đặc tả & mô hình tier-1/tier-2 cho `docs/auth-signin/`, và bỏ qua cache `docs/_shared/kg` trong git/biome.

## 2026-11-11

### Fixed
- Mở rộng xác thực upload theo đuôi file và chữ ký magic-byte 64 byte đầu luồng sang 5 bề mặt còn lại (#681): **Speaking** (`PUT /api/student/attempts/:attemptId/media` + chuẩn hoá `resolveQuizMediaType`/`matchesQuizMediaMagic` cho đủ 12 MIME, chặn `("payload.html","audio/mpeg")` và polyglot `ID3<html>`/`<!--ftyp-->`/`<!--mdat-->`), **Library audio** (`PUT /api/admin/library/tests/:id/parts/:part/audio`), **Placement audio** (`PUT /api/placement-test/audio`), **Vocab audio** (`PUT /api/kernel/vocab/words/:wordId/audio` — bắt buộc `X-File-Name`, chuẩn hoá `audio/mp3`, CAS theo key cũ không rò rỉ object), và **AI Exam Import** (`POST /api/exam-imports` kiểm `materialExtensionMatches` trước khi đọc body + `inspectExamFile` kiểm chữ ký PNG/JPEG/PDF fail-closed, đọc stream giới hạn `declaredSize` chống OOM); đồng bộ 3 uploader client (`audio-uploader`, `clip-audio-field`, `vocab-deck-editor` gửi `X-File-Name`), đọc `peekStream` pull-based qua `peeked.abort()` giải phóng khoá reader an toàn sau `pipeThrough`, và bổ sung E2E âm `media-upload-magic-bytes.spec.ts` trên cả 5 route (#681).
- Kiểm thực upload tài liệu theo đuôi file và chữ ký magic-byte đầu luồng trước khi ghi kho (#676): `storeUpload` trên cả `PUT /api/materials/files` lẫn `PUT /api/classes/:classId/sessions/:date/materials/files` đối chiếu tên file đã chuẩn hoá qua `sanitizeMediaFileName` (chặn dotfile bắt đầu bằng `.`) với `MATERIAL_EXTENSION_TYPES`, đọc sớm tối đa 64 byte đầu bằng `peekStream` pull-based (không đệm toàn bộ body vào RAM, tách cờ `cancelled` và chặn Slowloris/chunk rỗng) để kiểm chữ ký header nhị phân chống polyglot HTML/UTF-16LE BOM trước `store.put` (xác thực tiền tố 64 byte, không parse toàn bộ cấu trúc file bên trong); `resolveMaterialMimeType` ở client đồng bộ chỉ fallback tự do khi `File.type` rỗng hoặc `application/octet-stream` kèm bảng alias OS/trình duyệt hợp lệ.
- Đồng bộ vòng đời chế độ lớp `manual ↔ auto` giữa Server và Web khi nhập hoặc gỡ giáo trình lớp (#670): `POST /api/classes/:id/curriculum/import` chặn `409` (`reason: "has-manual-sessions"`) khi lớp đã có `class_session` (kèm khóa race song phương với `POST`/`DELETE /classes/:id/sessions`), chặn `422` cho template `0` bài trên lớp `manual` hoặc `> 52` bài, chuyển nguyên tử lớp sang `schedulingMode = "auto"` kèm `sessionsTotal` theo số bài và sinh bù lịch học (áp đầy đủ nghỉ lễ) + `session_package.total` cho học viên `active` chưa có `lesson` (hỗ trợ tự hồi phục idempotent); `POST /api/classes/:id/curriculum/remove` trả lớp `0 lesson` về `manual`/`0` buổi kèm reset `session_package.total = 0`; Web đồng bộ `isManual` và `splitSyllabi` trên chi tiết lớp + `/schedule`, ẩn nút thêm buổi bất hợp lệ khi lớp `auto` đã có `lesson` vừa gỡ giáo trình, ánh xạ thông báo lỗi tiếng Việt theo mã `code` trong `ImportSyllabusModal`, và xóa nhánh dead code `!sy` / `onOpenCurriculum` khỏi `ClassSessionsManageModal`.
- Chặn nguyên tử race chu trình & vượt trần 5 cấp của thư mục tài liệu bằng SQL `WITH RECURSIVE` trực tiếp trong `POST`/`PATCH /api/materials/folders`, cập nhật từng phần `name`/`parentId` khi `PATCH` để đua đổi tên và di chuyển không ghi đè nhau, đồng thời phục hồi hiển thị an toàn các thành phần chu trình từ gốc chu trình ở `flattenFolderTree` và đồng bộ `effectiveParentId` trong `FolderDialog` (#646).
- Tách riêng `canReadMaterials`/`canWriteMaterials` trong `@teacher-os/auth/role` khỏi quyền chấm bài (`canReviewGrade`/`canPublishGrade`) và ẩn toàn bộ nút/hộp thoại ghi tài liệu cho vai trò trợ giảng (`ta`) trên `/materials`, `SessionMaterialsModal`, và `MaterialPicker` (#646).
- Nút «Phát» / «Mở» của tài liệu audio/video phát được lại trực tiếp trong tab mới (#647): phản hồi file media `inline` giờ dùng CSP riêng cho phép `media-src 'self'` + `sandbox allow-same-origin` (không `allow-scripts`) sau khi chuẩn hoá MIME qua `normalizeMediaType` + allowlist `MATERIAL_MIME`, ép `application/octet-stream` khi MIME hỏng, và kèm `Cross-Origin-Opener-Policy: same-origin` + `Referrer-Policy: no-referrer`.
- Server test suite không còn đỏ ảo khi chạy trong thư mục chứa ký tự tiếng Việt / non-ASCII (#656): chuyển toàn bộ `91` vị trí lấy đường dẫn hệ điều hành bằng `new URL(..., import.meta.url).pathname` ở `88` file `.test.ts` của `apps/server` sang `fileURLToPath` từ `node:url` (giữ nguyên `.href` cho dynamic ESM `import()` và HTTP URL `.pathname`), đồng thời bổ sung bài test canh cổng AST + runtime `apps/server/src/non-ascii-path-guard.test.ts`.

### Changed
- Chuyển `createStudentGuard` sang fail-closed (`403 STUDENT_ORG_MISMATCH`) khi `x-student-org-id` hoặc `?org=` không khớp hồ sơ học viên của phiên đăng nhập, giới hạn `?org=` chỉ cho `GET`/`HEAD`, và đồng bộ thứ tự mặc định với `GET /api/student/orgs`; Student Portal tự phục hồi mượt mà `localStorage.active_student_org_id` cũ trên mọi truy vấn `GET` song song, cô lập theo `userId` giữa các phiên đăng nhập mà không bao giờ tự retry thao tác ghi sang tổ chức khác, đồng thời khoá allowlist MIME + `COOP: same-origin` + `CORP: same-site` + `Referrer-Policy: no-referrer` cho `mediaObjectResponse` (#675).
- Trần dung lượng upload audio/video của tài liệu hạ từ 100 MiB xuống 95 MB (`95 MiB`) để nằm dưới giới hạn request body 100 MB của Cloudflare Free/Pro edge — client chặn ngay trước khi gặp trang 413 HTML thiếu CORS (#647); bổ sung E2E `material-upload-student.spec.ts` phủ upload `PUT` raw body + preflight CORS + tên file Unicode và học viên đa-org mở/phát/tải tài liệu buổi học qua `?org=`.

### CI/Infra
- `design:compare` loại bỏ phụ thuộc Vite dev ở bước xác thực email và khởi tạo bài làm học viên trong `design-seed.ts` (#652): đóng nguyên tử `studentPage` sau `sign-up/email`, xác thực qua `studentCtx.request.get(verifyUrl, { maxRedirects: 0 })` kèm kiểm tra `302`/`Location`/cookie và `GET /api/auth/get-session` (`emailVerified === true`), chuyển khởi tạo 4 attempt sang `studentCtx.request.post(.../quiz/start)`; bổ sung helper thuần `apps/e2e/src/design-seed-nav.ts` (`withNavRetry`, `clampTimeoutMs`, `redactCapabilityUrl`, `assertVerifiedEmailRedirect`) với trần `SEED_DEADLINE` 390s, che capability token không gắn `Error.cause`, và ép quyền `0o700`/`0o600` cho `.state`.
- `design:compare` sửa lỗi deterministic ảnh design-side màn `pay` bị pixel check đánh giá trắng/rỗng ở `desktop-light` và `tablet-light` (#653): đổi `pay.design.hash` trong `scripts/design-compare/screens.json` từ `#/pay/p7Hq2x` (hóa đơn đã trả đủ làm card trắng chỉ chiếm <1% pixel trên nền sáng) sang `#/pay/zz3Kpr` (`TOS9B4C7` còn dư nợ có mã QR, đồng bộ với `t-invoice` và `seed.payToken`), cập nhật bảng ánh xạ gốc cùng 6 ảnh đối chiếu `screenshots/pay/*.png` mà giữ nguyên độ chặt của `inspectPngBuffer`.

## 2026-11-10

### Added
- Tooling audit + dọn một lần cho `lesson_material` mồ côi từ activation/attach trước fix #659/#662 (#663): script `packages/db/scripts/audit-663-orphan-materials.ts` chạy được trên libsql local (`--file`) lẫn Cloudflare D1 thật (`--d1 --d1-stage staging|prod`, resolve database fail-closed, phân loại status-aware `manual_total`/`cleanup_eligible` kèm breakdown); cleanup `--apply` ngoài workflow (confirm-gate + dump backup, plan single-use chống replay); workflow `audit-663.yml` workflow_dispatch read-only chạy audit D1 thật qua GitHub Environment, serialize với deploy, có test gate cơ học trong `scripts/ci-workflow.test.mjs`. Log CI chỉ in số tổng hợp (repo public).
- Lớp manual: badge warn «Nghỉ lễ — Đã dời lịch» trên bucket 0 lesson tại ngày gốc đã bị dời lịch lễ (#665) — tab Buổi học của lớp manual giờ nhận diện được buổi đã dời sang ngày bù ngay cả khi chưa có học viên (không có lesson row nào được đánh `holiday`), thay vì hiển thị «Sắp tới» như buổi dạy thật. Bucket có lesson `holiday` giữ nguyên badge cũ, lớp auto giữ «Dự kiến». Dữ liệu lấy từ `holidayShifts` có sẵn trong kernel snapshot, không thêm API mới.

### Fixed
- Tài liệu buổi học của lớp manual chưa có học viên không còn 404 (#658): buổi chỉ có dòng `class_session` được coi là buổi thật khi xem/gắn/upload tài liệu; dời buổi kéo `lesson_material` theo thay vì làm tài liệu "biến mất".
- Holiday shift dời `lesson_material` từ buổi gốc sang buổi bù và dời ngược khi xóa kỳ nghỉ (#645); gắn/upload/gỡ tài liệu vào buổi toàn-holiday trả 409 `SESSION_HOLIDAY`, web ẩn nút "Tài liệu" trên buổi nghỉ.
- Kích hoạt học viên vào lớp manual có holiday shift kéo `lesson_material` theo ngày bù, cả khi tạo lại lesson sau xóa enrollment; chặn gắn tài liệu vào ngày gốc đã bị dời (#659, #662).

## 2026-11-09

### Added
- Ngân hàng tài liệu chung theo org (#644): thư mục lồng nhau, file / link ngoài / audio-video, trang `/materials` cho giáo viên; gắn tài liệu vào từng buổi học (chọn từ ngân hàng hoặc upload), học viên xem chỉ đọc trong tab Hành trình học. Migration `0066_class_materials`, bucket R2 private `materials` (binding `MATERIALS`; thiếu binding thì route file trả 503 `MATERIALS_DISABLED`). Giới hạn 25 MB tài liệu, 100 MB audio/video.
- Lớp chưa có giáo trình (#649): ẩn 12 buổi chiếu trước rỗng, thêm empty state và modal «Thêm buổi học» thủ công (prefill ngày/giờ theo lịch tuần), xóa buổi chưa điểm danh. Bảng `class_session` (migration `0067`) là nguồn buổi cấp lớp, tự sinh `lesson` cho học viên active và khi kích hoạt học viên mới.
- Chọn tài liệu (ngân hàng hoặc upload) ngay khi tạo buổi manual và bài trong giáo trình (#655); tài liệu của bài giáo trình hiện ở buổi thật tương ứng của lớp (mục "Từ giáo trình", chỉ đọc). Bảng `syllabus_lesson_material` (migration `0068`), tối đa 20 tài liệu mỗi buổi.

### CI/Infra
- `design:compare` sửa locator đăng nhập học viên khớp 2 nút (#654).

## 2026-11-08

### Added
- Điểm đầu vào nhập tự do cho học viên (#641): giáo viên nhập ở modal thêm học viên / ghi danh, học viên khai ở bước trình độ của onboarding, hiển thị ở hồ sơ. Cột `student.entry_score` (migration `0065`).

### CI/Infra
- Staging tự deploy khi push/merge vào `develop` thay vì nhánh `staging`: `deploy-staging.yml` trigger `push.branches: [develop]`, bỏ bước `git push origin develop:staging`; nhánh `staging` không còn kích hoạt deploy.

## 2026-11-05

### Fixed
- Khóa thay đổi part của test đã có bài làm (#633): `PUT /api/assignments/tests/:id/parts` trả 409 `TEST_PARTS_LOCKED` kèm `code` khi thêm/gỡ/đổi part của test đã có `quiz_attempt` (gắn `testId`, cùng org); gửi lại danh sách part giống hệt vẫn thành công 200 (idempotent) và giữ nguyên ID trong DB. Hằng mã lỗi chung `ASSIGNMENT_TEST_ERROR_CODES` trong `@teacher-os/api/contracts`.
- Web hiển thị thông báo riêng cho mã lỗi `TEST_PARTS_LOCKED` trong `useKernelFormSubmit` và hoàn nguyên (rollback) slot trên `TestBuilderShell` khi bị máy chủ từ chối (#633).
- Nâng Alchemy lên `2.0.0-beta.85` và `effect` lên `4.1.2` để deploy đọc được Cloudflare state store v8 (trước đó `beta.72` fail với `expected v7, observed v8`). `deploy-staging.yml` có thêm input `dry_run` để xem kế hoạch Alchemy mà không áp dụng. Deploy dùng thư mục migration phẳng để Alchemy chấp nhận và không chạy lại migration đã áp dụng; compatibility date của 6 Worker được ghim ở `2026-03-17`. Lần deploy đầu đổi cấu trúc bảng `d1_migrations` một chiều, xem `docs/production-release-runbook.md`.
- Khóa nội dung đề đã có bài làm (#630): `PATCH /api/assignments/prompts/:id` trả 409 `PROMPT_CONTENT_LOCKED` kèm `code` khi đổi trường nội dung của đề đã có `quiz_attempt` (bài giao lớp hoặc luyện tập theo test, cùng org); `title`/`band`/`source`/`status` vẫn sửa được, `WRITING_SECTION_LOCKED` giữ nguyên ưu tiên cho phần Writing; lưu lại không đổi nội dung (kèm whitespace) vẫn thành công và không ghi đè bản normalized của `questions`/`optionBank`. Hằng mã lỗi chung `ASSIGNMENT_PROMPT_ERROR_CODES` trong `@teacher-os/api/contracts`.
- Web hiện thông báo riêng cho hai mã lỗi khóa ở cả composer lẫn test builder (#630): ánh xạ theo `HttpError.code` trong hook dùng chung `useKernelFormSubmit` — `PROMPT_CONTENT_LOCKED` hướng dẫn tạo đề mới, `WRITING_SECTION_LOCKED` hướng dẫn trả phần Writing về như cũ; lỗi khác giữ thông báo chung.
- Đối soát edit mode trung thực (#630): "Đã cập nhật" chỉ hiện khi snapshot mới từ server khớp payload đã submit (so trim + JSON canonical); không khớp thì giữ form và báo lưu lại. Cả composer và test builder bỏ trường nội dung không đổi khỏi payload PATCH (baseline lúc mở form) để lưu lại đề cũ không bị khóa nhầm do chuẩn hóa `\n`→`<br>`, `type ?? genre`, drop `explanation` rỗng.
- Sửa lỗi chính tả nhãn nút `#studentPortalLink` trên header của `apps/profile` (`apps/profile/public/index.html`) từ "Gốc học viên" thành "Góc học viên" (#624).
- Khắc phục lỗi bảng danh sách lớp hiển thị "Band —" với học viên chưa có mục tiêu (#625): trích xuất helper nội bộ normalizeTargetBand và export formatTargetBand trong format-student-target.ts để chuẩn hóa hiển thị cột Band mục tiêu trên ClassRosterTab, hiển thị "—" trần khi học viên mang sentinel "—" từ DB snapshot hoặc chuỗi rỗng; đồng bộ xử lý loại bỏ tiền tố "Band " trùng lặp cho formatStudentTarget trên kicker trang chi tiết học viên; kèm bộ kiểm thử TDD đơn vị và component.
- Thống nhất định nghĩa đang chờ và đang học tại trang Học viên (#616): loại bỏ học viên có email chưa liên kết cổng (`portalLinked === false`) khỏi số "học viên đang học" ở kicker đầu trang, gộp họ vào tab "Lời mời đang chờ" với badge "Chờ xác nhận" và nút "Gửi lại lời mời" (hoạt động song song với lời mời tổ chức trong bảng `student_invitation`), cập nhật nhãn tab "Lời mời đang chờ (N)" theo tổng số sau khi deduplicate email; bảo toàn ranh giới hồ sơ đầy đủ trên tab "Học viên".
- Tự động cập nhật điểm khi giáo viên chấm xong (#618): cấu hình dynamic cache options cho attempt detail và attempt summary queries (`staleTime: 15_000` khi chờ chấm, `60_000` khi đã có điểm; `refetchOnWindowFocus: "always"` khi chờ chấm, `false` khi đã có điểm; `refetchInterval: 15_000` có giới hạn 10 phút khi tab foreground chờ chấm, `false` khi đã có điểm); thêm helper thuần `isAttemptAwaitingGrade` nhận diện chính xác bài nộp cần chấm điểm tay (Writing, Speaking, Hybrid, kể cả bài tự luyện) và loại trừ bài trắc nghiệm tự động tính điểm; đồng bộ nhãn chờ chấm trên màn hình kết quả.

### Changed
- Đổi tên thương hiệu hiển thị thành Cô Mỹ Dạy Tiếng Anh (#611): cập nhật toàn bộ tên hiển thị từ "Teacher OS" / "TeacherOS" thành "Cô Mỹ Dạy Tiếng Anh" ở UI (web, admin, student), email templates & subjects (`packages/auth`), server notifications (`apps/server`), landing page (`apps/landing`) và smoke check deploy (`deploy.yml`, `deploy-staging.yml`); giữ nguyên toàn bộ định danh hạ tầng (`@teacher-os/*`, domain `teacheros.io.vn`, Cloudflare Worker bindings, D1 schemas, cookie prefixes).

### CI/Infra
- Cập nhật bộ e2e theo hành vi mới của cổng học viên và form tạo bài tập: bấm tab "Mật khẩu" trước khi đăng nhập bằng mật khẩu (#578), chọn dạng đề Writing trước khi lưu sẵn sàng giao (#577), kiểm tra cảnh báo thiếu trường thay vì nút lưu bị khóa (#581), cập nhật CTA landing mới (#600); thêm helper dùng chung `selectWritingTask2` và `expectReadySaveBlocked`. Full e2e: 259 passed, 0 failed, 1 skipped (OAuth Google).
- Bổ sung công cụ di chuyển và kiểm tra an toàn state store Cloudflare (#634): thêm module `packages/infra/src/state-copy.ts` và CLI `scripts/state-copy.ts` hỗ trợ 3 chế độ `count`, `copy`, `verify` (chỉ đọc nguồn, chỉ chọn lọc stack `teacher-os`, copy output, xác thực hash SHA-256 không log secret, không bao giờ xóa); thêm workflow `.github/workflows/state-migrate.yml` chạy thủ công `workflow_dispatch` với concurrency group serialize với deploy; bổ sung input `dry_run` cho `deploy.yml` (deploy production) để xem trước kế hoạch deploy mà không áp dụng; cập nhật runbook.
## 2026-11-04

### Added
- Rút gọn landing page msmy.io.vn thành 8 khối với 1 CTA chính (#600): tái cấu trúc `apps/profile/public/index.html` từ hồ sơ tư vấn viên thành landing 8 khối đọc nhanh (Hero, Thanh tin cậy, Bạn đang ở đâu, Ba khóa học, Học viên nói gì, Vì sao khác biệt, Quy trình 4 bước, Cô Mỹ là ai, Form đăng ký + Hỏi đáp); Hero có 1 CTA chính dẫn tới `kiem-tra-dau-vao/` và 1 link phụ nhắn Zalo; Form tư vấn thu gọn còn 3 ô (Họ tên, Số Zalo, Khóa quan tâm + honeypot), hiển thị màn hình thành công `#leadSuccessBox` và dự phòng copy Zalo `#generatedMsgBox` khi API lỗi; bổ sung thanh dính `mobile-sticky-cta` trên điện thoại tự ẩn khi form vào viewport; tự động map mã khóa cũ từ bài kiểm tra đầu vào sang khóa mới tương ứng (`foundation-core`, `ielts-practical`, `workplace-interview`); chuyển kịch bản tư vấn sang trang nội bộ noindex tại `apps/profile/public/noi-bo/index.html` (zero public link, clipboard fallback); chuyển bảng CEFR sang màn kết quả bài test tại `apps/profile/public/kiem-tra-dau-vao/`; bổ sung 3 mã khóa mới vào `LEAD_COURSES`, `LEAD_COURSE_LABELS`, `LEAD_COURSE_GROUPS` (`packages/api/src/lead-contracts.ts`) và `PLACEMENT_COURSE_GROUPS` (`lead-gate.js`), bảo vệ tương thích drift test và 12 mã khóa cũ; chặn release prod khi chưa xác nhận chính thức số liệu học phí.
- Hiển thị hạn nộp trên header trang làm bài thi của học viên (#587): mở rộng `studentQuizDetailSchema` trong `@teacher-os/api` và endpoint `GET /api/student/assignments/:assignmentId/quiz` ở server để trả trường `dueAt` (ISO string/null) song song với `due` (`YYYY-MM-DD`); helper `formatQuizDueText` trên client chuẩn hóa deadline thành định dạng Việt Nam (`"Hạn: HH:mm dd/mm"` nếu có giờ, hoặc `"Hạn: dd/mm"` nếu chỉ có ngày); `QuizRuntimeHeader` nhận prop `dueText` và hiển thị dưới tiêu đề bài tập bằng typography `tabular-nums text-muted-foreground`, co giãn an toàn trên mobile 375px/320px (`whitespace-nowrap shrink-0`); tự động ẩn hoàn toàn với bài tự luyện (`due: ""` / `dueAt: null`) và bài không đặt hạn; kèm bộ kiểm thử TDD ở contract, server route, helper và component view.
- Thêm trang lịch học riêng ở cổng học viên (#584): thêm trang lịch học (`/schedule`) gộp các buổi của mọi lớp học viên đang tham gia; endpoint `GET /api/student/schedule` nạp lớp và các buổi học (sắp xếp toàn cục theo date/time với các buổi có ngày, bảo toàn thứ tự heuristic cho lớp legacy); bảo mật IDOR lọc theo `enrollmentId` của học viên; thanh menu học viên có mục "Lịch học" (icon `CalendarDays`); component `StudentScheduleView` hỗ trợ xem lịch định kỳ từng lớp, dòng thời gian các buổi học có bộ lọc Sắp tới / Đã học (buổi gần nhất lên đầu) / Tất cả, lọc theo lớp, highlight buổi kế tiếp và empty states tuân thủ `DESIGN.md`.
- Hỏi trình độ hiện tại trong onboarding học viên (#583): thêm bước thứ hai trong Onboarding Wizard cổng học viên (`CurrentLevelStep`) hỏi trình độ hiện tại độc lập theo kỳ thi quan tâm (IELTS: Mới bắt đầu, Dưới 4.5, 4.5 – 5.5, 6.0 – 6.5, 7.0 trở lên, Chưa rõ; TOEIC: Mới bắt đầu, Dưới 350, 350 – 550, 550 – 750, 750 trở lên, Chưa rõ); bổ sung enum `CURRENT_LEVEL_OPTIONS` vào `@teacher-os/api/contracts`, cột nullable `current_level` trên bảng `student` (migration `0064_jittery_bushwacker`), lưu qua `POST /api/student/onboarding`; hiển thị ô `StatCard` "Trình độ hiện tại" trên Dashboard sinh viên (`apps/student/src/routes/_auth/index.tsx`) khi có dữ liệu thật (ẩn với `unsure` và học viên cũ chưa khai); không ép học viên cũ làm lại onboarding; cập nhật toàn bộ E2E specs và unit tests.
- Cho phép gộp câu hỏi trắc nghiệm tự chấm (`reading`, `listening`, `grammar`, `vocabulary`) và phần tự luận **Writing** (`Task 1` / `Task 2`) trong cùng một bài tập giao lớp (#574): bổ sung 3 cột additive `writing_part`, `writing_type`, `writing_prompt` trên `assignment_prompt` (migration `0063_green_ghost_rider`), tách schema ghi (`assignmentWritingSectionSchema`) và đọc trên wire (`studentWritingSectionSchema`), khoá bất biến `409 WRITING_SECTION_LOCKED` khi đề đã gắn `class_assignment`/`assignment_test_part`/`study_pack_item` và loại trừ đề gộp khỏi `assignment_test` (`400`) & `study_pack` (`422`, hạ `D1_PROMPT_CLONE_INSERT_CHUNK` xuống `3`); thêm khối tuỳ chọn **"Phần Writing đi kèm"** tại `/assignments/new`, hiển thị đủ 2 phần ở xem trước & tab mô phỏng (`buildQuizSim` mở cho cả 4 kỹ năng tự chấm), gắn nhãn `+ Writing` kèm bộ lọc `Grammar`/`Vocabulary` ở `ClassAssignmentsTab`, và hiện kết quả trắc nghiệm `X/Y câu đúng` trên trang chấm `/grading/$attemptId`; ở `apps/student`, tách store autosave thứ hai (`quizAttemptEssayMirrorKey`, bảo toàn mirror qua SPA unmount & cross-halt 401/409) không đụng key `0`, guard 0-Credit khi nộp bài gộp để trống phần Writing trong `runAiGrading`, và hiển thị đồng thời điểm trắc nghiệm lẫn bài viết + Band/nhận xét/highlight của giáo viên trên màn kết quả, `/detail` và `/history`.
- Thêm nút **"Gốc học viên"** (`#studentPortalLink`, `rel="noopener"`) trên thanh header của `apps/profile` (`apps/profile/public/index.html`) dẫn thẳng tới cổng học viên `apps/student` theo từng môi trường: HTML tĩnh mặc định trỏ `https://student.teacheros.io.vn`, `replaceStudentPortalHref` trong `apps/profile/serve.mjs` và `apps/profile/build.mjs` kiểm tra URI scheme `http:`/`https:` fail-closed rồi thay `href` từ biến `STUDENT_PORTAL_URL` (chỉ áp dụng cho `index.html` gốc, dev mặc định `http://localhost:8003`, E2E truyền `http://localhost:${studentPort}` trong `apps/e2e/playwright.config.ts`, deploy truyền `topology.studentOrigin` / `studentWorker.url` từ `packages/infra/alchemy.run.ts`), kèm CSS header responsive cho `1440×900`, `768×1024`, `375×812`, `320×812` và khoá chống lệch trong `scripts/topology-drift.test.mjs` (#560).

### Fixed
- Sửa lỗi chữ trên các nút chính bị mờ do class v1 đã bị xóa `text-bg` không tồn tại trong design v2 (#586): thay class `text-bg hover:bg-primary hover:text-primary-foreground` bằng `text-primary-foreground hover:bg-primary/90` tại nút **"Bắt đầu học"** (`apps/student/src/components/vocab/vocab-suggestion-list.tsx`) và **"Tham gia lớp"** (`apps/student/src/components/overview/class-card.tsx`); tại nút **"Nộp bài"** (`apps/student/src/components/quiz/quiz-runtime-header.tsx`), chuyển về dùng cấu hình variant mặc định của `Button` với `className="rounded-lg"` để chữ luôn tương phản rõ ràng (WCAG AA ≥ 4.5:1) trên nền `bg-primary` ở cả light và dark mode; kèm bộ unit test TDD và test guard chống tái phát `text-bg` trong `apps/student/src` (`apps/student/test/text-bg-guard.test.ts`).
- Khắc phục các trường nhập liệu và nút bấm bị dính sát nhau trong form đăng nhập, đăng ký, quên mật khẩu và đặt lại mật khẩu (#568): bổ sung class layout CSS \`grid gap-4\` vào thẻ \`<form>\` của 11 component form auth ở student, web và admin (khớp chuẩn precedent \`apps/admin/src/routes/register.tsx\`), loại bỏ khoảng cách \`mt-[22px]\` thừa tại link điều hướng form quên mật khẩu ở student và admin; bảo toàn thuộc tính \`hidden\` của tab panel hoạt động chuẩn xác qua Tailwind v4 preflight; kèm bộ unit test và E2E spec \`apps/e2e/specs/auth-form-spacing.spec.ts\`.
- Bổ sung liên kết sang cổng giáo viên và làm rõ hướng dẫn khi dùng tài khoản giáo viên ở cổng học viên (`apps/student/src/components/overview/student-error-view.tsx`, #582): khi tài khoản bị chặn `TEACHER_ON_STUDENT_PORTAL`, hiển thị hướng dẫn giải thích rõ lý do, bổ sung liên kết trực tiếp sang cổng giáo viên (`app.<domain>` trên prod/staging, `localhost:8001` / `localhost:8101` ở dev/e2e qua helper `getTeacherPortalUrl`, ẩn an toàn nếu là host lạ) và giữ nút "Đăng xuất" điều hướng thẳng về form đăng nhập `/login` của học viên; kèm bộ kiểm thử TDD (`apps/student/test/teacher-portal-url.test.ts`, `apps/student/test/overview.test.tsx`).
- Khắc phục trang Bài tập cổng học viên thiếu bài tập mới cho tới khi tải lại toàn bộ trang (#580): tham số hóa hook `useStudentOverview` (`apps/student/src/lib/repos/student.ts`) cho phép truyền tùy chọn `refetchOnMount` và `refetchOnWindowFocus` trong khi vẫn bảo toàn mặc định không gọi thừa ở Tổng quan và Lớp học; cấu hình `refetchOnMount: "always"` và `refetchOnWindowFocus: "always"` tại trang Bài tập (`apps/student/src/routes/_auth/assignments/index.tsx`) để tự động cập nhật bài mới ngầm ngay khi vào trang và khi quay lại tab; bảo vệ error view không xóa danh sách bài tập đã nạp nếu lượt refetch ngầm gặp lỗi mạng; bổ sung bộ kiểm thử TDD (`apps/student/test/student-overview-cache.test.tsx`).
- Tăng tương phản trạng thái đang chọn trong ChipFilter và prompt-composer theo token design v2 (`packages/ui/src/components/web-kit/chip-filter.tsx`, `apps/web`, #576): chuyển trạng thái chọn từ `bg-secondary text-secondary-foreground` (chỉ đạt ~1.06:1 trên nền trắng) sang `border-primary bg-primary text-primary-foreground` (>15:1), tách `bg-background dark:bg-input/30` khỏi base class sang nhánh chưa chọn để không bị ghi đè ở dark mode, đổi badge đếm sang `text-primary-foreground/80` khi chọn và `text-muted-foreground` khi chưa chọn (`aria-hidden`); đồng bộ toggle kỳ doanh thu trong `apps/web/src/components/tuition/revenue-chart.tsx`; kèm TDD test suite `apps/web/src/components/ui/chip-filter.test.tsx` và cập nhật `DESIGN.md`.
- Khắc phục lỗi đứng hình khi bấm "Chấm bài" trên menu sidebar do `/_auth.beforeLoad` gửi fetch mạng `/api/auth/get-session` lặp lại không cache và không timeout ở mỗi lượt hover (`defaultPreload: "intent"`) và click (#575): thêm `getCachedSession` với in-memory cache TTL 10 giây, deduplicate in-flight requests, timeout 5 giây (`AbortSignal.timeout(5000)`), cơ chế thế hệ (`cacheEpoch`) chống race-condition ghi đè nháp cũ, tự dọn cache khi đăng xuất, `reauth()`, đổi tên/avatar (`updateUser`), hoặc session rỗng; đặt `defaultPendingMs: 200` trong router `main.tsx` và bọc try/catch phòng thủ fail-open an toàn khi mạng chập chờn.
- Đổi nhãn nút CTA trên màn hình kết quả làm bài tập của cổng học viên (`apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx`) từ **"Xem giải thích chi tiết"** sang **"Xem chi tiết bài làm"** (#579): phản ánh chính xác hành động mở trang xem lại toàn bộ bài thi (`/detail`), không hứa hẹn nội dung giải thích khi đề không có `explanation` hay `note`; giữ nguyên giao diện sạch sẽ không rác của từng câu khi không có giải thích; đồng bộ toàn bộ unit test (`attempt-summary.test.tsx`, `quiz-review-item.test.tsx`) và E2E specs (`student-quiz-take-review.spec.ts`, `assignment-prompt-create.spec.ts`, gồm cả các assertion phủ định ở Writing và Speaking).
- Sửa ô **Hạn nộp** khi giao bài tập trên lớp (`apps/web/src/components/classes/class-assignments-tab.tsx`, #572): thay `<input type="date">` phụ thuộc locale trình duyệt bằng `DatePickerInput` (`dd/mm/yyyy` cố định + lịch tháng `T2..CN` trên `@base-ui/react/popover`, giữ nguyên chuỗi đang gõ qua `draftText` + `lastEmittedIsoRef` chống nhảy con trỏ `09/11` → `10/09`) và `TimeInput24h` (`HH:mm` 24h, mặc định `23:59`, kèm mốc giờ gợi ý `17:00`/`21:00`/`23:59`) trong `@teacher-os/ui/components/date-picker-input`, kèm dòng xác nhận trực quan *"Đã hiểu: Thứ …, dd/mm/yyyy lúc HH:mm (giờ Việt Nam)"*; mở rộng `classAssignmentCreateSchema` thêm `dueTime` tùy chọn (`packages/api/src/contracts.ts`), lưu `dueAt` (`timestamp_ms`) và chặn giờ quá khứ trong ngày (`400 past-time`) tại `POST /api/classes/:id/assignments`, xuất `dueAt` qua `loadSnapshot` + định dạng thông báo tiếng Việt, và đồng bộ tính quá hạn/nộp trễ theo múi giờ Việt Nam qua `evaluateAssignmentDeadline` (`@teacher-os/api/vietnam-date`) trên cả `apps/web` lẫn `apps/student` mà không đổi hành vi dữ liệu cũ `dueAt: null`.
- Bật ô rich text **"Giải thích câu {n}"** (`showExplanation`) trong `PromptComposer` (`apps/web`) cho các kỹ năng chấm tự động (`reading`, `listening`, `grammar`, `vocabulary`): chặn phím tắt đáp án (`t/f/n`, `a–h`, `1–8`) và sự kiện `Enter` từ portal của `RichTextEditor` trong `AnswerKeyGrid.handleKeyDown` để gõ giải thích không ghi đè đáp án hoặc tự thêm câu; thêm `"explanation"` vào `errorEntries` và kiểm tra trần `richTextField(2000)` (2000 ký tự plain / 5000 ký tự raw); bảo toàn `explanation` qua `composerFromPrompt` (chuẩn hóa plain text legacy an toàn với biểu thức `<`/`>`), nút **"Cập nhật đề"** trong Full-Test Builder (`PATCH /api/assignments/prompts/:id` lược bỏ `skill`/`part`), draft store, `ClozeEditor.hasItemContent`, và tab mô phỏng **"Làm thử & Soi bài"** (`buildQuizSim` mở đủ `isAutoSkill` + `PreviewQuizSimulation`) (#571).
- Sửa thẻ quảng cáo khóa học từ vựng trên cổng học viên (`apps/student`) hiển thị cứng `"20 khóa · 968 bài"` ngay cả khi thư viện trống (#573): lấy động số khóa và số bài từ `GET /api/student/vocab/library/courses` (`useVocabLibraryCourses` chạy song song trong `VocabOverviewPage`), tự ẩn `VocabCoursesCta` và gỡ câu tham chiếu `"bên dưới"` ở `vocab-decks-empty` khi thư viện rỗng/lỗi, bỏ chuỗi cứng `"20 khóa học từ vựng"` ở `StudentVocabEntrySection` trên trang chủ `/`, và tách rõ thông báo thư viện chưa có nội dung với thông báo lọc không khớp tại `/practice/vocabulary/courses`.
- Bỏ liên kết text **"Làm Test Miễn Phí"** trùng lặp bên trong `<ul class="nav-links">` của `<header class="site-header">` tại `apps/profile/public/index.html`, giữ nút CTA vàng **"📝 Làm Test Miễn Phí"** trong `.nav-actions` làm điểm vào duy nhất trên header (hiển thị xuyên suốt cả desktop lẫn mobile `≤768px`) cùng đủ 3 anchor điều hướng nội trang và 8 CTA ngoài header, kèm unit test hồi quy kiểm tra cân bằng thẻ đóng/mở và phạm vi `.nav-actions` (#562).
- Xử lý 5 điểm follow-up từ review release bộ đề tự học theo lịch (`Study Pack`, #554): (1) bảo toàn `study_pack_item.id` theo `(dayIndex, sourceKind, sourceId)` khi cập nhật qua `PUT /api/study-packs/:id` và `PUT /api/admin/library/packs/:id`, đồng thời đóng băng danh sách `class_assignment` ở cả nhánh `reused` lẫn `raced` trong `assignStudyPackToClass` (chỉ backfill `class_assignment_target` cho các bài còn hạn `due_at > now`, không chèn thêm bài giao mới gây nhân đôi); (2) bổ sung `packages/db/src/migrations/meta/0060_snapshot.json` khôi phục chuỗi snapshot Drizzle; (3) khóa unique `study_pack_org_source_pack_uq` trên `(org_id, source_pack_id)` (migration `0061_petite_dormammu`) và bọc `try/catch` + re-`SELECT` trong `POST /api/study-packs/:id/clone` chống sinh bản clone trùng khi đua song song; (4) gộp `cancelClassStudyPack` thành 1 `db.batch` nguyên tử theo `packRow.cancelledAt ?? now` và bắt lỗi FK + hậu kiểm `status === 'cancelled'` trong `assignStudyPackToClass` để dọn sạch bài chưa làm (kể cả Ngày 1 nếu hủy giữa chừng) rồi trả `409` kèm thông báo đúng trên `ClassStudyPackSection`; (5) bổ sung mục kiểm tra pre-flight `0061` & lưu ý rollback `0060`–`0061` vào `docs/production-release-runbook.md`.

### Removed
- Gỡ bỏ khối tuỳ chọn **"Đã làm test examenglish? (nhập kết quả nếu có)"** khỏi form đăng ký khoá học tại `apps/profile/public/index.html`: xoá phần tử `<details id="examEnglishDetails">` (2 liên kết ExamEnglish và ô nhập kết quả tự do `#examEnglishInput`), các rule CSS `.examenglish-*` và khoá `examEnglish` trong nháp `localStorage`; `getCombinedPlacement()` giữ nguyên tên hàm ở cả 3 điểm gọi và chỉ trả về giá trị từ `quizPlacementInput` đã `.trim().slice(0, 300)`, kèm test biên dịch `node:vm` chặn `SyntaxError` cho `<script>` inline (#559).

### CI/Infra
- Tự động nạp và kiểm chứng thư viện từ vựng built-in trên Cloudflare D1 của riêng môi trường `staging` sau bước `/readyz` trong `.github/workflows/deploy-staging.yml` (#573): bổ sung `--d1-stage staging` (fail-closed theo regex `^teacher-os-database-staging-[a-z2-7]{16}$` + kiểm tra phân trang `total_count`, cấm kết hợp `D1_DATABASE_ID`) và `--if-needed` (đối chiếu cả tập ID lẫn SHA-256 nội dung 3 bảng) vào `packages/db/scripts/seed-vocab-library.ts` kèm mask/redact D1 UUID & token, trong khi tiếp tục chặn cơ học Production (`assertNonProdD1Database`, `deploy.yml`, `alchemy.run.ts`) trong `scripts/ci-workflow.test.mjs` cho tới khi mở Gate Giấy phép.
- Sửa smoke auth trong `.github/workflows/deploy-staging.yml` luôn đỏ với `403` khi staging đặt `TEACHER_EMAILS`: bước `sign-up → get-session` đăng ký email ngẫu nhiên qua origin cổng học viên (`STUDENT_ORIGIN`) thay vì origin giáo viên, vẫn giữ kiểm tra cookie namespaced với cookie jar nhiễm của #125; thêm khoá chống lệch trong `scripts/topology-drift.test.mjs`.
- Tối ưu thời gian cổng `quality` trên workflow CI & deploy từ ~8 phút xuống ≤ ~4 phút mà không bỏ bước kiểm tra nào (#558): trích xuất `.github/actions/setup-workspace/action.yml` và reusable `.github/workflows/quality.yml` chia 4 job song song (`checks`, `test-web`, `test-server`, `test-workspace`), tách riêng `ledger-invariants.test.ts` sang `server#test:ledger`, khai báo cross-package `test.inputs` trong `apps/server/turbo.json`, dùng Turborepo Transit Nodes (`dependsOn: ["transit"]`) để khử việc `e2e` kéo chạy trùng `server#test` nhưng vẫn giữ nguyên băm phụ thuộc xuyên package (kèm `--concurrency=1` cho `pnpm test` cục bộ tránh chồng chéo worker pool Vitest trên máy chia sẻ và timeout 15s cho bài test 5 vòng scrypt ở `packages/auth/src/auth-reset-password.test.ts`); khử chạy trùng `vite build` giữa `check-types` và `build` ở `apps/{web,student,admin}/turbo.json` (`outputs: ["dist/**", "src/routeTree.gen.ts"]`); bật `.turbo` `actions/cache@v6` tách key riêng từng job trên `ci.yml` (restore trên PR/push, chỉ save + tỉa file >7 ngày trên `push`), giữ `turbo-cache: false` trên `deploy.yml` / `deploy-staging.yml`, giới hạn `paths-ignore` ở `["plans/**/*.md", "plans/reports/**/*.html"]` trên `ci.yml`, và mở rộng hợp đồng bảo vệ trong `scripts/ci-workflow.test.mjs`.

## 2026-11-03

### Fixed
- Thêm padding phải cho mũi tên dropdown `<select>`: mọi `Select` primitive (`packages/ui/src/components/web-kit/field.tsx`) và select thô trước đây để trình duyệt vẽ chevron sát mép phải; nay primitive thêm class `select-chevron` + `pr-9` (chevron SVG vẽ bằng `background-image` trong `globals.css`, `right 0.75rem`, màu theo `--muted-foreground` light/dark, fallback `appearance: auto` khi `forced-colors`), chuyển 5 select thô (`#lead-status`, invoice-payment, 3 select placement-test) sang primitive/class chung và bỏ chevron overlay riêng của student `PracticeSelect`. Select placement-test qua primitive giờ đúng `h-8`/`w-auto` như className khai báo (trước đây `h-9`/`w-full` của `inputCls` thắng cascade) (#542).
- Sửa bố cục chân side menu giáo viên: nút **"Đăng xuất"** rơi xuống hàng riêng thay vì nằm cuối hàng user (`packages/ui/src/components/app-shell/user-footer.tsx`): wrapper footer đổi thành flex row (`relative flex items-center gap-1`), control hồ sơ thêm `min-w-0 flex-1` để tên/email truncate đúng, chevron menu thêm `shrink-0` khỏi bị nén; ở rail thu gọn desktop (56px) avatar + nút đăng xuất xếp dọc (`lg:flex-col`, `lg:w-full`), drawer mobile (<1024px) giữ hàng ngang. Không đổi hành vi, a11y name hay testid (`sidebar-user-email`, `sidebar-avatar`); student không dùng `trailing` giữ nguyên bố cục (#540).
- Bỏ ký tự `+` thừa trong nhãn nút **"Thêm học viên"** ở trang Học viên (`apps/web/src/routes/_auth/students/index.tsx`): trước đây nút render icon `Plus` kèm chữ `+ Thêm học viên` nên hiển thị "+ + Thêm học viên" ở cả nút header lẫn empty state; nay giữ icon `Plus`, nhãn thuần **"Thêm học viên"** như nút **"Mời học viên"** bên cạnh. Nút **"+ Thêm học viên vào lớp"** ở chi tiết lớp (không có icon) giữ nguyên (#544).

## 2026-11-01

### Added
- Bộ đề tự học gán vào lớp theo lịch không cần cron & dạng bài Grammar/Vocabulary tự chấm (`Study Pack`, #533): mở rộng `ASSIGNMENT_SKILLS` thêm `grammar` (`g1`: `mcq`, `gap`, `transform`) và `vocabulary` (`v1`: `mcq`, `match`, `gap`) chấm tự động qua `gradeQuiz`; thêm 4 bảng `study_pack`, `study_pack_item`, `class_study_pack`, `study_pack_exercise` cùng các cột `class_assignment.available_at`, `class_assignment.class_study_pack_id`, `assignment_prompt.library_ref` và gỡ bỏ hoàn toàn bảng/cron `*/5` của `#526` (migration `0060_study_pack`); API quản lý bộ đề trung tâm & nhân bản từ thư viện hệ thống (`/api/study-packs*`), API thư viện hệ thống cho admin (`/api/admin/library/packs*`, `/api/admin/library/exercises*`), và API gán/xem tiến độ/huỷ bộ đề theo lớp (`/api/classes/:classId/study-packs*`) tạo sẵn toàn bộ `class_assignment` bỏ qua ngày nghỉ (`computeStudyPackSchedule`) kèm lọc lúc đọc `visibleAssignmentFilter(now)` trên toàn bộ đường đọc/làm bài của học viên và tự động backfill học viên vào lớp muộn qua `activateEnrollment`; bổ sung màn quản lý bộ đề `/assignments/packs`, chế độ `"Bộ đề tự học"` tại `/classes/$classId`, và màn quản trị `/library/packs`.

### CI/Infra
- Đưa `apps/profile` vào stack Alchemy (`Cloudflare.Website.StaticSite("profile")`) và pipeline deploy tự động (#536): mở rộng `DomainTopology` (`packages/infra/src/topology.ts`) thêm `profileHost`, `profileAliases`, `profileOrigins` (`msmy.io.vn` + alias `www.msmy.io.vn` trên production `APP_DOMAIN=teacheros.io.vn`, `profile.<domain>` trên staging/domain khác) và cập nhật `resolveLeadOrigins` suy ra `LEAD_ORIGINS` mặc định theo `topology.profileOrigins`; truyền `LEAD_API_URL` vào build/dev của `profileWorker` trong `packages/infra/alchemy.run.ts`; thêm `<link rel="canonical">` trỏ về apex `https://msmy.io.vn/` và `https://msmy.io.vn/kiem-tra-dau-vao/`; bổ sung `PROFILE_ORIGIN` + bước `Smoke check profile` vào `.github/workflows/deploy.yml` và `.github/workflows/deploy-staging.yml` cùng kiểm thử chống lệch tại `scripts/topology-drift.test.mjs` và cập nhật runbook phát hành 2 đợt (lưu ý promote đợt 1 server-only từ SHA `7d331c05b305fbe7fd16b98fb0942e5ab93a68cb` trước khi đưa `profileWorker` lên prod).

### Fixed
- Bổ sung thông báo xác nhận (`sonner` toast) sau khi giáo viên thêm học viên có sẵn hoặc tạo học viên mới vào lớp trong `EnrollStudentModal` (`apps/web/src/components/modals/enroll-student-modal.tsx`: *"Đã thêm <tên> vào lớp"*, fallback *"Đã thêm học viên vào lớp"*, kể cả khi đối soát lại sau `committed` nhưng không bắn nhầm cho `outcome-unknown`) và sau khi học viên bấm **Chấp nhận** lời mời tham gia tổ chức trên chuông thông báo `NotificationBell` (`apps/student/src/components/layout/notification-bell.tsx`: *"Đã tham gia <tổ chức>"*, fallback *"Đã tham gia tổ chức"*, kèm chặn bấm trùng khi `processingId !== null`) (#522).
- Cho phép bấm nút **"Sắp xếp buổi"** trên trang chi tiết lớp giáo viên (`apps/web/src/routes/_auth/classes/$classId.tsx`) ngay cả khi lớp chưa gắn giáo trình: mở modal **Quản lý buổi của lớp** (`apps/web/src/components/class-detail/class-sessions-manage-modal.tsx`) hiển thị lý do *"Gắn giáo trình cho lớp để sắp xếp buổi."* kèm nút **"Mở tab Giáo trình"** chuyển thẳng sang tab Giáo trình mà không tự ý đổi tab nền nếu giáo viên đóng modal (#521).
- Việt hóa nhãn tab mặc định trên trang chi tiết lớp giáo viên (`apps/web/src/routes/_auth/classes/$classId.tsx`) thành **"Buổi học & luyện tập"** (giữ nguyên `id: "sessions-practice"` và URL search param `?tab=`) và định dạng ngày mở lớp trên thẻ thống kê học viên theo chuẩn `dd/mm/yyyy` (`Từ dd/mm/yyyy` qua `fmtDue`, ẩn dòng phụ khi `startDate` rỗng) thay vì hiển thị chuỗi ISO `YYYY-MM-DD` (#520).
- Sửa lỗi trạng thái **"đã chọn"** của chip và thẻ lựa chọn gần như không phân biệt được với trạng thái chưa chọn ở 3 màn hình **Onboarding cổng học viên** (`apps/student/src/components/onboarding/onboarding-steps.tsx`), **Tạo lớp mới** (`apps/web/src/components/ui/chip-multi.tsx`), và **Thêm học viên vào lớp** (`apps/web/src/components/modals/enroll-student-modal.tsx`) (#518): chip lựa chọn độc lập (`ChipMulti`, band chip `TargetScoreStep`) khi chọn dùng nền đặc `border-primary bg-primary text-primary-foreground` (tương phản chữ ≥ 12:1, tương phản nền ≥ 5.8:1 so với chip chưa chọn ở cả giao diện sáng và tối); thẻ và hàng lựa chọn (`OptionButton`, `LearningGoalsStep`, `EnrollStudentModal` `role="option"`) khi chọn dùng `border-primary bg-muted ring-1 ring-primary` kèm chỉ báo check (`<Check aria-hidden="true" />`), bổ sung `aria-pressed` cho các nút onboarding và bỏ class v1 không còn hiệu lực `hover:bg-line-soft`.
- Sửa lỗi độ tương phản nút **"Tiếp tục"** và **"Hoàn thành"** trong wizard onboarding cổng học viên (`apps/student/src/components/onboarding/onboarding-wizard.tsx`, #517): thay class v1 đã bị xóa `text-bg hover:bg-primary hover:text-primary-foreground` bằng `text-primary-foreground hover:bg-primary/90` để chữ đạt chuẩn WCAG AA (≥ 4.5:1) trên nền `bg-primary` ở cả giao diện sáng và tối, đồng thời bỏ `opacity-50` chồng lên `bg-muted text-muted-foreground` ở trạng thái disabled của nút **"Tiếp tục"**.

## 2026-10-31

### Added
- Màn sửa và phát hành bộ đề kiểm tra đầu vào (`/placement-test` trong `apps/web` → `/kiem-tra-dau-vao/` trên `apps/profile`, #515): chuyển bộ đề và 5 file MP3 từ file tĩnh sang D1 (`placement_test`, `placement_test_audio`, migration `0058`) + R2 `LIBRARY_AUDIO` (`placement/<orgId>/<uuid>`, trần 20 MB); giáo viên có quyền `canAccessFinance` sửa toàn bộ câu hỏi, 4 đáp án, đáp án đúng, phân loại, cấp độ, đoạn nghe, `maxPlays` và bảng ngưỡng CEFR, nhập đề gốc 30 câu bằng một nút bấm, lưu nháp có CAS `revision` (409 khi đụng độ giữa nhiều tab) và bấm **Phát hành** dựng snapshot bất biến có hiệu lực ngay mà không cần deploy lại; mở rộng `MediaStore.get(key, range?)` và route công khai `GET /public/placement-test` + `GET /public/placement-test/audio/:id` hỗ trợ HTTP `Range` (`206 Partial Content`) cho Safari iOS và dọn rác nền các audio mồ côi > 24 giờ; trang `/kiem-tra-dau-vao/` đọc đề từ API, tính động số câu/đoạn, hiện trang bảo trì khi chưa phát hành hoặc lỗi mạng mà không xóa bài làm dở trong `localStorage`, và bỏ cổng `status` trong `apps/profile/build.mjs`.
- App giáo viên chỉ cho phép email trong danh sách `TEACHER_EMAILS` (bắt buộc trên production, fail-closed khi deploy nếu rỗng; rỗng ở dev/e2e/staging giữ nguyên không giới hạn; chặn cả sign-up `TEACHER_SIGNUP_FORBIDDEN` lẫn mỗi request kernel `ACCOUNT_TEACHER_NOT_ALLOWED`, #513).
- Trang kiểm tra đầu vào 30 câu trên `apps/profile` (`/kiem-tra-dau-vao/`, #511): thay quiz 5 câu nhúng trong trang bằng trang tĩnh riêng gồm 15 câu Vocab + Grammar (8 grammar, 7 vocab từ A1 đến C1) và 5 đoạn Listening (15 câu từ A2 đến C1, mỗi đoạn nghe tối đa 2 lần, lưu tiến độ và số lượt nghe trong `localStorage` key `msmy_placement_attempt_v1`); module chấm điểm thuần `grading.js` quy đổi tổng điểm `/30` sang CEFR (`A1`/`A2`/`B1`/`B2+`) và khóa đề xuất thuộc `LEAD_COURSES` rồi chuyển kết quả về form đăng ký qua query `/?ketqua=&khoa=#dang-ky-tu-van` (đọc một lần, lùi `formRenderedAt` tránh ngưỡng chống bot 3 giây và xóa query bằng `history.replaceState`); nâng cấp `serve.mjs` hỗ trợ directory index, redirect 301 an toàn và HTTP `Range` (`206 Partial Content`) cho `.mp3`; `build.mjs` chặn build phát hành khi `questions.json` chưa ở trạng thái `status: "approved"`.

### Fixed
+- Xử lý các release blocker trước khi promote `develop` → `main` (#524): truyền `LEAD_ORG_ID` và `LEAD_ORIGINS` vào bước `Deploy to Cloudflare` trong `.github/workflows/deploy-staging.yml` và `.github/workflows/deploy.yml`, chuẩn hóa `LEAD_ORIGINS` qua `resolveLeadOrigins` (rỗng/khoảng trắng/dấu phẩy rơi về mặc định `https://msmy.io.vn,https://www.msmy.io.vn`) và `.trim()` `LEAD_ORG_ID` đồng nhất; thay kiểm tra check-then-act tại `POST /public/leads` bằng câu lệnh `INSERT INTO lead ... SELECT ... WHERE ... RETURNING` và `UPDATE lead SET ... WHERE ... RETURNING` nguyên tử (giữ nguyên `ip_hash` gốc khi dedupe update, không tự chặn update tại biên `LEAD_IP_MAX`/`LEAD_DAILY_CAP`); bắt buộc `session.emailVerified === true` khi `TEACHER_EMAILS` khác rỗng (`403 ACCOUNT_TEACHER_EMAIL_UNVERIFIED` kèm nút gửi lại email xác thực trên `AccountBlockedView`) và chặn đăng ký email thuộc `TEACHER_EMAILS` từ cổng khác; áp role gate `canAccessFinance` cho `GET/PATCH /api/leads`, lọc người nhận `notifyNewLead`, ẩn/chặn `/leads` trên web đối với `ta`/`class_teacher`, và trả `400` khi `PATCH /api/leads/:id` nhận JSON hỏng.

## 2026-10-30

### Added
- Thêm học viên thủ công, kích hoạt lớp tức thì và bài nộp mẫu dùng thử Chấm điểm (#508): khôi phục `POST /api/students` theo org (chỉ bắt buộc tên, trùng email → `409 STUDENT_ALREADY_IN_ORG`, tự đóng lời mời `pending` cùng email), `activateNow` trên `POST /api/classes/:id/enroll` để vào trạng thái Đang học ngay, `AddStudentModal` + `EnrollStudentModal` hai chế độ, và `POST/DELETE /api/grading/demo-sample` tạo/xóa bài Writing mẫu không tốn credit AI, cô lập khỏi snapshot/nhắc việc. Không có migration mới.
- Lead intake từ form đăng ký học trên trang profile cô Mỹ (`apps/profile`, `msmy.io.vn`) vào `teacher-os` (#506): bảng `lead` (migration `0057`), contract `@teacher-os/api/lead-contracts`, endpoint công khai `POST /public/leads` (CORS riêng `LEAD_ORIGINS`, chống spam 2 lớp honeypot/`elapsedMs` + tần suất IP HMAC-SHA256 3 lần/10 phút + trần 100 lead/ngày + dedupe SĐT 24 giờ, gửi email báo thành viên org không chứa PII), API giáo viên `GET/PATCH /api/leads`, màn `/leads` ("Đăng ký mới") trên `apps/web`, và viết lại form `#consultForm` trên `apps/profile` (chỉ bắt buộc Tên + SĐT Zalo, danh mục khóa theo Google Form + hình thức lớp, màn thành công không kèm thông tin thanh toán, lưu nháp `localStorage`, fallback copy-Zalo khi API lỗi, inject `<meta name="lead-api">` qua `LEAD_API_URL` trong `serve.mjs`/`build.mjs`, kèm test chống lệch danh mục `lead-catalog-drift.test.ts` và E2E đầu-cuối trên cổng `8105`).

## 2026-10-29

### Added
- Release lõi vận hành lớp + học phí lên production (`develop` → `main`, #501, issue #494): lịch tháng/tuần/ngày + kỳ nghỉ, điểm danh theo buổi và theo ngày, hóa đơn/thu tiền/sổ công nợ, nhắc học phí, nhật ký thông báo; 22 migration (0035–0056) áp lên D1 prod (ledger 35 → 57), dữ liệu prod giữ nguyên.
- Cờ `AI_ENABLED` (mặc định tắt, #496): nhập đề AI và chấm nháp AI tắt hẳn trên prod, UI ẩn mọi điểm vào AI; khi tắt, `runAiGrading` thoát sớm không tạo draft hay reserve Credit (#497).

### Fixed
- Lịch nhiều thứ trong tuần (ví dụ T2+T5) sinh sai buổi cuối khi ngày bắt đầu không phải thứ đầu tiên trong lịch: `skeletonOf` giờ đi theo lịch từ `startDate` thay vì dồn buổi dư vào thứ đầu mảng (#498). Backfill #98 giữ công thức cũ qua `legacySkeletonOf`.

### CI/Infra
- Job e2e nâng `timeout-minutes` 20 → 40: suite 243 test (1 worker) cần ~23 phút trên runner chậm, làm `Deploy Production` bị hủy hai lần trước khi deploy (#502).

### Fixed
- `/readyz` trả 503 `{"ok":false}` trên D1 dù database đã migrate đủ: probe trong `apps/server/src/routes/readiness.ts` truyền mỗi bảng/index một tham số (~132 tham số), vượt giới hạn 100 tham số mỗi câu lệnh của Cloudflare D1 nên D1 từ chối query. Danh sách tên giờ đi trong **một** tham số JSON (`name IN (SELECT value FROM json_each(?))`), hành vi kiểm tra giữ nguyên; thêm test chặn probe vượt 100 tham số (libsql in-memory dùng trong test không có giới hạn này).

## 2026-10-28

### CI/Infra
- Nhánh `staging` làm môi trường QA: mỗi lần push lên `staging` tự deploy stage Cloudflare `staging` (`https://app.staging.teacheros.io.vn`) qua `deploy-staging.yml`; merge vào `develop` vẫn không tự deploy, nâng bản cho QA bằng `git push origin develop:staging`.

### Added
- Chấm nháp AI Writing/Speaking ẩn với học viên (TOS-30 #478, màn Rà soát chấm bài AI `[7]`): học viên nộp Writing (hoặc Speaking hợp lệ) → hệ thống tạm giữ 1/2 Credit, AI chấm nháp ≤ 30 giây (timeout 20s, pipeline nền `waitUntil`) → draft `ai_drafted` với điểm gợi ý 4 tiêu chí IELTS (bước 0.5) + nhận xét; bảng mới `ai_grading_draft` tách nháp khỏi `quiz_attempt.grade_scores` nên cổng học viên chỉ thấy "Đã nộp — Đang chờ giáo viên chấm", không lộ điểm AI; `releaseStaleGradings` dọn draft kẹt (60s) + trả held Credit ở `GET /grading*` và `/credits/wallet`; sổ cái ghi `action_type = ai_grading` với idempotency key riêng, AI lỗi/thiếu Credit → hoàn đủ Credit + `manual_pending`. Giáo viên thấy panel "Gợi ý từ AI" trên màn chấm 2 cột, "Lưu bản nháp" (PATCH draft, version chống lưu đè) và "Chốt trả bài" tái dùng `POST /grade` — publish draft + điểm cuối trong cùng batch, phát `grade_returned`; hàng chờ `/grading` thêm badge trạng thái draft; nhãn cổng học viên phân biệt theo kỹ năng (Writing/Speaking chờ chấm tay, Reading/Listening giữ "Đã nộp").
- Học viên xem được **giải thích đáp án riêng từng câu** ở màn xem lại bài (`/learn/quizzes/attempt/:attemptId/detail`, bài giao lẫn tự luyện) — slice của #358: `parseQuizQuestions` forward `explanation` vào snapshot lúc start, `GET /api/student/attempts/:id/detail` chỉ trả `questions[].explanation` SAU khi nộp (đang làm vẫn 409, take payload vẫn whitelist `stem/opts/type/pin`), câu không có giải thích không sinh key; attempt cũ (snapshot đã strip) fallback từ đề hiện hành chỉ khi cùng số câu và từng câu trùng stem + đáp án; `QuizReviewItem` ưu tiên giải thích câu rồi tới ghi chú chung của đề, render rich text đã sanitize (`RichTextBody`) trong disclosure "Giải thích" — đồng thời sửa ghi chú HTML trước đây hiện thẻ thô (#358)

## 2026-10-27

### Added
- Nhập đề thi từ PDF/Ảnh bằng AI **`[6]`** (`/assignments/tests/import`, TOS-27) — chặn tệp không hợp lệ trước khi giữ Credit và tự động hoàn trả **5 Credit** khi dịch vụ AI lỗi hoặc quá 120 giây (#473): kiểm tệp 2 lớp (client `checkExamFile` bằng `pdfjs-dist` + server `inspectExamFile` bằng `unpdf` với `data.slice(0)` chống detach `ArrayBuffer` gốc) trước khi lưu R2 / tạo job / giữ Credit, trả `400 E-selfomy-alignment-003` kèm `reason: "type" | "size" | "pages" | "password"`; tách `runImport` (`apps/server/src/lib/exam-import/run-import.ts`) phân loại `timeout` (120s kép `AbortSignal.timeout` + `Promise.race`) / `ai_error` / `empty_result` (0 câu có đủ `stem` + `answer` không rỗng) → `releaseCredits(5)`, ghi `error_code = E-selfomy-alignment-004` + `error_reason` (migration `0053`), mọi đổi trạng thái job đều có điều kiện `import_status = 'processing'`; `releaseStaleImports` dọn lười job `processing` treo > 150s tại `POST /api/exam-imports`, `GET /api/exam-imports/:id`, `GET /api/credits/wallet`; `POST /api/exam-imports/:id/retry` tạo job mới dùng lại `file_key` + `content_fingerprint` (410 nếu mất file R2, 402 chỉ xóa job mới và giữ nguyên file R2 của job cũ); màn `[6]` bổ sung `ImportFailedPanel` (E-004 + nút `"Thử bóc tách lại AI"`), hộp thoại `InsufficientCreditsDialog` (E-001) và `EXAM_IMPORT_ERROR_MESSAGES` nguyên văn spec trong `packages/api/src/contracts.ts`
- Nhập đề thi từ PDF/Ảnh bằng AI **`[6]`** (`/assignments/tests/import`, TOS-25) — phát hiện tệp đề trùng mã băm SHA-256 và mở lại bản đề nháp cũ với chi phí **0 Credit** (#471): `findCompletedImportByFingerprint` (`apps/server/src/lib/exam-import/dedupe.ts`) lọc theo `(org_id, content_fingerprint)` với `import_status = 'completed'` và `draft_json IS NOT NULL` (tiebreaker `completed_at DESC, started_at DESC, id ASC`, `title` lấy từ `draft_json` fallback `fileName`); `GET /api/exam-imports/lookup?fingerprint=<hex64>` (gate `canImportExam`, đăng ký trước `/:id`) và nhánh chống trùng trong `POST /api/exam-imports` chạy trước `ensureWallet`/`reserveCredits`/R2 trả `200 { duplicateOf }` mà không gọi AI hay ghi `credit_usage_log`; client tính SHA-256 trước upload (`apps/web/src/lib/file-fingerprint.ts`, fail-open khi thiếu `crypto.subtle` hoặc lỗi mạng), hiện `DuplicateExamBanner` (`role="status"`) kèm nút **"Mở lại bản nháp cũ (0 Cr)"** điều hướng `?job=<jobId>` (cả qua chuột lẫn bàn phím Tab → Enter)
- Chỉnh sửa tay bản nháp nhập đề **0 Credit** + cổng xác nhận "Cần rà soát lại" trước khi xuất bản (`/assignments/tests/import`, TOS-26): `PATCH /api/exam-imports/:id/draft` ghi `draft_json` không đụng ví, server bảo toàn `confidence`/`needsReview` gốc từ DB (sửa câu không tự xóa nhãn, chặn xóa bớt câu để lách cổng); `POST /api/exam-imports/:id/publish` chạy cổng xác nhận 2 lớp (422 `REVIEW_CONFIRMATION_REQUIRED` khi còn câu `needsReview` mà chưa tích hộp kiểm), chuẩn hóa `type`/đáp án MCQ theo catalog `ASSIGNMENT_PART_TYPES`, chèn `assignment_prompt[]` + `assignment_test` + `assignment_test_part[]` trong 1 `db.batch` nguyên tử với ID tất định theo `job.id` chống race song song, idempotent qua cột mới `exam_import_job.published_test_id` (migration `0052`); đề `listening` chưa có audio xuất bản sang trạng thái `draft` (khớp gate `audio required when ready`) còn các kỹ năng khác ra `ready`; CSRF Origin + JSON guard riêng cho 2 route mới (`examImportRoutes` mount ngoài `kernelRoutes`); `snapshot.ts` forward `explanation` khi đọc ngân hàng đề (#472)
- Màn `[6]` chuyển cột phải thành trình chỉnh sửa tay: `ExtractedExamPanel` + `QuestionReviewCard` (sửa tên đề, kỹ năng, thời gian, passage Tiptap qua `normalizeLegacyRichText`, từng câu hỏi/đáp án/giải thích/loại câu, giữ nguyên badge vàng "(!) Cần rà soát lại"), hộp kiểm `ReviewConfirmation` "Tôi đã kiểm tra và xác nhận các câu gắn nhãn Cần rà soát lại" và cụm nút `ExamImportActions` ("Lưu bản nháp" luôn bật, "Lưu vào Ngân hàng đề" khóa kèm `aria-describedby` tới khi tích xác nhận); sau publish gọi `useData().refresh()` trước khi điều hướng `/assignments/tests/<id>` tránh 404 do cache kernel cũ (#472)
- Nhập đề thi từ PDF/Ảnh bằng AI **`[6]`** (`/assignments/tests/import`, TOS-24) — Ví Credit tối thiểu + bóc tách AI trong 120 giây + đối chiếu 2 cột (#470): lõi ví `credit_wallet` + sổ cái append-only `credit_usage_log` (reserve/settle/release nguyên tử trong 1 `db.batch` D1, idempotency key UNIQUE chống double-reserve; ví tạo lười với **30 Credit Dùng thử**); bảng `exam_import_job` (fingerprint SHA-256 chuẩn bị chống trùng TOS-25, `draft_json`, trạng thái `processing/completed/failed_refunded`); binding `AI` Cloudflare Workers AI (`toMarkdown` → `@cf/meta/llama-4-scout-17b-16e-instruct` json_schema, zod parse lại, hằng `EXAM_EXTRACT_MODEL`); `POST /api/exam-imports` (raw body ≤ 15 MB PDF/PNG/JPEG) chạy đồng bộ reserve → extract → settle trong 1 request, **mọi lỗi sau reserve hoàn ngay 5 Credit** (`failed_refunded`), thiếu Credit trả 402 kèm số dư; `GET /api/credits/wallet`; màn **`[6]`** từ nút "Nhập đề bằng AI (5 Credit)" trên soạn full test: huy hiệu chi phí/số dư, dropzone, đối chiếu 2 cột (trái PDF lật trang/zoom 50–200% qua pdfjs, phải đề nháp read-only), câu độ tự tin < 0.80 gắn nhãn vàng "(!) Cần rà soát lại", < 1024px chuyển 2 tab; E2E `ai-exam-import-ac-001` với extractor giả lập. Sai lệch nhỏ so với plan: upload dùng raw body + `X-File-Name` (precedent #305) thay vì multipart.
- Nhật ký gửi thông báo (`/notifications`) — gửi lại thông báo lỗi không nhân bản In-app (TOS-23): thêm service `requeueSingleFailedNotification` & `requeueFailedNotifications` (`apps/server/src/lib/notifications/requeue.ts`) và 2 endpoint `POST /api/notification-logs/:id/resend`, `POST /api/notification-logs/resend-failed` đặt lại nguyên tử bản ghi `failed` về `queued` (`retry_count = 0`, `last_error = null`, lấy lại `student.email` hiện tại qua correlated subquery, bảo toàn `idempotency_key` và `read_at` nên không nhân bản thông báo In-app trên cổng học viên), tách học viên trống email vào `skipped` (`no_email`) để không nghẽn đầu hàng đợi (`RESEND_BATCH_LIMIT = 50`, trả đúng `remaining`) và kích hoạt `deliverNotifications` chạy nền với đủ 3 lượt thử; màn `[5]` (`/notifications`) thêm nút `"Gửi lại"` trên dòng `failed` và nút header `"Gửi lại tất cả mục lỗi (N)"` mở `Modal` xác nhận kèm `sonner` toast và giữ nguyên thanh `ChipFilter` khi bộ lọc `?status=failed` về 0 dòng (#464)
- Sổ công nợ (`/debts`) — dòng thời gian hóa đơn & giao dịch và gửi nhắc học phí (TOS-18): nút icon `(eye)` trên mỗi dòng mở ngăn kéo **Lịch sử hóa đơn & giao dịch** (`GET /api/students/:id/billing-timeline` dưới `requireFinanceRole`, nhóm theo tháng giờ VN, hiển thị nguồn `"QR Bank-Hub"` hoặc `"Thu thủ công · {Tiền mặt|Chuyển khoản|Khác}"`, ẩn `raw`/`content` sao kê gốc của Bank-Hub, link tới `/tuition/$invoiceId`); cột checkbox chọn học viên đang nợ (`remaining > 0`) bật nút `"Gửi nhắc học phí (N)"` ở PageHead → hộp thoại xác nhận gọi `POST /api/debt-reminders` (dưới `requireFinanceRole`) phát sự kiện `tuition_reminder` qua hàng đợi Email + In-app (`enqueueNotifications` + `deliverNotifications`, khóa chống trùng `tuition_reminder:<invoiceId>:<YYYY-MM-DD VN>`, số tiền nhắc bằng số dư còn nợ thực tế) kèm toast điều hướng tới màn **Nhật ký gửi thông báo** (`/notifications`) (#452)
- Hàng đợi thông báo Email + In-app (TOS-22): `deliverNotifications` tự động thử gửi lại tối đa 3 lượt (`MAX_EMAIL_ATTEMPTS = 3`, khoảng chờ mặc định `2s`/`5s` giữa các lượt, inject được `[0, 0]` cho test/E2E) đối với các bản ghi `queued` có kênh Email; hết 3 lần lỗi liên tiếp (`retry_count = 3`) chuyển trạng thái sang **Lỗi gửi (`failed`)** kèm mã lỗi `E-selfomy-alignment-010` và nguyên nhân đã che token nhạy cảm (`sanitizeDeliveryError`, cắt `≤ 500` ký tự); gửi thành công ở lượt thử lại xóa `last_error = null`; màn **Nhật ký gửi thông báo `[5]`** (`/notifications`) hiển thị nhãn đỏ `"Lỗi gửi"` kèm dòng phụ `E-010: <nguyên nhân> sau 3 lần thử` dưới thông tin người nhận và `"3/3 lần thử"` trong hộp thoại chi tiết, trong khi thông báo In-app trên cổng học viên giữ nguyên và mở xem chỉ đặt `read_at` (#463)
- Sổ công nợ (`/debts`) & phân quyền tài chính (TOS-17): hộp thoại **Ghi nhận thu tiền học phí** kiểm tra inline số tiền thu (`> 0` và `<= remaining`), hiện lỗi `"Số tiền thu phải lớn hơn 0 và không vượt quá số tiền còn nợ"` (`aria-invalid` + `aria-describedby`) và khóa nút `"Lưu phiếu thu học phí"` khi không hợp lệ; allowlist vai trò tài chính `FINANCE_ROLES = ["teacher", "owner", "admin"]` (`canAccessFinance`) cùng middleware `requireFinanceRole` trả `403 finance-forbidden` trên toàn bộ `/api/invoices*`, `/api/payment-transactions*`, `/api/bank-link*` cho vai trò `ta` / `class_teacher`, ẩn `invoices` trong snapshot `/api/kernel` kèm `viewer: { role, canAccessFinance }` và ẩn `tuition` trong `/api/dashboard/reminders`; web ẩn mục "Doanh thu" / "Công nợ" trên Sidebar và ⌘K, tự điều hướng `/debts` và `/tuition*` về `/dashboard` kèm thông báo (#451)
- Sổ công nợ (`/debts`): nút `Thu` mở hộp thoại **Ghi nhận thu tiền học phí** — thu một phần/toàn bộ với phương thức (Chuyển khoản/Tiền mặt/Khác) + ghi chú; phiếu thu lưu 1 dòng ledger `payment_transaction` (`provider = "manual"`, migration `0049` thêm `method`/`recorded_by`) rồi `recomputeInvoiceStatement` tính lại Đã đóng/Còn nợ và 3 thẻ KPI ngay; server chặn vượt nợ (422 `amount-exceeds-debt`), chốt hóa đơn đã `paid` (422 `invoice-settled`) và idempotent theo `clientRequestId` (retry không ghi đôi); học viên nhiều khoản còn nợ chọn khoản thu (mặc định hạn sớm nhất); trang chi tiết hóa đơn hiển thị cột Phương thức (#450)
- Lịch nghỉ chung (`/schedule`): mở phương thức **Hủy buổi (không bù)** (`mode = "cancel"`) chuyển các buổi `upcoming` trong khoảng nghỉ sang `cancelled` mà không sinh buổi bù cuối khóa (bảng mới `holiday_session_cancel`, migration `0050`, phân biệt với buổi giáo viên hủy tay) và thao tác **Xóa kỳ nghỉ (Hoàn tác)** (`DELETE /api/holidays/:id`) cho kỳ nghỉ tương lai (`fromDate > hôm nay` giờ VN) thu hồi buổi bù chưa diễn ra + khôi phục buổi gốc/buổi hủy về `upcoming` trong 1 batch nguyên tử (422 `holiday-started` nếu đã bắt đầu, 409 `makeup-touched` kèm danh sách nếu buổi bù đã điểm danh hoặc thay đổi); kích hoạt học viên sau kỳ nghỉ cancel tự động đánh dấu `cancelled` ở ngày nghỉ (D7); lịch tuần hiển thị thẻ kỳ nghỉ kèm nút hoàn tác và nhãn `"Đã hủy — «tên kỳ nghỉ»"` (#448)

## 2026-10-23

### Added
- Tầng Question Group cho đề thư viện: cột `library_test_part.groups` (migration `0044` ADD COLUMN có default `[]`), schema nhóm kèm bất biến dải câu (nhóm đầu từ 0, nối tiếp, phủ đủ câu, `answerSet` ≥2 câu và nằm trọn một nhóm), rule xuất bản theo nhóm (inline cloze cần dạng điền từ + đúng 1 marker `____`), route PUT/DTO trả và lưu `groups` (#420 phase 2–3, #424)
- Trang soạn đề thư viện admin theo bố cục Quiz Builder hai cột: cây điều hướng Part → Nhóm câu → Câu đánh số fold theo số câu thật, thẻ Part có tab Nội dung/Câu hỏi, thẻ Nhóm có tab Hướng dẫn/Thiết lập/Câu hỏi, hàng câu thu gọn kèm chip tóm tắt, panel "Kiểm tra đáp án" chỉ đọc có jump tới câu, thanh hành động Lưu part/Kiểm tra đáp án (#424)
- Editor dùng chung mở rộng (optional, web không đổi hành vi): `AnswerKeyGrid` hàng câu thu gọn + `qStartOverride` + ô giải thích từng câu, `QuestionKeyEditor` prop `view` tách hướng dẫn/khỏi câu hỏi, `CardControls`, `questionSummary`; ClozeEditor Apply giữ `explanation`/`answerSet`/`type`/`pin` (cả table-grid) (#424 phase 1)

### Fixed
- Editor soạn đề (cloze + tablecomp): `segmentsToItems` không còn merge `explanation`/`answerSet`/`pin`/`type` theo vị trí index — chèn/xóa blank giữa chuỗi không còn bám nhầm metadata của câu khác; metadata theo nội dung đáp án, trùng đáp án map theo thứ tự, sửa lỗi chính tả đáp án không mất giải thích (#425)
- Admin library: `parseGroups` nhóm câu corrupt được log kèm lý do + DTO gắn cờ `groupsCorrupt`; PUT ghi đè groups corrupt (rỗng hay soạn lại) thiếu cờ tường minh `discardCorruptGroups` bị chặn 409 `GROUPS_CORRUPT`; cờ trên đề đã sạch → 409 `GROUPS_NOT_CORRUPT`; đề có part groups corrupt bị chặn xuất bản; UI part có banner cảnh báo + nút «Lưu đè nhóm hỏng» (#425)
- Library PATCH `status=ready`/publish với cột `questions` JSON corrupt (phần tử sai schema) trả 400 `NOT_READY` kèm issues có cấu trúc thay vì 500 TypeError — `toPartInput` parse `questions` fail-soft qua `assignmentQuestionSchema` như `groups` đã làm; trade-off ghi trong comment `parseQuestions` (toàn-mảng → `[]` thay vì lọc từng câu) (#426)
- Path lỗi `answerSet` vắt nhóm thống nhất 2 luật: superRefine của `libraryPartUpsertSchema` emit `["groups", gi]` (nhóm chứa câu đầu của khóa — parity `partIssues`), GroupCard hiển thị banner lỗi cấp nhóm (key `groups.{gi}`), `firstIssueFocusPlan` nhận key nhóm không field và mở đúng tab Câu hỏi của nhóm (#426)
- Trang soạn đề thư viện giảm work mỗi keystroke ở quy mô 4 part × 40 câu: `partInputFromValue` 4→1 lần/keystroke (memo per-slot `savedInputsBySlot` + helper thuần `effectivePartsFor` có unit test), `partValueFromDto` 3→0, khối derived 2.52→0.75ms; `useDeferredValue` tách ready-check/cây/bảng đáp án khỏi frame gõ; dirty-check memo baseline canonical string (bỏ stringify passage 20k mỗi render) (#426)
- E2E admin library bỏ đếm Tab cứng: vòng Tab trần 20 + `toBeFocused()` + assert thứ tự hàng đối chiếu chính cây điều hướng, scroll assert theo row id ổn định `#group-p1-1-q1`; `fillQuestionRow` (reading + listening) scope hàng theo `#${slot}-q${index}` thay `.nth()` toàn trang — không giảm số assertion (#426)
- `normalizeQuestions` của form thư viện không còn strip `explanation`/`answerSet` khi lưu part — trước đó mọi lần mở+lưu part đều mất im lặng 2 field này (#420 Task 4.4, #424)
- Lỗi soạn đề được bắt và sửa trong đợt e2e mới: scroll race khi nhảy tới câu (rAF trước commit), panel Kiểm tra đáp án jump sai hàng nhóm ≥2, editor phẳng hiển thị "Câu 14" thay vì số fold, sidebar admin tràn ngang 375 (#424)

### Added
- Câu hỏi đề IELTS nhận 2 trường optional mới `explanation` (giải thích rich text sau khi nộp) và `answerSet` (khóa tập đáp án không thứ tự, IELTS "Choose TWO") trên `assignmentQuestionSchema` + interface `AssignmentQuestion` dùng chung cho assignment_prompt lẫn library_test_part — optional không default nên câu cũ giữ nguyên shape, dirty-check web không lệch; payload student vẫn chỉ gửi `{stem, opts, type, pin}` nên `explanation`/đáp án không bao giờ tới client học viên trước khi nộp (#420 PR1)
- `gradeQuiz` chấm các câu cùng `answerSet` như một tập không thứ tự bằng khớp hai phía cực đại (Kuhn, deterministic theo index tăng dần — cùng input luôn ra cùng verdict mỗi câu, trang review chấm lại khớp chấm lần đầu); câu không có `answerSet` chấm y như cũ; 12 test mới (8 grader + 4 schema) phủ hoán vị, alts giao nhau, đường tăng, tập trộn (#420 PR1)

### Docs
- Plan `plans/261022-1329-library-question-groups/` qua gate validate (30 claims) + red-team (16 findings, 15 apply) và 3 lần kongming counsel — chi tiết trong `## Red Team Review` của plan.md (#420)

## 2026-10-22

### Added
- E2E cho cổng quản trị (plan #413 phase 7): 3 spec Playwright mới — `admin-auth.spec.ts` (admin vào được shell; teacher/student bị chặn ở admin origin `login?error=NOT_ADMIN`; admin bị chặn ở web + cổng học viên; sign-up admin origin email ngoài `ADMIN_EMAILS` bị từ chối), `admin-library-reading.spec.ts` (tạo đề Reading 3 passage đa dạng dạng câu: tfng chip, headings có option bank, mcq → xuất bản → sửa header → hạ nháp → xóa) và `admin-library-listening.spec.ts` (4 section, upload fixture mp3 sinh trong test → `<audio>` GET 200 đúng Content-Type → xuất bản bị chặn khi thiếu audio → xóa test → API audio 404); helper seed admin qua API + khóa DB `role='admin'`, `email_verified=1` (#413)
- Docs đồng bộ cổng quản trị: boundary map + quy tắc "admin ngoài kernel tree" trong `docs/system-architecture.md`; runbook thêm origin `admin.<domain>`, binding `ADMIN_ORIGINS`/`ADMIN_EMAILS`, quy trình cấp admin đầu tiên, bucket `library-audio` và kiểm domain custom; `docs/codebase-summary.md` + `docs/project-roadmap.md` đánh dấu mini project admin (#413)
- Migration `0042_syllabus_class_pointer_reconcile`: UPDATE idempotent same-org chữa con trỏ lớp ↔ giáo trình lệch về đúng bản copy, không xoá dòng (#394)

### Changed
- Refactor tạo và gán syllabus (issue #394): tách bạch **Template** và **Giáo trình của lớp** ở API/service/web — template là `syllabus.class_id IS NULL`, giáo trình của lớp là bản copy có `class_id`; `syllabus.class_id` là nguồn sự thật duy nhất của quan hệ lớp ↔ giáo trình, `class.syllabus_id` chỉ còn là cột dẫn xuất ghi qua `apps/server/src/lib/syllabus-curriculum.ts`. Route mới theo ngữ cảnh `/api/syllabus-templates/...` và `/api/classes/:id/curriculum/...` (route `/api/syllabi/...` cũ đã gỡ hẳn ở phase 8, #401); nhập trùng trả **409** thay vì 500. Web dùng chung `TemplatePicker` có preview cho tạo lớp và gán sau, class detail đọc giáo trình qua hook `useClassCurriculum` (#394)

### Fixed
- Layout form trong Modal dính field: thân modal thêm `[&>form]:flex [&>form]:flex-col [&>form]:gap-4` tại `apps/web/src/components/ui/modal.tsx` để form con trực tiếp tự động nhận nhịp gap 14px (1rem gap-4); Field đổi từ `gap-1` sang `gap-2` (7px = 0.5rem) tạo phân cấp rõ ràng label→control (7px) < field→field (14px); bọc TemplatePicker tránh khoảng hở kép aria-live; dọn 9 wrapper trạng thái với `empty:hidden`, xoá margin thừa (`mb-3`) và class layout trùng; bổ sung test khoá hợp đồng `modal.test.tsx`, `field.test.tsx` và E2E `modal-form-spacing.spec.ts` đo DOM thực tế trên 3 viewports (#416)
- Thư viện đề cổng quản trị (apps/admin): so sánh snapshot giá trị đã gửi trước khi dọn draft part hoặc reset dirty header khi save thành công; nếu người dùng gõ thêm ký tự trong lúc mutation đang xử lý trên mạng, draft được giữ lại với dirty=true, không bị đè mất khi form remount và useBlocker tiếp tục cảnh báo rời trang (#418)
- Dashboard học viên (Tổng quan các lớp + khối "Buổi tới" ở chi tiết lớp): buổi hôm nay đã qua giờ kết thúc (ngày + giờ bắt đầu + thời lượng, giờ VN) không còn bị server trả làm "Buổi tới" — `loadNextSession` nhận `now`, bỏ qua buổi đã hết giờ và chọn buổi kế tiếp trong ngày (đồng bộ `isLessonEnded` client từ #393); nếu không còn buổi hợp lệ thì ẩn "Buổi tới". Phép tính end-time gom về helper chung `vietnamSessionEndMs` (`@teacher-os/api/vietnam-date`) dùng chung server + client, không đổi contract/API (#395)
- Harness `pnpm design:compare` chạy xanh lại từ đầu tới cuối (trước đó exit 1 ở bước seed với `no org yet, waiting for bootstrap`): seed đồng bộ trên sự kiện thật `GET /api/kernel` (observer + rescue goto khi client abort 15s) thay vì blind-poll DB ~21.75s; harness tự chọn **free port mỗi run** (API/WEB/STUDENT/DESIGN) — hết xung đột với worktree AI song song/dev stack từng khiến signup đi vào API của worktree khác; cleanup kill cả process group + SIGTERM/SIGHUP handler (hết orphan chiếm port), redact `token=` trong log dump, seed-fail in log stack (api/web/student); screen `t-attendance` bỏ click tab `Buổi học` đã bị #391 merge (chụp default Sessions & practice, không mutate check-in) (#397)
- Cặp ảnh `t-attendance` khớp trạng thái giữa design v2 và app: app chụp đúng **modal điểm danh** (trước đó chụp tab mặc định) qua `data-testid="session-attendance-open-{index}"` mới trên link mở modal — non-mutating, được guard đo zero-POST `/check-in` trong harness (`nonMutating` flag + FAIL nếu có POST); seed so sánh thêm học viên thứ 2 (Nguyễn Thu Hà) vào lớp chính để buổi nhóm render link và tắt nút commit check-in 1:1 từng bị mutate seed giữa các viewport; `capture.mjs` tự xoá `errors.log` khi run sạch, không còn FAIL ảo từ file stale (#403)

### Removed
- Route alias syllabus từ #394: `GET/POST /api/syllabi`, `/api/syllabi/:id/{modules,replace-content,remove}`, `/api/classes/:id/{import-syllabus,remove-curriculum}` gỡ hẳn — chỉ còn route ngữ cảnh `/api/syllabus-templates/...` và `/api/classes/:id/curriculum/...` (phase 8, #401)

### CI/Infra
- Biome gate local hết tự mutate: `pnpm check` giờ là `biome check .` (read-only — không còn sửa file ngoài phạm vi khi chạy), autofix chủ động tách sang `pnpm check:fix`; exclude `plans/reports/**/*.html` (artifact report sinh tự động) khỏi biome + migrate `rules.recommended` → `rules.preset` (hết deprecation `biome.json`); format-only `apps/e2e/devserver-watchdog.mjs` (formatter error chặn gate read-only). CI quality (biome/test/check-types/build) bật thêm cho push + PR vào `develop` — develop không còn merge lúc gate đỏ im lặng; contract test khóa cấu trúc trigger `[main, develop]` + root check non-mutating; AGENTS.md đồng bộ (local gate vẫn là gate chính, remedy develop-đỏ-lỗi-format = `pnpm check:fix`) (#409)

### Docs
- Dọn 3 comment còn trỏ route alias `/api/syllabi/...` đã gỡ (`contracts.ts` invoiceCreateSchema, `kernel.ts` POST /invoices, `student.ts` quizWriteGuard) sang route thay thế `POST /api/syllabus-templates`; comment quizWriteGuard trỏ precedent bodyLimit đúng file `syllabus.ts` (trước đó trỏ sai `kernel.ts`) (#406)

---

## 2026-10-21

### Added
- Hàng chờ chấm bài Writing/Speaking cho giáo viên (`/grading`, `GET /api/grading`) kèm mục điều hướng **Chấm bài** trong nhóm IELTS trên sidebar: hợp nhất cả bài giao theo lớp (`mode='assignment'`) và bài tự luyện (`mode='practice'`, nhãn `Luyện tập`), bộ lọc URL (`?q=&mode=&skill=&status=`) có đếm chip chéo nhóm và ô tìm kiếm debounce 300ms; đồng bộ nhãn bài tự luyện chưa chấm ở Lịch sử và catalog học viên về **Chờ chấm** (#383)

### Changed
- Trang chi tiết lớp của giáo viên (`/classes/$classId`) kéo về đúng bố cục **design v2**: header còn 2 action ("Giao bài tập" + "Sắp xếp buổi" — disabled khi lớp chưa có giáo trình), bỏ dòng lead (học phí chuyển hiển thị ở tab **Học viên** cùng nút `+ Thêm học viên vào lớp`/`Sửa` học phí), 4 thẻ stat thay 6, gộp tab **Buổi học + Bài tập** thành **Sessions & practice** (mặc định, lưới 2 cột: card buổi học với thanh điểm danh "đã điểm danh/vắng/chưa" + accordion bài đã giao) và tách tab **Giáo trình** riêng; giữ tab Từ vựng/Ghi chú; URL `?tab=sessions|assignments|roster` cũ vẫn mở đúng tab; dọn 6 chỗ class chết `text-foreground-2`/`bg-muted/40/30`; primitive `Button` tách `buttonVariants` dùng chung cho link (không đổi hành vi) (#391)
- Trang chi tiết lớp của học viên (`/classes/$classId`) đồng bộ theo **design v2** (`StudentClass.tsx`): thêm banner việc cần làm (`TodoBanner`) khi còn bài `class_assignment` chưa nộp, thẻ thông tin lớp `<dl>` 2→4 cột kèm thanh tổng hợp (`ClassInfoCard`), header `h1` `text-2xl md:text-3xl font-semibold` + `Badge` trạng thái + nút `Nhắn giáo viên`, sửa vòng `RingStat` sang token `stroke-muted`/`stroke-primary`, bổ sung primitive `Tabs`/`Badge`/`AvatarInitials` cho `apps/student`, chuyển hành trình buổi học sang timeline dọc 32px (`ClassLessonList`), danh sách bài tập sang bảng `ClassAssignmentTable`, giáo trình sang icon tròn `Check`/`CircleDashed` và bạn cùng lớp sang avatar tròn `size-8` (#389)
- Gộp luồng từ vựng của học viên (`apps/student`) về một đường dẫn canonical duy nhất **`/practice/vocabulary/*`** (hub đầy đủ, deck detail, session, courses, course detail); `/vocab` và `/vocab/*` cũ redirect (`replace: true`) sang path tương ứng và giữ nguyên query (`?course=`, `?mode=`, `?q=`); bỏ mục điều hướng riêng **Từ vựng** trên sidebar học viên, truy cập thống nhất qua **Luyện tập › Vocabulary** (#387)
- Redesign giao diện **v2** cho app giáo viên và app học viên: **light là theme mặc định** (dark là override, toggle giữ nguyên semantics), accent cam bỏ — **hành động chính = mực** theo bảng shadcn neutral oklch, font **Geist / Geist Mono Variable** self-host, thang chữ về rem mặc định Tailwind (base 14px). Shell đổi sang layout `sidebar-07` dùng chung hai app; thêm search toàn cục ⌘K (command palette) (#378)
- Trang mới/khoác mới theo v2: catalog Luyện tập (Practice) 5 kỹ năng, Lịch sử làm bài (History), Trang bạn học (Classmates); DataTable, Badge/TuitionBadge, PageHead, Modal, chip lọc theo token v2; trạng thái = chấm emerald/amber, quá hạn/lỗi = đỏ destructive; màn chấm bài giữ riêng cặp màu verdict (#378)
- Database: migration `0041_known_ink` (#378)

### Fixed
- Bài viết Writing chứa HTML (`<p>…</p>`, entity `&amp;`…) từ seed hoặc dữ liệu cũ không còn hiện thẻ HTML thô trên màn chấm giáo viên (`/grading/$attemptId`) và màn kết quả học viên (`/learn/quizzes/attempt/$attemptId`): server chuẩn hoá HTML sang plain text khi đọc kèm bản đồ offset hai chiều `rawStart`/`rawEnd` (`essayToPlain`, `toEssayView`), giữ nguyên lưu trữ offset raw trong DB và căn khớp vị trí highlight `mark[data-n]` + ghi chú inline `essay-inline-note` cũng như số từ `countWords` (#382)
- Tab **Hành trình học** ở trang chi tiết lớp học viên: buổi còn `status = upcoming` nhưng đã qua giờ kết thúc (ngày + giờ bắt đầu + thời lượng, giờ VN) vì giáo viên chưa check-in giờ hiện badge **Đã kết thúc** thay vì "Sắp tới", không bao giờ bị gán "Buổi tới" (client-side `isLessonEnded` + `findNextLessonId` nhận `now`); thẻ Tổng quan đồng bộ; dữ liệu `date` null/time lỗi giữ nguyên hiển thị cũ, không đổi API/DB (#393)

### Removed
- `VocabPracticeCatalog` (lưới deck rút gọn trùng lặp tại `/practice/vocabulary`), thay bằng hub từ vựng đầy đủ (#387)
- Toàn bộ alias token v1 (`text-meta`, `text-hot`, `bg-surface`, `neu*`, `font-display`, `accent-on/soft/hover/active`, `line*`, `chip`, spacing `--space-*/--gap-*`…) khỏi `globals.css` và markup — mọi UI giờ dùng trực tiếp utility shadcn v2 (#378)

---

## 2026-10-20

### Fixed
- Dashboard giáo viên: giờ học ở **Lịch hôm nay** / **Lịch sắp tới** dùng `text-lg tabular-nums` thay token 40px và cột giờ co theo nội dung (`auto` + `min-w-[5ch]`), hết tình trạng chữ `19:00` đè lên tên lớp; tên lớp dài xuống dòng trong cột của nó; tiêu đề section xuống `text-xl` đúng thứ bậc design; dòng meta chỉ nối phần có giá trị — lesson thiếu topic hết dấu `·` treo cuối (#373)

## 2026-10-10

### Changed
- Nút chuyển giao diện Sáng/Tối (topbar giáo viên, shell + các trang đăng nhập học viên) đổi từ pill chữ "Tối/Sáng" sang **switch icon**: núm tròn màu mực trượt 150ms mang icon mặt trăng (tối) / mặt trời (sáng), hai icon nền mờ hai đầu; semantics chuyển sang `role="switch"` + `aria-checked` để screen reader đọc được trạng thái. Logic lưu theme và đồng bộ giữa tab giữ nguyên (#356)

## 2026-10-09

### Changed
- Redesign giao diện app giáo viên (`apps/web`) và app học viên (`apps/student`) theo design mới: **dark là theme mặc định** với toggle Sáng/Tối lưu lựa chọn (không nháy khi reload nhờ script chống nháy), accent chuyển sang **cam**, font mới **Inter Tight + DM Mono** (self-host), tiêu đề lớn extrabold có kicker mono, card viền mảnh nền nổi, input nền chìm, trạng thái đơn sắc + cam — đỏ chỉ dành cho nút phá hủy (#349)
- Toàn bộ trang giáo viên (dashboard, lớp, học viên, lịch, giáo trình, hồ sơ, báo cáo, bài tập, đề thi, chấm bài, học phí) và app học viên (tổng quan, làm bài, kết quả, học phí, onboarding, đăng nhập) khoác ngôn ngữ thị giác mới; danh sách lớp đổi từ bảng sang lưới card; shell học viên đổi sang header một hàng (#349)

---

## 2026-10-08

### Added
- Hồ sơ học viên, tab "Học phí": thêm Tổng học phí / Đã đóng / Còn lại tính theo học phí các lớp đang học (cộng dồn nhiều lớp) và bảng theo lớp; trước đó chỉ liệt kê hóa đơn nên không biết học viên còn phải đóng bao nhiêu (#347)
- Trang chi tiết hóa đơn `/tuition/<id>`: click (hoặc Enter/Space) vào dòng hóa đơn ở Doanh thu hoặc tab "Học phí" của hồ sơ học viên để xem đầy đủ thông tin (mã, loại, hạn, phương thức, ghi chú, số tiền đã thu/còn lại, học viên/lớp), QR + link thanh toán và lịch sử giao dịch ngân hàng đã khớp; nút trong dòng vẫn hoạt động như cũ, filter kỳ `?ky=` được giữ khi quay lại danh sách (#345)
- API mới `GET /api/invoices/:id/transactions`: lịch sử giao dịch ngân hàng đã khớp của một hóa đơn (org-scoped, không trả payload raw/định danh nội bộ) (#345)

## 2026-10-07

### Added
- Chấm Writing: giáo viên bôi đen từ/cụm từ trong bài để highlight và ghi chú (lưu ngay, sửa/xoá trong danh sách dưới bài); học viên thấy highlight đánh số và ghi chú ở màn kết quả khi bài đã có điểm (#332)

### Changed
- Màn kết quả học viên: bài Writing đã chấm hiện 2 khung (bài viết bên trái | "Kết quả chấm của giáo viên" bên phải dính khi cuộn); ghi chú của giáo viên hiện ngay sau đoạn được highlight thay cho danh sách riêng dưới bài (#336)

### Fixed
- Trạng thái học phí hiển thị đúng số tiền còn lại khi hoá đơn được thanh toán một phần: tab Học viên trong lớp tính nợ theo ledger đã nhận (trước đó hiện nguyên số tiền gốc), /tuition và hồ sơ học viên kèm nhãn "còn Xđ" cạnh badge (#340)

### Removed
- Gỡ trang riêng `/payments` và mục sidebar "Nhận học phí" — liên kết tài khoản ngân hàng (SePay Bank Hub) chuyển vào trang Hồ sơ `/profile` (card "Nhận học phí qua chuyển khoản", sau card Google); đường vào qua avatar → Hồ sơ (#338)

## 2026-10-06

### Added
- Nhận học phí qua VietQR (#320): giáo viên liên kết tài khoản ngân hàng qua SePay Bank Hub tại trang riêng `/payments` (sidebar "Nhận học phí"); mỗi hoá đơn có mã chuyển khoản `TOS` + 8 ký tự và link công khai `/pay/<token>` kèm QR; tiền về tự cộng dồn qua IPN, đủ thì "Đã thu"; chuyển nhầm/không có mã vào hàng "Giao dịch chưa khớp" để gán hoặc bỏ qua; nút "Đối soát" kéo lại giao dịch 7 ngày của mọi tài khoản đã từng liên kết
- Portal học viên: khu "Học phí" trên trang chủ và trang chi tiết hoá đơn với QR (ẩn khi không còn nợ) (#320)

### Changed
- Tổng "Đã thu/Còn nợ" ở Học phí tính theo số tiền ledger đã nhận của hoá đơn chưa đóng; hoá đơn "Thu một phần" hiện badge riêng và cột số tiền dạng `đã nhận / tổng` (#320)

### Fixed
- Popup buổi học trên `/schedule` hiện đúng trạng thái từng học viên cho lớp legacy chưa có ngày: không còn chọn row theo UUID nhỏ nhất của cả khoá; chỉ học viên ở đúng buổi kế tiếp mới có Hủy/Sửa/Điểm danh và thao tác ghi vào đúng row đó; card lịch legacy hiện trạng thái đúng buổi trong tuần đang xem và ẩn ở tuần ngoài lịch lớp (#326)
- Không điểm danh được buổi chưa tới ngày: nút Điểm danh ẩn ở popup /schedule, và `POST /lessons/:id/check-in` + `POST /classes/:id/sessions/:date/check-in` trả 422 `future-session` (toast "Chưa tới ngày học — chưa thể điểm danh."); Hủy/Sửa buổi tương lai vẫn cho phép (#326)
- Backfill ngày cho dữ liệu legacy xếp theo trạng thái (completed → cancelled → còn lại) thay vì chỉ theo `createdAt`, CLI từ chối dump thiếu `status`, SQL kèm guard `status`, runbook Step B bổ sung truy vấn phát hiện dữ liệu đã backfill sai (#326)
- Test server của #320 gọi route `/api/kernel/settings` đã gỡ ở #324 → bootstrap org qua `/api/kernel` (#326)

---

## 2026-10-05

### Added
- Giáo viên xem và chấm bài Writing/Speaking học viên đã nộp từ tab Bài tập của lớp: trang chấm hiện đề + essay (số từ) hoặc phát file bài nói, chấm 4 tiêu chí IELTS (0–9, bước 0.5) với band tổng tự tính và nhận xét; sửa điểm được bất cứ lúc nào (#319)
- Màn kết quả học viên hiện band, điểm 4 tiêu chí và nhận xét của giáo viên ngay khi được chấm (#319)
- Tab Học viên ở chi tiết lớp: cột Học phí hiện badge trạng thái cùng nhãn-màu với trang Học phí (Chưa lập phiếu / Đã thu / Chưa thu + số tiền / Quá hạn + số tiền đỏ đậm); "Quá hạn" suy từ hạn đóng theo giờ VN, nhất quán giữa `/tuition`, hồ sơ học viên và roster (#325)
- Modal Tạo lớp cảnh báo realtime (không chặn submit) khi lịch đang chọn trùng thứ + giao giờ + giao khoảng ngày chạy với lớp đã tạo: liệt kê tối đa 3 lớp trùng (tên, thứ giao, giờ), tự ẩn khi đổi giờ/ngày hết trùng hoặc đang lưu; bỏ qua lớp legacy free-text/qua đêm và lớp đã hết buổi (window suy từ `skeletonOf`, không dùng cột `status` vacuous) (#315)

### Changed
- Trang Bài tập: bộ lọc "Phần thi" khi xem "Tất cả" kỹ năng giờ nhóm chip theo kỹ năng (Writing / Reading / Listening / Speaking) thay vì một hàng 12 phần thi trộn lẫn; chọn một kỹ năng vẫn chỉ hiện phần thi của kỹ năng đó
- Chip lọc kỹ năng/phần thi hiện badge số đề sẽ còn nếu bấm (đếm theo từ khoá đang gõ, có ở cả chế độ một kỹ năng); chip 0 đề vẫn full contrast, badge "0" báo trước ngõ cụt
- Bộ lọc trang Bài tập sống trong URL (`?q= &skill= &part=`): reload, back/forward và link chia sẻ giữ nguyên trạng thái lọc; ô tìm kiếm debounce 300ms lên URL để không rớt ký tự khi gõ
- Dưới `lg`: card bộ lọc gập mặc định thành hàng "Bộ lọc" kèm badge số filter đang áp dụng và đếm `n/m đề`; desktop luôn mở như cũ

### Fixed
- Tab Bài tập ở chi tiết học viên hiện bài đã giao qua flow Giao bài tập (gộp với bài chấm legacy, sắp theo hạn tăng dần) thay vì luôn trống (#318)
- Bộ chip lọc có ngữ cảnh nhóm cho screen reader (`role="group"` + `aria-label` "Kỹ năng" / "Phần thi — <kỹ năng>"); badge đếm ẩn với AT để accessible name chip ổn định cho voice control và e2e selector exact

### Removed
- Gỡ trang Cài đặt (`/settings`) và API `/api/kernel/settings` (GET/PUT/POST) cùng contract `workspaceSettings*` — chưa tính năng nào dùng workspace settings (chỉ chính trang này ghi/đọc); helper `getApiBaseUrl()` tách sang `lib/repos/api-base-url.ts` cho `invitations` dùng tiếp. Bảng DB `workspace_settings` giữ nguyên (không migration), khôi phục bằng revert (#321)

### CI/Infra
- Thêm suite Vitest cho `packages/api` (script `test` + `vitest.config.ts`): unit `grade-quiz` (alt separator `" / "`, pin NFC/NFD), `infer-question-types` (TFNG biên, 8 case), `word-count` (emoji/CJK/hyphen); mở rộng integration `student-quiz.test.ts` của server: IDOR cross-org qua `x-student-org-id`, start race (1×201 + 1×200 cùng attemptId, 1 row), answer value >500 ký tự, `q` âm/lẻ/ngoài range, `json_quote` round-trip, raw JSON key `"3.0"` regression (#313)

### Docs
- Scenario report 42 case cho quiz attempt lifecycle, coverage matrix trước/sau và QC UAT docs (`plans/261002-1409-scenario-test-cases/`, `plans/261002-0406-uat-squad-round/reports/qc-test-cases-ak-scenario-2026-10-02.md`) (#313)

## 2026-10-02

### Added
- Trang làm bài học viên có màn nộp bài Speaking: đề hiển thị đúng theo part (câu hỏi Part 1/3, cue card Part 2) kèm hướng dẫn của giáo viên và card "Hướng dẫn làm bài"; học viên kéo thả hoặc chọn 1 file audio/video (MP3, M4A, WAV, WEBM, OGG, MP4, MOV, tối đa 50 MB) có thanh tiến trình, nghe/xem lại, thay hoặc xoá file; nút "Nộp bài" chỉ mở khi đã có file (server cũng chặn); màn kết quả hiện "Bài nói của bạn" và nghe lại được thay cho score card 0/0 (#305)
- Portal học viên: card "Lớp học của tôi" hiện giáo viên (avatar, tên, email); bấm card lớp đã tham gia mở trang chi tiết lớp `/classes/:classId` gồm thông tin lớp, giáo viên (link email), danh sách buổi học của chính học viên (Đã học / Sắp tới / Vắng / Đã huỷ, đánh dấu buổi tới) và bài tập của lớp; endpoint `GET /api/student/classes/:classId` chỉ trả cho học viên đang học lớp đó. Mục "Trang chủ" ở sidebar thành link (#307)
- Trang làm bài học viên có ô nhập bài viết cho đề Writing: autosave như các dạng câu hỏi (reload có dialog tiếp tục), đếm từ trực tiếp với mục tiêu Task 1 (150) / Task 2 (250) — thiếu từ chỉ cảnh báo không chặn nộp; màn kết quả và trang soi bài hiện lại bài đã nộp kèm số từ thay cho score card 0/0 (#304)
- Answer-key grid cảnh báo các câu bị suy luận thành True/False/Not Given và có nút đặt dạng cho cả cụm câu chỉ bằng một lần bấm (#303)

### Changed
- Thanh điều hướng câu hỏi bỏ hàng tab nhóm "Questions X–Y", hiện toàn bộ số câu theo thứ tự và trải full chiều ngang màn hình; ở màn đọc chia đôi thanh nằm dưới cả hai pane, dưới `lg` giới hạn 30% chiều cao màn hình và cuộn khi đề dài (#303)

### Fixed
- Trang làm bài/soi bài và preview mô phỏng của giáo viên: câu True / False / Not Given nằm trong đề dạng điền chữ (note, sentence completion…) mà không khai dạng riêng và không có chỗ trống `____` giờ hiện đủ radio TRUE / FALSE / NOT GIVEN (hoặc YES / NO / NOT GIVEN) thay vì chỉ in đề bài không có chỗ trả lời; đề cũ và bài đang làm dở tự đúng, không cần migrate dữ liệu (#303)

### CI/Infra
- Bucket R2 private `media` bind vào Worker server (`MEDIA`) và migration 0032 thêm 5 cột `media_*` trên `quiz_attempt`; release đầu cần bật R2 trên tài khoản Cloudflare và cấp quyền "Workers R2 Storage: Edit" cho token deploy (xem runbook) (#305)
- Migration 0031 thêm cột `essay` (`text DEFAULT '' NOT NULL`) trên `quiz_attempt` cho bài Writing; cùng 0032 đều additive-only, runbook cập nhật bước backup D1 và bảng rollback-safety 0026–0032 (#304, #305)

## 2026-10-01

### Added
- Trang xác nhận email sau verify cho cả teacher và học viên: bấm link trong mail landing về `/verify-email` của đúng cổng (card trạng thái + gửi lại link khi hết hạn) thay vì response trần của API (#297)
- Quên mật khẩu qua email cho cả hai cổng (#292): teacher ("Forgot password?" trên login) và học viên ("Quên mật khẩu?") xin liên kết đặt lại tại `/forgot-password`; link trong mail (token 1 giờ, thu hồi mọi session khi đổi) đưa về `/reset-password` của đúng cổng đã xin; mail gửi nền qua `waitUntil` để response không phân biệt email có/không tài khoản, chỉ gửi khi role khớp cổng đích; token được che trong log HTTP server và xóa khỏi URL sau khi vào trang

### Changed
- Trang làm bài/soi bài: intro có các khối "Questions X–Y …" được tách và hiển thị instruction ngay trên đúng nhóm câu đó (kể cả đề cũ không khai dạng từng câu); intro không có marker giữ hiển thị như cũ (#301)

### Fixed
- Student đăng ký xong không nhận được mail kích hoạt tài khoản (#293): workflow deploy chỉ truyền 5 biến vào Alchemy nên worker luôn rơi về `MAILER_IMPL=log` (chỉ in mail ra console). Giờ `RESEND_API_KEY`, `MAILER_IMPL`, `MAIL_FROM` được truyền từ GitHub environment tương ứng

### CI/Infra
- `deploy.yml` và `deploy-staging.yml` truyền `RESEND_API_KEY` (secret), `MAILER_IMPL` và `MAIL_FROM` (variable) vào bước `alchemy deploy` (#293)

### Docs
- Runbook: cách đặt biến mail trên GitHub environment `production`/`staging` và cảnh báo `MAIL_FROM` thiếu `>` (#293)
- Plan quên mật khẩu qua email (#292)

## 2026-09-30

### Added
- Redesign trang làm bài quiz học viên theo cấu trúc đề thi thật (#286): đề reading chia 2 pane cạnh nhau ở viewport ≥ lg (bài đọc trái, bài làm phải, mỗi pane cuộn độc lập; màn hẹp xếp chồng 1 cột như cũ) áp cho cả take lẫn review screen; mỗi cụm câu hỏi có header `Questions X–Y` + nhãn dạng bài + instruction chuẩn IELTS đặt ngay phía trên cụm thay vì gom 1 khối ở đầu trang
- `type` per-question (optional, fallback `prompt.type`) trong contract authoring + payload student (#286): giáo viên trộn nhiều dạng câu trong 1 prompt qua select dạng bài từng hàng trong answer-key grid (widget/answer key thích ứng theo type câu); câu T/F/NG nhét trong prompt cloze giờ có pill lựa chọn (hết lỗi không có chỗ nhập đáp án)
- `QUIZ_TYPE_DISPLAY` + `quizTypeDisplay()` trong `packages/api/contracts` (#286): map type → label + instruction EN chuẩn IELTS dùng chung authoring/take/review, type lạ fallback không crash
- Option bank hiển thị khi type đề HOẶC bất kỳ câu bankable qua helper dùng chung `optionBankKindFor()` (#286) — cụm bankable trong prompt không-bankable không còn "choose from the option bank" mà thiếu bank

### Added
- Rich text cho luồng tạo bài tập: 7 field soạn nội dung (5 Textarea `PromptComposer`: prompt writing/passage/transcript/prompt speaking/note + intro `QuestionKeyEditor` + description `TestHeaderForm`) chuyển sang Tiptap v3 — toolbar In đậm/In nghiêng/Gạch chân/Danh sách/Liên kết, placeholder tiếng Việt, autosave draft giữ nguyên; `cuePoints` giữ plain text (semantics mỗi dòng 1 ý) (#280)
- `richTextField` trong `packages/api/src/rich-text.ts`: cap nội dung đo trên plain text đã strip thẻ + collapse whitespace, raw cap ×2.5 bảo vệ vận chuyển — contract zod `.strict()` và cột SQLite giữ nguyên shape string
- `RichTextBody` — render sink duy nhất đi qua DOMPurify (allowlist thẻ/attr chặt, hook ép `a` mở tab mới `rel="noopener noreferrer"`); hàng plain cũ tự phát hiện và render y hệt trước kia (pre-line/pre-wrap), không data migration
- Adapter `normalizeLegacyRichText` tại 3 cửa nạp editor (restore draft `/assignments/new`, slot draft test-builder, bank-edit `composerFromPrompt`) — escape + `\n`→`<br>`, chống mất xuống dòng vĩnh viễn khi sửa draft/hàng cũ
- E2E `rich-text-content.spec.ts`: bold persist qua save/reload, payload XSS (`<img onerror>`) lưu được nhưng vô hiệu khi render, multi-line giữ xuống dòng qua editor round-trip
- Luồng học viên làm bài + xem lại bài làm trên student portal (#283): route `/learn/quizzes/:assignmentId` (paper 1 cột + navigator footer + autosave debounce 600ms drain-before-submit + mirror localStorage resume), trang kết quả `/learn/quizzes/attempt/:attemptId` (Điểm + đúng/sai/bỏ qua) và trang soi chi tiết `.../detail` (verdict chip + Đáp án + Giải thích từ snapshot)
- Bảng `quiz_attempt` (migration 0030): snapshot đề lúc start (đề đổi sau khi giao không ảnh hưởng bài đang làm/chấm), answers JSON map autosave atomic `json_set`, unique `(assignmentId, studentId)` — 1 lượt/lượt giao; `class_assignment_target.submittedAt` được stamp khi nộp (đóng non-goal #208)
- 6 endpoint `/api/student/*` quiz/attempt trong `studentRoutes()` (requireStudent + CSRF Origin/Content-Type guard + body cap); grading pure fn server-side (normalize + alts " / "); payload take không chứa answer key — leak-check 3 lớp trong e2e `student-quiz-take-review.spec.ts`
- Renderer paper dùng chung dời về `@teacher-os/ui` (`ClozeStemText` respec interactive — width theo value học viên, không theo answer key; `PinOverlay` + optional answers/onAnswer; `OptionBankList`; `lib/cloze`, `lib/rich-text-sanitize`) — web chuyển import sạch, không shim
- Tab "Làm thử & Soi bài" trên preview giáo viên `/assignments/preview` (#285): đề auto-graded reading/listening (bank `?id=` lẫn draft sessionStorage) có segmented control 2 tab — giáo viên làm bài tương tác (cloze/radio/pin như học viên), nộp → review chấm client-side bằng `gradeQuiz` (score card + verdict chip + Đáp án + thay thế + Giải thích từ note), "Làm lại" reset; không lưu, không API, take render từ questions đã strip key (mirror leak contract server), state lift ở route nên đổi tab không mất bài làm, đổi đề tự reset qua `simKey`
- "Xem trước" đề đã lưu theo góc nhìn học viên (#282): nút "Xem trước" cho đề đang chọn ở `/assignments` điều hướng đến trang preview riêng `/assignments/preview?id=` hiển thị đúng như học viên nhìn thấy; e2e mở rộng `assignment-bank.spec.ts`

### Changed
- Quiz logic + renderer extract dùng chung: `gradeQuiz`/`quiz-parts` dời về `packages/api/src/lib/`, 6 quiz render component (quiz-paper/question-item/review-item/navigator/score-card/compact-list) dời về `@teacher-os/ui/components/quiz/` — pure move, cutover server/student sạch không shim (#285); `AttemptScoreCard` bỏ router Link student, nhận `action?: ReactNode` (route student tự compose Link giữ nguyên UX); `QuizNavigator.verdicts` unify number-key
- 11 gate "có nội dung" (`.trim()`) đổi sang `isEmptyRichText` — `<p></p>` bị coi là rỗng ở nút lưu, autosave skip, gate `ready` server 400 trên POST create; 3 superRefine gate (writing prompt, reading passage, speaking part1) tương tự
- Trần draft store 200KB → 512KB (HTML inflation ×2.5) + `console.warn` khi skip thay vì im lặng
- Word count passage/prompt đếm trên plain text trích từ HTML (`htmlToPlainText` chèn `\n` ranh giới block)
- Preview giáo viên/học viên + tab Lớp học render rich qua `RichTextBody`; chip "Chèn câu lệnh chuẩn" nhận diện hint đã có qua plain text (không confirm oan lần 2)

### Fixed
- Kernel snapshot `parseQuestions` + bridge `composerFromPrompt` giờ forward `type` per-question (#286): trước đó edit/Apply đề trộn dạng qua test-builder xoá âm thầm toàn bộ type đã soạn (data loss)
- PATCH `/api/assignments/prompts/:id` mirror validation của create cho per-question type: type câu phải thuộc catalog part, answer-choice kiểm theo type hiệu dụng của câu (#286)
- E2E full-test builder: đợi URL edit thật sau "Tạo bộ đề" — regex cũ `/tests/[^/]+` khớp cả `/tests/new` khiến "Xem trước" đua với navigate của submit đang treo (#280)

## 2026-09-28

### Added
- IELTS Full Test Builder: soạn bộ đề trọn vẹn (`/assignments/tests/new`) ghép nhiều part thành một đề — header (title/time limit/preset 4 kỹ năng/collection/group), outline số câu chạy liên tục, mỗi slot gán 1 part từ ngân hàng hoặc soạn mới ngay trong builder (composer khóa skill/part), autosave bản nháp riêng; entity `assignment_test` + `assignment_test_part` (unique theo slot, `qStartOverride` nullable) trong snapshot kernel
- Đánh số câu liên tục 1–40 qua `computeTestRanges` (`apps/web/src/lib/test-ranges.ts`) — nguồn số duy nhất cho outline/preview/soát đáp án; contract test source-parse cấm `qStartOf` (số tĩnh 1/14/27 của catalog part) trong code test-builder
- Full-test preview (`/assignments/tests/preview`): render trọn bộ đề đúng format đề thi (READING PASSAGE 1–3, Questions 1–40, time limit) bàn giao qua sessionStorage — không hiển thị đáp án
- Answers Checking trong builder: View All Answers (grid số câu tuyệt đối), paste key 40 dòng (`1. TRUE` / `1. Car / Cars`), Compare diff match/mismatch, Apply ghi đè answer/alts thẳng vào prompt gốc từng part (idempotent — chỉ câu thực sự khác)
- Extensibility 3 kỹ năng còn lại chỉ là config: slot layout render từ `ASSIGNMENT_TEST_PRESETS` trong `packages/api/src/contracts.ts` (Listening 4 section, Writing 2 task, Speaking 3 part) — unit test 4 preset khóa hành vi này
- E2E full-flow `assignment-test-create.spec.ts`: tự seed 2 part reading, soạn part thứ 3 inline, soát đáp án 2 mismatch → sửa → Apply, preview 1–40 không lộ key, reload giữ nguyên bộ đề + key đã ghi

### Changed
- Card lịch dạy trên `/dashboard` (section "Lịch hôm nay" & "Lịch sắp tới") hiển thị gọn: chỉ còn tên lớp + dòng meta `time · dur' · type · topic`; bỏ avatar chữ-cái-đầu của lớp và toàn bộ danh sách học viên trong card — mọi buổi học có trong data đều hiển thị card kể cả khi thiếu student record (#278)
- Nút "Điểm danh" nhanh không còn trên dashboard; check-in vẫn đầy đủ ở class detail (tab "Buổi học") và modal `/schedule` (#278)
- Time limit của bộ đề để trống được (null = không giới hạn, hợp cho Speaking/Writing) — khớp contract `timeLimitSeconds` nullable; dạng gõ sai vẫn chặn kèm thông báo hướng dẫn

### Removed
- Drift-guard `kernel-runtime.contract.test.ts` bỏ positive pin yêu cầu dashboard phải có flow check-in (`useDirectKernelAction`/`void run`/`disabled={busy…}`), thay bằng negative pin theo hướng UI mới (#278)

### CI/Infra
- Script dev của web/landing/student đổi tên thành `dev:bare`; root `dev:web`/`dev:landing`/`dev:student` chuyển sang chạy qua `pnpm --filter <app>`, `dev:server` giữ turbo filter

## 2026-09-25

### Added
- Cloze click-to-blank cho 8 dạng completion (sent, note, summary, flowchart, form, notes, sent4, flow): dán đoạn văn → bấm vào từ để tạo chỗ trống đánh số, đáp án tự sinh từ từ được chọn, popover sửa đáp án/nhận thêm (`alt1 / alt2`); chế độ "Cú pháp thô" cho power user theo cú pháp H5P `*đáp án/alt*` với escape `\*` (#271)
- Soạn đề Table completion bằng lưới r×c trực tiếp: thêm/xóa hàng/cột, bấm nút gạch dưới để biến ô thành chỗ trống (nội dung ô thành đáp án); preview học viên render từng câu thành hàng có nhãn "Hàng h — Cột c" (#271)
- Preview học viên (cả draft lẫn trang ngân hàng) render stem chứa marker `____` thành text trước + ô điền (rộng theo độ dài đáp án) + text sau, các câu completion ghép liên tiếp tái hiện đoạn văn; đề cũ không marker vẫn hiển thị nguyên văn (#271)
- Pure helpers cloze (`parseClozeRaw`, `segmentsToItems`, `splitStemByMarker`, `countBlanks`, grid math) + test unit 56 case: token hóa 20.000 ký tự < 50ms, cap render 5000 từ kèm gợi ý rút ngắn (#271)

### Changed
- Marker `____` (≥4 gạch dưới) trong stem là quy ước nội bộ: đúng 1 marker hợp lệ, 0 marker hợp lệ (đề cũ + stem tablecomp được miễn marker), ≥2 marker báo lỗi tại hàng và chặn lưu; cap stem 500 / answer 200 / alts 500 / 40 câu mirror vào canSave — chặn trước khi gặp 400 "invalid body" không kèm thông tin (#271)
- "Áp vào câu hỏi" của cloze/tablecomp kiểm tra cap TRƯỚC khi ghi items (segment > 500 ký tự / tổng blanks > 40 → chặn kèm thông báo tại chỗ) và luôn hỏi xác nhận khi sẽ ghi đè câu hỏi đã soạn (#271)

### Added
- Ngân hàng lựa chọn có cấu trúc (option bank) cho 5 dạng matching + listening map (headings, info, sentend, features, match2, map): panel soạn từng dòng tự gán nhãn A–H / i–viii, nút "điền đủ N mục", cap 8 mục (#271)
- Khóa đáp án dạng matching bằng chip chọn từ chính ngân hàng (chỉ nhãn có trong bank); riêng sentend chặn chọn trùng — mỗi nhãn dùng đúng một câu (#271)
- Xóa một dòng bank sẽ reset đáp án đã khóa từ vị trí đó trở xuống (nhãn là vị trí — tránh re-bind âm thầm chấm sai) (#271)
- Preview học viên (draft lẫn ngân hàng đề) render bank thành danh sách đánh nhãn; đề cũ không bank hiển thị fallback intro kèm cảnh báo "Thiếu ngân hàng lựa chọn" thay vì im lặng (#271)
- Validation đồng bộ 3 tầng (contract / composer / preview): bank 2–8 mục phủ đủ số câu, tối đa 8 câu cho dạng bankable, đáp án phải nằm trong bank, sentend đôi một khác nhau; cột DB `assignment_prompt.option_bank` (migration 0028 — deploy `db:migrate:deploy` TRƯỚC worker) (#271)

### Removed
- Xoá trang `/assignments/bank` (Ngân hàng bài tập): route, nút "Ngân hàng đề", breadcrumb "Ngân hàng" và mọi liên kết điều hướng tới nó (#267)
- Bỏ bảng tracking bài tập per-học viên cũ trên `/assignments` (dữ liệu mock `data.assignments` + `averageBand`); theo dõi tiến độ làm bài vẫn ở tab Bài tập của trang Lớp học, luồng chấm bài vẫn vào được từ trang chi tiết học viên (#267)

### Changed
- Trang `/assignments` giờ hiển thị duy nhất **danh sách bài tập đã tạo** (assignment prompts): filter kỹ năng/phần thi, search, preview aside và StatusTag Nháp/Sẵn sàng/Đã dùng N lớp — kế thừa toàn bộ UX của trang bank cũ (#267)
- Link sau khi tạo đề đổi thành "Xem danh sách bài tập" trỏ về `/assignments`; empty state mới hướng dẫn tạo bài tập đầu tiên (#267)

### Added
- Lưới khóa đáp án (answer-key grid) cho các dạng reading/listening đóng (tfng/ynng/mcq/roman/letter): mỗi câu một hàng với số câu thật theo phần thi, chip chọn đáp án, phím tắt (t/f/n/g, y/n, 1–8/a–h, Enter thêm câu, Backspace xóa hàng rỗng) — không còn gõ đáp án tay (#271)
- Dán key hàng loạt map theo số câu (`1. TRUE`, `3. câu trả lời / alt1 / alt2`), báo lỗi theo từng dòng khi số ngoài phạm vi/trùng/không đọc được, phần hợp lệ vẫn áp dụng (#271)
- Autosave bản nháp soạn đề vào localStorage (debounce 1s, TTL 7 ngày): banner "Đã phục hồi bản nháp" sau refresh; bản nháp preview (sessionStorage) luôn thắng banner; sửa bug `savePreviewDraft` bỏ sót transcript (#271)
- Chip "Chèn câu lệnh chuẩn" chèn giới hạn từ IELTS chuẩn theo dạng đề vào intro một chạm (#271)
- Ghim nhãn trên ảnh (image pins) cho diagram (Reading) và map (Listening): bấm lên ảnh đặt ghim đánh số theo câu (toạ độ %, không lệch khi đổi kích thước màn hình), bấm ghim để chọn câu, nút đặt lại ghim từng hàng; ảnh chết (URL hỏng) vẫn nhập key text kèm cảnh báo (#271)
- Chế độ raw `*đáp án/alt*` trong cloze editor cho power user (tương thích cú pháp H5P), parse trực tiếp ra chỗ trống (#271)

### Changed
- Lưu sẵn sàng giao của diagram (Reading) / map (Listening) giờ bắt buộc: đủ link ảnh https, mỗi câu có ghim trên ảnh và đáp án (skill-qualified — writing Task 1 "Bản đồ" không bị đòi ảnh/pin); câu hỏi thiếu ghim báo lỗi tại hàng khi lưu (#271)
- Preview học viên vẽ ghim đánh số tại đúng vị trí % trên ảnh kèm ô điền; đề cũ không ghim vẫn xem như cũ (#271)
- Object câu hỏi trong contract giờ `.strict()`: trường lạ trong `questions` bị từ chối 400 rõ ràng thay vì bị strip im lặng (#271)

### Changed
- Đổi kỹ năng/phần thi/dạng đề khi đang có nội dung soạn giờ hỏi xác nhận trước (kể cả nhánh đổi kỹ năng xóa sạch); trong cùng skill Listening, transcript được giữ lại khi đổi phần/dạng; intro/imageUrl vẫn reset như cũ (#271)
- Lỗi validation từng câu (thiếu nội dung/đáp án khi lưu "Sẵn sàng giao", vượt cap 500/200/500 ký tự, lựa chọn mcq quá dài) hiển thị tại đúng hàng câu thay vì popup toàn trang; bản nháp không bị báo đỏ hàng loạt (#271)
- Nút "Thêm câu" vô hiệu hóa khi đủ 40 câu (khớp giới hạn contract) kèm thông báo (#271)

## 2026-09-24

### Added
- Tự động provision học viên tại bridge middleware portal (`requireStudent` trong `apps/server/src/routes/student.ts`): lần đầu đăng nhập student portal với email đã xác thực (`emailVerified === true`) và chưa có hồ sơ học viên, hệ thống tự động sinh student row vào organization sớm nhất (#257)
- Expression unique index `student_email_uq` trên `lower(trim(email))` (migration 0023, dedupe non-destructive dữ liệu cũ) ngăn chặn trùng lặp email học viên kể cả khác biệt chữ hoa/thường hoặc khoảng trắng (#257)
- Helper direct DB seed `seedStudent()` phục vụ các bài kiểm thử E2E và server tests (#257)

### Removed
- Xoá hoàn toàn đường tạo học viên thủ công ở admin/teacher: xoá route `POST /api/students`, xoá Zod contract `studentCreateSchema` và type `StudentCreate` (#257)
- Gỡ bỏ command `add-student` và reducer case `add-student` trên web app (#257)
- Gỡ bỏ nút "+ Thêm học viên" trên trang danh sách học viên `/students` và form tạo học viên mới; chuyển đổi `AddStudentModal` thành `EnrollStudentModal` chỉ phục vụ xếp học viên có sẵn vào lớp (#257)

### Changed
- Modal thêm học viên ở lớp chỉ còn một chế độ duy nhất là chọn học viên có sẵn trong trung tâm để thêm vào lớp (#257)
- Empty state trang danh sách học viên hướng dẫn học viên tự xuất hiện khi đăng ký và đăng nhập student portal lần đầu (#257)

## 2026-09-23

### Added
- Vòng đời trạng thái enrollment (`invited` -> `active`) qua cột `enrollment.status` (migration 0022, default `active` backfill dữ liệu cũ) (#253)
- Endpoint `POST /api/enrollments/:enrollmentId/accept` kích hoạt enrollment chuyển sang `active` và sinh gói học cùng chuỗi buổi học CAS idempotent (#253)
- Endpoint `DELETE /api/enrollments/:enrollmentId` cho phép hủy lời mời chưa kích hoạt (chỉ áp dụng khi status là `invited`) (#253)
- Roster lớp: badge trạng thái "Đã mời" (warning) / "Đang học" (success) và 2 nút thao tác "Kích hoạt" và "Hủy lời mời" kèm modal xác nhận cho học viên invited (#253)
- Roster lớp & danh sách lớp: KPI sĩ số chỉ đếm học viên `active`, hiển thị phụ `· N chờ xác nhận` khi có học viên invited (#253)
- Trang học viên (danh sách và chi tiết): hiển thị badge "Đã mời" bên cạnh lớp học có enrollment invited (#253)

### Changed
- Thêm học viên vào lớp (cả qua tạo học viên mới kèm lớp và enroll học viên có sẵn) chỉ tạo enrollment ở trạng thái "Đã mời" (`invited`), chưa sinh gói học và buổi học (#253)
- Modal Thêm học viên có sẵn loại trừ cả học viên đang học và học viên đã được mời (#253)
- Modal Tạo hóa đơn và endpoint `POST /api/invoices` chặn lập hóa đơn cho enrollment `invited` (trả về 409) (#253)
- Gán bài tập trên lớp (`POST /classes/:id/assignments`) chặn gán bài tập cho học viên `invited` (trả về 400) (#253)
- Cảnh báo vận hành: Enrollment mới mặc định ở trạng thái Đã mời — chưa có buổi học/học phí cho đến khi được kích hoạt (nút Kích hoạt trên roster hoặc student portal sau này) (#253)

## 2026-09-22

### Added
- Cột `student.email` và chuẩn hóa SĐT chỉ nhận chữ số qua migration 0021 (#240)
- Trường Email bắt buộc và SĐT bắt buộc (strip ký tự lạ ngay khi gõ) trong form tạo học viên (#240)
- Trạng thái "Chưa có gói" ở danh sách học viên, chi tiết học viên, và trang học phí khi tạo học viên ngoài lớp (#240)
- Hiển thị Email học viên trong khối thông tin liên hệ ở trang chi tiết học viên (#240)

- Landing page tĩnh `apps/landing` (zero-framework theo thiết kế Open Design) deploy ở apex `teacheros.io.vn` (+www) qua `Cloudflare.Website.StaticSite`; apex không còn 301 về `app.<domain>`, web app giữ nguyên ở `app.<domain>` (#239)
- Modal tạo lớp: mỗi template giáo trình hiện `Tên · N kỹ năng`, và syllabus đang chọn hiện Tag kỹ năng ngay dưới dropdown (#229)
- Component `CurrencyInput` và util `format-currency.ts` hỗ trợ tự động nhóm hàng nghìn bằng dấu phẩy (`1,000,000`) ngay khi gõ cho mọi ô nhập tiền/phí (#230)
- Modal tạo lớp: chọn template giáo trình tự động bật các chip kỹ năng của lớp theo kỹ năng syllabus (#232)
- Modal tạo lớp: chọn template giáo trình tự động điền "Tổng số buổi" theo tổng số buổi của syllabus, tính cả buổi thi giữa kỳ/cuối kỳ (#235)
- Modal tạo lớp: hai mục Kỹ năng và Tổng số buổi hiển thị view-only khi giá trị đã lấy theo syllabus template (#236)

### Changed

- E2E chọn template giáo trình theo id trên URL `/syllabus/:id` vì label option đã đổi (#229)
- 4 modal (Sửa học phí lớp, Tạo lớp, Tạo hóa đơn, Thêm học viên) và trang Cài đặt chuyển sang dùng `CurrencyInput` và parse số nguyên VND an toàn qua `parseVndAmount` (#230)

- Form tạo học viên bỏ 3 input gói ("Số buổi gói", "Đơn giá", "Hình thức"); gói học khi tạo trong lớp tự động derive từ lớp (#240)
- Gói học khi tạo ngoài lớp không tạo bản ghi `session_package` và không bị đếm nhầm vào KPI gói sắp hết (#240)
- Tab "Hồ sơ" trong trang chi tiết học viên hiển thị card "Lớp học" liệt kê các lớp học viên tham gia thay vì card "Gói học" (#245)

### CI/Infra

- Tắt auto-deploy staging khi merge vào `develop`; deploy staging chuyển sang thủ công qua `workflow_dispatch` theo release runbook

## 2026-09-21

### Added

- Tạo bài tập IELTS 4 kỹ năng với prompt + answer key chấm tự động (#218)
- Trang tạo bài tập một cột + `/assignments/preview` xem trước dưới vai trò học viên, bàn giao draft qua sessionStorage (#213)
- Cột **Học phí** trên danh sách lớp + helper nợ học phí theo học viên và eid mapping (#216)
- Modal **Quản lý buổi** scope theo lớp trong thẻ Giáo trình; thẻ Giáo trình chỉ còn gán template + sắp xếp buổi (#221)
- Xóa syllabus template kèm confirm modal (#211)
- Tóm tắt lịch dạy tuần sắp tới trên dashboard (#212)
- Tạm ẩn cụm **Phụ huynh → Báo cáo** sau feature flag (#210)

### Fixed

- Syllabus: chỉ chặn keydown Enter/Space ở wrapper nút xóa template (#211)

### CI/Infra & khác

- CI/E2E chỉ chạy trên `main`, bỏ trigger `develop`
- Release version 0.0.5; pilot log, weekly self check-in và triage SLA kit (#68)
- Ổn định bộ E2E cho tuition-debt (#216), preview round-trip (#213), selectors khớp UI đã ship (#221/#218)

## 2026-09-19

### Added

- Trang **Ngân hàng đề bài** (assignment bank) + flow gán bài vào lớp (#208)

## 2026-09-18

### Added

- Trang soạn prompt `/assignments/new` (#202); kernel lưu bank prompt + endpoint `POST /prompts` (#202)
- Settings: lưu workspace config qua kernel (#179)
- E2E khóa end-to-end flow bank prompt (#202)

### Fixed

- Hàng loạt bản vá "UI trung thực" theo issue pilot (#110, #117, #118, #119, #120, #166, #168, #169, #170, #171, #172, #175, #176, #193, #194, #195, #197, #200, #203, #204): CSP cho dev localhost và Cloudflare Insights, `robots.txt` + redirect 301 apex/www, trạng thái Zalo OA trung thực, greeting theo giờ VN, deep-link tab settings qua `?tab=`, headcount đếm học viên thay vì row cũ, xếp thẻ lịch dưới header ngày, ngày động ở panel login, mã hóa đơn dễ đọc, style KPI nợ + filter chip tiếng Việt, badge gói + hover tên/email ở sidebar, empty state cho Assignments/notifications + fix popover bounds, a11y (aria, required, empty states), reset template selection khi tạo lớp, stack thẻ lịch (#200)

## 2026-09-17

### Added

- Badge version UI trên sidebar (#161)
- Lưới lịch tuần group theo buổi của lớp

### Fixed

- Bảo mật: redirect HTTP→HTTPS, HSTS và security headers (#108)
- 404 có UI branded và trả đúng HTTP 404 (#113)
- Lưu báo cáo tuần qua `POST /api/reports` + guard kết quả RETURNING trước body 201 (#173)
- Khôi phục submit auth sau khi validation fail (#165)
- KPI counters trên trang danh sách tính động từ dữ liệu (#106)
- Bỏ các field settings "giả edit" và nút xóa tài khoản chết (#167, #174)
- Bỏ mock data khỏi Reports và prefill báo cáo tuần (#107)
- Syllabus: giới hạn create payload, khóa số buổi import, giữ label đếm qua Field help (#145)

## 2026-09-16

### Added

- Buổi thi giữa kỳ/cuối kỳ: kind, highlight, import cột **Loại** (#154)
- Syllabus import v3 4 cột + preview dùng chung (phase 3), import ghi đè ở màn hình syllabus detail (phase 4), gỡ status buổi học khỏi màn hình syllabus (phase 2), status optional + endpoint replace-content (phase 1) (#152)

### Fixed

- Tint buổi thi bị biome gộp mất space — `cn()` + e2e computed-style guard (#154)

## 2026-09-15

### Added

- Parser import v2 5 cột, auto tên `Buổi {n}`, báo lỗi template cũ (phase 1/2) (#150)
- Preview bảng chi tiết trong modal import, nút gỡ file, khóa giữ-state (phase 2/2) (#150)

### Fixed

- Review fixes: luật 15 mirror API contract, cap render lỗi, khóa coverage spec goals (#150)

## 2026-09-14

### Added

- Import Excel/CSV trong AddSyllabusModal — tạo atomic modules + lessons (#144)

### Fixed

- E2E: scope click Writing vào dialog + exact "Buổi 3" (#144)

## 2026-08-31

### Added

- Nút Billing disable kèm badge coming-soon (#138)

### Fixed

- Enforce minimum gói học viên phía client và trong API contract (#115)
- Copy validation đăng nhập nói "required" (không còn copy sign-up), bỏ chặn client với mật khẩu ngắn (#114)

## 2026-08-30

### Added

- AddInvoiceModal gọi thật `POST /api/invoices` qua kernel bus (#61)
- Hiển thị hạn/ghi chú hóa đơn, KPI học phí tính từ dữ liệu thật (#135, #62)

## 2026-08-29

### Added

- Endpoint tạo hóa đơn với validation amount/due/enrollment (#60)

### Fixed

- Chặn lịch end-before-start và `sessionsTotal` = 0 khi tạo lớp (#105)
- Global search hiện feedback no-match thay vì im lặng (#109)
- Enroll học viên có sẵn từ class detail (#122)

## 2026-08-28

### Fixed

- Gỡ PWA service worker lỗi + biến auth failure thành lỗi lộ rõ (#125)
- Cookie namespace scope theo stage — cookie prod-zone không còn che session staging (#125)
- `/schedule` đúng tuần theo ngày + project buổi cho lớp 0 row, click lesson mang đúng ngày occurrence (#121)
- Persist gói học viên khi tạo không qua lớp (#104)
- Cap projection totals theo schema max; sửa import Playwright bị biome sắp lại làm gãy quality gate

## 2026-08-27

### Added

- Trang profile: upload avatar, đổi tên, liên kết Google (#94)
- Sidebar desktop thu gọn thành icon-rail 64px; logo sidebar link về `/` (#97, #100)
- Syllabus: xóa + sắp xếp lại modules/lessons (#101)
- Kiến trúc occurrence (phase 1-4): skeleton lesson-date + schema, API mutation theo identity + K3 policy, read-path v2 nhóm theo ngày, modal thao tác theo từng buổi
- CI tự deploy stage/prod lên Cloudflare khi push `main`

### Fixed

- Review fixes: empty-bucket edit 404 + tiêu chí trung thực, full-table dump, semantics modal duration/committed
- E2E dedupe success copy (route sở hữu toast duy nhất); CI thêm `--yes` cho alchemy deploy

## 2026-08-26

### Added

- Gộp tab Lịch + Giáo trình thành tab **Buổi học** trong class detail (#89)
- Điểm danh check-in tại chỗ trên tab Buổi học (#91)
- Tab lịch lớp hiển thị ngày theo trình tự thời gian + chủ đề syllabus

### Fixed

- Render một cây giáo trình duy nhất trong class detail (#81)

## 2026-08-25

### Added

- Import syllabus template vào giáo trình của từng lớp (#79)
- Lưu class type + skills khi tạo lớp (#78)

### Fixed

- Kiểm tra empty-curriculum theo display convention (`""` không phải `null`) (#79)

## 2026-08-22

### Added

- Package `apps/e2e`: Playwright + login smoke (#59)
- Spec class-operations + E2E CI workflow + contract test (#59)
- Auth DI `createAuth(input)` — better-auth thật dưới Node (#59)

### Fixed

- Bỏ phát sinh d.ts ở server — chế độ eager bị OOM trên CI runner (#59)

## 2026-08-21

### Added

- Lưới lịch tuần thật, điều hướng tuần qua URL, sửa buổi học (#56)
- Sinh lessons từ lịch lớp + endpoint edit
- Dashboard: buổi hôm nay và học viên rủi ro từ kernel
- Date picker chỉ chọn tương lai trong modal tạo lớp

### Fixed

- Dọn "chrome giả" ở lịch: badge GCal, nav no-op, ngày hardcode
- Giữ `CORS_ORIGIN` fail-loud khi deploy, default dev qua `ALCHEMY_DEV`

## 2026-08-20

### Added

- TanStack Query client + single-flight reauth + provider wiring; DataProvider đọc kernel snapshot qua `useQuery`
- Command bus refresh kernel snapshot qua QueryClient; mutation outcomes trung thực + retry-safe; load snapshot đầu tiên fail-safe
- Endpoint `/readyz` kiểm tra D1 sẵn sàng theo schema
- Infra: encode topology domain app/api + release runbook
- Modal tạo lớp: class type + lịch học có cấu trúc
- Redesign trang đăng nhập/đăng ký theo design đã duyệt (#39)

### Fixed

- Route reconcile 401 về re-auth thay vì trang unreachable
- Không pause kernel query (offlineFirst); migration `comment_bank` an toàn với dữ liệu sẵn có; bound mảng skills + chặn start==end phía server

## 2026-08-19

### Added

- Peel reads sang kernel repo: học viên (wave 1), syllabus (wave 2), lớp (wave 3)
- Wave 4: persist lịch buổi + check-in/cancel qua command bus
- Học phí: persist hóa đơn vào D1
- Wave 6: persist chấm bài assignments; Wave 7: persist dữ liệu báo cáo

### Fixed

- Reset điểm GradeModal mỗi lần mở; sửa trích dẫn evidence migration

## 2026-08-18

### Added

- Wave 0: persist class-centric domain kernel vào D1 (#19)

## 2026-08-16

### Added

- Google OAuth sign-in
- GitHub Actions quality gate
- Suite Vitest cho mock data-store reducer

### Fixed

- `defaultClassId` cho modal assign-syllabus ở class detail
- Enroll học viên mới vào lớp đang xem
- Fix findings code-review trước khi ship beta; đầy sidebar grid track hết chồng 32px trên desktop

### Khác

- Remap local ports về 8000/8001; chốt plan chuyển đổi open-design v1

## 2026-08-15

### Added

- Kick-off dự án: chuyển design open-design v1 sang React theo 8 phase — design tokens vào Tailwind v4 theme, app shell (sidebar/topbar/notifications), mock data store + UI kit, các màn hình core (dashboard, học viên, lịch, học phí, bài tập), teaching module (lớp, giáo trình), reports/settings + PWA branding
- Tài liệu plan chuyển đổi open-design v1 + red-team review

### Khác

- Baseline biome formatting (tabs) trên scaffold; dọn UI scaffold Better-T
