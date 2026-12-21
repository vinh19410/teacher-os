# Báo cáo Quality Gate (Đợt 3) — Báo cáo học tập hằng tuần (`weekly-student-email-report`)

- **Phán quyết cuối cùng:** **`PASS`** *(0 P0, 0 P1; 1 P2 + 5 P3 không chặn release — đủ điều kiện chuyển Đợt 4 PR & Release)*
- **Worktree:** `/data/projects/teacher-os-feat-weekly-student-email-report`
- **Nhánh / HEAD:** `feat/weekly-student-email-report` @ `cee0d849` *(nền `origin/develop @ 683b8f80`, 3 commit: `11cab88e` Đợt 2A Backend, `46fe8139` Đợt 2B Frontend, `cee0d849` Đợt 2C E2E; `42` file thay đổi, `+15,330 / -60` dòng)*
- **Môi trường kiểm định:** Node `v24.24.0`, Playwright Chromium, `vitest v4.1.10`, chạy **tuần tự từng lệnh** (`--maxWorkers=1`)
- **Ngày kiểm định:** `2026-12-21`
- **Phạm vi file đợt này:** Chỉ tạo file báo cáo này (`qa-gate.md`); **0** sửa đổi code/test/migration, **0** `git commit`.
- **Nguyên tắc bảo mật PII:** Tài liệu này **tuyệt đối không chứa** địa chỉ email thật hay dữ liệu cá nhân thật; mọi ví dụ và ảnh chụp kiểm thử đều dùng dữ liệu seed giả lập (`@test.local`, `@bounce.test`).

---

## 1. Tóm tắt kết quả tổng thể

| Hạng mục kiểm định | Kết quả | Ghi chú |
| --- | --- | --- |
| Bộ 10 cổng kiểm chứng độc lập (tuần tự, `--maxWorkers=1`) | **10 / 10 PASS** | 0 test fail, 0 type error, build sạch, biome 0 error, E2E pass |
| Đối chiếu `reconciliation.md` (`R-01`..`R-12`) | **12 / 12 Đạt** | Nguồn chân lý tối cao khớp mã nguồn & test |
| Truy vết Acceptance Criteria (`AC-01`..`AC-20`) | **20 / 20 Đạt** | Các điểm lệch so với nháp `po-spec.md` đã theo đúng chốt `reconciliation.md` |
| Duyệt trực quan ảnh POT (`1440/768/375` Light/Dark + 2 modal) | **8 / 8 PASS** | 0 tràn ngang, 0 chồng toast, 0 cắt chữ nghiêm trọng, 0 PII thật |
| Dọn dẹp sau kiểm định | **Sạch** | Đã xóa `/tmp/weekly-report-pot-qa`, cổng `8100–8105` sạch |
| Findings (phân loại `P0 / P1 / P2 / P3`) | **0 P0 · 0 P1 · 1 P2 · 5 P3** | Khuyến nghị xử lý hậu-v1, không chặn merge/PR |

---

## 2. Kết quả 10/10 cổng kiểm chứng độc lập (chạy tuần tự)

