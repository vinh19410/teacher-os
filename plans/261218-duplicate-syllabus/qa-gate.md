# Báo cáo Kiểm định Chất lượng (Wave 3 Quality Gate) — Nhân bản Giáo trình (Duplicate Syllabus)

- **Feature / Nhánh:** `feat/duplicate-syllabus` @ `098d3692db85e2e02e4b152433b6c26f05247ff1` (nền `origin/develop @ a3c00848`, **0 DB migration**, `20 files changed, 5679 insertions(+), 68 deletions(-)`)
- **Worktree:** `/data/projects/teacher-os-feat-duplicate-syllabus`
- **Người kiểm định:** Trang (Test Architect) — Wave 3 Independent Quality Gate
- **Thời điểm kiểm định:** `2026-12-18 17:39–17:47 UTC`
- **Tài liệu đối chiếu:**
  - `plans/261218-duplicate-syllabus/po-spec.md` (`BR-DUP-001..010`, `US-DUP-01..06`, `UT-DUP-*`, `IT-DUP-*`, `E2E-DUP-*`)
  - `plans/261218-duplicate-syllabus/tech-spec.md` (`ADR-1..4`, contract `.strict()`, D1 bind-param fix, FK race cause, command bus)
  - `plans/261218-duplicate-syllabus/ux-spec.md` (2 điểm vào, hoist modal, `key={sy.id}`, `rAF` focus, copy tiếng Việt, A11y, responsive 3 viewport, `data-testid`)
- **Quyết định Quality Gate (Verdict):** **`PASS`**
- **Tổng hợp lỗi:** **0 P0 (Blocker) · 0 P1 (Major) · 0 P2 (Blocking)** — ghi nhận **3 nhận xét P2 không chặn merge** (lưu ý tinh chỉnh UX/độ hạt test tự động ở Mục 5).
- **Tổng hợp kiểm thử thực thi độc lập** (tuần tự, `--maxWorkers=1` / `--workers=1` / `--concurrency=1`): **9/9 lệnh exit code `0`**, **178/178 test cases PASS** (0 fail, 0 skip), **0 lỗi/cảnh báo Biome trên toàn bộ 17 file code/test chạm tới**, **14/14 package `check-types` PASS**.

---

## 1. Ma trận Truy xuất Nguồn gốc (Requirements Traceability Matrix)

### 1.1. Truy xuất User Stories (`US-DUP-01` .. `US-DUP-06`)

| Mã US | Tóm tắt yêu cầu | Mã nguồn triển khai (Files & Symbols) | Bằng chứng kiểm thử (Tests) | Kết quả |
|---|---|---|---|---|
| `US-DUP-01` | Nhân bản từ danh sách `/syllabus` kèm sửa metadata; chặn click/Enter/Space xuyên `<Card>`; khóa submit khi `saving` | `apps/web/src/routes/_auth/syllabus/index.tsx:36-37,135-191`; `apps/web/src/components/modals/duplicate-syllabus-modal.tsx:60-459` | `apps/web/src/routes/_auth/syllabus/index.test.tsx:237-339`; `duplicate-syllabus-modal.test.tsx:128-368,506-545`; `apps/e2e/specs/syllabus-duplicate.spec.ts:105-270` | **PASS** |
| `US-DUP-02` | Nhân bản từ trang chi tiết `/syllabus/$syllabusId` (`PageHead.action`); điều hướng `/syllabus/$newId` với state sạch (`key={sy.id}`); độc lập 2 chiều với bản gốc | `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx:82,111,181-193,503-514` | `apps/web/src/routes/_auth/syllabus/$syllabusId.test.tsx:328-483`; `apps/e2e/specs/syllabus-duplicate.spec.ts:271-331` | **PASS** |
| `US-DUP-03` | Deep-copy toàn vẹn cấu trúc module/lesson, loại buổi (`lesson`/`midterm`/`final`), reset `status="upcoming"`, remap `syllabus_lesson_material`, bảo vệ lớp đang dùng (`inUse >= 1`) | `apps/server/src/lib/syllabus-curriculum.ts:148-210,388-570`; `apps/server/src/routes/syllabus.ts:1839-1939` | `apps/server/src/duplicate-syllabus.test.ts` Test 1, 2, 4, 7; `apps/e2e/specs/syllabus-duplicate.spec.ts` Test 1 | **PASS** |
| `US-DUP-04` | Validation form, quy tắc tên `<= 500` ký tự UTF-16 không rách surrogate, chuẩn hóa metadata (`classTypeUsesBand`, `normalizeClassLevel`), xử lý dữ liệu legacy & cho phép trùng tên | `packages/api/src/contracts.ts:208-215,540-642`; `apps/server/src/routes/syllabus.ts:98-150`; `apps/web/src/components/modals/duplicate-syllabus-modal.tsx:47-58,139-154,185-219` | `packages/api/src/duplicate-syllabus-contracts.test.ts` (12 tests); `apps/server/src/duplicate-syllabus.test.ts` Test 3; `duplicate-syllabus-modal.test.tsx:128-423`; `syllabus-duplicate.spec.ts` Test 2 | **PASS** |
| `US-DUP-05` | Template rỗng (0 module / module 0 buổi), biên `500/501` nodes (`MAX_IMPORT_NODES`), cạnh tranh TOCTOU xóa gốc (`404`), FK race tài liệu (`422` + rollback), `KernelSubmitNotice` & `reconcile` | `apps/server/src/lib/syllabus-curriculum.ts:542-598`; `apps/server/src/routes/syllabus.ts:1839-1939`; `duplicate-syllabus-modal.tsx:221-290` | `duplicate-syllabus.test.ts` Test 5, 6, 8(d), 10; `duplicate-syllabus-modal.test.tsx:547-776`; `kernel-command.test.ts:411-454`; `syllabus-duplicate.spec.ts` Test 2 | **PASS** |
| `US-DUP-06` | Bảo mật Auth (`401`), RBAC (`403`), CSRF `Origin` + `Content-Type` (`403`/`415`), Anti-IDOR cross-org & class copy (`404`), `.strict()` (`400`) | `apps/server/src/app.ts:390-420,948-951`; `apps/server/src/routes/kernel.ts:320-337,6576`; `apps/server/src/routes/syllabus.ts:1839-1865,1959-1961`; `packages/api/src/contracts.ts:622-651` | `duplicate-syllabus-contracts.test.ts:86-102`; `duplicate-syllabus.test.ts` Test 8(a-c), Test 9 | **PASS** |

