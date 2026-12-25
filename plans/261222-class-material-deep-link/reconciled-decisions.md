---
title: "Reconciled Decisions — Copy & Deep-link Tài liệu chung của lớp học"
date: "2026-12-22"
status: approved-for-dev
branch: "feat/class-material-deep-link"
base_commit: "f2329558"
sources:
  - "plans/261222-class-material-deep-link/po-spec.md"
  - "plans/261222-class-material-deep-link/tech-spec.md"
  - "plans/261222-class-material-deep-link/ux-spec.md"
---

# Quyết định đối chiếu thống nhất (Nguồn chân lý cho Đợt 2 & Đợt 3)

Tệp này hợp nhất và chốt các điểm giao nhau giữa [po-spec.md](./po-spec.md), [tech-spec.md](./tech-spec.md) và [ux-spec.md](./ux-spec.md) trên nhánh `feat/class-material-deep-link` (nền `origin/develop @ f2329558`). Khi có bất kỳ sai khác nhỏ nào giữa 3 bản đặc tả Đợt 1, **Đợt 2 (Hải) và Đợt 3 (Trang) ưu tiên tuân theo tệp này**.

---

## 1. URL Canonical (`ADR-01`)

- Định dạng chuẩn duy nhất cho cả 4 loại tài liệu (`file` PDF/ảnh, `file` Office DOCX/PPTX/XLSX, `media` MP3/M4A/MP4, và `link` URL ngoài):
  ```text
  ${origin}/student/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}
  ```
- **Không** sao chép trần URL ngoài của `kind === "link"` — mọi tài liệu đều đi qua cổng kiểm tra quyền thuộc lớp của học viên và hiển thị tên miền an toàn trước khi học viên chủ động mở tab mới.
- File route TanStack Router phẳng phía `apps/student`: `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx` (bắt buộc dấu `_` sau `$classId`). Chạy `pnpm --filter student build` để tự regenerate `apps/student/src/routeTree.gen.ts` (**không** sửa tay).

## 2. DB & API Boundary (`ADR-02` / `K-01`)

- **0 DB migration**, **0 backend endpoint mới**.
- Route `/_auth/classes/$classId_.materials.$materialId` gọi **song song**:
  1. `useStudentMe()`
  2. `useStudentClassDetail(safeClassId ?? "", isValidIds)` — bổ sung tham số tùy chọn `enabled = true` (backward-compatible) tại `apps/student/src/lib/repos/student.ts`.
  3. `useClassMaterials(safeClassId ?? "", isValidIds)`
- Tái sử dụng nguyên vẹn React Query cache (`["student", "class", classId]` và `["student", "class", classId, "shared-materials"]`).

## 3. Phân nhánh `404` chuẩn xác (chốt lệch nhẹ giữa `ux-spec.md §9.1 #4` và `tech-spec.md §4.3`)

- Backend `GET /api/student/classes/:classId/materials` chỉ trả HTTP `404` khi học viên không có `enrollment.status = "active"` trong `orgId` đang chọn (khi lớp rỗng tài liệu, endpoint trả HTTP `200 { items: [] }`).
- Vì vậy quy tắc hiển thị bắt buộc:
  - `!isValidIds` hoặc `detailQuery.error (404)` hoặc `materialsQuery.error (404)` → render **`<ClassNotFound />`** bên trong `<StudentShell>` (chống IDOR cross-tenant, CTA về `/`).
  - **Chỉ khi** `detailQuery.data` hợp lệ **VÀ** `materialsQuery.data` thành công (`200`) **VÀ** `!items.some((m) => m.id === safeMaterialId)` → render **`<StudentSharedMaterialNotFound />`** (`student-shared-material-not-found`, `<h1>` `"Không tìm thấy tài liệu"`, CTA chính **`Xem tất cả tài liệu chung`** → `/classes/$classId?tab=materials`).
  - Lỗi khác `404` (và khác `TEACHER_ON_STUDENT_PORTAL`) → render `student-shared-material-error` (`role="alert"`) kèm nút **`Thử lại`** (`student-shared-material-retry-button`) và nút phụ về Tài liệu chung.

