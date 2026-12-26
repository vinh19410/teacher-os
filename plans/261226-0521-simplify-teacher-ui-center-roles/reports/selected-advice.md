# Tư vấn: đơn giản hóa giao diện giáo viên và mô hình 4 vai trò, triển khai cô lập, quay lại dễ

## 0. Cần bạn quyết

Cả hai việc chỉ chặn Đợt 3, không chặn Đợt 1.

1. **Sau khi gộp, học phí chưa thu chảy vào tài khoản ngân hàng nào?** Mỗi trung tâm chỉ có một liên kết ngân hàng (`packages/db/src/schema/org-bank-link.ts`, `org_id` là khóa chính). Khi gộp, các giáo viên không thể giữ mỗi người một tài khoản nhận tiền tự động.
   *Khuyên dùng:* từ ngày chuyển, mọi khoản mới vào tài khoản của trung tâm. Trước khi chuyển từng giáo viên, đối soát xong các khoản đang chờ của họ. Tài khoản cũ được ghi vào danh sách "tài khoản trước đây" của trung tâm để tiền chuyển nhầm vẫn nhận ra được.
2. **Trung tâm nào là đích, và email nào là chủ trung tâm?**
   *Khuyên dùng:* lấy trung tâm đang nhận form website làm đích, vì dữ liệu của nó không phải di chuyển. Chủ trung tâm dùng một email riêng, không dùng email super admin, vì tài khoản quản trị nền tảng đang bị chặn khỏi dữ liệu lớp học.

## 1. Kết luận

Kế hoạch ba đợt là đúng, nhưng "quay lại dễ dàng" không thể có cùng một nghĩa ở cả ba đợt. Đợt 1 quay lại bằng một công tắc và không mất gì. Đợt 2 gần như vậy, nếu chỉ thêm bảng mới. Đợt 3 thì khác: **sau khi đã gộp dữ liệu, đưa code cũ trở lại sẽ làm lộ dữ liệu**, vì code cũ trả toàn bộ học viên và lớp của trung tâm cho mọi giáo viên (`apps/server/src/routes/snapshot.ts:318` trở đi). Vì vậy phải gộp từng giáo viên một, có sổ ghi để tách ngược, và luôn quay lại dữ liệu trước, code sau. Nếu coi khôi phục cả database là nút hoàn tác, bạn sẽ mất điểm danh, bài nộp và thanh toán của tất cả mọi người kể từ mốc đó.

## 2. Nên làm

1. **Tạo mốc quay lại trước tiên.** Gắn tag cho bản production hiện tại. Phát hành riêng một thay đổi nhỏ: `/readyz` chấp nhận số cột *lớn hơn hoặc bằng* thay vì bằng tuyệt đối (`apps/server/src/routes/readiness.ts`). Nếu không, chỉ cần một tính năng khác thêm cột là bản mốc sẽ báo lỗi khi được đưa trở lại.
2. **Dùng công tắc trong database, không dùng cờ lúc build.** Thêm một bảng mới lưu chế độ giao diện theo từng trung tâm. Snapshot trả chế độ này trong `viewer`; thiếu dòng nghĩa là giao diện cũ. Super admin bật tắt được ngay, không phải deploy.
3. **Công tắc chỉ đổi giao diện, không bao giờ đổi quyền.** Quyền đi theo vai trò, nên tắt giao diện mới không mở lại dữ liệu.
4. **Không đổi nghĩa vai trò cũ.** Giữ `user.role = admin` là super admin. Chủ trung tâm là `membership.role = owner`, giáo viên sau khi gộp là `class_teacher`. Các từ này đã có trong code (`packages/auth/src/role.ts:239-241`); giao diện vẫn hiển thị "Admin".
5. **Gán giáo viên bằng bảng mới** (trung tâm, lớp, người dùng), không thêm cột vào bảng lớp. Việc chặn chỉ áp dụng cho `class_teacher`. Hiện chưa ai có vai trò này, nên phần chặn lên production trước mà không ảnh hưởng ai.
6. **Chặn theo kiểu "mặc định từ chối".** Mỗi API phía giáo viên phải khai báo phạm vi: theo lớp, theo học viên, đọc kho, hoặc chỉ chủ trung tâm. API chưa khai báo thì `class_teacher` nhận 403, và một test quét danh sách route để bắt chỗ sót. Riêng `kernel.ts` đã có khoảng 91 điểm vào, nên không thể dựa vào trí nhớ.
7. **Bịt ba lỗ mà việc đổi vai trò không tự bịt:**
   - Snapshot trả giá gói và học phí lớp mà không xét vai trò tại chỗ trả (`snapshot.ts:961`, `:986`). Cần thay bằng nhãn Đã đóng / Chưa đóng tính ở server.
   - `class_teacher` đang được sửa kho tài liệu và mẫu tin nhắn (`role.ts`, `MATERIAL_WRITE_ROLES`, `MESSAGE_TEMPLATE_WRITE_ROLES`).
   - Token MCP chỉ kiểm vai trò và trung tâm, không kiểm lớp (`lib/mcp/token-service.ts`). Từ chối `class_teacher` cho tới khi từng công cụ có kiểm lớp.
