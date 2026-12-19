# Đặc tả Sản phẩm (PO Spec) — Nhân bản Giáo trình mẫu (Duplicate Syllabus)

- **Feature / Nhánh:** `feat/duplicate-syllabus` (nền `origin/develop @ a3c00848`)
- **Yêu cầu gốc:** *"Cho phép giáo viên duplicate syllabus từ syllabus đang có sẵn trên hệ thống"*
- **Đối chiếu tài liệu:** Giải quyết **Gap-3** (không có bản sao/duplicate template) và bù đắp trực tiếp một phần **Gap-1** (tùy chỉnh metadata ngay lúc nhân bản do template chưa có màn hình sửa metadata sau khi tạo) trong `docs/_reverse/syllabus/reverse-gaps.md` và `docs/_reverse/syllabus/syllabus-reverse-spec.md`.
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-18`
- **Trạng thái:** `Wave 1 — Ready for Architect / UX / QA`

---

## 1. Mục tiêu, Người dùng mục tiêu & Phạm vi (Scope)

### 1.1. Mục tiêu sản phẩm & Giá trị nghiệp vụ

1. **Tái sử dụng nhanh giáo trình mẫu:** Cho phép giáo viên tạo ngay một giáo trình mẫu (`syllabus` template) mới từ một giáo trình mẫu đã có trên hệ thống mà không phải nhập tay lại từng module/buổi học hoặc xuất/nhập lại qua Excel.
2. **Tạo biến thể linh hoạt kèm tùy chỉnh metadata (bù đắp Gap-1):** Trong thao tác nhân bản, giáo viên có thể chỉnh sửa trực tiếp các thông tin cơ bản (`name`, `type`, `level`, `skills`, `description`) để chuyển đổi nhanh giáo trình sang biến thể mới (ví dụ: nâng/hạ Band IELTS, đổi sang hệ Giao tiếp, tách bản rút gọn cho học kỳ mới) trước khi lưu.
3. **Cô lập tuyệt đối giữa bản gốc, bản sao và lớp đang học:** Template mới là một thực thể hoàn toàn độc lập (`class_id = NULL`, `source_template_id = NULL`); mọi chỉnh sửa hay xóa sau này trên bản sao không bao giờ làm thay đổi template gốc hay giáo trình của các lớp đã nhập từ template gốc.

### 1.2. Người dùng mục tiêu (Actors)

| Vai trò / Actor | Mô tả | Quyền với tính năng Duplicate Syllabus | Nguồn đối chiếu trong mã nguồn |
|---|---|---|---|
| **Giáo viên / Thành viên org hợp lệ** (`teacher`, `owner`, `admin` cấp org, `class_teacher`, `ta`) | Các thành viên được `bootstrapMiddleware` cấp `kernelCtx` trong cùng `orgId` | **Được phép** xem và nhân bản mọi template (`class_id IS NULL`) thuộc `orgId` của mình, nhất quán với quyền tạo template (`createTemplateHandler`) vì template là tài nguyên dùng chung cấp tổ chức | `apps/server/src/app.ts`, `apps/server/src/routes/syllabus.ts` (`createTemplateHandler`) |
| **Học viên** (`student`) | Người dùng cổng học viên | **Bị chặn** (`403 STUDENT_ON_TEACHER_APP`) tại middleware ứng dụng giáo viên | `apps/server/src/app.ts` (`checkTeacherBootstrapAccess`) |
| **Quản trị cổng hệ thống** (`admin` app-level) | Người dùng namespace `/api/admin` | **Bị chặn** (`403 ADMIN_ON_TEACHER_APP`) tại middleware ứng dụng giáo viên | `apps/server/src/app.ts` (`checkTeacherBootstrapAccess`) |
| **Người dùng chưa đăng nhập / ngoài allowlist `TEACHER_EMAILS`** | Chưa xác thực hoặc không thuộc allowlist org | **Bị chặn** (`401 unauthorized` hoặc `403 TEACHER_NOT_ALLOWED` / `TEACHER_EMAIL_UNVERIFIED`) | `apps/server/src/app.ts`, `apps/server/src/routes/syllabus.ts` |

### 1.3. Trong phạm vi (In-scope)

- **Nhân bản template → template độc lập:** Nhận nguồn là một syllabus template (`class_id IS NULL`, cùng `orgId`) và tạo ra một syllabus template mới (`class_id = NULL`, `source_template_id = NULL`).
- **Deep-copy toàn bộ cây nội dung nguyên tử (1 `db.batch`):**
  - Bản ghi `syllabus` mới với metadata đã được giáo viên xem/chỉnh và chuẩn hóa.
  - Toàn bộ `syllabus_module` (giữ thứ tự `position`, `title`, `description`).
  - Toàn bộ `syllabus_lesson` (giữ `title`, `objectives`, `materials`, `kind`, `position`; **bắt buộc đặt lại `status = "upcoming"`**).
  - Toàn bộ liên kết tài liệu ngân hàng `syllabus_lesson_material` (remap `syllabusLessonId` sang ID bài học mới, giữ `materialId` dùng chung org và `position`, bỏ qua link mồ côi nếu có).
- **Hai điểm vào trên UI giáo viên:**
  1. Trang danh sách giáo trình (`/syllabus`): nút `Nhân bản` trên từng thẻ template (hoạt động độc lập cả khi template đang có lớp sử dụng `inUse > 0`).
  2. Trang chi tiết template (`/syllabus/$syllabusId`): nút `Nhân bản` đặt tại khu vực hành động của `PageHead`.
- **Modal tùy chỉnh & xác nhận trước khi nhân bản:**
  - Điền sẵn tên gợi ý `${source.name} (Bản sao)` (cắt an toàn trong giới hạn 500 ký tự) cùng `type`, `level`, `skills`, `description` từ bản gốc.
  - Hiển thị tóm tắt quy mô nội dung sẽ sao chép (số module, số buổi học, số liên kết tài liệu ngân hàng nếu có) và thông báo khẳng định các lớp đang dùng bản gốc không bị ảnh hưởng.
- **Điều hướng sau tạo:** Khi ghi thành công và snapshot client đã được làm mới (`result.kind === "refreshed"`), đóng modal, hiển thị toast xác nhận và điều hướng sang `/syllabus/$newId`.

### 1.4. Ngoài phạm vi (Out-of-scope đợt này)

- **Lưu giáo trình đã tùy biến của riêng một lớp (`class_id IS NOT NULL`) ngược thành template dùng chung** (bản copy của lớp luôn bị chặn với `404` ở luồng này).
- **Sửa metadata của template hiện có sau khi đã tạo** (**Gap-1** là hạng mục riêng).
- **Nhân bản chọn lọc từng phần** (chỉ sao chép một số module/buổi học được tích chọn) hoặc nhân bản hàng loạt nhiều template cùng lúc.
- **Nhân bản chéo tổ chức (cross-org)** hoặc nhân bản tệp vật lý R2 của tài liệu ngân hàng (ngân hàng tài liệu vốn dùng chung trong org).
- **Đồng bộ/kế thừa hai chiều hoặc theo dõi phiên bản** giữa bản gốc và bản sao (`source_template_id` của bản sao luôn là `NULL`).
- **Soft delete / Undo** sau khi đã nhân bản (tuân theo cơ chế hiện hành của hệ thống — **Gap-4**).

---

## 2. Quy tắc Nghiệp vụ (Business Rules)

### 2.1. Bảng tóm tắt Business Rules

| Mã Rule | Tên quy tắc | Tóm tắt nguyên tắc | Mức độ |
|---|---|---|---|
| `BR-DUP-001` | Bản sao là template độc lập | Chỉ nhận template nguồn (`class_id IS NULL`); bản mới có UUID mới, `classId = null`, `sourceTemplateId = null`, `createdAt` mới | Bắt buộc |
| `BR-DUP-002` | Deep-copy nguyên tử toàn cây nội dung | Copy trong 1 `db.batch`: `syllabus` + `syllabus_module` + `syllabus_lesson` (reset `status = "upcoming"`, giữ `kind`) + `syllabus_lesson_material` (remap `syllabusLessonId`, giữ `materialId` & `position`, bỏ link mồ côi); `totalLessons = tree.lessons.length` | Bắt buộc |
| `BR-DUP-003` | Quy tắc tên bản sao & giới hạn 500 ký tự | Mặc định `${source.name} (Bản sao)` cắt an toàn `<= 500` ký tự; trim khoảng trắng; bắt buộc khác rỗng; cho phép trùng tên tương tự `syllabusCreateSchema` | Bắt buộc |
| `BR-DUP-004` | Chỉnh sửa & chuẩn hóa metadata | Cho phép sửa `name`, `type`, `level`, `skills`, `description` theo chuẩn `classTypeUsesBand` & `normalizeClassLevel`; xử lý an toàn dữ liệu legacy; contract `.strict()` không nhận cây/con trỏ | Bắt buộc |
| `BR-DUP-005` | Template rỗng vẫn nhân bản được | Template có 0 module hoặc có module nhưng 0 buổi học vẫn nhân bản thành công (`201`, `totalLessons = 0`) | Bắt buộc |
| `BR-DUP-006` | Template đang dùng bởi `>= 1` lớp & cô lập tác động | Luôn cho phép nhân bản kể cả khi `inUse >= 1`; lớp đang dùng bản gốc không bị ảnh hưởng; bản sao bắt đầu với `inUse = 0` | Bắt buộc |
| `BR-DUP-007` | Giới hạn quy mô cây `MAX_IMPORT_NODES = 500` | Tổng `modules + lessons + links > 500` trả `422` trước khi ghi batch; đúng `500` vẫn hợp lệ | Bắt buộc |
| `BR-DUP-008` | Cạnh tranh (Concurrency) & Toàn vẹn khi lỗi | Chống TOCTOU khi template gốc vừa bị xóa (`404`); xử lý tài liệu ngân hàng vừa bị xóa trước hoặc trong batch (`422 material-not-found` + rollback); chống double-submit & `KernelSubmitNotice` | Bắt buộc |
| `BR-DUP-009` | Bảo mật, RBAC, Multi-tenant & Anti-IDOR | Mount trong `kernelRoutes` (CSRF + `kernelCtx`); mọi truy vấn lọc `orgId`; ID org khác hoặc ID của class copy (`class_id IS NOT NULL`) đều trả `404` | Bắt buộc |
| `BR-DUP-010` | Chuẩn UI/UX, A11y & Hệ thống thiết kế | Theo `DESIGN.md`; trên `/syllabus` nút `Nhân bản` chặn bubble lên `<Card>` nhưng modal phải mount ngoài `<Card>`; modal không hiển thị Excel import hay `Số buổi dự kiến` | Bắt buộc |

---

### 2.2. Đặc tả chi tiết từng Business Rule

#### `BR-DUP-001` — Bản sao là Template độc lập (Independent Template)
1. **Điều kiện nguồn:** Template nguồn phải tồn tại và thỏa mãn `findTemplate(db, id, ctx.orgId)` (`id = :id AND org_id = :orgId AND class_id IS NULL`) theo đúng định nghĩa ở `apps/server/src/lib/syllabus-curriculum.ts`.
2. **Định danh & thuộc tính gốc của bản sao:**
   - Sinh `newSyllabusId = crypto.randomUUID()`.
   - Gán `orgId = ctx.orgId`.
   - Gán `classId = null` (bắt buộc là template dùng chung, không thuộc lớp nào).
   - Gán `sourceTemplateId = null` (bản sao là một template gốc độc lập mới, không có quan hệ cha-con hay đồng bộ với template nguồn).
   - Gán `createdAt` theo thời điểm tạo bản sao (mặc định DB `unixepoch('subsecond') * 1000`, **không** sao chép `source.createdAt` — bảo đảm thứ tự `ORDER BY createdAt ASC` trong `loadSnapshot` ở `apps/server/src/routes/snapshot.ts` đặt bản sao mới đúng theo thời điểm tạo).
3. **Độc lập sau nhân bản:** Mọi thao tác thêm/sửa/xóa module, buổi học, tài liệu, ghi đè Excel hay xóa template trên bản sao không tác động tới template nguồn và ngược lại.

#### `BR-DUP-002` — Deep-copy toàn bộ cây nội dung & Tính toàn vẹn nguyên tử
1. **Giao dịch nguyên tử:** Toàn bộ lệnh `INSERT` vào `syllabus`, `syllabus_module`, `syllabus_lesson`, và `syllabus_lesson_material` phải chạy trong **một `db.batch(...)` duy nhất** (all-or-nothing theo chuẩn D1/SQLite của hệ thống).
2. **Đọc cây nguồn theo thứ tự chuẩn:** Dùng `selectTemplateTree(db, source.id, ctx.orgId)`:
   - `modules` sắp theo `(position ASC, createdAt ASC)`.
   - `lessons` sắp theo `(position ASC, createdAt ASC)`.
   - `links` sắp theo `(position ASC, createdAt ASC)`.
3. **Sao chép `syllabus_module`:**
   - Sinh UUID mới cho từng module; giữ ánh xạ `oldModuleId -> newModuleId`.
   - Giữ nguyên `title`, `description`, `position`.
   - Gắn `syllabusId = newSyllabusId`, `orgId = ctx.orgId`.
4. **Sao chép `syllabus_lesson`:**
   - Sinh UUID mới cho từng buổi học; giữ ánh xạ `oldLessonId -> newLessonId`.
   - Gắn `moduleId = newModuleId`, `orgId = ctx.orgId`.
   - Giữ nguyên `title`, `objectives`, `materials` (nội dung text), `kind` (`"lesson" | "midterm" | "final"`), `position`.
   - **Reset `status = "upcoming"`:** Mọi `syllabus_lesson` trong bản sao bắt buộc có `status = "upcoming"`, bất kể dữ liệu nguồn trong DB có giá trị `"done"` hay `"current"` (nhất quán với `buildImportBatch` và comment schema `packages/db/src/schema/syllabus.ts:93-99`).
5. **Sao chép `syllabus_lesson_material` (liên kết tài liệu ngân hàng):**
   - Remap `syllabusLessonId = newLessonId` thông qua map `oldLessonId -> newLessonId`.
   - **Giữ nguyên `materialId`** (tài liệu ngân hàng là tài nguyên dùng chung trong `orgId`, không nhân bản bản ghi `material` hay file vật lý) và giữ nguyên `position`, gán `orgId = ctx.orgId`.
   - **Bỏ qua link mồ côi:** Nếu một dòng link trong `links` có `syllabusLessonId` không nằm trong `lessonIds` (dữ liệu mồ côi ngoài cây), bỏ qua link đó an toàn thay vì làm nổ batch (đồng bộ hành vi của `buildTreeInsertStatements` tại `apps/server/src/lib/syllabus-curriculum.ts:196-208`).
6. **Đồng bộ `totalLessons`:** Cột `syllabus.total_lessons` trên bản ghi mới **bắt buộc ghi bằng `tree.lessons.length`** (tổng số buổi học thực tế được sao chép), không copy mù quáng cột `source.totalLessons` vốn có thể lệch ở dữ liệu cũ (giải quyết Conflict C-2 cho bản sao mới).

#### `BR-DUP-003` — Quy tắc tên bản sao (Default Naming, Giới hạn 500 ký tự, Trim & Trùng tên)
1. **Tên gợi ý mặc định trên UI khi mở modal:**
   - Lấy `base = source.name.trim()`, hậu tố mặc định `SUFFIX = " (Bản sao)"` (độ dài 10 ký tự UTF-16).
   - **Giới hạn độ dài tối đa 500 ký tự** (khớp `maxLength={500}` ở `AddSyllabusModal` và chuẩn tiêu đề 500 ký tự trong `packages/api/src/contracts.ts`).
   - Nếu `base.length + SUFFIX.length <= 500`: gợi ý `${base}${SUFFIX}`.
   - Nếu `base.length + SUFFIX.length > 500`: cắt `base` còn tối đa `500 - SUFFIX.length = 490` ký tự theo **ranh giới code point an toàn** (không cắt đứt giữa cặp UTF-16 surrogate của emoji/ký tự đặc biệt, sau đó `.trimEnd()`), rồi ghép `SUFFIX` để tên gợi ý luôn có độ dài `<= 500` và không dư khoảng trắng trước `" (Bản sao)"`.
   - Nếu `source.name.trim()` rỗng (dữ liệu lỗi/legacy hi hữu): gợi ý `"Giáo trình (Bản sao)"`.
2. **Trim & Bắt buộc khác rỗng:**
   - Cả client và server `.trim()` trường `name` trước khi kiểm tra và lưu.
   - Sau khi trim, nếu `name.length === 0`: client chặn submit ngay tại form với thông báo `"Vui lòng nhập tên syllabus."`; server từ chối `400 { error: "invalid body" }`.
   - Sau khi trim, nếu `name.length > 500`: client khóa bằng `maxLength={500}` (và kiểm tra lại khi submit); server từ chối `400 { error: "invalid body" }`.
3. **Quy tắc về trùng tên:**
   - **Cho phép trùng tên** trong cùng một tổ chức (không ràng buộc unique trên `syllabus.name`), đồng nhất hoàn toàn với `syllabusCreateSchema` (`POST /api/syllabus-templates`) và thiết kế bảng `syllabus`.
   - Nhân bản nhiều lần cùng một template gốc mà không đổi tên gợi ý (tạo ra nhiều bản cùng tên `... (Bản sao)`) vẫn hợp lệ; mỗi bản sao có `id` riêng biệt.

#### `BR-DUP-004` — Chỉnh sửa & Chuẩn hóa Metadata (`type`, `level`, `skills`, `description`)
1. **Phạm vi chỉnh sửa trước khi xác nhận:** Form nhân bản điền sẵn 5 trường metadata từ template gốc và cho phép giáo viên sửa trước khi bấm xác nhận:
   - `name`: string (bắt buộc, `1..500` ký tự sau trim).
   - `type`: `"ielts" | "communication"` (điền sẵn từ `source.type`, fallback `"ielts"` nếu giá trị lạ).
   - `level`: string (`0..120` ký tự sau trim).
   - `skills`: `IELTS_SKILLS[]` (`"Writing" | "Speaking" | "Reading" | "Listening"`).
   - `description`: string (`0..10_000` ký tự sau trim, mặc định `""`).
2. **Quy tắc theo `type` & `level` (`classTypeUsesBand` & `normalizeClassLevel`):**
   - Khi `type === "ielts"` (`classTypeUsesBand("ielts") === true`):
     - UI hiển thị trường `Trình độ` (`<Select>`) và cụm chọn `Kỹ năng *` (`ChipMulti`).
     - Giá trị `level` chuẩn là `LEVEL_OPTIONS` (`Band 5.5`, `Band 6.0`, `Band 6.5`, `Band 7.0`, `Band 7.5+`).
     - Server lưu `normalizeClassLevel("ielts", input.level)` (`(level ?? "").trim()`, cho phép `""` hoặc giá trị legacy không rỗng `<= 120` ký tự).
   - Khi `type === "communication"` (`classTypeUsesBand("communication") === false`):
     - UI ẩn cả `Trình độ` và `Kỹ năng *`.
     - Payload gửi đi luôn ép `level: ""` và `skills: []`.
     - Server dùng `normalizeClassLevel("communication", input.level)` để luôn lưu `level = ""` và từ chối `400` nếu nhận `skills.length > 0`.
3. **Quy tắc `skills`:**
   - Với `type === "ielts"`: bắt buộc `skills.length >= 1`, mọi phần tử thuộc `IELTS_SKILLS` và không trùng lặp. Nếu rỗng: client báo lỗi `"Chọn ít nhất một kỹ năng."`; server trả `400` theo `superRefine` (`"Syllabus IELTS cần ít nhất một kỹ năng"`).
   - Với `type === "communication"`: bắt buộc `skills.length === 0`. Nếu khác rỗng: server trả `400` (`"Syllabus Giao tiếp không chọn kỹ năng"`).
4. **Xử lý dữ liệu legacy của template gốc khi mở modal:**
   - **`skills` legacy:** Khi khởi tạo state modal từ bản gốc, lọc `source.skills` qua `skillsFromTemplate(source.skills)` (chỉ giữ giá trị hợp lệ trong `IELTS_SKILLS`, dedupe và chuẩn hóa thứ tự).
     - Nếu template gốc là `ielts` nhưng dữ liệu cũ bị thiếu skill (`[]`) hoặc chỉ chứa skill lạ ngoài chuẩn (`["Grammar"]` → lọc còn `[]`): modal **vẫn mở bình thường** với `skills = []` (không tự động đoán/chọn thay một kỹ năng sai nghiệp vụ), hiển thị rõ `Kỹ năng *` đang trống và yêu cầu giáo viên chọn ít nhất 1 kỹ năng trước khi xác nhận.
   - **`level` legacy:**
     - Nếu template gốc là `ielts` và `source.level.trim()` khác rỗng nhưng không thuộc `LEVEL_OPTIONS` (ví dụ `"5.0"`, `"Foundation"`): UI chèn thêm giá trị legacy đó vào đầu danh sách option của `<Select>` (theo đúng pattern `EditClassModal` tại `apps/web/src/components/modals/edit-class-modal.tsx:256-262`) để bảo toàn trình độ gốc nếu giáo viên không muốn đổi.
     - Nếu template gốc là `ielts` nhưng `source.level.trim() === ""`: hỗ trợ giữ lựa chọn trống (ví dụ option `""` — `"Chưa chọn trình độ"`) hoặc cho phép chọn một mức Band mới.
     - Nếu template gốc là `communication` (nên `source.level` thường là `""`), khi giáo viên chuyển `type` sang `ielts` trong modal và `level` hiện tại đang rỗng, UI gợi ý mặc định `"Band 7.0"` (nhất quán với `AddSyllabusModal`).
   - **Chuyển đổi qua lại `type` trong modal:** Nếu giáo viên đổi từ `ielts` (đã có `skills` và `level`) sang `communication` rồi đổi lại `ielts` trước khi lưu, UI giữ lại lựa chọn `skills`/`level` nháp trước đó để tránh mất thao tác, nhưng khi submit với `communication` luôn gửi `level: ""` và `skills: []`.
5. **Bảo vệ hợp đồng API (`.strict()`):**
   - Schema của request duplicate phải bật `.strict()` và **CHỈ** cho phép 5 trường metadata (`name`, `type`, `level`, `skills`, `description`). Mọi trường dư thừa (`modules`, `totalLessons`, `classId`, `sourceTemplateId`, `orgId`, `id`, v.v.) đều bị từ chối `400 { error: "invalid body" }`. Nội dung cây luôn lấy từ DB của template nguồn.

#### `BR-DUP-005` — Template rỗng (0 module / 0 buổi học)
1. Template nguồn chưa có module nào (`modules.length === 0`, `lessons.length === 0`) **vẫn nhân bản được bình thường**.
2. Template nguồn có `N >= 1` module nhưng tất cả module đều rỗng (`lessons.length === 0`) **vẫn nhân bản được bình thường** — bản sao giữ đủ `N` module rỗng và `totalLessons = 0`.
3. **Không** áp dụng điều kiện chặn `CURRICULUM_EMPTY_TEMPLATE` (rule đó chỉ dành cho hành động nhập giáo trình vào lớp trống).

#### `BR-DUP-006` — Template đang được `>= 1` lớp dùng & Cô lập tác động
1. Khác với nút `Xóa` trong `DeleteSyllabusButton` (bị khóa khi `inUse > 0`), nút `Nhân bản` **luôn khả dụng** dù template gốc đang được `0`, `1` hay nhiều lớp sử dụng (`inUse >= 0`).
2. Quá trình nhân bản **không** đọc/ghi bảng `class`, `class_session`, `lesson`, `enrollment`, `session_package` và **không** kích hoạt `backfillStuckEnrollments`.
3. Các lớp đang dùng bản sao giáo trình của template gốc giữ nguyên hoàn toàn `syllabusId`, `sourceTemplateId`, `schedulingMode`, `sessionsTotal`, lịch học và tiến độ từng buổi.
4. Bản sao mới tạo ra luôn có số lớp đang dùng bằng `0` (`Đang dùng 0 lớp`), `sourceTemplateId = null`, và có thể xóa hoặc sửa độc lập ngay lập tức.

#### `BR-DUP-007` — Giới hạn quy mô cây (`MAX_IMPORT_NODES = 500`)
1. Để bảo đảm an toàn trần tham số/câu lệnh của một `db.batch` trên Cloudflare D1, sử dụng đúng hằng số `MAX_IMPORT_NODES = 500` tại `apps/server/src/lib/syllabus-curriculum.ts`.
2. Công thức đếm node được ghi trong batch:
   `nodeCount = tree.modules.length + tree.lessons.length + tree.links.length`
   *(Nhất quán 100% với `importCurriculumHandler` và `syncCurriculumHandler` trong `apps/server/src/routes/syllabus.ts`; lưu ý các link mồ côi đã bị loại hoặc bỏ qua không tạo statement chèn thực tế thì không được ghi nhận vào batch).*
3. **Biên giới hạn:**
   - `nodeCount <= 500` (bao gồm đúng `500`): **Cho phép** nhân bản (`201`).
   - `nodeCount > 500` (từ `501` trở lên): **Từ chối trước khi chạy `db.batch`** với HTTP **`422`**, body chứa `code` ổn định trong `@teacher-os/api/contracts` (ví dụ `CURRICULUM_TEMPLATE_TOO_LARGE` hoặc `SYLLABUS_TEMPLATE_TOO_LARGE` theo chốt thiết kế kỹ thuật ở Đợt 2) và thông báo tiếng Việt rõ ràng: `"Template quá lớn để nhân bản (vượt giới hạn 500 mục gồm module, buổi học và tài liệu liên kết)."`.
   - Khi bị từ chối `422`, không có bất kỳ dòng nào được ghi vào DB; trên UI giữ modal mở và hiển thị thông báo lỗi đọc được ngay trong modal.

#### `BR-DUP-008` — Xử lý cạnh tranh (Concurrency) & Toàn vẹn khi lỗi
1. **Template gốc vừa bị xóa đồng thời (trước hoặc giữa lúc đọc/ghi):**
   - Nếu `findTemplate(db, id, ctx.orgId)` trả `undefined` → trả **`404`** `{ error: "syllabus not found" }`.
   - **Phòng chống TOCTOU khi một tab/GV khác vừa xóa template gốc:** Nếu template gốc bị xóa giữa bước `findTemplate` và bước đọc cây `selectTemplateTree` (hoặc trước khi `db.batch`), hệ thống không được tạo nhầm một bản sao rỗng từ cây vừa bị xóa; kiểm tra lại sự tồn tại của template nguồn (hoặc gắn điều kiện bảo đảm nguồn còn tồn tại) và trả **`404`** nếu nguồn đã biến mất.
   - **Hành vi UI khi nhận `404`:** Không đóng modal âm thầm với thông báo chung chung; hiển thị lỗi rõ ràng trong modal (`"Giáo trình gốc không còn tồn tại hoặc đã bị xóa. Dữ liệu đã được tải lại."`) và gọi `refresh()` để đồng bộ snapshot mới nhất.
2. **Tài liệu ngân hàng liên kết (`material`) bị xóa đồng thời:**
   - **Pre-check:** Trước khi chạy `db.batch`, thu thập tập `materialId` duy nhất từ các `links` hợp lệ (thuộc các bài học trong cây) và kiểm tra bằng `findExistingMaterialIds(db, ctx.orgId, materialIds)`. Nếu có bất kỳ ID nào không còn tồn tại trong `orgId` → trả **`422`** `{ error: "material-not-found", materialId: missingId, code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND }` (tương đồng contract `syllabus-content-routes.ts` và `importCurriculumHandler`).
   - **FK Race Guard trong `db.batch`:** Nếu tài liệu ngân hàng bị xóa đúng vào khoảnh khắc giữa pre-check và `db.batch` khiến ràng buộc `FOREIGN KEY` (`ON DELETE NO ACTION` trên `syllabus_lesson_material.material_id`) nổ lỗi (`isRollbackableConstraintError(err)` và `/FOREIGN KEY/i`): re-check bằng `findMissingLinkedMaterial`, nếu phát hiện thiếu material → trả **`422`** `material-not-found` kèm `materialId` đầu tiên bị thiếu (**tuyệt đối không để rơi thành `500`**). Toàn bộ `db.batch` đã rollback tự động, không để lại `syllabus`/`module`/`lesson` mồ côi.
   - **Hành vi UI khi nhận `422 material-not-found`:** Giữ nguyên dữ liệu đã nhập trong modal, hiển thị thông báo tiếng Việt dễ hiểu (`"Một tài liệu ngân hàng gắn trong giáo trình gốc vừa bị xóa. Dữ liệu đã được tải lại, vui lòng kiểm tra giáo trình gốc rồi thử lại."`) và gọi `refresh()`.
3. **Chống double-submit & Cơ chế Truthful Kernel Outcome (`useKernelFormSubmit`):**
   - Trong lúc `saving === true`, nút xác nhận (`Nhân bản`), nút `Hủy`, nút `✕` và click backdrop/Escape không được đóng modal hoặc gửi request thứ hai.
   - Chỉ đóng modal, reset form, hiển thị toast thành công (`"Đã nhân bản giáo trình."`) và điều hướng `/syllabus/$newId` khi `result?.kind === "refreshed"` và có `result.id` (tránh lỗi navigate vào store cũ gây trang 404).
   - Nếu `result?.kind === "committed"` hoặc `"outcome-unknown"` (lỗi mạng/5xx/408/429 hoặc mất snapshot refresh): giữ modal mở, khóa nút submit (`submitBlocked`), hiển thị `KernelSubmitNotice` để giáo viên bấm `"Tải lại"` / `"Tải lại & kiểm tra"`, tuyệt đối tránh bấm lại gây tạo trùng bản sao.

#### `BR-DUP-009` — Bảo mật, RBAC, Multi-tenant & Anti-IDOR
1. **Mount trong Kernel Router:** Endpoint nhân bản (`POST /api/syllabus-templates/:id/duplicate`) phải được đăng ký trong `syllabusRoutes` (được mount bên trong `kernelRoutes`), bảo đảm chịu sự bảo vệ của `bootstrapMiddleware` (`kernelCtx`) và guard CSRF (`Origin` + `Content-Type: application/json`).
2. **Xác thực & Vai trò:**
   - Thiếu `kernelCtx` → `401 { error: "unauthorized" }`.
   - User có role `student`, `admin` app-level, hoặc email không thuộc `TEACHER_EMAILS` (khi cấu hình single-org) → `403`.
3. **Phân tách đa tổ chức (Multi-tenant / Anti-IDOR):**
   - Toàn bộ câu truy vấn đọc template nguồn, đọc cây `modules`/`lessons`/`links`, kiểm tra `material`, và ghi dữ liệu mới đều phải kèm `eq(..., ctx.orgId)`.
   - Nếu `:id` là ID hợp lệ nhưng thuộc `orgId` khác → trả **`404 syllabus not found`** (anti-oracle, không trả `403` làm lộ sự tồn tại ID của tenant khác).
4. **Chặn Class Copy:**
   - Nếu `:id` trỏ tới một giáo trình copy của lớp (`class_id IS NOT NULL`, thuộc cùng `orgId`) → `findTemplate` loại trừ vì `isNull(syllabus.classId)` → trả **`404 syllabus not found`**.

#### `BR-DUP-010` — Chuẩn UI/UX, A11y & Hệ thống thiết kế (`DESIGN.md`)
1. **Tính nhất quán thiết kế (`DESIGN.md`):**
   - Sử dụng toàn bộ semantic tokens Light/Dark của hệ thống (không hard-code màu hex).
   - Nút kích hoạt `Nhân bản` trên thẻ danh sách (`/syllabus`) và trên `PageHead` trang chi tiết (`/syllabus/$syllabusId`) dùng `variant="secondary"` hoặc `"outline"` (nút hành động chính trên modal xác nhận dùng `Button primary` mực đậm `bg-primary text-primary-foreground`; không dùng `danger`).
2. **Kỹ thuật chống click/key xuyên Card trên `/syllabus` (Bắt buộc):**
   - Thẻ template trên `/syllabus` là một phần tử điều hướng có `onClick` + `onKeyDown` (`Enter`/`Space`).
   - Cụm nút hành động chứa `Nhân bản` và `Xóa` phải chặn `e.stopPropagation()` cho `onClick` và `onKeyDown` khi phím là `"Enter"` hoặc `" "` (theo mẫu `DeleteSyllabusButton`), nhưng không chặn `Escape` hay `Tab`.
   - **Quan trọng:** Vì `Modal` trong `apps/web/src/components/ui/modal.tsx` render inline (không dùng React Portal), **`DuplicateSyllabusModal` KHÔNG được render bên trong `<Card>`** mà phải render ở cấp trang (`SyllabusRoute`) ngang hàng với `AddSyllabusModal` (tương tự cơ chế đóng/mở bằng state `duplicateTarget: SyllabusTemplate | null`) để tránh click/gõ phím trong modal kích hoạt sự kiện của `<Card>`.
3. **Cấu trúc Modal Nhân bản:**
   - Tiêu đề rõ ràng bằng tiếng Việt: `"Nhân bản giáo trình"`.
   - Có tóm tắt nguồn đang nhân bản (read-only): tên bản gốc, quy mô `X module · Y buổi học` (và số tài liệu ngân hàng liên kết nếu `> 0`), cùng câu ghi chú rõ: `"Bản sao sẽ là giáo trình mẫu độc lập. Các lớp đang dùng giáo trình gốc không bị ảnh hưởng."`.
   - Các trường form: `Tên syllabus *`, `Loại lớp` (`IELTS` / `Giao tiếp`), `Trình độ` (khi `classTypeUsesBand`), `Kỹ năng *` (khi `ielts`), `Mô tả`.
   - **Không** hiển thị trường `Số buổi dự kiến` (vì số buổi được suy ra chính xác từ cây nội dung copy) và **không** hiển thị nút chọn file Excel / tải file mẫu (tránh nhầm lẫn với luồng tạo mới hoặc ghi đè file).
4. **A11y & Responsive:**
   - Hỗ trợ focus trap, đóng bằng `Escape` (khi không `saving`), điều khiển hoàn toàn bằng bàn phím.
   - Đảm bảo không tràn ngang trên desktop (`1440px`), tablet (`768px`) và mobile (`375px`).

---

## 3. Cây Ticket (Initiative → Epic → User Stories) & Acceptance Criteria

### 3.1. Phân cấp cây Ticket

- **Initiative:** `INIT-SYLLABUS-TEMPLATES` — Hoàn thiện vòng đời quản trị giáo trình mẫu dùng chung (Teacher OS)
- **Epic:** `EPIC-DUP-SYLLABUS` — Nhân bản giáo trình mẫu từ template sẵn có (Gap-3)
  - `US-DUP-01`: Nhân bản template từ danh sách `/syllabus` kèm chỉnh sửa metadata
  - `US-DUP-02`: Nhân bản template từ trang chi tiết `/syllabus/$syllabusId` và kiểm chứng tính độc lập
  - `US-DUP-03`: Deep-copy toàn vẹn cấu trúc, loại buổi thi, tài liệu ngân hàng và bảo vệ lớp đang dùng
  - `US-DUP-04`: Validation form nhân bản, quy tắc đặt tên 500 ký tự và chuẩn hóa metadata / dữ liệu legacy
  - `US-DUP-05`: Xử lý biên quy mô (template rỗng, 500/501 nodes) và tình huống cạnh tranh đồng thời
  - `US-DUP-06`: Bảo mật RBAC, Multi-tenant (Anti-IDOR), hợp đồng strict và chặn bản copy của lớp

---

### 3.2. User Stories & Acceptance Criteria (Chuẩn EARS + Gherkin)

#### `US-DUP-01` — Nhân bản template từ danh sách `/syllabus` kèm chỉnh sửa metadata
> **Là** giáo viên trong tổ chức, **tôi muốn** nhấn nút `Nhân bản` ngay trên thẻ giáo trình ở danh sách `/syllabus` và chỉnh sửa tên/metadata trước khi lưu, **để** nhanh chóng tạo ra một giáo trình mẫu mới phục vụ khóa học biến thể mà không phải nhập lại nội dung.

**Tiêu chí chấp nhận (EARS):**
1. **Ubiquitous:** Mỗi thẻ template trên `/syllabus` phải hiển thị nút `Nhân bản` khả dụng bất kể giá trị `Đang dùng N lớp`.
2. **Event-driven:** Khi giáo viên nhấn nút `Nhân bản` (hoặc kích hoạt bằng phím `Enter`/`Space` trên nút đó), hệ thống phải ngăn điều hướng vào trang chi tiết của template gốc và mở modal `"Nhân bản giáo trình"` với các trường metadata điền sẵn từ template gốc (`name = "${source.name} (Bản sao)"` đã xử lý giới hạn 500 ký tự).
3. **Event-driven:** Khi giáo viên chỉnh sửa metadata hợp lệ và nhấn nút xác nhận trong modal, hệ thống phải gửi lệnh nhân bản lên server, đợi snapshot làm mới thành công (`refreshed`), đóng modal, hiển thị toast `"Đã nhân bản giáo trình."` và điều hướng sang `/syllabus/$newId`.
4. **State-driven:** Trong lúc yêu cầu đang xử lý (`saving`), hệ thống phải vô hiệu hóa nút xác nhận và chặn đóng/submit trùng lặp.

**Kịch bản Gherkin:**
```gherkin
Scenario: Nhân bản thành công từ thẻ template trên trang /syllabus và đổi metadata
  Given tôi đang đăng nhập với vai trò giáo viên và ở trang "/syllabus"
  And hệ thống có template "IELTS Writing 7.0" (type = "ielts", level = "Band 7.0", skills = ["Writing"], 2 module, 6 buổi)
  When tôi nhấn nút "Nhân bản" trên thẻ "IELTS Writing 7.0"
  Then trình duyệt vẫn ở "/syllabus" và modal "Nhân bản giáo trình" được mở
  And ô "Tên syllabus *" được điền sẵn "IELTS Writing 7.0 (Bản sao)"
  And "Loại lớp" là "IELTS", "Trình độ" là "Band 7.0", "Kỹ năng *" đã chọn "Writing"
  When tôi đổi tên thành "IELTS Writing & Speaking 6.5", chọn "Band 6.5", chọn thêm kỹ năng "Speaking", sửa mô tả thành "Lộ trình nâng cao"
  And tôi nhấn nút xác nhận "Nhân bản" trong modal
  Then hệ thống điều hướng sang "/syllabus/<newId>" với <newId> khác ID template gốc
  And trang chi tiết mới hiển thị tiêu đề "IELTS Writing & Speaking 6.5", tag "Writing", "Speaking", "Band 6.5"
  And hiển thị "6" tổng buổi, "2" module và "Đang dùng 0 lớp"
