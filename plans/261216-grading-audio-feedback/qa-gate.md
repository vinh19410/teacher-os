# Báo cáo QA Gate (Wave 3 & Wave 3B) — Ghi âm Nhận xét Song song Văn bản khi Chấm bài Speaking & Writing

- **Tính năng:** Giáo viên ghi âm phần nhận xét khi chấm bài Speaking & Writing (hiển thị cả 2 khi có nhận xét văn bản)
- **Worktree:** `/data/projects/teacher-os-feat-grading-audio-feedback`
- **Nhánh:** `feat/grading-audio-feedback` (base `origin/develop` @ `ab1efd30`)
- **Các Commit được kiểm định:**
  1. `b6325f9a` — `feat(db,api,server): add grading feedback audio migration, contracts, and API routes`
  2. `0fbad910` — `feat(web,student): add teacher audio feedback recorder and dual student playback UI`
  3. `fa05139f` — `test(e2e): add grading audio feedback Playwright spec and POT screenshots`
  4. `50543f30` — `docs(qa): add Wave 3 QA gate report for grading audio feedback`
  5. `b7c6b676` — `fix(grading-audio): resolve Wave 3 QA findings (P0-1, P1-1, P2-1..P2-3)`
- **Ngày kiểm định:** `2026-12-16` (Wave 3 & tái kiểm định Wave 3B)
- **Test Architect:** Trang (Test Architect)

## Phán quyết QA Gate: **`PASS`** (`0` P0 · `0` P1 · `0` P2 mở; `P2-4` chấp nhận không chặn — nâng từ `FAIL` ở Wave 3 @ `fa05139f` sau khi tái kiểm định `b7c6b676` ở Wave 3B)

### Tóm tắt lý do phán quyết
- **Wave 3 (`fa05139f`):** Kiến trúc tổng thể (`ADR-001`..`005`), cô lập dữ liệu nháp `BR-AUDIO-01`, RBAC & chống IDOR, đủ 9 điểm dọn rác R2, 4 tổ hợp hiển thị nhận xét trên đủ 4 bề mặt (cả 4 điểm gọi `AttemptGradeCard` & `WritingReview`), `37/37` `data-testid`, 8/8 ảnh POT và `17/17` file / `201/201` Vitest tests chạy độc lập đều đạt chất lượng rất cao; tuy nhiên bị chặn bởi `P0-1` (`_journal.json` `when` không đơn điệu) và `P1-1` (thiếu `feedbackAudioAction: "keep"`).
- **Wave 3B (`b7c6b676`):** Bản vá `b7c6b676` đã khắc phục triệt để `P0-1`, `P1-1` và `P2-1..P2-3`. Đã tái kiểm định độc lập trên `b7c6b676` với **`8/8` file / `164/164` Vitest tests trọng yếu PASS** (cộng gộp tổng **`17/17` file / `206/206` tests PASS**), Biome **`0` lỗi / `0` cảnh báo mới** trên 6 file đã sửa (`177` cảnh báo repo có sẵn trên toàn bộ `3036` file — giảm `3` so với `180` ở Wave 3), `server` & `web` `check-types` **PASS**, và kiểm tra trực tiếp tính đơn điệu tăng trên toàn bộ `137` entries của `_journal.json` + chuỗi `prevId` snapshot `0135 → 0136` → đủ điều kiện cấp **`PASS`**.

---

## 1. Danh sách Phát hiện theo Mức độ (`P0 / P1 / P2`)

### Bảng tổng hợp

| Mã | Mức độ | Thành phần / Vị trí | Tóm tắt vấn đề | Trạng thái |
| :--- | :---: | :--- | :--- | :--- |
| `P0-1` | **P0** | `packages/db/src/migrations/meta/_journal.json:960`, `apps/server/src/grading-feedback-audio-migration.test.ts` | `when` của `0136` (`1797434427007`) < `0135` (`1797504000000`) → Drizzle `migrate()` bỏ qua `0136` trên DB đã ở `0135` | Đã khắc phục & xác minh (`b7c6b676`) |
| `P1-1` | **P1** | `apps/web/src/routes/_auth/grading/$attemptId.tsx:1318-1322` (và `:1297`) | Nhánh giữ nguyên audio sau publish kiểm `data.feedbackAudioDraft` (luôn `undefined`) nên thiếu `feedbackAudioAction: "keep"`, có thể tự commit/xoá staging mồ côi | Đã khắc phục & xác minh (`b7c6b676`) |
| `P2-1` | **P2** | `apps/server/src/routes/grading-feedback-audio.test.ts:783,815`, `apps/web/src/components/grading/feedback-audio-recorder.test.tsx:635` | 3 cảnh báo Biome mới (`noNonNullAssertion` ×2, `noUnusedVariables` ×1) | Đã khắc phục & xác minh (`b7c6b676`) |
| `P2-2` | **P2** | `apps/server/src/routes/grading.ts:2611-2619` | `DELETE` race khi vừa publish trả `409 FEEDBACK_AUDIO_LOCKED_PUBLISHED` cho cả `ta` (khác nhánh `PUT` `:2505-2513` trả `403 GRADE_PUBLISH_FORBIDDEN`) | Đã khắc phục & xác minh (`b7c6b676`) |
| `P2-3` | **P2** | `apps/web/src/components/grading/feedback-audio-recorder.tsx:1619-1622` | Copy xác nhận xoá trên bài đã publish chưa có audio cũ vẫn ghi *"Đánh dấu gỡ ... sau khi bạn bấm 'Cập nhật điểm'"* dù sẽ xoá ngay local staged | Đã khắc phục & xác minh (`b7c6b676`) |
| `P2-4` | **P2** | `plans/reports/grading-audio-feedback-*.png` | 8 ảnh POT đều chụp màn Writing tổ hợp (c) ở trạng thái `ready/published`; `student-375-light.png` (`375×812`) không `fullPage` nên text dưới audio nằm ngay dưới mép `812px` | Chấp nhận (đã cover E2E/Vitest) |

### Chi tiết từng phát hiện

#### `P0-1` (Blocker — Migration Skip): `packages/db/src/migrations/meta/_journal.json:960`
- **Hiện tượng:** Entry `idx: 136` (`0136_grading_feedback_audio`) có `"when": 1797434427007`, **nhỏ hơn** entry `idx: 135` (`0135_quiz_attempt_option_bank_snapshot`, `"when": 1797504000000`) là **`-69.572.993 ms`** (~19,3 giờ). Trong toàn bộ 137 entry (`0000`..`0136`), `0136` là migration duy nhất phá vỡ tính đơn điệu tăng (`when[i] > when[i-1]`) vốn được kiểm bắt buộc ở các migration trước (`0132`, `0133`, `0134`, `0135`).
- **Tác động:** `drizzle-orm/libsql/migrator.js` so sánh `Number(lastDbMigration[2]) < migration.folderMillis`. Trên mọi DB đã áp tới `0135` (SQLite dev local, `apps/e2e/local.db` khi nâng cấp gia tăng, hoặc bất kỳ môi trường nào dùng Drizzle `migrate()`), `migrate()` **âm thầm bỏ qua `0136_grading_feedback_audio.sql`** → `/readyz` trả `503 {"ok":false}` và mọi query tới `quiz_attempt.feedback_audio_key` hoặc `grading_feedback_audio_draft` lỗi runtime. *(Ghi chú: production Cloudflare D1 chạy `prepareFlatMigrations` của Alchemy theo tên file `.sql` không đọc `_journal.json`, nhưng vẫn vi phạm bất biến migration của repo và làm hỏng nâng cấp gia tăng trên libsql/local/test.)*
- **Bước tái hiện (đã chạy thực tế bằng Node ESM + `@libsql/client` + `drizzle-orm/libsql/migrator`):**
  1. Tạo DB `:memory:`, tạo bảng `__drizzle_migrations` và chèn dòng giả lập đã áp `0135` với `created_at = 1797504000000`.
  2. Gọi `await migrate(db, { migrationsFolder: "../../packages/db/src/migrations" })`.
  3. Truy vấn `SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'grading_feedback_audio_draft'` → trả về **`0` dòng** (xác nhận `0136` bị bỏ qua).