| # | Cổng kiểm chứng / Lệnh đã chạy | Test Files | Tests | Thời gian | Trạng thái |
| --- | --- | --- | --- | --- | --- |
| 1 | `pnpm --filter @teacher-os/auth test -- --maxWorkers=1` *(ghi chú: pnpm 10 truyền literal `--`, nên từ Gate 2 trở đi dùng `exec vitest run --maxWorkers=1` để ép chắc chắn 1 worker)* | **15 / 15** | **194 / 194** | `21.54s` | **PASS** |
| 2 | `pnpm --filter @teacher-os/db exec vitest run --maxWorkers=1` | **25 / 25** | **166 / 166** | `61.20s` | **PASS** |
| 3 | `pnpm --filter @teacher-os/api exec vitest run --maxWorkers=1` | **79 / 79** | **954 passed · 1 skipped / 955** | `48.01s` | **PASS** |
| 4 | `pnpm --filter server exec vitest run --maxWorkers=1 src/readiness.test.ts src/lib/scheduled.test.ts src/routes/question-type-stats.test.ts src/lib/weekly-student-report/aggregate.test.ts src/lib/weekly-student-report/cron.test.ts src/routes/weekly-reports.test.ts` | **6 / 6** | **57 / 57** | `45.47s` | **PASS** |
| 5 | `pnpm --filter web exec vitest run --maxWorkers=1 src/routes/_auth/analytics.test.tsx src/components/weekly-reports/weekly-report-tab.test.tsx src/components/weekly-reports/weekly-report-search.test.ts src/lib/repos/weekly-reports.test.ts src/routes/code-splitting-guard.test.ts src/routes-matcher.test.ts` | **6 / 6** | **98 / 98** | `11.43s` | **PASS** |
| 6 | `pnpm --filter lms exec vitest run --maxWorkers=1` | **8 / 8** | **70 / 70** | `9.70s` | **PASS** |
| 7 | `pnpm --filter @teacher-os/db check-types && pnpm --filter @teacher-os/api check-types && pnpm --filter server check-types && pnpm --filter web check-types` | — | 0 lỗi TS ở cả 4 package | `1m18s` | **PASS** |
| 8 | `pnpm --filter web build` *(chunk `analytics-BDUGFMlk.js`: `86.31 kB` │ gzip `17.84 kB`)* | — | 3,910 modules transformed | `8.06s` | **PASS** |
| 9 | `pnpm exec biome check . --diagnostic-level=error` *(read-only)* | — | 3,160 files checked · 0 error | `6s` | **PASS** |
| 10 | `CAPTURE_POT_DIR=/tmp/weekly-report-pot-qa E2E_API_PORT=8100 E2E_WEB_PORT=8101 E2E_STUDENT_PORT=8103 E2E_ADMIN_PORT=8104 E2E_PROFILE_PORT=8105 pnpm --filter e2e e2e weekly-student-email-report.spec.ts` | **1 / 1** | **1 / 1** *(test `17.7s`)* | `55.7s` | **PASS** |

**Chi tiết số test pass ở các file trọng tâm của tính năng:**
- `packages/auth/src/role.test.ts`: **40/40**
- `packages/db/src/schema/weekly-student-report.test.ts`: **2/2**
- `packages/api/src/weekly-student-report-contracts.test.ts`: **11/11**
- `packages/api/src/weekly-student-report-email.test.ts`: **3/3**
- `packages/api/src/question-type-stats-contracts.test.ts`: **17/17**
- `apps/server/src/readiness.test.ts`: **20/20**
- `apps/server/src/lib/scheduled.test.ts`: **11/11**
- `apps/server/src/routes/question-type-stats.test.ts`: **11/11**
- `apps/server/src/lib/weekly-student-report/aggregate.test.ts`: **3/3**
- `apps/server/src/lib/weekly-student-report/cron.test.ts`: **5/5**
- `apps/server/src/routes/weekly-reports.test.ts`: **7/7**
- `apps/web/src/routes/_auth/analytics.test.tsx`: **4/4**
- `apps/web/src/components/weekly-reports/weekly-report-tab.test.tsx`: **8/8**
- `apps/web/src/components/weekly-reports/weekly-report-search.test.ts`: **6/6**
- `apps/web/src/lib/repos/weekly-reports.test.ts`: **8/8**
- `apps/web/src/routes/code-splitting-guard.test.ts`: **1/1**
- `apps/web/src/routes-matcher.test.ts`: **71/71**
- `apps/lms/src/worker.test.ts`: **17/17**

---

## 3. Bảng đối chiếu `12/12` `reconciliation.md` (`R-01`..`R-12`)

