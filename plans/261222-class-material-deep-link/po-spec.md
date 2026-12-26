# Đặc tả Sản phẩm (PO Spec) — Sao chép & Mở link chính xác Tài liệu chung của lớp học

- **Feature / Nhánh:** `feat/class-material-deep-link` (nền `origin/develop @ f2329558`)
- **Worktree làm việc:** `/data/projects/teacher-os-feat-class-material-deep-link`
- **Phụ trách PO Spec:** Thảo (Product Owner)
- **Ngày lập:** `2026-12-22`
- **Trạng thái:** `Đợt 1 (PO) — Ready for Reconciliation với Kiến trúc (Khoa) & UX (Linh)`
- **Mục tiêu hạ tầng dữ liệu:** **0 DB migration** (tái sử dụng nguyên trạng schema `class_material`, `material`, `enrollment`, `class`).
- **Đối chiếu mã nguồn thực tế:**
  - `apps/web/src/components/class-detail/class-shared-materials-tab.tsx` (`ClassSharedMaterialsTab`, `useCanWriteMaterials`, `detach`, `togglePin`)
  - `apps/web/src/lib/student-portal-url.ts` (`DEFAULT_STUDENT_PORTAL_ORIGIN`, `resolveStudentPortalOrigin`, `normalizeSafeVocabGroupId`, `buildStudentClassSessionUrl`)
  - `apps/web/src/components/class-detail/class-sessions-section.tsx` (`COPY_FEEDBACK_DURATION_MS = 2000`, `copiedTarget`, `copyLiveStatus`, `copySeqRef`)
  - `apps/web/src/components/vocab/use-vocab-copy-link.ts` (`useVocabCopyLink`, `clearIfMatches`)
  - `apps/web/src/components/materials/material-item.tsx` (`MaterialItem`, `MaterialOpenActions`)
  - `apps/student/src/components/class/class-materials-tab.tsx` (`ClassMaterialsTab`, `ClassMaterialItemRow`)
  - `apps/student/src/components/class/student-material-preview.tsx` (`StudentClassMaterialPreviewButton`, `StudentPreviewDialog`, `formatStudentMaterialError`)
  - `apps/student/src/routes/_auth/classes/$classId.tsx`, `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx`
  - `apps/student/src/routes/_auth/route.tsx`, `apps/student/src/routes/_auth/onboarding.tsx`, `apps/student/src/routes/login.tsx`
  - `apps/student/src/lib/validate-return-url.ts`, `apps/student/src/lib/query-client.ts`, `apps/student/src/lib/student-org-storage.ts`, `apps/student/src/lib/repos/student.ts`
  - `apps/student/src/components/class/class-detail-helpers.ts`, `apps/student/src/components/class/class-detail-view.tsx`
  - `apps/server/src/routes/student-materials.ts`, `apps/server/src/routes/student.ts`, `apps/server/src/lib/material-file-response.ts`
  - `packages/api/src/material-contracts.ts`, `packages/auth/src/role.ts`, `packages/ui/src/components/document-preview/inline-document-preview.tsx`, `packages/ui/src/components/document-preview/blob-document-view.tsx`
  - `apps/lms/src/worker.ts`, `apps/lms/src/routes-matcher.ts`, `apps/lms/src/lib/post-auth-redirect.ts`

---

## 1. Bối cảnh, mục tiêu & quyết định sản phẩm cốt lõi

### 1.1. Nhu cầu gốc của người dùng
> "Tài liệu trong mục tài liệu chung hãy cho giáo viên có thể copy link chính xác của tài liệu gửi cho học viên, khi học viên bấm vào link thì sẽ mở được chính xác tài liệu giáo viên muốn gửi"

### 1.2. Hiện trạng hệ thống
1. **Phía giáo viên (`ClassSharedMaterialsTab`):** Hiện hỗ trợ thêm/chọn/tải lên/ghim/gỡ/mở/tải tài liệu chung của lớp. Trong `apps/server/src/routes/materials.ts`, quyền đọc tài liệu là `canReadMaterials` (gồm `owner`, `teacher`, `admin`, `class_teacher`, `ta`), quyền ghi là `canWriteMaterials` (chặn `ta`). Hiện **chưa có nút sao chép link học viên** cho từng tài liệu chung, dù cổng giáo viên đã có mẫu chuẩn cho link buổi học (`buildStudentClassSessionUrl` trong `ClassSessionsSection`) và link từ vựng (`buildStudentVocabDeckUrl` / `buildStudentVocabGroupUrl` trong `useVocabCopyLink`).
2. **Phía học viên (`apps/student`):** Học viên hiện chỉ vào trang lớp `/student/classes/$classId?tab=materials` rồi tự tìm đúng tài liệu trong danh sách `ClassMaterialsTab`. Chưa có đường dẫn đích định danh riêng từng tài liệu chung để mở thẳng đúng nội dung giáo viên gửi.
3. **Backend & lưu trữ (`student-materials.ts`, `material-file-response.ts`):** Đã có sẵn `GET /api/student/classes/:classId/materials` (trả `StudentClassMaterialView[]`, kiểm tra `enrollment.status = "active"`, hoạt động cả khi lớp `paused`/`completed`, chống IDOR bằng `404`) và `GET /api/student/classes/:classId/materials/:materialId/file` (hỗ trợ `Range: bytes=` HTTP `206`, header bảo mật `nosniff`, `STRICT_CSP`/`INLINE_MEDIA_CSP`, `download=1`). Toàn bộ cột DB cần thiết đã sẵn có — **0 DB migration**.
4. **Auth, Unified LMS & Onboarding:**
   - Worker hợp nhất (`apps/lms/src/worker.ts`) phục vụ SPA shell `/student/` cho mọi route `/student/*` (đồng thời chặn dotfile và path traversal bằng `isDotFilePath`).
   - `_auth` (`apps/student/src/routes/_auth/route.tsx`) chuyển người chưa đăng nhập sang `/login?returnUrl=...` (giữ nguyên qua cả Email/Mật khẩu lẫn Google OAuth), và tự chuyển hướng người dùng sai vai trò (`teacher`/`admin`) về `/teacher` hoặc `/admin` kèm `markWrongRoleNotice("student")`.
   - **Khoảng trống hiện trạng phát hiện ở Onboarding:** Hiện `apps/student/src/routes/_auth/classes/$classId.tsx` và `$classId_.sessions.$date.tsx` điều hướng học viên chưa xong onboarding bằng `<Navigate to="/onboarding" />` (không kèm `returnUrl`), và `onboarding.tsx` sau khi xong luôn điều hướng về `/` — làm mất deep-link với học viên mới. Đặc tả này yêu cầu bảo toàn `returnUrl` an toàn xuyên qua bước `/onboarding`.

