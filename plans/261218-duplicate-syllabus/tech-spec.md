# Đặc tả Kỹ thuật (Tech Spec) — Nhân bản Giáo trình Mẫu (`Duplicate Syllabus Template`)

- **Feature / Gap:** Gap-3 (`docs/_reverse/syllabus/reverse-gaps.md`) — Cho phép giáo viên nhân bản (duplicate) một syllabus template có sẵn trên hệ thống
- **Nhánh:** `feat/duplicate-syllabus` (nền `origin/develop @ a3c00848`)
- **Worktree:** `/data/projects/teacher-os-feat-duplicate-syllabus`
- **Tác giả:** Khoa (System Architect)
- **Ngày lập:** 2026-12-18
- **Trạng thái:** Sẵn sàng cho Wave 2 (Implementation) & phối hợp UI/UX / QA

---

## 0. Tóm tắt Phạm vi & Quyết định Kiến trúc

### Trong phạm vi (In Scope)
- Nhân bản một **syllabus template** dùng chung trong tổ chức (`syllabus.class_id IS NULL`, org-scoped) thành một **syllabus template độc lập mới** (`class_id = NULL`, `source_template_id = NULL`).
- **Deep-copy** nguyên trạng toàn bộ cây nội dung bên dưới template gốc:
  - `syllabus_module`: cấp UUID mới, giữ `title`, `description`, `position`, `createdAt`.
  - `syllabus_lesson`: cấp UUID mới, remap `moduleId`, giữ `title`, `objectives`, `materials`, `kind` (`lesson` | `midterm` | `final`), `position`, `createdAt`; **đặt lại `status = "upcoming"`** cho toàn bộ bài học.
  - `syllabus_lesson_material`: remap `syllabusLessonId` sang UUID bài học mới, giữ `materialId` (tài nguyên ngân hàng dùng chung của org) và `position`; tự động bỏ qua link mồ côi nếu `syllabusLessonId` gốc không thuộc tập bài học được sao chép.
- Cho phép giáo viên chỉnh sửa trước khi xác nhận nhân bản:
  - `name` (bắt buộc, gợi ý mặc định `${source.name} (Bản sao)` cắt an toàn trong giới hạn `500` ký tự),
  - các trường metadata cơ bản (`type`, `level`, `skills`, `description` — điền sẵn từ bản gốc).
- Template gốc đang được `> 0` lớp học sử dụng **vẫn nhân bản bình thường** (khác với nút Xóa hiện bị khóa khi `inUse > 0`). Các lớp đang dùng bản sao giáo trình của template gốc hoàn toàn không bị ảnh hưởng; template mới bắt đầu với `0` lớp đang dùng.

### Ngoài phạm vi (Out of Scope)
- Lưu giáo trình đã tùy biến của riêng một lớp (`class_id IS NOT NULL`) ngược thành template dùng chung.
- Chỉnh sửa metadata của template hiện có (Gap-1 riêng).

### Tóm tắt Quyết định Kiến trúc (ADRs)
1. **Không migration DB:** 4 bảng hiện tại (`syllabus`, `syllabus_module`, `syllabus_lesson`, `syllabus_lesson_material`) đáp ứng đầy đủ nhu cầu deep-copy template-to-template.
2. **ADR-1 — Bắt buộc `classId = null` và `sourceTemplateId = null` trên bản sao template:** Bảo toàn bất biến D7 (`splitSyllabi`), đếm `useTemplateUsage` / `classesForSyllabus`, hành vi `removeTemplateHandler` và loại trừ khả năng bản sao bị nhận nhầm là bản copy của lớp.
3. **ADR-2 — Chặn thiếu/xóa tài liệu ngân hàng bằng Pre-check + Catch `FOREIGN KEY` → `422 CURRICULUM_MATERIAL_NOT_FOUND`:** Nhất quán 100% với `importCurriculumHandler`, `syncCurriculumHandler` và `syllabus-content-routes.ts`; tránh mất liên kết tài liệu âm thầm.
4. **ADR-3 — Nâng cấp `selectTemplateTree` tránh trần 100 bind parameters của Cloudflare D1:** Đổi truy vấn `inArray` theo `moduleIds`/`lessonIds` sang `INNER JOIN` theo `syllabusModule.syllabusId` trong một `db.batch` đọc duy nhất để template hợp lệ tới `500` node không nổ `too many SQL variables`.
5. **ADR-4 — Command bus `duplicate-syllabus` qua `useKernelFormSubmit` & điều hướng chỉ sau `refreshed`:** Bảo đảm `/api/kernel` snapshot đã cập nhật vào TanStack Query cache trước khi điều hướng `/syllabus/$newId`, tránh lỗi stale-store `notFound()`.

---

## 1. Kiến trúc Dữ liệu & Xác minh Schema (0 DB Migration)

### 1.1. Xác minh các bảng hiện có

| Bảng | Nguồn Schema | Khóa & Ràng buộc | Đáp ứng Duplicate Template |
|---|---|---|---|
| `syllabus` | `packages/db/src/schema/syllabus.ts:12-51` | PK `id`; FK `org_id → organization.id (cascade)`; logical FK `source_template_id → syllabus.id (set null)`; index `syllabus_org_idx`; partial unique index `syllabus_class_unique` trên `class_id WHERE class_id IS NOT NULL` | **Đủ.** Cho phép vô số bản ghi template cùng org có `class_id IS NULL`. Đủ cột `name`, `level`, `type`, `skills` (JSON string), `description`, `total_lessons`, `created_at`, `class_id`, `source_template_id`. |
| `syllabus_module` | `packages/db/src/schema/syllabus.ts:53-74` | PK `id`; FK `org_id → organization.id (cascade)`; FK `syllabus_id → syllabus.id (cascade)`; index `syllabus_module_org_idx`, `syllabus_module_syllabus_idx` | **Đủ.** Giữ nguyên `title`, `description`, `position`, `created_at` với `id` và `syllabus_id` mới. |
| `syllabus_lesson` | `packages/db/src/schema/syllabus.ts:80-109` | PK `id`; FK `org_id → organization.id (cascade)`; FK `module_id → syllabus_module.id (cascade)`; index `syllabus_lesson_org_idx`, `syllabus_lesson_module_idx` | **Đủ.** Giữ nguyên `title`, `objectives`, `materials`, `kind`, `position`, `created_at`; reset `status = "upcoming"`. |
| `syllabus_lesson_material` | `packages/db/src/schema/material.ts:147-172` | Composite PK `(syllabus_lesson_id, material_id)`; FK `org_id → organization.id (cascade)`; FK `syllabus_lesson_id → syllabus_lesson.id (cascade)`; FK `material_id → material.id (no action)`; index `syllabus_lesson_material_material_idx`, `syllabus_lesson_material_org_idx` | **Đủ.** Vì mỗi bài học bản sao có `syllabus_lesson_id` UUID mới nên nhiều template có thể cùng trỏ tới một `material_id` trong cùng org mà không xung đột PK. |

**Kết luận:** **Không cần bất kỳ migration SQL nào** trong `packages/db/src/migrations`.

### 1.2. ADR-1: Vì sao bản sao template phải có `classId = null` và `sourceTemplateId = null`

1. **Bảo toàn bất biến D7 (`apps/web/src/lib/repos/syllabus.ts:92-116`):**
   - `splitSyllabi(syllabi)` là nơi duy nhất phân loại template vs giáo trình của lớp: mọi row có `sy.classId === null` được đưa vào `templates: SyllabusTemplate[]`; mọi row có `sy.classId !== null` được gán vào `curriculumByClassId`.
   - `useTemplates()` (`apps/web/src/lib/repos/use-syllabus.ts:39-42`) đọc từ `splitSyllabi`, quyết định danh sách hiển thị tại `/syllabus`, `TemplatePicker`, và quyền mở editor tại `/syllabus/$syllabusId` (`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx:74-79` ném `notFound()` nếu id không nằm trong `templates`).
   - Do đó, bản sao template **bắt buộc có `classId = null`** để xuất hiện là một template độc lập trên `/syllabus`, chọn được khi tạo/nhập lớp, và mở được trang chi tiết `/syllabus/$newId`.

