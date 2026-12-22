---
title: "Tech Spec: Deep-link & Sao chép liên kết tài liệu chung của lớp học"
date: "2026-12-22"
status: reconciled
branch: "feat/class-material-deep-link"
base_commit: "f2329558"
scope: "0 DB migration · 0 backend endpoint mới · Frontend Web + Student + Verification"
owner: "System Architect"
siblings:
  - "plans/261222-class-material-deep-link/po-spec.md"
  - "plans/261222-class-material-deep-link/ux-spec.md"
---

# Tech Spec: Deep-link & Sao chép liên kết tài liệu chung của lớp học

> Tài liệu thiết kế kỹ thuật (Đợt 1) cho nhánh `feat/class-material-deep-link` (nền `origin/develop @ f2329558`), đã đối chiếu và đồng bộ 100% với [po-spec.md](./po-spec.md) và [ux-spec.md](./ux-spec.md).
> Đợt 1 **chỉ ghi duy nhất file đặc tả này** — **0 sửa đổi** mã nguồn, test, config hay migration.
> Dữ liệu ví dụ trong tài liệu chỉ dùng placeholder (`teacher@example.com`, `student@example.com`, `dictionary.example.invalid`, UUID mẫu); không chứa PII hay secret thật.

---

## 1. Tổng quan & Quyết định kiến trúc (ADRs & Invariants)

### 1.1 Yêu cầu gốc & luồng nghiệp vụ end-to-end

Yêu cầu gốc của người dùng:

> "Tài liệu trong mục tài liệu chung hãy cho giáo viên có thể copy link chính xác của tài liệu gửi cho học viên, khi học viên bấm vào link thì sẽ mở được chính xác tài liệu giáo viên muốn gửi"

Luồng đầu-cuối:

```mermaid
flowchart LR
    T["Giáo viên / TA (tab Tài liệu chung)"] -->|"Bấm 'Sao chép link'"| B["buildStudentClassMaterialUrl(classId, materialId)"]
    B -->|"Clipboard URL sạch"| M["Gửi qua Zalo / Messenger / Email"]
    M -->|"Học viên bấm link"| W["LMS Worker (/student/* -> SPA shell 200)"]
    W --> G{"_auth.beforeLoad"}
    G -->|"Chưa đăng nhập"| L["/login?returnUrl=/student/classes/:classId/materials/:materialId"]
    L -->|"Đăng nhập thành công"| G
    G -->|"Sai vai trò (teacher/admin)"| R["Chuyển về /teacher hoặc /admin + notice"]
    G -->|"Học viên hợp lệ"| O{"onboardingCompletedAt != null?"}
    O -->|"Chưa hoàn tất"| OB["/onboarding?returnUrl=/student/classes/:classId/materials/:materialId"]
    OB -->|"Hoàn tất onboarding"| V["StudentSharedMaterialView"]
    O -->|"Đã hoàn tất"| V["StudentSharedMaterialView (xem / nghe / tải / mở link)"]
```

### 1.2 ADR-01 — Định dạng URL Canonical (`/student/classes/<classId>/materials/<materialId>`)

- **Bối cảnh:** Giáo viên cần gửi liên kết chính xác tới 1 tài liệu chung của lớp học cho học viên qua Zalo/Messenger/SMS/Email và đảm bảo mở đúng tài liệu qua mọi nhánh xác thực (Unified LMS `/login`, Google OAuth, standalone `apps/student/src/routes/login.tsx`, onboarding).
- **Quyết định:** Chốt **Phương án A** — đường dẫn sạch `/student/classes/<classId>/materials/<materialId>` (áp dụng đồng nhất cho cả 4 loại tài liệu, **kể cả `kind === "link"`** — không copy trần URL ngoài).

| Tiêu chí | Phương án A (CHỐT): `/student/classes/<classId>/materials/<materialId>` | Phương án B (LOẠI): `/student/classes/<classId>?tab=materials&materialId=<materialId>` |
| --- | --- | --- |
| Đồng nhất convention repo | **Cao** — khớp 1:1 với `/student/classes/<classId>/sessions/<YYYY-MM-DD>`, `/student/practice/vocabulary/<deckId>`, `/student/practice/vocabulary/groups/<groupId>` | **Lệch** — thêm query param `materialId` không tồn tại ở các deep-link khác |
| Bền vững trên Zalo / Messenger / SMS / Email | **Tốt** — không chứa `?` hoặc `&`, tránh auto-linker cắt query hoặc escape `&` thành `&amp;` | **Rủi ro** — dễ bị cắt ở dấu `&` hoặc hỏng encoding khi copy/paste qua chat app |
| Tương thích `apps/lms` + `resolvePostAuthRedirect` | **100% pathname thuần**, sống sót trọn vẹn qua `returnUrl` | Phải giữ đúng encoding query param qua nhiều vòng decode |
| Tương thích standalone `apps/student/src/routes/login.tsx` | **An toàn 100%** — `navigate({ to: internalTo })` nhận pathname thuần `/classes/<classId>/materials/<materialId>` | **Rủi ro** — dòng 48–56 truyền `to: internalTo` chứa `?tab=...&materialId=...`, dễ mis-encode hoặc rơi search param |
| Legacy subdomain redirect (`apps/lms/src/legacy-redirect.ts`) | **Tự động 301** `student.<domain>/classes/<classId>/materials/<materialId>` → `https://lms.<domain>/student/classes/<classId>/materials/<materialId>` | Tự động 301 nhưng mang theo query param dài |
| Cách ly state UI | **Cô lập hoàn toàn**, không xung đột bộ lọc `?mk=` / `?mq=` trong `ClassDetailSearchState` | Dễ đụng state filter `?mk=` / `?mq=` khi quay lại tab hoặc refresh |

- **5 lý do chốt Phương án A (đã kiểm chứng trên codebase):**
  1. Đồng nhất tuyệt đối với chuẩn deep-link hiện hữu: `/student/classes/<classId>/sessions/<YYYY-MM-DD>` (`buildStudentClassSessionUrl`, `$classId_.sessions.$date.tsx`), `/student/practice/vocabulary/<deckId>` (`buildStudentVocabDeckUrl`, `$deckId.tsx`), `/student/practice/vocabulary/groups/<groupId>` (`buildStudentVocabGroupUrl`, `groups/$groupId.tsx`).
  2. Bền vững khi dán vào Zalo / Messenger / SMS / Email vì không có `?` và `&`, triệt tiêu lỗi cắt query hay HTML-escape `&amp;`.
  3. Đi xuyên suốt toàn bộ luồng xác thực: `apps/student/src/routes/_auth/route.tsx` (`toStudentReturnUrl(location.href)`), `packages/auth/src/role.ts` (`resolvePostAuthRedirect` / `resolvePostAuthRedirectWithNotice`), `apps/lms/src/lib/post-auth-redirect.ts`, `apps/lms/src/routes/login.tsx`, `apps/lms/src/routes/index.tsx` (Google OAuth callback), và đặc biệt là standalone `apps/student/src/routes/login.tsx:48-56`.
  4. Tương thích sẵn với `apps/lms/src/legacy-redirect.ts` (redirect 301 từ `student.<domain>/classes/...` sang `https://lms.<domain>/student/classes/...`).
  5. Cô lập state hiển thị khỏi bộ lọc `?mk=` / `?mq=` của `ClassDetailSearchState` và tái dùng trực tiếp React Query cache (`["student", "class", classId]` + `["student", "class", classId, "shared-materials"]`).

### 1.3 ADR-02 — 0 DB migration & Chiến lược tải dữ liệu song song (chốt `K-01`)

- **Quyết định:** Giữ **0 DB migration** và **0 endpoint backend mới** (**Phương án 1 của `K-01`**). Route `/_auth/classes/$classId_.materials.$materialId` gọi **song song**:
  1. `useStudentMe()`
  2. `useStudentClassDetail(safeClassId ?? "", isValidIds)`
  3. `useClassMaterials(safeClassId ?? "", isValidIds)`
- **Thay đổi nhỏ backward-compatible tại `apps/student/src/lib/repos/student.ts`:**
  Mở rộng chữ ký `useStudentClassDetail(classId: string, enabled = true)` để route truyền `enabled: isValidIds` và chặn hoàn toàn request khi `classId`/`materialId` không hợp lệ (`AC-18.2` / `EC-07`).
- **Lý do chốt Phương án 1 (thay vì thêm endpoint lẻ ngay đợt này):**
  1. Cung cấp sẵn `cls.name` và `cls.status` cho Header (`student-shared-material-class-context`, `student-shared-material-class-status`) và banner lớp tạm dừng (`student-shared-material-paused-banner`) khớp 100% `po-spec.md` & `ux-spec.md`.
  2. Chia sẻ 100% React Query cache (`["student", "class", classId]` và `["student", "class", classId, "shared-materials"]`, `staleTime: 60_000`) giúp bấm **Về tài liệu chung của lớp** mở tức thì không refetch thừa.
  3. Phân tách rạch ròi 2 nhánh `404` không rò cross-tenant: `detailQuery.error (404)` hoặc `materialsQuery.error (404)` → tái sử dụng `<ClassNotFound />` trong `<StudentShell>`; `detailQuery.data` hợp lệ nhưng `!materials.some(m => m.id === safeMaterialId)` → `<StudentSharedMaterialNotFound />` (`student-shared-material-not-found`) kèm CTA **Xem tất cả tài liệu chung**.
  4. Không thay đổi backend hay phát sinh lệch release train giữa API Worker và SPA.