### 1.3. Quyết định sản phẩm (PO Decisions)
1. **URL deep-link chuẩn (Canonical Deep-Link):**
   - Chốt dạng sub-route chuyên biệt:
     `/student/classes/<classId>/materials/<materialId>`
     (tương đồng với `/student/classes/<classId>/sessions/<YYYY-MM-DD>` tại `$classId_.sessions.$date.tsx`).
   - Dựng bằng helper mới `buildStudentClassMaterialUrl(classId, materialId, rawOrigin?)` trong `apps/web/src/lib/student-portal-url.ts`.
   - Áp dụng đồng nhất cho **cả 4 nhóm tài liệu**, bao gồm cả `kind: "link"` (tuyệt đối không sao chép trần URL ngoài của `kind: "link"`, để học viên luôn đi qua lớp kiểm tra quyền thuộc lớp, thấy ngữ cảnh lớp + tên miền an toàn trước khi bấm mở, và xử lý đồng nhất khi giáo viên gỡ tài liệu khỏi lớp).
2. **Trải nghiệm đích phía học viên theo từng định dạng:**
   - **PDF / Ảnh (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`):** Mở trang tập trung của đúng tài liệu và **tự động tải & hiển thị ngay bản xem trước** (`BlobDocumentView`), kèm nút **Tải xuống** và nút **Quay lại Tài liệu chung của lớp** (`/classes/$classId?tab=materials`).
   - **Audio / Video (`audio/mpeg`, `audio/mp4`, `video/mp4`):** Mở trang tập trung của đúng tài liệu với trình phát `<audio controls>` / `<video controls>` sẵn sàng phát (không tự động `autoplay` có tiếng), kèm nút **Mở tab mới**, nút **Tải xuống** và nút **Quay lại Tài liệu chung của lớp**.
   - **File Office không xem trực tiếp (`DOCX`, `PPTX`, `XLSX` hoặc định dạng `file` khác ngoài `PREVIEWABLE_DOCUMENT_MIMES`):** Mở trang tập trung thông tin tài liệu + ghi chú ngắn gọn không hỗ trợ xem trước trực tiếp trên trình duyệt + nút **Tải xuống** nổi bật (primary CTA, không tự động tải ngầm) + nút **Quay lại Tài liệu chung của lớp**.
   - **Liên kết ngoài (`kind: "link"`):** Mở trang tập trung thông tin tài liệu (tiêu đề, mô tả, tên miền an toàn trích bằng `extractSafeHostname`) + nút **Mở liên kết** nổi bật (`<a target="_blank" rel="noopener noreferrer">`, không tự động redirect/popup để tránh popup blocker và open-redirect) + nút **Quay lại Tài liệu chung của lớp**.
3. **Phạm vi mặc định:** Chỉ áp dụng cho tab **Tài liệu chung** cấp lớp học (`ClassSharedMaterialsTab` ↔ `/student/classes/$classId/materials/$materialId`), **0 DB migration**.

---

## 2. User Stories

- **US-01 (Sao chép link từ tab Tài liệu chung — Giáo viên & Trợ giảng):** Là giáo viên (hoặc trợ giảng `TA` có quyền xem tab **Tài liệu chung** của lớp), tôi muốn bấm **Sao chép link** ngay trên từng dòng tài liệu chung (PDF/ảnh, Office, audio/video, liên kết ngoài) để gửi nhanh cho học viên qua Zalo/tin nhắn mà nhận được phản hồi rõ ràng khi sao chép thành công hoặc khi trình duyệt chặn clipboard.
- **US-02 (Đăng nhập & Onboarding giữ nguyên đích tài liệu — Học viên):** Là học viên chưa đăng nhập (hoặc mới đăng ký chưa xong onboarding), khi bấm vào link tài liệu chung giáo viên gửi, tôi muốn sau khi đăng nhập (bằng Email/Mật khẩu hoặc Google OAuth) và hoàn tất onboarding (nếu cần), hệ thống đưa tôi quay lại đúng tài liệu đó thay vì rơi về Trang chủ.
- **US-03 (Mở thẳng bản xem trước PDF/Ảnh — Học viên):** Là học viên đã đăng nhập thuộc lớp, khi bấm link một tài liệu PDF hoặc ảnh (PNG/JPG/WebP), tôi muốn thấy ngay bản xem trước của chính tài liệu đó (có lật trang/zoom), kèm nút Tải xuống và nút về Tài liệu chung của lớp mà không phải tự tìm lại trong danh sách.
- **US-04 (Xem tập trung & phát ngay Audio/Video — Học viên):** Là học viên đã đăng nhập thuộc lớp, khi bấm link một file audio/video (MP3/M4A/MP4), tôi muốn thấy màn hình tập trung đúng tài liệu đó kèm trình phát sẵn sàng bấm phát, nút Mở tab mới, nút Tải xuống và nút về Tài liệu chung của lớp.
- **US-05 (Xem tập trung & tải nhanh file Office — Học viên):** Là học viên đã đăng nhập thuộc lớp, khi bấm link một file Office (DOCX/PPTX/XLSX), tôi muốn thấy rõ thông tin tài liệu, lời giải thích ngắn rằng không hỗ trợ xem trực tiếp trên trình duyệt, nút **Tải xuống** nổi bật và nút về Tài liệu chung của lớp.
- **US-06 (Xem an toàn & mở Liên kết ngoài — Học viên):** Là học viên đã đăng nhập thuộc lớp, khi bấm link một tài liệu dạng liên kết ngoài (`kind: "link"`), tôi muốn thấy tiêu đề, mô tả, tên miền an toàn và nút **Mở liên kết** nổi bật để chủ động mở trong tab mới mà không bị chặn popup hay dẫn vào URL không an toàn.
- **US-07 (An toàn biên, phân quyền & đa tổ chức — Hệ thống):** Là quản trị/giáo viên/học viên, tôi muốn mọi tình huống biên (tài liệu đã gỡ khỏi lớp, học viên không thuộc lớp/enrollment không active, lớp `paused`/`completed`, học viên đa tổ chức, giáo viên/admin bấm nhầm link học viên, ID không hợp lệ) đều được xử lý nhất quán, an toàn IDOR và không lộ dữ liệu nội bộ của giáo viên.

---

## 3. Acceptance Criteria (Chuẩn EARS, `AC-1`..`AC-19`)

### 3.1. Phía giáo viên & trợ giảng (`apps/web`)

- **`AC-1` (Hiển thị nút Sao chép link cho Giáo viên & Trợ giảng trên đủ 4 nhóm tài liệu — `US-01`):** Khi người dùng có quyền đọc tài liệu (`canReadMaterials`: `owner`, `teacher`, `admin`, `class_teacher`, `ta`) mở tab **Tài liệu chung** của lớp (`ClassSharedMaterialsTab`), trên mỗi dòng tài liệu chung có `classId` và `item.id` hợp lệ thuộc đủ 4 nhóm (`file` PDF/ảnh, `file` Office DOCX/PPTX/XLSX, `media` MP3/M4A/MP4, `link` URL ngoài), hệ thống phải hiển thị nút **Sao chép link** (kèm `aria-label` chứa tiêu đề tài liệu để phân biệt giữa các dòng) ngay cả khi `canWrite === false` (vai trò `ta`).
- **`AC-2` (Dựng URL chuẩn & đồng nhất cho cả `link` ngoài — `US-01`, `US-07`):** Khi dựng liên kết chia sẻ cho một tài liệu chung, helper `buildStudentClassMaterialUrl(classId, materialId, rawOrigin?)` trong `apps/web/src/lib/student-portal-url.ts` phải chuẩn hóa origin qua `resolveStudentPortalOrigin(rawOrigin)` và trả về đúng chuỗi `${origin}/student/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}` cho mọi `kind` (kể cả `kind: "link"`, không trả về URL gốc ngoài hệ thống); nếu `classId` hoặc `materialId` không hợp lệ fail-closed, hàm phải trả về `null`.
- **`AC-3` (Phản hồi sao chép thành công & bấm liên tiếp nhiều dòng — `US-01`):** Khi giáo viên hoặc trợ giảng bấm **Sao chép link** và `navigator.clipboard.writeText(url)` thành công, hệ thống phải:
  1. Đổi nút trên đúng dòng đó sang trạng thái **Đã sao chép** (icon `Check`, `aria-label` cập nhật tương ứng) trong `2000ms` (`COPY_FEEDBACK_DURATION_MS`).
  2. Hiển thị toast thành công có ngữ cảnh (vd `Đã sao chép link tài liệu "<title>".`).
  3. Cập nhật một vùng thông báo `aria-live="polite"` duy nhất cho trình đọc màn hình.
  4. Nếu người dùng bấm sao chép tài liệu B trong khi tài liệu A vẫn đang ở trạng thái **Đã sao chép**, hệ thống phải hủy timer cũ (dùng sequence counter) và chỉ hiển thị **Đã sao chép** trên tài liệu B, không để timer cũ xóa nhầm trạng thái của B.
- **`AC-4` (Phản hồi lỗi clipboard & lỗi dựng link — `US-01`):** Nếu `navigator.clipboard?.writeText` không tồn tại, bị từ chối quyền ghi clipboard, hoặc `buildStudentClassMaterialUrl` trả về `null`, hệ thống phải xóa trạng thái **Đã sao chép** đang hiển thị (nếu có) và hiển thị toast lỗi tiếng Việt rõ ràng (`"Trình duyệt không cho phép sao chép tự động."` hoặc `"Không thể tạo link cho tài liệu này."`) mà không phát sinh ngoại lệ chưa bắt.
- **`AC-5` (Giữ trạng thái sạch khi đổi lớp, gỡ tài liệu, ghim/bỏ ghim hoặc unmount — `US-01`):**
  1. Khi `classId` thay đổi (đổi sang lớp khác) hoặc component unmount, hệ thống phải hủy timer và xóa ngay trạng thái **Đã sao chép** cùng nội dung `aria-live`.
  2. Khi tài liệu đang ở trạng thái **Đã sao chép** bị gỡ khỏi lớp (`detach` thành công hoặc biến mất khỏi danh sách `items`), hệ thống phải hủy timer và xóa ngay trạng thái **Đã sao chép** cùng nội dung `aria-live`.
  3. Trong khi một dòng tài liệu đang chạy thao tác `detach`, nút **Sao chép link** của chính dòng đó phải bị vô hiệu hóa để tránh sao chép link vừa bị gỡ.
  4. Khi ghim hoặc bỏ ghim làm đổi thứ tự hiển thị, trạng thái sao chép phải đối chiếu theo khóa `(classId, materialId)` (không theo vị trí mảng) để không nhảy nhầm sang dòng khác.

### 3.2. Phía học viên — Luồng xác thực & Onboarding (`apps/student`, `apps/lms`)

- **`AC-6` (Chuyển hướng đăng nhập & quay lại đúng tài liệu — `US-02`):** Khi học viên chưa đăng nhập mở link `/student/classes/<classId>/materials/<materialId>`, guard `_auth` phải chuyển hướng tới `/login?returnUrl=%2Fstudent%2Fclasses%2F<classId>%2Fmaterials%2F<materialId>`; sau khi học viên đăng nhập thành công bằng **Email/Mật khẩu** hoặc **Google OAuth**, hệ thống phải điều hướng thẳng trở lại đúng đường dẫn `/student/classes/<classId>/materials/<materialId>`.
- **`AC-7` (Hết phiên giữa chừng & bảo toàn đích qua Onboarding — `US-02`):**
  1. Nếu phiên học viên hết hạn (`401`) khi đang mở trang tài liệu hoặc tải bản xem trước, `reauth()` phải truyền đúng đường dẫn hiện tại (đã qua `validateReturnUrl`) vào `/login?returnUrl=...` để sau khi đăng nhập lại quay đúng tài liệu.
  2. Nếu học viên đã đăng nhập nhưng chưa hoàn tất onboarding (`onboardingCompletedAt == null`), trang tài liệu phải điều hướng sang `/onboarding?returnUrl=<safeReturnUrl>` (đã chuẩn hóa qua `validateReturnUrl`); khi học viên hoàn tất onboarding (hoặc mở `/onboarding?returnUrl=...` khi đã hoàn tất), hệ thống phải chuyển thẳng về `returnUrl` hợp lệ trong namespace `/student` thay vì rơi về `/`.

### 3.3. Phía học viên — Hiển thị chính xác theo 4 nhóm tài liệu (`apps/student`)

- **`AC-8` (PDF / Ảnh — Mở thẳng bản xem trước — `US-03`):** Khi học viên đã đăng nhập và có enrollment `active` trong lớp mở link tài liệu `kind: "file"` có `mimeType` thuộc `PREVIEWABLE_DOCUMENT_MIMES` (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`), hệ thống phải mở trang tập trung của chính tài liệu đó và tự động tải, hiển thị bản xem trước nội dung (`BlobDocumentView` với thanh điều khiển lật trang + zoom `50%–200%` cho PDF và zoom `50%–200%` cho ảnh) mà không yêu cầu học viên tìm lại trong danh sách hoặc bấm mở thêm modal; đồng thời hiển thị thông tin tài liệu (tên lớp, tiêu đề, badge `Đã ghim` nếu `pinned === true`, loại file + dung lượng, mô tả nếu có), nút **Tải xuống** và nút quay về tab **Tài liệu chung** của lớp (`/classes/$classId?tab=materials`).
- **`AC-9` (PDF / Ảnh — Trạng thái tải, xử lý lỗi & thu hồi `blob:` URL — `US-03`, `US-07`):**
  1. Trong khi đang tải bản xem trước PDF/ảnh, hệ thống phải hiển thị trạng thái tải rõ ràng (`role="status"`) đồng thời vẫn cho phép bấm nút **Tải xuống** và nút quay về Tài liệu chung ngay lập tức.
  2. Nếu tải bản xem trước thất bại (lỗi mạng, `503 MATERIALS_DISABLED`, `415`, hoặc lỗi giải mã PDF/ảnh), hệ thống phải hiển thị thông báo lỗi tiếng Việt rõ ràng kèm nút **Thử lại** và giữ nguyên nút **Tải xuống**.
  3. Hệ thống phải kiểm tra `isPreviewableContentType` trước khi tạo `blob:` URL, và ngay khi unmount, đổi `classId`/`materialId`, đổi `activeOrgId` hoặc tab khác đăng xuất/đổi tài khoản (`ACTIVE_STUDENT_USER_KEY`), phải hủy request đang chạy (`AbortController`) và gọi `URL.revokeObjectURL`.
