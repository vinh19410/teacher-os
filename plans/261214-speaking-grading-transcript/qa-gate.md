# Báo cáo Quality Gate (Độc lập) — Speaking Grading Transcript & Analysis

**Phán quyết Quality Gate: `PASS`** (`0 P0` · `0 P1` · `7 P2` không chặn phát hành)

- **Worktree:** `/data/projects/teacher-os-feat-speaking-transcript`
- **Nhánh:** `feat/speaking-grading-transcript`
- **Commit kiểm định:** `ece3c2fd9111c6e3b9be9b77a5195abebc25fc80` (base `origin/develop` @ `e94c80b3`)
- **Quy mô diff:** `45 files changed, 23347 insertions(+), 44 deletions(-)`
- **Môi trường Node:** `/usr/local/bin/node` `v24.24.0`
- **Ngày kiểm định:** `2026-12-14`
- **Tài liệu chuẩn đối chiếu:** `alignment.md` (ưu tiên cao nhất), `po-spec.md` (`AC-1`..`AC-28`, `EC-01`..`EC-18`), `ux-spec.md` (Design v2, states, Light/Dark, viewport & reflow, A11y, `data-testid` §5.5), `tech-spec.md`, `AGENTS.md`, `DESIGN.md`, `REVIEW.md`.
- **Ranh giới thực thi:** Chỉ đọc mã nguồn, chạy kiểm thử/E2E/Chromium verify độc lập và xuất báo cáo `qa-gate.md`; không chỉnh sửa source code, không commit/push, không chạm `/data/projects/teacher-os`.

---

## 1. Tóm tắt điều hành & Bằng chứng chạy lệnh thực tế

Tất cả **7/7 gate tự động** (lint/format, typecheck, API tests, DB tests, Server Vitest, Web Vitest, Playwright E2E spec riêng) và phiên **kiểm tra Chromium thực tế** (Light/Dark + `1440×900`, `768×1024`, `375×812`, `320×568` reflow + keyboard focus) đều đạt trên commit `ece3c2fd9111c6e3b9be9b77a5195abebc25fc80`.

| STT | Gate / Lệnh thực thi (Node `v24.24.0`) | Exit | Kết quả quan sát trực tiếp |
| --- | --- | --- | --- |
| 1 | `pnpm exec biome check .` | `0` | `Checked 3006 files in 6s. No fixes applied. Found 177 warnings. Found 14 infos.` (tập trung 38 file liên quan -> `Checked 38 files in 390ms. No fixes applied. Found 13 warnings. Found 1 info.`, 0 error) |
| 2 | `pnpm check-types` | `0` | `Tasks:    14 successful, 14 total` |
| 3 | `pnpm --filter @teacher-os/api test` | `0` | `Test Files  66 passed (66)` · `Tests  822 passed \| 1 skipped (823)` · `Duration  9.37s (transform 4.84s, setup 0ms, import 23.83s, tests 3.33s, environment 11ms)` *(1 test skipped nằm ngoài phạm vi thất bại)* |
| 4 | `pnpm --filter @teacher-os/db test` | `0` | `Test Files  23 passed (23)` · `Tests  153 passed (153)` · `Duration  14.10s (transform 5.65s, setup 0ms, import 29.03s, tests 32.35s, environment 4ms)` |
| 5 | `pnpm --filter server exec vitest run src/speaking-transcript-analysis-migration.test.ts src/study-pack-migration.test.ts src/lib/speaking-analysis/ src/routes/grading-speaking-analysis.test.ts src/routes/grading.test.ts src/routes/comment-suggestion.test.ts src/lib/comment-suggestion/openai-suggester.test.ts` | `0` | `Test Files  9 passed (9)` · `Tests  120 passed (120)` · `Duration  14.06s (transform 19.14s, setup 0ms, import 35.89s, tests 18.25s, environment 2ms)` *(bao gồm `src/routes/grading.test.ts (83 tests)` passed)* |
| 6 | `pnpm --filter web exec vitest run src/components/grading/ src/routes/_auth/grading/index.test.tsx` | `0` | `Test Files  11 passed (11)` · `Tests  112 passed (112)` · `Duration  8.19s (transform 7.65s, setup 0ms, import 18.14s, tests 8.61s, environment 7.38s)` *(bao gồm `src/routes/_auth/grading/index.test.tsx (23 tests)` passed)* |
| 7 | `E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e specs/teacher-speaking-transcript.spec.ts` | `0` | `Running 6 tests using 1 worker` · `6 passed (1.0m)` |
| 8 | Chromium Design v2 Audit (`lms` trên `:8101` + `boot:api` trên `:8100`, bài Speaking trạng thái `ready`) | `0` | 0 tràn ngang tại `1440×900`, `768×1024`, `375×812`, `320×568` trên cả Light và Dark mode; xác minh token màu computed, sticky player chỉ desktop, giữ theme sau reload, focus `:focus-visible` bằng phím `Tab` |

