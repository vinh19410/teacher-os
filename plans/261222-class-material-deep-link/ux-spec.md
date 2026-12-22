# UX Spec — Copy link chính xác tài liệu chung của lớp & Trang xem tập trung phía học viên

> **Trạng thái:** Bản đặc tả UX — Đợt 1 (viết song song với `tech-spec.md` để bàn giao triển khai Đợt 2)  
> **Worktree:** `/data/projects/teacher-os-feat-class-material-deep-link` (nhánh `feat/class-material-deep-link`, nền `origin/develop @ f2329558`)  
> **Tệp duy nhất của Đợt 1 (UX):** `plans/261222-class-material-deep-link/ux-spec.md`  
> **Chuẩn thiết kế:** Design v2 (`packages/ui/src/styles/globals.css`, neutral `oklch` tokens, Be Vietnam Pro + Geist Mono Variable, Light mặc định + Dark override, 3 viewport `1440×900`, `768×1024`, `375×812` + reflow `320px`)  
> **Nguyên tắc Zero PII:** Mọi ví dụ lớp học, tên miền và tệp trong tài liệu này chỉ dùng dữ liệu giả lập (`IELTS 6.5 — K12`, `Trung tâm Mẫu`, `https://lms.example.invalid`, `https://dictionary.example.invalid`, `de-cuong-khoa-hoc.pdf`, `huong-dan-speaking.docx`). Tuyệt đối không đưa email, số điện thoại, URL nội bộ nhạy cảm hay thông tin học viên thật vào đặc tả, code hoặc test fixture.

---

## 0. Tổng quan, phạm vi & căn cứ codebase

### 0.1. Yêu cầu gốc của người dùng

> "Tài liệu trong mục tài liệu chung hãy cho giáo viên có thể copy link chính xác của tài liệu gửi cho học viên, khi học viên bấm vào link thì sẽ mở được chính xác tài liệu giáo viên muốn gửi"

### 0.2. Phạm vi UX Đợt 1

1. **Phía giáo viên & trợ giảng (`apps/web` — `ClassSharedMaterialsTab`):**
   - Bổ sung nút **Sao chép link** trên từng hàng `MaterialItem` trong tab **Tài liệu chung** của lớp.
   - Hiển thị cho cả **giáo viên/quản trị viên (`canWrite: true`)** lẫn **trợ giảng (`canWrite: false`)** vì sao chép link là hành động chỉ đọc.
   - Phản hồi tức thì bằng đổi icon `Link2` → `Check`, nhãn `"Sao chép link"` → `"Đã sao chép"` trong `2000ms`, toast `sonner`, và đúng **1** vùng `aria-live="polite"` duy nhất.
   - Đảm bảo không vỡ bố cục ở trạng thái thường lẫn đang ghim (`pinned: true`), trên cả 3 viewport + reflow `320px` và touch target mobile `≥ 44×44px`.
2. **Phía học viên (`apps/student` — trang xem tập trung tài liệu gắn ngữ cảnh lớp `/student/classes/<classId>/materials/<materialId>`):**
   - Mở thẳng đúng tài liệu giáo viên gửi (không dừng lại ở đầu tab danh sách bắt học viên tự cuộn tìm).
   - Thanh điều hướng quay lại `Về tài liệu chung của lớp` (`/classes/$classId?tab=materials`), tên lớp, badge `Đã ghim` (nếu đang ghim) và trạng thái lớp khi khác `active`.
   - Đặc tả đầy đủ **4 biến thể hiển thị** theo loại tài liệu: **PDF / Ảnh**, **Audio / Video**, **File Office (DOCX/PPTX/XLSX)**, và **Liên kết ngoài (`link`)**.
   - Đặc tả đầy đủ **trạng thái phụ & biên**: đang tải lớp/tài liệu, không tìm thấy tài liệu / đã bị gỡ khỏi lớp, lỗi tải mạng / máy chủ kèm nút `Thử lại`, lớp không tìm thấy (`ClassNotFound`), link URL không an toàn (chặn render nút mở ngoài), lỗi xác thực / đổi tổ chức / đăng xuất tab khác.

### 0.3. Nguyên tắc dữ liệu thật 100%

Phía học viên chỉ được hiển thị đúng projection an toàn `StudentClassMaterialView` (`id`, `title`, `description`, `kind`, `url`, `mimeType`, `sizeBytes`, `originalName`, `position`, `pinned`) kèm ngữ cảnh lớp (`class.id`, `class.name`, `class.status`).

**Không tự bịa hoặc hiển thị trường teacher-only:**
- Không hiển thị `objectKey`, `createdBy`, `folderId`, `usageCount`, `classUsageCount`, `pinnedAt`, `createdAt`, `updatedAt`.
- Không dựng nhãn giả như `"Mới"`, `"Đăng ngày ..."`, `"Người đăng: ..."`, số trang PDF trước khi pdfjs đọc xong, hay thời lượng media khi trình duyệt chưa nạp metadata.

### 0.4. Căn cứ file thực tế đã khảo sát