8. **Tắt việc tự tạo trung tâm trước khi mời người đầu tiên.** Hiện giáo viên chưa có trung tâm sẽ được tạo một trung tâm riêng, và hệ thống luôn chọn trung tâm cũ nhất (`apps/server/src/app.ts`, `bootstrapMiddleware`).

## 3. Không nên làm

- **Không gộp tất cả giáo viên trong một lần chạy.** Một lỗi sẽ thành sự cố của cả trung tâm.
- **Không xóa trung tâm cũ sau khi gộp.** Khóa ngoại đặt `onDelete: "cascade"`, nên dòng nào còn sót sẽ bị xóa theo. Để trống và đánh dấu đã chuyển.
- **Không đổi tên hay chép lại file lưu trữ.** Các luồng đọc tài liệu tôi đã xem dùng khóa lưu trong database (`materials.ts:1305`, `student-materials.ts`), nên file cũ vẫn mở được.
- **Không dùng `ADD COLUMN`, `DROP` hoặc sửa bảng cũ** trong cả ba đợt.
- **Không giữ một nhánh git dài cho cả dự án.** Nhánh tách biệt không giúp quay lại sau khi đã phát hành. Merge từng phần nhỏ, công tắc tắt sẵn.
- **Không sao chép các màn học phí, tuyển sinh, học liệu thành bộ code thứ hai** cho `/admin`.
- **Không gỡ giao diện cũ cùng lúc với gộp dữ liệu.** Đó là bước cuối, phát hành riêng.

## 4. Cách rẻ hơn hoặc tốt hơn

| Cách | Công sức | Hiệu quả |
|---|---|---|
| Nối trang Hôm nay thẳng vào chi tiết buổi đã có; màn này đã gom điểm danh, Zoom, tài liệu, bài tập | Thấp | Rất cao, đúng chỗ giáo viên kẹt nhất |
| Menu 5 mục, phần còn lại vào nhóm "Quản lý" đóng sẵn | Thấp | Cao |
| Trang lớp 4 tab là lớp bọc quanh các phần hiện có; link `?tab=` cũ được chuyển sang tab mới | Vừa | Cao |
| Khu `/admin` tách hẳn với người dùng (địa chỉ, menu, quyền riêng) nhưng dùng chung mã nguồn màn hình với app giáo viên | Vừa | Cao; giữ đúng quyết định tách khu, tránh bảo trì hai bản |
| Gộp bằng cách đổi mã trung tâm tại chỗ, giữ nguyên mọi ID, thay vì chép sang bản ghi mới | Cao nhưng thấp hơn chép | Lịch sử và liên kết không đứt |

**Mở rộng duy nhất đáng tính: trung tâm thứ hai.** Nên làm khe hẹp ngay: lời mời mang mã trung tâm, học viên chỉ vào trung tâm qua lời mời, trung tâm nhận form website được chỉ định rõ, tên trung tâm lấy từ database. Hiện học viên lạ tự rơi vào trung tâm đầu tiên (`packages/auth/src/student-provisioning.ts`, `resolveTargetOrganization`). Nếu để sau, bạn sẽ phải chuyển học viên giữa các trung tâm lần nữa. Form website riêng cho từng khách và Zoom riêng theo trung tâm có thể để sau.

## 5. Lộ trình

### Đợt 0: mốc quay lại
- **Nội dung:** tag bản hiện tại, nới `/readyz`, thêm bảng công tắc (tắt hết).
- **Cô lập:** người dùng không thấy gì mới.
- **Quay lại:** deploy lại commit trước. **Mất dữ liệu:** không.
- **Khó quay lại:** không có.