| Mã | Yêu cầu chốt (`reconciliation.md`) | Trạng thái | Dẫn chứng mã nguồn & kiểm thử |
| --- | --- | --- | --- |
| **R-01** | Tab thứ 2 trong `/analytics?tab=weekly-report`, 0 sửa sidebar/app-shell/routes-matcher/reports/features, deep-link an toàn từ `appOrigin` | **Đạt** | `apps/web/src/routes/_auth/analytics.tsx:28-248`; `git diff` 0 chạm 6 file điều hướng/cờ cũ; `packages/api/src/weekly-student-report-email.ts:81-93,261-267,385,431-438`; `analytics.test.tsx` (4/4), E2E pass. |
| **R-02** | V1 chỉ `digest`; DB giữ CHECK `('digest','by_class')`; API `z.literal("digest").default("digest")`; UI info tĩnh read-only | **Đạt** | `packages/db/src/schema/weekly-student-report.ts:79`; `packages/db/src/migrations/0141_weekly_student_email_report.sql:16`; `packages/api/src/weekly-student-report-contracts.ts:111-113`; `weekly-report-config-card.tsx:419` (`data-testid="weekly-report-delivery-mode-info"`). |
| **R-03** | Kỳ báo cáo `Asia/Ho_Chi_Minh` (UTC+7), tái dùng `vietnam-date.ts`, phân biệt cron/T2–T6/T7/CN/quá khứ/chặn tương lai `400` | **Đạt** | `packages/api/src/weekly-student-report-contracts.ts:520-611` (`resolveWeeklyReportWindow`); `weekly-student-report-contracts.test.ts` (11/11). |
| **R-04** | Cohort chỉ học viên `orgId`, `enrollment='active'`, `class='active'`, loại `demo-student:%` & `demo-attempt:%`, mỗi HV 1 lần | **Đạt** | `apps/server/src/lib/weekly-student-report/aggregate.ts:392-425,1125-1127`; `aggregate.test.ts` (3/3); E2E xác minh loại `removed`/`demo`. |
| **R-05** | 3 nhóm (`attention`, `stable`, `inactive`), 5 điều kiện deterministic, `pendingGrading` & Band không kích `attention`, Top 3 dạng sai PR #1325 batched | **Đạt** | `packages/api/src/weekly-student-report-contracts.ts:643-786`; `apps/server/src/lib/question-type-stats-service.ts` (`evaluateAutoGradableAttempt`, `loadFallbackPromptTypesByTestId`); `aggregate.test.ts` (3/3), `question-type-stats.test.ts` (11/11). |
| **R-06** | Chuyên cần 5 trạng thái từ `lesson`, loại `NULL`/`cancelled`/`holiday`, kiểm `unexcused` TRƯỚC `completed`, tách `upcoming` ngoài mẫu số | **Đạt** | `apps/server/src/lib/weekly-student-report/aggregate.ts:893-931`; `aggregate.test.ts` (3/3). |
| **R-07** | Migration `0141` thuần cộng thêm, 2 bảng + 5 index + CHECK, 0 chạm bảng cũ, `_journal.json` `idx: 141`, `/readyz` giữ đúng `1` bind param `json_each(?)` | **Đạt** | `packages/db/src/migrations/0141_weekly_student_email_report.sql:1-62`; `_journal.json` (`idx: 141`, `when: 1798022400000`); `packages/db/src/schema/index.ts`; `apps/server/src/routes/readiness.ts:74-83`; `weekly-student-report.test.ts` (2/2), `readiness.test.ts` (20/20). |
| **R-08** | Không thêm cron trigger trong `alchemy.run.ts`; `appOrigin` wired vào `dispatchScheduledCron`; Thứ 7 giờ VN cửa sổ 30 phút chạy trước `runZoomSync`; idempotency `auto:<weekStartISO>`; thu hồi run kẹt `> 15m` | **Đạt** | `apps/server/src/index.ts:159-162,265,297`; `apps/server/src/lib/scheduled.ts:169-227`; `apps/server/src/lib/weekly-student-report/cron.ts:83,182-204`; `scheduled.test.ts` (11/11), `cron.test.ts` (5/5). |
| **R-09** | Renderer thuần TS table-based + `DARK_MODE_RULES` + plain-text parity; `80_000`/`92_000` bytes; `[Phần k/N]`; pacing `550ms`; `Idempotency-Key` `wsr:<runId>:e<epoch>:p<part>`; `?includeHtml=1` ẩn email khi `!canManage` | **Đạt** | `packages/api/src/weekly-student-report-email.ts:1-809`; `apps/server/src/lib/weekly-student-report/service.ts:66-72,368-383`; `apps/server/src/routes/weekly-reports.ts:246-286`; `weekly-student-report-email.test.ts` (3/3). |
| **R-10** | 2 allowlist RBAC fail-closed; `PUT /config`, `POST /send-now`, `GET /runs`, `POST /retry` trả `403` cho `class_teacher`/`ta`; `GET /config` trả 3 trường email `null` cho `!canManage`; `.strict()` cấm override; CAS cooldown 60s + rollback; cross-org `404`; `sanitizeDeliveryError` | **Đạt** | `packages/auth/src/role.ts:441-479`; `apps/server/src/routes/weekly-reports.ts`; `role.test.ts` (40/40), `weekly-reports.test.ts` (7/7), E2E nhánh `ta` pass. |
| **R-11** | Retry kiểm trạng thái/giới hạn 5 lần/30 ngày, đọc email hiện hành, CAS `retryCount+1` & `retryEpoch+1`, chỉ gửi lại lô chưa `sent` giữ nguyên `batchCount`; 0 HV active: cron `skipped`, `send-now` `422` rollback cooldown; `<= 3` lô sync `200`, `> 3` lô async `202` | **Đạt** | `apps/server/src/routes/weekly-reports.ts:678-977`; `weekly-reports.test.ts` (7/7), `cron.test.ts` (5/5), E2E bounce→fix→retry `:e1:` pass. *(Ghi nhận ngoại lệ biên ở Finding P2-01 khi run cron crash trước bước ghi `batchesJson`.)* |
| **R-12** | Zero PII thật trong toàn bộ diff & `plans/`; đúng phạm vi 3 đợt 2A/2B/2C | **Đạt** | Grep `git diff origin/develop..HEAD`, `plans/261221-weekly-student-email-report/`, và `qa-gate.md` đều 0 kết quả PII thật. |