```

---

#### `US-DUP-02` — Nhân bản template từ trang chi tiết `/syllabus/$syllabusId` và kiểm chứng tính độc lập
> **Là** giáo viên đang xem chi tiết một giáo trình mẫu, **tôi muốn** có thể nhân bản trực tiếp từ trang `/syllabus/$syllabusId`, **để** tạo ngay một phiên bản rẽ nhánh và chỉnh sửa trên bản mới mà không làm hỏng bản gốc.

**Tiêu chí chấp nhận (EARS):**
1. **Ubiquitous:** Trang `/syllabus/$syllabusId` phải hiển thị nút `Nhân bản` ở `PageHead`.
2. **Event-driven:** Khi giáo viên mở modal từ `/syllabus/$syllabusId` và bấm xác nhận (giữ nguyên tên gợi ý hoặc đổi tên), hệ thống phải tạo bản sao mới, làm mới snapshot và điều hướng sang `/syllabus/$newId`.
3. **State-driven:** Sau khi điều hướng sang `/syllabus/$newId`, việc thêm/sửa/xóa module, buổi học hoặc xóa hẳn template bản sao chỉ tác động đến bản sao mới, giữ nguyên 100% nội dung và số lớp đang dùng của template gốc.

**Kịch bản Gherkin:**
```gherkin
Scenario: Nhân bản từ trang chi tiết giữ tên gợi ý mặc định và chỉnh sửa độc lập
  Given tôi đang xem trang chi tiết "/syllabus/<sourceId>" của template "Giao tiếp Cơ bản" (type = "communication", 1 module, 3 buổi)
  When tôi nhấn nút "Nhân bản" ở đầu trang
  Then modal "Nhân bản giáo trình" mở ra với tên "Giao tiếp Cơ bản (Bản sao)"
  And "Loại lớp" đang chọn "Giao tiếp" và các trường "Trình độ", "Kỹ năng" đang ẩn
  When tôi giữ nguyên thông tin và nhấn xác nhận "Nhân bản"
  Then URL chuyển sang "/syllabus/<newId>" (<newId> khác <sourceId>)
  And trang hiển thị tiêu đề "Giao tiếp Cơ bản (Bản sao)" cùng đủ 1 module và 3 buổi học
  When tôi thêm 1 buổi học mới vào "<newId>" và xóa 1 buổi học cũ của "<newId>"
  And tôi quay lại "/syllabus/<sourceId>"
  Then template gốc "Giao tiếp Cơ bản" vẫn giữ nguyên 3 buổi học ban đầu
