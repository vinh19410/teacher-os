---
title: "QA Gate Report (Đợt 3 — Tái kiểm định độc lập) — Copy & Deep-link Tài liệu chung của lớp học"
date: "2026-12-22"
reviewer: "Trang (Test Architect)"
worktree: "/data/projects/teacher-os-feat-class-material-deep-link"
branch: "feat/class-material-deep-link"
commit: "706abfde04e9028211c7da589cc9a438e4497946"
base_commit: "f2329558"
gate_decision: "PASS"
p0_count: 0
p1_count: 0
p2_count: 1
---

# QA Gate Report (Đợt 3 — Tái kiểm định độc lập) — Copy & Deep-link Tài liệu chung của lớp học

- **Worktree:** `/data/projects/teacher-os-feat-class-material-deep-link`
- **Nhánh:** `feat/class-material-deep-link`
- **Commit kiểm định:** `706abfde04e9028211c7da589cc9a438e4497946` (`706abfde`, trên nền `a7db4ff2`, tổng **2 commit** so với merge-base `f2329558`, **30 file thay đổi** tổng; `706abfde` chỉ chạm **5 file**, **0 DB migration**, **0 sửa `apps/server/*`**, **0 sửa `apps/web/*`, `apps/lms/*`, `packages/auth/*`** ở `706abfde`)
- **Ngày kiểm định:** `2026-12-22`
- **Người kiểm định:** `Trang (Test Architect)`
- **Tài liệu đối chiếu:** [reconciled-decisions.md](./reconciled-decisions.md), [po-spec.md](./po-spec.md), [tech-spec.md](./tech-spec.md), [ux-spec.md](./ux-spec.md), `AGENTS.md`, `DESIGN.md`, `REVIEW.md`

---

## 1. Quyết định Quality Gate & Khuyến nghị điều phối

> **Quyết định Gate cuối cùng: `PASS`** (`0 P0` · `0 P1` · `1 P2` có chủ đích theo `ADR-02`/`K-01` · `5/5` lệnh tái kiểm định `706abfde` PASS với exit code `0`, **0 warning** TanStack Router cho `.test.tsx`, `routeTree.gen.ts` nguyên vẹn)

- **Khuyến nghị điều phối:** **Sẵn sàng chuyển Đợt 4 (PR & Release) mở PR** trên nhánh `feat/class-material-deep-link` @ `706abfde`. Lưu ý kèm ảnh chụp/POT UI cho các viewport theo yêu cầu của `REVIEW.md` & `AGENTS.md` nếu quy trình PR yêu cầu.
- **Tóm tắt so với đợt kiểm định `a7db4ff2` (`CONCERNS`, `0 P0 · 1 P1 · 4 P2`):** Toàn bộ **4 findings** cần xử lý (`P1-01`, `P2-01`, `P2-03`, `P2-04`) đã được khắc phục sạch sẽ trong `706abfde` và xác minh độc lập bằng mã nguồn + bộ kiểm tra tự động; không phát sinh hồi quy bảo mật, **0 DB migration**, **0 sửa `apps/server/*`**, **0 file tạm**. Chỉ còn `P2-02` được giữ nguyên có chủ đích theo `ADR-02`/`K-01` (không chặn Gate).

---

## 2. Bảng tái kiểm định & Tổng hợp Findings (`P0` / `P1` / `P2`)

### 2.1. Tái kiểm định trên commit `706abfde`