---

## 4. Bảng truy vết `20/20` Acceptance Criteria (`AC-01`..`AC-20`)

| AC | Nội dung tóm tắt | Trạng thái | Bằng chứng xác minh |
| --- | --- | --- | --- |
| **AC-01** | Mặc định `enabled = false`, bảng mới riêng biệt không chạm `workspace_settings`/`notification_record`/`report` | **Đạt** | `0141_weekly_student_email_report.sql:3`; `git diff` 0 chạm 4 schema cũ; `weekly-student-report.test.ts` (2/2). |
| **AC-02** | Không hardcode email thật; fallback `resolveOrgMailSender`; thiếu cả hai chặn bật/gửi | **Đạt** | Grep PII 0 kết quả; `service.ts:107-179`; `weekly-reports.ts:172-186,439-448`; `weekly-reports.test.ts` (7/7). |
| **AC-03** | Trim/lowercase email, ≤ 254 ký tự, chặn control chars `\r\n\0` & khoảng trắng | **Đạt** | `weekly-student-report-contracts.ts` (`hasUnsafeEmailControlChars`, `weeklyReportEmailSchema`); `weekly-student-report-contracts.test.ts` (11/11). |
| **AC-04** | Mặc định `18:00` VN, chọn giờ chẵn `08:00`–`22:00`, cron Thứ 7 cửa sổ 30 phút | **Đạt** | `weekly-report-search.ts` (`WEEKLY_REPORT_SEND_HOUR_OPTIONS`); `weekly-student-report-contracts.ts` (`isWithinSaturdayCronWindow`); `cron.test.ts` (5/5). |
| **AC-05** | Cron chạy trước `runZoomSync`, có `appOrigin`, cô lập lỗi từng org & giữa các job | **Đạt** | `scheduled.ts:169-227`; `index.ts:159-162,297`; `cron.ts`; `scheduled.test.ts` (11/11). |
| **AC-06** | Idempotency tối đa 1 lượt `auto` / tuần / org (`auto:<weekStartISO>`) | **Đạt** | `0141` unique index `(org_id, idempotency_key)`; `cron.ts:182-204`; `cron.test.ts` (5/5). |
| **AC-07** | Kỳ báo cáo T2 `00:00+07:00` → cron Thứ 7 / T2–T6 tạm tính / CN trọn T2–T7 | **Đạt** | `resolveWeeklyReportWindow`; `weekly-student-report-contracts.test.ts` (11/11). |
| **AC-08** | Đóng gói duy nhất `digest` 4 phần (Summary → Cần chú ý → Ổn định → Chưa hoạt động gọn) | **Đạt** | `weekly-student-report-email.ts`; `weekly-student-report-email.test.ts` (3/3); ảnh POT email preview. |
| **AC-09** | Tự chia phần `80_000` UTF-8 bytes (trần `92_000`), không cắt giữa HV, `[Phần k/N]`, plain-text fallback, pacing `550ms` | **Đạt** | `weekly-student-report-email.ts`; `service.ts` (`sendWeeklyReportBatches`); `weekly-student-report-email.test.ts` (3/3). |
| **AC-10** | Chỉ HV active (`enrollment` & `class` active cùng `orgId`), loại `demo-student:%`, mỗi HV 1 lần | **Đạt** | `aggregate.ts:392-425`; `aggregate.test.ts` (3/3); E2E kiểm loại `removed`/`demo`. |
| **AC-11** | Chuyên cần 5 trạng thái, loại `cancelled`/`holiday`, kiểm `unexcused` trước `completed`, không tính `upcoming` là vắng | **Đạt** | `aggregate.ts:893-931`; `aggregate.test.ts` (3/3). |
| **AC-12** | Tách BTVN & SSP, lọc pack hủy/chưa mở, quá hạn, lượt nộp/tự luyện, badge `Chờ chấm` không kích cảnh báo, điểm/band mới | **Đạt** | `aggregate.ts`; `weekly-report-student-card.tsx:148-174`; `aggregate.test.ts` (3/3). *(Ghi chú email gọn tổng hợp `Nộp X/Y` tại Finding P3-04.)* |
| **AC-13** | Tái dùng PR #1325 batched (0 N+1), Top 3 dạng sai sort tất định | **Đạt** | `question-type-stats-service.ts`; `aggregate.ts`; `aggregate.test.ts` (3/3), `question-type-stats.test.ts` (11/11). |
| **AC-14** | Tổng hợp `vocab_review_log` batched `GROUP BY student_id` (`chunk ≤ 50`), hiển thị lượt ôn & `% nhớ` | **Đạt** | `aggregate.ts` Q5; `aggregate.test.ts` (3/3); E2E assert `4 lượt ôn · 75% nhớ`. |
| **AC-15** | 5 điều kiện gắn nhãn `Cần chú ý` deterministic; `pendingGrading > 0` không kích cờ | **Đạt** | `evaluateStudentWeeklyAttention`; `weekly-student-report-contracts.test.ts` (11/11). |
| **AC-16** | Deep-links an toàn từ `appOrigin` qua `isSafeEmailUrl` + `escapeEmailHtml` (đường dẫn `/analytics?tab=weekly-report` theo `R-01`) | **Đạt** | `weekly-student-report-email.ts:81-93,261-267,385,431-438`; E2E kiểm link trong `srcdoc` và `.mail-log.jsonl`. |
| **AC-17** | Xem trước read-only, 0 ghi DB, khớp renderer gửi thật; `!canManage` không nhận email đích | **Đạt** | `weekly-reports.ts:246-286`; `weekly-report-email-preview-modal.tsx:293` (`sandbox=""`); `weekly-reports.test.ts` (7/7), E2E `ta` pass. |
| **AC-18** | Gửi ngay thủ công độc lập idempotency `auto`, chạy cả khi `enabled=false`, DB CAS cooldown 60s (`429`) | **Đạt** | `weekly-reports.ts:323-591`; `weekly-reports.test.ts` (7/7), E2E pass. |
| **AC-19** | Lịch sử phân trang 20/trang, `sanitizeDeliveryError`, retry chỉ phần lỗi với `retryEpoch+1`, CAS `409`, đọc email hiện hành | **Đạt** | `weekly-reports.ts:615-977`; `weekly-report-history-section.tsx`; `weekly-reports.test.ts` (7/7), E2E bounce→fix→retry pass. |
| **AC-20** | 0 HV active: cron `skipped`, `send-now` `422` rollback cooldown; 0 hoạt động vẫn gửi Nhóm 3; RBAC fail-closed & cross-org `404` | **Đạt** | `cron.ts:234-255`; `weekly-reports.ts:462-475`; `role.ts:441-479` *(theo chốt `R-10`: `ta`/`class_teacher` được read-only `config` ẩn email + `preview` học thuật, bị `403` ở `PUT /config`, `POST /send-now`, `GET /runs`, `POST /retry`)*. |