### Đợt 1: giảm rối
- **Nội dung:** menu 5 mục, nhóm "Quản lý", trang Hôm nay, trang lớp 4 tab. Bật cho một giáo viên trước, rồi mở rộng.
- **Cô lập:** công tắc theo trung tâm; giao diện cũ còn nguyên; không đổi quyền hay dữ liệu nghiệp vụ.
- **Quay lại:** tắt công tắc rồi tải lại trang. **Mất dữ liệu:** không.
- **Khó quay lại:** không có.

### Đợt 2: khu chủ trung tâm và super admin
- **2a:** đưa khu nền tảng sang `/platform`, để `/admin` chuyển hướng tạm. Phát hành riêng để một địa chỉ không đổi nghĩa trong cùng bản.
- **2b:** thêm bảng gán lớp, bảng lời mời và lớp chặn API.
- **2c:** mở `/admin` cho chủ trung tâm với đủ bốn nhóm việc, lập lớp và gán người.
- **2d:** tạo trung tâm thứ hai thử nghiệm và chạy trọn luồng.
- **Cô lập:** chỉ có bảng mới; công tắc riêng cho `/admin`. Giáo viên hiện tại vẫn tự quản qua nhóm "Quản lý", nên không có khoảng trống người quản.
- **Quay lại:** tắt công tắc `/admin`. Muốn quay lại code trước Đợt 2 thì phải tạm ngưng mọi thành viên `class_teacher` trước.
- **Mất dữ liệu:** không mất lớp, học viên hay hóa đơn đã tạo. Lời mời và phân công nằm yên, code cũ không dùng.
- **Khó quay lại:** khi giáo viên thật đầu tiên được mời với vai trò `class_teacher`, vì code cũ sẽ cho họ thấy cả trung tâm.

### Đợt 3: gộp từng giáo viên
Bạn backup D1 và tự chạy các bước có quyền production. Với mỗi giáo viên, bắt đầu từ người ít dữ liệu nhất:
1. `audit`: đếm bản ghi, tìm trùng email học viên, trùng tên thư mục, bộ từ và mẫu tin.
2. `dry-run`: xuất kế hoạch xử lý; chủ trung tâm duyệt từng cặp học viên trùng.
3. Chọn giờ vắng, thu hồi phiên đăng nhập và **chờ hơn 5 phút**. Hệ thống nhớ trung tâm và vai trò trong cookie 300 giây (`apps/server/src/lib/api-ctx-cookie.ts:8`), nên trong lúc đó vẫn có thể ghi vào trung tâm cũ.
4. `apply`: ghi sổ giá trị cũ của từng dòng, đổi mã trung tâm, gán giáo viên vào lớp của họ, đổi vai trò. Quét lại tới khi trung tâm cũ không còn dòng nghiệp vụ nào.
5. Đối chiếu số liệu trước và sau, rồi mới sang người tiếp theo.

- **Cô lập:** từng giáo viên; người chưa chuyển không bị ảnh hưởng.
- **Quay lại:** chạy `rollback` cho đúng giáo viên đó. Sổ ghi trả dòng cũ về chỗ cũ; dòng phát sinh sau khi gộp được trả theo lớp gốc. Code chỉ được lùi về trước Đợt 2 khi mọi giáo viên đã được tách ngược.
- **Mất dữ liệu:** không mất dòng cũ. Thứ không gắn với lớp nào (lead, mẫu tin, học liệu mới) ở lại trung tâm chung. D1 Time Travel chỉ là phương án cuối vì xóa mọi ghi sau mốc của tất cả mọi người.
- **Khó quay lại:** khi một lớp có giáo viên từ hai nguồn, khi một học viên học lớp của hai nguồn, khi hai hồ sơ trùng đã nhập và có bài mới, hoặc khi tiền đã vào tài khoản chung. Công cụ phải liệt kê các trường hợp này và dừng, không tự đoán.

**Bước cuối, phát hành riêng:** gỡ nhóm "Quản lý", các trang cũ và công tắc. Chỉ làm khi mọi giáo viên đã chuyển, số liệu khớp và trung tâm đã chạy trọn một kỳ thu học phí. Sau bước này không còn công tắc về giao diện cũ.

## 6. Lợi ích

- Giáo viên được giảm rối ngay ở Đợt 1, không phải chờ phần gộp dữ liệu nhiều rủi ro.
- Sự cố ở Đợt 3 chỉ chạm tới một giáo viên.
- Lớp chặn quyền được chạy thử trên trung tâm mẫu trước khi có dữ liệu thật đi qua.
- Trung tâm thứ hai dùng lại đúng luồng mời và gán đã kiểm chứng.