---

## 2. Đối chiếu các quyết định ưu tiên trong `alignment.md`

Code thực tế tuân thủ đúng các quyết định đồng bộ trong `alignment.md` (các điểm ghi đè bản nháp của `po-spec.md`, `ux-spec.md` và `tech-spec.md`):

| Chủ đề đồng bộ (`alignment.md`) | Quyết định chuẩn áp dụng | Bằng chứng trong mã nguồn | Kết quả |
| --- | --- | --- | --- |
| Ngưỡng & giới hạn số lượng (§2) | `20_000` ký tự transcript; tối thiểu `15` từ để gọi LLM; Grammar tối đa `20` (AI) / `60` (tổng); Idea tối đa `8` (AI) / `20` (tổng); ghi đè nháp `tech-spec.md` (`40`/`12`, `25`/`6`) | `packages/api/src/contracts.ts:3783-3795` (`SPEAKING_TRANSCRIPT_MAX = 20_000`, `SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI = 15`, `SPEAKING_GRAMMAR_ISSUES_AI_MAX = 20`, `SPEAKING_GRAMMAR_ISSUES_MAX = 60`, `SPEAKING_IDEA_SUGGESTIONS_AI_MAX = 8`, `SPEAKING_IDEA_SUGGESTIONS_MAX = 20`, cùng các giới hạn từng trường) | **PASS** |
| Khóa chỉnh sửa khi đã công bố điểm (§4–§5) | Mã lỗi chuẩn `SPEAKING_ANALYSIS_LOCKED` kèm HTTP `409`, ghi đè tên nháp `SPEAKING_INSIGHT_LOCKED` trong `po-spec.md` | `packages/api/src/contracts.ts`, `apps/server/src/lib/speaking-analysis/service.ts:889-896,1059-1066`, `apps/server/src/routes/grading.ts:1762-1770` | **PASS** |
| Trạng thái `NO_TRANSCRIPT` cho phép retry (§5) | `NO_TRANSCRIPT` thuộc tập retryable, ghi đè wording nháp `NO_SPEECH_DETECTED` không retry trong `ux-spec.md` §4.1 | `packages/api/src/contracts.ts:3745-3751` (retryable set: `MEDIA_MISSING`, `NO_TRANSCRIPT`, `TIMEOUT`, `FAILED`, `RATE_LIMITED`) | **PASS** |
| Thiếu `OPENAI_API_KEY` (§5) | `GET /api/grading/:attemptId` trả về synthetic view trạng thái `DISABLED` không ghi DB rác, ghi đè `null` trong `tech-spec.md` §3.3 | `apps/server/src/lib/speaking-analysis/openai-analyzer.ts:39-49`, `apps/server/src/lib/speaking-analysis/service.ts` (không ghi DB khi thiếu key) | **PASS** |
| Trường chỉnh sửa inline (§8) | Grammar dùng `quote` / `correction` / `explanation`; Idea dùng `title` / `currentGap` / `suggestion` / `samplePhrase` | `packages/api/src/lib/speaking-analysis.ts`, `apps/server/src/lib/speaking-analysis/openai-analyzer.ts` (`strict: true` JSON schema đủ 6 trường bắt buộc), `apps/web/src/components/grading/speaking-transcript-panel.tsx` | **PASS** |
| Kiến trúc 2 pha Workers & Auto-save Isolation | Tách pha transcribe -> analyze nền an toàn với `waitUntil`, giữ nguyên `ai_grading_draft` và không remount `<GradeForm>` (`E-011`) | `apps/server/src/lib/speaking-analysis/service.ts:48-53,201-613`, `apps/web/src/routes/_auth/grading/$attemptId.tsx` (`formKey` loại trừ `speakingAnalysis`), `apps/web/src/components/grading/grade-form.tsx` | **PASS** |

