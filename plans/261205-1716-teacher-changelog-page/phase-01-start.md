---
phase: 1
title: "Phase 1: Build Pipeline, Cache Freshness & Pure TS Parser (TDD)"
status: completed
priority: P1
dependencies: []
---

# Phase 1: Build Pipeline, Cache Freshness & Pure TS Parser (TDD)

## Goal

Cung cấp dữ liệu `CHANGELOG.md` lúc build qua virtual module `virtual:changelog-raw` (có HMR, TypeScript typing, Turbo/Alchemy cache invalidation) và xây dựng parser thuần TypeScript kèm bộ unit test TDD phủ toàn bộ edge case thực tế của `CHANGELOG.md`.

## Files to Create / Modify

- Modify: `CHANGELOG.md` (dọn typo 1 backtick thừa ở dòng 372)
- Create: `apps/web/src/lib/normalize-vi.ts`
- Modify: `apps/web/src/components/command-search/search-index.ts` (tái sử dụng `normalizeVi` từ `@/lib/normalize-vi`)
- Create: `apps/web/src/lib/changelog-plugin.ts`
- Modify: `apps/web/vite.config.ts`
- Modify: `apps/web/vitest.config.ts`
- Modify: `apps/web/src/vite-env.d.ts`
- Modify: `apps/web/turbo.json`
- Modify: `packages/infra/alchemy.run.ts`
- Create: `apps/web/src/lib/changelog-parser.test.ts` (viết trước theo TDD)
- Create: `apps/web/src/lib/changelog-parser.ts`

## Tasks & Steps

### Task 1.1 — Dọn typo backtick thừa ở `CHANGELOG.md` dòng 372
- **Goal:** Đảm bảo dòng 372 của `CHANGELOG.md` có số lượng dấu backtick chẵn (30 thay vì 31).
- **Target files and symbols:** `CHANGELOG.md` (dòng 371–372).
- **Steps:**
  1. Đọc dòng 370–374 của `CHANGELOG.md`.
  2. Gỡ 1 ký tự backtick thừa ngay sau `modal «Tài liệu buổi …` ở dòng 372 (giữ đúng dấu `»` giống dòng 371).
- **Success criteria:** Dòng 372 có số lượng backtick chẵn và giữ nguyên nội dung lịch sử.
- **Verify:** `node -e 'const l = require("fs").readFileSync("CHANGELOG.md","utf8").split(/\r?\n/)[371]; const c = (l.match(/`/g)||[]).length; if (c % 2 !== 0) process.exit(1); console.log("even backticks:", c);'` exits 0.

### Task 1.2 — Tạo Vite virtual module plugin `virtual:changelog-raw` và wire Vite/Vitest/TS
- **Goal:** `import changelogRaw from "virtual:changelog-raw"` hoạt động đồng nhất trong `vite build`, `vite dev` (HMR), `vitest`, và `tsc --noEmit`.
- **Target files and symbols:** `apps/web/src/lib/changelog-plugin.ts` (`VIRTUAL_CHANGELOG_ID`, `changelogRawPlugin`), `apps/web/vite.config.ts`, `apps/web/vitest.config.ts`, `apps/web/src/vite-env.d.ts`.
- **Steps:**
  1. Tạo `apps/web/src/lib/changelog-plugin.ts`: resolve `\0virtual:changelog-raw`, fail-loud nếu file không tồn tại khi load, gọi `this.addWatchFile(resolvedPath)`, đọc UTF-8 và trả `export default ${JSON.stringify(raw)};`, thêm `handleHotUpdate` invalidate module khi file đích đổi.
  2. Gắn `changelogRawPlugin(path.resolve(import.meta.dirname, "../../CHANGELOG.md"))` vào `plugins` của `apps/web/vite.config.ts` và `apps/web/vitest.config.ts`.
  3. Khai báo `declare module "virtual:changelog-raw"` trong `apps/web/src/vite-env.d.ts`.
- **Success criteria:** `pnpm --filter web check-types` không báo lỗi thiếu module `virtual:changelog-raw` khi có file import nó.
- **Verify:** `pnpm --filter web check-types` exits 0 (chạy sau Task 1.4).

