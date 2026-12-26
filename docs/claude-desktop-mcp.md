# Kết nối Claude Desktop qua MCP (Soạn bài tập, Full Test, Từ vựng & Giao bài buổi học)

Tài liệu hướng dẫn giáo viên kết nối **Claude Desktop** với hệ thống Teacher OS qua giao thức **Remote Streamable HTTP MCP** (`/mcp`) để dùng ngôn ngữ tự nhiên tạo/chỉnh sửa đề 6 kỹ năng trong Ngân hàng đề, ghép Full Test IELTS, import/biên tập bộ từ vựng vào **Ngân hàng từ vựng** (`/teacher/vocab`), và xem lớp/buổi học để **gán đề sẵn sàng (`ready`) vào buổi học cụ thể của lớp**.

> [!TIP]
> Nếu dùng **Google Antigravity** (App, IDE, Extensions, CLI), bạn có thể kết nối trực tiếp qua Remote Streamable HTTP **không cần cài Node.js hay `mcp-remote`** — xem hướng dẫn chi tiết tại [Google Antigravity MCP](./antigravity-mcp.md).

---

## 1. Yêu cầu trên máy giáo viên

- Đã cài **Claude Desktop** (macOS hoặc Windows).
- Đã cài **Node.js ≥ 20** (để chạy lệnh cầu nối `npx -y mcp-remote`). Kiểm tra nhanh bằng `node -v` trong Terminal / Command Prompt.
- Có tài khoản giáo viên hợp lệ trên Teacher OS (production: `https://lms.msmy.io.vn`; môi trường beta/staging: `https://lms.staging.teacheros.io.vn`).

## 2. Tạo mã kết nối & cấu hình Claude Desktop

1. Đăng nhập Teacher OS → mở **Hồ sơ** (`/teacher/profile`).
2. Tại thẻ **Kết nối Claude Desktop & Antigravity**:
   - Nhập tên gợi nhớ thiết bị (ví dụ: `MacBook Cô Mỹ`).
   - Chọn thời hạn mã (`30 ngày`, `90 ngày`, `1 năm`, hoặc `Không hết hạn`) rồi bấm **Tạo mã kết nối**.
   - Mỗi tài khoản giữ tối đa **10 mã đang hoạt động**.
3. Trong khung **Mã mới tạo (chỉ hiển thị một lần duy nhất)**, giữ tab **Claude Desktop** (mặc định) và bấm **Sao chép cấu hình JSON**.
4. Mở ứng dụng **Claude Desktop**:
   - Vào **Settings → Developer → Edit Config** để mở file `claude_desktop_config.json`:
     - **macOS:** `~/Library/Application Support/Claude/claude_desktop_config.json`
     - **Windows:** `%APPDATA%\Claude\claude_desktop_config.json`
   - Dán đoạn JSON đã sao chép vào file (nếu file đã có các `mcpServers` khác, ghép mục `"teacher-os"` vào bên trong `"mcpServers"`).
5. **Khởi động lại Claude Desktop** hoàn toàn (Quit rồi mở lại) để tải danh sách tool từ Teacher OS.

## 3. Ví dụ prompt sử dụng

- **Tạo đề lẻ (mặc định lưu nháp):**
  > "Hãy tạo 1 đề IELTS Reading Passage 1 band 6.5 chủ đề Solar Microgrids gồm 5 câu True/False/Not Given kèm giải thích đáp án, lưu nháp để cô kiểm tra."
- **Tạo đề ngữ pháp / từ vựng:**
  > "Tạo 1 đề Grammar dạng gap-fill gồm 6 câu về câu điều kiện hỗn hợp và đính kèm 1 đề Writing Task 1 mô tả biểu đồ, đánh dấu sẵn sàng luôn."
- **Tạo đề Speaking kèm Word Bank chunks gợi ý:**
  > "Tạo 1 đề Speaking Part 1 (dạng hometown) về chủ đề nơi sinh sống, đưa 6 cụm chunks vào trường `wordBank` (ví dụ `born and raised in …`, `once in a blue moon`) và thêm hướng dẫn đọc rõ ràng cho học viên ở trường `note`."