---

## 5. Kết quả Audit Mã nguồn, Bảo mật, D1/Cron & Tương thích ngược

1. **Migration `0141` & Deploy-skew 3 pha:**
   - Thuần cộng thêm: chỉ `CREATE TABLE` 2 bảng (`weekly_student_report_config`, `weekly_student_report_run`) + 5 index + các `CHECK` constraints khớp 1:1 giữa Drizzle schema và SQL migration (`packages/db/src/migrations/0141_weekly_student_email_report.sql`).
   - `_journal.json` tiếp nối hợp lệ (`idx: 141`, `version: "6"`, `when: 1798022400000`, `tag: "0141_weekly_student_email_report"`).
   - **0** thay đổi trên `workspace_settings`, `report`, `notification_record`, `teacher_notification`.
   - `/readyz` (`apps/server/src/routes/readiness.ts:74-83`) giữ nguyên đúng **1 bind parameter** `json_each(?)` và tự động bao phủ cả 2 bảng, 5 index và tổng số cột mới (`readiness.test.ts`: 20/20).
2. **RBAC, Bảo mật & Zero PII:**
   - `canManageWeeklyReports` (`owner|teacher|admin`) và `canReadWeeklyReports` (`owner|teacher|admin|class_teacher|ta`) trong `packages/auth/src/role.ts:441-479` fail-closed.
   - `class_teacher`/`ta` bị `403` tại `PUT /config`, `POST /send-now`, `GET /runs`, `POST /runs/:runId/retry`; nhận `recipientEmail: null, fallbackEmail: null, effectiveRecipientEmail: null` ở `GET /config` và không bị nhúng email đích vào HTML/text preview.
   - `weeklyReportSendNowBodySchema` dùng `.strict()` cấm email override; DB CAS cooldown `60_000ms` kèm rollback khi lỗi `409`/`422`/`503`; cross-org `runId` trả `404`; mọi lỗi/log qua `sanitizeDeliveryError`.
   - `<iframe sandbox="" ...>` rỗng tại `weekly-report-email-preview-modal.tsx:293`; duy nhất **1** vùng `aria-live="polite"` tại `weekly-report-preview-section.tsx:185`.
   - Escape XSS, ký tự điều khiển C0/DEL/C1 và BiDi override trong `weekly-student-report-email.ts` + `weekly-student-report-contracts.ts`.
   - Quét grep PII thật trên toàn `git diff origin/develop..HEAD` và `plans/261221-weekly-student-email-report/`: **0 kết quả**.
   - Quét `bg-white` và mã hex cứng trong `apps/web/src/components/weekly-reports/` & `apps/web/src/routes/_auth/analytics.tsx`: **0 kết quả**.