---

### 1.2. Truy xuất Business Rules (`BR-DUP-001` .. `BR-DUP-010`)

| Mã BR | Quy tắc & Điểm kiểm chứng kỹ thuật (gồm chốt Wave 2) | Bằng chứng code & test | Kết quả |
|---|---|---|---|
| `BR-DUP-001` | Chỉ nhận template nguồn `class_id IS NULL` (`selectTemplateWithTree` lọc `isNull(syllabus.classId)`); `buildDuplicateTemplateBatch` sinh `id = crypto.randomUUID()`, `classId: null`, `sourceTemplateId: null`, `createdAt: input.now ?? new Date()` | `syllabus-curriculum.ts:397-445,542-570`; `duplicate-syllabus.test.ts` Test 1, 4, 8 | **PASS** |
| `BR-DUP-002` | Toàn bộ insert chạy trong 1 `db.batch(statements)`; `buildTreeInsertStatements` reset `statusForLesson: () => "upcoming"`, giữ `kind`, `position`, `createdAt`, remap `syllabusLessonId`, giữ `materialId`, bỏ link mồ côi (`if (lessonId === undefined) return []`); ghi `totalLessons: orderedLessons.length` | `syllabus-curriculum.ts:148-210,397-445`; `duplicate-syllabus.test.ts` Test 1, 2, 7; `syllabus-duplicate.spec.ts` Test 1 | **PASS** |
| `BR-DUP-003` | `buildDuplicateSyllabusName` tại `packages/api/src/contracts.ts:593-615` (rỗng → `"Giáo trình (Bản sao)"`, duyệt code point `for (const ch of base)` tránh rách UTF-16 surrogate, `.trimEnd()`); `.trim()` & `1..500` ở client/server; cho phép trùng tên. Copy thông báo khớp `ux-spec.md` §4.1 Single Source of Truth (`"Vui lòng nhập tên syllabus mới."`, `"Nhân bản syllabus"`, toast `Đã nhân bản giáo trình "${submittedName}".`) | `contracts.ts:584-631`; `duplicate-syllabus-contracts.test.ts:161-206`; `duplicate-syllabus-modal.tsx:185-195,222`; `duplicate-syllabus.test.ts` Test 3 | **PASS** |
| `BR-DUP-004` | Sửa 5 trường (`name`, `type`, `level`, `skills`, `description`); `classTypeUsesBand`; `normalizeClassLevel`; `toIeltsSkills` (`IELTS_SKILLS.filter`); giữ legacy `level` & `""` (`"Chưa chọn trình độ"`), chuyển `communication → ielts` gợi ý `"Band 7.0"`; bảo toàn draft khi toggle; `.strict()` + `resolveDuplicateMetadata` cross-check sau merge | `contracts.ts:622-675`; `syllabus.ts:98-150`; `duplicate-syllabus-modal.tsx:47-58,139-154,376-426`; `duplicate-syllabus-modal.test.tsx:167-368` | **PASS** |
| `BR-DUP-005` | Template 0 module và module 0 buổi đều tạo thành công (`201`, `totalLessons = 0`); không áp dụng guard `CURRICULUM_EMPTY_TEMPLATE` hay trần 52 buổi | `syllabus.ts:1839-1939`; `duplicate-syllabus.test.ts` Test 5(A, B, C); `syllabus-duplicate.spec.ts` Test 2 | **PASS** |
| `BR-DUP-006` | Nút `Nhân bản` luôn bật khi `inUse >= 1` trên `/syllabus` và `/syllabus/$syllabusId`; không đọc/ghi `class`, `class_session`, `lesson`, `enrollment`, `session_package` và không gọi `backfillStuckEnrollments`; bản sao có `inUse = 0` | `index.tsx:140-158`; `$syllabusId.tsx:181-193`; `duplicate-syllabus.test.ts` Test 4; `index.test.tsx:238-253`; `syllabus-duplicate.spec.ts` Test 1 | **PASS** |
| `BR-DUP-007` | Kiểm tra `source.modules.length + orderedLessons.length + validLinks.length > MAX_IMPORT_NODES` (`500`) trước `db.batch`: đúng `500` trả `201`, `501` trả `422` kèm `code: CURRICULUM_TEMPLATE_TOO_LARGE`, 0 dòng mới ghi DB | `syllabus.ts:1872-1883`; `duplicate-syllabus.test.ts` Test 6; `duplicate-syllabus-modal.test.tsx:727-742` | **PASS** |
| `BR-DUP-008` | `selectTemplateWithTree` đọc nguyên tử trong 1 `db.batch` chống TOCTOU → `404`; `findMissingLinkedMaterial` pre-check (chunk 50) + catch FK race `isSqliteForeignKeyError` (duyệt chuỗi `err.cause` `DrizzleQueryError`) → `422 CURRICULUM_MATERIAL_NOT_FOUND` + rollback sạch 0 dòng; UI map đúng `404` & `422` (ghi đè nháp `409` ở `ux-spec.md`), gọi `void refresh()` cho `404` và `422 material-not-found`; `useKernelFormSubmit` + `KernelSubmitNotice` | `syllabus-curriculum.ts:542-598`; `syllabus.ts:1885-1933`; `duplicate-syllabus-modal.tsx:221-290`; `duplicate-syllabus.test.ts` Test 8(d), 10; `duplicate-syllabus-modal.test.tsx:547-776` | **PASS** |
| `BR-DUP-009` | Mount `POST /syllabus-templates/:id/duplicate` trong `syllabusRoutes` bên trong `kernelRoutes` (sau CSRF `Origin` + `Content-Type: application/json` và `bootstrapMiddleware`); mọi query lọc `orgId`; `404 syllabus not found` anti-oracle cho ID lạ, org khác và `class_id IS NOT NULL` | `app.ts:390-420,948-951`; `kernel.ts:320-337,6576`; `syllabus.ts:1845-1856,1959-1961`; `duplicate-syllabus.test.ts` Test 8, 9 | **PASS** |
| `BR-DUP-010` | 0 màu hex hard-code (đã xác nhận bằng `grep`); semantic tokens Light/Dark; hoist `<DuplicateSyllabusModal>` ngoài `<Card>` tại `index.tsx:178-191`; chặn `onClick`/`onKeyDown` (`Enter`/` `) bằng `e.stopPropagation()` không gọi `e.preventDefault()`, giữ nguyên `Tab`/`Escape`; `rAF` focus + `.select()` trong `useEffect` chạy sau `Modal.useIsomorphicLayoutEffect`; không render Excel import hay `Số buổi dự kiến`; 0 tràn ngang trên `1440×900`, `768×1024`, `375×812` Light/Dark | `index.tsx:140-191`; `$syllabusId.tsx:82,181-193`; `duplicate-syllabus-modal.tsx:127-137,292-458`; `duplicate-syllabus-modal.test.tsx:162-164`; `index.test.tsx:238-339`; `syllabus-duplicate.spec.ts` Test 2 | **PASS** |