### Task 1.3 — Cấu hình cache invalidation cho Turbo và Alchemy
<!-- Updated: Red Team Session 1 - Tighten Alchemy memo invalidation and Turbo test inheritance -->
- **Goal:** Sửa `CHANGELOG.md` làm invalidate `apps/web` (`build` & `test`) trên Turbo và worker `lms` trên Alchemy mà không bust cache các workspace không liên quan.
- **Target files and symbols:** `apps/web/turbo.json` (`tasks.build.inputs`, `tasks.test.inputs`), `packages/infra/alchemy.run.ts` (`lmsWorker`).
- **Steps:**
  1. Trong `apps/web/turbo.json` (đã `"extends": ["//"]`), thêm `"inputs": ["$TURBO_DEFAULT$", ".env*", "../../CHANGELOG.md"]` cho `tasks.build` và thêm khối `"test": { "inputs": ["$TURBO_DEFAULT$", ".env*", "../../CHANGELOG.md"] }`.
  2. Trong `packages/infra/alchemy.run.ts`, kiểm tra kiểu của `memo` trên `Cloudflare.Website.Vite("lms", ...)` qua `pnpm --filter @teacher-os/infra check-types`.
  3. Nếu `memo` chấp nhận khóa hash nội dung / danh sách file ngoài `workspaces`, hash SHA-256 của `../../CHANGELOG.md` vào `memo`; nếu `memo` chỉ chấp nhận `workspaces`, truyền `CHANGELOG_HASH` (hoặc `VITE_CHANGELOG_HASH` khớp `scripts/topology-drift.test.mjs`) trong cấu hình `lmsWorker` sao cho Alchemy state/memo thay đổi khi `CHANGELOG.md` đổi mà không hash toàn bộ repo root. Nếu cả hai không tương thích kiểu hoặc gây lỗi drift test, DỪNG lại và chuyển `enter_plan_mode`.
- **Success criteria:** `pnpm --filter @teacher-os/infra check-types` và `pnpm test:topology-drift` pass; Turbo nhận `../../CHANGELOG.md` trong input.
- **Verify:** `pnpm --filter @teacher-os/infra check-types && pnpm test:topology-drift` exits 0.