- **Ngưỡng mở rộng tương lai:** Chỉ bổ sung endpoint lẻ `GET /api/student/classes/:classId/materials/:materialId` khi đo đạc thực tế cho thấy có lớp vượt **> 300 tài liệu chung** hoặc payload `classDetail` ảnh hưởng rõ rệt tới thời gian cold load.

### 1.4 ADR-03 — Bảo toàn `returnUrl` xuyên qua `/onboarding` (chốt `K-03`)

- **Bối cảnh:** Hiện tại `apps/student/src/routes/_auth/onboarding.tsx` luôn điều hướng cứng về `/` (`<Navigate to="/" />` ở dòng 38 và `onCompleted={() => void navigate({ to: "/" })}` ở dòng 46), làm mất đích deep-link với học viên mới chưa hoàn tất onboarding.
- **Quyết định:**
  - Bổ sung `validateSearch` đọc `returnUrl?: string` cho route `/_auth/onboarding`.
  - Route `/_auth/classes/$classId_.materials.$materialId` truyền `search={{ returnUrl: toStudentReturnUrl(...) }}` khi `onboardingCompletedAt == null`.
  - Bổ sung helper thuần `resolveStudentInternalNavigation` tại `apps/student/src/lib/validate-return-url.ts` chạy qua `validateReturnUrl` và chặn vòng lặp về `/onboarding` (`disallowOnboarding: true`), dùng chung cho cả `<Navigate ... replace />` lẫn `onCompleted`.
  - Giữ phạm vi hẹp cho Đợt 2: **chưa sửa** `$classId.tsx` hay `$classId_.sessions.$date.tsx` (có thể tái dùng helper ở đợt sau).

### 1.5 Các bất biến kiến trúc (Invariants)

1. **Read-only tuyệt đối phía học viên:** Trang tài liệu chi tiết không render bất kỳ nút ghi/sửa/xóa/ghim/gỡ/upload nào.
2. **Fail-closed URL & Authorization:** Helper kiểm ID ở cả `apps/web` lẫn `apps/student` dùng chung 1 bộ quy tắc nghiêm ngặt (chốt `K-04`); server vẫn là chốt chặn cuối (`enrollment.status = "active"` trong `orgId`, trả `404` chống IDOR enumeration).
3. **Không auto-redirect URL ngoài:** `kind === "link"` bắt buộc qua `isSafeMaterialUrl` và chỉ mở tab mới khi học viên chủ động bấm (`target="_blank" rel="noopener noreferrer"`); không hiển thị raw URL khi URL không an toàn.
4. **Zero Blob Leak / Cross-Account Leak:** Mọi `blob:` URL phải qua kiểm tra `isPreviewableContentType` trước khi gọi `URL.createObjectURL`, và phải hủy `AbortController` + gọi `URL.revokeObjectURL` khi unmount, đổi `classId`/`materialId`, đổi org (trừ 2 transition hợp lệ khi đang `loading`: `org-stale -> null` self-heal 403 và `null -> org-real` hydrate), hoặc cross-tab logout (`ACTIVE_STUDENT_USER_KEY` / `event.key === null`).
5. **0 DB migration & tương thích wire ngược:** Không đổi schema D1 hay response contract của `apps/server`.

---

## 2. Thiết kế Routing & Edge Worker (`apps/student`, `apps/lms`)

### 2.1 Route file TanStack Router mới (`apps/student`)

- **File mới:** `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx`
- **Route ID:** `createFileRoute("/_auth/classes/$classId_/materials/$materialId")`
- **Vì sao bắt buộc dùng `$classId_` (trailing underscore)?**
  `apps/student/src/routes/_auth/classes/$classId.tsx` là route lá, không render `<Outlet />`. Ký pháp `$classId_` tách route khỏi cây nested (đúng pattern hiện hành của `$classId_.sessions.$date.tsx`) để trang tài liệu hiển thị độc lập trong `<StudentShell>`.
- **Ánh xạ trong `apps/student/src/routeTree.gen.ts`** (với `basepath: "/student"` tại `apps/student/src/main.tsx:16`):
  - `id`: `'/_auth/classes/$classId_/materials/$materialId'`
  - `path`: `'/classes/$classId/materials/$materialId'`
  - `fullPath`: `'/classes/$classId/materials/$materialId'`
  - URL trình duyệt thực tế: `/student/classes/<classId>/materials/<materialId>`
- **Quy trình regenerate `routeTree.gen.ts`:**
  Plugin `tanstackRouter({ target: "react", autoCodeSplitting: true })` trong `apps/student/vite.config.ts` tự sinh lại `apps/student/src/routeTree.gen.ts` khi chạy `pnpm --filter student build` (chạy `pnpm check:fix` nếu cần định dạng Biome). **Tuyệt đối không sửa tay `routeTree.gen.ts`.**

### 2.2 Sidebar Active Navigation (`apps/student/src/components/layout/student-nav.tsx`)

- `resolveStudentActiveKey("/student/classes/<classId>/materials/<materialId>")`:
  - Strip tiền tố `/student` → `"/classes/<classId>/materials/<materialId>"`.
  - Khớp prefix `"/classes"` trong `ACTIVE_KEY_BY_PREFIX` → trả `"classes"` (highlight mục **Lớp học**, breadcrumb hiển thị `<tổ chức> › Lớp học`).
- **Kết luận:** **0 sửa đổi** ở `student-nav.tsx`; chỉ bổ sung unit test tại `apps/student/src/components/layout/student-nav.test.ts`.

### 2.3 Kiểm chứng Cloudflare Worker (`apps/lms` & `apps/student`)

| Thành phần | Hành vi với `/student/classes/<classId>/materials/<materialId>` | Đánh giá |
| --- | --- | --- |
| `apps/lms/src/worker.ts` (nhánh 4b `/student` & `/student/*`) | `isGetOrHead && acceptsHtml` → `serveShell(request, env, "/student/", 200)` (strip `If-None-Match` và `If-Modified-Since`, chống trả 304 rỗng) | **Đạt — 0 sửa code** |
| `apps/lms/src/routes-matcher.ts` (`isDotFilePath`) | Chặn `..` (kể cả percent-encoded như `/student/classes/c-1/materials/..%2F.env`) và dotfile trước khi vào SPA shell → `404 text/plain` `no-store` | **Đạt — 0 sửa code** |
| `apps/lms/src/routes-matcher.ts` (`isStaticAssetPath`) | Lưu ý `STATIC_ASSET_EXT_REGEX` khớp đuôi tĩnh (`.png`, `.mp3`, `.js`, ...). ID thực tế trong DB (`apps/server/src/routes/materials.ts`) sinh bằng `crypto.randomUUID()`, không chứa dấu chấm mở rộng nên không bị nuốt nhầm thành static asset | **Đạt — 0 sửa code** |
| `apps/lms/src/security-headers.ts` (`buildContentSecurityPolicy`) | Với prefix `/student`, đã cấp sẵn `worker-src 'self'` (`pdfjs-dist` worker), `img-src 'self' data: blob: https:`, `media-src 'self' blob: <apiOrigin>`, `connect-src 'self' blob: <apiOrigin> https:`, `object-src 'none'`, `frame-ancestors 'none'`, `Permissions-Policy: ... microphone=(self)` | **Đạt — 0 sửa code** |
| `apps/lms/src/legacy-redirect.ts` | Request tới `student.<domain>/classes/<classId>/materials/<materialId>` trả `301` về `https://lms.<domain>/student/classes/<classId>/materials/<materialId>` | **Đạt — 0 sửa code** |
| `apps/student/src/worker.ts` (standalone) | Fallback fetch `/` (không phải `/index.html`, tránh 307) và áp CSP tương đương có `worker-src 'self'` + `blob:` | **Đạt — 0 sửa code** |

> Chỉ bổ sung test tại `apps/lms/src/worker.test.ts` (và tùy chọn `apps/lms/src/legacy-redirect.test.ts`); không sửa runtime code Worker.

---

## 3. URL Builder & Clipboard Controller phía Web (`apps/web`)

### 3.1 Quy tắc fail-closed ID đồng bộ (`K-04`) & `buildStudentClassMaterialUrl`

Để khớp 100% yêu cầu `AC-18` / `EC-07` giữa `apps/web` và `apps/student`, hai phía cùng áp dụng **chính xác 1 bộ quy tắc fail-closed** (đồng bộ với `normalizeSafeVocabGroupId` đã có sẵn tại `apps/web/src/lib/student-portal-url.ts`):