---

### 1.3. Đối chiếu Checklist Kiểm thử PO (`UT-DUP-*`, `IT-DUP-*`, `E2E-DUP-*`)

| ID Checklist | Phạm vi kiểm chứng | Bằng chứng test thực tế | Trạng thái |
|---|---|---|---|
| `UT-DUP-01` | `buildDuplicateSyllabusName` (thường, trim, rỗng, `490`/`500`, emoji surrogate) | `duplicate-syllabus-contracts.test.ts:161-206` | **PASS** |
| `UT-DUP-02` | `duplicateSyllabusSchema` (`.strict()`, trim, min/max, `type <-> skills`, partial payload) | `duplicate-syllabus-contracts.test.ts:13-137` | **PASS** |
| `UT-DUP-03` | `kernelCommand` & `createKernelCommandBus` cho `duplicate-syllabus` | `kernel-command.test.ts:369-454` | **PASS** |
| `UT-DUP-04` | Modal prefill, legacy `level` & `skills`, toggle `ielts <-> communication` | `duplicate-syllabus-modal.test.tsx:128-368` | **PASS** |
| `IT-DUP-01` | Deep-copy đầy đủ, UUID mới, `status="upcoming"`, remap `materialId`/`position`, `totalLessons`, `createdAt`, link mồ côi | `duplicate-syllabus.test.ts` Test 1, 2, 7 *(lưu ý xem Mục 5 `OBS-2a` về projection `bankMaterials`)* | **PASS** |
| `IT-DUP-02` | `inUse >= 1`, độc lập sửa/xóa 2 chiều không đụng lớp & bản gốc | `duplicate-syllabus.test.ts` Test 4 | **PASS** |
| `IT-DUP-03` | Template rỗng (0 module & 2 module 0 buổi) + template > 52 buổi (`120` buổi + `120` links) | `duplicate-syllabus.test.ts` Test 5 | **PASS** |
| `IT-DUP-04` | Kế thừa & override `type`/`level`/`skills`, chuẩn hóa `communication`, trùng tên | `duplicate-syllabus.test.ts` Test 3 | **PASS** |
| `IT-DUP-05` | Biên `MAX_IMPORT_NODES`: `500` → `201`, `501` → `422` + `0` row mới | `duplicate-syllabus.test.ts` Test 6 | **PASS** |
| `IT-DUP-06` | Template gốc bị xóa trước / race TOCTOU → `404`, 0 bản sao rỗng | `duplicate-syllabus.test.ts` Test 8(a, d) | **PASS** |
| `IT-DUP-07` | Tài liệu ngân hàng thiếu / cross-org / FK race trong `db.batch` → `422` + rollback sạch | `duplicate-syllabus.test.ts` Test 10 | **PASS** |
| `IT-DUP-08` | `401`, `403` role/Origin, `415` Content-Type, `404` cross-org & class copy, `400` JSON/extra keys | `duplicate-syllabus.test.ts` Test 8(a-c), Test 9 *(lưu ý `OBS-2b` cho `admin` role)* | **PASS** |
| `E2E-DUP-01` | Happy path từ `/syllabus` với `inUse = 1`, `midterm`/`final`, `bankMaterials`, `0 lớp`, sửa độc lập | `syllabus-duplicate.spec.ts` Test 1 (L105-298) | **PASS** |
| `E2E-DUP-02` | Happy path từ `/syllabus/$syllabusId` giữ tên `(Bản sao)` | `syllabus-duplicate.spec.ts` Test 1 (L299-331) | **PASS** |
| `E2E-DUP-03` | Validation inline (tên rỗng, bỏ hết skill) & chuyển loại `IELTS` → `Giao tiếp` | `syllabus-duplicate.spec.ts` Test 2 (L378-415) | **PASS** |
| `E2E-DUP-04` | Nhân bản template rỗng `0 module · 0 buổi` qua UI | `syllabus-duplicate.spec.ts` Test 2 (L339-377, 408-415) | **PASS** |
| `E2E-DUP-05` | (a) Khóa double-submit; (b) Lỗi cạnh tranh `404` xóa template gốc + refresh nền | (b) `syllabus-duplicate.spec.ts` Test 2 (L416-434); (a) phủ ở `duplicate-syllabus-modal.test.tsx:646-686` *(xem `OBS-2c`)* | **PASS** |
| `E2E-DUP-06` | Keyboard `Enter`/`Escape` không xuyên Card + 3 viewport `1440×900`, `768×1024`, `375×812` Light/Dark | `syllabus-duplicate.spec.ts` Test 2 (L354-367, 406) | **PASS** |