```

---

#### `US-DUP-03` — Deep-copy toàn vẹn cấu trúc, loại buổi thi, tài liệu ngân hàng & bảo vệ lớp đang dùng
> **Là** giáo viên quản lý nhiều lớp đang học theo một giáo trình mẫu, **tôi muốn** nhân bản giáo trình đó dù nó đang được nhiều lớp sử dụng, kèm toàn bộ buổi thi và tài liệu ngân hàng gắn sẵn, **để** bản sao có đầy đủ tài nguyên giảng dạy còn các lớp đang học vẫn an toàn tuyệt đối.

**Tiêu chí chấp nhận (EARS):**
1. **State-driven:** Khi template gốc đang được `N >= 1` lớp sử dụng (`Đang dùng N lớp`), nút `Nhân bản` vẫn phải kích hoạt bình thường trên cả `/syllabus` và `/syllabus/$syllabusId`.
2. **Event-driven:** Khi nhân bản thành công một template có module, buổi học (gồm `lesson`, `midterm`, `final`), và liên kết tài liệu ngân hàng (`syllabus_lesson_material`), hệ thống phải:
   - Sinh UUID mới cho syllabus, toàn bộ module và toàn bộ buổi học.
   - Giữ nguyên thứ tự `position`, `title`, `description` (module), `objectives`, `materials`, `kind` (buổi học).
   - Đặt lại `status = "upcoming"` cho 100% buổi học của bản sao (kể cả khi dữ liệu nguồn có `status = "done"` hoặc `"current"`).
   - Remap `syllabusLessonId` mới trên `syllabus_lesson_material`, giữ nguyên `materialId` và `position`; bỏ qua an toàn mọi link mồ côi.
   - Ghi `sourceTemplateId = null`, `classId = null`, `totalLessons` bằng số buổi học thực tế.
3. **Unwanted Behavior:** Thao tác nhân bản không được thay đổi `class.syllabus_id`, bản copy giáo trình của các lớp đang học, lịch học hay tiến độ điểm danh của bất kỳ lớp nào.

**Kịch bản Gherkin:**
```gherkin
Scenario: Nhân bản template đang được 1 lớp sử dụng kèm buổi thi và tài liệu ngân hàng
  Given template gốc T1 đang được lớp "IELTS K12" sử dụng (Đang dùng 1 lớp)
  And T1 có 2 module; Module 1 có "Buổi 1" (kind = "lesson", gắn 2 tài liệu ngân hàng mat-1 pos 0 và mat-2 pos 1) và "Buổi 2" (kind = "midterm"); Module 2 có "Buổi 3" (kind = "final")
  And dữ liệu DB của một buổi trong T1 từng mang status legacy = "done"
  When tôi nhân bản T1 thành template mới T2
  Then T2 trả về thành công với "Đang dùng 0 lớp" và sourceTemplateId = null
  And các module, buổi học trong T2 có UUID mới khác hoàn toàn T1 và bản copy của lớp "IELTS K12"
  And thứ tự module, buổi học, nhãn buổi thi "Giữa kỳ"/"Cuối kỳ" và danh sách tài liệu ngân hàng (mat-1, mat-2 đúng thứ tự) được giữ nguyên trên T2
  And mọi syllabus_lesson trong T2 đều có status = "upcoming" và T2.totalLessons = 3
  And T1 vẫn hiển thị "Đang dùng 1 lớp" với lớp "IELTS K12" không bị thay đổi lịch hay tiến độ