- Từ chối khi `typeof raw !== "string"`
- Từ chối ký tự điều khiển & Bidi override: `/[\p{Cc}\p{Cf}]/u`
- `trimmed = raw.trim()`
- Từ chối khi: `!trimmed`, `trimmed.length > 200`, `/\s/.test(trimmed)`, `trimmed.startsWith(".")`, `trimmed.includes("..")`, `trimmed.includes("/")`, `trimmed.includes("\\")`, `trimmed.includes("?")`, `trimmed.includes("#")`.

Trên `apps/web/src/lib/student-portal-url.ts`:

```ts
const CLASS_MATERIAL_ENTITY_ID_MAX_LEN = 200;

function normalizeSafeClassMaterialEntityId(raw: unknown): string | null {
	if (typeof raw !== "string" || HAS_CONTROL_OR_BIDI_RE.test(raw)) {
		return null;
	}
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.length > CLASS_MATERIAL_ENTITY_ID_MAX_LEN ||
		/\s/.test(trimmed) ||
		trimmed.startsWith(".") ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\") ||
		trimmed.includes("?") ||
		trimmed.includes("#")
	) {
		return null;
	}
	return trimmed;
}

/**
 * Tạo deep-link mở chi tiết một tài liệu chung của lớp phía học viên
 * (`/student/classes/<classId>/materials/<materialId>`). Áp dụng cùng quy tắc
 * fail-closed với `parseSafeClassMaterialEntityId` phía cổng học viên (`AC-18`).
 */
export function buildStudentClassMaterialUrl(
	classId: string,
	materialId: string,
	rawOrigin?: string,
): string | null {
	const safeClassId = normalizeSafeClassMaterialEntityId(classId);
	if (!safeClassId) {
		return null;
	}
	const safeMaterialId = normalizeSafeClassMaterialEntityId(materialId);
	if (!safeMaterialId) {
		return null;
	}
	const origin = resolveStudentPortalOrigin(rawOrigin);
	return `${origin}/student/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}`;
}
```

> Lưu ý: `normalizeSafeClassMaterialEntityId` là superset chặt hơn `normalizeSafePathSegment` (chặn thêm khoảng trắng nội bộ, `?`, `#`, Bidi `U+202E`, độ dài `> 200`). Có thể tái dùng trực tiếp logic chung với `normalizeSafeVocabGroupId` (hoặc export alias) để không lặp code trong cùng file `student-portal-url.ts`. `resolveStudentPortalOrigin` vẫn fallback về `DEFAULT_STUDENT_PORTAL_ORIGIN` (`"https://lms.msmy.io.vn"`) khi origin không an toàn.

Trên `apps/student/src/components/class/class-detail-helpers.ts`, bổ sung hàm thuần đồng bộ:

```ts
const CLASS_MATERIAL_ENTITY_ID_MAX_LEN = 200;

/** Kiểm tra và chuẩn hóa `classId` / `materialId` cho route tài liệu chung (fail-closed, khớp `apps/web`). */
export function parseSafeClassMaterialEntityId(raw: unknown): string | null {
	if (typeof raw !== "string" || /[\p{Cc}\p{Cf}]/u.test(raw)) {
		return null;
	}
	const trimmed = raw.trim();
	if (
		!trimmed ||
		trimmed.length > CLASS_MATERIAL_ENTITY_ID_MAX_LEN ||
		/\s/.test(trimmed) ||
		trimmed.startsWith(".") ||
		trimmed.includes("..") ||
		trimmed.includes("/") ||
		trimmed.includes("\\") ||
		trimmed.includes("?") ||
		trimmed.includes("#")
	) {
		return null;
	}
	return trimmed;
}
```

Khi route nhận `safeClassId === null || safeMaterialId === null`, **không gọi** `useStudentClassDetail` / `useClassMaterials` (`enabled: false`) và render ngay `<ClassNotFound />` bên trong `<StudentShell>`.

### 3.2 Hook `useClassMaterialCopyLink`

- **File mới:** `apps/web/src/components/class-detail/use-class-material-copy-link.ts`
- Mirror kiến trúc của `apps/web/src/components/vocab/use-vocab-copy-link.ts` và logic reset khi đổi lớp của `apps/web/src/components/class-detail/class-sessions-section.tsx`.

```ts
export const COPY_FEEDBACK_DURATION_MS = 2000;

export interface ClassMaterialCopyTarget {
	classId: string;
	materialId: string;
}

export interface ClassMaterialCopyLinkController {
	copiedTarget: ClassMaterialCopyTarget | null;
	copyLiveStatus: string;
	clearCopyFeedback: () => void;
	clearIfMatches: (classId: string, materialId: string) => void;
	copyMaterialLink: (material: { id: string; title: string }) => Promise<void>;
}
```

Quy tắc vòng đời & chống race condition bắt buộc:

- **Refs:** `copiedTargetRef`, `copyResetTimerRef`, `liveAnnounceTimerRef`, `copySeqRef`, `mountedRef`, `prevClassIdRef`.
- **Đổi `classId`:** `useEffect` kiểm `prevClassIdRef.current !== classId` → cập nhật ref và gọi `clearCopyFeedback()` (tăng `copySeqRef`, `window.clearTimeout` cho **cả** `copyResetTimerRef` và `liveAnnounceTimerRef`, reset `copiedTargetRef`, `copiedTarget`, `copyLiveStatus`).
- **Unmount:** đặt `mountedRef.current = false` và xóa cả 2 timer đang chạy.
- **Bấm liên tiếp A rồi B khi promise A chưa resolve:** mỗi lần bấm tăng `copySeqRef.current`; callback nào có `seq !== copySeqRef.current` hoặc `!mountedRef.current` lập tức bỏ qua.
- **URL không hợp lệ (`buildStudentClassMaterialUrl === null`):** gọi `clearCopyFeedback()` + `toast.error("Không thể tạo link cho tài liệu này.")`.
- **Thiếu `navigator.clipboard.writeText` hoặc promise reject (mất quyền clipboard / HTTP không bảo mật):** gọi `clearCopyFeedback()` + `toast.error("Trình duyệt không cho phép sao chép tự động.")`.
- **Thành công (khớp `ux-spec.md §2.3–2.4 & §7`):**
  1. Xóa cả `copyResetTimerRef` và `liveAnnounceTimerRef` cũ (nếu có).
  2. Ghi nhận `const wasSameTarget = copiedTargetRef.current?.classId === targetClassId && copiedTargetRef.current?.materialId === material.id;`.
  3. Set `copiedTargetRef.current` & `copiedTarget` = `{ classId: targetClassId, materialId: material.id }`.
  4. Cập nhật `copyLiveStatus` = `` `Đã sao chép link tài liệu ${material.title}.` ``:
     - Nếu `wasSameTarget` (người dùng bấm lại đúng dòng đang hiện `"Đã sao chép"`): set `copyLiveStatus("")` ngay, sau đó hẹn `liveAnnounceTimerRef.current = window.setTimeout(..., 0)` (guard `mountedRef.current && seq === copySeqRef.current`) để set lại chuỗi thông báo mới — giúp screen reader đọc lại xác nhận sao chép lần 2.
     - Nếu khác dòng hoặc đang rỗng: set `copyLiveStatus` trực tiếp.
  5. `toast.success(\`Đã sao chép link "${material.title}".\`)`.
  6. `copyResetTimerRef.current = window.setTimeout(..., COPY_FEEDBACK_DURATION_MS)` (`2000ms`, guard `mountedRef.current && seq === copySeqRef.current`) để reset `copiedTargetRef`, `copiedTarget` và `copyLiveStatus` về rỗng.

### 3.3 Tích hợp vào `apps/web/src/components/class-detail/class-shared-materials-tab.tsx` & `material-item.tsx`