---

## 2. Kết quả Rà soát Code & Test Độc lập (`git show 098d3692`)

### 2.1. Bảo mật / RBAC / Multi-tenant / Anti-IDOR / CSRF / Mass-Assignment
- **Auth & RBAC:** Route `POST /syllabus-templates/:id/duplicate` nằm trong `syllabusRoutes(deps)` được mount tại `kernel.route("/", syllabusRoutes(deps))` (`apps/server/src/routes/kernel.ts:6576`), kế thừa `bootstrapMiddleware` (`apps/server/src/app.ts:948-951`, `checkTeacherBootstrapAccess` ở `L390-420`) — chặn `401` khi thiếu session và `403` với `student`, `admin` cổng hệ thống hoặc email ngoài allowlist; các vai trò thuộc org (`teacher`, `owner`, `admin`, `class_teacher`, `ta`) dùng chung quyền quản lý template của org nhất quán với `createTemplateHandler`.
- **CSRF & Content-Type:** Middleware `kernel.use("*", ...)` (`kernel.ts:320-337`) kiểm tra `Origin` nằm trong `allowedOrigins` (`403`) và `Content-Type: application/json` cho `POST` (`415`) trước khi vào `syllabusRoutes`.
- **Multi-tenant & Anti-IDOR:** Mọi câu truy vấn (`selectTemplateWithTree`, `templateModulesQuery`, `templateLessonsQuery`, `templateLinksQuery`, `findExistingMaterialIds`, `buildDuplicateTemplateBatch`) đều ép `orgId = ctx.orgId`. Khi `:id` không tồn tại, thuộc org khác, hoặc là bản copy của lớp (`class_id IS NOT NULL`), handler trả đồng nhất `404 { error: "syllabus not found" }` — không rò rỉ oracle `403`.
- **Mass-assignment Guard:** `duplicateSyllabusSchema` (`packages/api/src/contracts.ts:622-651`) bật `.strict()`, chỉ nhận 5 trường metadata (`name`, `type`, `level`, `skills`, `description`), chặn `id`, `orgId`, `classId`, `sourceTemplateId`, `totalLessons`, `modules`, `createdAt`. Hàm `resolveDuplicateMetadata` (`apps/server/src/routes/syllabus.ts:118-150`) kiểm tra lại ràng buộc chéo `type <-> skills` **sau khi merge** với template gốc — chặn triệt để payload partial lách kiểm tra (ví dụ gửi `{ name, type: "ielts" }` trên template gốc `communication` hoặc `{ name, skills: ["Writing"] }` mà không đổi `type`).