- **Ghép Full Test hoàn chỉnh:**
  > "Soạn đủ 3 Passage Reading chủ đề Renewable Energy rồi ghép thành 1 Full Test Reading hoàn chỉnh (thời gian 60 phút, trạng thái nháp)."
- **Tạo hoặc import bộ từ vựng mới vào Ngân hàng từ vựng:**
  > "Hãy soạn 2 bộ từ vựng (mỗi bộ 15 từ + cụm từ, đầy đủ IPA, từ loại, nghĩa tiếng Việt và ví dụ) về chủ đề Urbanisation và import vào nhóm IELTS Writing trong Ngân hàng từ vựng."
- **Import từ nội dung CSV hoặc bổ sung/chỉnh sửa từ vựng có sẵn:**
  > "Import nội dung CSV này vào nhóm IELTS Speaking, sau đó bổ sung thêm 5 cụm từ mới và cập nhật lại IPA cho từ đầu tiên."
- **Xem buổi học và gán bài tập cho buổi học của lớp:**
  > "Kiểm tra các buổi học sắp tới của lớp IELTS 6.5 Tối 2-4, xem buổi 2 đã có bài tập nào chưa, rồi giao đề Reading 'Solar Microgrids' (ready) vào buổi 2, hạn nộp 2026-12-10 lúc 21:30."

## 4. Lưu ý vận hành & giới hạn an toàn

- **Bài tập & Full Test (`draft` / `ready` / media):**
  - Mọi đề tạo mới mặc định ở trạng thái **`draft`** để giáo viên kiểm tra trước khi giao cho lớp.
  - Khi yêu cầu đánh dấu **`ready`** ngay, đề **Listening** chưa có file âm thanh hoặc đề **Diagram/Map** chưa có ảnh + tọa độ pin sẽ tự động giữ ở **`draft`** kèm hướng dẫn để giáo viên mở đường dẫn `editUrl` trên web tải file rồi chuyển sang **Sẵn sàng**.
  - Đề đã có học viên làm bài sẽ bị khóa nội dung (`PROMPT_CONTENT_LOCKED` / `TEST_PARTS_LOCKED`), chỉ cho phép cập nhật metadata (tiêu đề, band, nguồn, trạng thái).
  - **Speaking Word Bank & `note`:** Trường `wordBank` chỉ áp dụng cho kỹ năng **Speaking** (tối đa **40 mục** văn bản thuần, mỗi mục 1–200 ký tự). Với đề Speaking, trường `note` hiển thị cho học viên như hướng dẫn thêm (các dòng bắt đầu bằng `Answer key:`, `Đáp án:`, `Đáp án gợi ý:`, `Hướng dẫn chấm:` hoặc `Teacher's note:` sẽ tự động ẩn khỏi màn hình học viên); hãy đặt cụm từ/chunks gợi ý vào `wordBank` thay vì chèn chung vào `note`.
- **Bộ từ vựng trong Ngân hàng (`/teacher/vocab`):**
  - MCP chỉ thao tác trên **Ngân hàng từ vựng của trung tâm** (bộ từ độc lập chưa gắn lớp); MCP không đọc hay chỉnh sửa bộ từ đã giao vào lớp, gợi ý từ vựng, hoặc tiến độ SRS của học viên.
  - **Âm thanh phát âm:** MCP không hỗ trợ upload hoặc truyền trực tiếp link/key audio; sau khi import, giáo viên mở `/teacher/vocab` để tải file audio cho từng từ nếu cần bật minigame nghe.
  - **Nhóm & trùng tiêu đề:** Nếu truyền tên nhóm, hệ thống tự tìm nhóm khớp (không phân biệt hoa/thường theo chuẩn Unicode tiếng Việt) hoặc tạo nhóm mới. Khi import trùng tiêu đề với bộ từ đã có trong cùng nhóm, hệ thống vẫn tạo bộ từ mới và trả kèm danh sách cảnh báo để giáo viên rà lại.
  - **Kích thước mỗi lượt import:** Trần kỹ thuật là tối đa **50 bộ từ / 500 từ / 512 KiB** cho một lần gọi; khuyến nghị gửi **100–200 từ/lần** (hoặc dùng định dạng CSV gọn) nếu danh sách có câu ví dụ dài.