## 4. Học viên đa tổ chức (`K-02`) & Vòng đời Blob / Media

- **Không** auto-switch org chéo tenant để tránh rò rỉ thông tin lớp thuộc tổ chức khác.
- Khi học viên chọn Org A nhưng mở link lớp thuộc Org B (server trả `404`), hiển thị `<ClassNotFound />` bên trong `<StudentShell>` (có `OrgSwitcher` trên sidebar và thông điệp gợi ý đổi tổ chức); khi đổi sang Org B, query tự refetch và mở đúng tài liệu.
- Giữ cơ chế self-heal `403 STUDENT_ORG_MISMATCH` (`org-stale -> null`) và hydration (`null -> org-real`) **khi đang `loading`** (chỉ abort khi chuyển giữa 2 org khác `null`).
- Khi `status === "ready"`, mọi thay đổi `activeOrgId` (gồm `org -> null`), đổi `classId`/`materialId`, unmount hoặc cross-tab logout (`storage` event với `event.key === null || event.key === ACTIVE_STUDENT_USER_KEY`) phải lập tức abort `AbortController`, gọi `URL.revokeObjectURL`, xóa `blobUrl` khỏi state và remount/dừng `<audio>`/`<video>`.
- `fetchClassMaterialBlobUrl` giữ kiểm `isPreviewableContentType` trước khi tạo `blob:` URL; với `kind === "file"` previewable (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`), trang xem tập trung tự động tải blob (không áp ngưỡng click gate `10 MiB` của thumbnail danh sách).
- Với `kind === "media"`, stream trực tiếp từ `classMaterialFileUrl(classId, material.id)` (giữ `Range: bytes=` HTTP `206`, `preload="metadata"`, không `autoPlay`, `<video playsInline>`).

## 5. Bảo toàn `returnUrl` xuyên `/onboarding` (`ADR-03` / `K-03`)

- Bổ sung `validateSearch` đọc `returnUrl?: string` cho `apps/student/src/routes/_auth/onboarding.tsx`.
- Thêm helper thuần `resolveStudentInternalNavigation(raw, { disallowOnboarding: true })` trong `apps/student/src/lib/validate-return-url.ts` (luôn đi qua `validateReturnUrl`, chặn open-redirect, traversal và chặn tự lặp về `/onboarding`).
- Route `/_auth/classes/$classId_.materials.$materialId` khi `onboardingCompletedAt == null` chuyển hướng `<Navigate to="/onboarding" search={{ returnUrl: toStudentReturnUrl(...) }} replace />`.
- **Không** sửa `$classId.tsx` và `$classId_.sessions.$date.tsx` trong đợt này để giữ diff gọn.

## 6. Đồng bộ fail-closed ID (`K-04`)

- Cùng 1 bộ quy tắc fail-closed giữa `buildStudentClassMaterialUrl` (`apps/web/src/lib/student-portal-url.ts`) và `parseSafeClassMaterialEntityId` (`apps/student/src/components/class/class-detail-helpers.ts`), đồng bộ với `normalizeSafeVocabGroupId`:
  - `typeof raw === "string"`
  - Không chứa ký tự điều khiển / Bidi override (`/[\p{Cc}\p{Cf}]/u`)
  - `trimmed = raw.trim()` có độ dài `1..200`
  - Không chứa `\s`, không bắt đầu bằng `.`, không chứa `..`, `/`, `\`, `?`, `#`.
- Khi `classId` hoặc `materialId` không hợp lệ ở phía học viên: **không** gọi API (`enabled: false`) và hiển thị ngay `<ClassNotFound />` trong `<StudentShell>`.

## 7. Copy tiếng Việt, Quyền nút & Live Region (`apps/web`)

- **Phân quyền:** Nút **Sao chép link** (`class-material-copy-link-button`, gắn `data-material-id={item.id}`) đặt **bên ngoài** `{canWrite && (...)}` để cả `owner`, `teacher`, `admin`, `class_teacher` lẫn **`ta`** (`canWrite: false`) đều dùng được.
- **Vị trí & trạng thái:** Đặt ngay sau `<MaterialOpenActions item={item} />` và trước khối `{canWrite && (...)}`; chỉ `disabled` khi chính dòng đó đang `detach` (`detach.isPending && detach.variables === item.id`). Giữ hover riêng trên hàng ghim (`hover:bg-foreground/10 dark:hover:bg-accent/70`), touch target mobile `max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5` + `max-sm:sr-only`.
- **`MaterialItem` (`apps/web/src/components/materials/material-item.tsx`):** thêm `max-w-full` vào container `actions` chống tràn dải `640px–768px` khi hàng `media` có đủ 5 nút.
- **Feedback & Copy chính xác (`COPY_FEEDBACK_DURATION_MS = 2000`):**
  - `toast.success`: `` `Đã sao chép link "${item.title}".` ``
  - `aria-live="polite"` (`class-material-copy-live-status`): `` `Đã sao chép link tài liệu ${item.title}.` ``
  - `toast.error`: `"Không thể tạo link cho tài liệu này."` (URL `null`) / `"Trình duyệt không cho phép sao chép tự động."` (lỗi/thiếu Clipboard API).
  - Re-click đúng dòng đang `"Đã sao chép"`: reset `copyLiveStatus("")` ngay, sau đó hẹn `liveAnnounceTimerRef.current = window.setTimeout(..., 0)` (có guard `mountedRef.current && seq === copySeqRef.current`) để set lại chuỗi thông báo mới. Dọn **cả** `copyResetTimerRef` lẫn `liveAnnounceTimerRef` khi unmount, đổi lớp hoặc `clearCopyFeedback()`.
  - Clear feedback khi gỡ tài liệu đang copied (`detach.onSuccess` gọi `clearIfMatches(classId, materialId)` + `useEffect` khi item biến mất khỏi `items`).
- **Pitfall `role="status"`:** Live region `<span data-testid="class-material-copy-live-status" className="sr-only" aria-live="polite">` **TUYỆT ĐỐI KHÔNG** gắn `role="status"` hay dùng `<output>` để không làm gãy `screen.getByRole("status")` tại `apps/web/src/components/class-detail/class-shared-materials-tab.test.tsx:213`.

## 8. Chống trùng `data-testid` (Playwright strict-mode safety)

- Trên biến thể PDF/Ảnh, khi đang ở trạng thái lỗi preview (`student-shared-material-preview-error`), nút tải xuống dự phòng bên trong thẻ lỗi gắn **`data-testid="student-shared-material-preview-error-download-link"`** (không lặp `student-shared-material-download-link` vốn đã gắn ở Header).
- Trên biến thể Liên kết ngoài không an toàn (`student-shared-material-unsafe-link`), nút quay lại phụ bên trong thẻ cảnh báo gắn **`data-testid="student-shared-material-unsafe-back-link"`** (không lặp `student-shared-material-back-link` vốn đã gắn ở thanh quay lại đầu trang).
- Các `data-testid` còn lại giữ nguyên theo bảng `ux-spec.md §8`.

## 9. TypeScript strict với TanStack Router navigation động

- Trong `apps/student/src/routes/_auth/onboarding.tsx`, khi truyền kết quả từ `resolveStudentInternalNavigation` vào `<Navigate>` / `navigate(...)`, sử dụng kiểu điều hướng hợp lệ của TanStack Router — **không dùng `as any`**, đảm bảo `pnpm check-types` xanh tuyệt đối.

## 10. Phạm vi giữ nguyên (0 chỉnh sửa)

- `packages/db/*` (0 migration)
- `apps/server/*` (0 endpoint mới)
- `apps/lms/src/worker.ts`, `apps/lms/src/routes-matcher.ts`, `apps/lms/src/security-headers.ts`, `apps/lms/src/legacy-redirect.ts` (chỉ bổ sung unit test ở `worker.test.ts` / `login.test.tsx` hoặc `packages/auth/src/role.test.ts`)
- `apps/student/src/worker.ts`
- `apps/student/src/components/class/class-materials-tab.tsx`
- `apps/student/src/components/layout/student-nav.tsx` (chỉ bổ sung unit test ở `student-nav.test.ts`)
- `apps/student/src/routes/_auth/classes/$classId.tsx`, `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx`