### 2.2. Toàn vẹn dữ liệu, Trần D1 & Concurrency
- **Invariants bản sao:** `buildDuplicateTemplateBatch` (`apps/server/src/lib/syllabus-curriculum.ts:397-445`) cấp UUID mới cho `syllabus`, mọi `syllabus_module` và mọi `syllabus_lesson`; gán cứng `classId: null`, `sourceTemplateId: null`, `status: "upcoming"`, `totalLessons: orderedLessons.length`, `createdAt: input.now ?? new Date()`; giữ nguyên `position` và `createdAt` của module/lesson để tie-breaker `ORDER BY` trong `loadSnapshot` (`apps/server/src/routes/snapshot.ts:381-391,548-552`) ổn định 100%; remap `syllabusLessonId` trên `syllabus_lesson_material`, giữ `materialId` + `position`, bỏ qua link mồ côi an toàn (`if (lessonId === undefined) return []`).
- **Chống TOCTOU & Trần 100 bind vars D1:** `selectTemplateWithTree` (`syllabus-curriculum.ts:542-570`) gộp truy vấn đọc template (`class_id IS NULL`) + `modules` + `lessons` (`INNER JOIN syllabus_module`) + `links` (`INNER JOIN syllabus_lesson` + `syllabus_module`) vào **một `db.batch` đọc duy nhất**. Cách này vừa loại bỏ cửa sổ TOCTOU giữa kiểm tra tồn tại template và đọc cây, vừa chỉ dùng 2–4 biến bind mỗi câu SQL (xử lý trơn tru template `>= 100` bài học, đã test thực tế với `120` bài + `120` links = `242` nodes và mốc `500/501`).
- **Giới hạn quy mô & Rollback FK Race:** Ngưỡng `MAX_IMPORT_NODES = 500` được kiểm tra trên `source.modules.length + orderedLessons.length + validLinks.length` trước khi kiểm tra material và trước `db.batch` (`syllabus.ts:1872-1883`); batch ghi tối đa gồm `1 + 500 = 501` câu `INSERT` đơn dòng (`<= 11` bind params mỗi câu). `findMissingLinkedMaterial` tái sử dụng `findExistingMaterialIds` chunk `50` (`MATERIAL_ID_CHUNK = 50`). Nếu xảy ra FK race trên `material_id` ngay khi chạy `db.batch`, khối `catch` (`syllabus.ts:1906-1933`) dùng `isSqliteForeignKeyError(err)` (duyệt đệ quy `err.cause` bọc trong `DrizzleQueryError`) kiểm tra lại tài liệu thiếu và trả `422 { error: "material-not-found", materialId, code: "CURRICULUM_MATERIAL_NOT_FOUND" }`, đảm bảo batch rollback sạch 0 dòng thừa.

### 2.3. UI / UX / A11y / Zero-Regression
- **Hoist modal & Event Propagation:** Trên `/syllabus` (`apps/web/src/routes/_auth/syllabus/index.tsx:140-191`), `<DuplicateSyllabusModal>` được hoist ra ngoài lưới `<Card>`, dùng state `duplicateSource`. Nút `Nhân bản` trên từng thẻ chặn `e.stopPropagation()` ở `onClick` và `onKeyDown` (chỉ khi `e.key === "Enter" || e.key === " "`) và **không** gọi `e.preventDefault()`, nên phím `Enter`/`Space` vẫn kích hoạt nút mà không bubble lên `<Card>`, còn `Tab`/`Escape` vẫn hoạt động bình thường.
- **Detail Page & Reset State:** Trên `/syllabus/$syllabusId` (`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx:82,181-193`), `<SyllabusDetail key={sy.id} sy={sy} kernel={kernel} />` đảm bảo mọi state cục bộ (`collapsed`, `importResult`, `parsing`, `confirmOverwriteOpen`, `duplicateOpen`) được reset sạch khi điều hướng sang `/syllabus/$newId`. Nút ở `PageHead.action` khóa hợp lý khi `busy || parsing`.
- **Focus & Ref Lifecycle:** `DuplicateSyllabusModal` (`apps/web/src/components/modals/duplicate-syllabus-modal.tsx:105-137`) reset form + lỗi + `useKernelFormSubmit.reset()` khi mở hoặc đổi `source.id`, đồng thời đặt `requestAnimationFrame` trong `useEffect` (kèm `cancelAnimationFrame` cleanup) để chạy sau `Modal.useIsomorphicLayoutEffect` (`apps/web/src/components/ui/modal.tsx:107-110`), đưa focus & `select()` về ô tên.
- **An toàn Điều hướng & A11y:** Điều hướng `onDuplicated(id)` chỉ kích hoạt khi `result.kind === "refreshed"` hoặc sau `reconcile() === true` từ `committed`; trạng thái `outcome-unknown` chỉ đóng modal sau khi đối soát, không `toast.success` hay điều hướng mù. `<Field>` giữ nguyên `id={skillsFieldId}` truyền vào `<ChipMulti>` (`packages/ui/src/components/web-kit/field.tsx:52`), bảo đảm `aria-labelledby` và focus vào nút kỹ năng đầu tiên khi thiếu skill đều hoạt động đúng.
- **Zero-regression & Design Tokens:** Không sửa `AddSyllabusModal`, `DeleteSyllabusButton`, `SIDE_QUERY_EXEMPT_ACTION_TYPES` (khẳng định `size === 24` qua `kernel.test.ts`), không có migration DB, và `grep` xác nhận **0 màu hex hard-code** trong các file web sửa đổi.