| Mã | Mức độ ban đầu | Trạng thái trên `706abfde` | Bằng chứng mã nguồn & kiểm thử đã xác minh |
| --- | --- | --- | --- |
| *(không có)* | **P0** | **PASS (0 P0)** | Không phát hiện lỗi `P0` hay hồi quy bảo mật; 0 DB migration (`packages/db/*`), 0 sửa `apps/server/*`, 0 PII/secret/teacher-only. |
| **`P1-01`** | **P1** | **ĐÃ XỬ LÝ (RESOLVED)** | `isSameOrgHydrationTransition` (`apps/student/src/components/class/student-shared-material-view.tsx:79-90`) kiểm chặt `prevOrg === null && activeOrgId !== null && Boolean(expectedOrgId) && activeOrgId === expectedOrgId`; `$classId_.materials.$materialId.tsx:171` truyền `expectedOrgId={me.student.orgId}` (type `string` bắt buộc theo `studentMeSchema`). Nhánh `statusRef.current === "ready"` (`:248-252`) chỉ giữ blob cho đúng `null -> expectedOrgId`, còn `null -> otherOrgId`, `org-a -> null`, `org-a -> org-b`, thiếu `expectedOrgId` và `storage` event cross-tab logout (`ACTIVE_STUDENT_USER_KEY` / `event.key === null`) đều fail-closed gọi `resetToIdle()` + `URL.revokeObjectURL`. `<audio>`/`<video>` chuyển sang `orgInvalidationEpoch` (`:432-448, 496`) tránh remount thừa khi hydrate cùng org nhưng vẫn remount khi đổi/xóa org hoặc logout. **4 unit test mới** trong `student-shared-material-view.test.tsx:489-660` phủ đủ các trường hợp (`student test` tăng `1079 -> 1083`, `108/108` files PASS). |
| **`P2-01`** | **P2** | **ĐÃ XỬ LÝ (RESOLVED)** | Đủ **9 CTA** trong `apps/student/src/components/class/student-shared-material-view.tsx` (`:350, 397, 624, 637, 687, 695, 714, 815, 863`) đã gắn `focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0` (6 thẻ `<a>`/`<Link>` bọc `cn(buttonVariants(...), ...)` để `tailwind-merge` ghi đè `focus-visible:ring-[3px]`, 3 `<Button>` truyền qua `className`). `student-shared-material-unsafe-back-link` (`:893-905`) đã có container `max-w-full`, class `min-w-0 max-w-full` và `<span className="truncate">Về tài liệu chung của lớp</span>`. |
| **`P2-02`** | **P2** | **CHẤP NHẬN (ACCEPTED)** | `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx:40-42` giữ gọi song song `detail` + `materials` theo đúng thiết kế `ADR-02`/`K-01` (`reconciled-decisions.md §2`) và đồng nhất `$classId.tsx` / `$classId_.sessions.$date.tsx`. Không gây race, redirect sai hay double-reauth; chỉ sinh 2 request `403` thừa (hoặc `200`/`404` bị bỏ qua trước redirect `/onboarding`). Không chặn Gate. |
| **`P2-03`** | **P2** | **ĐÃ XỬ LÝ (RESOLVED)** | `apps/student/vite.config.ts:32` đã bổ sung `routeFileIgnorePattern: "\\.test\\.tsx?$"` khớp `apps/web/vite.config.ts:163`. Đã xác minh trực tiếp qua `pnpm --filter student build`: **0 warning** TanStack Router cho `.test.tsx` (`ZERO_ROUTER_TEST_WARNINGS`) và `git diff --stat -- apps/student/src/routeTree.gen.ts` rỗng (cũng 0 warning TanStack Router trong lúc build E2E WebServer). |
| **`P2-04`** | **P2** | **ĐÃ XỬ LÝ (RESOLVED)** | `apps/e2e/specs/class-material-deep-link.spec.ts` đã mở rộng `assertResponsiveLightAndDark` đo **Dark mode trên đủ 4 viewport** (`1440×900`, `768×1024`, `375×812`, `320×812`, có `try/finally` khôi phục light + `1440×900`) cho cả trang GV & trang PDF học viên, và bổ sung kịch bản **Office `DOCX`** (`student-shared-material-office-card`, `student-shared-material-filename`, 1 CTA `Tải xuống tài liệu`, `docxFileRequests === []` 0 request `/file` xem trước, tải xuống khớp byte `DOCX_SAMPLE`). Spec E2E lẻ chạy trực tiếp PASS (`1 passed`). *(Vai trò `TA` và multi-org `Org A -> Org B` tiếp tục phủ qua unit/component test — ghi nhận minh bạch tại Mục 6.)* |