- **Chống tràn `MaterialItem` dải `640px–768px` (`apps/web/src/components/materials/material-item.tsx`):** thêm `max-w-full` vào container `actions` khi hàng `media` có đủ 5 nút (`Phát`, `Tải xuống`, `Sao chép link`, `Ghim`/`Bỏ ghim`, `Gỡ`), theo đúng `ux-spec.md §9.1 #2`.
- **Tích hợp `ClassSharedMaterialsTab`:**
  - Khởi tạo `const copyLink = useClassMaterialCopyLink(classId);`.
  - **Clear feedback khi gỡ tài liệu đang copied (2 lớp bảo vệ):**
    1. Trong `detach.onSuccess`: nhận `(_data, materialId)` và gọi `copyLink.clearIfMatches(classId, materialId)`.
    2. Trong `useEffect` đồng bộ theo `items`: khi `itemsQuery.isSuccess && copyLink.copiedTarget?.classId === classId && !items.some((m) => m.id === copyLink.copiedTarget?.materialId)` → gọi `copyLink.clearCopyFeedback()` (bao phủ trường hợp tài liệu bị gỡ ở tab khác hoặc biến mất sau refetch).
  - **Phân quyền hiển thị:** Đặt nút **Sao chép link** **bên ngoài** khối `{canWrite && (...)}` để **mọi vai trò xem được tab Tài liệu chung** (`owner`, `teacher`, `admin`, `class_teacher`, và **`ta`**) đều dùng được.
  - **Điều kiện render & hợp đồng `data-testid` (khớp `ux-spec.md §2.2 & §8`):**
    - Chỉ render nút khi `buildStudentClassMaterialUrl(classId, item.id) !== null`.
    - Đặt trong slot `actions`, ngay sau `<MaterialOpenActions item={item} />` và trước khối `{canWrite && (...)}`.
    - `const isThisDetachPending = detach.isPending && detach.variables === item.id;` → `disabled={isThisDetachPending}` (không vô hiệu hóa copy khi chỉ đang tải file khác hoặc ghim/bỏ ghim dòng khác).
    - Thuộc tính nút:
      - `type="button"`
      - `variant="ghost"`, `size="sm"`
      - `data-testid="class-material-copy-link-button"`
      - `data-material-id={item.id}`
      - `className={cn("max-sm:min-h-11 max-sm:min-w-11 max-sm:px-2.5", item.pinned && "hover:bg-foreground/10 dark:hover:bg-accent/70")}`
      - `title={isCopied ? "Đã sao chép link" : "Sao chép link gửi học viên"}`
      - `aria-label={isCopied ? \`Đã sao chép link ${item.title}\` : \`Sao chép link ${item.title}\`}`
      - Icon: `isCopied ? <Check aria-hidden="true" className="text-success" /> : <Link2 aria-hidden="true" />`
      - Nhãn: `<span className="max-sm:sr-only">{isCopied ? "Đã sao chép" : "Sao chép link"}</span>`
      - *(Ghi chú WCAG 2.5.3 Label-in-Name: chuỗi nhìn thấy `"Sao chép link"` / `"Đã sao chép"` luôn là tiền tố chính xác của `aria-label`.)*
- **Live region (PITFALL quan trọng):**
  Đặt đúng 1 phần tử ở cuối `<Section>` (bên ngoài `<ul>`):

  ```tsx
  <span
  	data-testid="class-material-copy-live-status"
  	className="sr-only"
  	aria-live="polite"
  >
  	{copyLink.copyLiveStatus}
  </span>
  ```

  > [!WARNING]
  > **TUYỆT ĐỐI KHÔNG gắn `role="status"` hay dùng `<output>`** cho live region này. Test hiện có `apps/web/src/components/class-detail/class-shared-materials-tab.test.tsx:213` gọi `screen.getByRole("status")` để khẳng định trạng thái `"Đang tải tài liệu…"`. Cách dùng `<span aria-live="polite">` tuân đúng precedent của `ClassSessionsSection:1006` và `VocabDeckList:2148`.

---

## 4. API & DB Boundary (`packages/db`, `apps/server`, `apps/student`)

### 4.1 Xác nhận 0 DB migration

Bảng `class_material` (`packages/db/src/schema/material.ts:180-209`) đã có đầy đủ cấu trúc:
- Khóa chính tổng hợp `class_material_pk (class_id, material_id)`.
- Indexes: `class_material_material_idx (material_id)`, `class_material_org_idx (org_id)`, unique partial index `class_material_class_pinned_uq (class_id) WHERE pinned_at IS NOT NULL`.
- Ràng buộc khóa ngoại: `class_id -> class.id ON DELETE CASCADE`, `material_id -> material.id ON DELETE NO ACTION`.

Không cần thêm bảng, cột, index hay migration nào.

### 4.2 Tái dùng API hiện có & chia sẻ React Query cache (chốt `K-01`)

| Endpoint / Hook | Vị trí | Bảo vệ & Projection |
| --- | --- | --- |
| `GET /api/student/classes/:classId` (`useStudentClassDetail(safeClassId ?? "", isValidIds)`) | `apps/server/src/routes/student.ts` / `apps/student/src/lib/repos/student.ts` | `createStudentGuard` + active enrollment trong `orgId` (`404` chống IDOR). Trả `cls.name`, `cls.status` (hiển thị ngữ cảnh lớp & banner `paused`, hoạt động cả khi `paused`/`completed`). Cache key `["student", "class", classId]`, `staleTime: 60_000`. |
| `GET /api/student/classes/:classId/materials` (`useClassMaterials(safeClassId ?? "", isValidIds)`) | `apps/server/src/routes/student-materials.ts` | `createStudentGuard` + `resolveActiveClassEnrollment` (`enrollment.status = "active"` trong `orgId`, hoạt động cả khi lớp `paused`/`completed`, trả `404` chống IDOR). Trả `StudentClassMaterialView[]` (10 trường, 0 cột teacher-only: không có `objectKey`, `createdBy`, `folderId`, `usageCount`, `classUsageCount`, `pinnedAt`). Cache key `["student", "class", classId, "shared-materials"]`, `staleTime: 60_000`. |
| `GET /api/student/classes/:classId/materials/:materialId/file` | `apps/server/src/routes/student-materials.ts` | `createStudentGuard` (header `x-student-org-id` cho `fetch` blob, query `?org=` chỉ trên `GET`/`HEAD` cho `<audio>`/`<video>`/`<a>`), kiểm `getMaterialsStore?.()` (`503 MATERIALS_DISABLED`), kiểm `resolveActiveClassEnrollment` + `class_material` + `material` + `objectKey !== null` (`404`). |