### 2.4. Kiểm tra helper `isWriteBatch` trong 2 file test cũ
- Đã kiểm tra trực tiếp diff trong `apps/server/src/curriculum-overwrite.test.ts:66-85` và `apps/server/src/sync-curriculum.test.ts:1152-1181` cùng toàn bộ 7 hook `setNextBatchInterceptor` trong `curriculum-overwrite.test.ts` (Race A, B, C, D, E, G và R2 CAS race).
- **Kết luận: KHÔNG làm yếu bất kỳ assertion cũ nào.** Trước nâng cấp Wave 2, `selectTemplateTree` gọi 3 truy vấn `db.select()` rời nên lệnh `db.batch()` duy nhất trong luồng là batch GHI. Sau khi nâng cấp `selectTemplateTree` dùng `db.batch([SELECT...])` để tránh trần 100 biến D1, việc lọc `isWriteBatch(stmts)` (`stmts.some(stmt => !/^\s*select\b/i.test(sqlText))`) là cần thiết để race hook tiếp tục tiêm lỗi đúng lúc chuẩn bị chạy batch GHI thay vì bắn nhầm ở batch ĐỌC (nếu thiếu `toSQL`, chuỗi rỗng không khớp `select` nên fail-safe trả `true`). Toàn bộ 10/10 test trong `curriculum-overwrite.test.ts` và 11/11 test trong `sync-curriculum.test.ts` đều PASS.

---

## 3. Đánh giá Phi chức năng (NFR Assessment)

| Nhóm NFR | Đánh giá | Cơ sở xác minh |
|---|---|---|
| **Security & Multi-Tenancy** | **PASS** | Auth session + `checkTeacherBootstrapAccess`, CSRF `Origin` + `Content-Type`, anti-oracle `404` cho cross-org & `class_id IS NOT NULL`, `.strict()` + post-merge cross-validation |
| **Data Integrity & Reliability** | **PASS** | Đọc nguyên tử `selectTemplateWithTree`, ghi nguyên tử `db.batch`, rollback FK race `material_id` → `422`, command bus tuần tự 4 trạng thái + `<KernelSubmitNotice />` chống double-submit |
| **Scalability (Cloudflare D1)** | **PASS** | `INNER JOIN` trong `selectTemplateTree` (2–4 bind params/statement), chunk 50 ở `findExistingMaterialIds`, trần `MAX_IMPORT_NODES = 500`, 0 DB migration |
| **Accessibility & Responsive** | **PASS** | WCAG 2.5.3 Label-in-Name (`Nhân bản giáo trình ${sy.name}`), `role="dialog"`, `role="alert"`/`"status"`, điều hướng bàn phím & focus trap/return chuẩn, 0 tràn ngang `1440×900` / `768×1024` / `375×812` Light & Dark |
| **Maintainability & Regression** | **PASS** | Tái sử dụng `classTypeSchema`, `syllabusSkillsSchema`, `buildDuplicateSyllabusName`, `buildTreeInsertStatements`, `useKernelFormSubmit`; 0 lỗi Biome trên 17 file chạm tới |

---

## 4. Bằng chứng Chạy Kiểm thử Độc lập (Tuần tự)

Tất cả các lệnh dưới đây được chạy tuần tự từng lệnh một tại `/data/projects/teacher-os-feat-duplicate-syllabus` với giới hạn worker = `1`:

| # | Lệnh thực thi | Exit | Kết quả / Số lượng |
|---|---|---|---|
| 1 | `pnpm check` | `0` | `Checked 3101 files in 6s. No fixes applied. Found 194 warnings. Found 14 infos.` *(toàn bộ warning/info thuộc code nền ngoài phạm vi PR)* |
| 2 | `pnpm exec biome check packages/api/src/contracts.ts packages/api/src/duplicate-syllabus-contracts.test.ts apps/server/src/lib/syllabus-curriculum.ts apps/server/src/routes/syllabus.ts apps/server/src/duplicate-syllabus.test.ts apps/server/src/curriculum-overwrite.test.ts apps/server/src/sync-curriculum.test.ts apps/web/src/lib/data-actions.ts apps/web/src/lib/repos/kernel.ts apps/web/src/lib/repos/kernel-command.test.ts apps/web/src/components/modals/duplicate-syllabus-modal.tsx apps/web/src/components/modals/duplicate-syllabus-modal.test.tsx apps/web/src/routes/_auth/syllabus/index.tsx apps/web/src/routes/_auth/syllabus/index.test.tsx apps/web/src/routes/_auth/syllabus/\$syllabusId.tsx apps/web/src/routes/_auth/syllabus/\$syllabusId.test.tsx apps/e2e/specs/syllabus-duplicate.spec.ts` *(kiểm tra sạch riêng 17 file chạm tới)* | `0` | `Checked 17 files in 370ms. No fixes applied.` (**0 errors, 0 warnings**) |
| 3 | `pnpm turbo run check-types --concurrency=1` | `0` | `Tasks: 14 successful, 14 total` (`Cached: 14 cached, 14 total`, `Time: 90ms >>> FULL TURBO`, đối chiếu theo content-hash hiện tại của repo) |
| 4 | `pnpm --filter @teacher-os/api exec vitest run --maxWorkers=1 src/duplicate-syllabus-contracts.test.ts` | `0` | `Test Files 1 passed (1)`, `Tests 12 passed (12)`, `Duration 1.44s` |
| 5 | `pnpm --filter server exec vitest run --maxWorkers=1 src/duplicate-syllabus.test.ts src/sync-curriculum.test.ts src/syllabus-material-links.test.ts src/curriculum-overwrite.test.ts` | `0` | `Test Files 4 passed (4)`, `Tests 38 passed (38)`, `Duration 37.74s` (`duplicate-syllabus`: 10, `curriculum-overwrite`: 10, `sync-curriculum`: 11, `syllabus-material-links`: 7) |
| 6 | `pnpm --filter web exec vitest run --maxWorkers=1 src/lib/repos/kernel-command.test.ts src/components/modals/duplicate-syllabus-modal.test.tsx src/routes/_auth/syllabus/index.test.tsx src/routes/_auth/syllabus/\$syllabusId.test.tsx` | `0` | `Test Files 4 passed (4)`, `Tests 43 passed (43)`, `Duration 14.18s` (`$syllabusId.test.tsx`: 9, `duplicate-syllabus-modal.test.tsx`: 10, `index.test.tsx`: 12, `kernel-command.test.ts`: 12) |
| 7 | `pnpm --filter web exec vitest run --maxWorkers=1 src/lib/repos/kernel.test.ts` *(bonus zero-regression bus & `SIDE_QUERY_EXEMPT_ACTION_TYPES`)* | `0` | `Test Files 1 passed (1)`, `Tests 76 passed (76)`, `Duration 2.09s` |
| 8 | `pnpm --filter e2e exec playwright test specs/syllabus-duplicate.spec.ts --workers=1` | `0` | `2 passed (52.4s)` (Test 1: `5.5s`; Test 2: `6.1s`) |
| 9 | `pnpm --filter e2e exec playwright test specs/syllabus-delete-reorder.spec.ts specs/syllabus-class-curriculum.spec.ts --workers=1` | `0` | `7 passed (1.2m)` (`syllabus-class-curriculum.spec.ts`: 6 tests; `syllabus-delete-reorder.spec.ts`: 1 test) |