### 2.2. Số lượng Findings còn mở trên `706abfde`

- **`P0`: `0`**
- **`P1`: `0`**
- **`P2`: `1`** (`P2-02` — chấp nhận có chủ đích theo `ADR-02`/`K-01`)

---

## 3. Truy vết yêu cầu (Requirements Traceability)

### 3.1. Acceptance Criteria (`AC-1`..`AC-19`)

| Mã AC | Yêu cầu tóm tắt | Bằng chứng mã nguồn (`file:dòng`) | Bằng chứng kiểm thử | Kết luận |
| --- | --- | --- | --- | --- |
| `AC-1` | Nút `Sao chép link` hiện cho cả GV & `ta` trên đủ 4 nhóm tài liệu | `class-shared-materials-tab.tsx:508-551` (nút đặt ngoài `{canWrite && (...)}`) | `class-shared-materials-tab.test.tsx:1381-1445` (4 kind, `role: "ta"` & `"teacher"`) | **PASS** |
| `AC-2` | `buildStudentClassMaterialUrl` dựng URL canonical, kể cả `kind: "link"`, fail-closed trả `null` | `student-portal-url.ts:71-187` (`normalizeSafeClassMaterialEntityId`, `buildStudentClassMaterialUrl`) | `student-portal-url.test.ts:249-327`; E2E `class-material-deep-link.spec.ts` (kiểm URL HTTPS link) | **PASS** |
| `AC-3` | Feedback `"Đã sao chép"` `2000ms`, toast, 1 `aria-live="polite"`, sequence chống race bấm liên tiếp | `use-class-material-copy-link.ts:5-152`; `class-shared-materials-tab.tsx:671-677` | `use-class-material-copy-link.test.ts` (6 tests); `class-shared-materials-tab.test.tsx:1395-1434`; E2E | **PASS** |
| `AC-4` | Lỗi clipboard / URL `null` xóa trạng thái cũ và toast lỗi tiếng Việt không crash | `use-class-material-copy-link.ts:88-99, 134-139` | `use-class-material-copy-link.test.ts`; `class-shared-materials-tab.test.tsx:1625-1655` | **PASS** |
| `AC-5` | Dọn feedback khi đổi lớp/unmount/detach/biến mất; disable đúng dòng detach; giữ theo `(classId, materialId)` khi ghim | `use-class-material-copy-link.ts:68-82`; `class-shared-materials-tab.tsx:261-276, 309, 477, 515` | `use-class-material-copy-link.test.ts`; `class-shared-materials-tab.test.tsx:1471-1623` | **PASS** |
| `AC-6` | Chưa đăng nhập → `/login?returnUrl=...` → đăng nhập Email / Google OAuth quay đúng tài liệu | `_auth/route.tsx:33-42`; `apps/lms/src/routes/login.tsx`, `index.tsx`, `post-auth-redirect.ts` | `apps/lms/src/routes/login.test.tsx`; `packages/auth/src/role.test.ts`; E2E | **PASS** |
| `AC-7` | `401 reauth()` và `onboardingCompletedAt == null` bảo toàn `returnUrl` qua `/onboarding` | `query-client.ts:154-160`; `$classId_.materials.$materialId.tsx:77-92`; `onboarding.tsx:13-65`; `validate-return-url.ts:47-80` | `validate-return-url.test.ts` (4 tests); `onboarding.test.tsx` (4 tests); E2E | **PASS** |
| `AC-8` | PDF/Ảnh tự tải & hiển thị `BlobDocumentView`, kèm thông tin lớp, `Đã ghim`, `Tải xuống`, `Về tài liệu chung của lớp` | `student-shared-material-view.tsx:79-90, 238-252, 423-427, 479-660`; `$classId_.materials.$materialId.tsx:171` | `student-shared-material-view.test.tsx` (gồm hydration `null -> expectedOrgId` lúc `ready` — `P1-01` đã sửa); E2E PDF (`Trang 1 / 2`, tải khớp byte) | **PASS** |
| `AC-9` | Trạng thái tải `role="status"`, lỗi preview có `Thử lại` + `Tải xuống`, check `isPreviewableContentType`, thu hồi `blob:` | `student-shared-material-view.tsx:113-265, 496, 668-722`; `student.ts:649` | `student-shared-material-view.test.tsx` (415 `text/html`, retry, unmount, org change, cross-tab logout) | **PASS** |
| `AC-10` | Audio/Video `<audio controls>`/`<video controls playsInline preload="metadata">` không `autoPlay`, `Mở tab mới`, `Tải xuống` | `student-shared-material-view.tsx:432-448, 496, 616-646, 725-780` | `student-shared-material-view.test.tsx` (audio/video, `?org=`, giữ player khi `null -> expectedOrgId`, remount khi đổi/xóa org & logout); E2E MP3 `readyState >= 1` | **PASS** |
| `AC-11` | File Office không fetch `/file`, hiển thị ghi chú và 1 CTA chính `Tải xuống tài liệu` | `student-shared-material-view.tsx:783-826` | `student-shared-material-view.test.tsx` (Office DOCX, 0 call `/file`, 1 download CTA); E2E `class-material-deep-link.spec.ts` (DOCX `student-shared-material-office-card`, 0 request `/file`, tải khớp byte) | **PASS** |
| `AC-12` | `kind === "link"` không auto-redirect; URL an toàn hiện hostname + `target="_blank" rel="noopener noreferrer"`; URL bẩn ẩn `<a>` | `student-shared-material-view.tsx:474-478, 828-908` | `student-shared-material-view.test.tsx` (`javascript:`, `data:`, `""`, 0 `window.open`); E2E HTTPS link | **PASS** |
| `AC-13` | Lớp hợp lệ + `materials` trả `200` nhưng thiếu `materialId` → `StudentSharedMaterialNotFound` (khác `ClassNotFound` và lỗi `5xx`) | `$classId_.materials.$materialId.tsx:157-163`; `student-shared-material-view.tsx:325-360` | `$classId_.materials.$materialId.test.tsx`; E2E detach PDF rồi reload | **PASS** |
| `AC-14` | Không thuộc lớp / enrollment không `active` / khác org → server `404` đồng nhất → `ClassNotFound` chống IDOR | `apps/server/src/routes/student-materials.ts:53-70, 290, 344`; `$classId_.materials.$materialId.tsx:121-130` | `$classId_.materials.$materialId.test.tsx` (cả `detail` 404 lẫn `materials` 404) | **PASS** |
| `AC-15` | Lớp `paused`/`completed` với enrollment `active` vẫn mở được tài liệu | `student-materials.ts:53-70` (không lọc `class.status`); `student-shared-material-view.tsx:530-568` | `student-shared-material-view.test.tsx` (`status: "paused"` vẫn hiển thị banner + PDF) | **PASS** |
| `AC-16` | Multi-org: đồng bộ `?org=`, self-heal `403 STUDENT_ORG_MISMATCH`, không auto-switch cross-tenant, đổi org thu hồi `blob:` | `student.ts:613-623`; `student-shared-material-view.tsx:79-90, 238-265, 432-448, 496`; `$classId_.materials.$materialId.tsx:121-130, 171` | `student-shared-material-view.test.tsx` (đủ case `null -> expectedOrgId` giữ blob/player, `null -> otherOrgId` revoke, thiếu `expectedOrgId` revoke, `expectedOrgId -> null` revoke, `org-a -> org-b` abort/revoke) | **PASS** |
| `AC-17` | Giáo viên/Admin bấm link học viên → chuyển về `/teacher` hoặc `/admin` kèm `WrongRoleNotice` | `_auth/route.tsx:43-58`; `packages/auth/src/role.ts`; `$classId_.materials.$materialId.tsx:51, 115-117` | `packages/auth/src/role.test.ts`; `apps/lms/src/routes/login.test.tsx`; `$classId_.materials.$materialId.test.tsx`; E2E | **PASS** |
| `AC-18` | ID bẩn fail-closed đồng bộ web ↔ student, không bắn API, worker chặn dotfile/`..`, chống open-redirect | `student-portal-url.ts:71-106`; `class-detail-helpers.ts:360-383`; `$classId_.materials.$materialId.tsx:36-42, 95-100`; `validate-return-url.ts:47-80` | `student-portal-url.test.ts`; `class-detail-helpers.test.ts`; `validate-return-url.test.ts`; `apps/lms/src/worker.test.ts:410` | **PASS** |
| `AC-19` | Projection chỉ đọc `StudentClassMaterialView`, giữ nguyên header bảo mật `materialFileResponse`, 0 DB migration | `packages/api/src/material-contracts.ts`; `apps/server/src/lib/material-file-response.ts`; `git diff --name-only f2329558..HEAD` (0 file `packages/db/*`, `apps/server/*`) | `student-shared-material-view.test.tsx` (0 nút ghi); E2E (0 nút ghi) | **PASS** |

