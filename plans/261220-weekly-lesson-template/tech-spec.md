# Đặc tả kỹ thuật: Mẫu tin nhắn lịch học & chuẩn bị bài cả tuần (`daily-lesson-weekly-prep`)

- **Dự án:** Teacher OS (`vinh19410/teacher-os`)
- **Worktree / Nhánh nền:** `/data/projects/teacher-os-feat-weekly-lesson-template` (`feat/weekly-lesson-template` @ `871ed64c`)
- **Ngày đặc tả:** 2026-12-20
- **Trạng thái:** Đợt 1 — Hoàn tất đặc tả kỹ thuật (chưa sửa code nguồn)
- **Mục tiêu:** Bổ sung mẫu mặc định thứ 10 (`daily-lesson-weekly-prep`, nhóm `daily_lesson`) giúp giáo viên soạn tin gửi học viên đề bài học + link buổi học + từ vựng của **cả tuần** với autofill tối đa từ `KernelSnapshot`, đồng thời rollout an toàn cho các org hiện có qua `seed_version`.

---

## 1. Tổng quan & Quyết định kiến trúc (ADR)

### 1.1. Mẫu tin nhắn gốc của người dùng (giữ nguyên)

```text
Chào các bạn, lớp [IB] Vy 1-1 có lịch học lúc 19:00–20:30 (T2+T4) nhé ạ ⏰

🔗 Xem trước bài giảng & tài liệu tại:
Lesson 20: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-21
Lesson 21: https://lms.msmy.io.vn/student/classes/cls-demo-01/sessions/2026-12-23
Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7

NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!
```

> **Lưu ý về ký hiệu `[IB]`:** Trong dữ liệu lớp, tên lớp thực tế được lưu ở `cls.name` (ví dụ `"[IB] Vy 1-1"`), do đó mẫu dùng biến `{{class_name}}` sẵn có.

### 1.2. Bảng quyết định kiến trúc (ADR)