```

---

#### `US-DUP-04` — Validation form, quy tắc tên 500 ký tự & chuẩn hóa metadata / dữ liệu legacy
> **Là** giáo viên, **tôi muốn** form nhân bản tự động xử lý tên dài gần 500 ký tự, hỗ trợ chuyển loại lớp hoặc bổ sung dữ liệu thiếu từ template cũ và báo lỗi rõ ràng khi nhập thiếu, **để** không gặp lỗi ngầm hay làm hỏng dữ liệu.

**Tiêu chí chấp nhận (EARS):**
1. **State-driven:** Khi `source.name.trim()` có độ dài khiến `${source.name} (Bản sao)` vượt quá 500 ký tự, modal phải cắt phần tên gốc an toàn (không cắt đứt cặp surrogate UTF-16) về tối đa 490 ký tự đã trim cuối rồi ghép `" (Bản sao)"` để tổng độ dài `<= 500` ký tự.
2. **Unwanted Behavior:** Nếu `name.trim()` rỗng hoặc `type === "ielts"` mà `skills.length === 0`, hệ thống phải chặn submit phía client và hiển thị thông báo tiếng Việt (`"Vui lòng nhập tên syllabus."` / `"Chọn ít nhất một kỹ năng."`), hoặc từ chối `400 invalid body` nếu gọi API trực tiếp.
3. **Event-driven:** Khi giáo viên đổi `type` sang `"communication"`, UI phải ẩn `Trình độ` và `Kỹ năng *`, đồng thời server phải lưu `level = ""` và `skills = "[]"`.
4. **State-driven:** Nếu template gốc là `ielts` nhưng dữ liệu legacy có `skills` rỗng hoặc chứa kỹ năng ngoài `IELTS_SKILLS`, modal vẫn phải mở không lỗi, lọc chỉ giữ kỹ năng hợp lệ qua `skillsFromTemplate`, và yêu cầu giáo viên chọn ít nhất 1 kỹ năng nếu danh sách sau lọc rỗng. Nếu `level` gốc là giá trị legacy ngoài `LEVEL_OPTIONS`, `<Select>` phải giữ giá trị đó trong danh sách chọn.
5. **Ubiquitous:** Hệ thống phải cho phép đặt tên bản sao trùng với tên template gốc hoặc template khác trong tổ chức.

**Kịch bản Gherkin:**
```gherkin
Scenario: Tên gốc 498 ký tự được cắt an toàn khi gợi ý tên bản sao
  Given template gốc có tên dài 498 ký tự
  When tôi mở modal "Nhân bản giáo trình"
  Then ô "Tên syllabus *" được điền sẵn chuỗi dài tối đa 500 ký tự và kết thúc bằng " (Bản sao)"