*Tổng: **`19/19` AC PASS**.*

### 3.2. Edge Cases (`EC-01`..`EC-17`)

| Mã EC | Tình huống biên | Cơ chế xử lý đã kiểm chứng | Kết luận |
| --- | --- | --- | --- |
| `EC-01` | Tài liệu đã gỡ khỏi lớp hoặc bị xóa | `StudentSharedMaterialNotFound` (`student-shared-material-not-found`) + CTA `Xem tất cả tài liệu chung`; đã pass unit + E2E. | **PASS** |
| `EC-02` | Không thuộc lớp / enrollment không `active` | Backend trả `404` anti-IDOR → `<ClassNotFound />` trong `<StudentShell>`. | **PASS** |
| `EC-03` | Lớp `paused` hoặc `completed` | Server không chặn `class.status`; UI hiển thị banner `student-shared-material-paused-banner` và badge trạng thái lớp. | **PASS** |
| `EC-04` | Multi-org đứng Org A mở link Org B | Không auto-switch chéo tenant; `<ClassNotFound />` trong `<StudentShell>` (có `OrgSwitcher` + gợi ý *"thuộc tổ chức khác"*). | **PASS** |
| `EC-05` | `403 STUDENT_ORG_MISMATCH` stale / đổi org / cross-tab logout | `isSameOrgHydrationTransition` (`:79-90`) chỉ giữ blob & media player cho đúng `null -> expectedOrgId` khi `ready`; mọi transition khác (`null -> otherOrgId`, thiếu `expectedOrgId`, `expectedOrgId -> null`, `org-a -> org-b`) và `storage` event logout (`ACTIVE_STUDENT_USER_KEY` / `event.key === null`) đều abort/revoke/remount fail-closed (`P1-01` đã sửa, 4 unit test mới PASS). | **PASS** |
| `EC-06` | Giáo viên / TA / Admin bấm nhầm link học viên | Redirect về `/teacher` hoặc `/admin`, dọn cache học viên, gắn `markWrongRoleNotice("student")`; đã pass E2E + unit. | **PASS** |
| `EC-07` | ID rỗng, `> 200`, khoảng trắng, `..`, `.env`, `/\?#`, Bidi/control | Fail-closed đồng bộ ở worker (`worker.test.ts`), `buildStudentClassMaterialUrl`, và `parseSafeClassMaterialEntityId` (`enabled: false`, 0 call API). | **PASS** |
| `EC-08` | Chưa xong onboarding (`onboardingCompletedAt == null`) | Redirect `/onboarding?returnUrl=...`, `resolveStudentInternalNavigation(..., { disallowOnboarding: true })` chống lặp `/onboarding`; đã pass E2E + unit. | **PASS** |
| `EC-09` | Chưa đăng nhập mở từ Zalo/in-app browser → đăng nhập | Giữ `returnUrl` qua Email/OAuth, không auto-popup `kind === "link"`, và bảo toàn blob preview khi `/orgs` hydrate `null -> expectedOrgId` sau khi `/file` đã `ready` (`P1-01` đã sửa). | **PASS** |
| `EC-10` | Clipboard bị chặn / thiếu `navigator.clipboard.writeText` | Không crash, clear trạng thái cũ, `toast.error("Trình duyệt không cho phép sao chép tự động.")`. | **PASS** |
| `EC-11` | Đổi lớp / gỡ tài liệu đang copied / bấm liên tiếp 2 dòng | `copySeqRef`, `clearTimers()` dọn cả `copyResetTimerRef` lẫn `liveAnnounceTimerRef`, `clearIfMatches` + `useEffect` items sync. | **PASS** |
| `EC-12` | URL ngoài bẩn (`javascript:`, `data:`, `file:`) hoặc rỗng | `isSafeMaterialUrl` fail-closed: ẩn `<a>`, không in raw URL bẩn, hiện `student-shared-material-unsafe-link`. | **PASS** |
| `EC-13` | Tài liệu bị gỡ đúng lúc đang tải `/file` | `/file` trả `404` → `formatStudentMaterialError` thông báo rõ + nút `Tải xuống` + quay về lớp. | **PASS** |
| `EC-14` | `503 MATERIALS_DISABLED` / lỗi mạng / `5xx` | Phân biệt với `not-found`: thẻ `student-shared-material-error` (`role="alert"`) + `student-shared-material-retry-button` refetch cả 2 query. | **PASS** |
| `EC-15` | `401` hết phiên giữa chừng | `QueryCache.onError` và `fetchStudentMaterialBlobUrl` gọi `reauth()` bảo toàn `returnUrl`. | **PASS** |
| `EC-16` | `STUDENT_NOT_LINKED` / `EMAIL_UNVERIFIED` | `NOT_LINKED` bọc trong `<StudentShell>`, `EMAIL_UNVERIFIED` render `<StudentErrorView />` nhất quán `$classId.tsx`. | **PASS** |
| `EC-17` | PDF/Ảnh lớn (`15–25 MiB`) hoặc lỗi giải mã | Tự tải preview (không click-gate 10 MiB), luôn bấm được `Tải xuống`; `BlobDocumentView` fallback `role="alert"` khi decode lỗi. | **PASS** |