| File | Chi tiết hiện hành được kế thừa hoặc lưu ý điều chỉnh |
| --- | --- |
| `DESIGN.md` | Quy chuẩn Design v2: Light mặc định, Dark override, neutral `oklch` tokens, `BackButton` (`min-h-11 sm:min-h-10`), `Badge`, không hard-code hex, không badge đếm trong accessible name. |
| `REVIEW.md` | Checklist 3 viewport (`1440×900`, `768×1024`, `375×812`), reflow `320px`, 2 theme Light/Dark, `focus-visible:shadow-[var(--focus-ring)]`, 1 vùng `aria-live="polite"`, motion ≤ 300ms. |
| `packages/ui/src/styles/globals.css` | Nguồn chân lý CSS tokens (`:root` và `.dark`), font `Be Vietnam Pro` + `Geist Mono Variable`, `--focus-ring`, `--motion-fast` (`150ms`), `--ease-standard`. |
| `apps/web/src/components/class-detail/class-shared-materials-tab.tsx` | Đang render `<Section>` + `<ul aria-label="Tài liệu chung của lớp">` + `<MaterialItem>` với `MaterialOpenActions`, nút `Ghim`/`Bỏ ghim` (`max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5`, hover riêng khi `pinned`), và nút `Gỡ` trong khối `{canWrite && ...}`. |
| `apps/web/src/components/materials/material-item.tsx` | Slot `actions`: `flex shrink-0 flex-wrap items-center gap-1 max-sm:w-full max-sm:justify-end`. Lưu ý bổ sung `max-w-full` khi triển khai để chống tràn ở mốc `640px–768px` khi có 5 nút (`media` + `canWrite` + `pinned`). |
| `apps/web/src/components/class-detail/class-sessions-section.tsx` | Pattern sao chép link buổi học (`COPY_FEEDBACK_DURATION_MS = 2000`, `copySeqRef`, `copyResetTimerRef`, `mountedRef`, `prevClassIdRef`, `session-copy-live-status`). |
| `apps/web/src/components/vocab/use-vocab-copy-link.ts` | Pattern hook copy link với 1 timer `2000ms`, `clearIfMatches`, toast lỗi/thành công tiếng Việt nhất quán. |
| `apps/web/src/lib/student-portal-url.ts` | Helper `resolveStudentPortalOrigin` + `normalizeSafePathSegment` + `buildStudentVocabDeckUrl` / `buildStudentClassSessionUrl` — cơ sở để thêm `buildStudentClassMaterialUrl`. |
| `apps/student/src/components/class/class-materials-tab.tsx` | Tab danh sách tài liệu chung hiện hành (giữ nguyên hành vi & test trong đợt này). Chứa `formatMaterialTypeLabel`, `extractSafeHostname`, `KIND_GROUPS`. |
| `apps/student/src/components/class/student-material-preview.tsx` | Chứa `formatStudentMaterialError`, `StudentPreviewDialog`, `fetchClassMaterialBlobUrl` lifecycle (403 `STUDENT_ORG_MISMATCH` self-heal, `401 reauth()`, `ACTIVE_STUDENT_USER_KEY` cross-tab logout, `URL.revokeObjectURL`). |
| `apps/student/src/components/class/session-detail-view.tsx` | Mẫu trang con của lớp (`space-y-6`, `backButtonVariants`, banner lớp tạm dừng, header card, card `SessionNotFound`). |
| `apps/student/src/components/class/class-detail-view.tsx` | Chứa `ClassNotFound` để tái sử dụng nguyên vẹn khi lớp trả `404` (hoặc sau khi đổi org). |
| `apps/student/src/components/layout/student-nav.tsx` | `ACTIVE_KEY_BY_PREFIX["/classes"] = "classes"` → route `/classes/$classId/materials/$materialId` tự động active mục **Lớp học**, breadcrumb `"<Tổ chức> › Lớp học"`. |
| `apps/student/src/routes/_auth/route.tsx` | `beforeLoad` kiểm phiên đăng nhập, sai vai trò (`WrongRoleNotice`), chuyển `/login?returnUrl=...` giữ nguyên deep link qua `toStudentReturnUrl(location.href)`. |
| `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx` | Quy ước đặt file route phẳng bằng dấu `_` (`$classId_.materials.$materialId.tsx`) để không lồng trong `$classId.tsx`. |
| `packages/ui/src/components/document-preview/blob-document-view.tsx` | Render PDF (pdfjs canvas, phân trang + zoom `50%–200%` bước `10`) và ảnh (`<img>` + zoom `50%–200%`), hỗ trợ `viewportClassName` và fallback `role="alert"` nội bộ khi decode lỗi. |
| `packages/ui/src/components/document-preview/inline-document-preview.tsx` | Chứa `isPreviewableDocumentMime` (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`) và `isPreviewableContentType`. |
| `packages/ui/src/components/back-button.tsx` | `backButtonVariants` + `BackButtonIcon` (`min-h-11 sm:min-h-10`, viền `border-input`, `focus-visible:shadow-[var(--focus-ring)]`). |
| `packages/api/src/material-contracts.ts` | `isSafeMaterialUrl` (chỉ `http:` / `https:`), `MATERIAL_MIME`, `StudentClassMaterialView`. |
| `apps/server/src/routes/student-materials.ts` | Kiểm tra `enrollment.status === "active"` trong org đang chọn; 404 anti-oracle khi không thoả; stream file ở `/api/student/classes/:classId/materials/:materialId/file` (không lọc lớp `paused`). |

---

## 1. Kiến trúc luồng trải nghiệm & Deep Link (Teacher → Student)

### 1.1. Định dạng URL chuẩn

```text
${origin}/student/classes/${encodeURIComponent(classId)}/materials/${encodeURIComponent(materialId)}
```

- `origin` lấy qua `resolveStudentPortalOrigin()` (`apps/web/src/lib/student-portal-url.ts`).
- Áp dụng fail-closed: nếu `classId` hoặc `materialId` rỗng, chứa ký tự điều khiển/bidi (`\p{Cc}`, `\p{Cf}`), `/`, `\`, `..`, `?`, `#` hoặc dấu `.` ở đầu → trả `null` và không render nút copy.
- Route nội bộ phía `apps/student` (đã strip `basepath: "/student"`): `/classes/$classId/materials/$materialId` (file route dự kiến: `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx`).
- Vì route bắt đầu bằng `/classes/`, `resolveStudentActiveKey` tự giữ active mục **Lớp học** và breadcrumb `"<Tổ chức> › Lớp học"`.

### 1.2. Sơ đồ luồng End-to-End

```text
[PHÍA GIÁO VIÊN / TRỢ GIẢNG — apps/web]
  Lớp học → Tab "Tài liệu chung" (ClassSharedMaterialsTab)
      │
      ▼  Bấm nút "Sao chép link" (hiển thị cho cả teacher/admin & TA)
  buildStudentClassMaterialUrl(classId, item.id)
      ├── null ──────────────────────► toast.error("Không thể tạo link cho tài liệu này.")
      └── URL hợp lệ
            │
            ▼  navigator.clipboard.writeText(url)
            ├── Lỗi / thiếu API ─────► toast.error("Trình duyệt không cho phép sao chép tự động.")
            └── Thành công
                  ├─ Icon Link2 → Check (text-success), nhãn → "Đã sao chép" (2000ms)
                  ├─ 1 vùng aria-live="polite" duy nhất đọc: "Đã sao chép link tài liệu <title>."
                  └─ toast.success('Đã sao chép link "<title>".')
                          │
                          ▼  Gửi link qua Zalo / Messenger / Email
[PHÍA HỌC VIÊN — apps/student]
  Mở /student/classes/<classId>/materials/<materialId>
      │
      ▼  _auth/route.tsx beforeLoad
      ├── Chưa đăng nhập ────────────► /login?returnUrl=%2Fstudent%2Fclasses%2F...
      │                                (đăng nhập xong quay lại đúng tài liệu)
      ├── Sai vai trò (giáo viên) ───► redirect cổng giáo viên + WrongRoleNotice
      └── Hợp lệ
            │
            ▼  Kiểm tra onboarding & nạp dữ liệu lớp + tài liệu
            ├── meQuery lỗi ─────────► StudentErrorView (NOT_LINKED / EMAIL_UNVERIFIED / ...)
            ├── Chưa onboarding ─────► /onboarding
            ├── Đang tải ────────────► <Loader /> (auth) / card "Đang tải tài liệu…"
            ├── Lớp 404 / đổi org ───► <ClassNotFound />
            ├── Tài liệu 404/đã gỡ ──► <StudentSharedMaterialNotFound />
            │                          (CTA chính: "Xem tất cả tài liệu chung")
            ├── Lỗi mạng / 5xx ──────► card lỗi + nút "Thử lại"
            └── Tìm thấy tài liệu ───► <StudentSharedMaterialView />
                                         ├─ Thanh back: "Về tài liệu chung của lớp"
                                         ├─ Banner lớp tạm dừng (nếu status === "paused")
                                         ├─ Header ngữ cảnh lớp + badge Đã ghim + metadata thật
                                         └─ 1 trong 4 biến thể nội dung:
                                              1) PDF / Ảnh     → BlobDocumentView (tự tải)
                                              2) Audio / Video → <audio>/<video> nổi bật
                                              3) Office        → Thẻ tập trung + "Tải xuống tài liệu"
                                              4) Liên kết      → Tên miền an toàn + "Mở liên kết"
                                                                 (hoặc thẻ chặn nếu URL không an toàn)
```

### 1.3. Quyết định giữ ổn định tab danh sách `ClassMaterialsTab`

Trong đợt này, **giữ nguyên hoàn toàn** giao diện, bố cục và accessible name hiện có của tab danh sách `ClassMaterialsTab` (`apps/student/src/components/class/class-materials-tab.tsx`) để tránh hồi quy bộ test `class-materials-tab.test.tsx`. Trang xem tập trung `/student/classes/<classId>/materials/<materialId>` là route chuyên biệt phục vụ mở thẳng từ deep link; không thêm nút phụ hay modal lồng nhau trên tab danh sách ở Đợt 1.

---

## 2. Thiết kế phía giáo viên (`ClassSharedMaterialsTab` & `MaterialItem`)

### 2.1. Vị trí nút **Sao chép link** trong hàng hành động

Trong slot `actions` của `<MaterialItem>` tại `apps/web/src/components/class-detail/class-shared-materials-tab.tsx`:

```text
<MaterialOpenActions item={item} />  ──►  [Nút Sao chép link]  ──►  {canWrite && ([Ghim/Bỏ ghim] [Gỡ])}
```

Thứ tự cụ thể theo loại tài liệu và quyền:

| Loại & Quyền | Thứ tự nút trong `actions` | Tổng số nút |
| --- | --- | --- |
| `file` · `canWrite: false` (TA) | `Tải xuống` · **`Sao chép link`** | 2 |
| `link` · `canWrite: false` (TA) | `Mở` · **`Sao chép link`** | 2 |
| `media` · `canWrite: false` (TA) | `Phát` · `Tải xuống` · **`Sao chép link`** | 3 |
| `file` · `canWrite: true` (GV/Admin) | `Tải xuống` · **`Sao chép link`** · `Ghim`/`Bỏ ghim` · `Gỡ` | 4 |
| `link` · `canWrite: true` (GV/Admin) | `Mở` · **`Sao chép link`** · `Ghim`/`Bỏ ghim` · `Gỡ` | 4 |
| `media` · `canWrite: true` (GV/Admin) | `Phát` · `Tải xuống` · **`Sao chép link`** · `Ghim`/`Bỏ ghim` · `Gỡ` | 5 |

**Quy tắc hiển thị & khoá:**
- Đặt nút **Sao chép link** **bên ngoài** khối `{canWrite && (...)}` để **cả giáo viên/quản trị viên lẫn trợ giảng** đều sử dụng được.
- Điều kiện render fail-closed: chỉ render khi `buildStudentClassMaterialUrl(classId, item.id) !== null`.
- Trạng thái `disabled`: **chỉ** `disabled` khi chính dòng tài liệu đó đang trong quá trình gỡ khỏi lớp (`detach.isPending && detach.variables === item.id`). Không khoá nút sao chép chỉ đọc khi TA xem danh sách, khi đang tải lên file khác, hoặc khi đang ghim/bỏ ghim dòng khác.

### 2.2. Đặc tả thị giác & tương tác (Design v2)

| Thuộc tính | Giá trị chuẩn |
| --- | --- |
| Component | `<Button type="button" variant="ghost" size="sm">` (từ `@/components/ui/button`) |
| `data-testid` | `class-material-copy-link-button` (kèm `data-material-id={item.id}`) |
| Class cơ bản | `"max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5 focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0"` |
| Class khi `item.pinned === true` | Thêm `"hover:bg-foreground/10 dark:hover:bg-accent/70"` — đồng bộ với nút `Ghim`/`Bỏ ghim` liền kề vì hàng ghim có nền `bg-muted/40`, giúp trạng thái hover đủ rõ ở cả Light & Dark. |
| Icon mặc định | `<Link2 aria-hidden="true" />` |
| Icon khi đã sao chép (2s) | `<Check aria-hidden="true" className="text-success" />` |
| Nhãn hiển thị mặc định | `<span className="max-sm:sr-only">Sao chép link</span>` |
| Nhãn hiển thị khi đã sao chép | `<span className="max-sm:sr-only">Đã sao chép</span>` |
| `aria-label` mặc định | `` `Sao chép link ${item.title}` `` |
| `aria-label` khi đã sao chép | `` `Đã sao chép link ${item.title}` `` |
| `title` | `"Sao chép link gửi học viên"` (mặc định) / `"Đã sao chép link"` (khi đang ở trạng thái `Check`) |
| Thời lượng phản hồi | `COPY_FEEDBACK_DURATION_MS = 2000` (2 giây), khớp `ClassSessionsSection` và `useVocabCopyLink`. |
| Vùng thông báo `aria-live` | Đặt **duy nhất 1** `<span data-testid="class-material-copy-live-status" className="sr-only" aria-live="polite">{copyLiveStatus}</span>` ở cuối `<Section>`, **bên ngoài** `<ul>`. |

> [!NOTE]
> **Nhất quán giữa `aria-label` và chữ nhìn thấy (WCAG 2.5.3 Label-in-Name):** chuỗi nhìn thấy `"Sao chép link"` / `"Đã sao chép"` luôn là tiền tố chính xác của `aria-label` (`"Sao chép link <title>"` / `"Đã sao chép link <title>"`), giúp điều khiển giọng nói và test exact/substring đều khớp.

### 2.3. State machine sao chép & chống race condition

Kế thừa pattern đã kiểm chứng ở `ClassSessionsSection` và `useVocabCopyLink`:

1. Lưu `copiedTarget: { classId: string; materialId: string } | null`, `copyLiveStatus: string`, `copyResetTimerRef`, `copySeqRef`, `mountedRef`, `prevClassIdRef`.
2. **Bấm dòng B khi dòng A còn trong 2 giây:** tăng `copySeqRef`, hủy timer cũ, chuyển ngay `Check` từ A sang B và bắt đầu cửa sổ 2 giây mới.
3. **Bấm lại chính dòng đang ở trạng thái `"Đã sao chép"`:** hủy timer cũ, reset `copyLiveStatus` về `""` rồi cập nhật lại chuỗi mới ở microtask/frame kế tiếp (hoặc `setTimeout(..., 0)`) để screen reader vẫn đọc lại xác nhận sao chép lần 2.
4. **Đổi `classId` hoặc unmount:** hủy timer đang chạy và xóa sạch `copiedTarget` + `copyLiveStatus`.
5. **Gỡ (`detach`) thành công đúng dòng đang ở trạng thái `"Đã sao chép"`:** gọi `clearCopyFeedback()` để không giữ thông báo cũ của tài liệu đã biến mất.
6. **Xử lý lỗi clipboard / URL không hợp lệ:** tuyệt đối **không** chuyển icon sang `Check`; xóa trạng thái copied cũ (nếu có) và hiển thị `toast.error(...)`:
   - URL `null`: `"Không thể tạo link cho tài liệu này."`
   - Thiếu `navigator.clipboard.writeText` hoặc bị trình duyệt từ chối: `"Trình duyệt không cho phép sao chép tự động."`

### 2.4. Phản hồi Toast & `aria-live`

| Sự kiện | Toast (`sonner`) | Nội dung `class-material-copy-live-status` (`aria-live="polite"`) |
| --- | --- | --- |
| Sao chép thành công | `` `Đã sao chép link "${item.title}".` `` (`toast.success`) | `` `Đã sao chép link tài liệu ${item.title}.` `` (tự xóa về `""` sau `2000ms`) |
| URL không hợp lệ (`null`) | `"Không thể tạo link cho tài liệu này."` (`toast.error`) | `""` (không đọc nhầm thông báo thành công) |
| Clipboard bị chặn / không hỗ trợ | `"Trình duyệt không cho phép sao chép tự động."` (`toast.error`) | `""` |

> [!TIP]
> **Khuyến nghị kiểm chứng ở `MaterialItem` (`apps/web/src/components/materials/material-item.tsx`):** container `actions` hiện dùng `flex shrink-0 flex-wrap items-center gap-1 max-sm:w-full max-sm:justify-end`. Hãy bổ sung `max-w-full` vào class này để ở khoảng hẹp `640px–768px`, trường hợp có đủ 5 nút (`media` + `canWrite: true` + `pinned: true`) luôn tự xuống dòng gọn trong biên card thay vì tràn ra ngoài `li`.

### 2.5. Kiểm chứng độ rộng & Wireframe phía giáo viên

Ước tính độ rộng tối đa (trường hợp **nặng nhất**: `media` + `canWrite: true` + `pinned: true` — 5 nút `size="sm"` `h-8`):
- `Phát` (`~72px`) + `Tải xuống` (`~104px`) + `Sao chép link` (`~124px`) + `Bỏ ghim` (`~88px`) + `Gỡ` (`~58px`) + 4 gaps `4px` (`16px`) ≈ **`462px`**.
- **Desktop `1440×900` (nội dung `Section` ≈ `1060px`):** icon/thumbnail `96px` + vùng chữ `min-w-[12rem] flex-1` (`≥ 470px`) + cụm 5 nút (`462px`) nằm trọn 1 hàng ngang.
- **Tablet `768×1024` (nội dung `Section` ≈ `678px`):** vùng chữ `flex-1` + `actions` (`max-w-full flex-wrap`); khi cần, cụm nút tự gập xuống hàng 2 sát lề trái/phải gọn gàng trong card.
- **Mobile `375×812` & Reflow `320px` (nội dung `MaterialItem` ≈ `315px` / `260px`):** mỗi nút chuyển sang icon vuông `44×44px` (`max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5`), nhãn `max-sm:sr-only`. Với 5 nút: `5 × 44px + 4 × 4px = 236px` — **nằm gọn 1 hàng ngang ở cả `375px` lẫn `320px`**, không tràn ngang, không chồng lấn.
  - **Lưu ý đồng bộ touch target:** nút `Gỡ` và các link trong `MaterialOpenActions` hiện chưa có `max-sm:min-h-11 max-sm:min-w-11`; nút **Sao chép link** mới vẫn bắt buộc tuân thủ `max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5` giống nút `Ghim`/`Bỏ ghim`. (Nâng cấp đồng loạt nút `Gỡ`/`MaterialOpenActions` nếu cần sẽ giữ tách bạch để giảm diff phạm vi ngoài yêu cầu.)

**Wireframe Desktop `1440×900` (hàng đang ghim & hàng thường):**

```text
┌─ Section: Tài liệu chung (3) ──────────────────────────────────────────────────────────────────────┐
│ [+ Chọn từ kho tài liệu]  [↑ Tải file lên]  [🔗 Thêm liên kết]                                     │
│ Hỗ trợ PDF, PNG, JPG, WEBP, DOCX, PPTX, XLSX (≤ 25 MB), MP3, M4A, MP4 (≤ 95 MB)...                 │
│                                                                                                    │
│ ┌─ [border-primary/50 bg-muted/40] ──────────────────────────────────────────────────────────────┐ │
│ │ ┌────────┐ Đề cương khóa học IELTS 6.5  [📌 Đã ghim]                                           │ │
│ │ │ [PDF]  │ Lộ trình 12 buổi & quy định nộp bài     [↓ Tải xuống] [🔗 Sao chép link] [Bỏ ghim] [Gỡ] │
│ │ └────────┘ PDF · 2.4 MB                                                                        │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘ │
│ ┌─ [border bg-card] ─────────────────────────────────────────────────────────────────────────────┐ │
│ │  [ ▶ ]  Audio luyện phát âm Unit 1                                                             │ │
│ │         MP3 · 4.1 MB                        [▶ Phát] [↓ Tải xuống] [✓ Đã sao chép] [Ghim] [Gỡ] │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘ │
│ ┌─ [border bg-card · vai trò TA (canWrite: false)] ──────────────────────────────────────────────┐ │
│ │  [ 🔗 ] Từ điển Cambridge                                                                      │ │
│ │         dictionary.example.invalid                            [↗ Mở] [🔗 Sao chép link]        │ │
│ └────────────────────────────────────────────────────────────────────────────────────────────────┘ │
│ (sr-only, aria-live="polite"): "Đã sao chép link tài liệu Audio luyện phát âm Unit 1."             │
└────────────────────────────────────────────────────────────────────────────────────────────────────┘
```

**Wireframe Mobile `375×812` & Reflow `320px` (hàng đang ghim):**

```text
┌─ [border-primary/50 bg-muted/40] ────┐
│ ┌────────┐ Đề cương khóa học         │
│ │ [PDF]  │ IELTS 6.5                 │
│ └────────┘ [📌 Đã ghim]              │
│            Lộ trình 12 buổi          │
│            PDF · 2.4 MB              │
│                                      │
│   [ ↓ ]  [ 🔗 ]  [ 📌✕ ]  [ ⛓✕ ]     │  ← 44×44px touch target, max-sm:sr-only, justify-end
└──────────────────────────────────────┘
```

---

## 3. Thiết kế phía học viên — Trang xem tập trung tài liệu (`/student/classes/<classId>/materials/<materialId>`)

### 3.1. Khung trang, thanh quay lại & Header ngữ cảnh lớp

Khung gốc bên trong `<StudentShell>`:

```tsx
<div data-testid="student-shared-material-view" className="min-w-0 space-y-6">
  ...
</div>
```

#### Thanh điều hướng quay lại

- Đặt trên cùng bên trái, **trước** banner/header, dùng đúng primitive chung `@teacher-os/ui/components/back-button`.
- `<Link to="/classes/$classId" params={{ classId: cls.id }} search={{ tab: "materials" }} data-testid="student-shared-material-back-link" className={backButtonVariants({ className: "min-w-0 max-w-full" })}>`
  - `<BackButtonIcon />`
  - `<span className="truncate">Về tài liệu chung của lớp</span>`
- Vùng chạm: `min-h-11` mobile, `sm:min-h-10` desktop.

#### Banner lớp tạm dừng (`cls.status === "paused"`)

- Giữ nguyên style từ `SessionDetailView`: `rounded-xl border bg-muted/50 px-5 py-3.5 text-foreground text-sm`, `data-testid="student-shared-material-paused-banner"`.
- Copy: `"Lớp đang tạm dừng — bạn vẫn có thể xem và tải xuống tài liệu chung của lớp."`
- Lưu ý: lớp `paused` vẫn cho phép xem/phát/tải tài liệu chung (khớp backend `student-materials.ts`).

#### Card Header tài liệu (`<header className="min-w-0 rounded-xl border bg-card p-5 text-card-foreground shadow-sm sm:p-6">`)

1. **Hàng ngữ cảnh lớp & badge trạng thái (`flex flex-wrap items-center gap-2 text-muted-foreground text-xs`):**
   - Cụm tên lớp (`data-testid="student-shared-material-class-context"`, `inline-flex min-w-0 max-w-full items-center gap-1.5`):
     - Icon `<School aria-hidden="true" className="size-3.5 shrink-0" />`
     - Tên lớp (`min-w-0 truncate font-medium text-foreground`, vd. `IELTS 6.5 — K12`)
     - Dấu phân cách `·` (`aria-hidden="true"`) + `Tài liệu chung` (`shrink-0`)
   - Nếu `material.pinned === true`:
     - `<Badge variant="default" data-testid="student-shared-material-pinned-badge"><Pin aria-hidden="true" className="size-3" />Đã ghim</Badge>`
   - Nếu `cls.status !== "active"` (`paused`, `completed`, `archived`):
     - `<Badge variant="outline" data-testid="student-shared-material-class-status"><span aria-hidden="true" className="size-1.5 rounded-full bg-muted-foreground" />{CLASS_STATUS_LABEL[cls.status]}</Badge>`
     - (Không hiện badge `Đang học` dư thừa ở trạng thái bình thường để header gọn gàng, tập trung vào tài liệu.)
2. **Thân Header (`mt-3 flex flex-wrap items-start gap-4`):**
   - **Ô icon loại** (`size-11 shrink-0 rounded-lg grid place-items-center`, `aria-hidden="true"`):
     - Nền: `material.pinned ? "bg-primary text-primary-foreground" : "bg-muted text-foreground"`.
     - Icon: `FileText` (PDF/Office), `ImageIcon` (`image/*`), `Music` (`audio/*`), `Film` (`video/*`), `Link2` (`link`).
   - **Khối chữ** (`min-w-0 flex-1 basis-[200px]`):
     - `<h1 data-testid="student-shared-material-title" className="break-words font-semibold text-foreground text-xl tracking-tight sm:text-2xl">{material.title}</h1>`
     - Metadata thật (`data-testid="student-shared-material-meta"`, `mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-muted-foreground text-xs sm:text-sm tabular-nums`):
       - `file` / `media`: `` `${formatMaterialTypeLabel(material)}${size ? ` · ${size}` : ""}` `` (vd. `PDF · 2.4 MB`, `Audio · MP3 · 4.1 MB`, `DOCX · 380 KB`).
       - `link`: chỉ thêm hostname khi `extractSafeHostname(material.url)` khác `null` (vd. `Liên kết · dictionary.example.invalid`); nếu URL không an toàn chỉ ghi `Liên kết` (không in raw URL).
     - Mô tả đầy đủ (`data-testid="student-shared-material-description"`, chỉ render khi `material.description.trim().length > 0`):
       - `<p className="mt-2 whitespace-pre-line break-words text-muted-foreground text-sm leading-relaxed">{material.description}</p>` (không `line-clamp`).
   - **Cụm hành động trên Header** (`flex basis-full flex-wrap items-center gap-2 sm:w-auto sm:basis-auto sm:justify-end`):
     - **Biến thể 1 (PDF / Ảnh):** 1 nút `Tải xuống` (`variant="outline" size="sm"`, `min-h-11 sm:min-h-9 max-sm:flex-1`, `data-testid="student-shared-material-download-link"`).
     - **Biến thể 2 (Audio / Video):** 2 nút `Mở tab mới` (`variant="outline" size="sm"`, `min-h-11 sm:min-h-9 max-sm:flex-1`, `target="_blank" rel="noopener noreferrer"`, `data-testid="student-shared-material-open-tab-link"`) + `Tải xuống` (`variant="outline" size="sm"`, `min-h-11 sm:min-h-9 max-sm:flex-1`, `data-testid="student-shared-material-download-link"`).
     - **Biến thể 3 (Office) & Biến thể 4 (Liên kết ngoài):** **không** đặt nút hành động ở Header để tránh lặp CTA — thẻ tập trung phía dưới chứa duy nhất 1 CTA chính (`variant="default"`).

---

### 3.2. Chi tiết 4 biến thể nội dung theo loại tài liệu

#### Biến thể 1 — PDF / Ảnh (`kind === "file"` & `isPreviewableDocumentMime` ≠ `null`)

- **Phạm vi MIME:** `application/pdf`, `image/png`, `image/jpeg`, `image/webp`.
- **Hành vi tải tự động:**
  - Gọi `fetchClassMaterialBlobUrl(classId, material.id, controller.signal)` ngay khi tài liệu đã xác định là PDF/ảnh (**không** bắt bấm thêm 1 bước như nút `Xem trước` trên tab danh sách, và **không** áp ngưỡng chặn auto-fetch `10 MiB` dành cho thumbnail hàng loạt).
  - Bảo toàn đầy đủ rào chắn bảo mật từ `fetchStudentMaterialBlobUrl` / `StudentClassMaterialPreviewButton`: kiểm `isPreviewableContentType`, self-heal 1 lần khi `403 STUDENT_ORG_MISMATCH`, `401 reauth()`, `AbortController` + `URL.revokeObjectURL` khi unmount, đổi `classId`/`materialId`, đổi `activeOrgId`, hoặc sự kiện `storage` logout tab khác (`ACTIVE_STUDENT_USER_KEY`).
  - Nút `Tải xuống` trên Header luôn bấm được kể cả khi bản xem trước đang tải hoặc lỗi.
- **Trạng thái hiển thị bên trong card (`data-testid="student-shared-material-document-viewer"`, `rounded-xl border bg-card p-4 shadow-sm sm:p-5`):**
  1. **Đang tải blob (`data-testid="student-shared-material-preview-loading"`, `role="status"`):** khung giữ chỗ `flex min-h-[320px] flex-col items-center justify-center gap-3 rounded-lg border border-dashed bg-muted/30 p-6 text-center`, icon `<Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none" />`, chữ `"Đang tải nội dung tài liệu…"` (`text-muted-foreground text-sm`).
  2. **Sẵn sàng:** `<Suspense fallback={loading}>` bọc `<BlobDocumentView blobUrl={blobUrl} mimeType={mimeType} label={`Nội dung ${material.title}`} viewportClassName="max-h-[75dvh] min-h-[320px]" />`.
     - PDF: có thanh điều khiển `‹ Trước` · `Trang X / Y` · `Sau ›` · `−` · `100%` · `+` (zoom `50%–200%`, bước `10`).
     - Ảnh: hiển thị `Trang 1 / 1` + điều khiển zoom `50%–200%`.
     - Khi pdfjs/ảnh không decode được blob, `BlobDocumentView` tự hiện thông báo `role="alert"` gợi ý tải xuống.
  3. **Lỗi tải blob (`data-testid="student-shared-material-preview-error"`, `role="alert"`):** khung `flex flex-col items-center justify-center rounded-lg border border-destructive/40 bg-destructive-soft px-6 py-10 text-center`, icon `AlertCircle` (`size-7 text-destructive`), thông điệp từ `formatStudentMaterialError(err)` (`font-medium text-foreground text-sm`), gợi ý phụ `"Bạn vẫn có thể thử tải lại hoặc tải tệp về máy để mở."` (`text-muted-foreground text-xs`), nút chính **`Thử lại`** (`variant="default"`, `min-h-11 sm:min-h-9`, `data-testid="student-shared-material-preview-retry"`) + nút phụ **`Tải xuống`** (`variant="outline"`, `min-h-11 sm:min-h-9`).

**Wireframe Desktop `1440×900` — PDF / Ảnh:**

```text
[ ← Về tài liệu chung của lớp ]

┌─ Header ──────────────────────────────────────────────────────────────────────────────────────┐
│ 🏫 IELTS 6.5 — K12 · Tài liệu chung   [📌 Đã ghim]                                            │
│ ┌────┐  Đề cương khóa học IELTS 6.5                                         [ ↓ Tải xuống ]   │
│ │ 📄 │  PDF · 2.4 MB                                                                          │
│ └────┘  Lộ trình 12 buổi và hướng dẫn tự học ở nhà cho cả lớp.                                │
└───────────────────────────────────────────────────────────────────────────────────────────────┘

┌─ student-shared-material-document-viewer ─────────────────────────────────────────────────────┐
│ [ ‹ Trước ]  Trang 1 / 8  [ Sau › ]                                 [ − ]  100%  [ + ]        │
│ ┌───────────────────────────────────────────────────────────────────────────────────────────┐ │
│ │                                                                                           │ │
│ │                       [ Nội dung PDF / Ảnh rõ nét — max-h-[75dvh] ]                       │ │
│ │                                                                                           │ │
│ └───────────────────────────────────────────────────────────────────────────────────────────┘ │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Biến thể 2 — Audio / Video (`kind === "media"`)

- **Điều kiện khớp:** `material.kind === "media"`.
- **Stream & Download URL:** dùng `classMaterialFileUrl(classId, material.id, false)` và `classMaterialFileUrl(classId, material.id, true)`; đăng ký `useSyncExternalStore(subscribeActiveStudentOrg, getActiveStudentOrgId, getActiveStudentOrgId)` để cập nhật `?org=` tức thì khi đổi tổ chức.
- **Trình phát trong card (`data-testid="student-shared-material-media-viewer"`, `rounded-xl border bg-card p-4 shadow-sm sm:p-6`):**
  - **Video (`mimeType` bắt đầu bằng `video/`):**
    ```tsx
    <video
      controls
      preload="metadata"
      playsInline
      src={fileUrl}
      aria-label={material.title}
      data-testid="student-shared-material-video-player"
      className="max-h-[70dvh] w-full rounded-lg border bg-muted"
    />
    ```
    - Giữ `preload="metadata"` (không ép tải toàn bộ file 95 MB trước khi bấm phát; chỉ tải đủ khung hình đầu & thời lượng thật của trình duyệt).
    - Không bịa poster hay thời lượng giả.
  - **Audio (`audio/*` hoặc fallback media khác):**
    - Khung đệm nổi bật `rounded-lg border bg-muted/40 p-5 sm:p-6`:
      - Hàng đầu: icon `Music` trong ô `size-12 rounded-lg bg-background border shadow-xs` + nhãn định dạng (`Audio · MP3`) + dung lượng (`tabular-nums`) + tên file gốc (`material.originalName`, nếu có, `text-muted-foreground text-xs break-words`).
      - Trình phát native rõ ràng bên dưới (`mt-4`):
        ```tsx
        <audio
          controls
          preload="metadata"
          src={fileUrl}
          aria-label={material.title}
          data-testid="student-shared-material-audio-player"
          className="w-full"
        />
        ```
- **Ghi chú dưới trình phát:** `<p className="mt-3 text-muted-foreground text-xs">Nếu trình phát không tự nạp được trên thiết bị này, hãy bấm “Mở tab mới” hoặc “Tải xuống” ở phía trên.</p>`.
- **A11y media:** gắn `aria-label={material.title}` cho `<audio>`/`<video>` và giữ chú thích biome-ignore `useMediaCaption` đúng quy ước hiện tại của `class-materials-tab.tsx` (file giáo viên tải lên không có track phụ đề).

**Wireframe Desktop `1440×900` — Audio & Video:**

```text
┌─ Header ──────────────────────────────────────────────────────────────────────────────────────┐
│ 🏫 IELTS 6.5 — K12 · Tài liệu chung                                                           │
│ ┌────┐  Audio luyện phát âm Unit 1                         [ ↗ Mở tab mới ]  [ ↓ Tải xuống ]  │
│ │ 🎵 │  Audio · MP3 · 4.1 MB                                                                  │
│ └────┘  Nghe chậm 2 lần và nhại lại ngữ điệu cuối câu.                                        │
└───────────────────────────────────────────────────────────────────────────────────────────────┘

┌─ student-shared-material-media-viewer ────────────────────────────────────────────────────────┐
│ ┌─ [rounded-lg border bg-muted/40 p-6] ─────────────────────────────────────────────────────┐ │
│ │  ┌────┐  Audio · MP3 · 4.1 MB                                                             │ │
│ │  │ 🎵 │  pronunciation-unit-1.mp3                                                         │ │
│ │  └────┘                                                                                   │ │
│ │  [ ▶ ───────────────●─────────────────────────────  0:00 / 3:12  🔊  ⋮ ]                  │ │
│ └───────────────────────────────────────────────────────────────────────────────────────────┘ │
│ Nếu trình phát không tự nạp được trên thiết bị này, hãy bấm “Mở tab mới” hoặc “Tải xuống”...  │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Biến thể 3 — File Office (DOCX / PPTX / XLSX & file không xem trước được)

- **Điều kiện khớp:** `material.kind === "file"` và `isPreviewableDocumentMime(material.kind, material.mimeType) === null` (gồm DOCX, PPTX, XLSX và mọi file khác ngoài PDF/PNG/JPG/WEBP).
- **Cấu trúc thẻ tập trung (`data-testid="student-shared-material-office-card"`, `flex flex-col items-center rounded-xl border bg-card px-6 py-10 text-center shadow-sm sm:py-12`):**
  - Icon định dạng trong khung `grid size-14 place-items-center rounded-xl border bg-muted text-foreground`: `FileText` (`size-7`, `aria-hidden="true"`).
  - Tên file gốc (`data-testid="student-shared-material-filename"`): `material.originalName?.trim() || material.title`, `mt-4 max-w-[52ch] break-words font-medium text-foreground text-sm sm:text-base`.
  - Cụm metadata (`mt-2 flex flex-wrap items-center justify-center gap-2 text-muted-foreground text-sm tabular-nums`): `<Badge variant="secondary">{formatMaterialTypeLabel(material)}</Badge>` + dung lượng (nếu có `sizeBytes`).
  - Ghi chú nhẹ nhàng (`mt-3 max-w-[46ch] text-muted-foreground text-sm`): `"Định dạng này không xem trực tiếp trên trình duyệt. Hãy tải về máy để mở bằng ứng dụng phù hợp."`
  - CTA chính duy nhất (`mt-6 w-full sm:w-auto`): `<a href={downloadUrl} data-testid="student-shared-material-download-link" className={buttonVariants({ variant: "default", className: "min-h-11 w-full px-5 sm:min-h-10 sm:w-auto" })}><Download aria-hidden="true" />Tải xuống tài liệu</a>`.

**Wireframe Desktop `1440×900` — File Office:**

```text
┌─ Header ──────────────────────────────────────────────────────────────────────────────────────┐
│ 🏫 IELTS 6.5 — K12 · Tài liệu chung                                                           │
│ ┌────┐  Mẫu bài viết Writing Task 2                                                           │
│ │ 📄 │  DOCX · 380 KB                                                                         │
│ └────┘  Khung bố cục chuẩn dùng cho mọi bài nộp trong khóa.                                   │
└───────────────────────────────────────────────────────────────────────────────────────────────┘

┌─ student-shared-material-office-card ─────────────────────────────────────────────────────────┐
│                                          ┌──────┐                                             │
│                                          │  📄  │                                             │
│                                          └──────┘                                             │
│                                 writing-task2-template.docx                                   │
│                                       [DOCX] · 380 KB                                         │
│                                                                                               │
│            Định dạng này không xem trực tiếp trên trình duyệt. Hãy tải về máy                 │
│                           để mở bằng ứng dụng phù hợp.                                        │
│                                                                                               │
│                                [ ↓ Tải xuống tài liệu ]                                       │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

#### Biến thể 4 — Liên kết ngoài (`kind === "link"`)

- **Nhánh A — URL an toàn (`material.url && isSafeMaterialUrl(material.url)`):**
  - Thẻ tập trung (`data-testid="student-shared-material-link-card"`, `flex flex-col items-center rounded-xl border bg-card px-6 py-10 text-center shadow-sm sm:py-12`):
    - Icon `Link2` (`size-7`) trong khung `grid size-14 place-items-center rounded-xl border bg-muted text-foreground`.
    - Nhãn phụ `mt-4 text-muted-foreground text-xs font-medium`: `"Liên kết bên ngoài"`.
    - Hộp tên miền đích an toàn (`data-testid="student-shared-material-link-host"`, `mt-2 inline-flex max-w-full items-center gap-2 rounded-md border bg-muted/50 px-3 py-1.5 font-mono text-foreground text-sm break-all`): `<Globe aria-hidden="true" className="size-4 shrink-0 text-muted-foreground" />` + `extractSafeHostname(material.url)`.
    - Ghi chú (`mt-3 max-w-[46ch] text-muted-foreground text-sm`): `"Liên kết sẽ mở ở tab mới ngoài Teacher OS."`
    - CTA chính duy nhất (`mt-6 w-full sm:w-auto`): `<a href={material.url} target="_blank" rel="noopener noreferrer" data-testid="student-shared-material-external-link" className={buttonVariants({ variant: "default", className: "min-h-11 w-full px-5 sm:min-h-10 sm:w-auto" })}><ExternalLink aria-hidden="true" />Mở liên kết<span className="sr-only"> (tab mới): {material.title}</span></a>`.
- **Nhánh B — URL không an toàn hoặc rỗng (`!material.url || !isSafeMaterialUrl(material.url)`):**
  - **Chặn tuyệt đối:** **KHÔNG** render thẻ `<a href>`, **KHÔNG** hiển thị raw chuỗi URL nguy hiểm (`javascript:`, `data:`, `file:`, URL hỏng).
  - Thẻ cảnh báo (`data-testid="student-shared-material-unsafe-link"`, `role="alert"`, `flex flex-col items-center rounded-xl border border-warn/60 bg-warn-soft px-6 py-10 text-center text-foreground shadow-sm`):
    - Icon `<ShieldAlert aria-hidden="true" className="size-7 text-warn" />` trong khung `grid size-14 place-items-center rounded-xl border border-warn/50 bg-background/80`.
    - Tiêu đề (`mt-4 font-semibold text-base text-foreground`): `"Liên kết không hợp lệ hoặc không an toàn"`
    - Mô tả (`mt-2 max-w-[46ch] text-muted-foreground text-sm`): `"Đường dẫn này không thể mở trực tiếp vì lý do bảo mật. Vui lòng báo giáo viên kiểm tra lại tài liệu."`
    - CTA phụ (`mt-5`): nút quay lại `Về tài liệu chung của lớp` (`backButtonVariants()`).

**Wireframe Desktop `1440×900` — Liên kết ngoài (an toàn & không an toàn):**

```text
[Nhánh A: URL an toàn]
┌─ student-shared-material-link-card ───────────────────────────────────────────────────────────┐
│                                          ┌──────┐                                             │
│                                          │  🔗  │                                             │
│                                          └──────┘                                             │
│                                      Liên kết bên ngoài                                       │
│                          ┌────────────────────────────────────┐                               │
│                          │  🌐 dictionary.example.invalid     │                               │
│                          └────────────────────────────────────┘                               │
│                         Liên kết sẽ mở ở tab mới ngoài Teacher OS.                            │
│                                                                                               │
│                                    [ ↗ Mở liên kết ]                                          │
└───────────────────────────────────────────────────────────────────────────────────────────────┘

[Nhánh B: URL không an toàn — CHẶN render <a>]
┌─ student-shared-material-unsafe-link (border-warn/60 bg-warn-soft) ───────────────────────────┐
│                                          ┌──────┐                                             │
│                                          │  🛡! │                                             │
│                                          └──────┘                                             │
│                          Liên kết không hợp lệ hoặc không an toàn                             │
│          Đường dẫn này không thể mở trực tiếp vì lý do bảo mật. Vui lòng báo giáo viên        │
│                                  kiểm tra lại tài liệu.                                       │
│                                                                                               │
│                            [ ← Về tài liệu chung của lớp ]                                    │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

### 3.3. Thiết kế 5 trạng thái phụ & biên

| Trạng thái | Điều kiện kích hoạt | `data-testid` | Giao diện & hành vi |
| --- | --- | --- | --- |
| **1. Đang tải** | `meQuery.isLoading` → `<Loader />`; `detailQuery` / `materialsQuery` đang tải → card trong `<StudentShell>` | `student-shared-material-loading` | `role="status"`, khung `flex min-h-[40svh] flex-col items-center justify-center gap-3 rounded-xl border bg-card p-6 shadow-sm`, `<Loader2 aria-hidden="true" className="size-6 animate-spin text-muted-foreground motion-reduce:animate-none" />`, chữ `"Đang tải tài liệu…"`. |
| **2. Không tìm thấy tài liệu / đã gỡ** | Lớp hợp lệ nhưng không có `materialId` trong danh sách tài liệu chung của lớp (hoặc endpoint trả 404 tài liệu) | `student-shared-material-not-found` | Card chuẩn giống `SessionNotFound`: `rounded-xl border bg-card px-6 py-14 text-center shadow-sm`, icon `FileX2` (`size-7 text-muted-foreground`) trong vòng `size-14 rounded-full bg-muted`, `<h1>` `"Không tìm thấy tài liệu"`, mô tả `"Tài liệu này có thể đã bị giáo viên gỡ khỏi mục Tài liệu chung hoặc đường dẫn không còn hiệu lực."`, CTA chính duy nhất **`Xem tất cả tài liệu chung`** (`variant="default"`, `min-h-11 sm:min-h-10`, `data-testid="student-shared-material-view-all-link"`, đích `/classes/$classId?tab=materials`). |
| **3. Lỗi tải mạng / 5xx** | `detailQuery.isError` hoặc `materialsQuery.isError` (không phải 404, không phải `TEACHER_ON_STUDENT_PORTAL`) | `student-shared-material-error` | `role="alert"`, card `rounded-xl border bg-card px-6 py-14 text-center shadow-sm`, icon `AlertCircle` (`size-7 text-destructive`) trong vòng `size-14 rounded-full bg-destructive-soft`, `<h1>` `"Không tải được tài liệu"`, mô tả `"Đã xảy ra lỗi kết nối khi mở tài liệu này. Vui lòng kiểm tra mạng và thử lại."`, nút chính **`Thử lại`** (`variant="default"`, `min-h-11 sm:min-h-10`, `disabled={isFetching}`, `aria-busy={isFetching || undefined}`, `data-testid="student-shared-material-retry-button"`) + nút phụ **`Về tài liệu chung của lớp`** (`backButtonVariants()`). |
| **4. Lớp không tìm thấy** | API lớp trả `404` (không tồn tại, chưa ghi danh `active`, hoặc vừa đổi sang org khác) | *(giữ nguyên `ClassNotFound`)* | Tái sử dụng `<ClassNotFound />` từ `@/components/class/class-detail-view` để bảo toàn anti-oracle và hành vi nhất quán toàn portal học viên. |
| **5. Lỗi tài khoản / đổi org / logout** | `NOT_LINKED`, `EMAIL_UNVERIFIED`, `AMBIGUOUS`, `ORG_MISMATCH`, `TEACHER_ON_STUDENT_PORTAL`; đổi `activeOrgId` hoặc `ACTIVE_STUDENT_USER_KEY` | *(giữ nguyên `StudentErrorView`)* | Tái sử dụng `<StudentErrorView />`; khi đang xem PDF/ảnh, mọi thay đổi org hoặc sự kiện `storage` đăng xuất lập tức hủy request đang chạy và `URL.revokeObjectURL`. |

**Wireframe — `student-shared-material-not-found`:**

```text
┌─ student-shared-material-not-found ───────────────────────────────────────────────────────────┐
│                                          ( 📄✕ )                                              │
│                                  Không tìm thấy tài liệu                                      │
│            Tài liệu này có thể đã bị giáo viên gỡ khỏi mục Tài liệu chung                     │
│                          hoặc đường dẫn không còn hiệu lực.                                   │
│                                                                                               │
│                            [ Xem tất cả tài liệu chung ]                                      │
└───────────────────────────────────────────────────────────────────────────────────────────────┘
```

---

## 4. Ma trận Responsive 3 Viewport (`1440×900`, `768×1024`, `375×812`) & Reflow `320px`

| Khu vực / Thành phần | Desktop `1440×900` | Tablet `768×1024` | Mobile `375×812` | Reflow `320px` |
| --- | --- | --- | --- | --- |
| **Teacher — Nút `Sao chép link`** | Icon `Link2`/`Check` + nhãn chữ đầy đủ (`h-8 px-3`), cùng hàng `actions` | Icon + nhãn đầy đủ; nếu hàng chật (`media` + 5 nút), `actions` tự `flex-wrap` trong biên `max-w-full` | Icon vuông `44×44px` (`max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5`), nhãn `max-sm:sr-only`, căn phải (`max-sm:justify-end`) | 5 nút icon × 44px + 4 gaps = `236px` < `260px` — vừa 1 hàng, 0 tràn ngang |
| **Teacher — `MaterialItem` đang ghim** | Badge `Đã ghim` cạnh tiêu đề; nền `bg-muted/40`; hover nút `bg-foreground/10` | Badge `Đã ghim` tự wrap khi tiêu đề dài | Badge wrap ngay dưới tiêu đề; không che icon/thumbnail | Không tràn ngang, tiêu đề `break-words` |
| **Student — Thanh back** | `min-h-10`, rộng theo chữ (`w-fit`) | `min-h-10`, `max-w-full` | `min-h-11`, nhãn `truncate` nếu hẹp | `min-h-11`, không vỡ dòng đôi, 0 tràn ngang |
| **Student — Header tài liệu** | Icon `44px` + khối chữ `flex-1` + nút hành động căn phải cùng hàng (`p-6`) | Icon `44px` + khối chữ + nút hành động căn phải (`p-6`), wrap khi tiêu đề dài | Nút hành động rơi xuống hàng full-width (`basis-full`, `max-sm:flex-1`, `min-h-11`), `p-5` | Nút `flex-wrap` tự xếp chồng nếu nhãn dài, tên file/tiêu đề `break-words`, 0 tràn ngang |
| **Student — Biến thể 1 (PDF / Ảnh)** | `BlobDocumentView` `max-h-[75dvh] min-h-[320px]`, toolbar 1 hàng | Toolbar 1 hàng, canvas/ảnh cuộn ngang cục bộ bên trong `overflow-auto` | Toolbar tự `flex-wrap` (phân trang trên, zoom dưới), vùng cuộn `overflow-auto` cục bộ | Không đẩy cả trang scroll ngang; toàn trang giữ `scrollWidth <= innerWidth` |
| **Student — Biến thể 2 (Audio / Video)** | Video `max-h-[70dvh] w-full`; khung Audio rộng tối đa trong card `p-6` | Video co theo tỷ lệ khung; Audio full-width | Video & Audio full-width trong card `p-4`, điều khiển native dùng được bằng ngón tay | Tên file gốc `break-words`, 0 tràn ngang |
| **Student — Biến thể 3 (Office)** | Thẻ tập trung `py-12`, CTA `w-auto min-h-10` | Thẻ tập trung `py-12`, CTA `w-auto min-h-10` | Thẻ tập trung `py-10 px-6`, CTA `w-full min-h-11` | `filename` `break-words`, CTA `w-full min-h-11`, 0 tràn ngang |
| **Student — Biến thể 4 (Liên kết)** | Hộp hostname `font-mono` căn giữa, CTA `w-auto min-h-10` | Tương tự Desktop | Hộp hostname `break-all`, CTA `w-full min-h-11` | Hostname dài tự ngắt dòng trong hộp `max-w-full break-all`, 0 tràn ngang |
| **Student — Not-found / Error** | Card tập trung `py-14`, 1–2 nút `min-h-10` | Card tập trung `py-14` | Card `px-6 py-14`, nút xếp hàng gọn `flex-wrap justify-center`, `min-h-11` | Nút `flex-wrap` xếp chồng sạch sẽ, 0 tràn ngang |

### Quy tắc chống tràn ngang bắt buộc (WCAG 1.4.10)

- Mọi flex/grid item chứa chữ động (tên lớp, tiêu đề tài liệu, tên file, hostname, thông báo lỗi) phải có **`min-w-0`** và **`break-words`** (dùng **`break-all`** riêng cho hostname/URL dài không có khoảng trắng).
- Không dùng `whitespace-nowrap` cho tiêu đề, mô tả, tên file hoặc thông báo lỗi.
- Khung `BlobDocumentView` phải giữ cuộn ngang **cục bộ** bên trong vùng `overflow-auto rounded-lg border border-input bg-muted/40 p-3` khi học viên zoom `150%–200%` trên mobile/320px — không bao giờ tạo horizontal scroll trên `<body>`.

---

## 5. Token Design v2 & Contrast Light / Dark

Tất cả màu sắc dùng đúng semantic token từ `packages/ui/src/styles/globals.css`. **Không hard-code mã hex, không dùng `bg-white`/`bg-black`.**

| Bề mặt / Thành phần | Light (`:root`) | Dark (`.dark`) | Ghi chú tương phản WCAG |
| --- | --- | --- | --- |
| Nền trang / Card | `bg-background` (`oklch(1 0 0)`) / `bg-card` (`oklch(1 0 0)`) + `border-border` | `oklch(0.145 0 0)` / `oklch(0.205 0 0)` + `border-border` | Chuẩn neutral v2 (`DESIGN.md`). |
| Tiêu đề, nhãn chính | `text-foreground` (`oklch(0.145 0 0)`) | `text-foreground` (`oklch(0.985 0 0)`) | Tương phản cực cao trên cả `card` lẫn `muted`. |
| Metadata, mô tả, ghi chú | `text-muted-foreground` (`oklch(0.45 0 0)`) | `text-muted-foreground` (`oklch(0.708 0 0)`) | Đã đo trong `DESIGN.md`: light `7.44:1` trên background, `6.82:1` trên muted (≥ 4.5:1 AA). |
| Viền nút quay lại & vùng xem tài liệu | `border-input` (`oklch(0.556 0 0)`) | `border-input` (`oklch(0.708 0 0)`) | Đã đo trong `DESIGN.md`: light `4.73:1`, dark `7.63:1` (≥ 3:1 WCAG 1.4.11). |
| CTA chính (Office, Link, Not-found, Retry) & Badge `Đã ghim` | `bg-primary text-primary-foreground` (`0.205` / `0.985`) | `bg-primary text-primary-foreground` (`0.922` / `0.205`) | Đảo cực sáng/tối chuẩn mực v2. |
| Hàng đang ghim (Teacher `MaterialItem`) | `border-primary/50 bg-muted/40` | `border-primary/50 bg-muted/40` | Hover nút trên nền ghim dùng `hover:bg-foreground/10 dark:hover:bg-accent/70` thay vì `hover:bg-accent` để tránh chìm vào nền. |
| Icon `Check` sau khi sao chép (2 giây) | `text-success` (`oklch(0.42 0.12 165.6)`) | `text-success` (`oklch(0.765 0.177 163.223)`) | Light ≈ `7.64:1` trên trắng (`DESIGN.md`); luôn đi kèm nhãn chữ `"Đã sao chép"` / `aria-label`, không truyền đạt nghĩa chỉ bằng màu. |
| Thẻ cảnh báo URL không an toàn | `border-warn/60 bg-warn-soft`, icon `text-warn`, **chữ dùng `text-foreground` & `text-muted-foreground`** | Tương tự (token tự đảo sang `warn` `0.828`) | Tránh dùng `text-warn` cho đoạn văn dài trên `bg-warn-soft`; giữ `text-foreground` để chắc chắn ≥ 4.5:1 (cần kiểm lại bằng script ở Đợt 2). |
| Thẻ lỗi tải blob / lỗi mạng | `border-destructive/40 bg-destructive-soft`, icon `text-destructive`, **chữ dùng `text-foreground` & `text-muted-foreground`** | Tương tự (token tự đảo sang `destructive` `0.704`) | Chỉ dùng đỏ `--destructive` cho lỗi thật; giữ chữ thường là `text-foreground` để bảo toàn contrast AA (cần kiểm lại bằng script ở Đợt 2). |
| Focus ring mọi control | `focus-visible:shadow-[var(--focus-ring)]` | `focus-visible:shadow-[var(--focus-ring)]` | `0 0 0 2px var(--background), 0 0 0 4px var(--ring)`; không chồng thêm `ring-[3px]` (set `focus-visible:ring-0` nếu primitive có sẵn). |

---

## 6. Accessibility (Keyboard, Screen Reader, Focus) & Motion

### 6.1. Thứ tự Tab bàn phím

- **Phía giáo viên (`ClassSharedMaterialsTab`):** trên mỗi hàng `MaterialItem`, Tab đi lần lượt: Thumbnail `Xem trước` (nếu là PDF/ảnh) → `Mở` / `Phát` → `Tải xuống` → **`Sao chép link`** → `Ghim`/`Bỏ ghim` (nếu `canWrite`) → `Gỡ` (nếu `canWrite`). Kích hoạt bằng `Enter` hoặc `Space`.
- **Phía học viên (`StudentSharedMaterialView`):**
  1. Skip/nav của `StudentShell` → nút `Về tài liệu chung của lớp`
  2. Hành động trên Header (`Mở tab mới` / `Tải xuống` nếu là PDF/Ảnh/Media)
  3. Điều khiển nội dung chính: thanh phân trang/zoom của `BlobDocumentView` (PDF/Ảnh), thanh điều khiển `<audio>`/`<video>` (Media), nút `Tải xuống tài liệu` (Office), hoặc nút `Mở liên kết` (Link).
  4. Trên trang `not-found` / `error`: nút `Xem tất cả tài liệu chung` hoặc `Thử lại` → `Về tài liệu chung của lớp`.

### 6.2. Phân cấp heading & semantics

- **Phía học viên:** đúng **1** thẻ `<h1>` duy nhất trên trang:
  - Khi tìm thấy tài liệu: `<h1>` là `material.title`.
  - Khi không tìm thấy: `<h1>` là `"Không tìm thấy tài liệu"`.
  - Khi lỗi tải: `<h1>` là `"Không tải được tài liệu"`.
  - Không dùng `<h2>`/`<h3>` cho tên lớp hay chữ nhãn phụ trên header.
- **Icon trang trí:** mọi icon `lucide-react` đi kèm chữ (`Link2`, `Check`, `School`, `Pin`, `Download`, `ExternalLink`, `Globe`, `ShieldAlert`, `FileX2`, `AlertCircle`, `Loader2`, `BackButtonIcon`) đều gắn `aria-hidden="true"`.
- **Thông báo trực tiếp (Live Regions):**
  - Phía giáo viên: **duy nhất 1** `<span data-testid="class-material-copy-live-status" className="sr-only" aria-live="polite">` ở cuối `<Section>` (ngoài `<ul>`). Tuyệt đối không đặt `aria-live` bên trong từng dòng `<li>`.
  - Phía học viên: trạng thái đang tải dùng `role="status"`; trạng thái lỗi (mạng, blob, URL không an toàn) dùng `role="alert"`.
- **Mở tab mới:** mọi liên kết `target="_blank"` bắt buộc có `rel="noopener noreferrer"` và `<span className="sr-only"> (tab mới)</span>` (hoặc kèm `: {material.title}` ở nút `Mở liên kết`).

### 6.3. Motion & `prefers-reduced-motion`

- Chuyển màu/border/transform của nút back, nút copy và CTA tuân theo `--motion-fast` (`150ms`) + `ease-[var(--ease-standard)]` (`cubic-bezier(0.28,0,0.22,1)`).
- Mọi icon quay `<Loader2>` bắt buộc gắn `motion-reduce:animate-none`.
- Không dùng hiệu ứng entrance choreography, fade-in hay trượt modal thừa khi mở trang tài liệu.

---

## 7. Bảng Copy tiếng Việt chuẩn xác

| Ngữ cảnh | Vị trí / Thuộc tính | Copy chính xác |
| --- | --- | --- |
| Teacher — Nút copy (mặc định) | Nhãn hiển thị (`max-sm:sr-only`) | `Sao chép link` |
| Teacher — Nút copy (đã copy 2s) | Nhãn hiển thị (`max-sm:sr-only`) | `Đã sao chép` |
| Teacher — Nút copy (mặc định) | `aria-label` | `Sao chép link <title>` |
| Teacher — Nút copy (đã copy 2s) | `aria-label` | `Đã sao chép link <title>` |
| Teacher — Nút copy | `title` (hover) | `Sao chép link gửi học viên` / `Đã sao chép link` |
| Teacher — Copy thành công | `toast.success` | `Đã sao chép link "<title>".` |
| Teacher — Copy thành công | `aria-live="polite"` | `Đã sao chép link tài liệu <title>.` |
| Teacher — URL không hợp lệ | `toast.error` | `Không thể tạo link cho tài liệu này.` |
| Teacher — Lỗi clipboard | `toast.error` | `Trình duyệt không cho phép sao chép tự động.` |
| Student — Nút quay lại | Nhãn `BackButton` | `Về tài liệu chung của lớp` |
| Student — Ngữ cảnh lớp | Header top row | `<tên lớp> · Tài liệu chung` |
| Student — Badge ghim | Header badge | `Đã ghim` |
| Student — Banner lớp tạm dừng | Banner trên Header | `Lớp đang tạm dừng — bạn vẫn có thể xem và tải xuống tài liệu chung của lớp.` |
| Student — Đang tải trang/tài liệu | `role="status"` | `Đang tải tài liệu…` |
| Student — Đang tải blob PDF/Ảnh | `role="status"` | `Đang tải nội dung tài liệu…` |
| Student — Lỗi tải blob PDF/Ảnh | Dòng phụ + nút | `Bạn vẫn có thể thử tải lại hoặc tải tệp về máy để mở.` · `Thử lại` · `Tải xuống` |
| Student — Nút tải header (PDF/Ảnh/Media) | `<a>` | `Tải xuống` |
| Student — Nút mở tab mới (Media) | `<a>` | `Mở tab mới` (+ `sr-only`: `(tab mới)`) |
| Student — Ghi chú dưới trình phát Media | `<p>` | `Nếu trình phát không tự nạp được trên thiết bị này, hãy bấm “Mở tab mới” hoặc “Tải xuống” ở phía trên.` |
| Student — Ghi chú file Office | `<p>` | `Định dạng này không xem trực tiếp trên trình duyệt. Hãy tải về máy để mở bằng ứng dụng phù hợp.` |
| Student — CTA chính file Office | `<a>` | `Tải xuống tài liệu` |
| Student — Nhãn thẻ liên kết ngoài | `<p>` | `Liên kết bên ngoài` |
| Student — Ghi chú liên kết ngoài | `<p>` | `Liên kết sẽ mở ở tab mới ngoài Teacher OS.` |
| Student — CTA chính liên kết ngoài | `<a>` | `Mở liên kết` (+ `sr-only`: `(tab mới): <title>`) |
| Student — URL không an toàn (tiêu đề) | `role="alert"` heading | `Liên kết không hợp lệ hoặc không an toàn` |
| Student — URL không an toàn (mô tả) | `role="alert"` body | `Đường dẫn này không thể mở trực tiếp vì lý do bảo mật. Vui lòng báo giáo viên kiểm tra lại tài liệu.` |
| Student — Không tìm thấy (tiêu đề) | `<h1>` | `Không tìm thấy tài liệu` |
| Student — Không tìm thấy (mô tả) | `<p>` | `Tài liệu này có thể đã bị giáo viên gỡ khỏi mục Tài liệu chung hoặc đường dẫn không còn hiệu lực.` |
| Student — Không tìm thấy (CTA) | `<a>` | `Xem tất cả tài liệu chung` |
| Student — Lỗi tải mạng (tiêu đề) | `<h1>` | `Không tải được tài liệu` |
| Student — Lỗi tải mạng (mô tả) | `<p>` | `Đã xảy ra lỗi kết nối khi mở tài liệu này. Vui lòng kiểm tra mạng và thử lại.` |
| Student — Lỗi tải mạng (CTA) | `<button>` | `Thử lại` |

---

## 8. Hợp đồng `data-testid` đề xuất cho Dev & QA

| `data-testid` | Bề mặt / Component | Phần tử HTML | Điều kiện xuất hiện |
| --- | --- | --- | --- |
| `class-material-copy-link-button` | Teacher (`ClassSharedMaterialsTab`) | `<button>` | Mọi dòng tài liệu có `buildStudentClassMaterialUrl !== null` (cả `teacher`/`admin` và `ta`; gắn kèm `data-material-id={item.id}`). |
| `class-material-copy-live-status` | Teacher (`ClassSharedMaterialsTab`) | `<span className="sr-only" aria-live="polite">` | Duy nhất **1** phần tử ở cuối `<Section>` (ngoài `<ul>`). |
| `student-shared-material-view` | Student (`StudentSharedMaterialView`) | `<div>` | Khi tìm thấy tài liệu chung hợp lệ trong lớp. |
| `student-shared-material-back-link` | Student | `<a>` (`Link`) | Trong view chính và trạng thái lỗi tải (đích `/classes/$classId?tab=materials`). |
| `student-shared-material-paused-banner` | Student | `<div>` | Khi `cls.status === "paused"`. |
| `student-shared-material-class-context` | Student | `<span>` | Trong header view chính (hiển thị icon `School` + tên lớp + `Tài liệu chung`). |
| `student-shared-material-pinned-badge` | Student | `<span>` (`Badge`) | Khi `material.pinned === true`. |
| `student-shared-material-class-status` | Student | `<span>` (`Badge`) | Khi `cls.status !== "active"`. |
| `student-shared-material-title` | Student | `<h1>` | Tiêu đề tài liệu trong header. |
| `student-shared-material-meta` | Student | `<p>` | Dòng loại · dung lượng hoặc loại · hostname an toàn. |
| `student-shared-material-description` | Student | `<p>` | Khi `material.description.trim().length > 0`. |
| `student-shared-material-open-tab-link` | Student (biến thể Media) | `<a>` | Khi `kind === "media"`. |
| `student-shared-material-download-link` | Student (PDF/Ảnh/Media/Office) | `<a>` | Khi `kind !== "link"` (ở Header cho PDF/Ảnh/Media, ở thẻ tập trung cho Office). |
| `student-shared-material-document-viewer` | Student (biến thể PDF/Ảnh) | `<section>` / `<div>` | Khi `kind === "file"` & `isPreviewableDocumentMime` ≠ `null`. |
| `student-shared-material-preview-loading` | Student (biến thể PDF/Ảnh) | `<div>` (`role="status"`) | Trong lúc đang tải blob PDF/ảnh. |
| `student-shared-material-preview-error` | Student (biến thể PDF/Ảnh) | `<div>` (`role="alert"`) | Khi tải blob PDF/ảnh thất bại hoặc sai `Content-Type`. |
| `student-shared-material-preview-retry` | Student (biến thể PDF/Ảnh) | `<button>` | Trong khối `student-shared-material-preview-error`. |
| `student-shared-material-media-viewer` | Student (biến thể Media) | `<section>` / `<div>` | Khi `kind === "media"`. |
| `student-shared-material-audio-player` | Student (biến thể Audio) | `<audio>` | Khi `kind === "media"` và không phải `video/*`. |
| `student-shared-material-video-player` | Student (biến thể Video) | `<video>` | Khi `kind === "media"` và `mimeType` bắt đầu bằng `video/`. |
| `student-shared-material-office-card` | Student (biến thể Office) | `<section>` / `<div>` | Khi `kind === "file"` và không xem trước trực tiếp được. |
| `student-shared-material-filename` | Student (biến thể Office) | `<p>` | Tên file gốc (hoặc fallback `material.title`). |
| `student-shared-material-link-card` | Student (biến thể Link) | `<section>` / `<div>` | Khi `kind === "link"` và `isSafeMaterialUrl(material.url)`. |
| `student-shared-material-link-host` | Student (biến thể Link) | `<span>` / `<div>` | Tên miền đích an toàn trích từ `extractSafeHostname`. |
| `student-shared-material-external-link` | Student (biến thể Link) | `<a>` | CTA chính `Mở liên kết` (chỉ render khi URL an toàn). |
| `student-shared-material-unsafe-link` | Student (biến thể Link) | `<div>` (`role="alert"`) | Khi `kind === "link"` nhưng URL rỗng hoặc không an toàn. |
| `student-shared-material-loading` | Student | `<div>` (`role="status"`) | Khi đang tải lớp/tài liệu bên trong `StudentShell`. |
| `student-shared-material-not-found` | Student (`StudentSharedMaterialNotFound`) | `<div>` | Khi không tìm thấy tài liệu hoặc đã bị gỡ khỏi lớp. |
| `student-shared-material-view-all-link` | Student | `<a>` (`Link`) | CTA `Xem tất cả tài liệu chung` trong khối not-found. |
| `student-shared-material-error` | Student | `<div>` (`role="alert"`) | Khi lỗi tải mạng / 5xx khi mở trang tài liệu. |
| `student-shared-material-retry-button` | Student | `<button>` | Nút `Thử lại` trong khối `student-shared-material-error`. |

*(Các `data-testid` bên trong `BlobDocumentView` như `pdf-page-indicator`, `zoom-in`, `zoom-out`, `zoom-level` giữ nguyên từ `@teacher-os/ui`.)*

---

## 9. Lưu ý triển khai, đồng bộ Tech Spec & Checklist nghiệm thu (`REVIEW.md`)

### 9.1. Điểm cần phối hợp giữa Dev & System Architect

1. **Cập nhật unit test TA ở `apps/web/src/components/class-detail/class-shared-materials-tab.test.tsx`:** kiểm tra `role: "ta"` **thấy và bấm được** `class-material-copy-link-button` (copy đúng URL, đổi icon/nhãn 2s, cập nhật `class-material-copy-live-status`), trong khi **vẫn ẩn toàn bộ** nút ghi/thêm/ghim/bỏ ghim/gỡ.
2. **Chống tràn `MaterialItem` ở dải `640px–768px`:** thêm `max-w-full` cho container `actions` trong `apps/web/src/components/materials/material-item.tsx` khi có đủ 5 nút (`media` + `canWrite` + `pinned`).
3. **Giữ nguyên `ClassMaterialsTab`:** không đổi hành vi/accessible name hiện hành trên tab danh sách để giữ xanh toàn bộ `apps/student/src/components/class/class-materials-tab.test.tsx`.
4. **Phân biệt `404` lớp vs `404` tài liệu & đồng bộ `tech-spec.md`:**
   - Nếu `apps/student` tái dùng `useStudentClassDetail(classId)` + `useClassMaterials(classId, true)`: khi `detailQuery` trả `404` → `<ClassNotFound />`; khi `detailQuery` thành công nhưng `materialsQuery` trả `404` hoặc không tìm thấy `materialId` trong `items` → `<StudentSharedMaterialNotFound />`.
   - Nếu `tech-spec.md` chốt endpoint riêng `GET /api/student/classes/:classId/materials/:materialId`, đảm bảo client phân biệt rõ mã/trạng thái giữa lớp 404 (`<ClassNotFound />`) và tài liệu 404 (`<StudentSharedMaterialNotFound />`) mà không rò thông tin cross-org.
5. **Gateway & Routing (`apps/lms` & TanStack Router):**
   - Dùng tên file phẳng `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx` (khớp `$classId_.sessions.$date.tsx`).
   - Đảm bảo worker/matcher ở `apps/lms` phục vụ đúng SPA shell học viên cho đường dẫn `/student/classes/<classId>/materials/<materialId>` (kể cả khi reload cứng hoặc mở trực tiếp từ Zalo/Messenger/Email).
   - Xác nhận `toStudentReturnUrl` giữ nguyên đích sau luồng `/login?returnUrl=...` để học viên chưa đăng nhập bấm link vẫn mở đúng tài liệu sau khi xác thực.

### 9.2. Checklist nghiệm thu UI (theo `REVIEW.md`)

- [ ] **3 viewport + reflow:** kiểm `1440×900`, `768×1024`, `375×812` và reflow `320px` cho cả Teacher (`ClassSharedMaterialsTab` ở trạng thái thường, ghim, `media` 5 nút, `ta`) và Student (Header + 4 biến thể + `not-found` + `error`). Không horizontal scroll, không chữ cắt, không đè nút.
- [ ] **2 theme Light & Dark:** chụp screenshot Light (mặc định) và Dark; kiểm rõ hover nút trên hàng ghim, focus ring `--focus-ring`, viền `border-input` ≥ 3:1, chữ thường ≥ 4.5:1 trên `bg-warn-soft` / `bg-destructive-soft`; không còn `bg-white` hay mã hex cứng.
- [ ] **Đủ kiểm thử tự động Đợt 2:**
  - `pnpm design:compare` (exit 0) + đính kèm screenshot 3 viewport & 2 theme trong PR.
  - `pnpm --filter web test`, `pnpm --filter student test` (bao phủ copy-link, TA, 4 biến thể, not-found, retry, unsafe URL, cross-tab logout & 403 `STUDENT_ORG_MISMATCH` self-heal).
  - `pnpm check`, `pnpm run check-types`.
  - Spec E2E liên quan (nếu bổ sung ở Đợt 2) chạy cục bộ đúng dải port quy định trong `AGENTS.md`.