- **Khắc phục đề xuất:** Đổi `"when"` của `idx: 136` trong `packages/db/src/migrations/meta/_journal.json` thành `1797590400000` (`1797504000000 + 86_400_000`, khớp bước nhảy +1 ngày của `0131`..`0135`), và bổ sung test trong `apps/server/src/grading-feedback-audio-migration.test.ts` xác minh `entry136.when > entry135.when`, `snap136.prevId === snap135.id` và nâng cấp gia tăng bằng Drizzle `migrate()` từ `0135` sang `0136`.
- **Kết quả tái kiểm định Wave 3B (`b7c6b676`):** Đã vá `packages/db/src/migrations/meta/_journal.json:960` thành `"when": 1797590400000` (`> 1797504000000`, bước nhảy `+86.400.000 ms`, `nonMonotonic = 0` trên toàn bộ `137` entries), `0136_snapshot.json.prevId === 0135_snapshot.json.id` (`8aa967a7-d904-4f36-a5eb-84739d336748`). Bổ sung 2 test tại `apps/server/src/grading-feedback-audio-migration.test.ts:210-307`; tái chạy `grading-feedback-audio-migration.test.ts` (`3/3` PASS gồm nâng cấp gia tăng Drizzle `migrate()` từ `0135 → 0136` + bảng `grading_feedback_audio_draft` + 5 cột `feedback_audio_*` + `PROBE_QUERY`), `study-pack-migration.test.ts` (`5/5` PASS), `readiness.test.ts` (`17/17` PASS).

#### `P1-1` (Data Integrity / Vi phạm `AC-19`, `ADR-002`, `alignment.md` R4): `apps/web/src/routes/_auth/grading/$attemptId.tsx:1318-1322` (và `:1297`)
- **Hiện tượng:** Ở nhánh post-publish khi giáo viên **không** thay đổi audio (`isPublished === true && postPublishAudioChange === null`), client viết:
  ```ts
  mutation.mutate({
  	input: data.feedbackAudioDraft
  		? { ...baseInput, feedbackAudioAction: "keep" }
  		: baseInput,
  });
  ```
  Tuy nhiên `GET /api/grading/:attemptId` (`apps/server/src/routes/grading.ts:1892-1894`) **chỉ** serialize `feedbackAudioDraft` khi `loaded.row.gradedAt === null`, nên khi `isPublished === true`, `data.feedbackAudioDraft` **luôn là `undefined`** (dead code) → client gửi `POST /api/grading/:attemptId/grade` **thiếu `feedbackAudioAction`**.
- **Tác động & Bước tái hiện:**
  1. Bài đã công bố (`grade !== null`) đang có `Audio v1` (`K_v1`).
  2. Giáo viên ghi `Audio v2` → bấm `"Cập nhật điểm"` → Bước 1 `PUT /feedback-audio` thành công (ghi `grading_feedback_audio_draft` `action='replace'`, `audio_key=K_v2`), nhưng trình duyệt crash/rớt mạng/đóng tab trước khi Bước 2 `POST /grade` kịp xong (hoặc tồn tại dòng staging `action='delete'` mồ côi trong 24h trước lazy sweep).
  3. Giáo viên mở lại trang `/grading/$attemptId` → UI và `PublishGradeConfirmModal` hiển thị đúng `Audio v1`.
  4. Giáo viên chỉ sửa điểm/văn bản rồi bấm `"Cập nhật điểm"` → client gửi `POST /grade` với `feedbackAudioAction === undefined`.
  5. Server (`apps/server/src/routes/grading.ts:2772-2779`) thấy `requestedAction === undefined` nên tự suy diễn từ `stagingRow` (`action='replace'` → `"commit_draft"`, hoặc `action='delete'` → `"delete"`) → **âm thầm thay `Audio v1` bằng `Audio v2` chưa xác nhận (hoặc xoá hẳn `Audio v1`) và xoá vĩnh viễn `K_v1` trên R2!**
  6. Tương tự ở nhánh pre-publish (`$attemptId.tsx:1297`): khi `!isPublished && !draftAudioView`, việc không gửi `feedbackAudioAction: "keep"` bỏ qua guard `409 FEEDBACK_AUDIO_CONFLICT` tại `grading.ts:2818-2830` nếu TA/tab khác vừa tải audio nháp lên song song.
- **Khắc phục đề xuất:** Tại `$attemptId.tsx:1318-1322`, luôn gửi `{ ...baseInput, feedbackAudioAction: "keep" }` (đúng `alignment.md` R4 dòng 57 và `tech-spec.md` dòng 643). Tại `$attemptId.tsx:1297`, gửi `{ ...baseInput, feedbackAudioAction: "keep" }` (hợp đồng schema cho phép vì `serverWorker` deploy trước `lmsWorker`). Bổ sung test xác minh giữ nguyên `Audio v1` & dọn `K_v2` khi tồn tại orphan staging post-publish.
- **Kết quả tái kiểm định Wave 3B (`b7c6b676`):** Đã vá `$attemptId.tsx:1300-1302` và `:1323-1325` luôn gửi `{ ...baseInput, feedbackAudioAction: "keep" }`; đồng thời bổ sung `queryClient.invalidateQueries({ queryKey: gradingQueryKey(attemptId) })` khi `FEEDBACK_AUDIO_CONFLICT` tại `:534-536` (giữ ổn định `formKey` không bị remount) và bổ sung phòng vệ ở server (`apps/server/src/routes/grading.ts:2781-2790`: khi `requestedAction === undefined && loaded.row.gradedAt !== null` mặc định `"keep"`). Đã xác minh chạy `grading-feedback-audio.test.ts` (`8/8` PASS, gồm 2 test mới: post-publish `keep` & omitted `feedbackAudioAction` trên orphan `replace`/`delete` giữ nguyên `Audio v1`, xoá dòng staging & dọn R2 key mồ côi; pre-publish `PUT` draft + `POST /grade` với `"keep"` trả `409 FEEDBACK_AUDIO_CONFLICT`).

#### `P2-1` (Biome warnings trong test mới)
- 3 cảnh báo mới (0 lỗi):
  - `apps/server/src/routes/grading-feedback-audio.test.ts:783` và `:815`: `lint/style/noNonNullAssertion` (`new Response(webm).body!`).
  - `apps/web/src/components/grading/feedback-audio-recorder.test.tsx:635`: `lint/correctness/noUnusedVariables` (`rerender` không dùng).