| Mã | Quyết định | Lý do & Hệ quả |
| --- | --- | --- |
| **ADR-1** | **Danh mục & RBAC:** Đặt mẫu mới vào nhóm `daily_lesson` với `defaultSlug: "daily-lesson-weekly-prep"`, `sortOrder: 3`. Tổng mẫu mặc định `9 → 10` (`tuition: 3`, `feedback: 3`, `daily_lesson: 3 → 4`). | Giữ nguyên DB `CHECK ("message_template"."category" IN ('tuition', 'feedback', 'daily_lesson'))` ([0119_message_templates.sql](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/0119_message_templates.sql#L14)) và toàn bộ quy tắc RBAC TOS-17 trong [packages/auth/src/role.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/auth/src/role.ts#L365-L406). Không cần migration rebuild bảng `message_template`. |
| **ADR-2** | **Rollout bằng `seed_version`:** Thêm cột `seed_version INTEGER NOT NULL DEFAULT 1` trên bảng `message_template_seed` qua migration cộng thêm `0140_message_template_seed_version.sql` (`when: 1797936000000`, `prevId: "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"`). Gắn `seedVersion` cho từng phần tử `DEFAULT_MESSAGE_TEMPLATES` (9 mẫu cũ = `1`, mẫu mới = `2`), `CURRENT_MESSAGE_TEMPLATE_SEED_VERSION = 2`. | `ensureDefaultMessageTemplates` chỉ chèn bổ sung mẫu có `seedVersion > row.seedVersion` và nâng `seed_version` nguyên tử trong `db.batch`. Đảm bảo org cũ nhận đúng mẫu v2 mà không hồi sinh mẫu v1 đã xóa, và không hồi sinh mẫu v2 nếu giáo viên xóa sau. |
| **ADR-3** | **Catalog biến bổ trợ:** Thêm **4 biến** thuộc phạm vi `["daily_lesson"]`: `week_schedule`, `week_lessons`, `week_vocabulary`, và `week_range` (tổng catalog `23 → 27`; chip `daily_lesson` `11 → 15`). **Tạm hoãn** `vocab_group_name` và `vocab_group_link`. | Lý do tạm hoãn `vocab_group_name` / `vocab_group_link`: (a) một tuần có thể khớp `> 1` nhóm từ vựng hoặc fallback về deck chưa phân nhóm ([buildStudentVocabDeckUrl](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/student-portal-url.ts#L97-L108)); (b) tách biến rời làm vỡ cơ chế ẩn dòng sạch khi giáo viên chọn `"Không kèm từ vựng"` nếu bị nhúng giữa câu; (c) giữ thanh chip [TemplateEditorModal](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-editor-modal.tsx#L254-L270) gọn (15 chip so với 14 của `tuition`). Có thể bổ sung cộng thêm về sau nếu có nhu cầu thực tế. |
| **ADR-4** | **Ẩn dòng biến tùy chọn an toàn single-pass:** Mở rộng `renderMessageTemplate(body, values, options?)` với `options?: { omitKeys?: ReadonlySet<string> \| readonly string[] }` (tương thích ngược 100%). | Tiền xử lý xóa dòng chỉ chứa token nằm trong `omitKeys` **trước** khi thực hiện đúng 1 lượt `filteredBody.replace(PLACEHOLDER_REGEX, ...)`. Không để lại dòng trống thừa, không báo `missingKeys` giả, và giữ nguyên bất biến chống nested template injection. |
| **ADR-5** | **Autofill từ vựng bám quyền truy cập thật của học viên:** Phân vùng ứng viên từ `KernelSnapshot` theo đúng `studentCanAccessDeckCondition` ([vocab-provision.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/vocab-provision.ts#L86-L114)) và [resolveStudentVocabGroupDetail](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/student/src/components/vocab/vocab-overview-helpers.ts#L347-L368). Chỉ tự động khớp trên `scope: "class"` (`vocabDeck.classId === cls.id`). | [snapshot.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/snapshot.ts#L476-L483) chỉ trả `vocabSuggestions` có `status = 'pending'` (học viên chưa chấp nhận nên mở link nhóm/deck sẽ gặp màn "Không tìm thấy nhóm từ vựng"). Nhóm `pending` và nhóm org khác vẫn được liệt kê trong `<optgroup>` riêng ở bộ chọn thủ công kèm cảnh báo inline. |
| **ADR-6** | **Tách pure helper phía web:** Tạo mới `apps/web/src/lib/weekly-template-context.ts` cho toàn bộ logic gom tuần, chọn tuần mặc định, format lịch/bài học/từ vựng. | Chỉ mở rộng tối thiểu 4 trường optional trên `BuildTemplateContextInput` trong [template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/template-context.ts#L31-L48), giảm độ phình và cô lập unit test thuần. |
| **ADR-7** | **Mặc định xưng hô theo điểm vào:** Nút `"Soạn tin lịch tuần"` trên `ClassSessionsSection` mở modal với `initialStudentId = undefined` (mặc định `"Cả lớp (các bạn)"` → `"Chào các bạn, lớp [IB] Vy 1-1..."` đúng nguyên mẫu kể cả lớp 1-1), đồng thời vẫn cho chọn từng học viên active để cá nhân hóa & mở `Mở Zalo`. | Giữ nguyên hành vi hiện có của nút `"Soạn tin"` trên buổi lẻ ([class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L1101-L1103): `targetStudents.length === 1` chọn sẵn học viên đó) để không gây hồi quy `$classId.sessions.test.tsx`. |

---

## 2. Hợp đồng `@teacher-os/api/message-template-contracts`

File: [packages/api/src/message-template-contracts.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.ts).

**Không thay đổi (0 breaking change trên wire API):**
- `MESSAGE_TEMPLATE_CATEGORIES = ["tuition", "feedback", "daily_lesson"]`
- `MESSAGE_TEMPLATE_CATEGORY_LABELS`
- `MessageTemplateDto`, `MessageTemplateCategoryCounts`, `MessageTemplateListResponse`, `MessageTemplateResetResponse`
- `messageTemplateCreateSchema`, `messageTemplateUpdateSchema`, `messageTemplateResetDefaultsSchema`

### 2.1. Hằng số & Interface mới

```ts
export const CURRENT_MESSAGE_TEMPLATE_SEED_VERSION = 2;

export const WEEKLY_LESSON_DEFAULT_SLUG = "daily-lesson-weekly-prep";

export const WEEKLY_TEMPLATE_VARIABLE_KEYS = [
	"week_schedule",
	"week_lessons",
	"week_vocabulary",
	"week_range",
] as const;

export interface DefaultMessageTemplateSeed {
	readonly slug: string;
	readonly category: MessageTemplateCategory;
	readonly title: string;
	readonly description: string;
	readonly body: string;
	readonly sortOrder: number;
	/**
	 * Phiên bản đợt phát hành seed (1 = 9 mẫu gốc migration 0119,
	 * 2 = mẫu lịch học cả tuần migration 0140).
	 */
	readonly seedVersion: number;
}

export interface RenderMessageTemplateOptions {
	/**
	 * Danh sách khóa biến tùy chọn chủ động ẩn (ví dụ chọn "Không kèm từ vựng").
	 * - Dòng chỉ chứa duy nhất `{{key}}` nằm trong `omitKeys` bị xóa sạch cùng
	 *   tối đa 1 dòng trống liền kề dư thừa trước khi chạy single-pass replace.
	 * - Token nằm inline cùng text khác được thay bằng `""`.
	 * - Không bao giờ đưa các khóa này vào `missingKeys`.
	 */
	omitKeys?: ReadonlySet<string> | readonly string[];
}
```

### 2.2. Bốn biến mới trong `MESSAGE_TEMPLATE_VARIABLES`

Tất cả 4 biến có `categories: ["daily_lesson"]`. Nâng tổng `MESSAGE_TEMPLATE_VARIABLES` từ `23 → 27` (nhóm `daily_lesson` khi gọi `getVariablesForCategory("daily_lesson")`: 4 biến chung + 7 biến cũ + 4 biến mới = **15 biến**).

| `key` | `token` | `label` | `categories` | `sampleValue` |
| --- | --- | --- | --- | --- |
| `week_schedule` | `{{week_schedule}}` | `Lịch học trong tuần` | `["daily_lesson"]` | `"19:00–20:30 (T2+T4)"` |
| `week_lessons` | `{{week_lessons}}` | `Danh sách bài học trong tuần` | `["daily_lesson"]` | `"Lesson 20: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-21\nLesson 21: https://lms.msmy.io.vn/student/classes/cls-1/sessions/2026-12-23"` |
| `week_vocabulary` | `{{week_vocabulary}}` | `Từ vựng trong tuần` | `["daily_lesson"]` | `"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/grp-week-7"` |
| `week_range` | `{{week_range}}` | `Khoảng ngày trong tuần` | `["daily_lesson"]` | `"21–27/12"` |

> Ghi chú kiểm chứng: `sampleValue` của cả 4 biến đều khác rỗng, do đó `buildSampleTemplateValues("daily_lesson")` đảm bảo render toàn bộ 10 mẫu mặc định với `missingKeys: []`.

### 2.3. Định nghĩa mẫu mặc định thứ 10 trong `DEFAULT_MESSAGE_TEMPLATES`

- Gắn `seedVersion: 1` cho cả 9 mẫu hiện có (`tuition-invoice-new`, `tuition-reminder-gentle`, `tuition-reminder-overdue`, `feedback-first-week`, `feedback-midterm`, `feedback-end-course`, `daily-lesson-recap`, `daily-lesson-prep`, `daily-lesson-checkin`).
- Thêm phần tử thứ 10:

```ts
{
	slug: WEEKLY_LESSON_DEFAULT_SLUG, // "daily-lesson-weekly-prep"
	category: "daily_lesson",
	title: "Chuẩn bị bài học cả tuần",
	description:
		"Gửi lịch học cả tuần kèm danh sách link buổi học và bộ từ vựng để học viên xem trước bài.",
	sortOrder: 3,
	seedVersion: 2,
	body: [
		"Chào {{student_name}}, lớp {{class_name}} có lịch học lúc {{week_schedule}} nhé ạ ⏰",
		"",
		"🔗 Xem trước bài giảng & tài liệu tại:",
		"{{week_lessons}}",
		"{{week_vocabulary}}",
		"",
		"NHỚ CHUẨN BỊ BÀI TRƯỚC KHI ĐẾN LỚP EM NHÉ, ĐỂ CÓ THỂ SỬA ĐƯỢC NHIỀU BÀI LUYỆN TẬP HƠN EM NHÉ!!!",
	].join("\n"),
},
```

- Độ dài `title`: 24 ký tự (`<= MESSAGE_TEMPLATE_TITLE_MAX = 120`).
- Độ dài `description`: 95 ký tự (`<= MESSAGE_TEMPLATE_DESCRIPTION_MAX = 240`).
- Độ dài `body`: 259 ký tự (`<= MESSAGE_TEMPLATE_BODY_MAX = 4000`).
- Biến trích xuất từ `extractTemplateVariables(body)`: `["student_name", "class_name", "week_schedule", "week_lessons", "week_vocabulary"]` — toàn bộ thuộc `MESSAGE_TEMPLATE_VARIABLES`.
- **Ràng buộc invariant test:** mọi `seed.seedVersion` phải là số nguyên `>= 1` và `<= CURRENT_MESSAGE_TEMPLATE_SEED_VERSION`.

### 2.4. Thuật toán `renderMessageTemplate` giữ nguyên single-pass

```ts
const STANDALONE_PLACEHOLDER_LINE_RE =
	/^[ \t]*\{\{\s*([a-z0-9_]+)\s*\}\}[ \t]*$/;

export function renderMessageTemplate(
	body: string,
	values: Readonly<Record<string, string | null | undefined>>,
	options?: RenderMessageTemplateOptions,
): RenderedMessageTemplate {
	const omitSet = new Set<string>(options?.omitKeys ?? []);

	// Bước 1: Chỉ chạy trên `body` gốc TRƯỚC khi thay `values`.
	let preprocessed = body;
	if (omitSet.size > 0) {
		const lines = body.split(/\r?\n/);
		const out: string[] = [];
		let justDropped = false;
		for (const line of lines) {
			const match = STANDALONE_PLACEHOLDER_LINE_RE.exec(line);
			if (match?.[1] && omitSet.has(match[1])) {
				justDropped = true;
				continue;
			}
			if (
				justDropped &&
				line.trim() === "" &&
				(out.length === 0 || out[out.length - 1]?.trim() === "")
			) {
				// Bỏ tối đa 1 dòng trống liền kề dư thừa sau dòng bị ẩn.
				justDropped = false;
				continue;
			}
			out.push(line);
			justDropped = false;
		}
		if (justDropped && out.length > 0 && out[out.length - 1]?.trim() === "") {
			out.pop();
		}
		preprocessed = out.join("\n");
	}

	// Bước 2: Một lượt quét duy nhất — không bao giờ quét lại giá trị đã thay.
	const missingSet = new Set<string>();
	const missingKeys: string[] = [];

	const text = preprocessed.replace(
		PLACEHOLDER_REGEX,
		(fullMatch, key: string) => {
			if (omitSet.has(key)) {
				return "";
			}
			const raw = values[key];
			const trimmed = typeof raw === "string" ? raw.trim() : "";
			if (!trimmed) {
				if (!missingSet.has(key)) {
					missingSet.add(key);
					missingKeys.push(key);
				}
				return fullMatch;
			}
			return trimmed;
		},
	);

	return { text, missingKeys };
}
```

**Chứng minh chống nested template injection:**
- Chuỗi giá trị trong `values` (ví dụ `week_lessons: "Lesson 1: ...\n{{week_vocabulary}}"` hoặc `student_name: "Minh {{amount}}"`) **không bao giờ** đi vào Bước 1 và **không bao giờ** được quét lại ở Bước 2 vì `String.prototype.replace` với regex global chỉ duyệt chuỗi nguồn `preprocessed` đúng một lượt.

**Bảng kiểm chứng 6 case biên của `omitKeys`:**

| # | `body` đầu vào | `omitKeys` | `values` | Kết quả `text` | `missingKeys` |
| --- | --- | --- | --- | --- | --- |
| 1 | `"...:\n{{week_lessons}}\n{{week_vocabulary}}\n\nNHỚ..."` (mẫu mặc định) | `["week_vocabulary"]` | `week_lessons = "Lesson 20: ..."` | `"...:\nLesson 20: ...\n\nNHỚ..."` (giữ đúng 1 dòng trống phân cách đoạn) | `[]` |
| 2 | `"A\n\n{{week_vocabulary}}\n\nB"` (trống 2 phía) | `["week_vocabulary"]` | `{}` | `"A\n\nB"` (gộp còn 1 dòng trống, không thành `\n\n\n`) | `[]` |
| 3 | `"{{week_vocabulary}}\n\nA"` (ở đầu file) | `["week_vocabulary"]` | `{}` | `"A"` (không mở đầu bằng dòng trống) | `[]` |
| 4 | `"A\n\n{{week_vocabulary}}"` (ở cuối file) | `["week_vocabulary"]` | `{}` | `"A"` (không kết thúc bằng dòng trống) | `[]` |
| 5 | `"Bài: {{week_lessons}} {{week_vocabulary}}!"` (inline cùng chữ) | `["week_vocabulary"]` | `week_lessons = "L20"` | `"Bài: L20 !"` (thay `""`, giữ nguyên dòng) | `[]` |
| 6 | `"Chào {{student_name}}\n{{week_vocabulary}}"` (nested injection) | `["week_vocabulary"]` | `student_name = "Vy\n{{week_vocabulary}}"` | `"Chào Vy\n{{week_vocabulary}}"` (token đến từ dữ liệu không bị xóa hay thay lại) | `[]` |

---

## 3. Chiến lược DB, Migration `0140` & Server Rollout

### 3.1. Thực trạng `_journal.json` & Snapshot `0139` đã xác minh

Kiểm tra trực tiếp tại [meta/_journal.json](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/meta/_journal.json#L977-L986) và [0139_snapshot.json](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/migrations/meta/0139_snapshot.json#L1-L6):
- Entry cuối hiện tại: `idx: 139`, `tag: "0139_student_feedback_form"`, `version: "6"`, `when: 1797849600000` (`2026-12-21T10:40:00.000Z`).
- `0139_snapshot.json` có `"id": "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"`.
- Khối `tables.message_template_seed` hiện có 2 cột `org_id` (PK, FK → `organization.id` cascade) và `seeded_at`.

### 3.2. Migration `0140_message_template_seed_version` (thuần cộng thêm)

1. **File SQL:** `packages/db/src/migrations/0140_message_template_seed_version.sql`
   ```sql
   ALTER TABLE `message_template_seed` ADD `seed_version` integer DEFAULT 1 NOT NULL;
   ```
   - Thuần cộng thêm (additive-only), không khóa/rebuild bảng, không sửa bảng `message_template` hay dữ liệu hiện có.
   - Mọi dòng `message_template_seed` đã tồn tại tự động mang giá trị `seed_version = 1`.
2. **Schema Drizzle:** [packages/db/src/schema/message-template.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/db/src/schema/message-template.ts#L17-L24)
   ```ts
   export const messageTemplateSeed = sqliteTable("message_template_seed", {
   	orgId: text("org_id")
   		.primaryKey()
   		.references(() => organization.id, { onDelete: "cascade" }),
   	seedVersion: integer("seed_version").notNull().default(1),
   	seededAt: integer("seeded_at", { mode: "timestamp_ms" })
   		.default(sql`(cast(unixepoch('subsecond') * 1000 as integer))`)
   		.notNull(),
   });
   ```
   (Cập nhật luôn doc comment từ `"9 mẫu"` → `"10 mẫu: 3 Gửi học phí, 3 Xin feedback, 4 Gửi bài học daily"`.)
3. **Journal entry:** `packages/db/src/migrations/meta/_journal.json`
   ```json
   {
     "idx": 140,
     "version": "6",
     "when": 1797936000000,
     "tag": "0140_message_template_seed_version",
     "breakpoints": true
   }
   ```
   > **⚠️ Pitfall bắt buộc lưu ý khi triển khai:** Giá trị `when` của `0139` (`1797849600000`, tương ứng `2026-12-21T10:40:00Z`) **lớn hơn** đồng hồ hệ thống ngày `2026-12-20` (~`1797779058912`). Nếu chạy `drizzle-kit generate` và giữ nguyên `when = Date.now()`, `drizzle-orm/libsql/migrator` (so sánh `lastDbMigration.created_at < migration.folderMillis`) sẽ **bỏ qua im lặng** migration `0140` trên mọi DB đã chạy `0139`! Đợt 2 bắt buộc kiểm tra và đặt `when: 1797936000000` (`1797849600000 + 86400000`).
4. **Meta snapshot:** `packages/db/src/migrations/meta/0140_snapshot.json`
   - Phải đặt `"prevId": "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"` và `"id"` là UUID mới để pass chuỗi `prevId` trong [study-pack-migration.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/study-pack-migration.test.ts#L283-L303) (#554).
   - Bổ sung cột `seed_version` vào `tables.message_template_seed.columns`:
     ```json
     "seed_version": {
       "name": "seed_version",
       "type": "integer",
       "primaryKey": false,
       "notNull": true,
       "autoincrement": false,
       "default": 1
     }
     ```
   - Không cần chỉnh `packages/infra/src/flat-migrations.ts` (tự nhận file SQL `0140_*.sql` mới).

### 3.3. Thiết kế `ensureDefaultMessageTemplates(db, orgId)`

File: [apps/server/src/lib/message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/message-templates.ts#L60-L108). Bổ sung import `and`, `lt` từ `drizzle-orm` và `CURRENT_MESSAGE_TEMPLATE_SEED_VERSION` từ `@teacher-os/api/message-template-contracts`.

Tách helper nội bộ `toSeedRow(orgId, seed, now)` dùng chung cho `ensureDefaultMessageTemplates` và `resetDefaultMessageTemplates`.

```ts
export async function ensureDefaultMessageTemplates(
	db: Db,
	orgId: string,
): Promise<void> {
	const [seedRow] = await db
		.select({
			orgId: messageTemplateSeed.orgId,
			seedVersion: messageTemplateSeed.seedVersion,
		})
		.from(messageTemplateSeed)
		.where(eq(messageTemplateSeed.orgId, orgId))
		.limit(1);

	// Trạng thái 1: đã ở phiên bản mới nhất (1 PK lookup, 0 write)
	if (seedRow && seedRow.seedVersion >= CURRENT_MESSAGE_TEMPLATE_SEED_VERSION) {
		return;
	}

	const now = new Date();

	// Trạng thái 2: org hiện có ở seedVersion cũ (ví dụ 1 -> 2)
	if (seedRow) {
		const pendingSeeds = DEFAULT_MESSAGE_TEMPLATES.filter(
			(seed) => seed.seedVersion > seedRow.seedVersion,
		);
		const bumpStmt = db
			.update(messageTemplateSeed)
			.set({ seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION })
			.where(
				and(
					eq(messageTemplateSeed.orgId, orgId),
					lt(messageTemplateSeed.seedVersion, CURRENT_MESSAGE_TEMPLATE_SEED_VERSION),
				),
			);

		try {
			if (pendingSeeds.length > 0) {
				await db.batch([
					bumpStmt,
					db
						.insert(messageTemplate)
						.values(pendingSeeds.map((seed) => toSeedRow(orgId, seed, now)))
						.onConflictDoNothing({
							target: [messageTemplate.orgId, messageTemplate.defaultSlug],
						}),
				]);
			} else {
				await bumpStmt;
			}
		} catch (err: unknown) {
			if (!isSqliteUniqueError(err)) {
				throw err;
			}
		}
		return;
	}

	// Chưa có dòng trong message_template_seed -> phân biệt legacy (đã có mẫu) vs org mới
	const [existingTemplate] = await db
		.select({ id: messageTemplate.id })
		.from(messageTemplate)
		.where(eq(messageTemplate.orgId, orgId))
		.limit(1);

	const targetSeeds = existingTemplate
		? // Trạng thái 3 (legacy thiếu cờ seed): không hồi sinh mẫu v1, chỉ thêm mẫu > v1
			DEFAULT_MESSAGE_TEMPLATES.filter((seed) => seed.seedVersion > 1)
		: // Trạng thái 4 (org mới hoàn toàn): chèn toàn bộ 10 mẫu (v1 + v2)
			DEFAULT_MESSAGE_TEMPLATES;

	try {
		if (targetSeeds.length > 0) {
			await db.batch([
				db.insert(messageTemplateSeed).values({
					orgId,
					seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
				}),
				db
					.insert(messageTemplate)
					.values(targetSeeds.map((seed) => toSeedRow(orgId, seed, now)))
					.onConflictDoNothing({
						target: [messageTemplate.orgId, messageTemplate.defaultSlug],
					}),
			]);
		} else {
			await db
				.insert(messageTemplateSeed)
				.values({
					orgId,
					seedVersion: CURRENT_MESSAGE_TEMPLATE_SEED_VERSION,
				})
				.onConflictDoNothing();
		}
	} catch (err: unknown) {
		if (!isSqliteUniqueError(err)) {
			throw err;
		}
	}
}
```

### 3.4. Chứng minh 5 tính chất vận hành & bảo mật

1. **An toàn deploy-skew & rollback:**

   | Pha triển khai | Trạng thái DB | Trạng thái Worker | Hành vi |
   | --- | --- | --- | --- |
   | Pha A (migrate trước) | Đã chạy `0140` (có `seed_version DEFAULT 1`) | Worker cũ (chưa biết `seed_version`) | Worker cũ chỉ `SELECT org_id` và `INSERT (org_id)` — SQLite tự điền `seed_version = 1`. Không lỗi SQL, không hỏng dữ liệu. |
   | Pha B (rollout Worker mới) | Đã chạy `0140` | Worker mới | Mọi org ở `seed_version = 1` được nâng nguyên tử lên `2` và bổ sung đúng 1 mẫu `daily-lesson-weekly-prep` ngay lần đọc/ghi kế tiếp. |
   | Pha C (rollback nếu cần) | Đã chạy `0140` (đã có mẫu v2) | Worker cũ | Worker cũ đọc/sửa/xóa bình thường vì mẫu v2 có `category = 'daily_lesson'` (nằm trong enum cũ), mọi trường DTO giữ nguyên hình dạng. |

2. **Idempotent khi đọc đồng thời (`Promise.all`):**
   - **Org mới (Trạng thái 4):** Request A và B đều thấy `!seedRow && !existingTemplate`. Cả hai gọi `db.batch([INSERT seed, INSERT 10 rows ON CONFLICT DO NOTHING])`. Request thắng commit cả cờ lẫn 10 mẫu; request thua đụng PK `message_template_seed.org_id`, batch rollback toàn bộ, `isSqliteUniqueError(err)` bắt và bỏ qua an toàn, sau đó đọc ra đúng 10 mẫu.
   - **Org v1 nâng cấp (Trạng thái 2):** Request A và B đều thấy `seedVersion === 1`. Request A chạy `db.batch([UPDATE ... WHERE seed_version < 2, INSERT v2 ON CONFLICT DO NOTHING])` và commit. Request B chạy sau khi nhả khóa ghi: `UPDATE` khớp `0` dòng (no-op) và `INSERT ... ON CONFLICT DO NOTHING` trên `(org_id, default_slug)` chèn `0` dòng (no-op) — không lỗi, không trùng bản ghi, không ghi đè `seededAt`.
   - **Lưu ý edge case:** Dù `UPDATE` của Request B khớp `0` dòng, giả sử một mẫu v2 đã tồn tại và bị xóa *giữa* lúc Request B select và commit: cửa sổ race microsecond này vẫn không thể chèn lại nếu dùng `onConflictDoNothing` kèm **điều kiện `INSERT ... SELECT ... WHERE EXISTS`** hoặc chấp nhận thực tế rằng `DELETE` chỉ xảy ra sau khi org đã thấy mẫu v2 (khi đó `seed_version` đã là `2`). Trong thực tế `SELECT seed_version = 1` chỉ xảy ra đúng 1 lần duy nhất tại request đầu tiên sau deploy.

3. **Không hồi sinh mẫu v1 đã xóa & không hồi sinh mẫu v2 bị xóa sau:**
   - Giáo viên xóa 1 mẫu v1 (hoặc xóa sạch cả 9 mẫu v1) trước khi deploy v2 → `message_template_seed.seed_version = 1`. Sau deploy, `ensureDefaultMessageTemplates` chỉ lọc `seedVersion > 1` → **chỉ chèn đúng 1 mẫu v2**, không mẫu v1 nào mọc lại.
   - Giáo viên xóa tiếp mẫu v2 sau khi rollout → `seed_version` vẫn `= 2`. Mọi lần đọc tiếp theo đi vào Trạng thái 1 (`return` ngay) → mẫu v2 không mọc lại (kể cả khi org xóa trắng trả `items: []`).

4. **Tương thích `reset-defaults` (`missing_only` / `restore_all`):**
   - `resetDefaultMessageTemplates` luôn gọi `ensureDefaultMessageTemplates(db, orgId)` đầu tiên ([message-templates.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/message-templates.ts#L185)).
   - Sau đó lọc `DEFAULT_MESSAGE_TEMPLATES` theo `opts.categories`:
     - `missing_only`: khôi phục mẫu mặc định còn thiếu (bao gồm `daily-lesson-weekly-prep` nếu giáo viên đã xóa hoặc đã đổi danh mục làm `defaultSlug = null`), giữ nguyên nội dung các mẫu mặc định đang có và mẫu tự tạo (`defaultSlug IS NULL`).
     - `restore_all`: upsert toàn bộ mẫu mặc định thuộc `opts.categories` về nội dung gốc (gồm cả `daily-lesson-weekly-prep`), không chạm mẫu tự tạo và không chạm mẫu đã đổi danh mục.

5. **Tương thích RBAC TOS-17 (`ta`, `class_teacher`, `teacher`/`owner`/`admin`):**
   - Nếu `ta` hoặc `class_teacher` là người mở `/templates` hoặc gọi `GET /api/message-templates` đầu tiên trên org mới hoặc org v1 nâng cấp: `ensureDefaultMessageTemplates` vẫn seed/upgrade đầy đủ cho toàn org (gồm `tuition` + `feedback` + `daily_lesson`), nhưng tầng response lọc bỏ `tuition` → trả `7` mẫu (`counts: { all: 7, tuition: 0, feedback: 3, daily_lesson: 4 }`).
   - `ta`: bị chặn `403` trên mọi route ghi (`POST`, `PATCH`, `DELETE`, `duplicate`, `reset-defaults`).
   - `class_teacher`: bị chặn `403` mọi thao tác đọc/lọc/ghi/reset nhắm vào `tuition`; khi gọi `POST /api/message-templates/reset-defaults` không truyền `category`, server chỉ chạy trên `NON_FINANCE_TEMPLATE_CATEGORIES` (`["feedback", "daily_lesson"]`).

---

## 4. Thiết kế Pure Helper phía Web

### 4.1. Mở rộng tối thiểu [apps/web/src/lib/template-context.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/template-context.ts)

Thêm 4 trường optional vào `BuildTemplateContextInput`:
```ts
weekSchedule?: string | null;
weekLessons?: string | null;
weekVocabulary?: string | null;
weekRange?: string | null;
```
Và trả thêm 4 key trong `buildTemplateContextVariables`:
```ts
week_schedule: input.weekSchedule?.trim() ?? "",
week_lessons: input.weekLessons?.trim() ?? "",
week_vocabulary: input.weekVocabulary?.trim() ?? "",
week_range: input.weekRange?.trim() ?? "",
```
(Tất cả các trường và test hiện có trong [template-context.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/template-context.test.ts) giữ nguyên 100%.)

### 4.2. Module mới `apps/web/src/lib/weekly-template-context.ts`

Tái sử dụng tối đa các helper hiện có trong repo (không lặp logic):
- `resolveClassSessions`, `sessionLessonInfo`, `sessionStatus`, `sessionTimeRange`, `type ClassSession`, `type SessionLessonInfo` từ [apps/web/src/lib/class-sessions.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/class-sessions.ts)
- `isNonTeachingBucket` từ [@teacher-os/api/curriculum-session-sync](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/curriculum-session-sync.ts#L290-L300)
- `SCHEDULE_DAY_NAMES`, `parseSchedule` từ [@teacher-os/api/format-schedule](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/format-schedule.ts)
- `extractLessonNumberFromTitle` từ [@teacher-os/api/lib/vocab-sort](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/lib/vocab-sort.ts#L27-L42)
- `addDays`, `formatDayMonth`, `formatWeekRange`, `isValidISODate`, `startOfWeekMonday`, `todayISOVietnam` từ [apps/web/src/lib/week-grid.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/week-grid.ts)
- `makeupDateForShift` từ [apps/web/src/lib/repos/holidays.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/repos/holidays.ts#L130-L139)
- `buildStudentClassSessionUrl`, `buildStudentVocabDeckUrl`, `buildStudentVocabGroupUrl` từ [apps/web/src/lib/student-portal-url.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/lib/student-portal-url.ts)
- `normalizeVietnameseSearch` từ `@/components/class/class-detail-helpers` (hoặc `normalizeVi` từ `@/components/command-search/search-index`)

#### 4.2.1. Kiểu dữ liệu export

```ts
export interface WeeklySessionEntry {
	session: ClassSession;
	lessonInfo: SessionLessonInfo;
}

export interface ClassWeeklyBucket {
	weekStartISO: string; // Thứ Hai yyyy-mm-dd
	weekEndISO: string; // Chủ Nhật yyyy-mm-dd
	weekRangeLabel: string; // "21–27/12", "28/12–03/01"
	weekOrdinal: number; // 1-based theo thứ tự các tuần có buổi hoạt động của lớp
	sessions: WeeklySessionEntry[]; // Đã sort dateISO ASC -> time ASC -> index ASC
}

export interface BuildClassWeeklyBucketsResult {
	buckets: ClassWeeklyBucket[];
	isProjected: boolean;
	supportsSessionLinks: boolean;
}

export type WeeklyVocabTargetScope =
	| "class"
	| "suggested_pending"
	| "other_org";

export type WeeklyVocabAccessWarning =
	| "pending_suggestion"
	| "not_assigned_to_class";

export interface WeeklyVocabTarget {
	key: `group:${string}` | `deck:${string}`;
	kind: "group" | "deck";
	id: string;
	name: string;
	url: string;
	scope: WeeklyVocabTargetScope;
	accessWarning: WeeklyVocabAccessWarning | null;
}

export interface ResolvedWeeklyVocabulary {
	matchedBy: "lesson" | "module_or_week" | "manual" | "none";
	targets: WeeklyVocabTarget[];
	text: string;
	accessWarning: WeeklyVocabAccessWarning | null;
}

export interface WeeklyVocabPickerOption {
	value: `group:${string}` | `deck:${string}`;
	label: string;
	scope: WeeklyVocabTargetScope;
	accessWarning: WeeklyVocabAccessWarning | null;
	target: WeeklyVocabTarget;
}
```

#### 4.2.2. Gom buổi học hoạt động theo tuần ISO (`buildClassWeeklyBuckets`)

1. Gọi `resolveClassSessions({ cls, lessons, syllabus, classSessions })`.
   - Nếu `sessions === null` hoặc `sessions.length === 0` → trả `{ buckets: [], isProjected: false, supportsSessionLinks: false }`.
2. Tính `isProjected = !isManual && lessons.length === 0 && sessions !== null` và `supportsSessionLinks = !isProjected && sessions.every((s) => s.mode === "v2")`.
   > Lưu ý: ngay cả với lớp dự kiến (`isProjected === true`), `buildClassWeeklyBuckets` vẫn gom bucket để hiện `week_schedule` và `week_range`; riêng `formatWeeklyLessons` sẽ chỉ sinh URL khi `supportsSessionLinks` (vì buổi dự kiến chưa có `date` thật ở backend — hoặc giữ cùng quy tắc `showCopyLink` ở [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L622-L626)).
3. Lọc từng buổi `s` qua hàm thuần `isActiveWeeklySession(s, cls.id, holidayShifts)`:
   - Loại bỏ nếu `!s.dateISO || !isValidISODate(s.dateISO)`.
   - Loại bỏ nếu `sessionStatus(s) === "cancelled" || sessionStatus(s) === "holiday"`.
   - Loại bỏ nếu `isNonTeachingBucket(s.rows)` (chặn cả bucket toàn `holiday` lẫn bucket toàn `absent + excused_shift` #948).
   - Loại bỏ nếu `s.rows.length === 0 && makeupDateForShift({ holidayShifts }, cls.id, s.dateISO) !== null` (chặn buổi manual 0-row bị dời nghỉ lễ #665).
4. Gom theo `weekStartISO = startOfWeekMonday(s.dateISO)`.
5. Trong từng bucket, sort buổi theo `dateISO ASC → time ASC → index ASC`.
6. Sort danh sách bucket theo `weekStartISO ASC`, đánh `weekOrdinal = idx + 1`, `weekEndISO = addDays(weekStartISO, 6)`, `weekRangeLabel = formatWeekRange(weekStartISO)`.
7. Gắn `lessonInfo = sessionLessonInfo(s, syllabus)` cho từng buổi.

#### 4.2.3. Chọn tuần mặc định (`pickDefaultWeeklyBucket`)

Chữ ký: `pickDefaultWeeklyBucket(buckets, todayISO = todayISOVietnam(), anchorDateISO?: string | null): ClassWeeklyBucket | null`.

Quy tắc ưu tiên:
1. Nếu `buckets.length === 0` → `null`.
2. Nếu `anchorDateISO` hợp lệ (`isValidISODate(anchorDateISO)`): tìm bucket có `weekStartISO === startOfWeekMonday(anchorDateISO)`. Có → trả về ngay (dùng khi chuyển từ modal buổi lẻ sang mẫu tuần).
3. Tìm bucket đầu tiên có ít nhất một buổi hoạt động thỏa `entry.session.dateISO >= todayISO`.
4. Fallback (lớp đã kết thúc, mọi buổi `< todayISO`): trả về `buckets[buckets.length - 1]`.

**Bảng kiểm chứng kịch bản lớp `[IB] Vy 1-1` (T2 `2026-12-21` Lesson 20, T4 `2026-12-23` Lesson 21, T2 `2026-12-28` Lesson 22):**

| `todayISO` (VN) | `anchorDateISO` | Buổi đầu tiên `>= todayISO` | Tuần được chọn |
| --- | --- | --- | --- |
| CN `2026-12-20` | `null` | `2026-12-21` (Lesson 20) | **21–27/12** (Lesson 20 & 21) |
| T2 `2026-12-21` | `null` | `2026-12-21` (Lesson 20) | **21–27/12** (Lesson 20 & 21) |
| T3 `2026-12-22` | `null` | `2026-12-23` (Lesson 21) | **21–27/12** (Lesson 20 & 21) |
| T5 `2026-12-24` | `null` | `2026-12-28` (Lesson 22) | **28/12–03/01** (Lesson 22) |
| CN `2027-01-10` (đã kết thúc) | `null` | không có | Tuần cuối cùng |
| T2 `2026-12-21` | `2026-12-28` | (ưu tiên anchor) | **28/12–03/01** |

#### 4.2.4. Format `week_schedule` (`formatWeeklySchedule`)

Chữ ký: `formatWeeklySchedule(bucket: ClassWeeklyBucket | null, fallbackScheduleRaw: string): string`.

1. Nếu `bucket && bucket.sessions.length > 0`:
   - Tạo `Map<string, Set<number>>` map `timeRange` (`sessionTimeRange(entry.session)` — dùng en-dash `–` U+2013) → tập `day` (`1..7`, 1=T2..7=CN), giữ thứ tự xuất hiện đầu tiên của `timeRange`.
   - Với từng `[timeRange, daySet]`: sắp xếp `day` tăng dần, đổi sang nhãn bằng `SCHEDULE_DAY_NAMES[d - 1]` (`T2..CN`), nối bằng `"+"`, format `${timeRange} (${dayLabels.join("+")})`.
   - Nối các nhóm khung giờ khác nhau bằng `", "`.
   - Ví dụ:
     - 1 khung giờ T2 & T4: `"19:00–20:30 (T2+T4)"`.
     - Tuần nghỉ lễ T2 chỉ còn T4: `"19:00–20:30 (T4)"`.
     - Tuần T2 nghỉ bù sang T6: `"19:00–20:30 (T4+T6)"`.
     - Đa khung giờ T2 19:00–20:30 & T5 20:00–21:30: `"19:00–20:30 (T2), 20:00–21:30 (T5)"`.
2. Fallback khi không có bucket hoạt động:
   - Parse bằng `parseSchedule(fallbackScheduleRaw)` ([format-schedule.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/format-schedule.ts#L25-L46)): chú ý `parsed.days` là `0..6` (0=T2..6=CN) → map sang `SCHEDULE_DAY_NAMES[d]`, trả `${parsed.start}–${parsed.end} (${dayLabels.join("+")})`.
   - Nếu `parseSchedule` trả `null` → trả `fallbackScheduleRaw.trim()`.

#### 4.2.5. Format `week_lessons` (`formatWeeklyLessons`)

Chữ ký: `formatWeeklyLessons(classId: string, bucket: ClassWeeklyBucket | null, opts?: { origin?: string; supportsSessionLinks?: boolean }): string`.

1. Nếu `!bucket || bucket.sessions.length === 0 || opts?.supportsSessionLinks === false` → `""`.
2. Dedupe theo `entry.session.dateISO` (giữ lần xuất hiện đầu tiên).
3. Với mỗi buổi:
   - `const url = buildStudentClassSessionUrl(classId, entry.session.dateISO, opts?.origin);`
   - Nếu `url === null` → bỏ qua (fail-closed, không phát sinh link lỗi).
   - `const label = entry.session.index > 0 ? \`Lesson ${entry.session.index}\` : \`Buổi ${formatDayMonth(entry.session.dateISO)}\`;`
   - Xuất `${label}: ${url}`.
4. Nối các dòng bằng `"\n"`.

#### 4.2.6. Thuật toán tự khớp & phân vùng quyền truy cập `week_vocabulary`

**Cơ sở quyền truy cập thật đã xác minh:**
- [vocab-provision.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/lib/vocab-provision.ts#L86-L114): học viên chỉ mở được `vocab_deck` khi `vocab_deck.class_id = cls.id` (enrollment `active`) **HOẶC** `vocab_suggestion.status = 'accepted'`.
- [snapshot.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/snapshot.ts#L476-L483): `KernelSnapshot.vocabSuggestions` chỉ query `status = 'pending'`, **không** chứa `'accepted'`.
- [vocab-overview-helpers.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/student/src/components/vocab/vocab-overview-helpers.ts#L347-L368): trang `/student/practice/vocabulary/groups/<groupId>` chỉ hiển thị khi học viên có ≥ 1 accessible deck mang `groupId` đó; nếu không sẽ rơi vào `vocab-group-not-found` ("Không tìm thấy nhóm từ vựng").

**Format nhãn chống lặp chữ `Vocabulary`:**
```ts
const VOCAB_PREFIX_RE =
	/^(?:vocabulary|vocab|từ\s*vựng)(?:\b|[\s:(\-–—])/iu;

export function formatWeeklyVocabEntry(name: string, url: string): string {
	const trimmed = name.trim();
	const label = VOCAB_PREFIX_RE.test(trimmed)
		? trimmed
		: `Vocabulary (${trimmed})`;
	return `${label}: ${url}`;
}
```
Ví dụ:
- `name = "WEEK 7"` → `"Vocabulary (WEEK 7): https://lms.msmy.io.vn/student/practice/vocabulary/groups/..."`
- `name = "Vocabulary (WEEK 7)"` → `"Vocabulary (WEEK 7): https://..."` (không thành `Vocabulary (Vocabulary (WEEK 7))`)
- `name = "Từ vựng tuần 7"` → `"Từ vựng tuần 7: https://..."`

**Guard chống nhầm `"Week 7"` thành `Lesson 7`:**
Trong [vocab-sort.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/lib/vocab-sort.ts#L18-L19), `LESSON_NUMBER_IN_TITLE_RE` có chứa `week` (`\b(?:lesson|buổi|bài|unit|day|week|chủ\s*đề)\s*#?\s*0*(\d+)\b`). Do đó trong `weekly-template-context.ts`, viết helper cục bộ `resolveDeckLessonNumber(deck)`:
```ts
const EXPLICIT_LESSON_RE =
	/\b(?:lesson|buổi|bài|unit|day|chủ\s*đề)\s*#?\s*0*(\d+)\b/iu;
const WEEK_NUMBER_RE = /\b(?:week|tuần)\s*#?\s*0*(\d+)\b/iu;

function resolveDeckLessonNumber(deck: KernelVocabDeckRow): number | null {
	if (
		typeof deck.lessonNumber === "number" &&
		Number.isInteger(deck.lessonNumber) &&
		deck.lessonNumber > 0
	) {
		return deck.lessonNumber;
	}
	if (!EXPLICIT_LESSON_RE.test(deck.title) && WEEK_NUMBER_RE.test(deck.title)) {
		return null; // Không lấy số tuần làm lessonNumber
	}
	const parsed = extractLessonNumberFromTitle(deck.title);
	return parsed !== null && parsed > 0 ? parsed : null;
}
```

**Phân vùng 3 scope ứng viên từ `KernelSnapshot`:**
1. **`scope: "class"` (`accessWarning: null`)** — duy nhất scope được phép autofill:
   - `classDecks = vocabDecks.filter((d) => d.classId === cls.id)`.
   - `classGroups`: các `vocabGroups` có ≥ 1 deck nằm trong `classDecks`.
2. **`scope: "suggested_pending"` (`accessWarning: "pending_suggestion"`)** — chỉ hiển thị trong dropdown thủ công:
   - Lấy `targetStudentIds`: `[selectedStudentId]` nếu đã chọn 1 học viên, ngược lại tất cả `enrollment.studentId` có `classId === cls.id && status === "active"`.
   - Tìm `pendingDeckIds` từ `vocabSuggestions` có `studentId ∈ targetStudentIds` và `deckId` không thuộc `classDecks`.
   - Gom thành nhóm (nếu có `groupId` hợp lệ) hoặc deck lẻ chưa nhóm.
3. **`scope: "other_org"` (`accessWarning: "not_assigned_to_class"`)** — chỉ hiển thị trong dropdown thủ công:
   - Các `vocabGroups` còn lại trong org có ≥ 1 deck (chưa nằm trong `classGroups` và chưa nằm trong nhóm `suggested_pending`), kèm các deck độc lập không thuộc nhóm (nếu cần) — sắp xếp theo tên tiếng Việt `localeCompare(..., "vi")`.

**Thuật toán tự khớp 2 tầng trên `scope: "class"` (khi `selectedVocabValue === "auto"`):**
- **Tầng 1 — Khớp `session.index` của tuần:**
  1. Thu thập danh sách `sessionIndexes = bucket.sessions.map((e) => e.session.index).filter((n) => n > 0)`.
  2. Duyệt theo thứ tự `sessionIndexes`, tìm `classDecks` thỏa `resolveDeckLessonNumber(deck) === idx`.
  3. Với mỗi deck khớp:
     - Nếu `deck.groupId` tồn tại trong `vocabGroups` và `buildStudentVocabGroupUrl(deck.groupId, origin)` khác `null` → tạo target `kind: "group"`, dedupe theo `group:${groupId}`.
     - Ngược lại dùng `buildStudentVocabDeckUrl(deck.id, origin)` → tạo target `kind: "deck"`, dedupe theo `deck:${deck.id}`.
  4. Nếu có ≥ 1 target → trả `{ matchedBy: "lesson", targets, text: targets.map(...).join("\n"), accessWarning: null }`.
- **Tầng 2 — Khớp `moduleTitle` / số tuần (chỉ chạy khi Tầng 1 rỗng):**
  1. Chuẩn hóa tên để so sánh (`normalizeVocabMatchKey`): bỏ dấu tiếng Việt, thường hóa, bỏ tiền tố `Vocabulary`/`Vocab`/`Từ vựng`, bỏ ngoặc `()[]`, gom khoảng trắng.
  2. **2a (khớp tên `moduleTitle` ↔ `classGroups`):** tập `moduleKeys` từ `entry.lessonInfo.moduleTitle` của các buổi trong tuần; tìm `classGroups` có `normalizeVocabMatchKey(group.name)` trùng khớp hoặc chứa nhau (độ dài tối thiểu `>= 4` ký tự tránh khớp nhiễu).
  3. **2b (khớp số tuần trong `moduleTitle` ↔ `classGroups`):** trích `moduleWeekNums` bằng `WEEK_NUMBER_RE` từ `moduleTitle`; tìm `classGroups` có `extractWeekNumber(group.name) ∈ moduleWeekNums`.
  4. **2c (khớp `bucket.weekOrdinal` ↔ `classGroups`):** chỉ chạy khi `moduleWeekNums.size === 0`; tìm `classGroups` có `extractWeekNumber(group.name) === bucket.weekOrdinal`.
  5. **2d (fallback deck chưa phân nhóm của lớp):** nếu `2a–2c` đều rỗng, áp dụng cùng thứ tự `2a → 2b → 2c` trên các `classDecks` không có `groupId` hợp lệ.
  6. Nếu vẫn rỗng → trả `{ matchedBy: "none", targets: [], text: "", accessWarning: null }` (để `{{week_vocabulary}}` xuất hiện trong `missingKeys`, giáo viên chủ động chọn từ dropdown hoặc chọn `"Không kèm từ vựng"` — tuyệt đối không tự chèn link chết 404/rỗng).

**Bộ chọn thủ công (`buildWeeklyVocabPickerOptions`):**
- Giá trị cố định:
  - `"auto"` → `"Tự động khớp theo tuần (khuyến nghị)"`
  - `"none"` → `"Không kèm từ vựng"`
- 3 `<optgroup>`:
  1. `"Từ vựng của lớp (học viên mở được ngay)"` (`scope: "class"`, `accessWarning: null`)
  2. `"Đang gợi ý cho học viên (chờ xác nhận)"` (`scope: "suggested_pending"`, `accessWarning: "pending_suggestion"`)
  3. `"Nhóm từ vựng khác trong trung tâm (chưa giao cho lớp)"` (`scope: "other_org"`, `accessWarning: "not_assigned_to_class"`)
- Khi giáo viên chọn thủ công giá trị `"group:<id>"` hoặc `"deck:<id>"` ngoài `scope: "class"`, UI hiển thị banner cảnh báo amber (`data-testid="composer-vocab-access-warning"`):
  - `pending_suggestion`: *"Bộ từ này mới ở trạng thái gợi ý (chờ học viên chấp nhận). Học viên mở link trước khi chấp nhận có thể gặp trang không tìm thấy."*
  - `not_assigned_to_class`: *"Nhóm/bộ từ này chưa được giao cho lớp. Học viên chưa có quyền truy cập có thể gặp trang trống hoặc không tìm thấy."*

> **Hướng mở rộng tương lai (ngoài phạm vi PR này):** Nếu sau này muốn autofill cả các bộ từ gợi ý đã được học viên *chấp nhận*, cần bổ sung projection `accepted` suggestion pairs (`studentId`, `deckId`) vào `KernelSnapshot` ở một task server riêng.

---

## 5. Thiết kế tích hợp UI & 3 điểm vào

### 5.1. Phát hiện mẫu tuần & Props mới của `TemplateComposerModal`

Helper thuần trong `weekly-template-context.ts`:
```ts
export function isWeeklyMessageTemplate(
	tpl: Pick<MessageTemplateDto, "defaultSlug" | "body"> | null | undefined,
): boolean {
	if (!tpl) return false;
	if (tpl.defaultSlug === WEEKLY_LESSON_DEFAULT_SLUG) return true;
	return extractTemplateVariables(tpl.body).some((key) =>
		(WEEKLY_TEMPLATE_VARIABLE_KEYS as readonly string[]).includes(key),
	);
}
```
→ Hoạt động cho cả mẫu mặc định `daily-lesson-weekly-prep` lẫn mẫu giáo viên nhân bản hoặc tự tạo có chèn `{{week_schedule}}` / `{{week_lessons}}` / `{{week_vocabulary}}` / `{{week_range}}`.

Mở rộng `TemplateComposerModalProps` (mọi prop mới đều optional — 100% tương thích ngược):
```ts
initialDefaultSlug?: string;
lockedClass?: boolean;
initialWeekAnchorDateISO?: string;
```

### 5.2. Quản lý trạng thái trong [template-composer-modal.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/template-composer-modal.tsx)

1. **`preferInitialSlug` state:** khởi tạo `Boolean(initialDefaultSlug && !initialTemplateId)` khi modal mở. Trong `selectedTemplate` `useMemo`:
   - Nếu `selectedTemplateId` khớp mẫu trong `categoryTemplates` → dùng nó.
   - Else nếu `preferInitialSlug && initialDefaultSlug` → tìm `t.defaultSlug === initialDefaultSlug` trong `categoryTemplates`.
   - Fallback an toàn: `categoryTemplates[0] ?? null` (khi org đã xóa mẫu tuần).
   - Khi người dùng bấm chọn mẫu khác hoặc đổi nhóm → set `preferInitialSlug = false`.
2. **`weeklyBuckets` luôn tính khi `selectedClass && activeCategory === "daily_lesson"`** (KHÔNG bị chặn bởi `sessionContext` để Điểm vào 2 chuyển sang mẫu tuần vẫn hoạt động mượt):
   - Tính bằng `buildClassWeeklyBuckets` dùng `data.lessons`, `data.syllabi`, `data.classSessions`, `data.holidayShifts`.
3. **State tuần & từ vựng:**
   - `selectedWeekStartISO` (`string`, mặc định `""` → resolve bằng `pickDefaultWeeklyBucket(weeklyBuckets, todayISOVietnam(), sessionContext?.dateISO ?? initialWeekAnchorDateISO)`).
   - `selectedVocabValue` (`string`, mặc định `"auto"`).
   - Khi đổi lớp: reset `selectedSessionDateISO = ""`, `selectedWeekStartISO = ""`, `selectedVocabValue = "auto"`, `isManualEdit = false`.
   - Khi đổi tuần: reset `selectedVocabValue = "auto"`, `isManualEdit = false`.
4. **Danh sách học viên khi `lockedClass && selectedClass && !sessionContext`:**
   - Lọc từ `data.enrollments` có `classId === selectedClass.id && status === "active"` (fallback `selectedClass.studentIds`), map sang `data.students` — tránh hiện cả học viên lớp khác khi mở từ `ClassSessionsSection`.
5. **Render preview:**
   - `omitKeys = isWeeklyTemplate && selectedVocabValue === "none" ? ["week_vocabulary"] : undefined`.
   - Gọi `renderMessageTemplate(selectedTemplate.body, contextValues, { omitKeys })`.
   - Khi `isWeeklyTemplate` = `true`:
     - Hiện `composer-week-select` (khi `weeklyBuckets.length > 0`) và `composer-vocab-select`.
     - Ẩn `composer-session-select` và banner buổi lẻ `sessionContext` (giữ `sessionContext` trong memory để khi giáo viên bấm chuyển lại mẫu buổi lẻ vẫn bảo toàn đầy đủ dữ liệu buổi).
   - Khi `isWeeklyTemplate` = `false`: giữ nguyên giao diện hiện hành.

### 5.3. Ba điểm vào

| Điểm vào | File | Điều kiện & Props truyền vào `TemplateComposerModal` | Hành vi kỳ vọng |
| --- | --- | --- | --- |
| **1. Nút header lịch tuần** | [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L476-L526) | Thêm nút `"Soạn tin lịch tuần"` (`data-testid="class-weekly-template-open-btn"`) cạnh `"Cắt sách theo buổi"` / `"Tạo link Zoom tự động"`. Hiện khi `supportsMaterials && weeklyBuckets.length > 0`. State riêng `weeklyTemplateModalOpen` (đóng khi `cls.id` đổi). Lazy-mount modal khi mở → `0` request `/api/message-templates` lúc load trang. Props: `initialCategory="daily_lesson"`, `lockedCategory="daily_lesson"`, `initialDefaultSlug="daily-lesson-weekly-prep"`, `initialClassId={cls.id}`, `lockedClass`, `initialStudentId={undefined}`. | Mặc định `"Cả lớp (các bạn)"`, chọn sẵn tuần gần nhất `>= todayVN` (CN 20/12 → 21–27/12), tự điền `week_schedule`, `week_lessons`, `week_vocabulary`. Có thể đổi học viên, tuần, từ vựng, chọn `"Không kèm từ vựng"`, sửa tay và copy 1-click. |
| **2. Từ buổi lẻ → chuyển sang mẫu tuần** | [class-sessions-section.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/class-detail/class-sessions-section.tsx#L1094-L1107) | Bấm `session-template-open-<dateISO>` rồi trong modal chọn `"Chuẩn bị bài học cả tuần"`. | Tự neo `composer-week-select` vào tuần chứa `sessionContext.dateISO`; ẩn banner buổi lẻ, hiện bộ chọn tuần + từ vựng. Chuyển lại mẫu buổi lẻ vẫn giữ nguyên dữ liệu buổi cũ. |
| **3. Từ ngân hàng `/templates`** | [templates-workspace.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/components/templates/templates-workspace.tsx#L605-L611) | Bấm `"Dùng & sao chép"` trên card `"Chuẩn bị bài học cả tuần"`. | Chưa chọn lớp → hiện cảnh báo `missingKeys` (`class_name`, `week_schedule`, `week_lessons`, `week_vocabulary`). Chọn lớp → tự chọn tuần mặc định + autofill đủ trường. |

**Danh sách `data-testid` mới cho QA/E2E:**
- `class-weekly-template-open-btn`
- `composer-week-select`
- `composer-vocab-select`
- `composer-vocab-access-warning`

---

## 6. Ma trận kiểm thử & Cập nhật test cũ

### 6.1. Danh sách chính xác các file test cũ cần cập nhật assertion `9 → 10`

Đã audit trực tiếp trong worktree bằng `rg`:

| File | Dòng thực tế | Thay đổi |
| --- | --- | --- |
| [packages/api/src/message-template-contracts.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/packages/api/src/message-template-contracts.test.ts#L39-L51) | L39–42, L50 | `DEFAULT_MESSAGE_TEMPLATES`: `9 → 10`; `slugs.size`: `9 → 10`; per-category count: `tuition: 3`, `feedback: 3`, `daily_lesson: 4` (không còn vòng lặp chung `expect(inCat).toHaveLength(3)`). |
| [apps/server/src/routes/message-templates.test.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/server/src/routes/message-templates.test.ts) | L139, L153–158, L191, L196–199, L417–423, L431, L444, L630, L637–642 | Org đầy đủ: `9 → 10`, `all: 9 → 10`, `daily_lesson: 3 → 4`; `ta`/`class_teacher`: `6 → 7`, `all: 6 → 7`, `daily_lesson: 3 → 4`. (Giữ nguyên `tuition: 3` và `feedback: 3`.) |
| [apps/web/src/routes/_auth/templates/index.test.tsx](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/web/src/routes/_auth/templates/index.test.tsx#L147-L161) | L147 | Cập nhật mô tả `"renders all 10 seeded templates..."` và assert thấy thêm `"Chuẩn bị bài học cả tuần"`. (Helper `listPayload` đã tính động nên không hardcode số.) |
| [apps/e2e/specs/message-templates.spec.ts](file:///data/projects/teacher-os-feat-weekly-lesson-template/apps/e2e/specs/message-templates.spec.ts#L139-L237) | L140, L151, L158 (`9 → 10`); L175 (`10 → 11`); L196 (`11 → 12`); L205 (`10 → 11`); L214 (`9 → 10`); L222 (`10 → 11`); L231 (comment); L236 (`9 → 10`) | Giữ nguyên L148 (`toHaveCount(3)`) vì đang lọc riêng nhóm `Gửi học phí`. |

> **Các file test khác đã kiểm tra (KHÔNG hardcode `9`):** `apps/web/src/routes/_auth/students/$studentId.test.tsx`, `apps/web/src/routes/_auth/tuition/$invoiceId.test.tsx`, `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`, `apps/web/src/routes/_auth/route-loaders.test.ts`.

### 6.2. Ma trận test case mới theo 4 tầng

| Tầng | File test | Các case bắt buộc phủ |
| --- | --- | --- |
| **1. Contracts** | `packages/api/src/message-template-contracts.test.ts` | • Đủ 10 seed (`3/3/4`), `seedVersion` hợp lệ (`9 × v1`, `1 × v2`), `CURRENT_MESSAGE_TEMPLATE_SEED_VERSION === 2`.<br>• `getVariablesForCategory("daily_lesson")` chứa `week_schedule`, `week_lessons`, `week_vocabulary`, `week_range` (không rò sang `tuition`/`feedback`).<br>• `buildSampleTemplateValues("daily_lesson")` render 10 mẫu với `missingKeys: []`.<br>• `renderMessageTemplate` với `omitKeys`: đủ 6 case biên ở §2.4 (kể cả single-pass nested injection). |
| **2. DB & Server** | `apps/server/src/routes/message-templates.test.ts`, `apps/server/src/study-pack-migration.test.ts` | • Org mới: seed 10 mẫu và ghi `message_template_seed.seed_version = 2`.<br>• Org v1 nâng cấp (xóa trước 2 mẫu v1): sau `GET /api/message-templates` chỉ chèn `daily-lesson-weekly-prep`, **không** hồi sinh 2 mẫu v1, `seed_version` lên `2`, giữ nguyên `seededAt`.<br>• Org v1 đã xóa hết 9 mẫu v1 trước rollout: sau rollout chỉ có đúng `1` mẫu v2.<br>• Xóa mẫu v2 sau rollout rồi đọc lại: trả `[]`, không mọc lại.<br>• Concurrent upgrade v1 → v2 qua `Promise.all` (2 user gọi đồng thời): cả hai `200`, đúng `1` bản ghi v2.<br>• `ta` là người gọi đầu tiên trên org v1 nâng cấp: `ta` thấy `7` mẫu (`tuition: 0, daily_lesson: 4`), `owner` gọi sau thấy đủ `10`.<br>• Legacy org không có row `message_template_seed` nhưng đã có mẫu: tạo cờ `seed_version = 2`, chỉ thêm mẫu v2.<br>• `reset-defaults` (`missing_only` & `restore_all`): khôi phục được mẫu v2 nếu đã xóa; `class_teacher` gọi không chạm `tuition`.<br>• Migration chain `0139 → 0140`: pass `study-pack-migration.test.ts` (`prevId` khớp `0139`) và assert `entry140.when > entry139.when`. |
| **3. Web unit & integration** | `apps/web/src/lib/weekly-template-context.test.ts` (mới), `apps/web/src/lib/template-context.test.ts`, `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx`, `apps/web/src/routes/_auth/templates/index.test.tsx` | • `buildClassWeeklyBuckets`: loại đủ 4 dạng buổi không hoạt động (`cancelled`, `holiday`, buổi manual 0-row trong `holidayShifts`, buổi toàn bộ `absent + excused_shift`).<br>• `pickDefaultWeeklyBucket`: CN `2026-12-20` → tuần `21–27/12` (Lesson 20 & 21), T3 `2026-12-22` → `21–27/12`, T5 `2026-12-24` → `28/12–03/01`, lớp đã kết thúc → tuần cuối, `anchorDateISO` ưu tiên đúng tuần.<br>• `formatWeeklySchedule`: 1 khung giờ `(T2+T4)`, tuần khuyết 1 buổi `(T4)`, tuần có buổi bù `(T4+T6)`, đa khung giờ `19:00–20:30 (T2), 20:00–21:30 (T5)`, fallback `parseSchedule(cls.schedule)` và chuỗi legacy tự do.<br>• `formatWeeklyLessons`: format `Lesson N: <url>`, buổi `index === 0` fallback `Buổi dd/MM`, fail-closed khi `supportsSessionLinks === false` hoặc `classId` không hợp lệ.<br>• `resolveWeeklyVocabulary`: Tầng 1 (2 bài chung 1 nhóm dedupe còn 1 dòng; 2 bài khác nhóm ra 2 dòng; deck chưa phân nhóm fallback `buildStudentVocabDeckUrl`; guard không nhầm `"Week 7"` thành Lesson 7); Tầng 2 (`moduleTitle` khớp tên / số tuần; `weekOrdinal` fallback khi `moduleTitle` không có số tuần; chống lặp chữ `Vocabulary`); chỉ autofill `scope: "class"`, không tự lấy `suggested_pending` hay `other_org`.<br>• `buildWeeklyVocabPickerOptions`: đủ 3 `<optgroup>`, chọn `suggested_pending` hoặc `other_org` bật cảnh báo `composer-vocab-access-warning`.<br>• `TemplateComposerModal` & 3 điểm vào: lazy-fetch `0` request trước khi bấm; mở nút `class-weekly-template-open-btn` mặc định `"Cả lớp (các bạn)"` + đúng mẫu tuần + autofill đầy đủ; chọn `"Không kèm từ vựng"` xóa sạch dòng và 0 `missingKeys`; đổi lớp reset tuần/từ vựng và đóng modal khi chuyển route `classId`; mở từ buổi lẻ chuyển sang mẫu tuần neo đúng tuần; mở từ `/templates` chưa chọn lớp cảnh báo biến thiếu, chọn lớp autofill đúng. |
| **4. E2E** | `apps/e2e/specs/message-templates.spec.ts` | • Cập nhật toàn bộ assertion `9 → 10` ở Flow 1.<br>• Bổ sung kịch bản mở nút `"Soạn tin lịch tuần"` trên `/classes/$classId` với lớp có 2 buổi trong tuần (T2 + T4) và nhóm từ vựng gắn lớp → verify autofill `week_schedule`, `week_lessons`, `week_vocabulary`, thử chuyển `"Không kèm từ vựng"` verify xóa dòng sạch, sao chép clipboard khớp preview. |

---

## 7. Danh sách file dự kiến tạo / sửa cho Đợt 2

| Nhóm | File | Hành động | Nội dung chính |
| --- | --- | --- | --- |
| `packages/api` | `packages/api/src/message-template-contracts.ts` | Sửa | Thêm 4 biến tuần, mẫu thứ 10 (`seedVersion: 2`), `CURRENT_MESSAGE_TEMPLATE_SEED_VERSION`, `omitKeys` trong `renderMessageTemplate`. |
| `packages/api` | `packages/api/src/message-template-contracts.test.ts` | Sửa | Cập nhật `9 → 10`, test 4 biến mới, `seedVersion`, 6 case biên `omitKeys`. |
| `packages/db` | `packages/db/src/schema/message-template.ts` | Sửa | Thêm cột `seedVersion` (`default(1)`), cập nhật doc comment. |
| `packages/db` | `packages/db/src/migrations/0140_message_template_seed_version.sql` | Tạo mới | `ALTER TABLE message_template_seed ADD seed_version integer DEFAULT 1 NOT NULL;`. |
| `packages/db` | `packages/db/src/migrations/meta/_journal.json` | Sửa | Thêm entry `idx: 140` với `when: 1797936000000`. |
| `packages/db` | `packages/db/src/migrations/meta/0140_snapshot.json` | Tạo mới | Snapshot nối `prevId` của `0139_snapshot.json` + cột `seed_version`. |
| `apps/server` | `apps/server/src/lib/message-templates.ts` | Sửa | Nâng cấp `ensureDefaultMessageTemplates` theo `seed_version` + helper `toSeedRow`. |
| `apps/server` | `apps/server/src/routes/message-templates.test.ts` | Sửa | Cập nhật `9 → 10` (`6 → 7`), bổ sung test upgrade v1→v2, xóa v1/v2, concurrent, RBAC, `reset-defaults`. |
| `apps/web` | `apps/web/src/lib/weekly-template-context.ts` | Tạo mới | Pure helpers gom tuần, chọn tuần mặc định, format lịch/bài học/từ vựng, picker 3 scope. |
| `apps/web` | `apps/web/src/lib/weekly-template-context.test.ts` | Tạo mới | Unit test đầy đủ cho mọi nhánh & edge case của module trên. |
| `apps/web` | `apps/web/src/lib/template-context.ts` | Sửa | Thêm 4 field optional `weekSchedule`, `weekLessons`, `weekVocabulary`, `weekRange`. |
| `apps/web` | `apps/web/src/lib/template-context.test.ts` | Sửa | Test ánh xạ 4 biến tuần mới. |
| `apps/web` | `apps/web/src/components/templates/template-composer-modal.tsx` | Sửa | Props `initialDefaultSlug`/`lockedClass`/`initialWeekAnchorDateISO`, chọn tuần + từ vựng + cảnh báo quyền + `omitKeys`. |
| `apps/web` | `apps/web/src/components/class-detail/class-sessions-section.tsx` | Sửa | Thêm nút `class-weekly-template-open-btn`, lazy-mount modal lịch tuần, truyền `holidayShifts` / lớp học viên. |
| `apps/web` | `apps/web/src/routes/_auth/templates/index.test.tsx` | Sửa | Cập nhật mô tả/assertion 10 mẫu và test autofill mẫu tuần từ `/templates`. |
| `apps/web` | `apps/web/src/routes/_auth/classes/$classId.sessions.test.tsx` | Sửa | Test điểm vào 1 & 2, lazy-fetch, reset khi đổi `classId`. |
| `apps/e2e` | `apps/e2e/specs/message-templates.spec.ts` | Sửa | Cập nhật assertion `9 → 10` + kịch bản E2E soạn tin lịch tuần & `"Không kèm từ vựng"`. |

*(Khi chốt PR phát hành, cập nhật thêm `docs/production-release-runbook.md` và `CHANGELOG.md` theo quy trình release hiện hành.)*

**Thứ tự verify Đợt 2:**
1. `pnpm --filter @teacher-os/api test`
2. `pnpm --filter server test src/routes/message-templates.test.ts src/study-pack-migration.test.ts`
3. `pnpm --filter web test src/lib/weekly-template-context.test.ts src/lib/template-context.test.ts src/routes/_auth/templates/index.test.tsx 'src/routes/_auth/classes/$classId.sessions.test.tsx'`
4. `pnpm check-types` & `pnpm biome check` (trên các file sửa/tạo)
5. Playwright E2E `apps/e2e/specs/message-templates.spec.ts`

---

## 8. Rủi ro & Pitfall kỹ thuật cần tránh

1. **`when` trong `_journal.json` bị lùi thời gian:** `0139` đang đặt `when: 1797849600000` (tương lai so với ngày 2026-12-20). Phải đặt `0140` là `1797936000000`, nếu không migrator bỏ qua im lặng trên DB đã chạy `0139`.
2. **Đứt chuỗi `prevId` trong `meta/`:** `0140_snapshot.json` bắt buộc trỏ `"prevId": "cc456d75-d5a7-44cc-8de1-4bb3ef91e797"` của `0139_snapshot.json`, nếu không `study-pack-migration.test.ts` fail.
3. **`extractLessonNumberFromTitle` nhầm số tuần thành số bài:** regex trong `vocab-sort.ts` có keyword `week`, nên bắt buộc đi qua guard `resolveDeckLessonNumber` để `"Week 7"` không bị khớp nhầm với `Lesson 7`.
4. **Link chết do `vocabSuggestions` chỉ chứa `pending`:** tuyệt đối không autofill deck/group từ `vocabSuggestions` của `KernelSnapshot`; chỉ tự chọn `vocabDecks` có `classId === cls.id`, còn lại để trong `<optgroup>` thủ công kèm cảnh báo.
5. **Bỏ sót `weeklyBuckets` khi có `sessionContext`:** không được thêm guard `if (sessionContext) return []` khi tính `weeklyBuckets` (khác với `resolvedClassSessionList` hiện tại), nếu không Điểm vào 2 chuyển sang mẫu tuần sẽ mất dropdown tuần & từ vựng.
6. **Phá vỡ lazy-fetch `/api/message-templates`:** chỉ mount `<TemplateComposerModal open ... />` khi giáo viên thực sự bấm mở nút `"Soạn tin lịch tuần"` hoặc `"Soạn tin"` buổi lẻ (0 request nền khi mở trang lớp).

---

## 9. Kiểm chứng Đợt 1

- **Đã xác minh:** Toàn bộ hợp đồng, schema, migration `_journal.json`/`0139_snapshot.json`, logic `ensureDefaultMessageTemplates`, quyền truy cập `vocab-provision.ts`/`snapshot.ts`/`vocab-overview-helpers.ts`, `class-sessions.ts`, `week-grid.ts`, `template-composer-modal.tsx`, và toàn bộ assertion số lượng `9 → 10` trong 4 file test đã được đọc trực tiếp từ worktree `/data/projects/teacher-os-feat-weekly-lesson-template` (`origin/develop` @ `871ed64c`).
- **Chưa thực hiện ở Đợt 1 (thuộc Đợt 2):** Chưa chỉnh sửa mã nguồn, chưa sinh migration `0140`, chưa chạy unit/integration/E2E test (worktree hiện không có `node_modules` cài sẵn).