---

## 3. Kiểm định Database Schema, Migration & `/readyz`

- **Schema (`packages/db/src/schema/speaking-transcript-analysis.ts`, `packages/db/src/schema/index.ts`):** Bảng `speaking_transcript_analysis` gồm đúng **15 cột** (`attempt_id`, `org_id`, `media_key`, `status`, `transcript`, `word_count`, `grammar_issues_json`, `idea_suggestions_json`, `ai_response_id`, `error_code`, `transcribe_model`, `analysis_model`, `started_at`, `completed_at`, `updated_at`), **1 index** (`speaking_transcript_analysis_org_status_idx`), và **2 khóa ngoại cascade** (`attempt_id -> quiz_attempt.id`, `org_id -> organization.id`).
- **Migration & Journal (`0134_speaking_transcript_analysis.sql`, `packages/db/src/migrations/meta/_journal.json:943-950`):** Khớp entry `idx: 134`, `version: "6"`, `when: 1797417600000`, `tag: "0134_speaking_transcript_analysis"`, `breakpoints: true`.
- **Chuỗi Snapshot Drizzle:** `0133_snapshot.json` có `id: "7f9cbe61-7ef9-4514-ac67-4b723362c256"`; `0134_snapshot.json` có `id: "e43fadc9-da4c-4356-8451-e81beff2a92f"` và `prevId: "7f9cbe61-7ef9-4514-ac67-4b723362c256"` (`prevIdMatches: true`).
- **Tương thích `/readyz` & Migration Guard:** `apps/server/src/routes/readiness.ts`, `packages/infra/src/flat-migrations.ts`, cùng `speaking-transcript-analysis-migration.test.ts` và `study-pack-migration.test.ts` đều pass hoàn toàn.

---

## 4. Ma trận đối chiếu `AC-1`..`AC-28`, `EC-01`..`EC-18` & Security / NFR

Toàn bộ `AC-1`..`AC-28` (`28/28`) và `EC-01`..`EC-18` (`18/18`) đã được kiểm tra chéo giữa code thực tế, unit/integration tests và E2E (`specs/teacher-speaking-transcript.spec.ts`):

