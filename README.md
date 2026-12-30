# Cô Mỹ Dạy Tiếng Anh (teacher-os)

> **Tên thương hiệu hiển thị:** Cô Mỹ Dạy Tiếng Anh (trước đây là Teacher OS). Định danh kỹ thuật, tên repo và packages giữ nguyên `@teacher-os/*`.

This project was created with [Better-T-Stack](https://github.com/AmanVarshney01/create-better-t-stack), a modern TypeScript stack that combines React, TanStack Router, Hono, and more.

## Features

- **TypeScript** - For type safety and improved developer experience
- **TanStack Router** - File-based routing with full type safety
- **TailwindCSS** - Utility-first CSS for rapid UI development
- **Shared UI package** - shadcn/ui primitives live in `packages/ui`
- **Hono** - Lightweight, performant server framework
- **workers** - Runtime environment
- **Drizzle** - TypeScript-first ORM
- **Cloudflare D1** - Database engine
- **Authentication** - Better-Auth
- **Biome** - Linting and formatting
- **Turborepo** - Optimized monorepo build system

## Documentation

Project context, architecture, and development conventions live in the [documentation index](docs/index.md).

## Getting Started

First, install the dependencies:

```bash
pnpm install
```

## Database Setup

This project uses Cloudflare D1 (SQLite) with Drizzle ORM.

Runtime database access uses the Cloudflare `DB` binding from `packages/infra/alchemy.run.ts`. If a local `DATABASE_URL` is present, it is only for database tooling.

Alchemy provisions the D1 database and applies migrations during `deploy`.

1. Generate migration files:

```bash
pnpm run db:generate
```

Then, run the development server:

```bash
pnpm run dev
```

Open [http://localhost:8001](http://localhost:8001) in your browser to see the unified LMS application (proxies `/teacher`, `/student`, and `/platform` in dev; or run sub-portals standalone). The center owner's portal at `/admin` is the same app as `/teacher`; start it with `VITE_PORTAL=center pnpm --filter web exec vite --port 8006 --strictPort`.
The API is running at [http://localhost:8000](http://localhost:8000).
The static marketing landing page runs at [http://localhost:8002](http://localhost:8002) (`pnpm run dev:landing`).
The student portal runs standalone at [http://localhost:8003](http://localhost:8003) (`pnpm run dev:student`). Initial setup: `cp apps/student/.env.example apps/student/.env`.
Học viên tự đăng ký tại cổng LMS (`/login` — email + mật khẩu kèm xác thực email, hoặc đăng nhập Google); hồ sơ `student` được tự động provision ở lần đăng nhập portal đầu tiên, sau đó học viên nhận và chấp nhận lời mời vào lớp từ thông báo portal.
## Authentication

Sign-in uses Better-Auth with Google OAuth as the primary method (email/password is also enabled).

### Google OAuth setup

1. Open [Google Cloud Console → Credentials](https://console.cloud.google.com/apis/credentials) and create an **OAuth client ID** (type: Web application).
2. Add the authorized redirect URI `<BETTER_AUTH_URL>/api/auth/callback/google`:
   - Local dev: `http://localhost:8000/api/auth/callback/google`
   - Production (`APP_DOMAIN=<domain>`): `https://api.<domain>/api/auth/callback/google`
3. Set `GOOGLE_CLIENT_ID` and `GOOGLE_CLIENT_SECRET` in `apps/server/.env`, then restart `pnpm run dev` (or redeploy).

The web origin must be listed in `CORS_ORIGIN` (server `trustedOrigins`) so the OAuth callback can redirect back to the app. With `APP_DOMAIN` set, `CORS_ORIGIN` defaults to `https://lms.<domain>`.

### Zoom (Server-to-Server OAuth)

Buổi học online có ngày cụ thể tự có Zoom meeting và cloud recording (tài khoản Zoom Pro, một host).

- Biến: `ZOOM_ACCOUNT_ID`, `ZOOM_CLIENT_ID`, `ZOOM_CLIENT_SECRET` (GitHub secrets) và `ZOOM_HOST_USER` (GitHub variable, mặc định `"me"`). Thiếu một trong ba biến đầu thì tính năng Zoom tắt êm: nút tạo trả `ZOOM_NOT_CONFIGURED`, cron bỏ qua. `ZOOM_HOST_USER` chấp nhận `"me"`, **email tài khoản Zoom Pro** hoặc **Zoom User ID** — **tuyệt đối không đặt tên hiển thị** (vd `"Ms My"`) vì sẽ lỗi `404 User does not exist` (`1001`). `packages/infra/alchemy.run.ts` (`resolveZoomHostUser`) sẽ chặn fail-loud ngay lúc deploy và runtime trả `ZOOM_INVALID_CONFIG` nếu cấu hình sai định dạng.
- Scopes cần bật trên app Server-to-Server OAuth: tạo, sửa, xoá, đọc meeting (`meeting:write:meeting:admin`, `meeting:update:meeting:admin`, `meeting:delete:meeting:admin`, `meeting:read:meeting:admin`) và đọc danh sách cloud recording (`cloud_recording:read:list_recording_files:admin`); đối chiếu tên granular scope trên Marketplace khi tạo app.
- Scope đưa cloud recording vào Trash: code gọi `DELETE /meetings/{meetingIdOrUuid}/recordings?action=trash` (`trashRecording` trong `apps/server/src/lib/zoom/zoom-client.ts`) với granular scope `cloud_recording:delete:meeting_recording:admin` (hoặc legacy `recording:write:admin`). Khi thiếu quyền (`HTTP 403`, `zoomCode 4711`, `zoomCode 104`), `zoomFetch` tự làm mới `tokenCache` tối đa 1 lần (với `4711` dùng token cache cũ quá cooldown 60s) và nếu vẫn lỗi thì dừng lịch cron tự động ngay sau lần thử đầu; lỗi tạm thời (`429`, `5xx`, mạng) dùng exponential backoff `1h -> 2h -> 4h -> 8h -> 16h -> 24h -> 24h` tối đa `8` lần trong `7 ngày` kể từ lúc upload (lỗi `429` ngắt vòng Trash của tick đó; dòng `pending` luôn ưu tiên trước `failed`). Giáo viên/quản trị vẫn bấm `Đồng bộ recording` (`POST /recording/sync`) để thử Trash thủ công sau khi cấp scope (#1004).
- Setting tài khoản Zoom: bật cloud recording; **tắt** "chỉ người đã đăng nhập mới xem được cloud recording" để học viên mở được share link kèm mật khẩu.
- Meeting được tạo với học viên vào trước giáo viên (không phòng chờ) và tự ghi hình cloud.
- Cron `*/10` (và nút `Đồng bộ recording`) chạy trên **Cloudflare Workers Paid** (`30s` CPU mặc định/lượt, `10.000` subrequests, `128 MB` RAM), lấy recording và copy 1 file MP4 chính lên bucket R2 private `recordings` (single-PUT zero-copy khi biết `Content-Length`, multipart `8 MiB/part` khi không rõ dung lượng, tự xoá sau 90 ngày).
  - **Giới hạn runtime & chống lặp vô hạn (#1016):** mỗi lời gọi REST/chuyển hướng Zoom có timeout `15s`; một lượt tải + đẩy R2 bị chặn trần `60s` (`AbortSignal` hủy cả single-PUT lẫn multipart và xóa object dở); một lượt cron giới hạn tối đa `2` buổi và ngân sách `90s` kèm ngưỡng headroom `60s` trước khi bắt đầu buổi thứ 2. Trước khi tải MP4, service claim lease `3 phút` (`recording_reup_lease_until`) kèm đếm lượt (`recording_reup_attempts`, tối đa `3` lần cron theo backoff `1h -> 3h` trước khi tự chốt fallback link Zoom nhẹ ở lần kế tiếp sau khi hết lease; nút bấm tay của giáo viên vẫn thử lại được khi hết lease). Dòng `pending` chưa có recording dùng backoff tăng dần `9m -> 30m -> 2h -> 6h` (cắt ở mốc 72 giờ).
  - **Buổi ghi nhiều đoạn (#1016):** khi `hasMultipleSegments === true`, hệ thống lưu đoạn chính lên R2, đặt `recording_partial = 1`, giữ nguyên `recordingUrl` + `recordingPassword` và **không** Trash bản gốc trên Zoom. Chỉ giáo viên thấy badge `Chỉ lưu đoạn chính`, cảnh báo và nút `Mở bản gốc trên Zoom` / `Bản gốc Zoom` kèm mật khẩu (kể cả khi do cron xử lý); học viên tiếp tục chỉ phát video R2 trong app và không nhận URL/mật khẩu Zoom khi R2 còn hạn.
  - **Hành vi nhiều instance & ghim Trash theo UUID (#1016):** `GET /meetings/{id}/recordings` và `DELETE /meetings/{id}/recordings?action=trash` theo numeric Meeting ID chỉ tác động lên **instance mới nhất**. Để tránh xóa nhầm phiên mới nếu phòng Zoom bị đóng rồi mở lại giữa lúc trì hoãn/retry Trash, hệ thống lưu `recording_zoom_meeting_uuid` trả về từ `GET .../recordings` và ghim `trashRecording` vào UUID đó (tự double-URL-encode khi UUID chứa `/`, single-encode khi không chứa `/`). Các instance cũ trước khi mở lại phòng (nếu có) không được `GET .../recordings` trả về nên sẽ không tự động bị kéo hay Trash.
- Khi video R2 còn hạn, gán link tay bị chặn (`409 RECORDING_LOCKED`), và xoá/huỷ/dời buổi, áp hoặc hoàn tác kỳ nghỉ, đổi ngày khai giảng có nguy cơ làm mất video cũng bị chặn `409 RECORDING_LOCKED` (#1015).
- Giới hạn đã biết: tối đa 100 lệnh tạo/sửa meeting mỗi ngày cho một host; dung lượng cloud recording của gói Pro có hạn, đầy thì recording báo lỗi và phải dọn trên Zoom; nếu phòng bị đóng rồi mở lại giữa buổi, chỉ recording của phiên cuối được lấy.
- Secret Zoom đặt theo environment (`production`), không đặt mức Repository: staging mà đọc cùng secret sẽ ăn quota 100 lệnh/ngày và giới hạn một meeting cùng lúc của license prod. Một license Pro chỉ mở được một meeting tại một thời điểm, nên hai lớp online trùng giờ thì lớp sau không vào được (chưa có cảnh báo trùng giờ).
- Dọn staging sau khi bỏ Google Meet (làm tay một lần, không có migration): thu hồi refresh token Google có scope Drive/Calendar đã cấp ở bản cũ (bảng `account`, hoặc thu hồi tại myaccount.google.com/permissions) và xoá các link `meet.google.com` còn trong `class_session.zoom` / `lesson.zoom`.

## UI Customization

React web apps in this stack share shadcn/ui primitives through `packages/ui`.

- Change design tokens and global styles in `packages/ui/src/styles/globals.css`
- Update shared primitives in `packages/ui/src/components/*`
- Adjust shadcn aliases or style config in `packages/ui/components.json` and `apps/web/components.json`

### Add more shared components

Run this from the project root to add more primitives to the shared UI package:

```bash
npx shadcn@latest add accordion dialog popover sheet table -c packages/ui
```

Import shared components like this:

```tsx
import { Button } from "@teacher-os/ui/components/button";
```

### Add app-specific blocks

If you want to add app-specific blocks instead of shared primitives, run the shadcn CLI from `apps/web`.

## Deployment

### CI pipelines

- Pull requests and pushes to `main` and `develop` run the shared 4-job parallel quality gates ([.github/workflows/ci.yml](.github/workflows/ci.yml) calling [.github/workflows/quality.yml](.github/workflows/quality.yml), skipping commits that touch only `plans/**/*.md` or `plans/reports/**/*.html`, and skipping the `pull_request` run for PRs from `develop` because the `push` run on the same commit already covers them); pull requests to `main` run the 6-shard Playwright E2E suite ([.github/workflows/e2e.yml](.github/workflows/e2e.yml)), and every prod deploy ([.github/workflows/deploy.yml](.github/workflows/deploy.yml)) reuses `e2e.yml` alongside uncached `quality.yml` (`turbo-cache: false`) and ships only when both pass. Their required shape is asserted by `pnpm run test:ci-workflow`.
- Staging (QA environment, `https://lms.staging.teacheros.io.vn`, with legacy 301 aliases `app/student/admin.staging.teacheros.io.vn`) deploys on every push to the `develop` branch (merging a PR into `develop` deploys it); the old `staging` branch no longer triggers a deploy. [.github/workflows/deploy-staging.yml](.github/workflows/deploy-staging.yml) also stays runnable as a manual `workflow_dispatch` run — it runs the same reusable `quality.yml` gates uncached, deploys Alchemy stage `staging` with credentials from the GitHub `staging` environment, then polls `/readyz` and runs an auth sign-up round-trip smoke, service-worker stub checks, and LMS & legacy 301 redirect checks.
- Merging `develop` into `main` ships production automatically: [.github/workflows/deploy.yml](.github/workflows/deploy.yml) runs the reusable `quality.yml` gates uncached and the reusable `e2e.yml` workflow, deploys Alchemy stage `prod` with credentials from the GitHub `production` environment, then polls `/readyz` until the API reports ready.

### Alchemy

- Target: web on Cloudflare + server on Cloudflare
- Configure provider login: `cd packages/infra && pnpm exec alchemy login --configure`
- Preferred local/CI method: Cloudflare **API Token via env** (`CLOUDFLARE_API_TOKEN` + `CLOUDFLARE_ACCOUNT_ID`). After `alchemy login --configure`, pick **Environment Variables**.
- Dev: pnpm run dev
- Deploy: pnpm run deploy
- Destroy: pnpm run destroy

`alchemy login --configure` stores the selected Cloudflare, Neon, PlanetScale, and/or Prisma provider profiles under `~/.alchemy`; secrets for the env method stay in the process environment (or a gitignored `packages/infra/.env`), not in the profile.

Deploys are staged and default to a personal `dev_<username>` stage. Stages isolate state and physical resources — staging and production never share a D1 database:

```bash
cd packages/infra
env APP_DOMAIN=staging.teacheros.io.vn pnpm alchemy deploy --stage staging   # QC staging: lms/api.staging.teacheros.io.vn
pnpm alchemy deploy --stage prod      # production
```

### Production topology

Pass `APP_DOMAIN` (bare lowercase domain) inline on the deploy command — `env "APP_DOMAIN=<domain>" pnpm alchemy deploy --stage prod` from `packages/infra` — to serve the unified LMS at `lms.<domain>` (`/teacher`, `/admin`, `/student`, `/platform`, `/login`, `/pay/:token`, with legacy `app.<domain>`, `student.<domain>`, and `admin.<domain>` attached as 301 redirect aliases) and the API at `api.<domain>`; CORS origin, Better Auth base URL, the Google redirect URI, cross-subdomain session cookies, and the auth cookie namespace prefix all derive from it (see `packages/infra/src/topology.ts` — staging, as a non-prod member of the prod cookie zone, gets the `teacheros-staging` namespace so prod's parent-domain cookie cannot shadow its sessions). Never persist `APP_DOMAIN` in `.env`: it would flip `pnpm dev` onto a domain topology. Without `APP_DOMAIN` (local dev), deploys keep their generated `workers.dev` URLs and `alchemy dev` defaults `CORS_ORIGIN` to `http://localhost:8001`. Staging uses the same derivation with `APP_DOMAIN=staging.teacheros.io.vn` (see the runbook's "Provision staging").

Release preflight, smoke tests, rollback, GO/NO-GO, and support procedure live in the [production release runbook](docs/production-release-runbook.md) — that is the entry point for every release and UAT.

## Git Hooks and Formatting

- Run checks: `pnpm run check`

## Project Structure

```
teacher-os/
├── apps/
│   ├── lms/         # Unified LMS gateway Worker (/login, /pay/:token, /teacher, /admin, /student, /platform + legacy 301s)
│   ├── web/         # Teacher frontend application (React + TanStack Router, mounted at /teacher and /admin)
│   ├── student/     # Student portal (React + TanStack Router, mounted at /student)
│   ├── admin/       # Admin console (React + TanStack Router, mounted at /platform)
│   ├── profile/     # Static teacher profile & placement-test site
│   ├── landing/     # Static marketing landing page
│   ├── server/      # Backend API (Hono)
│   └── e2e/         # Playwright end-to-end suite
├── packages/
│   ├── ui/          # Shared shadcn/ui components and styles
│   ├── auth/        # Authentication configuration & logic
│   ├── db/          # Database schema & migrations
│   ├── api/         # Shared Zod request schemas and wire DTOs
│   ├── infra/       # Alchemy stack that wires Cloudflare Workers + D1
│   ├── env/         # Server and web environment definitions
│   └── config/      # Shared configs (TypeScript baseline)
```

## Available Scripts

- `pnpm run dev`: Start all applications in development mode
- `pnpm run build`: Build all applications
- `pnpm run dev:lms`: Start only the unified LMS gateway
- `pnpm run dev:web`: Start only the web application
- `pnpm run dev:server`: Start only the server
- `pnpm run dev:student`: Start only the student portal
- `pnpm run dev:admin`: Start only the admin console
- `pnpm run dev:profile`: Start only the static teacher profile site
- `pnpm run dev:landing`: Start only the static marketing landing page
- `pnpm run check-types`: Check TypeScript types across all apps
- `pnpm run db:generate`: Generate database client/types
- `pnpm run check`: Run Biome formatting and linting (read-only; use `pnpm run check:fix` to auto-fix)
- `pnpm run test`: Run unit tests via Turborepo plus the CI-workflow and topology-drift contract tests in `scripts/`
- `pnpm --filter e2e e2e`: Run the Playwright E2E suite (boots the API on :8000 and LMS/portals against a fresh local D1)