*Tổng: **`17/17` EC PASS**.*

---

## 4. Audit chi tiết độc lập

### 4.1. Security, Auth, Multi-Org & Blob Lifecycle Audit

1. **Chống IDOR & Fail-closed ID:**
   - `normalizeSafeClassMaterialEntityId` (`apps/web/src/lib/student-portal-url.ts:71-106`) và `parseSafeClassMaterialEntityId` (`apps/student/src/components/class/class-detail-helpers.ts:360-383`) đồng bộ 1:1 cùng quy tắc (`typeof raw === "string"`, `/[\p{Cc}\p{Cf}]/u`, `trim`, độ dài `1..200`, cấm `\s`, `.` đầu, `..`, `/`, `\`, `?`, `#`).
   - Khi `!isValidIds`, route truyền `enabled: false` vào cả `useStudentClassDetail` lẫn `useClassMaterials` (0 API call) và hiển thị `<ClassNotFound />` bên trong `<StudentShell>`.
   - Backend `apps/server/src/routes/student-materials.ts` giữ nguyên `resolveActiveClassEnrollment` trả `404` nhất quán.
2. **Kiểm toán gọi song song `useStudentMe` + `useStudentClassDetail` + `useClassMaterials`:**
   - Không gây race, redirect sai hay double-redirect trên `meQuery.isLoading`, `onboardingCompletedAt == null`, `NOT_LINKED`/`EMAIL_UNVERIFIED`, `TEACHER_ON_STUDENT_PORTAL`/`401` (có guard idempotent `reauthing`/`redirectingForWrongRole`). Giữ ghi nhận **`P2-02`** (chấp nhận theo `ADR-02`/`K-01`).
3. **Chống open-redirect & tự lặp `/onboarding`:**
   - `resolveStudentInternalNavigation` (`apps/student/src/lib/validate-return-url.ts:47-80`) luôn qua `validateReturnUrl(raw)`, kiểm origin `https://student.invalid`, chặn `/onboarding` + `/onboarding/*` khi `disallowOnboarding: true`.
4. **Chặn URL bẩn ở `kind === "link"`:**
   - Cả `extractSafeHostname` lẫn `isSafeMaterialUrl` đều fail-closed; URL `javascript:`, `data:`, `file:`, rỗng ẩn hoàn toàn thẻ `<a>`, không in raw URL bẩn, không có `window.open` hay auto-redirect.
5. **Vòng đời `blob:` URL & media (đã xác minh `706abfde`):**
   - `fetchStudentMaterialBlobUrl` kiểm `isPreviewableContentType(res.headers.get("content-type"))`, có `AbortController`, guard late-resolution, `URL.revokeObjectURL` khi unmount / đổi `classId`/`materialId` / đổi org / `storage` (`ACTIVE_STUDENT_USER_KEY` hoặc `event.key === null`).
   - `isSameOrgHydrationTransition` (`:79-90`) chỉ cho phép duy nhất `prevOrg === null && activeOrgId !== null && Boolean(expectedOrgId) && activeOrgId === expectedOrgId` đi qua không revoke (ở pha `ready`) và không tăng `orgInvalidationEpoch` (cho `<audio>`/`<video>`). Mọi transition khác (`null -> otherOrgId`, thiếu `expectedOrgId`, `org-a -> null`, `org-a -> org-b`) và `storage` event logout vẫn fail-closed ngay lập tức.
   - `<video>` gắn `playsInline`, `preload="metadata"`, không `autoPlay`.
6. **Zero PII / Secret / Teacher-only / Ranh giới phạm vi (`git diff --name-only f2329558..HEAD`):**
   - **30 file thay đổi** tổng trên nhánh so với merge-base `f2329558`; **`706abfde`** chỉ chạm **5 file** (`apps/student/src/components/class/student-shared-material-view.tsx`, `student-shared-material-view.test.tsx`, `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx`, `apps/student/vite.config.ts`, `apps/e2e/specs/class-material-deep-link.spec.ts`).
   - **0 thay đổi** ở `packages/db/*` và `apps/server/*`. **0** thay đổi ở `apps/web/*`, `apps/lms/*`, `packages/auth/*` trong `706abfde`.
   - **0** hex cứng đáng ngờ, **0** `console.log`/`debugger`, **0** PII/secret thật, **0** trường teacher-only phía học viên.

### 4.2. Design v2, Accessibility & Responsive Audit

- **Token `oklch`:** Không phát hiện hex cứng hay `bg-white`/`bg-black`/`text-white`/`text-black`.
- **Focus ring & `truncate` (đã xác minh `706abfde`):** Đủ 9 CTA trong `student-shared-material-view.tsx` (`:350, 397, 624, 637, 687, 695, 714, 815, 863`) đã đồng bộ `focus-visible:shadow-[var(--focus-ring)] focus-visible:ring-0` (các thẻ `<a>`/`<Link>` bọc `cn(buttonVariants(...), ...)` để `tailwind-merge` ghi đè `focus-visible:ring-[3px]`). `student-shared-material-unsafe-back-link` (`:893-905`) đã bọc `max-w-full`, `min-w-0 max-w-full` và `<span className="truncate">`.
- **Live region & `data-testid`:** Duy nhất 1 `aria-live="polite"` không gắn `role="status"`; đã tách riêng `student-shared-material-preview-error-download-link` khỏi `student-shared-material-download-link` và `student-shared-material-unsafe-back-link` khỏi `student-shared-material-back-link`.
- **Build & `routeTree.gen.ts`:** `apps/student/vite.config.ts:32` khai `routeFileIgnorePattern: "\\.test\\.tsx?$"` → `pnpm --filter student build` đạt **0 warning** TanStack Router cho `.test.tsx` và `routeTree.gen.ts` không thay đổi.
- **Responsive 4 viewport (`1440×900`, `768×1024`, `375×812`, `320×812`) × Light & Dark:** `scrollWidth <= innerWidth + 1` đã pass trực tiếp trên E2E cho cả `teacher-shared-materials` lẫn `student-pdf-deep-link` ở cả Light lẫn Dark (8 kiểm tra overflow/trang).

---

## 5. Kết quả kiểm chứng độc lập (chạy tuần tự 1 lệnh/lần)

### 5.1. Đợt 3b — Tái kiểm định commit `706abfde` (Node `v24.24.0`, tuần tự 5/5 lệnh)

| # | Lệnh thực tế đã chạy | Exit code | Kết quả đo được |
| --- | --- | --- | --- |
| 1 | `pnpm exec biome check .` | `0` | Checked `3194` files in `8s`; `0` errors (`194` warnings, `14` infos đều pre-existing) |
| 2 | `pnpm exec turbo run check-types --concurrency=2` | `0` | `14 successful, 14 total` (`14 cached`, `1.094s`, 0 lỗi TypeScript) |
| 3 | `pnpm --filter student test` | `0` | `108 passed (108)` test files · `1083 passed (1083)` tests (`64.38s`, +4 tests mới so với `a7db4ff2`) |
| 4 | `pnpm --filter student build` + kiểm warning + `git diff --stat -- apps/student/src/routeTree.gen.ts` | `0` | `✓ built in 5.46s`; **0 warning** TanStack Router cho `.test.tsx` (`ZERO_ROUTER_TEST_WARNINGS`); `routeTree.gen.ts` diff rỗng |
| 5 | `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/class-material-deep-link.spec.ts` | `0` | `1 passed (1.1m)` (`19.2s` test — gồm PDF, MP3, Office DOCX, HTTPS link, Login/Onboarding `returnUrl`, detach not-found, wrong-role guard, Light & Dark trên đủ 4 viewport `1440`/`768`/`375`/`320`; 0 warning TanStack Router ở WebServer build) |

*(Đã dọn sạch file tạm E2E: `local.db*`, `.mail-log.jsonl`, `test-results/`, `playwright-report/` ở root, `apps/e2e/`, `apps/server/`; xác nhận `CLEAN_TEMP`.)*

### 5.2. Đợt 3a — Kết quả trước đó trên nền `a7db4ff2` (lưu truy vết cho 3 gói không bị `706abfde` chạm)

| # | Lệnh thực tế đã chạy trên `a7db4ff2` | Exit code | Kết quả đo được |
| --- | --- | --- | --- |
| 0 | `node -v` | `0` | `v24.24.0` |
| 1 | `pnpm --filter @teacher-os/auth test` | `0` | `15 passed (15)` test files · `196 passed (196)` tests (`26.78s`) |
| 2 | `pnpm --filter lms test` | `0` | `8 passed (8)` test files · `73 passed (73)` tests (`4.04s`) |
| 3 | `CI=1 pnpm --filter web test` | `0` | `276 passed (276)` test files · `3272 passed (3272)` tests (`339.16s`) |

---

## 6. Mục chưa kiểm chứng & giới hạn phạm vi

- Không chạy lại `pnpm --filter @teacher-os/auth test`, `pnpm --filter lms test`, `CI=1 pnpm --filter web test` ở Đợt 3b vì `git show --name-only 706abfde` xác nhận không chạm 3 gói này (đã PASS trên nền `a7db4ff2`).
- Không chạy full E2E suite (tuân thủ quy tắc chống OOM VPS và `AGENTS.md`).
- Không chạy `pnpm design:compare` / chụp screenshot POT trực quan bằng mắt người cho đủ viewport Light/Dark (chỉ assert overflow tự động trong spec E2E lẻ cho cả 4 viewport Light & Dark; cần kèm screenshot/POT khi mở PR nếu quy trình yêu cầu).
- Chưa chạy live browser E2E với 2 tổ chức thật (`Org A -> Org B`) hoặc vai trò `TA` trên trình duyệt thật (đã phủ qua unit/component test và code audit).