| Nhóm yêu cầu & Edge Cases | Phạm vi đối chiếu | Bằng chứng kiểm chứng trực tiếp | Trạng thái |
| --- | --- | --- | --- |
| Trigger tự động khi học viên nộp bài & giáo viên mở chấm | `student.ts:3378-3397` chỉ kích hoạt `triggerSpeakingAnalysisOnSubmit` khi `flipped.length > 0 && header?.skill === "speaking" && flipped[0]?.mediaKey`. `grading.ts` (`loadGradingQueue`) không join bảng phân tích. `service.ts:819-821` không auto-trigger bài lịch sử đã chốt điểm (`gradedAt !== null`), còn dòng đang chạy (`809-817`) vẫn gọi `finalizeSpeakingAnalysis`. | `service.test.ts`, `grading-speaking-analysis.test.ts`, `grading.test.ts` (83 tests), `teacher-speaking-transcript.spec.ts` | **PASS** |
| Polling 2 pha & trạng thái bất đồng bộ | `service.ts:48-53`: ngân sách nền `22_000 ms`, poll timeout `5_000 ms`, missing-id stale `90_000 ms`, stale sau `15 * 60 * 1000 ms`, hard timeout `2 * 60 * 60 * 1000 ms`, cooldown retrigger `30_000 ms`. `GET /:attemptId` gắn `Cache-Control: no-store` khi `processing`/`transcribed`. UI `$attemptId.tsx:244-275` poll 3s tối đa 60 lần. | `service.test.ts`, `grading-speaking-analysis.test.ts`, `speaking-transcript-panel.test.tsx`, `teacher-speaking-transcript.spec.ts` | **PASS** |
| Edge cases media, rỗng, ngắn & thiếu key | `media.ts:7,44-60`: giới hạn `25 * 1024 * 1024` bytes (`> 25 MB` -> `MEDIA_TOO_LARGE`); chỉ nhận `audio/*`, `video/webm`, `video/mp4` (chặn `.mov` / `video/quicktime` -> `UNSUPPORTED_MEDIA`), cancel R2 stream trước khi đọc byte và ẩn nút Thử lại. `service.ts:503-522,549-578`: `< 15` từ (`SPEAKING_ANALYSIS_MIN_WORDS_FOR_AI`) bỏ qua LLM -> `ready` với danh sách rỗng `[]`. Thiếu `OPENAI_API_KEY` -> synthetic `DISABLED` không ghi DB rác. `NO_TRANSCRIPT` cho phép retry. | `service.test.ts`, `openai-analyzer.test.ts`, `grading-speaking-analysis.test.ts`, `speaking-transcript-panel.test.tsx` | **PASS** |
| Hiển thị Transcript & Highlight 4 kênh | Highlight phân biệt rõ Grammar (nền nhạt + gạch lượn sóng) và Idea (nền nhạt + gạch nét đứt), liên kết chọn mục giữa transcript và thẻ bên cạnh/dưới, fallback an toàn khi offset không khớp (`packages/api/src/lib/speaking-analysis.ts`). | `speaking-analysis.test.ts`, `speaking-transcript-panel.test.tsx`, Live Chromium Audit | **PASS** |
| CRUD của giáo viên & Re-analyze bảo toàn | Thêm/sửa/xóa Grammar issue (`quote`, `correction`, `explanation`) và Idea suggestion (`title`, `currentGap`, `suggestion`, `samplePhrase`, cả phrase-targeted và whole-answer); `reanalyze` giữ lại toàn bộ mục `source === "teacher"`, chỉ chạy lại AI; rate limit `5` req/phút/user & `10` req/giờ/attempt (`rate-limit.ts:1-4`). | `speaking-analysis.test.ts`, `rate-limit.test.ts`, `service.test.ts`, `grading-speaking-analysis.test.ts`, `speaking-transcript-panel.test.tsx` | **PASS** |
| Chèn nhận xét 1-click & Tích hợp gợi ý AI (`E-011`) | Nút "Chèn vào nhận xét" dùng `appendSuggestedComment(..., QUIZ_FEEDBACK_MAX = 5000)` (`grade-form.tsx:294-359`) + `prefers-reduced-motion` guard cho flash 200ms; gọi `triggerAutoSave`. `formKey` tại `$attemptId.tsx` loại trừ `speakingAnalysis` nên không remount `<GradeForm>` và mọi thao tác panel không chạm `ai_grading_draft`. `POST /:attemptId/suggest-comment` (`grading.ts:2260-2263`, `comment-suggestion/service.ts:322-383`, `openai-suggester.ts:189-223`) đọc thuần `SELECT` (`loadSpeakingAnalysis` `180-196`), nạp tối đa `2_400` ký tự transcript + `10` grammar + `5` idea (ưu tiên `teacher` trước) và thay thế câu fallback *"AI không nghe audio trực tiếp..."*; UI hiển thị `ai-comment-speaking-context-hint`. | `grade-form.test.tsx`, `comment-suggestion.test.ts`, `openai-suggester.test.ts`, `grading/index.test.tsx` (23 tests), `teacher-speaking-transcript.spec.ts` | **PASS** |
| **BR-001** (Zero Student Leak) | Kiểm tra `apps/server/src/routes/student.ts` (`GET /attempts/:attemptId`, `GET /attempts/:attemptId/detail`, nộp bài) và `apps/student/src/`: không trả bất kỳ trường `speakingAnalysis`, transcript, grammar hay idea nào cho học viên. | Kiểm tra mã nguồn `student.ts:1-150,3378-3397,3800-4093`, `grading.test.ts`, `teacher-speaking-transcript.spec.ts` | **PASS** |
| **RBAC, IDOR & Lock** | `POST`/`PATCH` kiểm tra `canReviewGrade` và scope `orgId` qua `loadGradableAttempt` chống IDOR; CSRF/Content-Type qua `kernel.ts:314-331`; `ta` được review nhưng bị chặn `403` khi publish (`canPublishGrade`); bài đã công bố điểm (`grade !== null`) khóa chỉnh sửa với HTTP `409 SPEAKING_ANALYSIS_LOCKED` (`grading.ts:1762-1770`) và UI khóa thao tác (`readOnly: data.grade !== null \|\| !canSuggestComment`). | `grading-speaking-analysis.test.ts`, `grading.test.ts`, `packages/auth/src/role.ts` | **PASS** |
| **Zero-PII, Zero-XSS & Log Hygiene** | Tên file gửi OpenAI luôn là `speaking.<ext>` (`media.ts:66-143`, không dùng `mediaName`); không gửi tên/email/SĐT/lớp học viên lên OpenAI; hủy body lỗi OpenAI không đọc/log; `console.warn` (`service.ts:374,599`) chỉ ghi `{ attemptId, code }`; `speaking-transcript-panel.tsx` có `0` `dangerouslySetInnerHTML`. | `openai-analyzer.test.ts`, `media.ts`, `service.ts`, audit `speaking-transcript-panel.tsx` | **PASS** |