- **`AC-10` (Audio / Video — Trình phát sẵn sàng phát — `US-04`):** Khi học viên có enrollment `active` mở link tài liệu `kind: "media"` (`audio/mpeg` MP3, `audio/mp4` M4A, `video/mp4` MP4), hệ thống phải hiển thị trang tập trung của chính tài liệu đó (tên lớp, tiêu đề, badge `Đã ghim` nếu có, định dạng + dung lượng, mô tả nếu có) kèm trình phát `<audio controls>` hoặc `<video controls>` sẵn sàng phát (không tự động `autoplay` có tiếng; nguồn `src` dùng `classMaterialFileUrl(classId, materialId)` hỗ trợ HTTP `206` Range), nút **Mở tab mới** (`target="_blank" rel="noopener noreferrer"`), nút **Tải xuống** (`download=1`) và nút quay về tab **Tài liệu chung** của lớp.
- **`AC-11` (File Office không xem trực tiếp — Tải xuống nổi bật — `US-05`):** Khi học viên có enrollment `active` mở link tài liệu `kind: "file"` không hỗ trợ xem trực tiếp (`DOCX`, `PPTX`, `XLSX` hoặc định dạng `file` khác ngoài `PREVIEWABLE_DOCUMENT_MIMES`), hệ thống phải hiển thị trang tập trung thông tin tài liệu (tên lớp, tiêu đề, badge `Đã ghim` nếu có, nhãn định dạng + dung lượng, mô tả nếu có), ghi chú ngắn gọn rằng định dạng này không hỗ trợ xem trước trực tiếp trên trình duyệt, nút **Tải xuống** nổi bật (primary CTA, không kích hoạt tự động tải ngầm) và nút quay về tab **Tài liệu chung** của lớp.
- **`AC-12` (Liên kết ngoài `kind: "link"` — Hiển thị tên miền an toàn & nút Mở liên kết — `US-06`, `US-07`):** Khi học viên có enrollment `active` mở link tài liệu `kind: "link"`, hệ thống phải hiển thị trang tập trung gồm tên lớp, tiêu đề, badge `Đã ghim` nếu có, mô tả (nếu có) và tên miền an toàn (`extractSafeHostname(material.url)`):
  1. Nếu `material.url` hợp lệ theo `isSafeMaterialUrl` (`http:`/`https:`), hệ thống phải hiển thị nút **Mở liên kết** nổi bật (`<a href={material.url} target="_blank" rel="noopener noreferrer">`) — tuyệt đối **không** tự động redirect hay tự gọi `window.open()` khi tải trang (tránh popup blocker và chặn open-redirect) — kèm nút quay về tab **Tài liệu chung** của lớp.
  2. Nếu `material.url` rỗng hoặc không thỏa `isSafeMaterialUrl` (vd `javascript:`, `data:`, `file:`, URL hỏng), hệ thống phải không hiển thị nút mở liên kết và hiển thị thông báo rõ rằng liên kết không hợp lệ/không thể mở kèm nút quay về Tài liệu chung.