3. **D1, Cron & Gmail Clip:**
   - Aggregation O(1) chống N+1 (`chunk <= 50`, `<= 100` bind params/statement, `db.batch` cắt đợt ≤ 20 statements, tận dụng index `lesson_class_date_idx`, `quiz_attempt_student_mode_idx`, `vocab_review_log_student_reviewed_idx` đã xác nhận qua `EXPLAIN QUERY PLAN` trong `aggregate.test.ts`).
   - `GMAIL_CLIP_TARGET_HTML_BYTES = 80_000`, hard ceiling `92_000`, compact mode `> 40` HV, pacing `550ms`, cron budget `25_000ms`.
   - `appOrigin` đã tách module scope trong `apps/server/src/index.ts` và truyền vào `dispatchScheduledCron`; cron Thứ 7 chạy trước `runZoomSync`; idempotency `auto:<weekStartISO>`.
4. **Tương thích ngược & Phạm vi:**
   - **0** thay đổi ở `apps/web/src/components/layout/sidebar.tsx`, `apps/web/src/components/layout/app-shell.tsx`, `apps/web/src/routes-matcher.ts`, `apps/lms/src/routes-matcher.ts`, `apps/web/src/routes/_auth/reports.tsx`, `apps/web/src/lib/features.ts` (`PARENT_REPORTS_ENABLED`), `packages/infra/alchemy.run.ts`.
   - `apps/web/src/routes/_auth/analytics.tsx` giữ tab mặc định `Thống kê dạng bài` và chỉ export đúng 2 symbol: `validateAnalyticsSearch` (L28) và `Route` (L40).

---

## 6. Kết quả duyệt trực quan `8/8` ảnh POT

Duyệt theo 3 lô (`2–3` ảnh/lượt, `MediaResolution: "medium"`). Mọi ảnh dùng dữ liệu seed giả lập (`@test.local`, `Học viên Minh An`, `Học viên Bảo Châu`), **0 PII thật**, **0 tràn ngang**, **0 chồng toast**.