- **Giao bài tập cho buổi học của lớp (`assign_prompt_to_class_session`):**
  - Chỉ nhận đề đang ở trạng thái **`ready`** (`draft` sẽ bị từ chối kèm link chỉnh sửa để giáo viên hoàn tất trên web) và **bắt buộc gắn với một buổi học cụ thể** (`session_date` hợp lệ, không phải ngày nghỉ lễ hay buổi đã huỷ; cho phép gắn cả buổi vừa dạy xong trong quá khứ nếu hạn nộp `due` từ hôm nay trở đi).
  - Giao cho **toàn bộ học viên đang học của lớp** (`targetScope = "class"`, từ **1 đến 100 học viên**; lớp `paused`, lớp chưa có học viên hoạt động, lớp `> 100` học viên hoặc lớp legacy chưa đánh ngày buổi học đều bị chặn để tránh sai sót).
  - Chặn trùng cùng một đề trên cùng một buổi học theo mặc định (chỉ giao lại nếu giáo viên yêu cầu rõ `allow_duplicate = true`); nếu đề đã từng giao ở buổi khác trong lớp, hệ thống trả kèm `warnings`.
  - **Thông báo ngay lập tức & không lộ PII học viên:** Thao tác giao bài sẽ tạo thông báo trong cổng học viên và gửi email ngay lập tức giống hệt khi giao trên web, nhưng MCP **không trả danh sách, tên, email hay ID học viên** (chỉ trả số lượng tổng hợp như `activeStudentCount`, `assignedStudentCount`, `submittedCount`).
- **Giới hạn chung:** MCP **không có tool xoá/gỡ** (đề, Full Test, nhóm, bộ từ hay bài đã giao), **không chỉnh sửa/chuyển buổi** cho bài đã giao, và **không giao bộ từ vựng lớp, Self Study Plan hay tài liệu mở rộng** qua MCP.

## 5. Mô hình bảo mật & xử lý sự cố

- **Lưu trữ token:** Hệ thống chỉ lưu **SHA-256 hash** (`mcp_token.token_hash`) và tiền tố hiển thị (`tos_mcp_...`), không lưu hay ghi log token trần.
- **Phạm vi quyền của mã kết nối:** Mỗi mã kết nối hiện dùng chung cả quyền soạn bài tập (`assignments:write`), quyền quản trị Ngân hàng từ vựng (`vocab:write`) và quyền xem lớp/gán bài cho buổi học (`classes:assign`, bao gồm gửi thông báo email tới học viên khi giao bài) cho mọi token đang hoạt động (chưa tách quyền riêng từng token). Hãy thu hồi ngay các mã cũ không còn sử dụng nếu chỉ muốn giữ kết nối ở những thiết bị cần thiết.
- **Phân quyền:** Mỗi request tới `POST /mcp` kiểm tra lại token chưa bị thu hồi, chưa hết hạn, vai trò tài khoản `teacher`, membership tổ chức có quyền soạn bài (`canPublishGrade`), allowlist `TEACHER_EMAILS` (nếu cấu hình) và kiểm tra `Origin` chống DNS rebinding.
- **Khi nghi ngờ lộ token hoặc đổi máy:** Vào `/teacher/profile` bấm **Thu hồi** ngay — token hết hiệu lực tức thì.
- **Sự cố thường gặp:**
  - *Claude không hiện tool `teacher-os`:* Kiểm tra `node -v` ≥ 20, đóng hẳn Claude Desktop (Cmd+Q / Tray Quit) rồi mở lại.
  - *Lỗi `401 unauthorized`:* Token đã hết hạn hoặc bị thu hồi — tạo mã mới trên `/teacher/profile` và cập nhật lại `claude_desktop_config.json`.
  - *Lỗi `403`:* Tài khoản không có quyền giáo viên hoặc không nằm trong allowlist `TEACHER_EMAILS`.
