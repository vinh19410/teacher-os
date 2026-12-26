# Phase 2: Read-Only D1 Audit Tooling & Workflow

## Scope

Bổ sung module audit read-only, CLI cục bộ, workflow `workflow_dispatch` `.github/workflows/audit-1084.yml` và test bảo vệ trong `scripts/ci-workflow.test.mjs` để kiểm tra bảng `assignment_prompt` trên D1 staging/production theo issue #1084.

## Target Files

- `packages/db/src/audit/study-pack-materialized-prompts.ts` (new)
- `packages/db/src/audit/study-pack-materialized-prompts.test.ts` (new)
- `packages/db/scripts/audit-1084-study-pack-prompts.ts` (new)
- `.github/workflows/audit-1084.yml` (new)
- `scripts/ci-workflow.test.mjs`

## Implementation Details

1. **Read-only audit module (`study-pack-materialized-prompts.ts`):**
   - `MaterializedPromptAuditRunner` chỉ có `queryRows(sql, params?)`, không có hàm ghi `run()`.
   - Hằng số `DEFAULT_FIRST_STEP_GT2_LIBRARY_REF_PREFIX = "library_exercise:sysex-first-step-gt2-"`, `FIRST_STEP_GT2_PROMOTE_AT_ISO = "2026-11-29T10:22:01Z"`.
   - Truy vấn SELECT dùng `SUBSTR(ap.library_ref, 1, ?) = ?` (tránh wildcard `_` của `LIKE`), đếm theo `org_id`: `prompt_count`, `min_created_at`, `max_created_at`, `pre_promote_count`, `superseded_count`, `stale_active_count`, `referenced_by_assignment_count`, `referenced_by_attempt_count`.
   - `formatMaterializedPromptAuditReport(report, { publicLogs })` ẩn toàn bộ `org_id` thành `org#1`, `org#2`, ... khi `publicLogs: true`.
2. **CLI (`audit-1084-study-pack-prompts.ts`):**
   - Hỗ trợ `--file <sqlite-path>` hoặc `--d1 --d1-stage <staging|prod>` (tái sử dụng `resolveStudyPackD1Database` và `redactSensitive`).
   - Không có bất kỳ cờ ghi (`--apply`) nào; chế độ `--d1` tự bật `publicLogs = true`.
3. **GitHub Actions workflow (`.github/workflows/audit-1084.yml`):**
   - `workflow_dispatch` với input `stage` (`staging` | `prod`, mặc định `staging`), `permissions: contents: read`, `concurrency` khớp `deploy-${stage}`, environment `staging`/`production`, chỉ truyền `CLOUDFLARE_ACCOUNT_ID` và `CLOUDFLARE_API_TOKEN`, luôn truyền `--public-logs`.

## Verification

```bash
pnpm --filter @teacher-os/db exec vitest run src/audit/study-pack-materialized-prompts.test.ts
pnpm test:ci-workflow
```