2. **Bảo toàn `useTemplateUsage` / `classesForSyllabus` (`apps/web/src/lib/repos/use-syllabus.ts:54-57`, `apps/web/src/lib/data-provider.tsx:219-223`):**
   - Trong domain model (`packages/db/src/schema/syllabus.ts:36-43`, `packages/api/src/contracts.ts:2635`, `apps/web/src/lib/mock-data.ts:274`), `sourceTemplateId` có ngữ nghĩa chuyên biệt là **provenance của bản copy thuộc về một lớp học (`class_id IS NOT NULL`) trỏ về template gốc** để đếm lớp đang dùng và đồng bộ giáo trình lớp (`syncCurriculumHandler`, #700).
   - Đặt `sourceTemplateId = null` trên bản sao template đảm bảo:
     - Bản sao bắt đầu hoàn toàn độc lập với **`0` lớp đang dùng** (`classesForSyllabus(newId)` luôn trả `[]`).
     - Template mới không bao giờ bị tính nhầm là "một lớp đang dùng template gốc" trong bất kỳ truy vấn SQL/audit nào chỉ lọc `source_template_id = :tplId` mà không kèm `class_id IS NOT NULL`.
     - Các lớp đang dùng template gốc tiếp tục giữ nguyên `syllabus.class_id = <classId>` và `syllabus.source_template_id = <source.id>` — không bị đụng chạm.

3. **Bảo toàn `removeTemplateHandler` (`apps/server/src/routes/syllabus.ts:550-606`):**
   - Khi xóa template gốc (`source`), `removeTemplateHandler` chạy `UPDATE syllabus SET source_template_id = NULL WHERE source_template_id = :id AND org_id = :orgId`. Vì bản sao template đã có `sourceTemplateId = null`, vòng đời xóa/sửa của template gốc và template bản sao hoàn toàn tách rời nhau (xóa gốc không ảnh hưởng bản sao; xóa bản sao không ảnh hưởng gốc hay bất kỳ lớp nào đang dùng gốc).

### 1.3. Bảng ánh xạ dữ liệu khi nhân bản

| Bảng / Cột | Nguồn (`tpl`, `tree`) | Bản sao mới | Ghi chú |
|---|---|---|---|
| `syllabus.id` | `tpl.id` | `crypto.randomUUID()` mới | Server sinh hoàn toàn, không nhận từ client |
| `syllabus.orgId` | `tpl.orgId` | `ctx.orgId` | Khớp org của phiên hiện tại |
| `syllabus.name` | `tpl.name` | `input.name` (đã `.trim()`, `1..500`) | Client prefill `buildDuplicateSyllabusName(tpl.name)` |
| `syllabus.type` | `tpl.type` | `input.type ?? sourceType` | Chỉ chấp nhận `"ielts" \| "communication"` |
| `syllabus.level` | `tpl.level` | `normalizeClassLevel(resolvedType, input.level ?? tpl.level)` | Với `"communication"` luôn ép thành `""` |
| `syllabus.skills` | `tpl.skills` (JSON) | `JSON.stringify(resolvedSkills)` | `"ielts"` ≥ 1 kỹ năng không trùng; `"communication"` là `"[]"` |
| `syllabus.description` | `tpl.description` | `input.description ?? tpl.description` | Cắt tối đa `10_000` ký tự |
| `syllabus.totalLessons` | `tpl.totalLessons` | `orderedLessons.length` | Tính lại từ cây thực tế (tránh kế thừa drift C-2) |
| `syllabus.createdAt` | `tpl.createdAt` | `now` (`deps.now ? deps.now() : new Date()`) | Đảm bảo bản sao xếp cuối theo `asc(syllabus.createdAt)` |
| `syllabus.classId` | `null` | `null` | Cố định (`template`) |
| `syllabus.sourceTemplateId` | `null` | `null` | Cố định (độc lập, 0 lớp dùng) |
| `syllabus_module.*` | `tree.modules[i]` | `id = newModuleId`, `syllabusId = newSyllabusId`, giữ `title`, `description`, `position`, `createdAt` | Giữ `createdAt` gốc để ổn định tie-breaker sort |
| `syllabus_lesson.*` | `orderedLessons[j]` | `id = newLessonId`, `moduleId = moduleIds.get(l.moduleId)`, giữ `title`, `objectives`, `materials`, `kind`, `position`, `createdAt`; **`status = "upcoming"`** | Đóng lỗ hổng C-1/OQ-5 nếu bản gốc từng có `status != "upcoming"` |
| `syllabus_lesson_material.*` | `tree.links[k]` | `orgId = ctx.orgId`, `syllabusLessonId = lessonIds.get(link.syllabusLessonId)`, giữ `materialId`, `position` | Link mồ côi (`lessonIds.get(...) === undefined`) bị bỏ qua |

---

## 2. API Contract (`packages/api/src/contracts.ts`)

### 2.1. Đối chiếu helper hiện có & đề xuất trích xuất dùng chung

Qua kiểm tra trực tiếp `packages/api/src/contracts.ts`:
- **Đã có sẵn:**
  - `CLASS_TYPES = ["ielts", "communication"] as const;` (L141) và `ClassType` (L142).
  - `normalizeClassLevel(type, level)` (L152-157).
  - `IELTS_SKILLS = ["Writing", "Speaking", "Reading", "Listening"] as const;` (L201-206). *(Lưu ý cho Dev: repo hiện dùng tên `IELTS_SKILLS`, chưa có symbol tên `CLASS_SKILLS`.)*
  - `CURRICULUM_IMPORT_ERROR_CODES` (L284-295), gồm `CURRICULUM_TEMPLATE_TOO_LARGE` và `CURRICULUM_MATERIAL_NOT_FOUND`.
- **Chưa có sẵn schema Zod tách lẻ** (`classTypeSchema`): `syllabusCreateSchema` (`L494-500`) và `classUpdateSchema` (`L390-396`) hiện khai báo inline `z.enum(CLASS_TYPES)` và `z.array(z.enum(IELTS_SKILLS))...`.

**Quyết định thiết kế:** Khai báo hai schema/helper dùng chung ngay sau `IELTS_SKILLS` trong `packages/api/src/contracts.ts` để `syllabusCreateSchema` và `duplicateSyllabusSchema` dùng chung một nguồn chân lý (không làm thay đổi hành vi validate hiện tại của `syllabusCreateSchema`):

```ts
export const classTypeSchema = z.enum(CLASS_TYPES);

export const syllabusSkillsSchema = z
	.array(z.enum(IELTS_SKILLS))
	.max(IELTS_SKILLS.length)
	.refine((skills) => new Set(skills).size === skills.length, {
		message: "Kỹ năng không được trùng lặp",
	});
```

### 2.2. Hằng số giới hạn & Helper gợi ý tên bản sao an toàn

Đặt trong `packages/api/src/contracts.ts` để cả Web UI và test dùng chung:

```ts
export const SYLLABUS_NAME_MAX_LENGTH = 500;
export const SYLLABUS_LEVEL_MAX_LENGTH = 120;
export const SYLLABUS_DESCRIPTION_MAX_LENGTH = 10_000;
export const SYLLABUS_DUPLICATE_SUFFIX = " (Bản sao)";

/**
 * Tạo tên gợi ý `${sourceName} (Bản sao)` cắt an toàn trong giới hạn 500 ký tự,
 * không cắt đôi cặp UTF-16 surrogate (emoji) và không để đuôi khoảng trắng thừa.
 */
export function buildDuplicateSyllabusName(sourceName: string): string {
	const base = sourceName.trim();
	if (base.length === 0) {
		return `Giáo trình${SYLLABUS_DUPLICATE_SUFFIX}`;
	}
	if (base.length + SYLLABUS_DUPLICATE_SUFFIX.length <= SYLLABUS_NAME_MAX_LENGTH) {
		return `${base}${SYLLABUS_DUPLICATE_SUFFIX}`;
	}
	let cutoff = SYLLABUS_NAME_MAX_LENGTH - SYLLABUS_DUPLICATE_SUFFIX.length;
	if (cutoff > 0) {
		const lastCode = base.charCodeAt(cutoff - 1);
		// Tránh cắt đôi UTF-16 high surrogate (0xD800..0xDBFF).
		if (lastCode >= 0xd800 && lastCode <= 0xdbff) {
			cutoff -= 1;
		}
	}
	const prefix = base.slice(0, cutoff).trimEnd();
	return `${prefix}${SYLLABUS_DUPLICATE_SUFFIX}`;
}
```

### 2.3. Request & Response Schemas

```ts
/**
 * Nhân bản một syllabus template thành template độc lập mới (Gap-3).
 * `name` bắt buộc; `type`, `level`, `skills`, `description` là tùy chọn
 * (vắng mặt = kế thừa từ template gốc, có mặt = ghi đè trên bản sao).
 */
export const duplicateSyllabusSchema = z
	.object({
		name: z
			.string()
			.trim()
			.min(1, "Vui lòng nhập tên syllabus")
			.max(
				SYLLABUS_NAME_MAX_LENGTH,
				`Tên syllabus tối đa ${SYLLABUS_NAME_MAX_LENGTH} ký tự`,
			),
		type: classTypeSchema.optional(),
		level: z
			.string()
			.trim()
			.max(
				SYLLABUS_LEVEL_MAX_LENGTH,
				`Trình độ tối đa ${SYLLABUS_LEVEL_MAX_LENGTH} ký tự`,
			)
			.optional(),
		skills: syllabusSkillsSchema.optional(),
		description: z
			.string()
			.trim()
			.max(
				SYLLABUS_DESCRIPTION_MAX_LENGTH,
				`Mô tả tối đa ${SYLLABUS_DESCRIPTION_MAX_LENGTH} ký tự`,
			)
			.optional(),
	})
	.strict()
	.superRefine((input, ctx) => {
		if (
			input.type === "ielts" &&
			input.skills !== undefined &&
			input.skills.length === 0
		) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus IELTS cần ít nhất một kỹ năng",
			});
		}
		if (
			input.type === "communication" &&
			input.skills !== undefined &&
			input.skills.length > 0
		) {
			ctx.addIssue({
				code: "custom",
				path: ["skills"],
				message: "Syllabus Giao tiếp không chọn kỹ năng",
			});
		}
	});
export type DuplicateSyllabusInput = z.infer<typeof duplicateSyllabusSchema>;

export const duplicateSyllabusResponseSchema = z
	.object({
		ok: z.literal(true),
		id: z.string().min(1),
	})
	.strict();
export type DuplicateSyllabusResponse = z.infer<
	typeof duplicateSyllabusResponseSchema
>;
```

**Lý do thiết kế `.optional()` trên `type`, `level`, `skills`, `description`:**
- Web UI (`DuplicateSyllabusModal`) điền sẵn và gửi cả 5 trường (`name`, `type`, `level`, `skills`, `description`) để người dùng chỉnh bất kỳ trường nào trước khi lưu.
- Caller API/test chỉ muốn đổi tên (`{ name: "Bản sao" }`) vẫn gọi được mà không cần tự fetch và lặp lại toàn bộ metadata gốc.
- `.strict()` chặn tuyệt đối các field server sở hữu (`id`, `orgId`, `classId`, `sourceTemplateId`, `totalLessons`, `modules`, `createdAt`).
- Nếu caller gửi partial (ví dụ chỉ gửi `type: "ielts"` mà template gốc là `"communication"` có `skills: "[]"`, hoặc chỉ gửi `skills: []` trên template gốc `"ielts"`), bước `resolveDuplicateMetadata` trên server sẽ **re-validate bất biến chéo sau khi merge với bản gốc** và trả `400 { error: "invalid body" }` nếu không hợp lệ.

### 2.4. Ma trận HTTP Status & Error Contract

| HTTP Status | Payload JSON | Điều kiện phát sinh |
|---|---|---|
| `201` | `{ ok: true, id: string }` | Nhân bản thành công (`DuplicateSyllabusResponse`) |
| `400` | `{ error: "invalid json" }` | Body không parse được JSON |
| `400` | `{ error: "invalid body" }` | Vi phạm `duplicateSyllabusSchema` (tên rỗng/`>500`, thừa field `.strict()`, hoặc xung đột `type` ↔ `skills` kể cả sau khi merge với template gốc) |
| `401` | `{ error: "unauthorized" }` | Thiếu phiên đăng nhập (`kernelCtx` vắng) |
| `403` | `{ error: "origin not allowed" }` / `{ error: ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP }` | Thiếu/sai `Origin` CSRF guard hoặc tài khoản student |
| `404` | `{ error: "syllabus not found" }` | `:id` không tồn tại, thuộc org khác, hoặc là bản copy của lớp (`class_id IS NOT NULL`) |
| `415` | `{ error: "content-type must be application/json" }` | `Content-Type` không phải `application/json` |
| `422` | `{ error: "Template quá lớn để nhân bản.", code: "CURRICULUM_TEMPLATE_TOO_LARGE" }` | `modules.length + lessons.length + links.length > 500` |
| `422` | `{ error: "material-not-found", materialId: string, code: "CURRICULUM_MATERIAL_NOT_FOUND" }` | Liên kết tài liệu ngân hàng trên template gốc trỏ tới tài liệu không tồn tại / khác org (pre-check hoặc FK race khi `db.batch`) |

---

## 3. Thiết kế Server Endpoint & Batch Helper

### 3.1. Route & Middleware (`apps/server/src/routes/syllabus.ts`)

- Đăng ký trong `syllabusRoutes(deps)` (ngay cạnh `replace-content` và `remove`, `apps/server/src/routes/syllabus.ts:1789-1794`):
  ```ts
  routes.post("/syllabus-templates/:id/duplicate", (c) =>
  	duplicateTemplateHandler(c),
  );
  ```
- Vì `kernelRoutes` mount `kernel.route("/", syllabusRoutes(deps))` sau middleware guard (`apps/server/src/routes/kernel.ts:320-337`, `L6576`), route này tự động thừa hưởng:
  1. Xác thực phiên & org bootstrap (`kernelCtx` trong `app.ts`, chặn student role).
  2. CSRF `Origin` allowlist (`allowedOrigins.includes(origin)` → `403`).
  3. Bắt buộc `Content-Type: application/json` cho `POST` (`415`).
  4. Dùng `readBody(c, duplicateSyllabusSchema)` sẵn có tại `apps/server/src/routes/syllabus.ts:211-228` để giữ đồng nhất format `400`.

### 3.2. Cảnh báo & Nâng cấp bắt buộc trên `selectTemplateTree` (`apps/server/src/lib/syllabus-curriculum.ts:381-437`)

> **Phát hiện rủi ro kỹ thuật quan trọng (D1 100 bind-parameter limit):**
> Hiện tại `selectTemplateTree` (`apps/server/src/lib/syllabus-curriculum.ts:396-435`) tải `lessons` bằng `inArray(syllabusLesson.moduleId, modules.map((m) => m.id))` và tải `links` bằng `inArray(syllabusLessonMaterial.syllabusLessonId, lessons.map((l) => l.id))` **không chia chunk**.
> Trong khi `MAX_IMPORT_NODES = 500` cho phép một template có tới >100 bài học (ví dụ 200 bài học + 200 links = 400+ node, hoàn toàn hợp lệ với `duplicate` vì không bị trần `52` buổi của lớp!), SQLite/Cloudflare D1 giới hạn tối đa ~100 bind variables mỗi câu SQL. Khi `lessons.length >= 100`, `inArray(...)` hiện tại sẽ ném lỗi `D1_ERROR: too many SQL variables`.

**Giải pháp trong `selectTemplateTree`:** Chuyển 3 truy vấn đọc sang `INNER JOIN` lọc trực tiếp theo `syllabusModule.syllabusId = templateId` và gói vào **một `db.batch([...])` đọc duy nhất** (giảm 3 round-trip xuống 1, giữ nguyên snapshot đọc nhất quán, chỉ dùng 2–4 bind parameters cho mọi kích thước template tới 500+ node):

```ts
export async function selectTemplateTree(
	db: Db,
	templateId: string,
	orgId: string,
) {
	const [modules, lessonRows, links] = await db.batch([
		db
			.select()
			.from(syllabusModule)
			.where(
				and(
					eq(syllabusModule.syllabusId, templateId),
					eq(syllabusModule.orgId, orgId),
				),
			)
			.orderBy(asc(syllabusModule.position), asc(syllabusModule.createdAt)),
		db
			.select({ lesson: syllabusLesson })
			.from(syllabusLesson)
			.innerJoin(
				syllabusModule,
				and(
					eq(syllabusModule.id, syllabusLesson.moduleId),
					eq(syllabusModule.orgId, syllabusLesson.orgId),
				),
			)
			.where(
				and(
					eq(syllabusModule.syllabusId, templateId),
					eq(syllabusModule.orgId, orgId),
					eq(syllabusLesson.orgId, orgId),
				),
			)
			.orderBy(asc(syllabusLesson.position), asc(syllabusLesson.createdAt)),
		db
			.select({
				syllabusLessonId: syllabusLessonMaterial.syllabusLessonId,
				materialId: syllabusLessonMaterial.materialId,
				position: syllabusLessonMaterial.position,
			})
			.from(syllabusLessonMaterial)
			.innerJoin(
				syllabusLesson,
				and(
					eq(syllabusLesson.id, syllabusLessonMaterial.syllabusLessonId),
					eq(syllabusLesson.orgId, syllabusLessonMaterial.orgId),
				),
			)
			.innerJoin(
				syllabusModule,
				and(
					eq(syllabusModule.id, syllabusLesson.moduleId),
					eq(syllabusModule.orgId, syllabusLesson.orgId),
				),
			)
			.where(
				and(
					eq(syllabusModule.syllabusId, templateId),
					eq(syllabusModule.orgId, orgId),
					eq(syllabusLesson.orgId, orgId),
					eq(syllabusLessonMaterial.orgId, orgId),
				),
			)
			.orderBy(
				asc(syllabusLessonMaterial.position),
				asc(syllabusLessonMaterial.createdAt),
			),
	]);
	const lessons = lessonRows.map((row) => row.lesson);
	return { modules, lessons, links };
}
```

- Kiểu trả về `{ modules, lessons, links }` và thứ tự `ORDER BY` giữ nguyên 100%, hoàn toàn tương thích ngược với `importCurriculumHandler`, `syncCurriculumHandler`, và `kernel.ts`.
- Riêng ghi batch `buildDuplicateTemplateBatch` tạo tối đa `1 + 500 = 501` câu `INSERT` trong một `db.batch`: kiểm tra giới hạn D1 — mỗi `INSERT` bảng `syllabus_module` (7 cột), `syllabus_lesson` (10 cột), `syllabus_lesson_material` (5 cột) chỉ dùng tối đa 10 bind params/statement, hoàn toàn nằm dưới trần SQLite/D1. Nếu muốn dự phòng cứng, giữ nguyên ngưỡng `MAX_IMPORT_NODES = 500` đồng nhất với `importCurriculumHandler` (`syllabus.ts:721`) và `syncCurriculumHandler` (`syllabus.ts:1596`).

### 3.3. Helper `buildDuplicateTemplateBatch` (`apps/server/src/lib/syllabus-curriculum.ts`)

```ts
export interface DuplicateTemplateMetadata {
	name: string;
	type: ClassType;
	level: string;
	skills: readonly string[];
	description: string;
}

/**
 * Deep-copy một syllabus template thành một template độc lập mới (Gap-3):
 * - Cấp UUID mới cho syllabus, toàn bộ module và lesson.
 * - Đặt classId = null, sourceTemplateId = null (bắt đầu với 0 lớp đang dùng).
 * - Giữ nguyên position, kind, objectives, materials, module/lesson createdAt;
 *   đặt lại status = "upcoming" cho mọi bài học.
 * - Remap syllabusLessonId trên syllabus_lesson_material, giữ materialId & position,
 *   bỏ qua an toàn link mồ côi.
 */
export function buildDuplicateTemplateBatch(
	db: Db,
	input: {
		metadata: DuplicateTemplateMetadata;
		modules: (typeof syllabusModule.$inferSelect)[];
		lessons: (typeof syllabusLesson.$inferSelect)[];
		links?: {
			syllabusLessonId: string;
			materialId: string;
			position: number;
		}[];
		orgId: string;
		now?: Date;
	},
): {
	syllabusId: string;
	statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]];
} {
	const { metadata, orgId } = input;
	const syllabusId = crypto.randomUUID();
	const createdAt = input.now ?? new Date();
	const orderedLessons = flattenSyllabusLessons(input.modules, input.lessons);

	const statements: [BatchItem<"sqlite">, ...BatchItem<"sqlite">[]] = [
		db.insert(syllabus).values({
			id: syllabusId,
			orgId,
			name: metadata.name,
			level: normalizeClassLevel(metadata.type, metadata.level),
			type: metadata.type,
			skills: JSON.stringify(
				metadata.type === "communication" ? [] : metadata.skills,
			),
			description: metadata.description,
			totalLessons: orderedLessons.length,
			createdAt,
			classId: null,
			sourceTemplateId: null,
		}),
		...buildTreeInsertStatements(db, {
			syllabusId,
			orgId,
			modules: input.modules,
			lessons: orderedLessons,
			links: input.links,
			statusForLesson: () => "upcoming",
		}),
	];
	return { syllabusId, statements };
}
```

**Lưu ý chi tiết:**
- Sử dụng `flattenSyllabusLessons(input.modules, input.lessons)` trước khi truyền vào `buildTreeInsertStatements` để: (a) chỉ sao chép bài học thực sự thuộc các module của template (chống bài mồ côi), và (b) gán `totalLessons = orderedLessons.length` khớp chính xác 100% số bài thực tế.
- `buildTreeInsertStatements` (`apps/server/src/lib/syllabus-curriculum.ts:148-210`) hiện có sẵn:
  - Tạo `moduleIds` và `lessonIds` UUID mới.
  - Chèn `syllabusModule` giữ `title`, `description`, `position`, `createdAt`.
  - Chèn `syllabusLesson` giữ `title`, `objectives`, `materials`, `kind`, `position`, `createdAt` và đặt `status: statusForLesson(l)` (`"upcoming"`).
  - Chèn `syllabusLessonMaterial` qua `lessonIds.get(link.syllabusLessonId)`; nếu `undefined` (link mồ côi) thì `return []` để bỏ qua an toàn.

### 3.4. Luồng chi tiết `duplicateTemplateHandler` (`apps/server/src/routes/syllabus.ts`)

1. **Auth:** `const ctx = c.get("kernelCtx"); if (!ctx) return unauthorized(c);`
2. **Validate Body:** `const body = await readBody(c, duplicateSyllabusSchema); if (!body.ok) return body.response;`
3. **Lookup nguồn qua `findTemplate`:**
   - `const id = c.req.param("id");` → nếu `undefined` trả `404 { error: "syllabus not found" }`.
   - `const tpl = await findTemplate(db, id, ctx.orgId);` (`WHERE id = :id AND org_id = :orgId AND class_id IS NULL`).
   - Nếu `!tpl` → trả `404 { error: "syllabus not found" }` (che cả trường hợp không tồn tại, khác org, hoặc id là bản copy của lớp — anti-oracle nhất quán với `replaceContentHandler`, `removeTemplateHandler`, `importCurriculumHandler`).
4. **Merge & Validate Metadata sau hợp nhất (`resolveDuplicateMetadata`):**
   - `const sourceType: ClassType = tpl.type === "communication" ? "communication" : "ielts";`
   - `const resolvedType: ClassType = input.type ?? sourceType;`
   - Parse `tpl.skills` bằng helper an toàn (lọc hợp lệ theo `IELTS_SKILLS`, dedupe giữ thứ tự; nếu JSON hỏng thì fallback `[]`).
   - `const resolvedSkills = input.skills !== undefined ? input.skills : resolvedType === "communication" ? [] : sourceSkills;`
   - Kiểm tra bất biến sau merge:
     - Nếu `resolvedType === "ielts" && resolvedSkills.length === 0` → `return c.json({ error: "invalid body" }, 400);`
     - Nếu `resolvedType === "communication" && resolvedSkills.length > 0` → `return c.json({ error: "invalid body" }, 400);`
   - `const resolvedLevel = normalizeClassLevel(resolvedType, input.level !== undefined ? input.level : tpl.level);`
   - `const resolvedDescription = input.description !== undefined ? input.description : tpl.description;`
   *(Cẩn trọng thêm: kiểm tra độ dài `resolvedLevel <= 120` và `resolvedDescription <= 10_000` sau khi fallback từ DB nếu dữ liệu legacy vượt giới hạn? Với dữ liệu đọc từ DB nguồn thì giữ nguyên tương thích dữ liệu cũ giống `buildImportBatch` — không tự động reject template cũ của chính giáo viên.)*
5. **Tải cây nguồn & kiểm soát ngưỡng 500 node:**
   - `const tree = await selectTemplateTree(db, tpl.id, ctx.orgId);`
   - Kiểm tra `if (tree.modules.length + tree.lessons.length + tree.links.length > MAX_IMPORT_NODES)`:
     ```ts
     return c.json(
     	{
     		error: "Template quá lớn để nhân bản.",
     		code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE,
     	},
     	422,
     );
     ```
   - **Không** áp dụng `lessonCount === 0` (`CURRICULUM_EMPTY_TEMPLATE`) hay `lessonCount > 52` (`CURRICULUM_TOO_MANY_LESSONS`) — những guard đó chỉ dành cho lịch học của lớp, không phải template độc lập.
6. **Pre-check tài liệu ngân hàng:**
   - Lọc link thuộc cây bài học hợp lệ:
     ```ts
     const orderedLessons = flattenSyllabusLessons(tree.modules, tree.lessons);
     const copiedLessonIdSet = new Set(orderedLessons.map((l) => l.id));
     const validLinks = tree.links.filter((link) =>
     	copiedLessonIdSet.has(link.syllabusLessonId),
     );
     ```
   - Gọi `const missingMaterial = await findMissingLinkedMaterial(db, ctx.orgId, validLinks);` (tái dùng `findExistingMaterialIds` chunk `50` tại `apps/server/src/lib/syllabus-curriculum.ts:439-465`).
   - Nếu `missingMaterial !== undefined`:
     ```ts
     return c.json(
     	{
     		error: "material-not-found",
     		materialId: missingMaterial,
     		code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
     	},
     	422,
     );
     ```
7. **Tạo & thực thi Batch nguyên tử (kèm ADR-2 FK Race Guard):**
   - `const { syllabusId, statements } = buildDuplicateTemplateBatch(db, { metadata, modules: tree.modules, lessons: orderedLessons, links: validLinks, orgId: ctx.orgId, now: deps.now ? deps.now() : new Date() });`
   - Thực thi `await db.batch(statements)` trong `try / catch` (chi tiết tại mục 3.6).
   - Thành công → `return c.json({ ok: true, id: syllabusId } satisfies DuplicateSyllabusResponse, 201);`

### 3.5. Kiểm chứng Thứ tự Sort trong Kernel Snapshot (`apps/server/src/routes/kernel.ts` → `apps/server/src/routes/snapshot.ts`)

`GET /api/kernel` tại `apps/server/src/routes/kernel.ts:644-653` gọi `loadSnapshot(deps.getDb(), ctx.orgId, ...)` trong `apps/server/src/routes/snapshot.ts`. Thứ tự truy vấn các bảng syllabus trong `loadSnapshot` (`snapshot.ts:377-391`, `526-552`) hoạt động như sau:

| Bảng | Order By trong `loadSnapshot` | Ảnh hưởng với bản sao |
|---|---|---|
| `syllabus` | `asc(syllabus.createdAt)` (`snapshot.ts:381`) | Bản sao nhận `createdAt = now` mới (`deps.now ? deps.now() : new Date()`) nên xuất hiện mới sau các template cũ; không làm xáo trộn `createdAt` của bản gốc. |
| `syllabus_module` | `asc(syllabusModule.position), asc(syllabusModule.createdAt)` (`snapshot.ts:386`) | `buildTreeInsertStatements` giữ nguyên cả `m.position` lẫn `m.createdAt` từ bản gốc → thứ tự module được bảo toàn **100%**, kể cả trường hợp dữ liệu cũ có trùng `position`. |
| `syllabus_lesson` | `asc(syllabusLesson.position), asc(syllabusLesson.createdAt)` (`snapshot.ts:391`) | `buildTreeInsertStatements` giữ nguyên cả `l.position` lẫn `l.createdAt` từ bản gốc → thứ tự bài học trong từng module bảo toàn **100%**. |
| `syllabus_lesson_material` | `asc(syllabusLessonMaterial.syllabusLessonId), asc(syllabusLessonMaterial.position), asc(syllabusLessonMaterial.createdAt)` (`snapshot.ts:548-552`) | Giữ nguyên `link.position` (`0..n-1`) và chèn tuần tự theo mảng `validLinks` đã sort từ `selectTemplateTree` → giữ nguyên **100%** thứ tự tài liệu ngân hàng trên mỗi bài học. |
| `totalLessons` | Ghi `orderedLessons.length` vào DB; `mapSyllabi` (`apps/web/src/lib/repos/syllabus.ts:64`) cũng recompute `row.modules.reduce((sum, m) => sum + m.lessons.length, 0)` | Giá trị DB và giá trị UI khớp tuyệt đối (`100%`). |

### 3.6. ADR-2: Xử lý Race Condition / Lỗi `FOREIGN KEY` trên `syllabus_lesson_material`

- **Bối cảnh:** Giữa thời điểm `findMissingLinkedMaterial` (hoặc `selectTemplateTree`) chạy và thời điểm `db.batch(statements)` thực thi, một giáo viên khác trong org có thể xóa mất tài liệu ngân hàng `material.id` (nếu tài liệu đó không gắn với buổi học lớp mà chỉ gắn với template chưa khóa, hoặc do thao tác đồng thời). Vì `syllabus_lesson_material.material_id` có FK `NO ACTION` trỏ tới `material.id`, `db.batch` sẽ rollback và ném lỗi `FOREIGN KEY constraint failed`.
- **Các phương án cân nhắc:**
  - *Phương án A (tự lọc bỏ âm thầm khi lỗi FK và retry):* Nếu chỉ có một số tài liệu vừa bị xóa thì bỏ qua link đó và chèn lại. **Nhược điểm:** (1) gây mất dữ liệu âm thầm (giáo viên tưởng bản sao có đủ tài liệu đính kèm nhưng bị rỗng một phần mà không hề được báo); (2) lệch chuẩn với `importCurriculumHandler` (`syllabus.ts:1115-1131`, `1328-1345`), `syncCurriculumHandler` (`syllabus.ts:1693-1710`) và `syllabus-content-routes.ts:92-115`; (3) cần retry vòng lặp phức tạp.
  - *Phương án B (Chốt):* **Pre-check `findMissingLinkedMaterial` + Catch lỗi `FOREIGN KEY` sau `db.batch` trả `422 CURRICULUM_MATERIAL_NOT_FOUND` (kèm `materialId` đầu tiên bị thiếu).**
- **Lý do chốt Phương án B:**
  1. Nhất quán hoàn toàn với mọi endpoint curriculum/material khác trong cùng file `syllabus.ts`.
  2. Atomicity đảm bảo `db.batch` rollback toàn bộ (`syllabus`, `syllabus_module`, `syllabus_lesson`, `syllabus_lesson_material`) nên không để lại template dở dang.
  3. Giáo viên nhận thông báo tiếng Việt rõ ràng thay vì phát hiện thiếu tài liệu sau này.
- **Lưu ý triển khai Drizzle / libsql error chain:**
  `isRollbackableConstraintError` (`apps/server/src/routes/holidays.ts:803-806`) chỉ kiểm tra `err.message`, trong khi Drizzle bọc lỗi SQLite/libsql vào `err.cause` (`DrizzleQueryError`, như test đã ghi nhận ở `apps/server/src/routes/courses.test.ts:591`). Cần kiểm tra cả chuỗi `cause` bằng `isSqliteForeignKeyError(err)` (`apps/server/src/lib/course-catalog.ts:161-163`):
  ```ts
  try {
  	await db.batch(statements);
  } catch (err: unknown) {
  	const isConstraint =
  		isRollbackableConstraintError(err) ||
  		(err instanceof Error && isRollbackableConstraintError(err.cause)) ||
  		isSqliteForeignKeyError(err);
  	if (isConstraint && isSqliteForeignKeyError(err) && validLinks.length > 0) {
  		const missing = await findMissingLinkedMaterial(db, ctx.orgId, validLinks);
  		if (missing !== undefined) {
  			return c.json(
  				{
  					error: "material-not-found",
  					materialId: missing,
  					code: CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND,
  				},
  				422,
  			);
  		}
  	}
  	throw err;
  }
  ```
- **Trường hợp template gốc bị xóa đồng thời giữa lúc đọc và lúc batch:** Vì bản sao không chứa FK trỏ về `tpl.id` (`sourceTemplateId = null`, `classId = null`), batch không lỗi FK từ template gốc. Nếu muốn báo 404 khi gốc vừa bị xóa trước khi ghi, không cần vì dữ liệu cây đã được snapshot nhất quán ở bước 5 và bản sao được tạo độc lập; trường hợp thao tác sau khi gốc đã xóa trước lúc request thì bước 3 `findTemplate` đã trả `404`.

---

## 4. Web Command Bus, Store & Tích hợp UI

### 4.1. Khai báo Action trên Command Bus (`apps/web/src/lib/data-actions.ts`)

Thêm vào union `KernelAction` (`apps/web/src/lib/data-actions.ts:30-506`), đặt ngay dưới `delete-syllabus` (`L262-267`):

```ts
| {
		/** Nhân bản một syllabus template thành template độc lập mới (Gap-3). */
		type: "duplicate-syllabus";
		syllabusId: string;
		payload: DuplicateSyllabusInput;
  }
```

- Kiểu `DuplicateSyllabusInput` import từ `@teacher-os/api/contracts`.
- `apps/web/src/lib/data-store-reducer.ts:427` có nhánh `default: return state;` nên không gây lỗi compile trong reducer fixture.

### 4.2. Ánh xạ Transport & Bus (`apps/web/src/lib/repos/kernel.ts`)

1. **Trong `kernelCommand(action)` (`apps/web/src/lib/repos/kernel.ts:45-480`):**
   ```ts
   case "duplicate-syllabus":
   	return {
   		path: `/api/syllabus-templates/${encodeURIComponent(action.syllabusId)}/duplicate`,
   		body: {
   			name: action.payload.name,
   			...(action.payload.type !== undefined
   				? { type: action.payload.type }
   				: {}),
   			...(action.payload.level !== undefined
   				? { level: action.payload.level }
   				: {}),
   			...(action.payload.skills !== undefined
   				? { skills: action.payload.skills }
   				: {}),
   			...(action.payload.description !== undefined
   				? { description: action.payload.description }
   				: {}),
   		},
   	};
   ```
   - Dùng `encodeURIComponent(action.syllabusId)` theo chuẩn phòng thủ của các route mới (`update-class`, `import-curriculum`, `set-lesson-attendance`).
   - `method` mặc định là `"POST"` (`postKernelCommand` tại `kernel.ts:938`).
   - Chỉ truyền các key được định nghĩa (`!== undefined`) để khớp `.strict()` của `duplicateSyllabusSchema`.

2. **Kết quả trả về (`KernelCommandResult`) & Làm mới Snapshot:**
   - `parseWriteEnvelope` (`kernel.ts:817-861`, cụ thể L823) đã bóc `id` từ `{ ok: true, id }` và truyền vào `KernelCommandResult` (`{ kind: "refreshed", id }` hoặc `{ kind: "committed", id }`).
   - **Không** đưa `"duplicate-syllabus"` vào `SIDE_QUERY_EXEMPT_ACTION_TYPES` (`kernel.ts:1290-1319`; giữ nguyên `size === 24` được test tại `kernel.test.ts:1906`).
   - Khi `createKernelCommandBus.run` thực thi, sau khi `POST` trả `201 { ok: true, id }`, bus **tự động `await deps.refetch(action)`** (tối đa `REFRESH_ATTEMPTS = 2` lần tại `kernel.ts:1408, 1495-1510`) cập nhật query `["kernel"]` trước khi resolve `{ kind: "refreshed", id }`.

### 4.3. Hook thực thi & Chống Stale-Store 404

- **Làm rõ hook hiện có trong repo:** File `apps/web/src/lib/use-kernel-action.ts` **không tồn tại** trong repository; hai hook hiện hữu là:
  - `useKernelFormSubmit` (`apps/web/src/lib/use-kernel-form-submit.ts`) — chuẩn bắt buộc cho **mọi form modal** (`AddSyllabusModal`, `EditClassModal`, `ImportSyllabusModal`, `SyncCurriculumModal`), cung cấp `saving`, double-submit guard, `error`, `failureError`, `notice` (`committed`/`unknown`/`reconcile-failed`), `submitBlocked`, `run`, `reconcile`, `reset`.
  - `useDirectKernelAction` (`apps/web/src/lib/use-direct-kernel-action.ts`) — chỉ dùng cho thao tác một bấm không có modal form (`DeleteSyllabusButton`, overwrite confirm).
- **Quyết định:** `DuplicateSyllabusModal` sử dụng `useKernelFormSubmit()`.

**Quy tắc điều hướng an toàn chống Stale-Store 404:**
1. Route chi tiết `apps/web/src/routes/_auth/syllabus/$syllabusId.tsx:74-79` đọc `useTemplates()` từ store và ném `notFound()` ngay lập tức nếu `sy` chưa có trong snapshot.
2. Khi `result?.kind === "refreshed"` và có `result.id`: store đã chứa bản sao mới → đóng modal, reset form, hiển thị toast thành công (`toast.success("Đã nhân bản syllabus.")` hoặc copy đã thống nhất với UI/UX), và điều hướng `navigate({ to: "/syllabus/$syllabusId", params: { syllabusId: result.id } })`.
3. Khi `result?.kind === "committed"`: bản sao đã lưu ở server nhưng refetch snapshot thất bại → lưu `committedIdRef.current = result.id ?? null`, **tuyệt đối KHÔNG đóng modal hay điều hướng**. Modal hiển thị `<KernelSubmitNotice>` (`submitBlocked = true` ngăn người dùng bấm Lưu lần 2 tạo thêm bản sao trùng). Khi người dùng bấm đối soát và `await reconcile()` trả `true`:
   - Đóng modal, và nếu `committedIdRef.current` khác rỗng thì điều hướng tới `/syllabus/$syllabusId` với id đó (lúc này snapshot chắc chắn đã fresh).
4. Khi `result?.kind === "definite-failure"` (`4xx`): giữ nguyên form + dữ liệu đã nhập, mapping lỗi tiếng Việt cụ thể theo `failureError`:
   - `404` (`syllabus not found`): `"Giáo trình gốc không còn tồn tại. Dữ liệu đã được tải lại."` + gọi `void refresh()` để cập nhật danh sách.
   - `422` + `CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_TEMPLATE_TOO_LARGE`: `"Giáo trình quá lớn (vượt giới hạn 500 mục) nên không thể nhân bản."`
   - `422` + `CURRICULUM_IMPORT_ERROR_CODES.CURRICULUM_MATERIAL_NOT_FOUND`: `"Một số tài liệu đính kèm trong giáo trình gốc không còn tồn tại trong ngân hàng tài liệu."`
   - Khác: giữ `GENERIC_FAILURE_MESSAGE` từ `useKernelFormSubmit`.

### 4.4. Tích hợp UI Component & Ngăn xung đột Event

1. **Component mới đề xuất: `apps/web/src/components/modals/duplicate-syllabus-modal.tsx`**
   - Props:
     ```ts
     export interface DuplicateSyllabusModalProps {
     	open: boolean;
     	source: SyllabusTemplate | null;
     	onClose: () => void;
     	onDuplicated?: (newId: string) => void;
     }
     ```
   - **Prefill & Reset Lifecycle** (theo mẫu `EditClassModal` / `SyncCurriculumModal`):
     - Theo dõi `wasOpenRef` và `prevSourceIdRef`: mỗi khi modal chuyển từ đóng → mở hoặc đổi `source.id`, gọi `reset()` của `useKernelFormSubmit`, xóa `committedIdRef`, và prefill:
       - `name = buildDuplicateSyllabusName(source.name)`
       - `classType = source.type`
       - `level = normalizeClassLevel(source.type, source.level)`
       - `skills = source.type === "ielts" ? skillsFromTemplate(source.skills) : []`
       - `description = source.description`
   - **Bảo toàn giá trị `level` legacy:** dùng pattern `levelOptions` từ `apps/web/src/components/modals/edit-class-modal.tsx:256-262` (nếu `source.level` khác rỗng và không nằm trong `LEVEL_OPTIONS`, chèn vào đầu danh sách, đồng thời có `<option value="">Chưa chọn</option>` để không âm thầm ép `level` của template gốc sang `"Band 7.0"` khi mở modal).
   - **Validation phía client trước khi gửi:**
     - `name.trim().length === 0` → `"Vui lòng nhập tên syllabus."`
     - `classType === "ielts" && skills.length === 0` → `"Chọn ít nhất một kỹ năng."`
     - Khi chuyển sang `"communication"`: ẩn phần Trình độ (`classTypeUsesBand`) & Kỹ năng, gửi `level: ""` và `skills: []` (qua `normalizeClassLevel`).
   - **Hiển thị tóm tắt nội dung sẽ copy:** đọc trực tiếp từ `source.modules.length` module và `source.totalLessons` buổi học (tĩnh, read-only), kèm giải thích ngắn rằng tiến độ buổi học được đặt lại về sắp tới và các lớp đang dùng bản gốc không bị ảnh hưởng.
   - **Tuân thủ `DESIGN.md`:** Dùng token UI chuẩn (`Modal`, `Field`, `Input`, `Select`, `Textarea`, `ChipMulti` bọc trong `<div role="group" aria-label="...">`, `Button`), không hard-code hex, hỗ trợ Light/Dark và không tràn ngang ở 375px/768px/1440px.

2. **Điểm chạm 1 — Danh sách giáo trình (`apps/web/src/routes/_auth/syllabus/index.tsx`):**
   - Đặt nút `"Nhân bản"` (`Button variant="secondary" size="sm"`) ở hàng nút cuối mỗi card (`index.tsx:129-138`, cạnh `Badge` đang dùng và `DeleteSyllabusButton`), **luôn bật kể cả khi `inUse > 0`**.
   - **Pitfall propagation bắt buộc xử lý:** `<Card>` tại `index.tsx:78-99` có `role="button"`, `onClick`, và `onKeyDown` (`Enter`/`Space`) để điều hướng sang chi tiết, còn `<Modal>` render inline (không dùng portal). Vì vậy:
     1. Nút `"Nhân bản"` phải gọi `e.stopPropagation()` trong `onClick` và chặn `Enter`/`Space` bubble trong `onKeyDown` (tương tự `DeleteSyllabusButton` ở `delete-syllabus-button.tsx:30-35`).
     2. **Hoist `<DuplicateSyllabusModal>` ra ngoài vòng `.map()`** tại gốc `SyllabusRoute` (cùng cấp với `<AddSyllabusModal />` ở `index.tsx:144-150`), điều khiển bằng state `duplicateTarget: SyllabusTemplate | null`. Việc hoist ra ngoài `<Card>` vừa chỉ giữ 1 instance modal trong DOM vừa ngăn phím `Space`/`Enter` khi giáo viên gõ trong `<Input>`/`<Textarea>` của modal kích hoạt nhầm `onKeyDown` trên `<Card>`.

3. **Điểm chạm 2 — Chi tiết giáo trình (`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx`):**
   - Đặt nút `"Nhân bản"` (`Button variant="secondary" size="sm"`) vào `PageHead` prop `action` (`$syllabusId.tsx:163-178`).
   - Mount `<DuplicateSyllabusModal>` cho `sy`, truyền `onDuplicated={(id) => navigate({ to: "/syllabus/$syllabusId", params: { syllabusId: id } })}`.
   - **Pitfall state cục bộ khi nhảy giữa hai template trên cùng route:** Tại `$syllabusId.tsx:80`, đổi `<SyllabusDetail sy={sy} kernel={kernel} />` thành `<SyllabusDetail key={sy.id} sy={sy} kernel={kernel} />` để toàn bộ state cục bộ (`collapsed`, `importResult`, các modal đang mở) reset sạch khi điều hướng từ template gốc sang bản sao mới.

---

## 5. Review Bảo mật, Multi-Tenancy & Độ sẵn sàng

| Khía cạnh | Cơ chế bảo vệ | Điểm xác minh |
|---|---|---|
| **Xác thực & Role** | `kernelCtx` từ session middleware; student role bị chặn bởi app middleware (`403`) | `apps/server/src/routes/syllabus.ts`, `kernel.ts` |
| **CSRF & Content-Type** | `kernel.use("*")` kiểm `Origin` trong `allowedOrigins` (`403`) và `Content-Type: application/json` (`415`) | `apps/server/src/routes/kernel.ts:320-337` |
| **IDOR / Tenant Isolation** | `findTemplate(db, id, ctx.orgId)` khóa `eq(syllabus.orgId, ctx.orgId)` + `isNull(syllabus.classId)`; `selectTemplateTree` lọc `orgId` ở cả 3 bảng; `findExistingMaterialIds` lọc `eq(material.orgId, ctx.orgId)`. Lỗi 404 anti-oracle thống nhất cho id lạ, khác org, hoặc class copy | `apps/server/src/lib/syllabus-curriculum.ts:44-56, 381-465` |
| **Mass Assignment** | `duplicateSyllabusSchema.strict()` từ chối mọi key ngoài 5 trường metadata; `id`, `orgId`, `classId = null`, `sourceTemplateId = null`, `totalLessons`, `status = "upcoming"` do server ép hoàn toàn | `packages/api/src/contracts.ts`, `buildDuplicateTemplateBatch` |
| **Atomicity & Toàn vẹn FK** | Toàn bộ `INSERT` vào `syllabus`, `syllabus_module`, `syllabus_lesson`, `syllabus_lesson_material` nằm trong **một `db.batch`**. Nếu bất kỳ câu lệnh nào lỗi (kể cả FK `material_id`), SQLite/D1 rollback sạch 0 dòng lưu thừa | `apps/server/src/routes/syllabus.ts`, `lib/syllabus-curriculum.ts` |
| **DoS / Giới hạn D1** | Trần `MAX_IMPORT_NODES = 500` trên `modules + lessons + links` → `422`. `selectTemplateTree` dùng `INNER JOIN` thay `inArray` không chunk để tránh trần 100 bind vars của D1; `findExistingMaterialIds` đã chunk `50` | `apps/server/src/lib/syllabus-curriculum.ts:120, 439-465` |
| **Concurrency & Double-Submit** | Pre-check material + FK catch rollback trả `422`; `createKernelCommandBus.inFlight` dedupe action giống hệt đang chờ (`kernel.ts:1515-1522`); `useKernelFormSubmit` khóa `saving` + `submitBlocked` khi `committed`/`outcome-unknown` | `apps/web/src/lib/repos/kernel.ts:1514-1524`, `use-kernel-form-submit.ts:103` |

---

## 6. Kế hoạch Kiểm thử Chi tiết (Test Plan)

### 6.1. Contract Unit Tests (`@teacher-os/api`)
- **File:** `packages/api/src/duplicate-syllabus-contracts.test.ts` (hoặc bổ sung vào `packages/api/src/contracts.test.ts` — khuyến nghị tách file riêng theo mẫu `class-update-schema.test.ts`, `material-links-contracts.test.ts`).
- **Lệnh chạy:** `pnpm --filter @teacher-os/api test`
- **Test cases:**
  1. `duplicateSyllabusSchema` chấp nhận payload đầy đủ hợp lệ (`ielts` có `skills >= 1`, `communication` có `skills: []`) và payload tối giản chỉ có `{ name }`.
  2. Trim `name`, `level`, `description`; từ chối `name` rỗng / toàn khoảng trắng; từ chối `name > 500`, `level > 120`, `description > 10_000`.
  3. `.strict()` từ chối key lạ (`id`, `orgId`, `classId`, `sourceTemplateId`, `totalLessons`, `modules`).
  4. Ràng buộc chéo `type` ↔ `skills`: từ chối `type: "ielts", skills: []`; từ chối `type: "communication", skills: ["Writing"]`; từ chối `skills` trùng lặp (`["Writing", "Writing"]`); giữ hợp lệ khi chỉ gửi `{ name, type: "ielts" }` (không gửi `skills` để merge với bản gốc trên server).
  5. `duplicateSyllabusResponseSchema` xác thực `{ ok: true, id: "sy-1" }` và từ chối thiếu `ok` / `id` rỗng / thừa key.
  6. `buildDuplicateSyllabusName`:
     - Tên thường → `${trimmed} (Bản sao)`.
     - Tên có khoảng trắng đầu/cuối → trim trước khi ghép.
     - Tên rỗng → `"Giáo trình (Bản sao)"`.
     - Tên dài đúng `490` ký tự → kết quả đúng `500` ký tự.
     - Tên dài `500` ký tự ASCII → cắt an toàn còn `<= 500` và kết thúc bằng `" (Bản sao)"`.
     - Tên có emoji (cặp UTF-16 surrogate pair) đúng tại ranh giới cắt → không để lại high surrogate mồ côi (`/\uD800-\uDBFF/` đơn lẻ).

### 6.2. Server Unit & Integration Tests (`server`)
- **File:** `apps/server/src/duplicate-syllabus.test.ts` (dựng theo mẫu `apps/server/src/sync-curriculum.test.ts`: `@libsql/client` `file::memory:`, `PRAGMA foreign_keys = ON`, chạy `migrate` thật từ `packages/db/src/migrations`, `buildApp`).
- **Lệnh chạy:** `pnpm --filter server test`
- **Test cases:**
  1. **Deep-copy đầy đủ & Sort Order:** Template có nhiều module, nhiều bài học gồm đủ `kind` (`lesson`, `midterm`, `final`), `objectives`, `materials`, và `syllabus_lesson_material` links (nhiều tài liệu theo `position` `0, 1, 2`) → `POST /api/syllabus-templates/:id/duplicate` trả `201 { ok: true, id }`; truy vấn DB và `GET /api/kernel` xác nhận:
     - `classId === null`, `sourceTemplateId === null`, `totalLessons` bằng đúng số bài thực tế (kể cả khi `tpl.totalLessons` cũ trong DB bị lệch).
     - `createdAt` bản sao mới hơn bản gốc (test với `now` cố định).
     - Toàn bộ `module.id`, `lesson.id` là UUID mới hoàn toàn; `module.position`, `lesson.position`, `kind`, `objectives`, `materials` và thứ tự trên `/api/kernel` khớp 100%; `syllabus_lesson_material` remap đúng `syllabusLessonId`, giữ nguyên `materialId` và `position`.
  2. **Reset `status = "upcoming"`:** Seeding trực tiếp bài học trên template gốc có `status = "done"` và `"current"` → bản sao phải reset toàn bộ thành `"upcoming"`.
  3. **Metadata inherit & override:**
     - Chỉ gửi `{ name: "Copy 1" }` → giữ nguyên `type`, `level`, `skills`, `description` từ bản gốc.
     - Override toàn bộ trường (`ielts` → `communication` kèm `level: "Band 7.0"`) → `type = "communication"`, `level = ""` (`normalizeClassLevel`), `skills = "[]"`.
     - Chuyển `communication` → `ielts` mà không gửi `skills` (bản gốc rỗng skills) → trả `400 { error: "invalid body" }`.
  4. **Độc lập 2 chiều & Template đang được lớp sử dụng (`inUse > 0`):**
     - Template gốc đã được import vào `1` lớp (`classId = cl-1, sourceTemplateId = tpl.id`). Nhân bản template gốc vẫn trả `201`.
     - Template gốc giữ nguyên `1` lớp đang dùng; template bản sao có `0` lớp đang dùng (`classId = null`, không copy nào trỏ `sourceTemplateId = newId`).
     - Thêm/sửa/xóa bài trên bản sao và xóa hẳn bản sao hoặc xóa bản gốc → không ảnh hưởng lẫn nhau và không ảnh hưởng lớp `cl-1`.
  5. **Template rỗng & Template lớn > 52 bài (≤ 500 node):**
     - Template có `0` module, `0` bài → `201 { ok: true, id }`, `totalLessons = 0`.
     - Template có `2` module × `60` bài (`120` bài, tổng `122` node — lớn hơn giới hạn `52` buổi của lớp và `>= 100` bind params D1!) → `201` thành công, xác minh không dính trần 52 và `selectTemplateTree` không vượt giới hạn bind params SQLite/D1.
  6. **500-node guard (`MAX_IMPORT_NODES`):**
     - Tổng `modules + lessons + links === 500` → `201`.
     - Tổng `modules + lessons + links === 501` (ví dụ `200` modules + `200` lessons + `101` links) → `422 { code: "CURRICULUM_TEMPLATE_TOO_LARGE" }`, 0 row được ghi thêm.
  7. **Link mồ côi (`buildDuplicateTemplateBatch` unit test):** Gọi trực tiếp `buildDuplicateTemplateBatch` với 1 link trỏ `syllabusLessonId` không tồn tại trong cây → không lỗi batch, link mồ côi bị bỏ qua, các link hợp lệ được copy đủ.
  8. **404 Anti-oracle Guard:**
     - Id không tồn tại → `404`.
     - Id của bản copy thuộc lớp (`class_id IS NOT NULL`) → `404`.
     - Id template thuộc org khác (Teacher B) → `404`.
  9. **Auth / CSRF / Input Guards:** Unauthenticated → `401`; sai `Origin` → `403`; `Content-Type` không phải JSON → `415`; JSON hỏng → `400`; thừa field `.strict()` → `400`.
  10. **Missing Material Pre-check & FK Race Simulation:**
      - Link trên template nguồn trỏ tới `materialId` thuộc org khác (cross-org) → `422 { error: "material-not-found", materialId, code: "CURRICULUM_MATERIAL_NOT_FOUND" }`.
      - Mô phỏng FK race trên `db.batch` (wrapper `db` cho `db.batch` ném lỗi `FOREIGN KEY constraint failed` bọc trong `Error(..., { cause })` giống `DrizzleQueryError` sau khi xóa `material` giữa lúc pre-check và batch) → `422 { error: "material-not-found", materialId, code: "CURRICULUM_MATERIAL_NOT_FOUND" }`, toàn bộ `syllabus`/`module`/`lesson` rollback sạch (0 row mới tồn tại trong DB).

### 6.3. Web Unit & Component Tests (`web`)
- **Lệnh chạy:** `pnpm --filter web test`
- **Các file & test cases:**
  1. `apps/web/src/lib/repos/kernel-command.test.ts`:
     - `kernelCommand` cho `"duplicate-syllabus"` encode `:id` (`"sy-1/special"` → `"/api/syllabus-templates/sy-1%2Fspecial/duplicate"`), method mặc định `POST`, body strict chỉ gồm trường đã cung cấp.
     - `createKernelCommandBus.run` nhận `{ ok: true, id: "sy-dup" }` → gọi `refetch` và trả `{ kind: "refreshed", id: "sy-dup" }`; khi `refetch` thất bại 2 lần trả `{ kind: "committed", id: "sy-dup" }`.
  2. `apps/web/src/components/modals/duplicate-syllabus-modal.test.tsx` (dùng `renderWithKernel` + `startKernelServer` từ `apps/web/src/test/kernel-harness.tsx`):
     - Prefill đúng `${source.name} (Bản sao)` (cắt `<= 500`), `type`, `level` (bao gồm cả giá trị legacy không nằm trong `LEVEL_OPTIONS` và giá trị rỗng `""`), `skills`, `description`, số lượng module/buổi tóm tắt.
     - Đổi `ielts` ↔ `communication` ẩn/hiện Trình độ & Kỹ năng; validation khi để trống tên hoặc bỏ hết kỹ năng IELTS.
     - Gửi thành công (`refreshed`) → snapshot chứa template mới, đóng modal và gọi `onDuplicated(newId)`.
     - Mô phỏng `refetch` lỗi (`committed`) → không gọi `onDuplicated`, hiện `KernelSubmitNotice`, khóa nút submit lặp; bấm đối soát thành công (`reconcile`) → đóng modal và gọi `onDuplicated(newId)`.
     - Server trả `404` / `422 CURRICULUM_TEMPLATE_TOO_LARGE` / `422 CURRICULUM_MATERIAL_NOT_FOUND` → giữ nguyên input trên form và hiện thông báo tiếng Việt chính xác.
  3. `apps/web/src/routes/_auth/syllabus/index.test.tsx` (mới hoặc mở rộng) & `apps/web/src/routes/_auth/syllabus/$syllabusId.test.tsx`:
     - Card trên `/syllabus` hiển thị nút `"Nhân bản"` kể cả khi `inUse > 0` (trong khi nút `"Xóa"` disabled); click/Enter/Space mở modal mà không điều hướng nhầm; gõ Space trong ô tên không trigger card navigation.
     - Trên `/syllabus/$syllabusId`, bấm `"Nhân bản"` mở modal, submit thành công điều hướng sang `/syllabus/$newId` và reset sạch state cục bộ (vd. trạng thái `collapsed`, preview import nếu có).

### 6.4. End-to-End Test (`e2e`)
- **File:** `apps/e2e/specs/syllabus-duplicate.spec.ts` (theo mẫu `apps/e2e/specs/class-sync-curriculum.spec.ts`).
- **Lệnh chạy:** `pnpm --filter e2e run e2e -- specs/syllabus-duplicate.spec.ts` (hoặc `pnpm test:e2e`)
- **Kịch bản:**
  1. Seed 1 template IELTS có 2 module, 3 buổi (gồm 1 buổi `midterm` có gắn tài liệu ngân hàng `material`), đồng thời gắn template này vào 1 lớp học (`inUse = 1`).
  2. Trên `/syllabus`: xác nhận card hiện badge `"Đang dùng 1 lớp"`, nút `"Xóa"` bị vô hiệu hóa nhưng nút `"Nhân bản"` vẫn bấm được.
  3. Bấm `"Nhân bản"`, kiểm tra tên gợi ý `"<Tên gốc> (Bản sao)"`, chỉnh tên & mô tả, xác nhận → điều hướng thẳng sang `/syllabus/$newId` (không gặp trang `"Không tìm thấy syllabus"`), hiển thị đủ 2 module, 3 buổi, badge `"Giữa kỳ"`, badge tài liệu ngân hàng và `"Đang dùng 0 lớp"`.
  4. Sửa nội dung một buổi trên bản sao → quay lại template gốc và lớp đang dùng template gốc xác nhận dữ liệu gốc hoàn toàn không đổi; reload trang (F5) xác nhận dữ liệu bản sao bền vững.
  5. Từ trang chi tiết `/syllabus/$syllabusId` bấm `"Nhân bản"` tạo thêm bản sao thứ 2.
  6. Kiểm tra không tràn ngang (`scrollWidth <= innerWidth` cho cả document và `[role='dialog']`) tại 3 viewport (`1440×900`, `768×1024`, `375×812`) trên Light/Dark mode.

### 6.5. Quality Gate Tổng hợp cho Wave 2
```bash
pnpm check
pnpm check-types
pnpm --filter @teacher-os/api test
pnpm --filter server test
pnpm --filter web test
pnpm --filter e2e run e2e -- specs/syllabus-duplicate.spec.ts
```

---

## 7. Thứ tự Triển khai Đề xuất cho Wave 2 & Tác động File

1. **`packages/api/src/contracts.ts`** (+ unit test `duplicate-syllabus-contracts.test.ts`): trích xuất `classTypeSchema`, `syllabusSkillsSchema`; thêm hằng số, `buildDuplicateSyllabusName`, `duplicateSyllabusSchema`, `duplicateSyllabusResponseSchema`.
2. **`apps/server/src/lib/syllabus-curriculum.ts`**: tối ưu `selectTemplateTree` dùng `INNER JOIN` trong `db.batch` (gỡ giới hạn 100 bind params D1); thêm `buildDuplicateTemplateBatch`.
3. **`apps/server/src/routes/syllabus.ts`** (+ integration test `apps/server/src/duplicate-syllabus.test.ts`): thêm `duplicateTemplateHandler` + route `POST /syllabus-templates/:id/duplicate`.
4. **`apps/web/src/lib/data-actions.ts` & `apps/web/src/lib/repos/kernel.ts`** (+ `kernel-command.test.ts`): khai báo action `duplicate-syllabus` và ánh xạ `POST /api/syllabus-templates/${encodeURIComponent(id)}/duplicate`.
5. **`apps/web/src/components/modals/duplicate-syllabus-modal.tsx`**, **`apps/web/src/routes/_auth/syllabus/index.tsx`**, **`apps/web/src/routes/_auth/syllabus/$syllabusId.tsx`** (+ component/route tests): dựng UI modal theo spec UI/UX và tích hợp điểm chạm không vỡ propagation/stale-store.
6. **`apps/e2e/specs/syllabus-duplicate.spec.ts`** + chạy toàn bộ quality gate.

> **Ranh giới phối hợp với UI/UX Spec:** Vị trí nút hoặc copy chi tiết (nhãn nút, tiêu đề modal, placeholder, toast wording) có thể điều chỉnh theo spec của Linh (UX Designer) trong Wave 1; tuy nhiên hợp đồng API (`POST /api/syllabus-templates/:id/duplicate`, `duplicateSyllabusSchema`, `201 { ok: true, id }`), kiến trúc command bus (`useKernelFormSubmit` + điều hướng sau `refreshed`), và quy tắc hoist `<DuplicateSyllabusModal>` ngoài `<Card>` giữ nguyên bất biến.