Scenario: Chặn submit khi để trống tên hoặc bỏ hết kỹ năng IELTS
  Given tôi đang mở modal "Nhân bản giáo trình" của một template IELTS
  When tôi xóa trắng ô tên và nhấn xác nhận
  Then form không gửi API và hiển thị lỗi "Vui lòng nhập tên syllabus."
  When tôi nhập tên hợp lệ nhưng bỏ chọn toàn bộ kỹ năng IELTS và nhấn xác nhận
  Then form không gửi API và hiển thị lỗi "Chọn ít nhất một kỹ năng."

Scenario: Nhân bản template IELTS thiếu kỹ năng legacy
  Given template gốc là type = "ielts" nhưng dữ liệu cũ trong DB có skills = "[]" và level = "5.0"
  When tôi mở modal "Nhân bản giáo trình"
  Then modal hiển thị bình thường với trình độ giữ giá trị "5.0" và không có kỹ năng nào được chọn sẵn
  When tôi chọn kỹ năng "Reading" và bấm xác nhận
  Then template mới được tạo thành công với skills = ["Reading"] và level = "5.0"
```

---

#### `US-DUP-05` — Edge cases quy mô (template rỗng, 500/501 nodes) & cạnh tranh đồng thời
> **Là** giáo viên và quản trị chất lượng hệ thống, **tôi muốn** việc nhân bản template rỗng hoạt động trơn tru, template quá 500 mục được chặn an toàn trước khi ghi, và mọi xóa đồng thời không tạo dữ liệu rác, **để** hệ thống ổn định tuyệt đối trên D1/SQLite.

**Tiêu chí chấp nhận (EARS):**
1. **Event-driven:** Khi nhân bản một template rỗng (0 module hoặc chỉ có module rỗng không có buổi học), hệ thống phải tạo thành công template mới với `201 Created`, `totalLessons = 0` và đúng cấu trúc module rỗng.
2. **If-then:** Nếu tổng số node sao chép (`modules.length + lessons.length + links.length`) vượt quá `MAX_IMPORT_NODES` (`500`), server phải từ chối với HTTP `422` trước khi chạy `db.batch` và không tạo bất kỳ bản ghi nào. Đúng `500` node vẫn phải thành công (`201`).
3. **If-then:** Nếu template gốc bị người dùng/tab khác xóa trước hoặc ngay trong lúc nhân bản, server phải trả `404` và tuyệt đối không tạo bản sao rỗng; modal phải báo lỗi rõ và gọi `refresh()` cập nhật giao diện.
4. **If-then:** Nếu một tài liệu ngân hàng gắn trên template gốc bị xóa ngay trước hoặc trong `db.batch`, server phải trả `422` (`error: "material-not-found"`, kèm `materialId`), toàn bộ batch rollback không để lại dữ liệu dở dang, và UI giữ modal mở cùng thông báo lỗi + `refresh()`.
5. **State-driven:** Nếu kết nối chập chờn gây trạng thái `committed` hoặc `outcome-unknown`, UI phải giữ modal mở, khóa nút submit và hiển thị `KernelSubmitNotice` cho phép bấm tải lại để kiểm tra trước khi làm thao tác khác.

**Kịch bản Gherkin:**
```gherkin
Scenario: Nhân bản template rỗng thành công
  Given template gốc "Khung trống" có 0 module và 0 buổi học
  When tôi nhân bản template này
  Then API trả về 201 Created với id mới
  And trang chi tiết bản sao hiển thị "0" tổng buổi và "0" module