Header bảo mật từ `materialFileResponse` (`apps/server/src/lib/material-file-response.ts`):
- Chung: `Cache-Control: private, no-store`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Referrer-Policy: no-referrer`, `Accept-Ranges: bytes` (hỗ trợ `206 Partial Content` cho `<audio>`/`<video>` trên Safari iOS).
- `kind === "file"` (hoặc `?download=1`): `Content-Disposition: attachment` + `STRICT_CSP` (`default-src 'none'; frame-ancestors 'none'; sandbox`).
- `kind === "media"` (inline): `Content-Disposition: inline` + `INLINE_MEDIA_CSP` (không `allow-scripts`).

Đánh giá hiệu năng cho lớp nhiều tài liệu:
- Mỗi `StudentClassMaterialView` ~200 B JSON (~3–4 KB gzip cho 100 tài liệu), D1 quét 1 lần theo PK prefix `class_id`.
- Gọi song song `useStudentClassDetail` + `useClassMaterials` giúp quay về tab **Tài liệu chung của lớp** mở ngay từ cache (0 loading chớp). Chỉ cân nhắc thêm endpoint lẻ `GET /api/student/classes/:classId/materials/:materialId` khi có bằng chứng đo đạc lớp vượt **> 300 tài liệu chung** hoặc payload `classDetail` ảnh hưởng rõ rệt tới cold load.

### 4.3 Ma trận xử lý mã lỗi HTTP

| Trạng thái / Mã lỗi | Nguồn phát sinh | Hành vi runtime | UX hiển thị (`ux-spec.md §3.3 & §8`) |
| --- | --- | --- | --- |
| `401 Unauthorized` | `classDetail`, `materials` hoặc `/file` | `QueryCache.onError` / `fetchClassMaterialBlobUrl` gọi `reauth()` → clear user/org/cache → `/login?returnUrl=%2Fstudent%2Fclasses%2F<classId>%2Fmaterials%2F<materialId>` | Chuyển sang trang đăng nhập và quay lại đúng tài liệu sau khi đăng nhập |
| `403 TEACHER_ON_STUDENT_PORTAL` | `_auth/route.tsx`, `meQuery`, `classDetail`, `materials`, `/file` | `redirectToLoginForWrongRole()` → `/` (chuyển về `/teacher` + `markWrongRoleNotice("student")`) | `<Loader />` trong khi điều hướng |
| `403 EMAIL_UNVERIFIED` / `NOT_LINKED` / `AMBIGUOUS` | `meQuery` | Giữ đúng pattern của `$classId.tsx` & `$classId_.sessions.$date.tsx` | `<StudentErrorView />` (`NOT_LINKED` bọc trong `<StudentShell>`) |
| `403 STUDENT_ORG_MISMATCH` (stale `active_student_org_id`) | `meQuery` / `classDetail` / `materials` | `studentQueryClient` tự xóa `active_student_org_id`, invalidate `["student", "orgs"]`, retry 1 lần (`retryDelay: 0`) | Giữ trạng thái loading, không nháy lỗi giả; nếu retry vẫn 403 → `<StudentErrorView />` / thẻ lỗi |
| `403 STUDENT_ORG_MISMATCH` (stale `active_student_org_id`) | `fetchClassMaterialBlobUrl` (`/file`) | Tự xóa `active_student_org_id` nếu khớp `sentOrgId`, invalidate `["student", "orgs"]`, retry 1 lần với `explicitOrgId = null` | Giữ `student-shared-material-preview-loading`; nếu vẫn 403 → `student-shared-material-preview-error` + `student-shared-material-preview-retry` |
| Multi-org khác tổ chức hợp lệ (`K-02`: chọn Org A, link thuộc Org B) | `detailQuery` / `materialsQuery` (`404` từ server) | **Không** auto-switch org bằng probe chéo tenant; server chống rò cross-org. Khi học viên đổi sang Org B trên `OrgSwitcher`, `invalidateQueries({ queryKey: ["student"] })` tự refetch và mở ngay tài liệu | `<ClassNotFound />` bên trong `<StudentShell>` (có `OrgSwitcher` trên sidebar và gợi ý *"thuộc tổ chức khác"*) |
| `404` nhánh 1 (lớp không tồn tại / chưa `active` / khác org / ID không hợp lệ) | `!isValidIds`, `detailQuery.error (404)` hoặc `materialsQuery.error (404)` | Không rò rỉ cross-tenant (`!isValidIds` không bắn request nào) | Tái sử dụng `<ClassNotFound />` bên trong `<StudentShell>`, CTA về Trang chủ (`/`) |
| `404` nhánh 2 (lớp hợp lệ, tài liệu bị gỡ hoặc sai ID) | `detailQuery.data` hợp lệ, `materialsQuery.data` là `200`, `!items.some(m => m.id === safeMaterialId)` | Phân biệt rõ với lỗi lớp & lỗi mạng | `<StudentSharedMaterialNotFound />` (`student-shared-material-not-found`), `<h1>` `"Không tìm thấy tài liệu"`, CTA chính **`Xem tất cả tài liệu chung`** (`student-shared-material-view-all-link` → `/classes/$classId?tab=materials`) |
| `404` / `403` / `415` / `503 MATERIALS_DISABLED` | `/file` | `useClassMaterialBlobPreview` bắt lỗi, không tạo `blob:` URL nếu sai `Content-Type` | `student-shared-material-preview-error` (`role="alert"`, dùng `formatStudentMaterialError(err)`), nút **`Thử lại`** (`student-shared-material-preview-retry`) + nút **`Tải xuống`** |
| `503` / `5xx` / lỗi mạng | `detailQuery.isError` hoặc `materialsQuery.isError` (khác 404, khác `TEACHER_ON_STUDENT_PORTAL`) | React Query không retry lỗi thường | `student-shared-material-error` (`role="alert"`), `<h1>` `"Không tải được tài liệu"`, nút chính **`Thử lại`** (`student-shared-material-retry-button`, `disabled={isFetching}`, `aria-busy={isFetching || undefined}`) + nút phụ **`Về tài liệu chung của lớp`** |

---

## 5. Student Viewer, Blob/Security Lifecycle & Auth/Onboarding Flow

### 5.1 Thiết kế `StudentSharedMaterialView` (`apps/student/src/components/class/student-shared-material-view.tsx`)

- **Trạng thái loading trong shell:** Khi `meQuery.isLoading` render `<Loader />`; sau khi có `me`, nếu `detailQuery.isLoading || materialsQuery.isLoading`, render khung `student-shared-material-loading` (`role="status"`, `"Đang tải tài liệu…"`) **bên trong `<StudentShell>`** (tránh nháy blank loader mất sidebar/org-switcher).
- **Khung gốc:** `<div data-testid="student-shared-material-view" className="min-w-0 space-y-6">`.
- **Thanh quay lại:** `<Link to="/classes/$classId" params={{ classId: cls.id }} search={{ tab: "materials" }} data-testid="student-shared-material-back-link" className={backButtonVariants({ className: "min-w-0 max-w-full" })}>` với `<BackButtonIcon />` và nhãn **`Về tài liệu chung của lớp`**.
- **Banner lớp tạm dừng:** khi `cls.status === "paused"`, hiển thị `student-shared-material-paused-banner`: `"Lớp đang tạm dừng — bạn vẫn có thể xem và tải xuống tài liệu chung của lớp."`.
- **Header card:**
  - Hàng ngữ cảnh: `student-shared-material-class-context` (`<School />` + `cls.name` + `· Tài liệu chung`), badge **`Đã ghim`** (`student-shared-material-pinned-badge`) nếu `material.pinned === true`, badge trạng thái lớp (`student-shared-material-class-status`) chỉ khi `cls.status !== "active"`.
  - Icon loại (`size-11`), `<h1>` tiêu đề (`student-shared-material-title`), metadata (`student-shared-material-meta`: loại · dung lượng hoặc loại · `extractSafeHostname`; không in raw URL nếu URL không an toàn), mô tả đầy đủ (`student-shared-material-description`).
  - Cụm nút hành động trên Header:
    - PDF / Ảnh: 1 nút **`Tải xuống`** (`student-shared-material-download-link`).
    - Audio / Video: 2 nút **`Mở tab mới`** (`student-shared-material-open-tab-link`) + **`Tải xuống`** (`student-shared-material-download-link`).
    - Office & Liên kết ngoài: **không** lặp nút trên Header (chỉ giữ 1 CTA chính duy nhất trong card nội dung).
- **Ma trận render nội dung theo `kind × mimeType` (khớp `ux-spec.md §3.2 & §8`):**

| Loại tài liệu | Kiểm tra / Tải dữ liệu | Giao diện & Hành động |
| --- | --- | --- |
| `kind === "file"` & `isPreviewableDocumentMime !== null` (`application/pdf`, `image/png`, `image/jpeg`, `image/webp`) | Tự động gọi `fetchClassMaterialBlobUrl` qua `useClassMaterialBlobPreview` (**không** đặt click gate > 10 MiB vì học viên đã chủ động mở đúng 1 tài liệu; server cap `MATERIAL_DOC_MAX_BYTES = 25 MB`). | Card `student-shared-material-document-viewer`. Đang tải: `student-shared-material-preview-loading` (`role="status"`, `"Đang tải nội dung tài liệu…"`). Sẵn sàng: `lazy(() => import("@teacher-os/ui/components/document-preview/blob-document-view").then(m => ({ default: m.BlobDocumentView })))` trong `<Suspense>` với `viewportClassName="max-h-[75dvh] min-h-[320px]"`. Lỗi: `student-shared-material-preview-error` (`role="alert"`) + `student-shared-material-preview-retry` + **`Tải xuống`**. |
| `kind === "file"` & non-previewable (`DOCX`, `PPTX`, `XLSX`) | **Không gọi** `fetchClassMaterialBlobUrl`. | Card `student-shared-material-office-card`: tên file gốc (`student-shared-material-filename`), `<Badge>` định dạng + dung lượng, ghi chú `"Định dạng này không xem trực tiếp trên trình duyệt. Hãy tải về máy để mở bằng ứng dụng phù hợp."`, CTA chính duy nhất **`Tải xuống tài liệu`** (`student-shared-material-download-link`). |
| `kind === "media"` (`MP3`, `M4A`, `MP4`) | **Không tải về `blob:`**. Stream trực tiếp từ `classMaterialFileUrl(classId, material.id)` (giữ `Range: bytes=` 206). | Card `student-shared-material-media-viewer`. Video: `<video controls preload="metadata" playsInline src={fileUrl} aria-label={material.title} data-testid="student-shared-material-video-player" className="max-h-[70dvh] w-full rounded-lg border bg-muted" />`. Audio: `<audio controls preload="metadata" src={fileUrl} aria-label={material.title} data-testid="student-shared-material-audio-player" className="w-full" />` (**không** `autoPlay`). Gắn `key={`${classId}:${material.id}:${activeOrgId ?? ""}:${sessionEpoch}`}` để dừng & unmount tức thì khi đổi org/logout. Kèm ghi chú bên dưới theo `ux-spec.md §7`. |
| `kind === "link"` | Kiểm fail-closed bằng `isSafeMaterialUrl(material.url)`. **TUYỆT ĐỐI không auto-redirect** (`window.location` / `window.open`). | **Hợp lệ:** card `student-shared-material-link-card`, nhãn `"Liên kết bên ngoài"`, hộp tên miền `student-shared-material-link-host` (`extractSafeHostname`, `break-all`), ghi chú `"Liên kết sẽ mở ở tab mới ngoài Teacher OS."`, CTA chính **`Mở liên kết`** (`student-shared-material-external-link`, `target="_blank" rel="noopener noreferrer"`, kèm `<span className="sr-only"> (tab mới): {material.title}</span>`). **Không hợp lệ / rỗng:** ẩn hoàn toàn thẻ `<a>` và không in raw URL bẩn; hiện card cảnh báo `student-shared-material-unsafe-link` (`role="alert"`, `border-warn/60 bg-warn-soft`, chữ `text-foreground`/`text-muted-foreground`), tiêu đề `"Liên kết không hợp lệ hoặc không an toàn"`, kèm nút **`Về tài liệu chung của lớp`**. |

- **`fileUrl` & `downloadUrl` reactive với org:** dùng `useSyncExternalStore(subscribeActiveStudentOrg, getActiveStudentOrgId, getActiveStudentOrgId)` để cập nhật `?org=` ngay khi đổi tổ chức.

### 5.2 Hook `useClassMaterialBlobPreview` & Vòng đời Bảo mật / Blob

Refs bắt buộc: `controllerRef`, `blobUrlRef`, `epochRef`, `mountedRef`, `prevOrgRef`.

- **Kiểm chứng Content-Type trước khi tạo blob:** `fetchClassMaterialBlobUrl` (`apps/student/src/lib/repos/student.ts`) đã kiểm `isPreviewableContentType(res.headers.get("content-type"))`, hủy body và ném `415 UNSUPPORTED_FILE_TYPE` với mọi MIME nguy hiểm (`text/html`, `image/svg+xml`, ...).
- **Guard late resolution:** khi promise `fetchClassMaterialBlobUrl` resolve mà `controller.signal.aborted || !mountedRef.current || epoch !== epochRef.current` → gọi ngay `URL.revokeObjectURL(nextUrl)` và thoát (không set state).
- **5 điều kiện cleanup bắt buộc:**
  1. **Unmount:** đặt `mountedRef.current = false`, abort `controllerRef.current`, gọi `URL.revokeObjectURL`.
  2. **Đổi `classId` hoặc `materialId`:** cleanup effect hủy fetch cũ + revoke blob cũ + reset state trước khi fetch mới (đồng thời route gắn `key={`${safeClassId}:${safeMaterialId}`}` lên `StudentSharedMaterialView`).
  3. **Đổi `activeOrgId` (`subscribeActiveStudentOrg`):**
     - Khi `status === "ready"`: mọi thay đổi `activeOrgId` (kể cả `org -> null`) đều hủy & revoke blob ngay và xóa `blobUrl` khỏi state.
     - Khi `status === "loading"`: **chỉ** abort khi `prevOrg !== null && activeOrgId !== null && prevOrg !== activeOrgId`. Cho phép hai transition hợp lệ `org-stale -> null` (403 `STUDENT_ORG_MISMATCH` self-heal) và `null -> org-real` (`useStudentTeam` hydrate) hoàn tất lượt tải — đúng pattern đã kiểm chứng ở `StudentClassMaterialPreviewButton` (`apps/student/src/components/class/student-material-preview.tsx`).
  4. **Cross-tab logout / đổi tài khoản (`window.addEventListener("storage", ...)`):** khi `event.key === null || event.key === ACTIVE_STUDENT_USER_KEY` → tăng `epochRef` và `sessionEpoch`, abort in-flight fetch, revoke blob ngay, xóa `blobUrl` khỏi state, unmount `<audio>`/`<video>` ngay kể cả khi `activeOrgId === null`.
  5. **Bấm `Thử lại` (`student-shared-material-preview-retry`):** abort controller cũ (nếu còn), tăng `epochRef`, khởi động đúng 1 lượt fetch mới sạch sẽ.

### 5.3 Kiểm chứng chuỗi Auth, `returnUrl` & Onboarding

| # | Kịch bản | Chuỗi xử lý | Kết quả |
| --- | --- | --- | --- |
| 1 | Học viên đã đăng nhập & đã onboarding | `_auth.beforeLoad` cho qua → route tải song song `useStudentMe` + `useStudentClassDetail` + `useClassMaterials` | Mở thẳng `/student/classes/<classId>/materials/<materialId>` |
| 2 | Chưa đăng nhập — Unified LMS (`/login` tại `apps/lms`) | `_auth/route.tsx` redirect `/login?returnUrl=%2Fstudent%2Fclasses%2F...` → Email/Password (`SignInForm`), Google OAuth (`GoogleOAuthButton` → `/?returnUrl=...` → `IndexRoute`), và auto-redirect trên `/login` đều gọi `redirectAfterAuth` → `resolvePostAuthRedirectWithNotice("student", returnUrl)` | Quay lại chính xác tài liệu |
| 3 | Chưa đăng nhập — Standalone `apps/student/src/routes/login.tsx` | `SignInForm` (`window.location.assign(validateReturnUrl(returnUrl))`), `GoogleOAuthButton` (`callbackURL`), và auto-redirect `useEffect` (`navigate({ to: internalTo })`) nhận pathname thuần không query | Quay lại chính xác tài liệu |
| 4 | Sai vai trò (`teacher` / `admin`) | `_auth/route.tsx` hoặc `resolvePostAuthRedirectWithNotice` chặn fail-closed | Đẩy về `/teacher` hoặc `/admin` kèm `markWrongRoleNotice("student")` |
| 5 | Hết phiên `401` khi đang mở tài liệu | `reauth()` đọc `pathname + search + hash` qua `validateReturnUrl` | Chuyển `/login?returnUrl=...` và phục hồi đúng tài liệu |
| 6 | **Chưa hoàn tất onboarding (`onboardingCompletedAt == null`)** | Route tài liệu trả `<Navigate to="/onboarding" search={{ returnUrl: toStudentReturnUrl(\`/classes/${encodeURIComponent(safeClassId)}/materials/${encodeURIComponent(safeMaterialId)}\`) }} replace />`. `onboarding.tsx` đọc `returnUrl` qua `validateSearch`, dùng `resolveStudentInternalNavigation(returnUrl, { disallowOnboarding: true })` cho cả `<Navigate ... replace />` lẫn `onCompleted` | Hoàn tất onboarding xong tự động mở lại đúng tài liệu; không thể open-redirect hay lặp về `/onboarding` |

Thiết kế helper mới tại `apps/student/src/lib/validate-return-url.ts`:

```ts
export interface StudentInternalNavigation {
	to: string;
	search?: Record<string, string>;
	hash?: string;
}

/**
 * Chuyển `returnUrl` thành đích điều hướng nội bộ an toàn cho TanStack Router
 * (đã strip tiền tố `/student` vì `basepath: "/student"`). Luôn đi qua
 * `validateReturnUrl` trước để chặn open-redirect, traversal và cross-role;
 * khi `disallowOnboarding: true`, chặn tự điều hướng lặp về `/onboarding`.
 */
export function resolveStudentInternalNavigation(
	raw: string | undefined | null,
	options?: { disallowOnboarding?: boolean },
): StudentInternalNavigation {
	const safe = validateReturnUrl(raw);
	const stripped = safe.replace(/^\/student(?=\/|\?|#|$)/, "");
	const parsed = new URL(stripped || "/", "https://student.invalid");
	const pathname = parsed.pathname || "/";
	if (
		options?.disallowOnboarding &&
		(pathname === "/onboarding" || pathname.startsWith("/onboarding/"))
	) {
		return { to: "/" };
	}
	const searchEntries = Array.from(parsed.searchParams.entries());
	const search =
		searchEntries.length > 0 ? Object.fromEntries(searchEntries) : undefined;
	const hash = parsed.hash ? parsed.hash.slice(1) : undefined;
	return { to: pathname, search, hash };
}
```

> **Giới hạn biết trước (không nằm trong phạm vi đợt này):** Nếu học viên mới đăng ký rồi bấm link xác thực trong email (`/verify-email?verified=ok`), luồng `verify-email` dùng chung hiện không mang `returnUrl` (đồng nhất với deep-link buổi học & từ vựng). Nếu học viên giữ nguyên tab đang hiện `EMAIL_UNVERIFIED` rồi bấm `"Tôi đã xác thực — Kiểm tra lại"` (`window.location.reload()`), trình duyệt giữ nguyên URL tài liệu.

---

## 6. Danh sách file dự kiến thêm/sửa cho Đợt 2 (Hải)

### 6.1 Phạm vi giữ nguyên (0 chỉnh sửa)

- `packages/db/*` (0 migration)
- `apps/server/*` (0 endpoint mới)
- `apps/lms/src/worker.ts`, `apps/lms/src/routes-matcher.ts`, `apps/lms/src/security-headers.ts`, `apps/lms/src/legacy-redirect.ts`
- `apps/student/src/worker.ts`
- `apps/student/src/components/class/class-materials-tab.tsx`
- `apps/student/src/components/layout/student-nav.tsx`
- `apps/student/src/routes/_auth/classes/$classId.tsx`, `apps/student/src/routes/_auth/classes/$classId_.sessions.$date.tsx`

### 6.2 Danh sách file cần tạo/sửa

| Workspace | Hành động | File | Vai trò |
| --- | --- | --- | --- |
| `apps/web` | Sửa | `apps/web/src/lib/student-portal-url.ts` | Thêm `normalizeSafeClassMaterialEntityId` + `buildStudentClassMaterialUrl(classId, materialId, rawOrigin?)` |
| `apps/web` | Sửa | `apps/web/src/lib/student-portal-url.test.ts` | Unit test cho `buildStudentClassMaterialUrl` (valid, trim/encode, origin bẩn fallback, ID bẩn trả `null` theo `K-04`) |
| `apps/web` | Sửa | `apps/web/src/components/materials/material-item.tsx` | Thêm `max-w-full` vào container `actions` chống tràn dải `640px–768px` khi hàng `media` có 5 nút (`ux-spec.md §9.1 #2`) |
| `apps/web` | Mới | `apps/web/src/components/class-detail/use-class-material-copy-link.ts` | Hook clipboard controller (`COPY_FEEDBACK_DURATION_MS = 2000`, `copySeqRef`, `liveAnnounceTimerRef`, `mountedRef`, `prevClassIdRef`) |
| `apps/web` | Mới | `apps/web/src/components/class-detail/use-class-material-copy-link.test.ts` | Unit test timer 2000ms, re-click cùng dòng, race click liên tiếp, unmount, đổi lớp, clipboard lỗi/thiếu API |
| `apps/web` | Sửa | `apps/web/src/components/class-detail/class-shared-materials-tab.tsx` | Nút `class-material-copy-link-button` (ngoài `{canWrite}` cho cả `ta`), hover hàng ghim, clear khi detach/biến mất, live region `<span aria-live="polite">` |
| `apps/web` | Sửa | `apps/web/src/components/class-detail/class-shared-materials-tab.test.tsx` | Test nút copy link (teacher + TA), feedback 2000ms, clear khi gỡ, fail-closed, live region không phá `getByRole("status")` |
| `apps/student` | Sửa | `apps/student/src/lib/repos/student.ts` | Thêm tham số tùy chọn `enabled = true` cho `useStudentClassDetail(classId, enabled = true)` (backward-compatible) |
| `apps/student` | Sửa | `apps/student/src/components/class/class-detail-helpers.ts` | Thêm `parseSafeClassMaterialEntityId(raw: unknown): string | null` đồng bộ 1:1 với `apps/web` (`K-04`) |
| `apps/student` | Sửa | `apps/student/src/components/class/class-detail-helpers.test.ts` | Unit test `parseSafeClassMaterialEntityId` (valid, trim, `> 200`, `\s`, Bidi/control, dot-segment, `/\?#`) |
| `apps/student` | Sửa | `apps/student/src/lib/validate-return-url.ts` | Thêm `resolveStudentInternalNavigation` (chống open-redirect & anti-loop `/onboarding`) |
| `apps/student` | Mới | `apps/student/src/lib/validate-return-url.test.ts` | Unit test `validateReturnUrl`, `toStudentReturnUrl`, `resolveStudentInternalNavigation` |
| `apps/student` | Sửa | `apps/student/src/routes/_auth/onboarding.tsx` | Thêm `validateSearch` đọc `returnUrl`, điều hướng an toàn sau onboarding |
| `apps/student` | Mới | `apps/student/src/routes/_auth/onboarding.test.tsx` | Test bảo toàn `returnUrl` qua onboarding, chặn vòng lặp `/onboarding`, chặn open-redirect |
| `apps/student` | Mới | `apps/student/src/components/class/student-shared-material-view.tsx` | `StudentSharedMaterialView`, `StudentSharedMaterialNotFound`, `useClassMaterialBlobPreview` (khớp `ux-spec.md §3 & §8`) |
| `apps/student` | Mới | `apps/student/src/components/class/student-shared-material-view.test.tsx` | Component test 4 biến thể `kind × mimeType`, blob lifecycle, 403 self-heal/hydration, cross-tab logout, `playsInline`, unsafe URL, read-only |
| `apps/student` | Mới | `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.tsx` | Route handler (fail-closed ID, `useStudentMe` + `useStudentClassDetail` + `useClassMaterials` song song, loading trong `StudentShell`, onboarding redirect kèm `returnUrl`, 2 nhánh 404, 5xx retry) |
| `apps/student` | Mới | `apps/student/src/routes/_auth/classes/$classId_.materials.$materialId.test.tsx` | Route test: ID bẩn không bắn API, loading trong `StudentShell`, onboarding redirect, `<ClassNotFound />` vs `<StudentSharedMaterialNotFound />`, `503`/`500` retry, `TEACHER_ON_STUDENT_PORTAL`, `NOT_LINKED`, `EMAIL_UNVERIFIED` |
| `apps/student` | Tự sinh | `apps/student/src/routeTree.gen.ts` | Regenerate tự động qua `pnpm --filter student build` (không sửa tay) |
| `apps/student` | Sửa | `apps/student/src/components/layout/student-nav.test.ts` | Assert `resolveStudentActiveKey("/student/classes/cls-1/materials/mat-1") === "classes"` |
| `apps/lms` | Sửa | `apps/lms/src/worker.test.ts` | Assert `/student/classes/c-1/materials/m-1` trả `200` `STUDENT_SHELL` kèm `worker-src 'self'`/`blob:` CSP; `/student/classes/c-1/materials/..%2F.env` trả `404` |
| `apps/lms` | Sửa | `apps/lms/src/routes/login.test.tsx` (hoặc `packages/auth/src/role.test.ts`) | Test `returnUrl: "/student/classes/c-1/materials/m-1"` redirect đúng cho `student` và từ chối (`deniedArea: "student"`) cho `teacher` |
| `apps/e2e` | Mới | `apps/e2e/specs/class-material-deep-link.spec.ts` | 1 spec E2E lẻ chuyên biệt (theo precedent `class-session-copy-link.spec.ts` + `class-shared-materials.spec.ts`) |

---

## 7. Test Plan & Verification Gates

### 7.1 Unit & Component Tests bắt buộc

1. **`apps/web`:**
   - `student-portal-url.test.ts`: URL hợp lệ (UUID, trim, encode), fallback origin khi `rawOrigin` bẩn, trả `null` khi `classId` hoặc `materialId` rỗng/whitespace/chứa `\s`/`> 200` ký tự/Bidi `U+202E`/control char/dot-segment/`/`/`\`/`?`/`#`.
   - `use-class-material-copy-link.test.ts`: feedback `"Đã sao chép"` tự reset sau đúng `2000ms`, re-click cùng dòng reset `copyLiveStatus` về `""` rồi set lại ở tick kế tiếp, click A rồi B nhanh khi A resolve muộn không ghi đè B, unmount giữa chừng dọn cả 2 timer, đổi `classId` xóa feedback ngay, thiếu `navigator.clipboard` hoặc `writeText` reject hiện toast lỗi và clear feedback.
   - `class-shared-materials-tab.test.tsx`: nút `class-material-copy-link-button` hiện cho cả `teacher` lẫn `ta` (gắn `data-material-id`), ẩn khi ID không hợp lệ, `toast.success('Đã sao chép link "<title>".')`, `aria-label` + `class-material-copy-live-status` cập nhật đúng mà **không** phá `screen.getByRole("status")` tại dòng `213`, disable đúng dòng đang detach (không khóa dòng khác), clear feedback khi gỡ tài liệu đang copied hoặc item biến mất sau refetch, ghim/bỏ ghim không làm nhảy trạng thái sang dòng khác.
2. **`apps/student`:**
   - `class-detail-helpers.test.ts`: `parseSafeClassMaterialEntityId` khớp 100% các case với `buildStudentClassMaterialUrl`.
   - `validate-return-url.test.ts`: giữ nguyên `/student/classes/<classId>/materials/<materialId>`, chặn `https://evil.example`, `//evil.example`, `/\evil`, `/teacher/...`, traversal `..`, control char; `disallowOnboarding: true` đưa `/onboarding` và `/onboarding?x=1` về `{ to: "/" }`.
   - `onboarding.test.tsx`: sau khi hoàn tất onboarding (hoặc khi `onboardingCompletedAt != null`), redirect về đúng tài liệu nếu `returnUrl` hợp lệ và về `/` nếu thiếu/không hợp lệ/tự trỏ `/onboarding`.
   - `student-shared-material-view.test.tsx`:
     - PDF & ảnh (`png`/`jpeg`/`webp`): tự tải blob ngay khi mount (không đòi click thêm dù > 10 MiB), render `BlobDocumentView` với `viewportClassName="max-h-[75dvh] min-h-[320px]"`, luôn có nút `Tải xuống`.
     - Office (`docx`/`pptx`/`xlsx`): không fetch `/file`, hiển thị `student-shared-material-office-card`, `student-shared-material-filename` + CTA **`Tải xuống tài liệu`**.
     - Media (`mp3`/`mp4`): render `<audio>`/`<video playsInline>` với `preload="metadata"`, không `autoPlay`, cập nhật `?org=` khi đổi org, remount/dừng khi đổi org hoặc cross-tab logout.
     - Link (`kind === "link"`): **không** auto-redirect; URL hợp lệ hiện `student-shared-material-link-card` + `student-shared-material-external-link` (`target="_blank" rel="noopener noreferrer"`); URL bẩn (`javascript:`, `data:`) ẩn `<a>`, không in raw URL bẩn và hiện `student-shared-material-unsafe-link`.
     - Blob lifecycle: `AbortController` + `URL.revokeObjectURL` khi unmount, đổi `classId`/`materialId`, đổi org khi `ready`, đổi giữa 2 org khác null khi `loading`, cross-tab logout (`ACTIVE_STUDENT_USER_KEY` hoặc `event.key === null`) kể cả khi `activeOrgId === null`.
     - 403 `STUDENT_ORG_MISMATCH`: giữ retry sống khi `org-stale -> null` và `null -> org-real` trong pha `loading`.
     - Lỗi `415`, `503`, `404`, lỗi mạng trên `/file`: hiện `student-shared-material-preview-error` + `student-shared-material-preview-retry`; không tạo blob khi `Content-Type` là `text/html`.
     - Read-only: 0 nút ghi/ghim/gỡ/upload.
   - `$classId_.materials.$materialId.test.tsx`: ID bẩn không bắn request API, loading `student-shared-material-loading` bên trong `StudentShell`, redirect `/onboarding` kèm `returnUrl`, `<ClassNotFound />` vs `<StudentSharedMaterialNotFound />` (`student-shared-material-view-all-link`), `student-shared-material-error` + `student-shared-material-retry-button`, `TEACHER_ON_STUDENT_PORTAL`, `NOT_LINKED`, `EMAIL_UNVERIFIED`, chia sẻ cache `useStudentClassDetail` + `useClassMaterials`.
   - `student-nav.test.ts`: active key `"classes"` cho `/student/classes/cls-1/materials/mat-1`.
3. **`apps/lms` / `packages/auth`:**
   - `worker.test.ts`: `/student/classes/c-1/materials/m-1` trả `200` `STUDENT_SHELL`, `worker-src 'self'`, `blob:` trong CSP; dot-segment traversal `/student/classes/c-1/materials/..%2F.env` trả `404`.
   - `login.test.tsx` (hoặc `packages/auth/src/role.test.ts`): `returnUrl: "/student/classes/c-1/materials/m-1"` redirect đúng cho `student` và từ chối (`deniedArea: "student"`) cho `teacher`.

### 7.2 Spec E2E lẻ (`apps/e2e/specs/class-material-deep-link.spec.ts`)

1. Giáo viên tạo lớp, gắn 3 tài liệu chung (PDF, MP3 hoặc ảnh, liên kết HTTPS), mở `/teacher/classes/<classId>?tab=materials`.
2. Bấm `class-material-copy-link-button` (theo `data-material-id`) trên PDF → assert `"Đã sao chép"` → đọc clipboard khớp chính xác `${LMS_ORIGIN}/student/classes/${classId}/materials/${pdfMaterialId}` → assert tự reset về `"Sao chép link"` sau `2000ms`.
3. Kiểm responsive 3 viewport (`1440×900`, `768×1024`, `375×812`) + `320px` reflow + Light/Dark trên cả trang giáo viên và trang học viên (`scrollWidth <= innerWidth + 1`).
4. Học viên chưa đăng nhập mở đúng URL đã copy → bị redirect `/login?returnUrl=%2Fstudent%2Fclasses%2F...` → đăng nhập thành công → vào thẳng `/student/classes/<classId>/materials/<pdfMaterialId>` → PDF tự render đủ trang (`pdf-page-indicator` `"Trang 1 / 2"`), tải về khớp byte gốc, 0 nút ghi/ghim/gỡ, bấm `student-shared-material-back-link` về `/student/classes/<classId>?tab=materials`.
5. Học viên mở deep-link tài liệu `kind === "link"` → không bị tự redirect ra ngoài, hiển thị đúng tên miền ở `student-shared-material-link-host` và link `target="_blank" rel="noopener noreferrer"`.
6. Học viên chưa hoàn tất onboarding mở deep-link → chuyển sang `/onboarding?returnUrl=...` → hoàn tất onboarding → tự quay về đúng tài liệu.
7. Giáo viên gỡ tài liệu khỏi lớp → học viên reload link cũ → hiển thị `student-shared-material-not-found` (`"Không tìm thấy tài liệu"`) + CTA `student-shared-material-view-all-link` (`"Xem tất cả tài liệu chung"`).
8. Giáo viên (session role `teacher`) mở thẳng link tài liệu học viên → bị chặn và chuyển về `/teacher` kèm thông báo sai vai trò.

### 7.3 Bộ lệnh Verification Gates cho Đợt 2 (KHÔNG chạy full E2E local)

Theo `AGENTS.md`, **không chạy full E2E ở local** khi phát triển tính năng; chỉ chạy bộ gate chất lượng + 1 spec E2E lẻ liên quan (+ `pnpm design:compare` theo `REVIEW.md` vì có thay đổi UI):

```bash
pnpm --filter student build
pnpm check
pnpm check-types
pnpm --filter web test
pnpm --filter student test
pnpm --filter lms test
pnpm --filter @teacher-os/auth test
E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 \
  pnpm --filter e2e e2e specs/class-material-deep-link.spec.ts
```

*(Nếu `pnpm check` báo lỗi format/lint, chạy `pnpm check:fix` rồi kiểm tra lại.)*

### 7.4 Pitfalls & Rủi ro cần tránh cho Đợt 2

1. **Quên dấu `_` ở `$classId_.materials.$materialId.tsx`:** route sẽ không render nội dung vì `$classId.tsx` không có `<Outlet />`.
2. **Gắn `role="status"` vào live region copy ở `ClassSharedMaterialsTab`:** sẽ làm gãy `screen.getByRole("status")` tại `class-shared-materials-tab.test.tsx:213`.
3. **Abort blob fetch khi `activeOrgId` đổi `org-stale -> null` hoặc `null -> org-real` trong pha `loading`:** làm hỏng cơ chế self-heal 403 `STUDENT_ORG_MISMATCH` và race hydrate `useStudentTeam`.
4. **Quên lắng nghe `storage` event cho `ACTIVE_STUDENT_USER_KEY` / `event.key === null`:** để lộ blob URL hoặc media đang phát khi tab khác đăng xuất ở trạng thái `activeOrgId === null`.
5. **Quên chặn `returnUrl` trỏ về `/onboarding` trong `onboarding.tsx`:** gây vòng lặp chuyển hướng vô tận.
6. **Quên chạy `pnpm --filter student build`:** `apps/student/src/routeTree.gen.ts` không được regenerate khi thêm route file mới.
7. **Tự động redirect trình duyệt với `kind === "link"`:** tạo lỗ hổng open-redirect / phishing trampoline và bị popup blocker của trình duyệt / Zalo in-app browser chặn.
8. **Quên dọn `liveAnnounceTimerRef` khi unmount / đổi lớp:** gây `setState` sau unmount hoặc đọc nhầm thông báo của tài liệu/lớp cũ khi người dùng bấm lại dòng đang ở trạng thái `"Đã sao chép"`.

---

## 8. Bảng chốt Reconciliation với PO (`po-spec.md`) & UX (`ux-spec.md`)

| Mã đối chiếu | Quyết định chốt trong `tech-spec.md` | Trạng thái đồng bộ |
| --- | --- | --- |
| `K-01` (Tải dữ liệu trang học viên) | Chốt **Phương án 1** (0 endpoint backend mới, 0 DB migration): gọi song song `useStudentMe()` + `useStudentClassDetail(safeClassId ?? "", isValidIds)` + `useClassMaterials(safeClassId ?? "", isValidIds)`. Thêm tham số tùy chọn `enabled = true` cho `useStudentClassDetail`. | ✅ Khớp `po-spec.md` & `ux-spec.md §3.3, §9.1 #4` |
| `K-02` (Học viên đa tổ chức cross-org) | Chốt baseline nhất quán với `/classes/$classId` & `/classes/$classId/sessions/$date`: không auto-switch org chéo tenant; `404` render `<ClassNotFound />` trong `<StudentShell>` (có `OrgSwitcher` + gợi ý đổi tổ chức), tự refetch khi chuyển org. | ✅ Khớp `po-spec.md AC-16, EC-04` |
| `K-03` (`returnUrl` qua `/onboarding`) | Sửa `apps/student/src/routes/_auth/onboarding.tsx` đọc `returnUrl` qua `validateSearch` + helper `resolveStudentInternalNavigation` (`disallowOnboarding: true`). Không sửa `$classId.tsx` / `$classId_.sessions.$date.tsx` đợt này để giữ diff gọn. | ✅ Khớp `po-spec.md AC-7.2, EC-08` |
| `K-04` (Đồng bộ fail-closed ID & Worker) | Áp cùng 1 rule fail-closed (`normalizeSafeClassMaterialEntityId` ↔ `parseSafeClassMaterialEntityId`, khớp `normalizeSafeVocabGroupId`: max 200, cấm `\s`, `[\p{Cc}\p{Cf}]`, dot-segment, `/\?#`). Route không gọi API khi ID bẩn. Worker chặn dotfile/`..` và `crypto.randomUUID()` không chạm `STATIC_ASSET_EXT_REGEX`. | ✅ Khớp `po-spec.md AC-18, EC-07` & `ux-spec.md §9.1 #5` |
| Hợp đồng `data-testid` & Copy UI | Dùng nguyên bộ `data-testid` của `ux-spec.md §8` (`class-material-copy-link-button` + `data-material-id`, `class-material-copy-live-status`, `student-shared-material-*`), toast `'Đã sao chép link "<title>".'`, `aria-live` `'Đã sao chép link tài liệu <title>.'`, re-click reset tick 0ms, `MaterialItem` thêm `max-w-full`, `<video playsInline>`, `BlobDocumentView` `max-h-[75dvh] min-h-[320px]`. | ✅ Khớp 100% `ux-spec.md §2–§8` |