| # | Tên file (dung lượng) | Viewport / Theme | Nhận xét trực quan | Kết quả |
| --- | --- | --- | --- | --- |
| 1 | `weekly-report-1440-light.png` (`132 KB`) | `1440×900` Light | Nền trắng neutral sạch, sidebar giữ nguyên (`Thống kê` active), tabs segmented gọn, card cấu hình 3 cột (switch `Đang bật`, email, giờ `19:00`, box read-only `digest`), 4 KPI (`2`, `1` đỏ, `2`, `1 / 2`), thanh filter mở sẵn. Lưu ý nhỏ (P3): box read-only `Chế độ đóng gói email` xuống 2 dòng nên cao hơn input/select cạnh bên. | **PASS** |
| 2 | `weekly-report-1440-dark.png` (`134 KB`) | `1440×900` Dark | Nền tối đồng bộ Design v2, **0** nền trắng lạc lõng; viền input/card rõ, nút chính `Gửi báo cáo ngay` tương phản cao, chấm emerald & số `1` đỏ dễ đọc, nút `Lưu cấu hình` disabled rõ ràng. | **PASS** |
| 3 | `weekly-report-768-light.png` (`84 KB`) | `768×1024` Light | Header tự gói nút `Gửi báo cáo ngay` xuống dòng gọn; lưới config chuyển 2 cột (email full-width, giờ gửi + chế độ đóng gói song song); KPI chuyển 2×2. Không tràn ngang, không cắt chữ. *(Phần accordion bộ lọc nằm dưới fold viewport.)* | **PASS** |
| 4 | `weekly-report-768-dark.png` (`84 KB`) | `768×1024` Dark | Đối xứng bố cục 768 Light, tương phản Light/Dark tốt, border input rõ ràng, không tràn ngang, không chồng lấp. | **PASS** |
| 5 | `weekly-report-375-light.png` (`50 KB`) | `375×812` Light | Xếp dọc gọn gàng, 2 tab `Thống kê dạng bài | Báo cáo email tuần` vừa khít ngang không cắt; switch, input email, dropdown `19:00`, box read-only xếp sạch. Ghi nhận P3 nhỏ: email giả lập dài (`37` ký tự) cuộn ngang trong lòng input (`text-base`), nhưng dòng help bên dưới wrap đầy đủ; nút `Gửi báo cáo ngay` ở `PageHead` co theo nội dung thay vì full-width. | **PASS** |
| 6 | `weekly-report-375-dark.png` (`51 KB`) | `375×812` Dark | Phản chiếu chuẩn 375 Light trên nền tối, tương phản tốt, không nền trắng rác, không tràn ngang, không chồng toast. | **PASS** |
| 7 | `weekly-report-modal-email-preview-1440-light.png` (`133 KB`) | `1440×900` Light *(Modal)* | Meta box hiển thị người nhận `@test.local`, kích thước `12.2 KB`, tiêu đề có `(tạm tính)`; segmented `HTML | Văn bản thuần` và `Desktop (600px) | Mobile (375px)` rõ nét; nội dung trong `<iframe sandbox="">` render đầy đủ 2×2 KPI, khối `CẦN CHÚ Ý (1)` viền trái đỏ (`Học viên Minh An` + badge `Cần chú ý ngay` + `CC/BT/Quiz/TV` + link `Hồ sơ · Thống kê 7d`), bắt đầu khối `ỔN ĐỊNH (1)` bên dưới, 0 HV removed/demo, footer `Đóng` / `Gửi báo cáo ngay` sạch. | **PASS** |
| 8 | `weekly-report-modal-send-now-1440-light.png` (`140 KB`) | `1440×900` Light *(Modal)* | Modal `Xác nhận gửi báo cáo tuần?` hiển thị đủ 4 dòng `<dl>` (`Email nhận`, `Kỳ báo cáo`, `Chế độ gửi`, `Số học viên`), nút `Hủy` / `Gửi báo cáo ngay` rõ ràng, không tràn ngang. Ghi nhận P3 typography: ở dòng 1, `dt` xuống 2 dòng (`Email` / `nhận`) và nhãn `(Email tùy chỉnh)` bị ngắt giữa từ `(Ema` / `il tùy chỉnh)` do `break-all` đặt trên toàn bộ `<dd>`. | **PASS** |

- **Dọn dẹp POT:** Đã thực thi `rm -rf /tmp/weekly-report-pot-qa` → `POT_DIR_DELETED`.
- **Kiểm tra cổng:** `8100–8105` → `PORTS_8100_8105_CLEAN`.

---

## 7. Danh sách Findings phân loại (`P0 / P1 / P2 / P3`)

**Tổng hợp:** `P0: 0` · `P1: 0` · `P2: 1` · `P3: 5`

### P0 — Blocker
*Không có.*

### P1 — High / Cần sửa trước khi release
*Không có.*