Scenario: Chặn template vượt ngưỡng 500 node (501 node)
  Given template gốc có tổng (modules + lessons + links) = 501
  When tôi gọi nhân bản template đó
  Then API trả về HTTP 422 với mã lỗi vượt giới hạn 500 mục
  And không có bản ghi syllabus, module, lesson hay link mới nào được lưu trong DB
  And modal vẫn mở và hiển thị thông báo lỗi vượt giới hạn 500 mục

Scenario: Template gốc bị xóa đồng thời khi đang mở modal nhân bản
  Given tôi đã mở modal "Nhân bản giáo trình" cho template T1
  And ở một phiên làm việc khác, T1 vừa bị xóa thành công
  When tôi nhấn xác nhận "Nhân bản" trên modal đang mở
  Then server trả về 404 và không tạo bản sao mới
  And modal hiển thị thông báo giáo trình gốc không còn tồn tại và danh sách nền được tải lại
```

---

#### `US-DUP-06` — Bảo mật, RBAC, Multi-tenant & Chặn Class Copy
> **Là** chủ hệ thống Teacher OS, **tôi muốn** endpoint nhân bản chặn triệt để truy cập trái phép, truy cập chéo tổ chức (IDOR), giả mạo payload và nhân bản nhầm giáo trình riêng của lớp, **để** bảo toàn ranh giới tenant và toàn vẹn dữ liệu.

**Tiêu chí chấp nhận (EARS):**
1. **Unwanted Behavior:** Mọi request tới endpoint nhân bản thiếu session (`401`), từ `student` hoặc `admin` app-level (`403`), hoặc thiếu `Origin` / sai `Content-Type` (`403`/`400` theo kernel CSRF guard) đều phải bị từ chối.
2. **Unwanted Behavior:** Nếu truyền `:id` thuộc tổ chức khác (`orgId !== ctx.orgId`) hoặc `:id` là bản giáo trình copy của một lớp (`class_id IS NOT NULL`), server phải trả `404 { error: "syllabus not found" }` (anti-oracle, không trả `403`, không tạo bản sao).
3. **Unwanted Behavior:** Nếu payload gửi lên có trường ngoài `{ name, type, level, skills, description }` (ví dụ `modules`, `classId`, `sourceTemplateId`, `totalLessons`, `orgId`), server phải trả `400 { error: "invalid body" }` nhờ `.strict()`.

**Kịch bản Gherkin:**
```gherkin
Scenario: Chặn IDOR chéo tổ chức và chặn nhân bản class copy
  Given Org A có template T_A và lớp C_A có bản copy giáo trình S_ClassA (class_id = C_A)
  And tôi đăng nhập với tài khoản giáo viên thuộc Org B
  When tôi gửi POST "/api/syllabus-templates/<T_A>/duplicate" với body hợp lệ
  Then server trả về HTTP 404 "syllabus not found" và không tạo dữ liệu nào ở Org B
  When giáo viên Org A gửi POST "/api/syllabus-templates/<S_ClassA>/duplicate"
  Then server trả về HTTP 404 "syllabus not found"