- *(Ghi chú: 1 cảnh báo trên `apps/server/src/routes/student.ts:573` là mã có sẵn từ trước nhánh này.)*
- **Kết quả tái kiểm định Wave 3B (`b7c6b676`):** Đã thay bằng helper `bytesToStream` tại `grading-feedback-audio.test.ts:134-138,789,821` và bỏ `rerender` thừa tại `feedback-audio-recorder.test.tsx:636`. Kiểm tra `pnpm exec biome check` trên 6 file sửa đạt **`0` lỗi, `0` cảnh báo**; `pnpm exec biome check .` đạt **`0` lỗi** (`177` cảnh báo repo có sẵn trên `3036` files, giảm đúng `3` cảnh báo so với Wave 3).

#### `P2-2` (Nhất quán HTTP status trong race sub-millisecond `DELETE`)
- `apps/server/src/routes/grading.ts:2611-2619` trả `409 FEEDBACK_AUDIO_LOCKED_PUBLISHED` cho cả `ta` lẫn `teacher` khi bài vừa được publish giữa chừng trong lúc `DELETE`, trong khi nhánh `PUT` (`grading.ts:2505-2513`) phân biệt trả `403 GRADE_PUBLISH_FORBIDDEN` cho `ta`. Không ảnh hưởng bảo mật vì `publishedGuardSql` vẫn chặn thành công.
- **Kết quả tái kiểm định Wave 3B (`b7c6b676`):** Đã kiểm nhánh `!isPublished && rereadAttempt?.gradedAt !== null` tại `apps/server/src/routes/grading.ts:2611-2620`: nếu `!canPublishGrade(ctx.role)` trả `403 { error: "grade publish forbidden", code: "GRADE_PUBLISH_FORBIDDEN" }`, nhất quán với nhánh `PUT` (`:2505-2513`).

#### `P2-3` (Microcopy hộp thoại xoá audio staged trên bài đã publish chưa có audio cũ)
- `apps/web/src/components/grading/feedback-audio-recorder.tsx:1619-1622` hiện *"Đánh dấu gỡ bản ghi âm này? Bản ghi sẽ bị xoá khỏi kết quả học viên sau khi bạn bấm 'Cập nhật điểm'."* kể cả khi `isPublished && !hasPublishedPrevious` (thực tế xác nhận sẽ xoá ngay bản staged cục bộ về `idle`, không sang `pending_delete`). Đề xuất điều kiện `isPublished && hasPublishedPrevious` cho copy `pending_delete`.
- **Kết quả tái kiểm định Wave 3B (`b7c6b676`):** Đã kiểm `feedback-audio-recorder.tsx:1618-1624` phân biệt đủ 3 thông điệp (`!isPublished` → `"Xoá bản ghi âm nhận xét nháp này?"`; `isPublished && hasPublishedPrevious` → `"Đánh dấu gỡ bản ghi âm này?..."`; `isPublished && !hasPublishedPrevious` → `"Xoá bản ghi âm chưa lưu này?"`), và chạy `feedback-audio-recorder.test.tsx` (`12/12` PASS, gồm test mới `:673-729` phủ cả 3 nhánh). *(Ghi chú nhỏ không chặn: banner cảnh báo nhẹ khi `isPublished && effectiveSyncState === "staged"` ở `feedback-audio-recorder.tsx:1540-1545` vẫn nhắc "bản ghi cũ" nếu chưa kiểm `hasPublishedPrevious`, không ảnh hưởng hành vi hay AC.)*

#### `P2-4` (Độ phủ ảnh POT)
- Cả 8 ảnh POT đạt chuẩn bố cục & tương phản, nhưng đều chụp màn Writing tổ hợp (c) ở trạng thái `ready/published`, và `student-375-light.png` (`375×812`) chụp viewport không `fullPage` nên phần text nhận xét nằm ngay dưới mép dưới trình phát audio. Các màn Speaking, Hybrid `/detail`, `/history` `WritingReview`, `PublishGradeConfirmModal`, trạng thái `recording`/`pending_delete`/TA read-only đã được kiểm chứng qua assertion trong `apps/e2e/specs/grading-audio-feedback.spec.ts` và Vitest component tests.

---

## 2. Requirements Traceability Matrix

### 2.1. Ma trận Acceptance Criteria (`AC-01` .. `AC-27`)