*(Ghi chú sạch repo: sau lệnh #9, 12 file ảnh PNG cũ trong `plans/reports/670-*.png` và `plans/reports/691-*.png` bị `syllabus-class-curriculum.spec.ts` ghi đè lại đã được khôi phục nguyên trạng bằng `git checkout --`.)*

<details>
<summary>Trích xuất kết quả nguyên văn các lệnh chạy test</summary>

```text
# Command 1: pnpm check (exit 0)
Checked 3101 files in 6s. No fixes applied.
Found 194 warnings.
Found 14 infos.

# Command 2: pnpm exec biome check <17 touched files> (exit 0)
Checked 17 files in 370ms. No fixes applied.

# Command 3: pnpm turbo run check-types --concurrency=1 (exit 0)
 • Packages in scope: @teacher-os/api, @teacher-os/auth, @teacher-os/config, @teacher-os/db, @teacher-os/env, @teacher-os/infra, @teacher-os/ui, admin, e2e, landing, lms, profile, server, student, web
 • Running check-types in 15 packages
 Tasks:    14 successful, 14 total
Cached:    14 cached, 14 total
  Time:    90ms >>> FULL TURBO

# Command 4: pnpm --filter @teacher-os/api exec vitest run --maxWorkers=1 src/duplicate-syllabus-contracts.test.ts (exit 0)
 ✓ src/duplicate-syllabus-contracts.test.ts (12 tests) 24ms
 Test Files  1 passed (1)
      Tests  12 passed (12)
   Duration  1.44s

# Command 5: pnpm --filter server exec vitest run --maxWorkers=1 src/duplicate-syllabus.test.ts src/sync-curriculum.test.ts src/syllabus-material-links.test.ts src/curriculum-overwrite.test.ts (exit 0)
 ✓ src/duplicate-syllabus.test.ts (10 tests) 5909ms
 ✓ src/curriculum-overwrite.test.ts (10 tests) 6143ms
 ✓ src/sync-curriculum.test.ts (11 tests) 5483ms
 ✓ src/syllabus-material-links.test.ts (7 tests) 3939ms
 Test Files  4 passed (4)
      Tests  38 passed (38)
   Duration  37.74s

# Command 6: pnpm --filter web exec vitest run --maxWorkers=1 src/lib/repos/kernel-command.test.ts src/components/modals/duplicate-syllabus-modal.test.tsx src/routes/_auth/syllabus/index.test.tsx src/routes/_auth/syllabus/\$syllabusId.test.tsx (exit 0)
 ✓ src/routes/_auth/syllabus/$syllabusId.test.tsx (9 tests) 1568ms
 ✓ src/components/modals/duplicate-syllabus-modal.test.tsx (10 tests) 1364ms
 ✓ src/routes/_auth/syllabus/index.test.tsx (12 tests) 1402ms
 ✓ src/lib/repos/kernel-command.test.ts (12 tests) 72ms
 Test Files  4 passed (4)
      Tests  43 passed (43)
   Duration  14.18s

# Command 7: pnpm --filter web exec vitest run --maxWorkers=1 src/lib/repos/kernel.test.ts (exit 0)
 ✓ src/lib/repos/kernel.test.ts (76 tests) 236ms
 Test Files  1 passed (1)
      Tests  76 passed (76)
   Duration  2.09s

# Command 8: pnpm --filter e2e exec playwright test specs/syllabus-duplicate.spec.ts --workers=1 (exit 0)
Running 2 tests using 1 worker
  ✓  1 …e > 0, giữ cây + buổi thi + tài liệu ngân hàng và độc lập 2 chiều (5.5s)
  ✓  2 …oard A11y, lỗi 404 cạnh tranh và responsive 3 viewport Light/Dark (6.1s)
  2 passed (52.4s)

# Command 9: pnpm --filter e2e exec playwright test specs/syllabus-delete-reorder.spec.ts specs/syllabus-class-curriculum.spec.ts --workers=1 (exit 0)
Running 7 tests using 1 worker
  7 passed (1.2m)
```

</details>

---

## 5. Phân loại Defect & Nhận xét (P0 / P1 / P2)

- **P0 (Blocker):** **0**
- **P1 (Major):** **0**
- **P2 (Non-blocking Observations / Polish Follow-ups):** **3 nhận xét nhẹ, không chặn merge:**
  1. **`OBS-1` (`apps/web/src/components/modals/duplicate-syllabus-modal.tsx:185-203`):** Nếu người dùng vừa nhận một lỗi server (`error`, ví dụ `422`), sau đó xóa rỗng tên hoặc bỏ hết kỹ năng rồi bấm `Nhân bản`, nhánh validation client return sớm chưa gọi `setError(undefined)`, nên cả lỗi inline lẫn dòng lỗi server cũ có thể cùng hiển thị tới lần submit hợp lệ tiếp theo. *Khuyến nghị polish nhẹ sau:* gọi `setError(undefined)` ở các nhánh validation client hoặc khi chỉnh input.
  2. **`OBS-2` (Độ hạt test tự động):**
     - `(a)` `IT-DUP-01` kiểm tra `bankMaterials` không lộ `objectKey`/`createdBy`/`usageCount` được bảo chứng qua dùng chung `loadSnapshot` (`apps/server/src/routes/snapshot.ts:526-552`) và `apps/server/src/syllabus-material-links.test.ts` Test 6, chưa assert lặp lại trực tiếp trong `duplicate-syllabus.test.ts` Test 1.
     - `(b)` `IT-DUP-08(b)` chặn `admin` app-level được thực thi ở middleware dùng chung `checkTeacherBootstrapAccess` (`apps/server/src/app.ts:390-420`); `duplicate-syllabus.test.ts` Test 9 mới gọi trực tiếp `401` + `student 403`.
     - `(c)` `E2E-DUP-05(a)` khóa double-submit/Escape khi request chậm được kiểm chứng đầy đủ tại component/bus test (`duplicate-syllabus-modal.test.tsx:646-686`, `kernel-command.test.ts`), chưa có kịch bản E2E Playwright riêng dùng `page.route` delay.
  3. **`OBS-3` (`apps/web/src/components/ui/page-head.tsx:27`, pre-existing ngoài diff):** Thẻ `<h1>` dùng chung của `PageHead` chưa có `break-words` nếu giáo viên đặt tên template 500 ký tự liên tục không khoảng trắng (thẻ `<h3>` tại `/syllabus` đã bổ sung `break-words`).

---

## 6. Kết luận Quality Gate

- **VERDICT: `PASS`**
- Toàn bộ yêu cầu chức năng (`US-DUP-01..06`, `BR-DUP-001..010`), kiến trúc kỹ thuật (ADR-1..4, `.strict()`, `selectTemplateWithTree` tránh trần 100 biến D1 + chống TOCTOU, FK race rollback `422`), chuẩn UI/UX/A11y/Responsive (`DESIGN.md`, hoist modal, `key={sy.id}`, `rAF` focus, Light/Dark 3 viewport) và zero-regression đều đạt 100%. Không cần vòng sửa code Wave 2; nhánh sẵn sàng chuyển sang Wave 4 (PR & Release).
- **Ngoài phạm vi Wave 3 (chưa kiểm chứng ở bước này):** kiểm thử khói post-deploy trên môi trường Staging / Production sau khi hợp nhất PR.