Scenario: Chặn payload dư trường ngoài hợp đồng strict
  Given tôi là giáo viên hợp lệ của Org A và sở hữu template T_A
  When tôi gửi POST "/api/syllabus-templates/<T_A>/duplicate" kèm field "sourceTemplateId": "<T_A>" hoặc "modules": []
  Then server trả về HTTP 400 "invalid body"
```

---

## 4. Bộ tiêu chí QA / E2E Smoke Checklist (cho Trang — Test Architect ở Đợt 3)

### 4.1. Checklist Unit & Contract Tests (`packages/api`, `apps/web`)

| ID | Hạng mục kiểm thử | Input / Điều kiện | Kết quả kỳ vọng | Mức ưu tiên |
|---|---|---|---|---|
| `UT-DUP-01` | Helper đặt tên bản sao mặc định | Tên thường `"IELTS 7.0"`, tên có khoảng trắng 2 đầu, tên rỗng, tên dài `490`, `491`, `500` ký tự, tên chứa emoji/UTF-16 surrogate tại vị trí `489-490` | Chuỗi trả về luôn `<= 500` ký tự, không cắt đứt cặp surrogate, kết thúc bằng `" (Bản sao)"`, không có khoảng trắng thừa trước hậu tố | P0 |
| `UT-DUP-02` | Zod schema duplicate request (`.strict()`) | Body hợp lệ IELTS/Communication; body rỗng tên / chỉ khoảng trắng; body `> 500` tên; IELTS `skills = []`; Communication `skills = ["Writing"]`; body có extra key (`modules`, `classId`, `sourceTemplateId`) | Valid case pass & trim `name`/`description`; invalid/extra key fail Zod validation | P0 |
| `UT-DUP-03` | `kernelCommand` mapping | Action `duplicate-syllabus` với `syllabusId` & 5 trường metadata | Trả về `method: "POST"` (mặc định), `path: "/api/syllabus-templates/${encodeURIComponent(id)}/duplicate"`, body đúng 5 trường | P0 |
| `UT-DUP-04` | Modal prefill & legacy fallback (`Add`/Duplicate modal test) | Template gốc có `level = "5.0"` (ngoài `LEVEL_OPTIONS`), `skills = ["Grammar", "Writing", "Writing"]` hoặc `[]`; đổi `type` qua lại `ielts` ↔ `communication` | Giữ option legacy `"5.0"`, `skillsFromTemplate` lọc còn `["Writing"]` (hoặc `[]` và chặn submit với lỗi rõ), đổi sang `communication` ẩn Band/Kỹ năng và gửi `level: ""`, `skills: []` | P1 |

### 4.2. Checklist Backend Integration & Concurrency Tests (`apps/server`, libSQL `PRAGMA foreign_keys = ON`)

| ID | Kịch bản kiểm thử | Thiết lập & Thao tác | Kết quả kỳ vọng | Mức ưu tiên |
|---|---|---|---|---|
| `IT-DUP-01` | Deep-copy đầy đủ & độc lập | Seed template có 2 module, buổi `lesson`/`midterm`/`final`, có buổi `status = "done"` & `"current"`, có link tài liệu `file`/`link` theo thứ tự `position 0, 1` và 1 link mồ côi (nếu DB cho phép hoặc kiểm tra helper `buildTreeInsertStatements`); gọi `POST .../duplicate` với metadata mới | Trả `201 { id }`; `classId = null`, `sourceTemplateId = null`, `totalLessons = 3`, `createdAt` mới; module/lesson có UUID mới; giữ `position`, `kind`, `objectives`, `materials`; 100% lesson mới có `status = "upcoming"`; `syllabus_lesson_material` remap `syllabusLessonId` mới, giữ `materialId` & `position`; snapshot `GET /api/kernel` không lộ `objectKey`/`createdBy`/`usageCount` | P0 |
| `IT-DUP-02` | Template đang được lớp dùng (`inUse >= 1`) | Seed lớp đã import template T1 (có buổi dạy & học viên); nhân bản T1 → T2; sau đó sửa/xóa T2 | T2 tạo `201`; T1, bản copy lớp và `class` không đổi bất kỳ cột nào; sửa/xóa T2 không ảnh hưởng T1 hay lớp | P0 |
| `IT-DUP-03` | Template rỗng (0 module & module 0 buổi) | Test case A: 0 module; Test case B: 2 module đều 0 buổi | Cả A và B trả `201`; `totalLessons = 0`; case B giữ đủ 2 module rỗng | P0 |
| `IT-DUP-04` | Chuẩn hóa `type`, `level`, `skills` & cho phép trùng tên | Test đổi `ielts` → `communication` (gửi `level: "Band 7.0"`, `skills: []`); nhân bản giữ nguyên tên đã tồn tại trong org | Bản `communication` lưu `level = ""`, `skills = "[]"`; 2 template trùng tên đều trả `201` với `id` khác nhau | P1 |
| `IT-DUP-05` | Biên `MAX_IMPORT_NODES` (`500` vs `501`) | Case 1: tổng `modules + lessons + links = 500`; Case 2: tổng `= 501` | Case 1 trả `201`; Case 2 trả `422` kèm mã lỗi quá giới hạn và `0` bản ghi mới trong DB | P0 |
| `IT-DUP-06` | Concurrency: template gốc vừa bị xóa | Xóa T1 trước hoặc mô phỏng xóa giữa `findTemplate` và bước đọc/ghi | Trả `404 { error: "syllabus not found" }`; không có bản ghi template rỗng nào được tạo trong DB | P0 |
| `IT-DUP-07` | Concurrency: tài liệu ngân hàng bị xóa trước / trong batch | Case A: link trỏ `materialId` đã bị xóa trước khi gọi; Case B: hook/giả lập FK failure giữa pre-check và `db.batch` | Cả 2 case trả `422` `{ error: "material-not-found", materialId }`, không trả `500`, toàn bộ batch rollback sạch (`syllabus`/`module`/`lesson` mới = 0) | P0 |
| `IT-DUP-08` | Security: Auth, RBAC, CSRF, IDOR, Class Copy | (a) Không cookie → `401`; (b) Role `student`/`admin` → `403`; (c) Thiếu/sai `Origin` → `403`; (d) ID template org B gọi từ org A → `404`; (e) ID bản copy của lớp (`class_id IS NOT NULL`) → `404`; (f) JSON lỗi / extra field → `400` | Mọi status code và body đúng quy ước; org B không đọc/nhân bản được template org A | P0 |

### 4.3. Checklist E2E Playwright Smoke (`apps/e2e/specs/`)

| ID | Kịch bản E2E | Các bước thao tác chính | Assert bắt buộc | Mức ưu tiên |
|---|---|---|---|---|
| `E2E-DUP-01` | Happy path từ `/syllabus` trên template đang được lớp sử dụng | Tạo template có buổi thường + `midterm`/`final` + tài liệu ngân hàng; tạo lớp nhập template (`Đang dùng 1 lớp`); về `/syllabus` bấm `Nhân bản` trên card; sửa tên/band/kỹ năng/mô tả và xác nhận | Không mở nhầm trang gốc khi bấm `Nhân bản`; toast thành công; tự điều hướng `/syllabus/$newId`; thấy đủ module/buổi/badge `Giữa kỳ`/`Cuối kỳ`/badge đếm tài liệu và `Đang dùng 0 lớp`; sửa bản sao rồi kiểm tra bản gốc & lớp vẫn nguyên vẹn | P0 |
| `E2E-DUP-02` | Happy path từ `/syllabus/$syllabusId` giữ tên gợi ý `(Bản sao)` | Mở `/syllabus/$sourceId`, bấm `Nhân bản` trên `PageHead`, giữ nguyên `${name} (Bản sao)` và bấm xác nhận | Điều hướng sang `/syllabus/$newId`, tiêu đề trang mới mang hậu tố `(Bản sao)`, StatCard khớp số module/buổi | P0 |
| `E2E-DUP-03` | Validation inline & chuyển loại lớp `IELTS` ↔ `Giao tiếp` | Mở modal: xóa rỗng tên → bấm lưu; nhập tên, bỏ chọn hết skill → bấm lưu; chuyển sang `Giao tiếp` → bấm lưu | Báo lỗi inline `"Vui lòng nhập tên syllabus."` và `"Chọn ít nhất một kỹ năng."`; khi chuyển sang `Giao tiếp`, trường Band & Kỹ năng biến mất và tạo thành công với tag `"Giao tiếp"` | P1 |
| `E2E-DUP-04` | Nhân bản template rỗng từ UI | Tạo template 0 module, mở modal nhân bản và xác nhận | Chuyển sang `/syllabus/$newId` hiển thị `0` tổng buổi, `0` module và trạng thái empty module | P1 |
| `E2E-DUP-05` | Chống double-submit & xử lý lỗi cạnh tranh | (a) Giữ request chậm/mock trả về chậm → kiểm tra nút bị disable khi đang gửi; (b) Xóa template gốc qua API trong lúc modal đang mở → bấm xác nhận | Chỉ phát 1 POST request; case (b) modal giữ nguyên hiển thị thông báo lỗi bản gốc đã bị xóa và nền cập nhật sau refresh | P1 |
| `E2E-DUP-06` | A11y bàn phím, Responsive & Light/Dark mode | Thực hiện ở viewport `1440×900` và `375×812` (cả Light & Dark): Tab tới nút `Nhân bản` trên card, bấm `Enter`, kiểm tra focus trong modal, bấm `Escape`, kiểm tra không tràn ngang | `Enter`/`Space` trên nút mở modal không điều hướng card; `Escape` đóng modal; không tràn ngang ở `375px` (`scrollWidth <= innerWidth`) | P1 |

---

### 4.4. Ghi chú bàn giao liên vai trò (Wave 1 → Wave 2/3)

- **Gửi Khoa (System Architect — Đợt 2):**
  - Endpoint đề xuất: `POST /api/syllabus-templates/:id/duplicate` đăng ký trong `syllabusRoutes` (bên trong `kernelRoutes`), contract schema đặt trong `packages/api/src/contracts.ts` với `.strict()`.
  - Đề xuất tái sử dụng helper trong `apps/server/src/lib/syllabus-curriculum.ts` (`findTemplate`, `selectTemplateTree`, `buildTreeInsertStatements`, `findExistingMaterialIds`, `MAX_IMPORT_NODES`) để giữ một nguồn sự thật cho deep-copy cây và xử lý link mồ côi.
  - Lưu ý xử lý anti-TOCTOU khi template gốc vừa bị xóa giữa `findTemplate` và `selectTemplateTree`/`db.batch`, và FK race guard cho `syllabus_lesson_material` trả `422 material-not-found` thay vì `500`.
- **Gửi Linh (UX Designer — Đợt 2):**
  - Tuân thủ `DESIGN.md`: trên `/syllabus`, render `DuplicateSyllabusModal` ở cấp trang (ngoài `<Card>`) để tránh lỗi inline modal nhận event click/key của `<Card>`.
  - Trong modal nhân bản: bỏ trường `Số buổi dự kiến` và khối `Nhập từ Excel`, thay bằng khối tóm tắt cấu trúc sẽ nhân bản và thông điệp cô lập lớp đang dùng; hỗ trợ hiển thị `level` legacy nếu không nằm trong 5 mức `LEVEL_OPTIONS`.
- **Gửi Trang (Test Architect — Đợt 3):**
  - Dùng bảng `UT-DUP-*`, `IT-DUP-*` và `E2E-DUP-*` ở Mục 4 làm ma trận nghiệm thu tối thiểu; đặc biệt phủ kỹ case `inUse >= 1`, `status = "upcoming"`, `syllabus_lesson_material` remap + race `422`, biên `500`/`501` node, và chặn `class_id IS NOT NULL` (`404`).