### P2 — Medium (nên sửa ở đợt bảo trì kế tiếp, không chặn v1)
- **`P2-01` — Retry một run cron bị crash trước bước ghi `batchesJson` không dựng lại lô:**
  - Vị trí: `apps/server/src/lib/weekly-student-report/cron.ts:213-289` và `apps/server/src/routes/weekly-reports.ts:824-947`.
  - Chi tiết: `cron.ts` chèn bản ghi run với `batchCount = 0`, `batchesJson = "[]"` trước khi chạy `resolveOrgMailSender` (L213) và `aggregateWeeklyStudentReport` (L234). Nếu Worker bị kill hoặc lỗi DB trước khi ghi `batchesJson` (L289), run về `failed` với `batchesJson = "[]"`. Khi bấm Retry, cả `pendingBatchesMeta` (L824) lẫn `partsToSend` đều rỗng nên guard `partsToSend.length === 0 && pendingBatchesMeta.length > 0` (L859) bị bỏ qua, khiến `sendWeeklyReportBatches` (L947) chạy trên mảng rỗng — tốn 1 lần `retryCount + 1`/`retryEpoch + 1`, xóa `lastError` thành `null` nhưng không gửi được email nào.
  - Khuyến nghị: Khi `existingBatches.length === 0`, gọi `buildWeeklyStudentReportEmails` để dựng lại lô và cập nhật `batchCount`/`batchesJson` trước khi gửi. *(Rủi ro thực tế thấp vì lỗi mạng/mailer thường xảy ra sau L289 và đường `send-now` ghi `batchesJson` ngay lúc `INSERT`.)*

### P3 — Low / Polish
- **`P3-01` — Tương phản chữ hộp lỗi lịch sử mobile (`< md`):**
  - Vị trí: `apps/web/src/components/weekly-reports/weekly-report-history-section.tsx:410-412`.
  - Chi tiết: Dùng `bg-destructive-soft text-destructive` thay vì `text-foreground` trên nền `*-soft` (theo `DESIGN.md`/`ux-spec.md`, chữ `text-foreground` giữ chắc WCAG AA ≥ 4.5:1 trên nền tint ở Light mode).
- **`P3-02` — JSDoc `dispatchScheduledCron` chưa cập nhật bước thứ 3:**
  - Vị trí: `apps/server/src/lib/scheduled.ts:150`.
  - Chi tiết: Comment còn ghi `cô lập lỗi giữa 4 tác vụ`, trong khi code thực thi tại L189 đã chạy đủ 5 tác vụ đúng thứ tự `R-08`.
- **`P3-03` — Thiếu `aria-label` chi tiết trên nút `Gửi lại` mobile:**
  - Vị trí: `apps/web/src/components/weekly-reports/weekly-report-history-section.tsx:422` (so với bản desktop tại L334 có đầy đủ `aria-label`).
- **`P3-04` — Email digest siêu gọn chưa tách riêng nhãn `Self Study Plan`:**
  - Vị trí: `packages/api/src/weekly-student-report-email.ts:157` (hiển thị gộp `Nộp X/Y` để giữ gọn `< 80 KB`), trong khi API aggregate và thẻ UI `apps/web/src/components/weekly-reports/weekly-report-student-card.tsx:161` tách riêng `Self Study Plan: X/Y bài`.
- **`P3-05` — Chỉnh tinh gọn typography trên modal gửi ngay & căn chiều cao box cấu hình:**
  - Vị trí: `apps/web/src/components/weekly-reports/weekly-report-send-modal.tsx:137-143` (thêm `whitespace-nowrap shrink-0` cho `<dt>` `Email nhận`, chuyển `break-all` chỉ vào `<span>` chứa email và gắn `whitespace-nowrap` cho nhãn `(Email tùy chỉnh)` để tránh ngắt `(Ema / il tùy chỉnh)` thấy trên ảnh POT `weekly-report-modal-send-now-1440-light.png`); `apps/web/src/components/weekly-reports/weekly-report-config-card.tsx:419` (box read-only xuống 2 dòng hơi cao hơn input/select cạnh bên ở `1440px`, không ảnh hưởng chức năng).

---

## 8. Kết luận & Bàn giao Đợt 4

Toàn bộ **10/10 cổng kiểm chứng độc lập**, **12/12 quyết định `reconciliation.md`**, **20/20 Acceptance Criteria** và **8/8 ảnh POT** đều **ĐẠT**. Không có lỗi `P0`/`P1`, không lộ PII thật, không đụng phạm vi ngoài kế hoạch.

**Phán quyết Gate Đợt 3: `PASS` — Đủ điều kiện chuyển Đợt 4 (PR & Release — đẩy nhánh và mở PR vào `develop`).**