## 7. Đánh đổi

**Giá của các quyết định bạn đã chọn khác lời khuyên**
- **Gộp thay vì giữ riêng và có nút chuyển trung tâm:** bạn được một nơi quản lý chung. Đổi lại là phần tốn công và khó đảo ngược nhất của dự án, gồm xử lý học viên trùng và thay dòng tiền.
- **Tách khu admin thay vì chung app với menu theo vai trò:** ranh giới rõ hơn, nhưng thêm một khu phải đăng nhập, kiểm thử và phát hành. Chủ trung tâm muốn dạy phải dùng hai tài khoản.
- **Admin lập lớp:** giáo viên nhẹ việc, nhưng chủ trung tâm thành điểm nghẽn cho lớp mới, học phí và học liệu của mọi giáo viên.
- **Mở sớm phần nhiều nhân sự** so với cổng 8 tuần trong `docs/project-roadmap.md`: lộ trình và tài liệu kiến trúc phải sửa theo.

**Giá của khuyến nghị này:** phải nuôi hai giao diện song song tới bước cuối, và phải viết công cụ tách ngược dù có thể không dùng đến.

**Khuyến nghị không còn đúng khi**
- Các giáo viên thực ra là những đơn vị kinh doanh riêng, không chấp nhận chung tài khoản nhận tiền: hãy dừng trước Đợt 3.
- `audit` cho thấy nhiều học viên học với nhiều giáo viên: tách ngược từng người không còn sạch, cần gộp theo cụm.
- Chỉ có một hoặc hai trung tâm nguồn, ít dữ liệu: có thể rút gọn công cụ, nhưng vẫn cần sổ ghi.

## 8. Chưa xác minh

- **Số giáo viên, số học viên trùng và khối lượng dữ liệu production:** tôi không có quyền truy cập. Cần chạy `audit` chỉ đọc, chỉ in số đếm vì repo công khai.
- **Toàn bộ khóa file:** tôi đã tìm các chỗ ghép mã trung tâm vào khóa. Audio bài tập dựng lại khóa từ trung tâm hiện tại khi nhận mã file tải lên (`lib/assignments/assignment-service.ts:372`, `:925`). Tôi tin chỉ form đang mở dở lúc gộp bị ảnh hưởng; cần thử sửa một bài có audio sau khi gộp trên staging.
- **Tiền vào tài khoản cũ:** code nhận diện được tài khoản trước đây (`lib/payments/ingest-transaction.ts`). Chưa rõ các tài khoản đó còn gửi thông báo từ SePay không.
- **Giới hạn của D1 khi đổi hơn 40 bảng trong một lượt:** cần diễn tập trên bản sao.
- **Gộp hai hồ sơ học viên:** chưa rà mọi ràng buộc trùng theo học viên, nhất là tiến độ từ vựng.

## 9. Checklist, thước đo, handoff

### Checklist
**Đợt 0**
- [ ] Gắn tag bản production hiện tại và ghi thao tác deploy lại.
- [ ] Nới `/readyz` sang "lớn hơn hoặc bằng", có test thiếu cột vẫn báo 503.
- [ ] Thêm bảng công tắc, mặc định tắt; super admin bật tắt được theo trung tâm.

**Đợt 1**
- [ ] Menu 5 mục và nhóm "Quản lý"; tìm kiếm ⌘K dùng cùng nguồn menu.
- [ ] Trang Hôm nay: vào buổi dạy một lần bấm, Mở Zoom, Điểm danh, việc cần làm.
- [ ] Trang lớp 4 tab; mọi `?tab=` cũ vẫn mở đúng nội dung.
- [ ] Gom Bài tập và Chấm bài một chỗ.
- [ ] Kiểm 3 kích thước màn hình và cập nhật spec E2E liên quan.

**Đợt 2**
- [ ] Chuyển khu nền tảng sang `/platform`.
- [ ] Thêm bảng gán lớp và bảng lời mời; tắt tự tạo trung tâm.
- [ ] Cho phép email được mời đăng nhập mà không cần sửa `TEACHER_EMAILS`.
- [ ] Khai báo phạm vi cho mọi API giáo viên; mặc định từ chối.
- [ ] Lọc snapshot theo lớp được gán; thay số tiền bằng nhãn.
- [ ] Tách quyền sửa kho gốc khỏi quyền thêm riêng cho lớp.
- [ ] Học viên thấy đúng giáo viên của lớp, thay cho `loadOrgTeacher`.
- [ ] Khu `/admin` đủ bốn nhóm, lập lớp, gán người.
- [ ] Chỉ định rõ trung tâm nhận form website.
- [ ] Chạy trọn luồng trung tâm thứ hai.