### 3.4. Xử lý biên, bảo mật, đa tổ chức & ràng buộc hệ thống (`apps/server`, `apps/student`, `apps/web`)

- **`AC-13` (Tài liệu đã bị gỡ khỏi lớp / bị xóa sau khi gửi link — `US-07`):** Khi học viên có enrollment `active` hợp lệ trong lớp `classId` nhưng `materialId` không còn thuộc mục Tài liệu chung của lớp (đã bị gỡ hoặc bị xóa), hệ thống phải hiển thị màn hình thông báo rõ ràng rằng tài liệu không còn trong lớp (không hiển thị nhầm thông báo "Không tìm thấy lớp" và phân biệt rõ với lỗi mạng/`5xx` có nút **Thử lại**), kèm nút chính quay về tab **Tài liệu chung** của lớp (`/classes/$classId?tab=materials`).
- **`AC-14` (Chống IDOR khi học viên không thuộc lớp / enrollment không `active` — `US-07`):** Khi học viên không có bản ghi `enrollment` với `status = "active"` cho `classId` trong `orgId` đang chọn (không thuộc lớp, lớp không tồn tại, lớp thuộc org khác, hoặc enrollment ở trạng thái `invited`/`removed`/`dropped`), server phải trả HTTP `404` đồng nhất và giao diện phải hiển thị trạng thái không tìm thấy lớp chung (tương đương `ClassNotFound`, không tiết lộ tên lớp hay sự tồn tại của tài liệu), kèm nút quay về Trang chủ (`/`).
- **`AC-15` (Lớp `paused` hoặc `completed` vẫn xem được khi enrollment `active` — `US-07`):** Khi lớp có `class.status` là `"paused"` hoặc `"completed"` nhưng học viên vẫn có `enrollment.status = "active"` trong tổ chức đó, cả API lẫn trang deep-link tài liệu chung phải mở đúng tài liệu bình thường cho đủ 4 nhóm tài liệu.
- **`AC-16` (Học viên đa tổ chức — Multi-org — `US-07`):**
  1. Mọi lời gọi API danh sách/chi tiết tài liệu, URL stream media/tải file (`?org=`) và tải blob xem trước đều phải đồng bộ với `activeOrgId` qua `subscribeActiveStudentOrg`.
  2. Nếu server trả `403 STUDENT_ORG_MISMATCH` do `active_student_org_id` cũ không còn hợp lệ, client phải tự động xóa org stale và thử lại 1 lần (áp dụng cho cả query lẫn `fetchClassMaterialBlobUrl`).
  3. Nếu học viên thuộc `>= 2` tổ chức và đang chọn tổ chức A khi mở link lớp thuộc tổ chức B (nhận `404`), trang phải render trong `StudentShell` có bộ chuyển tổ chức kèm thông điệp gợi ý đổi tổ chức; ngay khi học viên chọn tổ chức B, trang phải tự tải lại và mở đúng tài liệu.
  4. Khi học viên chuyển sang tổ chức khác trong lúc đang mở tài liệu, mọi `blob:` URL cũ phải bị thu hồi ngay và dữ liệu hiển thị phải cập nhật theo tổ chức mới (không lẫn dữ liệu org cũ).