### Task 1.4 — Viết bộ test TDD cho parser (`changelog-parser.test.ts`) trước khi viết code
<!-- Updated: Red Team Session 1 - Require bold+code, duplicate heading merge, and line-level assertions -->
- **Goal:** Khoá đầy đủ hợp đồng parse, gộp section trùng nhóm, tokenize an toàn và filter trước khi triển khai parser (Red phase).
- **Target files and symbols:** `apps/web/src/lib/changelog-parser.test.ts`.
- **Steps:**
  1. Tạo `apps/web/src/lib/changelog-parser.test.ts` phủ:
     - Bỏ qua preamble (dòng 1–11) và `---` thừa giữa các ngày.
     - Parse `## YYYY-MM-DD`, chuẩn hóa `###` (`Added`, `Changed`, `Fixed`, `Removed`, `CI/Infra`, `CI/Infra & khác`, `Docs`, `Khác`, unknown fallback) và **bắt buộc gộp** các section trùng category trong cùng 1 ngày (kiểm chứng với `2026-11-17` và `2026-09-25` không có category trùng trong `entry.sections`).
     - Parse bullet `- ` lẫn typo `+- ` (dòng 613) và sub-bullet thụt lề `  - `.
     - `tokenizeInlineMarkdown`: code span chứa backslash `\`/`%`/`_` (dòng 91), escaped backtick ngoài code span `` \`grid gap-4\` `` (dòng 563), inline code nằm bên trong `**bold**` (dòng 16 và 36 — bắt buộc emit token `bold` chứa nested `code` tokens, không rớt ra `**` thô!), `*italic*` với `\*` (dòng 912) không phá `*/10`, issue refs `(#1154)`, unclosed backtick/`**` fail-safe, HTML tag `<script>`/`<Tabs>` không bị parse thành HTML.
     - `filterChangelogEntries`, `countChangelogByCategory`, `extractChangelogMonths`, `formatChangelogDate`, `formatChangelogMonth` (tìm kiếm bỏ dấu tiếng Việt `normalizeVi`, cross-filtered category counts).
     - Smoke test import `virtual:changelog-raw` parse toàn bộ `CHANGELOG.md` thật (`entries.length >= 71`, tổng items `>= 550`, có `#524` ngày `2026-10-31`, không ngày nào có duplicate `section.category`, mọi item tokenize ra cây token hợp lệ không chứa `**` thô ở các tiêu đề bold-code).
- **Success criteria:** Chạy test lúc chưa có `changelog-parser.ts` phải fail ở bước import/resolution (Red state xác nhận).
- **Verify:** `pnpm --filter web test -- src/lib/changelog-parser.test.ts` exits non-zero (Red phase — passing test at this stage is a failure).

### Task 1.5 — Tách `normalizeVi` thuần và triển khai `changelog-parser.ts` (Green phase)
<!-- Updated: Red Team Session 1 - Extract pure normalize-vi.ts, mandate category merge & sentinel substitution -->
- **Goal:** Tách `normalizeVi` thành module không phụ thuộc router/UI/env và hoàn thiện `changelog-parser.ts` pass 100% test TDD.
- **Target files and symbols:** `apps/web/src/lib/normalize-vi.ts` (`normalizeVi`), `apps/web/src/components/command-search/search-index.ts`, `apps/web/src/lib/changelog-parser.ts` (`CHANGELOG_CATEGORY_FILTERS`, `parseChangelog`, `tokenizeInlineMarkdown`, `filterChangelogEntries`, `countChangelogByCategory`, `extractChangelogMonths`, `formatChangelogDate`, `formatChangelogMonth`).
- **Steps:**
  1. Tách `normalizeVi` từ `apps/web/src/components/command-search/search-index.ts` sang `apps/web/src/lib/normalize-vi.ts` (zero-dependency) và cập nhật `search-index.ts` import lại từ `@/lib/normalize-vi`.
  2. Viết `apps/web/src/lib/changelog-parser.ts` import `normalizeVi` từ `@/lib/normalize-vi`.
  3. Triển khai state machine parse line-by-line: bắt đầu từ `## YYYY-MM-DD` đầu tiên, bỏ qua `---`, tách bullet `^(?:\+-|-)\s+` và sub-bullet `^\s+-\s+`, **bắt buộc gộp** các section trùng `category` trong cùng 1 ngày theo thứ tự xuất hiện (hoặc canonical `added | changed | fixed | removed | other`).
  4. Triển khai inline tokenizer dùng placeholder/sentinel substitution: (a) trích xuất CommonMark inline code spans trước (không coi `\` là escape bên trong code span) và escape ngoài code span (`\` `, `\*`, `\\`), thay bằng sentinel token `\uE000i\uE001`; (b) parse `**bold**` và `*italic*` trên chuỗi chứa sentinel; (c) tách `(#123...)` thành `issueRef`; (d) phục hồi đệ quy sentinel về `code` / `text` bên trong từng node `bold`/`italic`/root. Không bao giờ dùng `dangerouslySetInnerHTML`.
- **Success criteria:** Tất cả unit test trong `changelog-parser.test.ts` và `search-index.test.ts` pass.
- **Verify:** `pnpm --filter web test -- src/lib/changelog-parser.test.ts src/components/command-search/search-index.test.ts && pnpm --filter web check-types` exits 0.

## Failure Protocol
If any Verify step does not meet its stated pass condition, STOP this phase.
Do not improvise a fix, retry blindly, or reason around the failure.
Spawn the `kongming` subagent for next-step counsel and pass:
- the phase and task id,
- what you attempted (the steps you ran),
- the exact command and its full output,
- the pass condition it failed to meet.
Apply kongming's guidance, then re-run the Verify step.
If `kongming` cannot be spawned in this environment, STOP and report the same
failure evidence to the user. Never continue by self-reasoning.