**Đợt 3**
- [ ] Công cụ `audit`, `dry-run`, `apply`, `rollback` theo từng trung tâm nguồn.
- [ ] Phân loại các bảng có mã trung tâm: đổi mã, giữ một bản (ngân hàng, ví credit, cài đặt), hoặc xử lý trùng.
- [ ] Diễn tập gộp rồi tách ngược trên bản sao.
- [ ] Người dùng backup D1; gộp từng giáo viên và đối chiếu.
- [ ] Phát hành riêng bước gỡ giao diện cũ; cập nhật tài liệu kiến trúc, runbook, lộ trình.

### Thước đo
| Chỉ số | Đích |
|---|---|
| Mục menu giáo viên khi xong | 5 |
| Số lần bấm từ Hôm nay vào buổi dạy | 1 |
| Số lần deploy cần để về giao diện cũ, trước bước cuối | 0 |
| API giáo viên chưa khai báo phạm vi | 0 |
| Lớp không được gán, học phí, sửa kho gốc khi gọi bằng `class_teacher` | 100% bị từ chối |
| Trường số tiền trong snapshot của `class_teacher` | 0 |
| Chênh lệch lớp, buổi, điểm danh, bài nộp, hóa đơn trước và sau | 0 |
| Dòng nghiệp vụ còn ở trung tâm cũ sau khi gộp | 0 |
| Chênh lệch sau diễn tập gộp rồi tách ngược | 0 |
| Dữ liệu trung tâm A đọc được từ trung tâm B | 0 |

### Handoff brief
```text
Objective:
Giáo viên mở app là biết việc tiếp theo và tự vận hành lớp hằng ngày với menu 5 mục. Việc quản lý chuyển sang khu chủ trung tâm (/admin), khu nền tảng sang /platform. Mỗi đợt có đường quay lại riêng.

Done means:
- Giáo viên thấy đúng 5 mục; nhóm "Quản lý" tạm và trang cũ đã gỡ.
- Test chứng minh giáo viên bị từ chối ở lớp không được gán, dữ liệu học phí và khi sửa kho gốc.
- /admin làm trọn tuyển sinh, học phí, học liệu gốc, mẫu tin và nhật ký, lập lớp, gán người.
- Mọi giáo viên hiện tại ở một trung tâm; số lớp, buổi, điểm danh, bài nộp, hóa đơn khớp trước và sau.
- Trung tâm thứ hai chạy trọn luồng; test chứng minh hai trung tâm không đọc được dữ liệu của nhau.
- Đã diễn tập quay lại của từng đợt trước khi phát hành đợt đó.

Out of scope:
Chấm công, tính lương, nhiều cơ sở, gói cước nền tảng, khách tự đăng ký, tùy biến menu, form website riêng từng khách.

Constraints:
- Thứ tự: mốc quay lại, giảm rối, khu admin, gộp từng giáo viên, gỡ giao diện cũ.
- Chỉ thêm bảng hoặc index mới; không sửa bảng cũ.
- Công tắc nằm trong database, chỉ đổi giao diện; quyền theo vai trò, chặn ở server.
- user.role=admin giữ nghĩa super admin; chủ trung tâm là membership.role=owner.
- Không xóa trung tâm cũ, không di chuyển file lưu trữ.
- Quay lại dữ liệu trước, code sau.
- Người dùng backup D1 trước mỗi bản có migration hoặc lần gộp.
- Repo công khai: không ghi email, tên thật, mã trung tâm vào plan, issue, log.
- Theo DESIGN.md; không chạy full E2E ở local.

Stop and ask only if:
- Chưa chốt tài khoản nhận học phí, trung tâm đích hoặc email chủ trung tâm khi bắt đầu Đợt 3.
- Audit thấy học viên trùng mà không xác định được có phải cùng một người.
- Số liệu trước và sau khi gộp lệch dù chỉ một bản ghi ngoài kế hoạch đã duyệt.
- Bắt buộc phải sửa bảng cũ hoặc xóa dữ liệu.
- Tách ngược gặp lớp hoặc học viên thuộc hai nguồn.
```