---

## 5. Kiểm định Design v2, Light/Dark, Viewport & `data-testid` (`REVIEW.md`)

Kiểm tra trực tiếp trên Chromium với bản build `lms` (`:8101`) + `boot:api` (`:8100`) và kiểm tra mã nguồn `speaking-transcript-panel.tsx` + `submission-view.tsx` + `$attemptId.tsx`:

1. **Token màu & Light/Dark mode (`localStorage.theme` giữ sau reload, 0 hard-code `bg-white`/`text-black`/hex ngoài chuẩn):**
   - **Light (`htmlDark: false`, `lsTheme: null`):**
     - `panelBg`: `oklch(1 0 0)`, `cardBg`: `oklch(1 0 0)`
     - Grammar highlight: `grammarBg: oklab(0.55 0.189277 0.0165596 / 0.12)`, `grammarDecStyle: "wavy"`, `grammarDecColor: oklch(0.55 0.19 5)`, `cardBorderLeft: oklch(0.55 0.19 5)`
     - Idea highlight: `ideaBg: oklab(0.53 -0.041411 -0.154548 / 0.12)`, `ideaDecStyle: "dashed"`, `ideaDecColor: oklch(0.53 0.16 255)`
   - **Dark (`htmlDark: true`, `lsTheme: "dark"` sau chuyển theme + reload):**
     - `panelBg`: `oklch(0.205 0 0)`, `cardBg`: `oklch(0.205 0 0)`
     - Grammar highlight: `grammarBg: oklab(0.72 0.157569 0.0277837 / 0.12)`, `grammarDecStyle: "wavy"`, `grammarDecColor: oklch(0.72 0.16 10)`, `cardBorderLeft: oklch(0.72 0.16 10)`
     - Idea highlight: `ideaBg: oklab(0.72 -0.0362347 -0.13523 / 0.12)`, `ideaDecStyle: "dashed"`, `ideaDecColor: oklch(0.72 0.14 255)`