- **`AC-17` (Giáo viên / Admin bấm nhầm link học viên — `US-07`):** Khi người dùng có vai trò `teacher` (bao gồm `owner`, `teacher`, `class_teacher`, `ta`) hoặc `admin` bấm link `/student/classes/<classId>/materials/<materialId>` — kể cả khi đã đăng nhập sẵn hoặc mới đăng nhập qua `/login?returnUrl=...` — hệ thống phải chuyển hướng về đúng cổng tương ứng (`/teacher` hoặc `/admin`), dọn cache phía học viên (nếu có) và đặt cờ `markWrongRoleNotice("student")` để hiển thị banner thông báo sai vai trò hiện có (`WrongRoleNotice`).
- **`AC-18` (ID không hợp lệ fail-closed & chống open-redirect — `US-07`):**
  1. Cả `buildStudentClassMaterialUrl` phía giáo viên lẫn route `/student/classes/$classId/materials/$materialId` phía học viên phải từ chối fail-closed mọi `classId` hoặc `materialId` rỗng, dài `> 200` ký tự, chứa khoảng trắng, ký tự điều khiển/Bidi (`[\p{Cc}\p{Cf}]`), dot-segment (`.`, `..`, bắt đầu bằng `.`), dấu `/`, `\`, `?`, `#`.
  2. Khi mở URL có `classId` hoặc `materialId` không hợp lệ phía học viên, giao diện phải hiển thị ngay trạng thái không tìm thấy an toàn mà không gọi API với ID bẩn và không crash; Worker vẫn chặn dotfile/`..` tại edge.
  3. Mọi `returnUrl` không thuộc namespace `/student` an toàn (URL ngoài, `//`, `/\`, `javascript:`, path traversal) đều phải bị `validateReturnUrl` / `resolvePostAuthRedirect` loại bỏ và rơi về `/student`.
- **`AC-19` (Projection chỉ đọc an toàn & 0 DB migration — `US-07`):** Dữ liệu trả về cho học viên phải tuân thủ nghiêm ngặt projection `StudentClassMaterialView` (tuyệt đối không chứa `objectKey`, `createdBy`, `folderId`, `usageCount`, `classUsageCount`, `pinnedAt`), giữ nguyên toàn bộ header bảo mật của `materialFileResponse` (`X-Content-Type-Options: nosniff`, `STRICT_CSP`/`INLINE_MEDIA_CSP`, `Referrer-Policy: no-referrer`, `Cache-Control: private, no-store`, `Accept-Ranges: bytes`), và không tạo hay thay đổi bất kỳ bảng/cột DB nào (**0 DB migration**).

---

## 4. Bảng Edge Cases bắt buộc xử lý

| Mã | Tình huống biên | Hành vi bắt buộc |
|---|---|---|
| `EC-01` | **Tài liệu đã bị gỡ khỏi lớp hoặc bị xóa sau khi giáo viên gửi link** | Học viên vẫn có enrollment `active` trong lớp → hiển thị màn hình thông báo rõ ràng *"Tài liệu này không còn trong mục Tài liệu chung của lớp (có thể giáo viên đã gỡ hoặc xóa)."* kèm nút nổi bật quay về tab **Tài liệu chung** của lớp (`/classes/$classId?tab=materials`). |
| `EC-02` | **Học viên không thuộc lớp hoặc `enrollment.status !== "active"`** (vd `invited`, `removed`, `dropped`, hoặc lớp không tồn tại) | Backend trả HTTP `404` đồng nhất chống IDOR; UI hiển thị `ClassNotFound` chung kèm nút về Trang chủ (`/`), không tiết lộ tên lớp hay sự tồn tại của tài liệu. |
| `EC-03` | **Lớp ở trạng thái `paused` hoặc `completed` nhưng `enrollment.status = "active"`** | Vẫn truy cập và mở chính xác tài liệu bình thường cho cả 4 loại (PDF/ảnh, audio/video, Office, liên kết ngoài); không được thêm điều kiện chặn `class.status === "active"`. |
| `EC-04` | **Học viên đa tổ chức (multi-org) đang đứng ở Org A khi bấm link lớp thuộc Org B** | Nhận `404` trong Org A → hiển thị `ClassNotFound` bên trong `StudentShell` (có bộ chuyển tổ chức) với gợi ý đổi tổ chức; ngay khi học viên chuyển sang Org B trên header, trang tự refetch và mở đúng tài liệu. *(Ghi chú Reconciliation `K-02` về tùy chọn tự động chọn đúng org.)* |
| `EC-05` | **Học viên đa tổ chức có `active_student_org_id` stale (`403 STUDENT_ORG_MISMATCH`) hoặc chuyển org / đăng xuất từ tab khác lúc đang mở preview** | Tự xóa org stale và retry 1 lần khi nhận `403 STUDENT_ORG_MISMATCH`; khi đổi org hoặc nhận sự kiện storage `ACTIVE_STUDENT_USER_KEY` đổi/xóa, lập tức abort fetch, gọi `URL.revokeObjectURL` và không hiển thị lẫn tài liệu của org/tài khoản cũ. |
| `EC-06` | **Giáo viên / Trợ giảng / Admin bấm nhầm link học viên** (đã đăng nhập sẵn hoặc vừa đăng nhập từ `/login?returnUrl=...`) | Không cho vào cổng học viên; xóa cache client phía học viên, đánh dấu `markWrongRoleNotice("student")` và chuyển hướng về `/teacher` hoặc `/admin` kèm banner thông báo sai vai trò hiện có (`WrongRoleNotice`). |
| `EC-07` | **ID lớp hoặc ID tài liệu không hợp lệ** (rỗng, `> 200` ký tự, chứa khoảng trắng, `..`, `.env`, `/`, `\`, `?`, `#`, Bidi `U+202E` / ký tự điều khiển) | Fail-closed ở cả 3 tầng: Worker chặn dotfile/`..` tại edge; `buildStudentClassMaterialUrl` trả `null`; route học viên không gọi API với ID bẩn và hiển thị trạng thái không tìm thấy an toàn. |
| `EC-08` | **Học viên chưa hoàn tất onboarding (`onboardingCompletedAt == null`)** | Chuyển sang `/onboarding?returnUrl=<safeStudentReturnUrl>`; sau khi hoàn tất onboarding, tự động đưa học viên quay lại đúng tài liệu `/student/classes/<classId>/materials/<materialId>` (nếu `returnUrl` bị giả mạo ngoài `/student` thì rơi về `/`). |
| `EC-09` | **Học viên chưa đăng nhập bấm link trên trình duyệt tích hợp (Zalo / Messenger in-app browser) rồi đăng nhập Email hoặc Google OAuth** | Bảo toàn đầy đủ `returnUrl` xuyên qua `/login` (Email/Mật khẩu) và Google OAuth callback; với `kind: "link"` luôn dùng nút bấm chủ động (`<a target="_blank" rel="noopener noreferrer">`) thay vì tự mở popup để không bị in-app browser chặn. |
| `EC-10` | **Trình duyệt phía giáo viên chặn Clipboard API hoặc không hỗ trợ `navigator.clipboard.writeText`** | Không crash; xóa trạng thái **Đã sao chép** cũ (nếu có) và hiển thị toast lỗi tiếng Việt rõ ràng hướng dẫn người dùng biết sao chép tự động không được phép. |
| `EC-11` | **Giáo viên đổi lớp hoặc gỡ đúng tài liệu vừa sao chép trong vòng 2 giây** | Hủy timer `2000ms`, reset ngay `copiedTarget` và `copyLiveStatus`; nút **Sao chép link** trên dòng đang thực thi `detach` bị vô hiệu hóa; khi bấm sao chép 2 dòng liên tiếp, timer của dòng trước không được xóa nhầm trạng thái của dòng sau. |
| `EC-12` | **Liên kết ngoài có URL không an toàn (`javascript:`, `data:`, `file:`) hoặc rỗng** | Kiểm tra `isSafeMaterialUrl(material.url)` fail-closed: ẩn nút **Mở liên kết**, chỉ hiển thị cảnh báo liên kết không hợp lệ và nút quay về Tài liệu chung. |
| `EC-13` | **Tài liệu bị gỡ đúng lúc học viên đã tải metadata nhưng vừa bấm Tải xuống / Phát / đang tải bản xem trước PDF** | Endpoint `/file` trả `404`; bản xem trước hiển thị thông báo rõ ràng từ `formatStudentMaterialError` (`"Tài liệu không còn tồn tại hoặc bạn không còn quyền truy cập."`) kèm nút quay về Tài liệu chung. |
| `EC-14` | **Kho lưu trữ tạm ngưng (`503 MATERIALS_DISABLED`) hoặc mất mạng / lỗi `5xx`** | Phân biệt rạch ròi với trường hợp "tài liệu đã bị gỡ": hiển thị đúng thông báo lỗi tạm thời (`"Kho tài liệu đang tạm ngưng. Vui lòng thử lại sau."` hoặc lỗi mạng) kèm nút **Thử lại** và nút quay về Tài liệu chung. |
| `EC-15` | **Học viên bị `401` hết phiên giữa chừng khi đang tải bản xem trước hoặc mở trang** | `reauth()` bảo toàn đúng đường dẫn `/student/classes/<classId>/materials/<materialId>` trong `returnUrl` để quay lại ngay sau khi đăng nhập lại. |
| `EC-16` | **Học viên chưa liên kết hồ sơ (`STUDENT_NOT_LINKED`) hoặc chưa xác thực email (`EMAIL_UNVERIFIED`)** | Hiển thị đúng `StudentErrorView` nhất quán với trang chi tiết lớp `$classId.tsx` (bọc trong `StudentShell` với `NOT_LINKED`). |
| `EC-17` | **File PDF/Ảnh dung lượng lớn (tới `25 MiB`) hoặc file PDF lỗi hỏng** | Tự động tải preview kèm chỉ báo đang tải (vì người dùng chủ động mở 1 tài liệu duy nhất), vẫn cho bấm **Tải xuống** ngay trong lúc chờ; nếu pdfjs hoặc `<img>` báo lỗi giải mã, hiện thông báo hướng dẫn tải xuống để mở bằng ứng dụng ngoài. |

---

## 5. Ma trận phân quyền (RBAC)

| Vai trò | Tab Tài liệu chung (cổng giáo viên) | Nút **Sao chép link** trên từng dòng tài liệu | Mở deep-link `/student/classes/$classId/materials/$materialId` |
|---|---|---|---|
| `owner` / `teacher` / `admin` *(org)* / `class_teacher` | Xem + Thêm/Ghim/Gỡ (`canWriteMaterials = true`) | ✅ **Được phép** | ❌ Chuyển về `/teacher` kèm `WrongRoleNotice` |
| `ta` *(trợ giảng)* | Chỉ xem/Mở/Tải (`canReadMaterials = true`, `canWrite = false`) | ✅ **Được phép** | ❌ Chuyển về `/teacher` kèm `WrongRoleNotice` |
| `admin` *(platform `user.role = "admin"`)* | Theo cổng quản trị | N/A | ❌ Chuyển về `/admin` kèm `WrongRoleNotice` |
| `student` (`enrollment.status = "active"`, đúng `orgId`) | ❌ Chuyển về `/student` | N/A | ✅ **Mở đúng tài liệu** (kể cả lớp `paused`/`completed`) |
| `student` (không thuộc lớp / `enrollment` không `active` / khác `orgId`) | ❌ Chuyển về `/student` | N/A | ❌ `404` chống IDOR (`ClassNotFound`) |
| Chưa đăng nhập | ❌ `/login?returnUrl=...` | N/A | ❌ `/login?returnUrl=/student/classes/.../materials/...` |

---

## 6. Ngoài phạm vi (Out of Scope)

- **Ngân hàng tài liệu (`/materials`):** Không thêm nút sao chép link học viên ở Ngân hàng tài liệu (tài liệu ngân hàng không gắn với một lớp cụ thể nên không có ngữ cảnh authorization theo lớp).
- **Tài liệu buổi học (`SessionMaterialsModal` / `lesson_material`):** Không thêm deep-link tới từng tài liệu lẻ trong buổi học ở đợt này (giáo viên đã có nút sao chép link buổi học `/student/classes/<classId>/sessions/<YYYY-MM-DD>`).
- **Chuyển đổi / xem trước trực tiếp file Office trên server (DOCX/PPTX/XLSX → PDF/HTML):** Không xây bộ chuyển đổi hay nhúng Google Docs Viewer/Office Online (tránh rò rỉ tài liệu riêng tư ra bên thứ ba).
- **Chia sẻ công khai không cần đăng nhập (public anonymous link / token link):** Mọi link tài liệu chung bắt buộc xác thực tài khoản học viên và kiểm tra `enrollment.status = "active"`.
- **Thống kê lượt bấm link / theo dõi học viên đã xem tài liệu (view tracking / analytics):** Không thêm bảng theo dõi lượt mở — giữ nguyên mục tiêu **0 DB migration**.
- **Rút gọn link (URL shortener) hoặc sinh mã QR.**
- **Tích hợp tự động chèn link tài liệu chung vào mẫu tin nhắn lịch tuần (`TemplateComposerModal`).**

---

## 7. Tiêu chí hoàn thành (Definition of Done)

1. **Đầy đủ chức năng theo `AC-1`..`AC-19`:**
   - Giáo viên và trợ giảng (`TA`) sao chép được link chính xác cho đủ 4 nhóm tài liệu chung (PDF/ảnh, Office, audio/video, liên kết ngoài) với phản hồi thành công/lỗi clipboard và dọn trạng thái sạch khi đổi lớp hoặc gỡ tài liệu.
   - Học viên bấm link đi qua luồng đăng nhập (Email/Mật khẩu + Google OAuth) và onboarding (nếu chưa xong) đều quay lại đúng tài liệu, và mở chính xác trải nghiệm tương ứng từng loại (tự mở preview PDF/ảnh, phát audio/video, tải nổi bật Office kèm ghi chú, mở liên kết ngoài an toàn qua nút bấm kèm tên miền).
2. **An toàn biên & bảo mật:**
   - Toàn bộ `EC-01`..`EC-17` được xử lý đúng; xác nhận chống IDOR `404`, fail-closed ID, chặn open-redirect/URL không an toàn, thu hồi `blob:` URL khi rời trang/đổi org/đổi tài khoản, không lộ cột teacher-only.
3. **0 DB migration:** Không thêm hoặc chỉnh sửa bất kỳ migration hay schema DB nào.
4. **Kiểm thử tự động đạt chuẩn:**
   - Unit tests cho `buildStudentClassMaterialUrl` (origin hợp nhất, encode, đủ case fail-closed ID) và helper validate ID phía học viên.
   - Component/integration tests cho `ClassSharedMaterialsTab` (quyền `teacher` & `ta`, đủ 4 loại tài liệu, feedback 2s, bấm liên tiếp, lỗi clipboard, đổi lớp, gỡ tài liệu vừa copy, ghim/bỏ ghim).
   - Component/route tests cho trang chi tiết tài liệu phía học viên (4 định dạng, tài liệu bị gỡ khỏi lớp, lớp `404` IDOR, lớp `paused`/`completed`, multi-org `STUDENT_ORG_MISMATCH` + đổi org thu hồi blob, `503`/lỗi mạng, `returnUrl` qua `/login` và `/onboarding`, sai vai trò giáo viên/admin).
   - Server route tests (nếu bổ sung endpoint chi tiết) xác nhận IDOR `404`, lớp `paused`/`completed`, không lộ trường teacher-only.
   - Pass toàn bộ typecheck, lint/biome và build các workspace liên quan (`apps/web`, `apps/student`, `apps/server`, `apps/lms`).

---

## 8. Checklist đối chiếu Reconciliation với Kiến trúc (Khoa) & UX (Linh)

### 8.1. Đối chiếu Kiến trúc (Khoa)
- [ ] **`K-01` (Chiến lược tải dữ liệu trang tài liệu phía học viên):** Chốt giữa:
  - *Phương án 1 (tái sử dụng API sẵn có — 0 thay đổi server):* Gọi song song `useStudentClassDetail(classId)` (lấy tên lớp + xác thực active enrollment `404`) và `useClassMaterials(classId)` (lấy item + chia sẻ cache `["student", "class", classId, "shared-materials"]` giúp quay lại tab Tài liệu chung tức thì).
  - *Phương án 2 (bổ sung endpoint gọn `GET /api/student/classes/:classId/materials/:materialId`):* Trả `{ class: { id, name, status }, material }` (nếu không thuộc lớp → `404`; nếu thuộc lớp nhưng tài liệu đã gỡ → phân biệt rõ bằng mã lỗi `MATERIAL_NOT_FOUND` hoặc payload hợp lệ) để tránh tải toàn bộ `lessons`/`assignments` của lớp chỉ để xem 1 tài liệu.
- [ ] **`K-02` (Học viên đa tổ chức khi mở deep-link khác org đang chọn):** Chốt phạm vi v1 dùng baseline (hiển thị `ClassNotFound` trong `StudentShell` có bộ chuyển org + tự tải lại khi đổi org — nhất quán với `/classes/$classId` và `/classes/$classId/sessions/$date`), hay có cần cơ chế auto-switch sang đúng org của học viên khi phát hiện `classId` thuộc một org hợp lệ khác của chính học viên đó (lưu ý bảo mật tuyệt đối không lộ tồn tại lớp khi học viên không thuộc org nào chứa lớp).
- [ ] **`K-03` (Bảo toàn `returnUrl` qua `/onboarding`):** Xác nhận cập nhật `apps/student/src/routes/_auth/onboarding.tsx` nhận `validateSearch` cho `returnUrl` (chuẩn hóa fail-closed qua `validateReturnUrl`) và dùng chung khi redirect từ trang tài liệu mới (có thể đồng bộ luôn cho `$classId.tsx` / `$classId_.sessions.$date.tsx` nếu nhỏ gọn và không ảnh hưởng E2E onboarding cũ).
- [ ] **`K-04` (Kiểm tra tương tác Worker `apps/lms/src/routes-matcher.ts`):** Xác nhận mọi `classId` / `materialId` hợp lệ (kể cả ID có dấu `.` hiếm gặp nếu từng tồn tại trong DB) không bị `isStaticAssetPath` chặn nhầm; và đồng bộ rule `normalizeSafeClassMaterialEntityId` giữa `apps/web/src/lib/student-portal-url.ts` và `apps/student`.

### 8.2. Đối chiếu UX (Linh)
- [ ] **`U-01` (Vị trí & nhãn nút Sao chép link trên `ClassSharedMaterialsTab`):** Chốt bố cục nút **Sao chép link** cùng nhóm với `MaterialOpenActions`, `Ghim`, `Gỡ` trên cả desktop lẫn mobile (`max-sm:sr-only`, vùng chạm tối thiểu `44×44px`, khoảng cách tránh bấm nhầm nút `Gỡ`).
- [ ] **`U-02` (Bố cục trang tập trung tài liệu cho 4 định dạng):** Chốt hierarchy đầu trang (nút `← Tài liệu chung · <Tên lớp>`, tiêu đề, badge `Đã ghim`, metadata loại/dung lượng/tên miền, mô tả) và khung hiển thị tối ưu trên mobile cho: (1) `BlobDocumentView` full-width PDF/ảnh, (2) trình phát `<audio>`/`<video>` + 2 nút `Mở tab mới` & `Tải xuống`, (3) card Office + nút `Tải xuống` nổi bật + ghi chú ngắn, (4) card Liên kết ngoài + tên miền an toàn + nút `Mở liên kết` nổi bật.
- [ ] **`U-03` (Khung xem trước PDF/Ảnh trên màn hình hẹp & file lớn):** Xác nhận chiều cao khung xem trước PDF/ảnh (tránh 2 thanh cuộn lồng nhau gây khó cuộn trên điện thoại) và hiển thị loading skeleton/spinner không che mất nút **Tải xuống**.
- [ ] **`U-04` (Trạng thái "Tài liệu không còn trong lớp" vs "Không tìm thấy lớp"):** Chốt câu chữ tiếng Việt thân thiện, phân biệt rõ `EC-01` (có CTA về tab **Tài liệu chung** của lớp) và `EC-02`/`EC-04` (CTA về **Trang chủ**, kèm gợi ý chuyển tổ chức khi học viên có `>= 2` tổ chức).
- [ ] **`U-05` (Điểm vào từ danh sách `ClassMaterialsTab` — tùy chọn):** Xác nhận giữ nguyên hoàn toàn các nút hiện có trong `ClassMaterialsTab` ở v1 để không làm tăng độ phức tạp và giữ nguyên E2E cũ, hay có muốn cho phép tiêu đề tài liệu bấm mở trang chi tiết tập trung.