| AC | Nội dung yêu cầu | Triển khai xác minh (File / Dòng) | Bằng chứng kiểm thử | Kết quả |
| :---: | :--- | :--- | :--- | :---: |
| `AC-01` | Hiển thị `FeedbackAudioRecorder` trên Writing/Speaking/Hybrid/Practice, cả 2 thang điểm; ẩn ở `kind: "auto"` | `apps/web/src/routes/_auth/grading/$attemptId.tsx:676,1082-1139`, `grade-form.tsx:651-676`, `grading.ts:1000-1102` | `grade-form.test.tsx`, `grading-feedback-audio.test.ts` (Writing, Speaking comm_100, Hybrid, Practice, Reading 400) | **PASS** |
| `AC-02` | Bắt đầu ghi âm, đồng hồ `mm:ss / 05:00` (`tabular-nums`), nút `Dừng & lưu` & `Huỷ` | `feedback-audio-recorder.tsx:579-826,1132-1225` | `feedback-audio-recorder.test.tsx` (test 1), `grading-audio-feedback.spec.ts` | **PASS** |
| `AC-03` | Cảnh báo tại `>= 04:30` (`270s`), tự dừng & giữ nguyên bản ghi ở `05:00` (`300s`), dừng `MediaStreamTrack` | `feedback-audio-recorder.tsx:124-126,804-825` | `feedback-audio-recorder.test.tsx` (test 2) | **PASS** |
| `AC-04` | Chặn `< 1s` / `0 bytes` (không upload), chặn `> 15 MB` & MIME/magic bytes giả (`413`/`415`/`400`) | `feedback-audio-recorder.tsx:712-736`, `grading.ts:2252-2395`, `packages/api/src/lib/feedback-audio.ts` | `feedback-audio.test.ts`, `feedback-audio-recorder.test.tsx` (test 3,4,6), `grading-feedback-audio.test.ts` (test 3) | **PASS** |
| `AC-05` | Nghe lại trực tiếp trong `GradeForm` (`localUrl` & tải từ server), `tabular-nums`, revoke `ObjectURL` | `feedback-audio-recorder.tsx:406-478,1461-1532` | `feedback-audio-recorder.test.tsx` (test 1,8,11), `grading-audio-feedback.spec.ts` (test 1,5) | **PASS** |
| `AC-06` | `Ghi lại` giữ nguyên bản cũ khi `Huỷ`, từ chối mic, `< 1s`, hoặc huỷ lỗi upload | `feedback-audio-recorder.tsx:610-643,698-736,839-902` | `feedback-audio-recorder.test.tsx` (test 3,5,7,10) | **PASS** |
| `AC-07` | `Xoá` có xác nhận inline (`role="alertdialog"`, `Escape` trả focus); pre-publish xoá draft, post-publish → `pending_delete` | `feedback-audio-recorder.tsx:958-1016,1611-1653`, `$attemptId.tsx:1115-1128` | `feedback-audio-recorder.test.tsx` (test 8,9), `grading-audio-feedback.spec.ts` (test 3,4) | **PASS** |
| `AC-08` | Tự tạm dừng `<audio>`/`<video>` khác khi bắt đầu ghi (`pauseOtherMediaElements`); `track.stop()` khi dừng/huỷ/lỗi/unmount | `feedback-audio-recorder.tsx:250-259,386-431,602`, `packages/api/src/lib/feedback-audio.ts:204-232` | `feedback-audio-recorder.test.tsx` (test 1,10,11) | **PASS** |
| `AC-09` | Lưu nháp bền vững qua reload (`PUT /feedback-audio` → R2 + `grading_feedback_audio_draft`), không lưu binary vào `localStorage` | `grading.ts:2234-2538`, `$attemptId.tsx:1095-1103`, `grade-form.tsx` | `grading-feedback-audio.test.ts` (test 1), `grading-audio-feedback.spec.ts` (test 1 reload F5) | **PASS** |
| `AC-10` | **`BR-AUDIO-01`**: cô lập tuyệt đối bản nháp khỏi mọi API học viên (`/attempts/:id`, `/detail`, `/history`, `/feedback-audio` trả `404`) | `apps/server/src/routes/student.ts:3359-3442` (0 tham chiếu `grading_feedback_audio_draft`) | `grading-feedback-audio.test.ts` (test 1), `grading-audio-feedback.spec.ts` (test 1) | **PASS** |
| `AC-11` | Phân quyền `ta` (`canReviewGrade` pre-publish OK; `403 GRADE_PUBLISH_FORBIDDEN` sau publish & `POST /grade`), `student` `403`, khác org `404`, unauth `401` | `grading.ts:2342-2357,2555-2568,2734-2739`, `grade-form.tsx:658` | `grading-feedback-audio.test.ts` (test 2), `grade-form.test.tsx`, `grading-audio-feedback.spec.ts` (test 4) | **PASS** |
| `AC-12` | Không làm mất điểm/text (`formKey` không chứa `feedbackAudioDraft`), không gây `409 E-selfomy-alignment-011`, recovery không xoá audio nháp, `hasAnyInput` bật `Lưu nháp` | `$attemptId.tsx:894-899`, `grade-form.tsx:325-328,547-558`, `grading.ts` | `grade-form.test.tsx`, `grading-feedback-audio.test.ts` (test 4) | **PASS** |
| `AC-13` | `AiCommentSuggester` & `appendFeedbackRef` (`SpeakingTranscriptPanel`) không xoá/gián đoạn audio nhận xét | `grade-form.tsx:388-438,618-676` | `grade-form.test.tsx` (test 3 trong block mới) | **PASS** |
| `AC-14` | Guardrail khoá `save-draft`/`publish-grade`, chặn submit `Enter`, hiện `audio-feedback-action-guard`, `beforeunload` + `useBlocker` | `grade-form.tsx:274-305,446-459,700-727,755-790` | `grade-form.test.tsx` (test 2 trong block mới), `grading-audio-feedback.spec.ts` (test 3 dialog guard) | **PASS** |
| `AC-15` | `PublishGradeConfirmModal` phản ánh đủ 4 tổ hợp (a, b, c, d), nghe thử on-demand / `localUrl` | `publish-grade-confirm-modal.tsx:160-394` | `publish-grade-confirm-modal.test.tsx` (6 test cũ + 3 test mới), `grading-audio-feedback.spec.ts` (test 1,2) | **PASS** |
| `AC-16` | Chốt điểm lần đầu promote nguyên tử qua `db.batch` sang `quiz_attempt.feedback_audio_*` + xoá staging; giữ nháp khi lỗi | `grading.ts:2833-2963`, `$attemptId.tsx:1286-1298` | `grading-feedback-audio.test.ts` (test 4,6), `grading-audio-feedback.spec.ts` (test 1) | **PASS** |
| `AC-17` | Post-publish thêm mới / ghi lại `Audio v2`: staging cục bộ trước, học viên vẫn nghe `Audio v1` tới khi `"Cập nhật điểm"` | `$attemptId.tsx:425-452,841-891,1104-1114`, `grading.ts:2903-3053` | `grading-feedback-audio.test.ts` (test 5), `grading-audio-feedback.spec.ts` (test 3) | **PASS** |
| `AC-18` | Post-publish xoá: `pending_delete` kèm `Hoàn tác` & `Ghi âm mới`, học viên vẫn nghe `Audio v1` tới khi `"Cập nhật điểm"` | `feedback-audio-recorder.tsx:1353-1412`, `$attemptId.tsx:1124-1127,1312-1317` | `feedback-audio-recorder.test.tsx` (test 9), `grading-audio-feedback.spec.ts` (test 3) | **PASS** |
| `AC-19` | Huỷ / reload khi chưa `"Cập nhật điểm"` giữ nguyên `Audio v1` cho học viên & GV reload thấy `Audio v1` | `$attemptId.tsx:354-387,531-537,1260-1279,1297-1325`, `grading.ts:2781-2790` | `grading-audio-feedback.spec.ts` (test 3 PASS); `grading-feedback-audio.test.ts` (test #7 & #8 mới trên `b7c6b676` PASS: explicit `keep` & omitted post-publish giữ `Audio v1` + dọn orphan staging; pre-publish `keep` khi có draft trả `409 FEEDBACK_AUDIO_CONFLICT`) | **PASS** |
| `AC-20` | Modal `isUpdate` hiển thị badge `"Bản ghi âm mới"` / `"Bản mới"` và cảnh báo `confirm-publish-audio-removed-note` | `publish-grade-confirm-modal.tsx:165-167,277-285,303-305,378-387` | `publish-grade-confirm-modal.test.tsx` (test 2,3 mới), `grading-audio-feedback.spec.ts` (test 3) | **PASS** |
| `AC-21` | `AttemptGradeCard` đủ 4 tổ hợp ở cả `scrollable={false}` & `scrollable={true}`, cả 4 điểm gọi (`$attemptId.tsx` ×3, `$attemptId.detail.tsx` ×1) | `attempt-grade-card.tsx:116-153`, `$attemptId.tsx:235,374,392`, `$attemptId.detail.tsx:554` | `attempt-grade-card.test.tsx` (4 tests), `grading-audio-feedback.spec.ts` (test 1,2,5) | **PASS** |
| `AC-22` | `WritingReview` trong `/history` hiển thị đủ 4 tổ hợp, tổ hợp (b) không hiện `“”`, tổ hợp (c) hiện cả 2 | `apps/student/src/components/history/writing-review.tsx:38-127` | `writing-review.test.tsx` (4 tests), `grading-audio-feedback.spec.ts` (test 1,2) | **PASS** |
| `AC-23` | Speaking phân biệt rõ *"Bài nói của bạn"* vs *"Nhận xét ghi âm"*; phát 1 player tự dừng player còn lại | `quiz-media-player.tsx:109,120`, `feedback-audio-player.tsx:271-274`, `$attemptId.tsx:235` | `feedback-audio-player.test.tsx` (test 2), `grading-audio-feedback.spec.ts` (test 1) | **PASS** |
| `AC-24` | Đa trình duyệt (`audio/mp4` → `audio/webm` → `audio/ogg`), HTTP `Range` `206`, `private, no-store`, link tải fallback `playback_error` | `packages/api/src/lib/feedback-audio.ts`, `feedback-audio-response.ts`, `feedback-audio-player.tsx:277-292` | `feedback-audio.test.ts`, `feedback-audio-response.test.ts`, `feedback-audio-player.test.tsx`, `grading-audio-feedback.spec.ts` (test 3) | **PASS** |
| `AC-25` | Bảo mật `GET /api/student/attempts/:attemptId/feedback-audio` (`401`, IDOR `404`, hẹn giờ `404`, legacy comm `404`, hỗ trợ `x-student-org-id` & `?org=`) | `apps/server/src/routes/student.ts:3359-3442`, `apps/student/src/lib/repos/quiz.ts:568-625` | `grading-feedback-audio.test.ts` (test 2), `feedback-audio-player.test.tsx` (test 4) | **PASS** |
| `AC-26` | Lỗi tải audio phía học viên (`load_error`) chỉ báo gọn trong `FeedbackAudioPlayer` + nút `Thử tải lại`, không vỡ trang | `feedback-audio-player.tsx:216-240` | `feedback-audio-player.test.tsx` (test 1) | **PASS** |
| `AC-27` | Tương thích ngược bài cũ & `.strict()` wire contract; nâng cấp schema migration `0136` sạch | `contracts.ts:3813-3905`, `quiz-grade.ts:31-51`, `packages/db/src/migrations/meta/_journal.json:960`, `0136_snapshot.json` | `contracts.test.ts` PASS; trên `b7c6b676`: `_journal.json` đơn điệu tăng (`1797590400000 > 1797504000000`), `grading-feedback-audio-migration.test.ts` (`3/3` PASS gồm Drizzle `migrate()` `0135 → 0136`), `study-pack-migration.test.ts` (`5/5` PASS), `readiness.test.ts` (`17/17` PASS) | **PASS** |

### 2.2. Xác minh 4 Tổ hợp Nhận xét trên Đủ 4 Bề mặt & Phạm vi Áp dụng

| Tổ hợp | `GradeForm` (GV) | `PublishGradeConfirmModal` (GV) | `AttemptGradeCard` (4 điểm gọi HV) | `WritingReview` (`/history` HV) |
| :--- | :--- | :--- | :--- | :--- |
| **(a) Chỉ text** | Textarea có chữ + recorder `idle` | Chỉ hộp text (hoặc + note gỡ nếu `removed`) | Chỉ `grade-feedback`, không player/nhãn thừa | Chỉ `“{grade.feedback}”` |
| **(b) Chỉ ghi âm** | Player `ready` + text placeholder trống | `confirm-publish-audio-feedback`, **KHÔNG** hiện *"Chưa có nhận xét tổng cho học viên."* | Heading `Nhận xét` + `FeedbackAudioPlayer`, **KHÔNG** text rỗng | Chỉ `FeedbackAudioPlayer`, **KHÔNG** `“”` |
| **(c) Cả ghi âm & text** | Cả 2 độc lập + `audio-feedback-both-hint` | Badge `Ghi âm + Văn bản`, audio trên + text dưới | `FeedbackAudioPlayer` **TRÊN** → `student-text-feedback-label` (`"Nhận xét văn bản"`) + `grade-feedback` **DƯỚI** | `FeedbackAudioPlayer` **TRÊN** → `"Nhận xét văn bản"` + `“{grade.feedback}”` **DƯỚI** |
| **(d) Không có cả 2** | Textarea trống + recorder `idle` | Giữ nguyên *"Chưa có nhận xét tổng cho học viên."* (hoặc note gỡ nếu `removed`) | Ẩn toàn bộ heading & khối `Nhận xét` | Không render khối nhận xét |

- **Kiểm tra đủ 4 điểm gọi `AttemptGradeCard`:**
  1. `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:235` (Speaking, `scrollable={false}`, `attemptId={attemptId}`).
  2. `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:374` (Writing split-screen, `scrollable`, `attemptId={attemptId}`).
  3. `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.tsx:392` (Writing thường, `scrollable={false}`, `attemptId={attemptId}`).
  4. `apps/student/src/routes/_auth/learn/quizzes/attempt/$attemptId.detail.tsx:554` (Hybrid Writing, `scrollable={false}`, `attemptId={attempt.id}`).
- **Kiểm tra `data-testid`:** Đã kiểm tự động `37/37` `data-testid` quy định tại `ux-spec.md` §5.6 có mặt đầy đủ (`0` thiếu).

### 2.3. Tóm tắt Kiểm tra 20 Edge Cases (`EC-01` .. `EC-20`)

| Nhóm Edge Case | Trạng thái | Bằng chứng |
| :--- | :---: | :--- |
| `EC-01`, `EC-02`, `EC-03` (Từ chối Mic, thiếu Mic/ngắt giữa chừng, không hỗ trợ `MediaRecorder`/WebView) | **PASS** | `feedback-audio-recorder.tsx:128-172,582-643`, `feedback-audio-recorder.test.tsx` (test 10), `grading-audio-feedback.spec.ts` (test 5) |
| `EC-04`, `EC-05` (Upload lỗi/huỷ giữ Blob cục bộ + retry; `401` gọi `reauth()`) | **PASS** | `feedback-audio-recorder.tsx:491-577,1270-1350`, `feedback-audio-recorder.test.tsx` (test 5,6), `feedback-audio-player.tsx:122-125` |
| `EC-06`, `EC-20` (Rời trang / đóng tab / chặn submit khi recording/uploading/upload_error/pending) | **PASS** | `grade-form.tsx:274-305,446-459`, `grade-form.test.tsx` |
| `EC-07`, `EC-08`, `EC-09`, `EC-10` (Mốc `04:30`/`05:00`, `< 1s`/`0 bytes`, `> 15 MB` & giả MIME, `Ghi lại` → `Huỷ`) | **PASS** | `feedback-audio-recorder.test.tsx` (test 2,3,4,6,7), `grading-feedback-audio.test.ts` (test 3) |
| `EC-11` (Huỷ/reload sau publish giữ nguyên bản cũ) | **PASS** | `grading-audio-feedback.spec.ts` (test 3) & `grading-feedback-audio.test.ts` (test #7 trên `b7c6b676`: giữ `Audio v1` & dọn orphan staging `replace`/`delete`) |
| `EC-12`, `EC-13` (RBAC `ta` trước/sau publish, `BR-AUDIO-01`, IDOR chéo SV/org) | **PASS** | `grading-feedback-audio.test.ts` (test 1,2), `grading-audio-feedback.spec.ts` (test 1,4) |
| `EC-14` (iOS Safari `Range 206`, Mobile `375px`, Writing split sticky, `WritingReview`) | **PASS** | `feedback-audio-response.test.ts`, `attempt-grade-card.test.tsx`, `writing-review.test.tsx`, `grading-audio-feedback.spec.ts` (test 3,5) |
| `EC-15` (Bài cũ không có audio & tương thích ngược `.strict()`) | **PASS** | Wire `.strict()` & render UI PASS (`contracts.test.ts`, `attempt-grade-card.test.tsx`); Drizzle `migrate()` nâng cấp gia tăng `0135 → 0136` + backfill `NULL` PASS (`grading-feedback-audio-migration.test.ts` `3/3` trên `b7c6b676`) |
| `EC-16`, `EC-17`, `EC-18`, `EC-19` (Chống phát chồng, AI Suggester + Transcript + Auto-save, lỗi R2/mạng phía HV, SPA đổi `attemptId`) | **PASS** | `feedback-audio-player.test.tsx`, `grade-form.test.tsx`, `grading-feedback-audio.test.ts` (test 4), `$attemptId.tsx:371-387` |

### 2.4. Kiểm tra 9 Bất biến Zero-Regression (`alignment.md` §2.3)
1. **Giữ nguyên `<Field label="Nhận xét cho học viên">` + `#grade-feedback`:** PASS (`grade-form.tsx:595-597`, `27/27` tests trong `grade-form.test.tsx` pass).
2. **Giữ nguyên chuỗi trống `"Chưa có nhận xét tổng cho học viên."` ở tổ hợp (d):** PASS (`publish-grade-confirm-modal.tsx:390-392`).
3. **Bất biến `formKey` & `ai_grading_draft.version`:** PASS (`$attemptId.tsx:894-899`, `grading-feedback-audio.test.ts` test 4).
4. **Thứ tự `changes()` trong `POST /grade` `db.batch` khi `draft === null`:** PASS (`DELETE FROM grading_feedback_audio_draft` đặt ngay sau `UPDATE quiz_attempt` và trước `UPDATE ai_grading_draft` tại `grading.ts:2932-2963`, đã test thực tế).
5. **Cô lập tuyệt đối `BR-AUDIO-01`:** PASS (`apps/server/src/routes/student.ts` không chứa bất kỳ tham chiếu nào tới `grading_feedback_audio_draft`).
6. **Không revoke `localUrl` mượn:** PASS (`publish-grade-confirm-modal.tsx:90-108`, verified trong `publish-grade-confirm-modal.test.tsx`).
7. **Migration `0136` & `/readyz`:** **PASS** (đã sửa `when = 1797590400000 > 1797504000000` tại `b7c6b676`, `0136_snapshot.json.prevId === 0135_snapshot.json.id`, `grading-feedback-audio-migration.test.ts` `3/3`, `study-pack-migration.test.ts` `5/5`, `readiness.test.ts` `17/17` đều PASS).
8. **Đủ 9 điểm dọn rác R2:** PASS (chi tiết tại Mục 3).
9. **Đủ 4 điểm gọi `AttemptGradeCard` + `pauseOtherMediaElements`:** PASS.

---

## 3. Kiểm định An toàn Dữ liệu, Bảo mật, RBAC, IDOR & 9 Điểm Dọn R2

### 3.1. Cô lập dữ liệu & Bảo mật (`BR-AUDIO-01`, RBAC, IDOR, Magic Bytes, Streaming)
- **`BR-AUDIO-01`:** Kết quả grep trên toàn bộ `apps/server/src/routes/student.ts` xác nhận `0` lần import hoặc query `grading_feedback_audio_draft` / `gradingFeedbackAudioDraft`.
- **RBAC (`apps/server/src/routes/grading.ts`):**
  - Trước publish (`gradedAt === null`): `PUT` và `DELETE` kiểm `canReviewGrade(ctx.role)` (cho phép `teacher`, `owner`, `admin`, `class_teacher`, `ta`), chặn `403 GRADE_REVIEW_FORBIDDEN`.
  - Sau publish (`gradedAt !== null`): `PUT` (`:2351`), `DELETE` (`:2563`), và `POST /grade` (`:2734`) kiểm `canPublishGrade(ctx.role)` — khoá cứng `ta` bằng `403 GRADE_PUBLISH_FORBIDDEN`. UI gắn `readOnly={isPublished && !canPublish}`.
- **IDOR & Gate phía học viên (`apps/server/src/routes/student.ts:3359-3442`):**
  - `createStudentGuard` bắt `401`, `EMAIL_UNVERIFIED`, `STUDENT_ORG_MISMATCH` (hỗ trợ cả header `x-student-org-id` và `?org=`).
  - Fail-closed `404 { error: "feedback audio not found" }` cho mọi trường hợp: không khớp `studentId`/`orgId`, `status !== "submitted"`, bài hẹn giờ chưa tới `availableAt` (`accessibleAssignmentFilter`), chưa chốt điểm (`gradedAt === null` hoặc `gradeScores` rỗng), lớp Giao tiếp chấm legacy IELTS (`classType === "communication" && gradeScale !== "communication_100"`), hoặc `feedbackAudioKey === null`.
- **Chống giả mạo & Streaming (`grading.ts:2248-2395`, `feedback-audio-response.ts`, `app.ts:408-496`):**
  - Header trước khi đọc stream: `Content-Length` (`411` thiếu/sai, `400` rỗng, `413 AUDIO_TOO_LARGE` > `15.728.640` bytes), `X-Audio-Duration` (`1..300`), `normalizeFeedbackAudioMime` từ chối `video/*`, `text/html`, `image/svg+xml`, `application/octet-stream` (`415`).
  - `peekStream(64)` + `matchesLibraryAudioMagic` chặn HTML, QuickTime (`qt  `), HEIC giả `audio/mp4` (`415`); `MediaSizeMismatchError` trả `400 SIZE_MISMATCH`; CSRF `Origin` trong `kernel.ts` (`403`).
  - Streaming response gắn `Accept-Ranges: bytes`, hỗ trợ `Range` (`206 Partial Content`, `416 Range Not Satisfiable`), `Cache-Control: private, no-store`, `Content-Security-Policy: default-src 'none'; sandbox`, `X-Content-Type-Options: nosniff`, `Cross-Origin-Opener-Policy: same-origin`, `Cross-Origin-Resource-Policy: same-site`, `Referrer-Policy: no-referrer`, CORS `allowHeaders` có `"X-Audio-Duration"`.

### 3.2. Kiểm kê Đầy đủ 9 Điểm Dọn Rác R2 (Zero-Orphan Audit)

| # | Điểm phát sinh | Vị trí code đã kiểm trực tiếp | Điều kiện an toàn & Kết quả |
| :-: | :--- | :--- | :---: |
| 1 | Upload thất bại / `MediaSizeMismatchError` / thua CAS DB | `grading.ts:2399-2417, 2488, 2493` | Gọi `discardNew()` xoá `newKey`, không chạm bản cũ — **PASS** |
| 2 | Ghi đè bản staging (`PUT` thắng CAS) | `grading.ts:2531-2536` | `inBackground` xoá `oldStaging.audioKey` nếu khác `newKey` — **PASS** |
| 3 | Xoá staging / đánh dấu gỡ (`DELETE` thắng CAS) | `grading.ts:2636-2641, 2719-2725` | Xoá `removedKey` / `oldStaging.audioKey` sau khi DB commit — **PASS** |
| 4 | Chốt / cập nhật điểm (`POST /grade` thắng CAS) | `grading.ts:3037-3053` | Xoá `[oldPublishedKey, stagingRow?.audioKey]` khác `newPublishedKey` — **PASS** *(đã khoá `P1-1` tại `b7c6b676`: client luôn gửi `feedbackAudioAction: "keep"` khi không đổi audio & server phòng vệ mặc định `"keep"` post-publish)* |
| 5 | Reset bài mẫu (`POST /api/grading/demo-sample`) | `grading.ts:1216-1245, 1347-1362, 1398-1402` | Đọc trước, reset 5 cột = `null`, xoá draft trong `db.batch`, dọn R2 — **PASS** |
| 6 | Xoá bài mẫu (`DELETE /api/grading/demo-sample`) | `grading.ts:1426-1496` | `batchResults[1]` (`gradingFeedbackAudioDraft`) & `batchResults[3]` (`quizAttempt`) → xoá R2 — **PASS** |
| 7 | Gỡ học viên khỏi lớp (`enrollment removal`) | `kernel.ts:2167-2195, 2251-2270` | `batchResults[4]` & `batchResults[5]` khớp đúng thứ tự batch, chỉ xoá `in_progress` — **PASS** |
| 8 | Thu hồi bài giao (`recallClassAssignment`) | `class-assignment-service.ts:1767-1792, 1846-1900` | `batchResults[2]`, `batchResults[3]`, `batchResults[7]` khớp đúng thứ tự batch — **PASS** |
| 9 | Lazy sweep staging post-publish > 24h (`GET /api/grading`) | `grading.ts:663-710, 1187-1189` | `LIMIT 20`, CAS delete + `store.delete`, chạy nền không chặn response — **PASS** |

---

## 4. Thẩm định Giao diện qua 8 Ảnh POT (`plans/reports/grading-audio-feedback-*.png`)

Đã kiểm tra kích thước pixel (`file`) và mở xem trực tiếp toàn bộ 8 file ảnh:

| File ảnh | Viewport / Theme | Kiểm tra trực quan (Tương phản, Wrap, Nút bấm, Tràn ngang) |
| :--- | :---: | :--- |
| `grading-audio-feedback-teacher-1440-light.png` | `1440×900` Light | 2 cột cân đối; `#grade-feedback` (`72/5000`), khối `Nhận xét ghi âm` + badge `• Đã gửi học viên` + `00:02 · 24 KB`, `<audio>`, `Ghi lại`/`Xoá`, dòng xanh *"Học viên sẽ xem được cả nhận xét văn bản và bản ghi âm."*, nút `Cập nhật điểm`. Sạch, không đè/tràn. |
| `grading-audio-feedback-teacher-1440-dark.png` | `1440×900` Dark | Nền tối và chữ tương phản sắc nét; `<audio>` đổi skin tối theo `color-scheme: dark`; viền `outline` nút `Ghi lại` và badge rõ ràng. |
| `grading-audio-feedback-teacher-768-light.png` | `768×1024` Light | Xếp 1 cột gọn gàng; player full-width; nút bấm thoáng. |
| `grading-audio-feedback-teacher-375-light.png` | `375×812` Light | `00:02 · 24 KB` wrap gọn dòng dưới tiêu đề & badge; `<audio>` vừa khung, 0 tràn ngang; nút `Ghi lại` & `Xoá` tách bạch (`min-h-11`). |
| `grading-audio-feedback-student-1440-light.png` | `1440×900` Light | Writing split-screen (`AttemptGradeCard scrollable`): thứ tự chuẩn **Nhận xét ghi âm (TRÊN) → `Nhận xét văn bản` + chữ nghiêng (DƯỚI)**, khoảng thở tốt. |
| `grading-audio-feedback-student-1440-dark.png` | `1440×900` Dark | Tương phản cao ở Band `6.5`, 4 tiêu chí, `<audio>` dark-mode và văn bản nhận xét. |
| `grading-audio-feedback-student-768-light.png` | `768×1024` Light | 1 cột gọn gàng, audio trên & text dưới tách bạch, 0 cắt chữ. |
| `grading-audio-feedback-student-375-light.png` | `375×812` Light | 0 tràn ngang, tiêu đề top bar truncate gọn (`Writing Both Feedbac...`), `<audio>` vừa khung. *(Lưu ý `P2-4`: chụp không `fullPage` nên đoạn text dưới audio nằm ngay dưới mép `812px`.)* |

- **Token màu Light/Dark:** Quét 6 file `.tsx` thay đổi/mới cho thấy `0` màu cứng (`bg-white`, `text-black`, `bg-amber-*`, `bg-red-*`, hex); chỉ dùng `text-warn` / `text-destructive` cho icon/chấm, toàn bộ chữ trên nền `*-soft` dùng `text-foreground`.

---

## 5. Kết quả Xác minh Kỹ thuật Độc lập (Tuần tự, Tiết kiệm RAM)

Tất cả lệnh chạy tuần tự trên nhánh `feat/grading-audio-feedback` tại commit `fa05139f`, có kiểm tra `free -m` trước mỗi nhóm nặng (`available >= 1876 MB`):

| # | Lệnh kiểm định | RAM `available` lúc chạy | Kết quả thực tế |
| :-: | :--- | :---: | :--- |
| 1 | `pnpm exec biome check .` | `2590 MB` | **PASS** (`exit 0`, checked `3036` files trong `9s`, `0` lỗi, `180` cảnh báo repo có sẵn) |
| 2 | `pnpm exec biome check <40 file changed>` | `2208 MB` | **PASS** (`0` lỗi, `4` cảnh báo: `3` mới ở file test — `P2-1`, `1` có sẵn ở `student.ts:573`) |
| 3 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter admin check-types` | `3292 MB` | **PASS** (`exit 0`) |
| 4 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter lms check-types` | `3287 MB` | **PASS** (`exit 0`) |
| 5 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter @teacher-os/ui check-types` | `2739 MB` | **PASS** (`exit 0`) |
| 6 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter @teacher-os/infra check-types` | `3109 MB` | **PASS** (`exit 0`) |
| 7 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter @teacher-os/api exec vitest run --pool=forks --maxWorkers=1 src/lib/feedback-audio.test.ts src/contracts.test.ts` | `1876 MB` | **PASS** (`2/2` files, `9/9` tests) |
| 8 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/grading-feedback-audio-migration.test.ts src/readiness.test.ts src/lib/feedback-audio-response.test.ts src/lib/media-response.test.ts src/routes/grading-feedback-audio.test.ts src/routes/class-assignment-recall.test.ts src/enrollment-removal.test.ts` | `2252 MB` | **PASS** (`7/7` files, `45/45` tests) |
| 9 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/study-pack-migration.test.ts` | `2943 MB` | **PASS** (`1/1` file, `5/5` tests — xác nhận chuỗi `prevId` snapshot tới `0136`) |
| 10 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/routes/grading.test.ts` | `3003 MB` | **PASS** (`1/1` file, `83/83` tests — zero regression luồng chấm bài cũ) |
| 11 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter web exec vitest run --pool=forks --maxWorkers=1 src/components/grading/feedback-audio-recorder.test.tsx src/components/grading/grade-form.test.tsx src/components/grading/publish-grade-confirm-modal.test.tsx` | `3110 MB` | **PASS** (`3/3` files, `47/47` tests) |
| 12 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter student exec vitest run --pool=forks --maxWorkers=1 src/components/quiz/feedback-audio-player.test.tsx src/components/quiz/attempt-grade-card.test.tsx src/components/history/writing-review.test.tsx` | `3062 MB` | **PASS** (`3/3` files, `12/12` tests) |
| 13 | Tái hiện độc lập `P0-1`: Node ESM + `@libsql/client` + `drizzle-orm/libsql/migrator` nâng cấp từ `0135` (`when=1797504000000`) | — | **CONFIRMED FAIL (`P0-1`)**: `delta = -69572993 ms`, số bảng `grading_feedback_audio_draft` sau `migrate()` = **`0`** |

- **Tổng kết Vitest Wave 3:** **`17/17` test files, `201/201` tests PASS** (chưa bao gồm lỗi `P0-1` tái hiện độc lập ở bước 13).
- **Hạng mục không chạy lại ở Wave 3 (minh bạch phạm vi):**
  - Không chạy full E2E suite và không chạy lại spec lẻ `apps/e2e/specs/grading-audio-feedback.spec.ts` trên VPS (theo quy tắc tiết kiệm RAM & `AGENTS.md`; spec đã được đọc kiểm 922 dòng và đã chạy `5/5` PASS ở commit `fa05139f`).
  - Không chạy lại `check-types` cho 6 gói đã pass trước Wave 3 (`@teacher-os/db`, `@teacher-os/api`, `server`, `web`, `student`, `e2e`) và không chạy các test ngoài nhóm chấm bài / migration / recall / enrollment.

---

## 6. Checklist Khắc phục Đề xuất để Đạt `PASS` (Đã hoàn tất tại `b7c6b676`)

1. `[x]` **`[P0-1]`** Đã cập nhật `"when"` của entry `idx: 136` trong `packages/db/src/migrations/meta/_journal.json:960` thành `1797590400000` (`> 1797504000000`), và bổ sung 2 test trong `apps/server/src/grading-feedback-audio-migration.test.ts` kiểm `entry136.when > entry135.when`, `snap136.prevId === snap135.id` và nâng cấp gia tăng qua Drizzle `migrate()` từ `0135`.
2. `[x]` **`[P1-1]`** Đã cập nhật `apps/web/src/routes/_auth/grading/$attemptId.tsx:1300-1302,1323-1325` luôn gửi `feedbackAudioAction: "keep"`, thêm `queryClient.invalidateQueries` khi `FEEDBACK_AUDIO_CONFLICT` tại `:534-536`, thêm phòng vệ server tại `apps/server/src/routes/grading.ts:2781-2790`, và bổ sung 2 test trong `apps/server/src/routes/grading-feedback-audio.test.ts`.
3. `[x]` **`[P2-1..P2-3]`** Đã dọn 3 Biome warnings tại `apps/server/src/routes/grading-feedback-audio.test.ts:134-138,789,821` và `apps/web/src/components/grading/feedback-audio-recorder.test.tsx:636`; đồng bộ trả `403 GRADE_PUBLISH_FORBIDDEN` cho `ta` khi race `DELETE` (`grading.ts:2611-2620`); phân biệt 3 microcopy xoá tại `feedback-audio-recorder.tsx:1618-1624` kèm test mới tại `feedback-audio-recorder.test.tsx:673-729`.

---

## 7. Kết quả Tái kiểm định Độc lập Wave 3B (Commit `b7c6b676`)

Tất cả kiểm tra chạy tuần tự trên nhánh `feat/grading-audio-feedback` tại commit `b7c6b676`, có kiểm tra `free -m` trước mỗi lệnh nặng (`available >= 2957 MB`) và chạy Vitest với `--pool=forks --maxWorkers=1` cùng `NODE_OPTIONS="--max-old-space-size=1536"`:

| # | Hạng mục / Lệnh kiểm định | RAM `available` lúc chạy | Kết quả thực tế |
| :-: | :--- | :---: | :--- |
| 1 | Kiểm đơn điệu `packages/db/src/migrations/meta/_journal.json` (`137` entries) & `0136_snapshot.json.prevId` | — | **PASS** (`e135 = 1797504000000`, `e136 = 1797590400000`, `delta = +86400000 ms`, `nonMonotonic = 0`, `prevId = 8aa967a7-d904-4f36-a5eb-84739d336748`) |
| 2 | `pnpm exec biome check` trên 6 file code/test sửa trong `b7c6b676` | `3008 MB` | **PASS** (`Checked 6 files in 289ms`, `0` lỗi, `0` cảnh báo) |
| 3 | `pnpm exec biome check .` | `2957 MB` | **PASS** (`exit 0`, `Checked 3036 files in 8s`, `0` lỗi, `177` cảnh báo repo có sẵn — giảm `3` so với `180` ở Wave 3, `14` infos) |
| 4 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/grading-feedback-audio-migration.test.ts src/study-pack-migration.test.ts` | `2987 MB` | **PASS** (`2/2` files, `8/8` tests: `3` + `5` — xác nhận nâng cấp gia tăng Drizzle `migrate()` từ `0135` → `0136`, bảng `grading_feedback_audio_draft`, 5 cột `feedback_audio_*`, `PROBE_QUERY`) |
| 5 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/readiness.test.ts` | `3392 MB` | **PASS** (`1/1` file, `17/17` tests — xác nhận `/readyz` và D1 bound-parameter limit) |
| 6 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/routes/grading-feedback-audio.test.ts` | `2980 MB` | **PASS** (`1/1` file, `8/8` tests — gồm 2 test mới cho `P1-1` / `AC-19` & `409 FEEDBACK_AUDIO_CONFLICT`) |
| 7 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server exec vitest run --pool=forks --maxWorkers=1 src/routes/grading.test.ts` | `3156 MB` | **PASS** (`1/1` file, `83/83` tests — zero regression luồng chấm bài cũ) |
| 8 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter web exec vitest run --pool=forks --maxWorkers=1 src/components/grading/feedback-audio-recorder.test.tsx src/components/grading/grade-form.test.tsx src/components/grading/publish-grade-confirm-modal.test.tsx` | `3174 MB` | **PASS** (`3/3` files, `48/48` tests: `12` + `27` + `9` — gồm test mới `P2-3` 3 microcopy xoá) |
| 9 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter server check-types` | `3384 MB` | **PASS** (`exit 0`) |
| 10 | `NODE_OPTIONS="--max-old-space-size=1536" pnpm --filter web check-types` | `3430 MB` | **PASS** (`exit 0`) |

- **Tổng kết Vitest Wave 3B (`b7c6b676`):**
  - Chạy mới trên `b7c6b676`: **`8/8` test files, `164/164` tests PASS**.
  - Cộng gộp `9` file Vitest không bị `b7c6b676` thay đổi đã PASS ở Wave 3 (`42/42` tests): **`17/17` files, `206/206` tests PASS**.
- **Hạng mục không chạy lại ở Wave 3B (minh bạch phạm vi):**
  - Không chạy lại full E2E suite hay Playwright spec lẻ `apps/e2e/specs/grading-audio-feedback.spec.ts` trên VPS (theo quy tắc tiết kiệm RAM; Hải đã chạy lại spec lẻ `--workers=1` đạt `5/5 PASS` trên `b7c6b676`).
  - Không chạy lại `9` file Vitest không bị `b7c6b676` sửa (`@teacher-os/api` `2` files / `9` tests, `apps/student` `3` files / `12` tests, `apps/server` `feedback-audio-response` / `media-response` / `class-assignment-recall` / `enrollment-removal` `4` files / `21` tests — đã PASS ở Wave 3) và `check-types` các gói không bị sửa (`admin`, `lms`, `@teacher-os/ui`, `@teacher-os/infra` đã PASS ở Wave 3).
- **Ghi chú polish nhẹ không chặn (non-blocking):** Ở `apps/web/src/components/grading/feedback-audio-recorder.tsx:1540-1545`, banner trạng thái `isPublished && effectiveSyncState === "staged"` vẫn ghi *"Học viên vẫn đang nghe bản ghi cũ cho tới khi bạn bấm “Cập nhật điểm”."* kể cả khi `!hasPublishedPrevious` (không ảnh hưởng chức năng hay tiêu chí nghiệm thu, có thể tinh chỉnh sau nếu muốn).
- **Phán quyết đóng cổng QA Gate Wave 3B:** **`PASS`** (`0` P0 · `0` P1 · `0` P2 mở; `P2-4` chấp nhận không chặn) — đủ điều kiện chuyển sang bước tạo PR / release review.