2. **4 Viewport & `320px` Reflow (cả Light & Dark đều đạt `overflow: false`):**
   - `1440×900`: `1440/1440`, `overflow: false`, `panelRight: 878`, `playerPosition: "sticky"` (`lg:grid-cols-[1.3fr_1fr] lg:items-start`; audio wrapper tại `submission-view.tsx:352-367` bật `lg:sticky lg:top-3 lg:z-10`, video bỏ sticky)
   - `768×1024`: `768/768`, `overflow: false`, `panelRight: 719`, `playerPosition: "static"`
   - `375×812`: `375/375`, `overflow: false`, `panelRight: 342`, `playerPosition: "static"`
   - `320×568`: `320/320`, `overflow: false`, `panelRight: 287`, `playerPosition: "static"` (bao gồm khi mở form `speaking-idea-whole-form` thêm gợi ý ý tưởng)
3. **A11y & `data-testid`:**
   - Điều hướng phím `Tab` đưa focus tới `speaking-transcript-reanalyze-btn` kèm vòng focus `:focus-visible` hiển thị rõ ràng.
   - Đủ toàn bộ **51/51** `data-testid` theo `ux-spec.md` §5.5 trong `apps/web/src/components/grading/speaking-transcript-panel.tsx` (kèm `speaking-idea-whole-form` tại dòng `2164` và `speaking-idea-whole-save-btn` tại dòng `2253`; phần AI suggest hint dùng `ai-comment-speaking-context-hint` trong `grade-form.tsx`).

---

## 6. Danh sách lỗi & khuyến nghị theo mức độ (`P0` / `P1` / `P2`)

### P0 (Blocker)
- Không có.

### P1 (Major)
- Không có.

### P2 (Minor / Cải thiện hậu kiểm — không chặn merge)

1. **`P2-1` — Thứ tự cắt trần khi gộp `teacher` + `AI` có thể cắt mất mục của giáo viên nếu tổng vượt ngưỡng**
   - **Vị trí:** `packages/api/src/lib/speaking-analysis.ts:158-170` (`mergeTeacherAndAiGrammarIssues`), `packages/api/src/lib/speaking-analysis.ts:223-236` (`mergeTeacherAndAiIdeaSuggestions`)
   - **Hiện trạng & Tác động:** Hàm gộp cả hai nguồn `teacher` và `ai`, sắp xếp theo vị trí `start` rồi `.slice(0, MAX)` (`60` / `20`). Nếu tổng mục vượt trần tối đa và mục của giáo viên nằm gần cuối transcript, `.slice(0, MAX)` có thể cắt rơi mục `teacher` thay vì mục `ai`.
   - **Hướng sửa:** Giới hạn `candidateAi` xuống `Math.max(0, MAX - locatedTeacher.length)` trước khi gộp và sắp xếp theo `start`.

2. **`P2-2` — `patchSpeakingAnalysis` chưa chuẩn hóa Unicode control characters trên chuỗi giáo viên gửi lên**
   - **Vị trí:** `apps/server/src/lib/speaking-analysis/service.ts:1091-1194`
   - **Hiện trạng & Tác động:** Các trường text trong PATCH chưa chạy qua `sanitizeSpeakingText` để loại bỏ ký tự điều khiển (`[\p{Cc}\p{Cf}]`). JSX vẫn escape an toàn khỏi XSS, nhưng chuẩn hóa input sẽ đồng bộ hơn với luồng dữ liệu AI.
   - **Hướng sửa:** Gọi `sanitizeSpeakingText` cho các trường text của payload PATCH trước khi lưu.

3. **`P2-3` — `autoTrigger` tại `GET /api/grading/:attemptId` chưa kiểm tra tường minh `canReviewGrade(ctx.role)`**
   - **Vị trí:** `apps/server/src/routes/grading.ts:1649`
   - **Hiện trạng & Tác động:** `autoTrigger` hiện dùng `c.req.query("autoAnalyze") !== "0"` chưa kèm `&& canReviewGrade(ctx.role)`. An toàn hiện tại vì các `OrgMemberRole` đi qua grading đều có quyền review, nhưng thêm guard giúp phòng ngừa nếu sau này có role read-only.
   - **Hướng sửa:** Đổi thành `c.req.query("autoAnalyze") !== "0" && canReviewGrade(ctx.role)`.

4. **`P2-4` — Prop `insertDisabled` ở panel chưa bao gồm `draftMutation.isPending`**
   - **Vị trí:** `apps/web/src/routes/_auth/grading/$attemptId.tsx:753`
   - **Hiện trạng & Tác động:** Nút Chèn nhận xét chỉ disable theo `mutation.isPending`, chưa theo `draftMutation.isPending`. Hàm append trong `apps/web/src/components/grading/grade-form.tsx:310` đã chặn sẵn bằng `if (isSaving) return`, nên không hỏng dữ liệu, chỉ khác nhẹ trạng thái disable của nút bấm khi lưu nháp thủ công.
   - **Hướng sửa:** Cập nhật `insertDisabled={mutation.isPending || draftMutation.isPending}`.

5. **`P2-5` — Cảnh báo/info Biome trong bộ code mới & test (`0` error, gate vẫn `PASS`)**
   - **Vị trí:** `apps/server/src/routes/grading-speaking-analysis.test.ts:449`; `apps/web/src/components/grading/speaking-transcript-panel.test.tsx:339,354,402,403,457,458,459,480,481`; `apps/web/src/routes/_auth/grading/index.test.tsx:1534`; `apps/web/src/components/grading/speaking-transcript-panel.tsx:311` *(cộng thêm 1 warning sẵn có tại `apps/server/src/routes/student.ts:562`)*.
   - **Hiện trạng & Tác động:** 11 non-null assertions (`noNonNullAssertion`) mới trong test và 1 info `useExhaustiveDependencies` trong component panel.
   - **Hướng sửa:** Thay `!` bằng explicit assertion/null guard trong test và chỉnh lại dependency list tại dòng `311`.

6. **`P2-6` — Badge trạng thái trên header dùng chấm `bg-destructive` cho cả lỗi hệ thống non-retryable**
   - **Vị trí:** `apps/web/src/components/grading/speaking-transcript-panel.tsx:1013-1020`
   - **Hiện trạng & Tác động:** Header badge hiển thị dot `bg-destructive` cho mọi sub-code của `failed`, trong khi banner bên dưới đã chuyển sang sắc thái nhẹ/trung tính cho nhóm non-retryable như `DISABLED`, `MEDIA_TOO_LARGE`, `UNSUPPORTED_MEDIA` (khớp `ux-spec.md` §2.1 & §4.1).
   - **Hướng sửa:** Nếu muốn đồng bộ tối đa với banner, đổi màu dot cho riêng trạng thái `DISABLED` sang tông trung tính.

7. **`P2-7` — Playwright E2E spec chưa tự động kiểm tra viewport `320×568` và Dark mode**
   - **Vị trí:** `apps/e2e/specs/teacher-speaking-transcript.spec.ts:448-463`
   - **Hiện trạng & Tác động:** Spec tự động hiện kiểm tra `1440×900`, `768×1024`, `375×812` ở Light mode (`320×568` và Dark mode đã được QA verify thực tế trên Chromium trong báo cáo này).
   - **Hướng sửa:** Bổ sung check `320×568` và Dark mode (`localStorage.theme = "dark"`) vào spec E2E để khóa hồi quy dài hạn.

---

## 7. Phạm vi chưa thể xác minh tại Local (Khuyến nghị hậu Deploy)

- **Gọi API OpenAI thật & thực thi `waitUntil` thật trên Cloudflare Workers:** Tại môi trường local/E2E, lớp OpenAI (`gpt-4o-transcribe` tại `/v1/audio/transcriptions` và `gpt-6-luna` chế độ `background: true, store: true` tại `/v1/responses`) được kiểm chứng thông qua mock HTTP contract ở unit tests và deterministic fake adapter ở E2E.
- **Khuyến nghị Staging Smoke Test:** Sau khi deploy lên Staging với `OPENAI_API_KEY` thật, thực hiện 1 smoke test với audio Speaking ngắn (`< 15` từ -> kỳ vọng `ready`, 0 LLM insight) và 1 audio `>= 15` từ (kỳ vọng `transcribed` -> `ready` kèm transcript, grammar highlights, idea suggestions và gợi ý nhận xét sử dụng transcript).
