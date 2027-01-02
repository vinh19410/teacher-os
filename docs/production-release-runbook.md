# Production release and support runbook

Operator procedure for deploying, verifying, rolling back, and supporting
Cô Mỹ Dạy Tiếng Anh (Teacher OS) on Cloudflare Workers + D1. This runbook contains **no secret
values** — only secret names, owners, and rotation paths.

## Topology — single source of truth

The production topology is `APP_DOMAIN=msmy.io.vn`: `msmy.io.vn` (+ `www.`, teacher profile), `lms.<domain>` (unified LMS gateway serving `/login`, `/teacher`, `/admin`, `/student`, `/platform`, `/pay/:token`, with legacy 301 aliases `app.<domain>`, `student.<domain>`, `admin.<domain>`) + `api.<domain>` (API). Landing gets no custom domain on prod (the apex belongs to the profile). The former prod apex `teacheros.io.vn` now hosts staging only. It is
**encoded in runtime configuration, not in this document**: the deploy-time
variable `APP_DOMAIN` (bare lowercase domain) derives every URL below via
`packages/infra/src/topology.ts`, wired in `packages/infra/alchemy.run.ts`.
Changing topology means changing `APP_DOMAIN` in the operator's deploy
environment — never editing this runbook.

| Setting | Value (APP_DOMAIN set) | Where it comes from |
| --- | --- | --- |
| Landing origin | `https://<domain>` (+ `https://www.<domain>`) on staging; none on prod (workers.dev only) | Website.StaticSite `domain: { name: landingHost, aliases: landingAliases }`, skipped when `landingHost` is undefined |
| Profile origin | `https://msmy.io.vn` (+ `https://www.msmy.io.vn`) on prod (`APP_DOMAIN=msmy.io.vn`), `https://profile.<domain>` elsewhere | Website.StaticSite (`profile`) `domain: { name: profileHost, aliases: profileAliases }` from `packages/infra/src/topology.ts` (#536) |
| Unified LMS origin | `https://lms.<domain>` (`/login`, `/forgot-password`, `/reset-password`, `/verify-email`, `/pay/:token`, `/teacher/*`, `/admin/*`, `/student/*`, `/platform/*`) | Single Website.Vite (`lms`) `domain: { name: lmsHost, aliases: lmsAliases }` from `packages/infra/src/topology.ts` |
| Legacy 301 aliases | `app.<domain>` → `https://lms.<domain>/teacher/*` (`/pay/*` and unified auth routes keep path; `/sw.js` and `/registerSW.js` serve 200 JS self-heal stubs in place); `student.<domain>` → `https://lms.<domain>/student/*`; `admin.<domain>` → `https://lms.<domain>/platform/*` | `lmsAliases` attached to Website.Vite (`lms`) + `apps/lms/src/legacy-redirect.ts` |
| Portal URLs | Teacher: `https://lms.<domain>/teacher` · Center owner: `https://lms.<domain>/admin` · Student: `https://lms.<domain>/student` · Admin: `https://lms.<domain>/platform` | `teacherUrl`, `centerUrl`, `studentPortalUrl`, `adminUrl` in `packages/infra/src/topology.ts` |
| API origin | `https://api.<domain>` | Worker `domain: api.<APP_DOMAIN>` |
| `CORS_ORIGIN` (server binding) | `https://lms.<domain>` | default derived from `APP_DOMAIN`; an explicit value missing `lmsOrigin` fails the run |
| `STUDENT_ORIGINS` (server binding) | `https://lms.<domain>` | default derived from `APP_DOMAIN`; an explicit value missing `lmsOrigin` fails the run |
| `ADMIN_ORIGINS` (server binding) | `https://lms.<domain>` | default derived from `APP_DOMAIN` (`alchemy.run.ts`); an explicit value missing `lmsOrigin` fails the run |
| `ADMIN_EMAILS` (server binding) | comma-separated allowlist, **no default — empty means nobody is admin** | operator-set binding (`vars.ADMIN_EMAILS` on GitHub Environments `staging` and `production`); matched lowercase by `requireAdmin` on every request and by sign-up role classification |
| `TEACHER_EMAILS` (server binding) | comma-separated allowlist, **required on production** (deploy fails if empty); set on staging & prod GitHub Environments to grant `teacher` role on unified LMS sign-up via Google OAuth (password sign-up is blocked with `ROLE_SIGNUP_FORBIDDEN`) and pass `bootstrapMiddleware` (`ACCOUNT_TEACHER_NOT_ALLOWED`) | operator-set binding (`vars.TEACHER_EMAILS` on GitHub Environments `staging` and `production`); matched lowercase on every request (#513) |
| `BETTER_AUTH_URL` (server binding) | `https://api.<domain>` | derived from `APP_DOMAIN`; worker URL otherwise |
| Better Auth base URL | `https://api.<domain>/api/auth` | `authBaseURL()` in `packages/auth/src/topology.ts` (mount path `/api/auth`) |
| Google redirect URI | `https://api.<domain>/api/auth/callback/google` | derived from the Better Auth base URL |
| Session cookies | cross-subdomain, `Domain=.<domain>`, `SameSite=None; Secure; HttpOnly` | `COOKIE_DOMAIN` binding → `crossSubDomainCookieDomain()` in `packages/auth/src/topology.ts` |
| Auth cookie namespace | default `better-auth` on prod; `teacheros-staging` on any other member of the prod (`msmy.io.vn`) or former prod (`teacheros.io.vn`) cookie zone (staging) | `BETTER_AUTH_COOKIE_PREFIX` binding → `resolveDomainTopology().authCookiePrefix` in `packages/infra/src/topology.ts`, validated by `authCookiePrefix()` in `packages/auth/src/topology.ts` |
| `VITE_SERVER_URL` (lms + sub-portal builds) | `https://api.<domain>` | derived from `APP_DOMAIN`; server worker URL otherwise (passed through `LMS_REBUILD_PORTALS=1` to `web`, `student`, `admin` builds) |
| `STUDENT_PRACTICE_ENABLED` → `VITE_STUDENT_PRACTICE_ENABLED` (lms / student build) | `"true"` on staging (`deploy-staging.yml`); `"false"` default on prod (fail-closed on `PROD_APP_DOMAIN` via `resolveStudentPracticeEnabled`) | deploy-only infra env `STUDENT_PRACTICE_ENABLED` mapped inside `alchemy.run.ts` to `VITE_STUDENT_PRACTICE_ENABLED` on `Website.Vite("lms")` (validated in `assemble-dist.mjs` and `/student/` live smoke). When disabled on prod (#852, #1054): sidebar exposes top-level `"Từ vựng"` (`/practice/vocabulary`) while hiding `"Luyện tập"` and `"Lịch sử"`; `/practice` redirects to `/practice/vocabulary`; `/practice/$skill`, `/history`, and `/learn/quizzes/practice/$testId` throw `notFound()` (`NotFoundPage`) in `beforeLoad`. **Client-only boundary:** does not block `/api/student/practice/*` & `/api/student/history/*` APIs or `/learn/quizzes/attempt/$attemptId*` |
| `LEAD_API_URL` (profile build) | `https://api.<domain>` | derived from `APP_DOMAIN` (`topology.apiOrigin`); server worker URL otherwise (#536) |
| `STUDENT_PORTAL_URL` (profile build) | `https://lms.<domain>/student` | derived from `APP_DOMAIN` (`topology.studentPortalUrl`); `lmsWorker.url` otherwise, dev default `http://localhost:8001/student` |

Domain move to `msmy.io.vn` & unified `lms.<domain>`: the unified `lms` Worker replaces the 3 separate `web`/`student`/`admin` Workers, sets `assets.runWorkerFirst: true` (deploy mode) so Worker-level 301s, SW no-cache headers, and CSP/HSTS apply even on static shells like `/`, attaches `lms.<domain>` as primary domain, and keeps `app.<domain>`, `student.<domain>`, `admin.<domain>` as Worker aliases returning 301 redirects to `https://lms.<domain>` (so no Cloudflare Rulesets API permission is required). Because Alchemy creates/reconciles active resources (`lms`) before deleting orphaned resources (`web`, `student`, `admin`), CI runs the idempotent `node packages/infra/scripts/detach-legacy-worker-domains.ts --stage <staging|prod>` right before `pnpm alchemy deploy` (skipped on `dry_run`) to release `app./student./admin.` from any retired `web`/`student`/`admin` Worker before `lms` claims them (for manual CLI cutover, run the same command with `APP_DOMAIN`, `CLOUDFLARE_ACCOUNT_ID`, `CLOUDFLARE_API_TOKEN` before `pnpm alchemy deploy`; once cut over, it is a no-op). Before the first deploy on a zone: register `https://api.msmy.io.vn/api/auth/callback/google` in the Google OAuth console and add `msmy.io.vn` to the consent screen's Authorized domains; confirm the zone has no pre-existing manual DNS records for `lms`, `app`, `student`, `admin`, or `api` (they block custom-domain attach). Rollback means reverting the commit, never redeploying with `APP_DOMAIN=teacheros.io.vn`: on current code that domain is no longer prod, so it would switch cookies to the staging prefix and drop the prod-only guards. Existing `.msmy.io.vn` sessions carry over seamlessly to `https://lms.msmy.io.vn` because `COOKIE_DOMAIN` stays `.msmy.io.vn`.
With `APP_DOMAIN` unset (local dev only), the stack keeps its generated
`workers.dev` URLs and per-host cookies, and `alchemy dev` defaults
`CORS_ORIGIN`, `STUDENT_ORIGINS`, and `ADMIN_ORIGINS` to `http://localhost:8001` (unified LMS dev server). Staging resolves the same table with
`APP_DOMAIN=staging.teacheros.io.vn`: `lms.staging.teacheros.io.vn` (unified LMS + aliases `app/student/admin.staging.teacheros.io.vn`) +
`api.staging.teacheros.io.vn` (API), session cookies scoped to
`.staging.teacheros.io.vn` (see "Provision staging"). Derived-value
unit tests live in
`packages/infra/src/topology.test.ts` and `packages/auth/src/topology.test.ts`.

## Environments and stages

Alchemy stages isolate state and physical resource names; resources of
different stages never overlap.

| Stage | Purpose | APP_DOMAIN | Data |
| --- | --- | --- | --- |
| `dev_<user>` (default) | Local development | unset | disposable |
| `staging` | Migration/recovery rehearsal, pre-release checks, QC | `staging.teacheros.io.vn` | **rehearsal only** — never production data |
| `prod` | Pilot/production | set to the real domain | real pilot data |

**Never rehearse against the production or pilot D1 database.** The staging
database is the only rehearsal target (see "Provision staging").

Staging is the QC browser target: `https://staging.teacheros.io.vn` (landing), `https://profile.staging.teacheros.io.vn` (profile), `https://lms.staging.teacheros.io.vn` (unified LMS: `/login`, `/teacher`, `/student`, `/platform`, with 301 aliases `app/student/admin.staging.teacheros.io.vn`),
and `https://api.staging.teacheros.io.vn` (API). It lives in the same
Cloudflare zone but in its own Alchemy stage, with its own D1 database, its
own `BETTER_AUTH_SECRET` value, and cookies scoped to
`.staging.teacheros.io.vn`. Because staging is a subdomain of the former prod apex,
browsers may still send the old prod parent-domain session cookie
(`__Secure-better-auth.session_token`, `Domain=.teacheros.io.vn`) to the
staging API; staging therefore emits its session under the namespaced
`teacheros-staging` prefix (topology table above), so the foreign prod-zone
cookie can never shadow a staging session (issue #125). Nothing on staging
can read or write production.

## Secret inventory

No values, tokens, or database IDs are stored in this repo or in GitHub.
Each secret lives only in the operator's local environment
(`packages/infra/.env`, gitignored) or the Cloudflare dashboards. dotenv
loads `packages/infra/.env` first — a value there wins over the same name in
`apps/web/.env` or `apps/server/.env`.

| Name | Owner | Where it lives | Rotation path |
| --- | --- | --- | --- |
| `CLOUDFLARE_ACCOUNT_ID` | Deploy operator | operator env | n/a (identifier, not a credential) |
| `CLOUDFLARE_API_TOKEN` | Deploy operator | operator env | Cloudflare dashboard → My Profile → API Tokens → roll, update `.env` |
| `BETTER_AUTH_SECRET` | Deploy operator | operator env → Worker binding | per-stage values (staging ≠ prod): generate, update that stage's `.env`, redeploy that stage; invalidates its sessions |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Google Cloud project owner | Google Cloud console → Credentials | console → rotate secret → update `.env` → redeploy. One OAuth client may serve both stages by registering each stage's callback URI (preflight 4) |
| `ZOOM_ACCOUNT_ID` / `ZOOM_CLIENT_ID` / `ZOOM_CLIENT_SECRET` | Zoom account owner (Pro) | GitHub **per-environment** secret (`production`; để trống ở `staging` trừ khi có app Zoom riêng — không đặt mức Repository vì staging sẽ dùng chung quota/license với prod) → Worker binding; optional variable `ZOOM_HOST_USER` (default `"me"`, or Zoom Pro account email / Zoom User ID — never a display name; fail-loud at deploy via `resolveZoomHostUser`) | Zoom Marketplace → Server-to-Server OAuth app → regenerate secret → `gh secret set` + `gh variable set ZOOM_HOST_USER` → redeploy; blank secrets = Zoom feature off (graceful). Setup, scopes and limits: README "Zoom (Server-to-Server OAuth)" |
| D1 database IDs | Deploy operator | Cloudflare dashboard / alchemy state | n/a (identifiers); never paste into issues |
| `SEPAY_WEBHOOK_SECRET` | Operator / SePay Webhook HMAC-SHA256 Secret Key (`my.sepay.vn`) | GitHub per-environment secret (`production` / `staging`) → Worker binding (#320) | Rotate secret in `my.sepay.vn` → Integrations → Webhooks (`HMAC_SHA256`), update GitHub Environment secret, redeploy; blank disables SePay (`503 SEPAY_DISABLED`) |
| `SEPAY_API_TOKEN` | Optional — SePay API v2 Bearer Token (`my.sepay.vn` → Company settings → API Access) | GitHub per-environment secret (`production` / `staging`) → Worker binding | Reissue token in `my.sepay.vn`, update GitHub Environment secret, redeploy; blank disables manual `/reconcile` (`503 SEPAY_RECONCILE_DISABLED`) while webhook keeps working |
| `SEPAY_API_BASE_URL` | Deploy operator | GitHub per-environment variable → Worker binding | Defaults to `https://userapi.sepay.vn/v2` (production); set `https://userapi-sandbox.sepay.vn/v2` when staging uses SePay Test mode |
| `GITHUB_WEBHOOK_SECRET` | Operator-generated (`openssl rand -hex 32`) | GitHub environment secret `GH_WEBHOOK_SECRET` → bước deploy CI → Worker binding `GITHUB_WEBHOOK_SECRET` (#421) | sinh mới → cập nhật secret trên trang webhook GitHub và GitHub environment → redeploy; trong lúc lệch, delivery trả 401 và có thể "Redeliver" từ UI. **Cảnh báo:** `withDefault("")` nghĩa là deploy prod/staging NGOÀI CI mà không export `GITHUB_WEBHOOK_SECRET` sẽ ghi đè secret đang chạy về rỗng ⇒ endpoint 503 — deploy tay phải export biến từ `.env` (hoặc chờ CI) |
| `DISCORD_WEBHOOK_URL` | Release operator (Discord Server channel webhook) | Optional GitHub repository secret or per-environment secret (`staging` / `production`) used ONLY by the post-smoke `Notify Discord release changelog` CI step (#686) | Discord Channel Settings → Integrations → Webhooks → Copy/Reset Webhook URL, then update via `gh secret set DISCORD_WEBHOOK_URL` (per env or repo). Never committed or logged; if unset or Discord is unreachable, deploy stays green with `::notice::` / `::warning::` |
| `CLOUDFLARE_EMAIL_FROM` / `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` | Deploy operator (Cloudflare Email Service) | Optional GitHub per-environment variables (`staging` / `production`) → Worker `EMAIL` (`send_email` binding) + env vars. Khi `CLOUDFLARE_EMAIL_FROM` rỗng và `MAILER_IMPL != "cloudflare"`, Alchemy không gắn binding `EMAIL` (fail-open) | Cloudflare Dashboard → Compute → Email Service → Email Sending (onboard domain), Email Routing → Destination Addresses (verify email giáo viên). **Lưu ý:** Staging giữ `MAILER_IMPL=log` + đặt 2 biến trên để chạy hybrid (email verified đi qua Cloudflare, smoke signup `@smoke.teacheros.internal` vẫn đi `log` mailer). Không đặt `MAILER_IMPL=cloudflare` trên prod khi đang ở Workers Free nếu vẫn cần gửi email tới học viên/phụ huynh chưa verify |

## Lead intake — form đăng ký msmy.io.vn (#506)

Form đăng ký học trên `msmy.io.vn` POST thẳng vào `POST /public/leads` của API
(route công khai, không đăng nhập; CORS + chống spam riêng trong
`apps/server/src/routes/public-leads.ts`). Cấu hình qua 2 binding:

| Binding | Bắt buộc | Giá trị |
| --- | --- | --- |
| `LEAD_ORG_ID` | Có (prod/staging khi bật luồng công khai) — bỏ trống ⇒ endpoint trả 503 `LEAD_INTAKE_DISABLED` / `PLACEMENT_DISABLED` (fail-closed, tắt intake bằng cách xoá binding) | `organization.id` fallback/mặc định cho intake công khai. Khi `TEACHER_EMAILS` khác rỗng và đã có thành viên `FINANCE_ROLES` (`teacher`, `owner`, `admin`), server (`resolveLeadTargetOrg` trong `apps/server/src/lib/resolve-lead-org.ts`) tự động định tuyến lượt ghi `/public/leads`, `/public/placement-test/submissions`, `speaking-media`, `results/:token` và `notifyNewLead` về organization đang hoạt động của giáo viên (ưu tiên thứ tự `TEACHER_EMAILS`, rồi `createdAt ASC, id ASC`), đồng thời fallback đọc đề/audio từ `LEAD_ORG_ID` nếu org giáo viên chưa phát hành bộ đề riêng (#742). Đặt `LEAD_ORG_ID` trên GitHub Environment: `gh variable set LEAD_ORG_ID --env staging --body "<org-id-staging>"` và `gh variable set LEAD_ORG_ID --env production --body "<org-id-co-my>"` (`deploy-staging.yml` và `deploy.yml` truyền `vars.LEAD_ORG_ID` sang Worker) |
| `LEAD_ORIGINS` | Có khi deploy không topology (workers.dev); topology tự mặc định theo `topology.profileOrigins`: `https://msmy.io.vn,https://www.msmy.io.vn` trên prod (`APP_DOMAIN=msmy.io.vn`), `https://profile.<domain>` trên staging/domain khác, và `http://localhost:8005` ở dev (qua `resolveLeadOrigins`, kể cả khi `vars.LEAD_ORIGINS` để trống) | Origin trang profile, phân tách dấu phẩy; sai/thiếu origin ⇒ POST bị 403 `LEAD_ORIGIN_FORBIDDEN`. **Lưu ý (#536):** không để biến `LEAD_ORIGINS` cũ trên GitHub Environment `staging` hoặc `production` làm mất origin mặc định của stage; khi cần thêm origin QA trên staging thì phải gộp cả `https://profile.staging.teacheros.io.vn` |

Vận hành:

- **Backup trước migration `lead` (0057):** `wrangler d1 export <db> --remote
  --output backup-<date>.sql` rồi mới apply migration (rule repo cho mọi
  migration D1 có bảng mới).
- **Chống spam:** honeypot + `elapsedMs` < 3s ⇒ 201 giả không ghi; tần suất
  theo IP (HMAC `BETTER_AUTH_SECRET`, ngưỡng 3 lead/10 phút); trần 100 lead
  mới/ngày/org; SĐT gửi lại trong 24 giờ cập nhật lead cũ. Ngưỡng là hằng số
  export trong `public-leads.ts` — chỉnh qua code, không phải env.
- **Thứ tự phát hành bộ đề kiểm tra đầu vào (`/placement-test` → `/kiem-tra-dau-vao/`, #515):**
  1. Đảm bảo biến `LEAD_ORG_ID` (UUID `organization.id` của cô Mỹ) được truyền khi deploy `server`, sau đó deploy `server` và `web` (migration `0058` tạo bảng `placement_test` và `placement_test_audio` chạy cùng deploy). **Tuyệt đối không deploy `apps/profile` trước bước 4**, nếu không học viên mở `/kiem-tra-dau-vao/` sẽ thấy trang bảo trì.
  2. Đăng nhập `https://lms.msmy.io.vn/teacher/placement-test`, xác nhận `LEAD_ORG_ID` khớp org của cô Mỹ (màn sửa không hiện cảnh báo lệch tổ chức).
  3. Cô Mỹ bấm **"Nhập đề gốc (30 câu, 5 audio)"**, nghe thử từng đoạn, chỉnh sửa câu hỏi / ngưỡng CEFR nếu cần, đối chiếu `plans/reports/placement-test-content-review.md`, rồi bấm **Phát hành**.
  4. Kiểm tra API công khai và HTTP `Range` trước khi deploy profile:
     - `curl -i https://api.msmy.io.vn/public/placement-test -H "Origin: https://msmy.io.vn"` trả `200` kèm `Access-Control-Allow-Origin: https://msmy.io.vn` và `Cache-Control: no-cache`.
     - `curl -i -H "Range: bytes=0-99" https://api.msmy.io.vn<src-của-clip-1>` trả `206 Partial Content` kèm `Content-Range: bytes 0-99/<size>`.
  5. Đưa `apps/profile` lên production qua `deploy.yml` (#536, #560): resource `Cloudflare.Website.StaticSite("profile")` trong `packages/infra/alchemy.run.ts` tự chạy `LEAD_API_URL=<apiOrigin> STUDENT_PORTAL_URL=<studentPortalUrl> pnpm build` (`STUDENT_PORTAL_URL=https://lms.<domain>/student`; thay `<meta name="lead-api">` ở cả `dist/index.html` lẫn `dist/kiem-tra-dau-vao/index.html`, và thay `href` của `#studentPortalLink` trên `dist/index.html`) rồi gắn custom domain `msmy.io.vn` + alias `www.msmy.io.vn`, sau đó bước `Smoke check profile` kiểm chứng tự động. **Cảnh báo thứ tự 2 đợt:** nếu cần promote riêng `server` lên `main` ở đợt 1 (trước khi cô Mỹ phát hành bộ đề ở bước 3–4 và trước khi dọn bản ghi DNS A/AAAA/CNAME cũ trên zone `msmy.io.vn`), phải promote từ SHA `7d331c05b305fbe7fd16b98fb0942e5ab93a68cb` (trước commit merge `#536`); chỉ promote `develop` HEAD chứa `profileWorker` ở đợt 2.
  6. Smoke test trên Safari iOS (`https://msmy.io.vn/kiem-tra-dau-vao/`): bấm bắt đầu, điền form thông tin cá nhân (tạo lead `source = placement-test`), nghe thử audio, hoàn thành bài test và xác nhận dòng lead trên `/leads` đã được cập nhật `placement` kèm điểm CEFR (#534).
- **Tùy chọn — WAF rate limiting** trên zone msmy.io.vn cho path
  `/public/leads` khi có spam thật (lớp 3 của plan; Turnstile chỉ bật khi cần).
- Email báo lead mới gửi mọi thành viên org qua mailer chung (D13); mailer
  lỗi không ảnh hưởng response — check log `[leads]` khi nghi ngờ.

## Deploy preflight (all releases)

1. **Operator authority** — the named release operator (recorded per release
   below) is the only person who may deploy or restore. If you are not that
   operator, stop.
2. **Cloudflare auth** — from `packages/infra`: `pnpm alchemy profile show`
   prints the active provider profile (or use a valid `CLOUDFLARE_API_TOKEN`
   in `.env`). NO-GO if unauthenticated.
3. **Zone readiness** — the prod DNS zone `msmy.io.vn` (`lms` + legacy 301 aliases `app/student/admin`, `api`, and `profile`) and the staging zone `teacheros.io.vn` exist in the same Cloudflare
   account (`CLOUDFLARE_ACCOUNT_ID`) and `CLOUDFLARE_API_TOKEN` has zone + Workers custom-domain permissions on both zones (Alchemy infers the zone from `api.<domain>` / `lms.<domain>` / `msmy.io.vn` and
   provisions DNS records and certificates; a zone hosted elsewhere or outside token scope is a
   NO-GO until moved or token-scoped).
4. **Google OAuth console** — redirect URIs registered for the exact
   production topology: `https://api.<domain>/api/auth/callback/google`,
   plus the staging callback
   `https://api.staging.teacheros.io.vn/api/auth/callback/google`
   (sign-in on staging fails without it; the `/readyz` smoke works
   regardless).
5. **Secrets present** — every name in the inventory has a value in the
   operator env; no secret has ever been committed (search the repo if
   unsure).
6. **Staging exists** — the staging stage has been provisioned (below) and
   the pending D1 migration was rehearsed per the Phase 6 gate: a restaged
   staging ledger showing the repaired migration, or the recorded
   throwaway-D1 proof (a live staging D1 alone is not the acceptance).
7. **Green local gates** — on the release commit: `pnpm test`,
   `pnpm check-types`, `pnpm exec biome check .`, `pnpm build`.

## Provision staging (one time, and after schema drift)

The staging stage owns its own isolated D1 database — required before any
migration/recovery rehearsal — and serves QC on its own subdomain:
`https://lms.staging.teacheros.io.vn` (unified LMS + 301 aliases `app/student/admin.staging.teacheros.io.vn`) +
`https://api.staging.teacheros.io.vn` (API). After first provisioning (or
destroy/recreate), the automated staging deploy (see "Automated staging
deploy (CI/CD)" below) keeps the stage current on every push to the
`develop` branch;
run this procedure manually only for first provisioning or
destroy/recreate.

```bash
cd packages/infra
cp .env.example .env         # fill non-secret values; secrets per inventory
# Staging holds its own BETTER_AUTH_SECRET value, distinct from prod (cookie
# isolation defense in depth). APP_DOMAIN is passed inline, never persisted;
# a stray CORS_ORIGIN fails the run instead of shadowing the derived
# https://lms.staging.teacheros.io.vn origin.
# A workers.dev-era staging stage must be destroyed first (rehearsal-only
# data; the recreation also completes the pending 0006 empty-upgrade restage
# below).
pnpm alchemy destroy --stage staging    # skip if staging does not exist yet
env APP_DOMAIN=staging.teacheros.io.vn STUDENT_PRACTICE_ENABLED=true pnpm alchemy deploy --stage staging
```

The deploy registers `lms.staging.teacheros.io.vn` (plus aliases `app/student/admin.staging.teacheros.io.vn`) and
`api.staging.teacheros.io.vn` as Workers custom domains on the existing
`teacheros.io.vn` zone — DNS records and certificates are provisioned by
Alchemy; never hand-edit them (first cert issuance can take a few minutes).
First sign-in additionally requires the staging callback URI in the Google
console (preflight 4). Verify with
`curl -sS -i https://api.staging.teacheros.io.vn/readyz` → `200 {"ok":true}`.

Record the staging D1 name/ID in the release evidence (ID itself stays out of
GitHub — record only "staging D1 exists, rehearsal OK"). Destroy with
`pnpm alchemy destroy --stage staging` — this never touches `prod`.

## Automated production deploy (CI/CD)

`.github/workflows/deploy.yml` deploys stage `prod` automatically on every
push to `main` (i.e. merging `develop` into `main` is the release trigger).
The workflow reproduces this runbook's gates in order: the reusable 4-job quality workflow (`.github/workflows/quality.yml`, run with `turbo-cache: false`)
must pass, then `APP_DOMAIN=<domain> pnpm alchemy deploy --stage prod` (secrets
come from GitHub repo secrets mirroring the inventory above — same names, no
values in Git), then a `/readyz` smoke that must return `200 {"ok":true}`
within ~10 minutes or the run is marked failed. The full Playwright E2E suite
(`.github/workflows/e2e.yml`, 6 shards with `--fully-parallel`) runs on pull
requests to `main` so a red suite is caught on the PR before merge, and
`deploy.yml` calls the same reusable workflow (`deploy` needs both `quality` and
`e2e`) before shipping production. Pull requests targeting `develop` run the
lightweight 1-runner smoke E2E gate (`.github/workflows/e2e-smoke.yml` calling
`pnpm --filter e2e run e2e:smoke`, 7 core specs / 19 tests, `timeout-minutes: 12`,
no `push` trigger) so auth, role-redirect, service-worker, student-provisioning,
and vocab SRS regressions are caught before merge without slowing down
`deploy-staging.yml` on push.
Deploys are serialized
(`cancel-in-progress: false`) so forward-only D1 migrations never race.
After every smoke check passes (and not in `dry_run`), `Notify Discord release changelog` runs `node scripts/notify-discord-changelog.mjs --stage prod` using `DISCORD_WEBHOOK_URL` to post an `Official Release` embed to Discord (non-blocking if unset or Discord fails).

Scope of automation: code + bindings + migrations only. The operator gates
this file cannot decide remain manual per the preflight above — rehearsing a
pending migration on staging before it reaches prod, and the Chrome/Safari
browser smoke after a deploy (the prod workflow's curl smoke proves
readiness, not auth). Manual override/rollback stays available via
`workflow_dispatch` and
the "Rollback code" procedure; rotating any secret means updating both the
operator `.env` and the GitHub repo secret of the same name.

## Automated staging deploy (CI/CD)

`.github/workflows/deploy-staging.yml` is the sibling workflow for stage
`staging`. Staging deploys on every push to `develop` (merging a PR into
`develop` counts), so QA checks the latest develop at
`https://lms.staging.teacheros.io.vn` (with automatic 301 redirects from `app/student/admin.staging.teacheros.io.vn`) with no promote step. The old `staging`
branch no longer triggers a deploy. The GitHub environment `staging` must
allow deployments from the `develop` branch. Manual `workflow_dispatch`
remains for migration rehearsal.
Either way the workflow runs the
same reusable `quality.yml` gates (`turbo-cache: false`) as CI, then
`APP_DOMAIN=staging.teacheros.io.vn STUDENT_PRACTICE_ENABLED=true pnpm alchemy deploy --stage staging --yes`
with credentials from the GitHub `staging` environment (same secret names as
production), serialized like prod (`cancel-in-progress: false`) so
forward-only migrations never race. Its post-deploy smoke is broader than
prod's because staging is the QC target: `/readyz` polling, an auth
round-trip (throwaway unified-LMS sign-up via `Origin: https://lms.staging.teacheros.io.vn` → `get-session` with a cookie jar
poisoned by a prod-shaped parent-domain session cookie — the exact shape that
broke QC sign-in before issue #125; unknown emails auto-classify as `student` even when `TEACHER_EMAILS` is set), a check that the removed PWA service
worker's stubs (`/sw.js`, `/registerSW.js`) are served as JavaScript with
network-first cache headers on both `lms.` and legacy `app.`, and `Smoke check LMS & legacy 301 redirects` verifying `200 text/html` on `/login` plus `301` redirects from `app.` (`/classes` → `/teacher/classes`, `/pay/smoke-token` → `/pay/smoke-token`), `student.` (`/schedule` → `/student/schedule`), and `admin.` (`/library/tests` → `/platform/library/tests`), the `302` from `/admin/*` to `/platform/*`, as well as verifying the live `/student/` JS bundle embeds `VITE_STUDENT_PRACTICE_ENABLED` = `"true"` (while `deploy.yml` runs the mirror negative check ensuring prod `/student/` never leaks it). Throwaway smoke accounts are accepted junk rows
in the staging D1; prod deliberately gets no signup smoke. The manual
"Provision staging" procedure below remains the path for first provisioning
or destroy/recreate.
After every staging smoke check passes (and not in `dry_run`), `Notify Discord release changelog` runs `node scripts/notify-discord-changelog.mjs --stage staging` using `DISCORD_WEBHOOK_URL` to post a `Beta Release` embed to Discord (non-blocking if unset or Discord fails).

To preview a staging deploy without applying it, run `Deploy Staging` manually from
`develop` with `dry_run` enabled: it prints the Alchemy plan and skips seed and
smoke steps. Check that the plan does not replace or delete the D1 database, R2
buckets or custom domains before deploying.

To prove that a failed migration leaves the Workers alone, run `Deploy Staging`
manually from `develop` with `rehearse_failed_migration` enabled, for example after
upgrading Alchemy. The workflow removes the oldest migration file from its own
checkout, so Alchemy stops with `RewrittenMigrationHistoryError` before it runs any
migration SQL. The run always ends red; the rehearsal passed when the step
`Verify failed-migration rehearsal` is green. Then run `Deploy Staging` once more
without the option, which must be green. Start a rehearsal only when no staging
deploy is queued, because a new run replaces the one that is waiting. Combined with
`dry_run`, it only prints the plan. Production does not have this option.

Similarly, to preview a production deploy without applying it, run `Deploy Production` (`deploy.yml`)
manually via `workflow_dispatch` with `dry_run` enabled: it gates on uncached quality and reusable E2E, prints the
Alchemy plan, and skips smoke checks.

Alchemy state lives in the account-level `alchemy-state-store` Worker, which
every project on this Cloudflare account shares. A project on a different
Alchemy version can change the store's schema version and fail this project's
deploy with `expected vN, observed vM`. Never answer that error by rerunning a
deploy on an older Alchemy version: with `--yes`, it tries to redeploy the shared
store to its own version.

Alchemy refuses a directory containing `meta/_journal.json`, so
`packages/infra/src/flat-migrations.ts` copies only the `.sql` files into
`packages/infra/.alchemy/d1-migrations` on each run. Do not run `drizzle-kit up`:
it renames every migration, which no longer matches the recorded history.

An existing stage keeps using the `d1_migrations` table recorded in its Alchemy
state; `__alchemy_migrations` is only the default for a new stage. The first
deploy on `2.0.0-beta.85` rebuilds `d1_migrations` with a `hash` column, checks
every recorded name against the local files, and stops on a mismatch without
applying migrations. The plan shows `database: update` for this deploy, which is
expected. Older Alchemy versions cannot write to the rebuilt table, so roll back
by reverting code while staying on `beta.85` or later. Note the UTC time before
that first deploy of each stage, so D1 Time Travel can restore to it if the
rebuild fails partway. If it does, the rows remain in
`d1_migrations_alchemy_upgrade`.

### State store separation procedure (`teacher-os-state`)

To insulate `teacher-os` from other projects on the same Cloudflare account, state is being migrated
from `alchemy-state-store` to dedicated worker `teacher-os-state`:

1. **Tools:** `.github/workflows/state-migrate.yml` and `packages/infra/scripts/state-copy.ts`.
2. **Safety Rule:** Do NOT change `workerName` in `packages/infra/alchemy.run.ts` until:
   - New store `teacher-os-state` is bootstrapped via `state-migrate.yml` (mode: `bootstrap`).
   - State is copied for both `staging` and `prod` via `state-migrate.yml` (mode: `copy`).
   - Parity verification confirms 100% SHA-256 match for both stages (`state-migrate.yml` mode: `verify`).
   - A parity check gate is included in deploy workflows.
   - Dry-run on both staging and production shows 0 create, 0 replace, 0 delete.

## Deploy (production)

```bash
cd packages/infra
# Secrets per inventory stay in .env. APP_DOMAIN and CORS_ORIGIN are never
# persisted: APP_DOMAIN is passed inline (read -rs keeps the hostname out of
# shell history) and the derived https://lms.<domain> CORS origin wins.
printf "APP_DOMAIN (bare domain, not echoed): " && read -rs APP_DOMAIN && echo
env "APP_DOMAIN=$APP_DOMAIN" pnpm alchemy deploy --stage prod
```

Alchemy applies D1 migrations as part of the deploy, before it uploads any Worker
(`migrationsApplied` in `packages/infra/alchemy.run.ts`). Migrations are
**forward-only**: never edit, reorder, or delete an applied migration file;
a bad migration is repaired by a new forward migration, rehearsed on staging
first.

## Post-deploy smoke (Chrome and Safari)

Readiness first (no browser needed):

```bash
curl -sS -i https://api.<domain>/readyz                  # production
curl -sS -i https://api.staging.teacheros.io.vn/readyz   # staging (QC)
```

- GO: `200` with body `{"ok":true}` and `cache-control: no-store` — the Worker
  can run a schema-dependent D1 catalog query (every required table present).
- NO-GO: `503` with body `{"ok":false}` — D1 binding or schema trouble (e.g. a
  migration did not apply). Check Worker logs and migration state before any
  browser smoke. The body is the same generic JSON for every failure mode and
  never exposes internals; diagnose from Worker logs, not from the response.

`GET /` stays plain liveness ("is the Worker up"); `/readyz` proves "Worker +
D1 schema usable". Record the sanitized curl output (status + body) as release
evidence; whether the real domain appears in that evidence is an operator
decision under the no-secret rule above.

Then run in a private/incognito window, once in Chrome and once in Safari,
from the production `https://lms.<domain>/login`:

1. Sign in with the dedicated Google UAT account → lands back on the app
   (callback consumed at `/api/auth/callback/google`).
2. Session survives a hard reload and a sign-out/sign-in round trip.
3. A request with a wrong `Origin` is rejected (`403`/CORS failure), and
   direct navigation to a wrong origin does not leak the workspace.

Any browser-only auth failure is a **NO-GO**: reconcile domain/CORS/cookie
configuration and rerun the smoke. Never weaken CORS or cookie attributes to
make the smoke pass.

## Rollback code

Code rollback = redeploy the last known-good **app code** together with the
**newest** migrations folder. Data is **not** rolled back by editing migrations.

Alchemy compares the applied history with the local files and stops with
`RewrittenMigrationHistoryError` when an applied file is missing. A plain
`git revert` of a release that added a migration, or a checkout of the previous
commit, therefore ends in a failed deploy.

**What a failed deploy leaves behind** depends on whether the migrations failed.
Search the deploy log for `[database] fail`:

- Found: no Worker changed. All four wait for the migrations, so they still run the
  previous version. The Workers and builds that were waiting also print `fail` with
  the same error; those lines add nothing. Migrations that were applied before the
  failing one stay applied. Fix the migration and deploy again; that deploy uploads
  all four Workers, even those whose code did not change.
- Not found, or the deploy step timed out: this deploy is **not** a no-op. The
  migrations may be applied, and because the Workers are uploaded in parallel with
  each other, some may run the new code while others run the old one. Read the
  `updated` lines and deploy a corrected commit right away. If a Worker fails with an
  error about `D1_MIGRATIONS`, revert the commit that added `migrationsApplied`, keep
  the newest migrations folder, and deploy again.

In both cases the workflow checks `/readyz` and stays red, and skips the auth and
LMS smoke checks. A green `/readyz` only shows that the running API matches the
database schema.

```bash
newest=$(git rev-parse origin/main)       # the release being rolled back
git revert --no-commit <bad commits>      # or restore the last good tree
git checkout "$newest" -- packages/db/src/migrations
git commit                                # then merge into main; deploy.yml deploys it
```

Check before merging that `git diff "$newest" -- packages/db/src/migrations` is
empty.

`/readyz` accepts a database that a newer build already extended (extra tables
or extra columns), and still answers 503 when any table this build needs is
missing or short of a column. Builds released before that change compare an
exact column total, so they answer 503 after any later `ADD COLUMN`: do not
redeploy past the tag `rollback-floor-readyz`.

Prefer `git revert` of the one bad release over redeploying an old commit:
redeploying also removes every unrelated feature shipped after that commit.

**Console address (`/platform`).** Builds released before the move serve the
console at `/admin` and do not know `/platform`. After going back to one of
them, `/admin` works at once, because the new build sends its redirects to
`/platform` with `Cache-Control: no-store` and browsers keep no copy. Links and
open tabs under `/platform` show the LMS "not found" page: open `/admin` (or
`/login`) instead. Going forward again needs no action.

**Center owner's portal (`/admin`).** It is a second build of `apps/web` and is
switched per center in the database, so going back needs no deploy: open the
center in `/platform/centers` and choose "Tắt khu chủ trung tâm". Owners return
to `/teacher` at their next page load with the same rights and data; from a page
that exists only in the portal (`/people`, `/feedback`) they land on the start
page with a short explanation, and class staffing and surveys wait there until
the portal is switched on again. Going back
to a build without this portal needs no change either: `/admin` leads teachers
to `/teacher` there, and the switch has no effect.

**Teacher interface (`/platform/teacher-ui`).** The simple interface is switched
per account in the database, so going back needs no deploy: switch the teacher
to "Đầy đủ", or use "Tắt giao diện gọn cho tất cả", then have them reload. An
open page keeps its interface until it is reloaded. The switch never changes
permissions or data. Class teachers (`membership.role = class_teacher`) always
use the simple interface; the switch does not apply to them.

**Centers and invited staff.** Builds released before staff invitations do not
know centers, invitations or suspensions. Before going back to one of them:

1. In `/platform`, suspend every `owner` and `class_teacher` who joined through
   an invitation. The last owner of a center needs the extra confirmation.
2. Wait more than 300 seconds, the lifetime of the cached session context.
   Suspension is not instant: until that context expires, a browser that was
   already open can still read **and write** in the center, an owner included.
   MCP tokens stop at once and new ones cannot be created.
3. Deploy the older build.

While suspended, a person sees an empty organization on the older build and a
"suspended" notice on the current one. After going forward again, restore each
person: they get back exactly the same membership. Their sessions, MCP tokens
and pending invitations stay revoked. The older build also ignores the default
intake center and routes website leads by `TEACHER_EMAILS` again, so keep that
variable unchanged.

**Teachers merged into a center.** Builds released before the merge tool cannot
take a merge back and ignore the write lock. Take back every merge with the
current release first ("Merging a teacher into a center" below).
`deploy.yml` and `deploy-staging.yml` run
[check-open-org-merges.mjs](../scripts/check-open-org-merges.mjs) and refuse such a build while a merge or a lock is open. The check lives in the
commit being deployed, so keep it when going back:

```bash
git checkout "$newest" -- .github/workflows/deploy.yml scripts/check-open-org-merges.mjs
```

Do this before the `git commit` above. If the older tree needs its own version of
`deploy.yml`, keep that one and add only the check step. A `workflow_dispatch`
run on an old commit uses the old workflow **without** the check: look at the
merge list yourself first. A merge or take-back that was released without its
check also counts as open.

The check only sees a deploy that runs this version of the workflows. It does not
see a run of an older workflow file, a rollback or an upload in the Cloudflare
dashboard, or `wrangler deploy` and `wrangler rollback` from a machine. For each
of those, open the merge list first and go on only when no merge is in the center
and nobody is locked.

If a migration must be undone, that is a **restore**, not a rollback: stop,
rehearse the restore path on staging first (Phase 2 drill), and only the
restore authority below may execute it against production.

## Merging a teacher into a center

A super admin works on the screen `/platform/centers/merge`: preview, merge, wait,
check, and the same to take back. It shows only the steps that work now. If the
screen fails, call the routes of [org-merge-api.md](org-merge-api.md) from the
browser console of `/platform` with the `call` helper below; both use the same
state, so either can continue what the other started. IDs go in the body only; do
not copy answers that contain names, emails or IDs into an issue or a log.

**A preview can write.** `dry-run` first releases AI jobs of the teacher that died
halfway. When nothing blocks the merge, it also creates the credit wallet, the
course catalog and the default message templates of the center if they are
missing, saves the batch, and cancels an earlier unused batch of the same
teacher. It locks nobody and moves nothing.

### Before the first merge in production

1. Rehearse on staging (next section) with the release that will be used.
2. Set `MAX_TAKE_BACK_LOAD` in
   [blockers.ts](../apps/server/src/lib/org-merge/blockers.ts) from the times
   measured there. It limits the rows that move plus one eighth of the rows of the
   center, because taking back also looks through those; a merge whose take-back
   would not fit is refused in the preview. **The value is not final until the two
   measurements in step 8 of the rehearsal are done.** It is set for the slowest
   case measured locally, 0.27 ms per row, so that a batch stays under 10 seconds.
3. Take a D1 bookmark right before `apply`. Taking back uses the ledger; the
   bookmark is for the case where the ledger itself is not enough.
4. Tell the teacher: they can read but not write from `apply` until `finish`, at
   least 330 seconds. Students are not affected. A merge refuses to start while a
   student has an open attempt or has just submitted one.
5. The teacher's MCP tokens are revoked for good. Taking the merge back does not
   return them; the teacher creates new ones.
6. Tell the center what changes until `finish`. "Đã nhận" on an invoice is refused
   for the whole center, with a message that points to the button "Thu" on the
   page "Công nợ". That one keeps working, also for cash: it records a payment and
   does not stop `finish`. "Thu học phí" only shows the QR code. The teacher's
   classes must not be given to somebody else; the app does not prevent it, and it
   stops `finish`.
7. Choose the hour. Scheduled jobs do not read the write lock. Avoid 05:50 to
   06:20 Vietnam time, when the daily homework reminder runs, and Saturday, when
   the weekly reports go out. The jobs that run every ten minutes are short, and
   `finish` collects the rows they write late.

### Rehearsal on staging

Use test accounts only, never a copy of production data. Do the steps on the
screen; the browser's network panel shows how long each request took. The helper
is for step 1, which has no button, and for the fallback:

```js
const call = async (step, body) => {
	const started = performance.now();
	const res = await fetch(`https://api.<staging-domain>/api/admin/org-merge${step}`, {
		method: body ? "POST" : "GET",
		credentials: "include",
		headers: body ? { "Content-Type": "application/json" } : {},
		body: body && JSON.stringify(body),
	});
	return { ms: Math.round(performance.now() - started), status: res.status, ...(await res.json()) };
};
```

1. **Atomicity.** `await call("/batch-atomicity-probe", {})` must answer
   `atomic: true`. Anything else: stop, the tool must not be used.
2. **Data.** Prepare a teacher with about as many students, classes, submissions
   and files as the real one. Export the staging database and keep the file
   outside the repository.
3. **Merge.** `/dry-run`, then `/apply`. Write down `ms` and the row counts of the
   report. In the locked time check that the teacher gets "locked" when saving and
   that a student can still submit. Call `/finish` after `continueAt`.
4. **Continued use.** Sign in as the teacher, the center owner and a student.
   Teach for a while: attendance, a new assignment on an old and on a new
   exercise, a submission, a recording, a new student in an old class. Check that
   the teacher sees only their own classes and that their own exercises, study
   packs, syllabus templates and word sets are not in the common bank.
5. **Take back.** `/undo-check`, `/undo`, wait, `/finish`. Write down `ms`.
6. **Compare. Never skip this step:** `finish` does not look at the content of
   rows ("What `finish` checks" in [org-merge-api.md](org-merge-api.md)). Export
   again. Every row of the first export must be there with the
   same values, apart from what was changed on purpose in step 4 and the tables
   `org_merge_batch`, `org_merge_ledger`, `user_write_lock` and the session
   tables. Open an old file, recording and submission as the teacher and as a
   student.
7. **Interruption.** Repeat `/apply`, close the tab before the answer, open the
   list from another browser and finish from there.
8. **The two slow cases.** With test data, write down `ms` and
   `report.takeBackLoad` of `/undo` for:
   - one student with very many rows in one table, for example several thousand
     vocabulary reviews, merged as a pair with a profile of the center;
   - a late take-back: the teacher and the center work on for a while and add many
     rows, so that `takeBackLoad` is clearly higher than in the preview of the
     merge.

   Divide `ms` by `takeBackLoad`. The limit is right when the higher of the two
   results times `MAX_TAKE_BACK_LOAD` stays under 10,000 ms.

`/apply` and `/undo` each change everything in one D1 batch, which D1 stops after
30 seconds. If either takes more than 10 seconds on staging, lower
`MAX_TAKE_BACK_LOAD` before production. The `/finish` after taking back works in
several short batches; if one is stopped, call `/finish` again.

### Trial in production: merge, check, take back

One session of at most 90 minutes under the maintenance page. The teacher is
**always** taken back in the same session, also when everything passes. Suggested
hours: 22:30 to 00:00 Vietnam time, never on a Saturday: the weekly
reports go out that day at the hour set for each organization (18:00 by default).

**Who may look during maintenance.** The GitHub environment **secret**
`MAINTENANCE_TESTER_EMAILS` (comma separated) lists accounts that can open the
teacher and student apps while maintenance is on. Use a secret, not a variable: the
logs of this public repository print variables. Empty means nobody. The value is
read at deploy time, so set it before the release and deploy again to change it.
Their writes and all MCP calls are still refused with `503 MAINTENANCE`.

**Opening a page can still write.** Some pages create what is missing when they are
read: survey dispatches that are due, vocabulary cards, the payment code of an
invoice. So:

- Open every page of the check list once with both testers **before** the first
  snapshot, in one tab, one page after another. Several student tabs opened at once
  bounce through the sign-in page, which looks like a fault of the merge.
- Do not open the grading queue or an ungraded speaking attempt during the trial.
  The queue deletes old feedback-audio drafts together with their files, which
  taking back does not return; a speaking attempt can start a paid analysis.
- Do not type into a form. Close the tabs of the testers before maintenance is
  switched off, because an open editor sends its draft again.

#### Before the day

1. The release with this section is live, and the whole script passed on staging.
2. The real center exists, its owner has accepted the invitation, its bank account
   is linked and its placement test is published.
3. A test student is in a class of the teacher, with a submitted and a graded
   assignment and an invoice. The teacher and this student are in
   `MAINTENANCE_TESTER_EMAILS`. The student has signed in once and finished the goal
   setup: without it every page shows only that form, and it cannot be saved during
   maintenance. Prefer a student without a profile in the center; one with a profile
   in both places sees the goal setup again after the merge, until it is taken back.
4. One or two days ahead, run a preview on `/platform/centers/merge` and clear the
   blockers. `WEBSITE_INTAKE_POINTS_TO_SOURCE` and `STUDENT_INTAKE_POINTS_TO_SOURCE`
   stay until the intake moves during the trial.
5. On the day, reconcile the teacher's bank account and settle unmatched payments.
6. Tell students not to start an assignment after 19:15. An attempt started in the
   last 3 hours, or handed in during the last 10 minutes, blocks the merge **and**
   the way back.

#### The session

| Time | Step | Go on when |
| --- | --- | --- |
| 0:00 | Turn on maintenance. Open the pages of the check list with both testers | a normal account sees the notice; the testers can read, saving is refused |
| 0:10 | Make the center the default intake, then preview | no blockers |
| 0:13 | One after another: D1 bookmark, snapshot `before`, D1 export. D1 may refuse other queries during the export | all three exist |
| 0:22 | Preview again, then `apply` | no blockers, under 10 seconds |
| 0:29 | `finish`, then snapshot `merged` | phase `merged` |
| 0:35 | Check list | findings are written down, nothing is repaired |
| **0:45** | **Latest start of the way back:** `undo-check`, `undo` | under 10 seconds |
| 0:52 | `finish` | phase `undone`, the teacher is not locked |
| 0:55 | Snapshot `undone`, compare with `before`, then remove the default intake | the comparison says PASS |
| 1:10 | Check list again, close the testers' tabs, turn off maintenance | teacher and test student can save |

The first preview without blockers creates what an unused center lacks: wallet, course
catalog and message templates. That is why it comes **before** the first snapshot;
otherwise a clean trial ends with those rows as unexplained.

**Snapshots.** Read-only, every row and cell of the whole database, encrypted with a
key derived from `BETTER_AUTH_SECRET`. Check first that no deploy is running, start
one at a time, and never use "Re-run". They expire after 7 days.

```bash
gh workflow run merge-trial-snapshot-prod.yml --ref main -f mode=snapshot -f label=before   # then merged, undone
gh workflow run merge-trial-snapshot-prod.yml --ref main -f mode=compare \
  -f before_run=<id> -f merged_run=<id> -f undone_run=<id> -f ignore="lead+"
```

On staging use `staging-test-accounts.yml --ref develop` with `mode=trial-snapshot`
and `trial_label`, or `mode=trial-compare`. The run is red when something is missing or
unexplained; the public log names only the table and column. `ignore` takes rules
separated by spaces: `table`, `table.column`, `table+` (new rows only),
`table@others`. A rule never hides a missing row. For the
row IDs, download the report and read it on your own machine with the secret of that
environment exported:

```bash
gh run download <compare run id> -n merge-trial-prod-report-<compare run id> --dir /abs/folder
pnpm --filter @teacher-os/auth exec tsx ../../apps/server/scripts/merge-trial-snapshot.ts \
  --stage prod --mode reveal --files /abs/folder
```

Measured on staging on 2026-12-30 (7,105 ledger rows): `apply` 1.0 s, `finish` 1.6 s,
`undo` 2.3 s, `finish` after it 2.8 s, a snapshot about 1:45 and the comparison about
1:05 including the start of the run.

Maintenance is switched on before `before` and off after `undone`; otherwise
`maintenance_setting` shows up as a difference.

Maintenance does not stop everything, so new rows can have a harmless cause. Read the
report, confirm the cause, then compare again with the narrow rule:

| Cause | Rule |
| --- | --- |
| A visitor sent the website form or the placement test | `lead+ placement_test_submission+` |
| A student signed up or signed in with Google for the first time | `user+ account+ student+` |
| SePay reported a payment | `payment_transaction+`; a changed invoice needs a look at the payment itself |
| A scheduled reminder or notification | `notification_record+`, and `notification_record.<column>` as named in the log |
| A Zoom recording was synced | `class_session_meeting.<column>` as named in the log |

**Check list.** Teacher: number of classes and students, no amounts of money, an old
exercise and file open. Test student: classes, schedule, results, vocabulary and
invoice as before; **do not start an assignment**. Do not send a QR code: a code sent
by the center keeps pointing to its account after the way back.

#### When something goes wrong

| Situation | What to do |
| --- | --- |
| The comparison says `NOT FINISHED` | `finish` has not passed yet. Finish, take the snapshot again, compare again. After an emergency `release` this line does not appear: a PASS counts only in phase `undone`, not `undo-released` |
| The preview still has blockers at 0:30 | Call the trial off: restore the intake, turn off maintenance |
| `apply` or `undo` answers `OUTCOME_UNKNOWN` | Reload the list and read `phase` before pressing anything again |
| `finish` refuses after the merge | Write down `differences` and take back at once |
| `ATTEMPTS_ACTIVE` when taking back | Keep maintenance on; wait 10 minutes after a submission. For an open attempt find out whose it is first |
| `finish` refuses after the way back | Keep maintenance on and follow "When a run stops halfway". `release` unlocks the teacher but repairs nothing |
| The comparison shows an unexplained difference | Keep maintenance on, read the detailed report, and explain or repair each row |
| Rows are lost and cannot be repaired | Only the restore authority decides on Time Travel. It removes everything written after the bookmark, SePay payments included, and turns maintenance back to its state at the bookmark |

What remains afterwards on purpose: revoked MCP tokens of the teacher, the seeded
wallet, catalog and templates of the center, the merge ledger, and website leads that
arrived while the center was the intake.

### When a run stops halfway

The state is in the database, so any super admin can continue from any browser.
Nothing continues by itself: **until somebody does, the teacher stays locked.**
`GET /api/admin/org-merge` lists the locked batch first, with `teacherLocked` and
the `actions` that work now. No other merge can start in the meantime.

| `phase` | What happened | How the lock is released |
| --- | --- | --- |
| `interrupted` | the merge is running, or died before changing data | wait one minute and reload; then `cancel`, or `apply` again |
| `settling`, `to-verify` | data moved, not checked yet | `finish` after `continueAt`, or take back |
| `undo-interrupted` | taking back is running, or died before changing data | wait one minute and reload; then `cancel` (the merge stays), or `undo-check` and `undo` |
| `undo-settling`, `undo-to-verify` | data returned, not checked yet | `finish` after `continueAt` |

`cancel` works only while no data has changed, so it needs no verification. The
normal way out is `finish`, which passes the check; `release` below is the last
resort. If `finish` answers `VERIFICATION_FAILED`, its
`differences` name the check, the table and the number of rows. Find and correct
those rows, or after a merge take it back, and call `finish` again. A difference
marked `acceptable` may be the work of the center itself, for example an owner who
deleted an assignment during the wait: ask them, then accept it. Invoices, payments,
credits and the price of a session package are never acceptable.
`packages:changed` is a session package with another number of sessions; the app
changes that number itself when lessons are added or removed. A package that is gone
while its enrollment is still there is damage. A package without an enrollment is
only counted: its price and number of sessions are not compared.
`packages:price` is a package with another price. The app writes the price only when
it creates the package, so somebody changed it in D1, or it is damage. The price from
the move is in `org_merge_ledger`: the second number in `old_value` of the row with
the `row_id` of the enrollment and the field `check:merge:students:active`, or
`check:split:students:active` after a take-back. Find out why it differs, set the
price back, and call `finish` again.
`people:classesWithoutTeacher` after a merge, and `CLASS_HAS_OTHER_TEACHER` when
taking back, mean that a class was given to another teacher: assign it to the
merged teacher again, and before taking back remove the other one.
`LATE_ROWS_REFUSED` means that rows written just after the move cannot follow it.
`lateRows` names the table, the count and up to ten IDs. Most collisions are
resolved without help, so look at those rows, remove the link or the duplicate
through the app, and call `finish` again. Never delete
the row in `user_write_lock` or change `org_merge_batch` by hand: the teacher
could then write into half-moved data, and later steps would trust a check that
never passed.

Until `finish` has passed, do not run the tools in `packages/db` that delete rows
(syncing class sessions, rebuilding a syllabus, orphaned materials, duplicate
vocabulary groups) on either organization. The app itself refuses a super admin who
deletes a survey, a rule or a question there.

### Releasing the teacher without the check

Use `release` when `finish` or `undo` keeps failing and the teacher has to work:
the same request ends in `OUTCOME_UNKNOWN` again and again, or a difference cannot
be repaired today. It works from `continueAt` on, in any state in which the data
has moved, and it reads no data to unlock, so its cost does not grow with the
data.

It does not repair anything. The batch stays open as `released` or
`undo-released`:

1. Give a reason, without names. Read `state.release`: the last failed step, its
   code, what the last check refused, and the rows left per table. "Not measured"
   and "not known" are not zero.
2. Tell the teacher that they can work, and that a few entries from the minutes
   around the move may be missing until the check is done. "Đã nhận" on an invoice
   stays refused, for them and for the center, until `finish` has passed. The
   button "Thu" on the page "Công nợ" works.
3. **Scheduled jobs do not read the lock.** Up to the release, `finish` would have
   collected the rows they wrote late; a released batch keeps them in the old
   organization until somebody finishes it. No job adds rows for an organization it
   read more than 330 seconds before: the weekly reports and the recovery of stuck
   notifications start nothing new after 25 seconds, and both reminder jobs write
   all their records before they send the first mail. The recording job, at most a few
   minutes, only updates rows by their ID. So nothing new goes to the old
   organization after the release.
4. Find the cause, then `resume`. It locks the teacher again, so agree on the hour.
   After 330 seconds call `finish`. After a merge, taking back also works then.
   What the teacher deleted or changed in between shows up as `acceptable`: ask
   them, then accept it.
5. A difference that `finish` refused before the release is not the teacher's work,
   and releasing does not make it acceptable. Such a batch is closed as if it had
   never been released: repair those rows, from the bookmark or an export if
   needed, and call `finish` again. Release the teacher again if the repair takes
   longer. After a merge, taking back is the other way out. The entry shows how many
   rows were missing before the release (`refusedBefore`); once those are back, what
   the teacher deleted since can be accepted. If the teacher has deleted the parent
   of a lost row in the meantime, put the parent back too, call `finish`, and let the
   teacher delete it again. When more than 5,000 row IDs were affected, only the
   count is compared: repair such a loss before you release the teacher.
   **Repair a loss in a table that follows its parent row before you release, too.**
   Those tables have no `org_id` column of their own, and the check only wants at
   least as many rows as before. Once the teacher adds a row there, for example a
   word to a deck, the lost one is no longer reported and `finish` can pass without
   it. They are `rows:assignment_test_part`, `rows:feedback_question`,
   `rows:organization_holiday_class`, `rows:study_pack_item`,
   `rows:teacher_notification_read`, `rows:vocab_card`, `rows:vocab_review_log` and
   `rows:vocab_word`; in `org-merge/rules.ts` their action is `follow`. If you had to
   release first, write down the lost rows and put them back even when `finish` no
   longer names them.
6. **`notRestored:<table>.<column>` after a take-back** means that a setting has the
   value again that the merge had given it. If the teacher set it that way while
   released, for example the weekly report switched off, the check cannot tell it
   from a value that never came back. Let the teacher switch it back on, call
   `finish`, and switch it off again. A survey rule needs no detour: when the
   take-back had switched it on, it is listed as `surveys:enabled-rules` and can be
   accepted. If a super admin switched a rule off, archived a form, or gave either to
   another organization while the teacher was locked, change it back, call `finish`,
   then change it again.
7. **`bank:sourceLink`** can be accepted only when the teacher removed or replaced
   the account in the app, which keeps the old number in the list of former
   accounts, or only changed the virtual account. Otherwise the link was never given
   back. Release the teacher and let them link the account from before the merge, not
   another one; a new account comes after that. The app cannot restore the list of
   former accounts: if `org_bank_link.past_bank_account_xids` of the teacher's
   organization is still `[]`, set it to the `old_value` of that field in
   `org_merge_ledger`. Then `resume` and `finish`.
   One narrow case looks like the teacher's work and is not: when the linked account
   was already in the list of former accounts before the merge, a link that came back
   incomplete can be accepted too. Look at the fields named in the entry and ask the
   teacher before accepting it.
8. **The details of the release cannot be read.** The list shows a released merge
   without a reason, or `release_json` has no `stage`. The check then treats
   everything as damage, and takes the teacher's own changes for older ones. After
   `resume` and the wait, call `release` again **before** `finish`, then `resume`,
   wait, `finish`.

Until then no other merge can start for this teacher or this center, and a build
without the merge tool cannot be deployed.

### An invoice was marked as paid during the wait

The app refuses "Đã nhận" (`409 ORG_MERGE_UNVERIFIED`) in both organizations from
the move until `finish` has passed, also while the merge is released. Used before
the move, it is recorded as the state from before and does not matter. So this
section is for an invoice that got into this state another way: through a server
build without the refusal, or a change in D1 by hand.

`finish` answers `money:paid-without-payment`. It cannot be accepted: the mark
has no time and no name, so the check cannot tell it from damage. The app has no
way to set the status back. What works:

1. **The money came through the bank.** The invoice still has an open amount, so
   it is in the list of invoices at "Giao dịch chưa khớp" on the tuition page.
   The center matches the payment to it there. When the payments cover the
   amount, call `finish` again.
2. **There is no such payment** (cash, or marked by mistake). After a merge, take
   the merge back. The invoice returns to the teacher's own workspace still marked
   as paid; the later merge treats that as the state from before and does not
   stop. In a take-back that is not checked yet, only the first way works.

Do not change the invoice in D1 by hand.

### Taking back stops with a list

`undo-check` answers `manual` with reasons and changes nothing.
`report.takeBackLoad` above `report.maxTakeBackLoad` is not a reason to stop: the
center has grown, and the batch may run into the limit of D1. It then changes
nothing. Choose a quiet hour.
`CLASS_HAS_OTHER_TEACHER`: remove the other teachers from the teacher's classes,
then run it again. `STUDENT_IN_BOTH_PLACES`: `details.studentsInBothPlaces` names
the students and their classes; remove each from the classes on one side. A
removed enrollment does not count. The other reasons are explained in Vietnamese
in `ORG_MERGE_UNDO_MESSAGES`.

### A request that was refused halfway

A slow request that ends after the data has moved answers 423, but what it saved
before the move stays. A student can exist although "add student" answered 423,
and a second try then says that the e-mail is in use. Reload the page and look
for the entry before trying again.

### Library tests with the teacher's own exercises

The preview counts them (`libraryTestsWithOwnPrompts`). To list them before a
merge, read-only:

```sql
SELECT t.id, count(*) AS own_parts
FROM assignment_test t
JOIN assignment_test_part part ON part.test_id = t.id
JOIN assignment_prompt p ON p.id = part.prompt_id
WHERE t.org_id = '<source-org-id>' AND t.library_ref IS NOT NULL
  AND p.library_ref IS NULL
GROUP BY t.id;
```

An exercise from the library that the teacher edited in place is still a library
exercise and becomes common.

### A suspended teacher

Suspending a teacher works at any time, also while they are locked, and `finish`
still ends. A merge of a suspended teacher can only be taken back after restoring
them: `undo-check` answers `TEACHER_NOT_IN_CENTER`. Restore the member in
`/platform/centers`, start taking back at once, and tell the teacher to sign in
again afterwards.

### What taking back leaves behind

- **Payments.** A QR code sent by the center still points to the center's account.
  A parent who uses it pays the center, where the payment stays unmatched. Send
  new codes for every invoice in `details.openInvoices`, and look at the center's
  unmatched payments for some weeks.
- **Students who moved on.** A student who now studies only at the center stays
  there. The class that returns keeps its history under a copy of the profile
  without contact data; the copy is not a student in any list or count.
- **New students.** A student added at the center leaves with the class only if
  they study in no other class and owe or paid the center nothing outside that
  class. Read `details.leavingStudents` before going on.
- **Copies in the teacher's library.** Shared content of the center that the
  teacher's classes used, for example an exercise or a word set, comes along as a
  private copy. Merging and taking back again adds one more copy each time. The
  teacher can delete copies that no class uses.
- **Common content.** Comments, folders, courses, message templates, events, leads
  and forms created since the merge stay in the center; `report.staysInCenter`
  counts them.

## D1 ledger, migration 0006, and recovery drill

Inspect the live database, never `_journal.json` alone. `wrangler d1 list`
`num_tables` can report 0 while tables exist — query `d1_migrations` instead.
Every `wrangler d1` command in this section requires `--remote` and a database
name that contains `staging` (or a disposable scratch name used only for the
populated upgrade). Abort if the name contains `prod` or does not match.

```bash
# Ledger (counts / schema only — never SELECT token or comment text)
wrangler d1 execute <staging-name> --remote --command \
  "SELECT name FROM d1_migrations ORDER BY name;"
wrangler d1 execute <staging-name> --remote --command \
  "PRAGMA table_info(comment_bank);"
wrangler d1 execute <staging-name> --remote --command \
  "SELECT COUNT(*) AS n FROM comment_bank;"
```

**0006 repair (ledger 2026-08-20):** staging had already applied
`0006_pink_ender_wiggin.sql` on empty tables; no production D1 existed.
The file was rewritten as a table rebuild that copies `operation_id` from
`id` so populated `comment_bank` rows survive. A later `0007` cannot unblock
an earlier unsafe `0006`. The repaired SQL was proven on a throwaway D1
(apply `0000`–`0005`, seed two synthetic comments, apply `0006`, then delete
that D1) and in CI. Staging was **not** destroyed/recreated in this
rehearsal (operator `.env` lacked `BETTER_AUTH_SECRET` / `CORS_ORIGIN`).
The live staging D1 still has the original empty-table apply of this
filename; schema at runtime matches (`operation_id` NOT NULL + unique
index). Do not `alchemy deploy --stage staging` until staging is destroyed
and recreated with the repaired file, or Alchemy will refresh its SQL hash
while skipping the already-named migration. First production D1 (none yet)
will apply the git table-rebuild.

**Populated upgrade:** apply `0000`–`0005` on a throwaway D1 (not the live
post-`0006` staging), insert a synthetic `organization` plus ≥2 `comment_bank`
rows with text `fixture-*` (never copy production/pilot data), apply `0006`,
then `PRAGMA foreign_key_check` and `SELECT id, operation_id` (ids only).
Destroy the throwaway D1 when done.

**Empty upgrade (still pending on live staging):** "Provision staging" above
now performs exactly this — destroy the workers.dev-era stage, then redeploy
with `APP_DOMAIN=staging.teacheros.io.vn` once operator secrets are present.
Confirm `d1_migrations` includes
`0006_pink_ender_wiggin.sql` and `comment_bank` has `operation_id`. Until
that restage, treat empty-path proof as CI + the original empty staging
apply, not as “staging already rebuilt.”

**Quiesce (approved maintenance procedure):** do not POST to the staging
Worker, do not `alchemy deploy`, optionally disable/unbind the staging
Worker. Confirm `COUNT(*)` stable twice. The in-app maintenance switch
(`/platform/maintenance`) does not replace this step: it leaves some writers
running, and a restore can switch it off. See "In-app maintenance page" below.

**Held test papers (#1418): part of any rollback to a build without them.** An older
build keeps these papers hidden but has no label, no button and no cron to open them,
so teachers would believe students can see the work. Right after the rollback:

1. Take a D1 Time Travel bookmark, then list what is held:

   ```sql
   SELECT id, class_id, session_date, title, test_delivery_key, test_title
   FROM class_assignment
   WHERE available_at = 253402214400000 AND class_study_pack_id IS NULL
   ORDER BY session_date, test_delivery_key, test_position;
   ```

   Rows with the same `test_delivery_key` are the parts of one test. Always open all
   of them together. A database without migration `0147` has neither column; leave
   them out there.

2. Open only the papers whose session has started. Opening all of them would show
   papers for tests that have not happened yet:

   ```sql
   UPDATE class_assignment SET available_at = NULL
   WHERE available_at = 253402214400000 AND class_study_pack_id IS NULL
     AND id IN ('<ids chosen from step 1>');
   ```

3. Tell the teachers which papers are open and which are still held; repeat step 2 when
   each test starts. Opening by SQL sends no notification and does not move a deadline
   that has passed.

Rolling forward again needs nothing: papers still held open on their own schedule.

**Given tests (#1425, migration `0147`).** A test given to a class is one
`class_assignment` row per part, tied by `test_delivery_key`. The columns are additive,
so an older build runs on the migrated database and no work or score is lost, but:

- Teachers and students see each part as a separate assignment, without the test's name.
- Changing a deadline, recalling, opening early or adding students then acts on that one
  part only. Ask teachers not to do any of these on such parts until the newer build is
  back, or the parts of a test end up with different deadlines, different students or
  missing. Adding students or opening early again on the newer build covers every part.
- `/learn/tests/<key>` links in notifications already sent do not open. Students reach
  the same work from their assignment list.
- Saved tests with the preset "Other" stay in the database, but the older builder does
  not know that preset. Do not edit them there.

To list the tests that are given:

```sql
SELECT class_id, test_delivery_key, test_title, COUNT(*) AS parts,
       COUNT(DISTINCT due_at) AS deadlines
FROM class_assignment WHERE test_delivery_key IS NOT NULL
GROUP BY class_id, test_delivery_key, test_title;
```

More than one value in `deadlines` after rolling forward means a part was changed on the
older build; set the deadline again from the class page, which applies to every part.

**Shadowing pronunciation scoring (#1435).** No migration, and rolling the Worker back is
safe: older builds read the new progress strings, keep every score and status, and colour
the words the old way. The on-device recogniser needs its model files in the production R2
bucket. Until they are there, browsers without speech recognition keep offering typing and
self-assessment. After the release, run the `Sync Speech Models` workflow with `stage=prod`,
first `mode=dry-run`, then `mode=apply` with `confirm_prod=prod`. It uploads about 125 MB
once and skips files already there. To check, `GET
https://api.<domain>/public/speech-models/<dir>/config.json` returns 200, with `<dir>` from
`packages/api/src/lib/speech-models.ts`. To switch the recogniser off, delete each model's
`config.json` from `speech-models/` in the bucket: devices that have not downloaded the
model stop being offered it, and devices that have keep working offline. Only rolling
the Worker back turns it off for everyone.

**Shadowing videos (#1433, migration `0149`).** The `youtube_video` columns are additive.
The sentence marks are not: they sit inside the `questions` JSON, and the strict readers of
older builds drop any question with fields they do not know. Students still get every
sentence, without the video, but the admin editor and the teacher's pack viewer show a
marked lesson with no sentences, and saving it there would lose them. So remove the marks
when rolling the Worker back to a build without #1433. In an emergency, roll back first,
keep everybody out of the admin library, and remove the marks right after.
When reverting in git, keep migration `0149`, its snapshot and its journal entry, as
"Rollback code" above explains.

Before removing them, export D1 and save the marked rows of both tables:

```sql
SELECT id, questions FROM study_pack_exercise WHERE questions LIKE '%"startMs"%';
SELECT id, questions FROM assignment_prompt WHERE questions LIKE '%"startMs"%';
```

Then remove the marks. Use `--command`, not `--file`, and make no edits in the admin
library until both this step and the rollback are done:

```sql
UPDATE study_pack_exercise SET questions = (
  SELECT json_group_array(json_remove(value, '$.startMs', '$.endMs'))
  FROM json_each(study_pack_exercise.questions))
WHERE questions LIKE '%"startMs"%';
UPDATE assignment_prompt SET questions = (
  SELECT json_group_array(json_remove(value, '$.startMs', '$.endMs'))
  FROM json_each(assignment_prompt.questions))
WHERE questions LIKE '%"startMs"%';
```

Check that no row still matches `questions LIKE '%"startMs"%'`. For a few of the saved
rows, compare `json_array_length(questions)`, the first and the last `stem` with the
saved copy. Submitted work keeps its own copy in `quiz_attempt`; older
builds ignore the marks there. The Kiki sample pack stays in the library and the older
build reads it with the machine voice only.

After rolling forward again, write the saved `questions` back to both tables, one row at a
time. Promoting the packs is not enough: it brings back neither the class copies nor marks
that were set in production. The condition skips a row that was edited in the meantime:

```sql
UPDATE study_pack_exercise SET questions = '<saved>'
WHERE id = '<id>' AND questions = (
  SELECT json_group_array(json_remove(value, '$.startMs', '$.endMs'))
  FROM json_each('<saved>'));
```

Do the same for `assignment_prompt`. Double every single quote inside `<saved>`. A row that
reports no change was edited after the rollback: set its marks again in the admin editor.

On the first release, deploy first and promote the packs afterwards: students with the old
page still open cannot read marked lessons until they reload.

**Second-stage tuition lock (#1442, migration `0148`).** From this build on, a student who
has paid half the class fee or less cannot open the sessions after the midterm. It applies
to current students at once, and money that was collected but never recorded counts as
unpaid. Before the release, list who will be locked and ask the teacher to record missing
payments or open the stage by hand afterwards:

```sql
SELECT e.class_id, e.student_id, c.tuition_fee,
       COALESCE((SELECT SUM(CASE WHEN i.status = 'paid' THEN i.amount
                                 ELSE MIN(i.paid_amount, i.amount) END)
                 FROM invoice i JOIN enrollment p
                   ON p.id = i.enrollment_id AND p.org_id = i.org_id
                 WHERE p.class_id = e.class_id AND p.student_id = e.student_id
                   AND p.org_id = e.org_id), 0) AS paid
FROM enrollment e JOIN class c ON c.id = e.class_id
WHERE e.status = 'active' AND c.tuition_fee > 0
GROUP BY e.id HAVING paid * 2 <= c.tuition_fee;
```

Only classes whose curriculum has a midterm session are affected. The migration adds two
nullable columns, so an older build runs on the migrated database; every session is open
again there, and the stages teachers opened by hand are kept for when the newer build returns.
When reverting the code, keep migration `0148`, its snapshot, its journal entry and the two
schema columns, as "Rollback code" above explains.

**Classes left with an extra date (#1423).** In an automatically scheduled class, a
student who joined after a session was moved used to get that session on its old date.
The class then has one date too many, later sessions are numbered one too high, and a
midterm or final can lose its label, so papers given for it open at once. Joining now
follows the dates the class really has, but classes affected earlier keep the extra date,
and students added to them before the repair can still get it. List them with this
read-only query:

```bash
wrangler d1 execute <db-name> --remote \
  --command="$(cat packages/db/scripts/find-classes-with-extra-dates.sql)"
```

Do not use `--file` here: with `--remote` it imports the file, which prints no rows and
makes the database unavailable while it runs.

Each row is a date that some active students do not have. An affected class usually has
two such dates: the old one and the one the session was moved to. When only students who
left still hold the old date, it is the only row and `students_on_date` is 0. Check on
the class page which date is which; other differences between students also show up here.
To repair, back up D1, fill in the class id, the old date, the new date and the old
date's `students_on_date` in a copy of `packages/db/scripts/move-extra-class-date.sql`,
and run that copy the same way with `--command`. Nothing changes when that number does
not match, which is what stops two swapped dates from moving the whole class back. When
both dates have the same number of students, check the dates twice. It keeps attendance, homework and
invoices, takes the hour the class uses on the new date, and changes nothing when the
class has no session on the new date. Run the query again: the class must be gone from
the list. If its sessions were synced with the curriculum while it was affected, sync them
again to bring back the last session. Materials attached to the old date stay there, so attach them to the new one.
Do this before giving papers for the next test of that class.

**In-app maintenance page (`/platform/maintenance`, migration `0146`).** Turning it
on shows the notice to teachers, center owners and students at once, and the API
answers `503 MAINTENANCE` on `/api/*` and `/mcp`. The from/to hours are only shown
to users; nothing opens or closes at those times.

- Wait a few minutes before touching data. Requests accepted before the switch,
  and their background work, still finish (an AI exam import can take 2 minutes).
- Still open and still writing: `/api/auth/*` (sign-up, email verification and a
  first Google sign-in create student records), `/api/admin/*`, cron jobs, SePay
  and GitHub webhooks, `/public/*` (lead form, placement test, pay page).
- The switch is a row in D1. Restoring D1 to a point before it was turned on turns
  it off again, and so does running a build older than this feature. Take the
  bookmark after turning it on, or turn it on again right after the restore.
- Accounts in the secret `MAINTENANCE_TESTER_EMAILS` can still open the apps to look.
  See "Trial in production" above for its limits.
- The clock of a timed quiz counts from its start time, so it keeps running. Nothing
  is submitted automatically when it reaches zero.
- Test-session papers do not open by the cron while maintenance is on. The first run
  after it is turned off opens them and tells students, unless the session started
  more than 24 hours earlier; those wait for the teacher to open them.
- If the console cannot be reached, turn it off with
  `UPDATE maintenance_setting SET enabled = 0 WHERE id = 'global';`. No deploy is
  needed; it takes effect within 5 seconds.

**Restore (Time Travel, in-place, no clone):**

```bash
wrangler d1 time-travel info <staging-name>
# Window is 7 days (Workers Free) or 30 days (Paid). If this fails, stop.
wrangler d1 time-travel restore <staging-name> --bookmark=<from-info>
```

Do **not** `alchemy deploy` between restore and read-only verify — deploy
re-applies migrations and undoes the restore. After SQL verify:
`DELETE FROM session;` (never `SELECT` token columns). Sign in again. Do not
hand-insert `membership`. Kernel write proof is `POST /api/comment-bank` with
`Origin` equal to the staging CORS origin; never wrangler `INSERT` as the
write proof; never weaken CORS.

**RPO / RTO (observed 2026-08-20 rehearsal):** writes after the bookmark are
**lost** and must be re-entered by the teacher. There is no mutation log.
Time Travel restore of the staging D1 after a synthetic marker insert returned
counts to the pre-marker state in **5 seconds**. `time-travel info` succeeded
(Paid/Free window not exhausted). Bookmarks are not durable evidence — export
counts/`PRAGMA` before restore.

**Kernel write proof:** new session on the staging web origin; replay the same
`operationId` UUID (idempotent). Evidence = HTTP status + `COUNT(*)` only.
2026-08-20 staging: `GET /` → 200 `OK`; `GET /api/kernel` without cookie → 401;
`POST /api/comment-bank` with staging web `Origin` → 201 then replay 200;
same POST without `Origin` → 403. Fixture session/comment rows were deleted
after the proof. Do not paste cookies, tokens, or `comment_bank.text`.

## Support triage

1. `GET /` on the API origin — liveness (`OK`): the Worker process is up.
2. `GET /readyz` on the API origin — readiness: `200 {"ok":true}` proves a
   schema-dependent D1 query works; `503 {"ok":false}` points at the D1
   binding or a missing/partial migration. The response deliberately carries
   no detail — use Worker logs for diagnosis.
3. Worker logs: Cloudflare dashboard → Workers → `server` (stage `prod`) →
   Logs, or `npx wrangler tail` with operator credentials.
4. Alchemy state: `cd packages/infra && pnpm alchemy plan --stage prod` shows
   the pending plan/drift; never hand-edit Cloudflare resources that Alchemy
   owns.
5. Escalate to the release operator; record findings in the tracking issue.

## Stop conditions (GO/NO-GO)

GO requires every item green with evidence attached to the tracking issue:

- Topology resolves to the exact table above at runtime (no redirects,
  trailing-slash or origin mismatches).
- Chrome **and** Safari smokes pass (sign-in, callback, session reload).
- The released D1 migration was rehearsed on staging, forward-only.
- No secret value appears in the repo, issues, or evidence.

NO-GO if: topology/cookie instability in either browser, unrehearsed
migration, missing operator authority, or missing zone/DNS readiness.

## Release sign-off

| Release | Commit | Operator (deploy) | Restore authority | Staging rehearsal | Smoke (Chrome/Safari) | GO |
| --- | --- | --- | --- | --- | --- | --- |
| prod UAT r2 (2026-08-30) | merge of `659e837` (develop) | AI agent (directed by Vinh Tran) | Vinh Tran | recorded throwaway-D1 proof of repaired `0006` (ledger 2026-08-20) | pass — Chrome incognito r2 (2026-08-30) + Safari private r2.1 (2026-08-31), 6/6 steps each | **GO 2026-08-31** (r2 + r2.1; Google OAuth leg by operator-approved deviation — email-auth evidence, Google round-trip to be retired at pilot onboarding) |
| prod release v0.0.7 (2026-09-28) | merge `e088abb` (PR #277, develop) | automated `deploy.yml` on merge to `main`; promotion run by AI agent (directed by Vinh Tran) | Vinh Tran | not recorded — migrations 0026–0028 are additive-only (rollback notes below) | automated `/readyz` smoke pass (Deploy Production run on `e088abb`, 2026-09-28); Chrome/Safari browser smoke **not recorded** | shipped without a recorded GO — flagged as outstanding in the 2026-09-28 ship journal |
| prod release v0.0.10 (promotion prep) | pending — merge of `develop` at promotion time | pending | Vinh Tran | pending — migrations 0029–0030 additive-only; rehearse on staging per preflight 6 | pending | pending |

Fill one row per release; evidence (sanitized command output, screenshots
without secrets) attaches to the tracking issue on GitHub. One row per **prod
release** (merge to `main`), not per version bump on `develop`: the 0.0.8–0.0.9
bumps never promoted, so no row exists for them and the next release is v0.0.10.

**2026-08-20 — NO-GO before deploy (no sign-off row: no release occurred).**
Phase 6 pre-deploy gates ran and the topology gate failed: `APP_DOMAIN` unset in
every env file (a leftover dev `CORS_ORIGIN` in `apps/server/.env` would also
override the derived default with only a warning, no hard failure), and no
production redirect URI was registrable until the domain is chosen.
Additionally, the Google UAT account and the Safari runner were not supplied
(separate blockers, not topology). No deploy command was run. Blocker inputs
tracked in issue #41; evidence in
`plans/260819-2034-production-readiness/reports/uat-evidence-phase-06.md`.

**2026-08-31 — GO (release `235275c`).** r2 (2026-08-30) passed every
technical gate but held NO-GO on two operator-input gaps. r2.1 closed them:
Safari private leg ran 6/6 pass via agent runner (operator granted
Accessibility), and the Google OAuth leg was resolved by operator-approved
deviation (email-auth incognito evidence + production authorize precheck
without `redirect_uri_mismatch`; the real Google round-trip is to be verified
at pilot onboarding per M4 SLA). Evidence:
`plans/260819-2034-production-readiness/reports/uat-evidence-phase-06-r2.1-2026-08-31.md`.

## Release sequence: occurrence identity (issue #98) — A/B/C deployment shape

Alchemy applies D1 migrations as part of every deploy (forward-only), so the
safety gates below are enforced by SEPARATING PRs, not by feature flags. Do not
compress the sequence into one deploy.

### Step A — code + column migration (one PR, then deploy)

Contents: `lesson.date` column + `lesson_class_date_idx` normal index
(migration 0010), date-attaching generator, occurrence endpoints, web read
path v2 and modal. NO unique-index migration in this PR.

After `pnpm alchemy deploy --stage prod`:

- Old classes have `date IS NULL` ⇒ render the frozen legacy table; the new
  endpoints no-op on them (`{updated: 0}`) because a NULL date never matches.
- NEW classes are born fully dated ⇒ live on v2 immediately. This is safe-on-
  by-default; there is no env toggle.

### Step B — backfill + verification loop (operator)

```
wrangler d1 execute teacher-os-db --remote --json \
  "SELECT l.id,l.class_id,l.enrollment_id,l.day,l.time,l.created_at AS created_at_ms,l.rowid AS seq,l.status FROM lesson l;" \
  > dump-undated.json
wrangler d1 execute teacher-os-db --remote --json \
  "SELECT id,schedule,start_date,sessions_total FROM class" > dump-classes.json
npx -y tsx apps/server/scripts/backfill-date.ts dump-classes.json dump-undated.json \
  > backfill.sql        # planned by @teacher-os/api/skeleton buildBackfillPlan
wrangler d1 execute teacher-os-db --remote --file=backfill.sql
```

The LESSON dump must be the WHOLE table — no `WHERE date IS NULL` filter.
conforms() derives count-vectors from the rows it receives; feeding it only the
undated remainder would misread post-A classes and make this delta loop diverge
(review F3). Emitted SQL stays safe on a superset because every UPDATE guards
`AND date IS NULL`.

The dump MUST carry `l.status`: inside each enrollment+weekday bucket the planner
stamps completed lessons on the earliest skeleton dates, then cancelled, then the
rest (the order the legacy table renders), and the CLI refuses a dump without
`status`. Every UPDATE also guards `AND status = '<status in the dump>'`, so a
check-in landing between dump and apply leaves that row NULL for the next delta
loop instead of stamping it against a stale ordinal; if that re-plan collides
with an already-stamped date, the duplicate detector below catches it. The
ordering is lossy by nature (it cannot recover which week a teacher really
settled once a mid-course session was cancelled) and the CLI prints
`FUTURE_COMPLETED …` on stderr for any completed lesson it would stamp after
today — resolve those by hand before applying.

Backfill only stamps `date IS NULL` rows. A prior run of the older, status-blind
planner may have stamped completed rows on wrong dates. Detect them with the two
queries below, scoped to rows born BEFORE Step A (`:deploy_ts`, same scoping as
the duplicate detector): a class born dated after Step A can legitimately have a
later session checked in while an earlier one is still open, and before the
future-session guard shipped a teacher could check in a future date. Any row
returned is an operator review item — either fix it by hand or explain on the
issue why it is legitimate; this procedure never auto-corrects prod:

```sql
-- completed lessons stamped in the future
SELECT class_id, enrollment_id, date FROM lesson
WHERE status = 'completed' AND date > :today_vn AND created_at <= :deploy_ts;
-- completed lessons dated AFTER a not-completed lesson of the same enrollment+weekday
SELECT a.class_id, a.enrollment_id, a.day, a.date FROM lesson a
WHERE a.status = 'completed' AND a.date IS NOT NULL AND a.created_at <= :deploy_ts
  AND EXISTS (
    SELECT 1 FROM lesson b
    WHERE b.enrollment_id = a.enrollment_id AND b.day = a.day
      AND b.status <> 'completed' AND b.date IS NOT NULL AND b.date < a.date);
```

`backfill-date.ts` prints a per-class conformance summary. ARCHIVE the list of
NULL-staying classes with their fail reason (`schedule-unparseable`,
`start-date-invalid`, `slot-divergence`, `count-vector-mismatch`) to the issue —
that is the permanent legacy blast radius. A class summarised `STAMPED` with zero
UPDATE lines is either empty or fully dated already (post-Step-A traffic); both are
expected noise, not regressions.

Delta re-dump loop: traffic during the dump→apply window (new enrollments)
produces fresh NULL rows inside otherwise-conforming classes. Re-run from the
dump step while

```sql
SELECT class_id, COUNT(*) FROM lesson WHERE date IS NULL GROUP BY class_id;
-- expectation: only archived divergent classes remain
SELECT enrollment_id, date, COUNT(*) c FROM lesson
WHERE date IS NOT NULL AND created_at <= :deploy_ts GROUP BY 1,2 HAVING c>1;
-- dup detector, scoped to PRE-deploy classes (deploy_ts = Step A completion)
SELECT class_id, date, COUNT(DISTINCT enrollment_id) sids,
       (SELECT COUNT(*) FROM enrollment e WHERE e.class_id=lesson.class_id) enrolled
FROM lesson WHERE date IS NOT NULL GROUP BY 1,2;
-- misalignment detector (kongming D5): flag buckets where sids < enrolled
```

passes with those expectations only.

Heal SQL for duplicate `(enrollment_id, date)` (keep one settled row if exactly
one exists in the group; otherwise keep the lowest rowid):

```sql
DELETE FROM lesson WHERE rowid IN (
  SELECT b.rowid FROM lesson b
  JOIN (
    SELECT class_id, enrollment_id, date,
           MIN(CASE WHEN status <> 'upcoming' THEN 0 ELSE 1 END) AS priority,
           MIN(rowid) AS keep_rowid, COUNT(*) c
    FROM lesson WHERE date IS NOT NULL
    GROUP BY 1,2,3 HAVING c>1
  ) d ON d.class_id=b.class_id AND d.enrollment_id=b.enrollment_id AND d.date=b.date
  WHERE b.rowid <> d.keep_rowid
    AND NOT (b.status<>'upcoming' AND d.priority=0);
);
```
Review rows with `status <> 'upcoming'` manually before deleting them — a group
holding TWO differently-settled rows must be reconciled by hand, not bulk-deleted.

Mid-moveDate misalignment (enrollment joined between a generator skeleton and a
moved occurrence) is a DECLARED limitation (#98 Known Limitations): heal is DB-only,
detected by the third query above.

### Step C — unique index PR (only after Step B evidence PASS)

One-line migration adding the unique index `(class_id, enrollment_id, date)`
via drizzle-kit generate in its own PR. Checklist before merge:

1. Step B verification output archived on the issue (all three detectors plus the two settled-order detectors; each returned row fixed or explained).
2. Re-run the dup detector once more pre-deploy — post-A traffic may have
   produced duplicates that need the heal SQL above FIRST.

After this deploy, concurrent moveDate writes lose cleanly with
`409 {reason:"date-occupied"}` instead of racing silently.

### Rollback procedure (issue #98 N10)

Worker rollback alone is display-safe (any NULL ⇒ frozen legacy table) but
re-introduces an OLD generator that writes NULL dates again. System stability
therefore requires, after the emergency rollback settles:

1. redeploy the NEW worker image (Step A artifact), then
2. re-run the Step B delta loop until verification passes.

The `date` column itself is forward-only; no data rollback path exists or is needed.

### Rollback procedure: Enrollment invited state (issue #253)

Worker rollback retains migration 0022 (`enrollment.status` column với default `'active'`).
- Các bản ghi `enrollment` ở trạng thái `'invited'` sống qua rollback worker vô hại về mặt schema D1 (cột status giữ nguyên).
- Tuy nhiên, worker code cũ coi mọi enrollment là đang học (không nhận diện trạng thái `invited` và kỳ vọng có `session_package`).
- Nếu cần hoàn tác dữ liệu thủ công về tương thích hoàn toàn với code cũ sau rollback khẩn cấp:

```bash
# 1. Kiểm tra số lượng enrollment invited
npx wrangler d1 execute teacher-os-db --command "SELECT id, class_id, student_id FROM enrollment WHERE status = 'invited';"

# 2. Cập nhật các bản ghi invited thành active nếu cần cho code cũ hoạt động:
npx wrangler d1 execute teacher-os-db --command "UPDATE enrollment SET status = 'active' WHERE status = 'invited';"
```

Cột `enrollment.status` là forward-only; không xóa cột hay sửa file migration.

## Email verification (Resend) — issue #259

### Environment variables

| Variable | Purpose | Default / Example | Notes |
| --- | --- | --- | --- |
| `MAILER_IMPL` | Implementation driver (`log` or `resend`) | `log` (dev/test) | Prod **bắt buộc** đặt `resend`. Server boot guard sẽ in log cảnh báo đỏ nếu không phải `resend`. |
| `MAIL_FROM` | Sender display name & email | `"Cô Mỹ Dạy Tiếng Anh" <onboarding@resend.dev>` | Prod đặt `"Cô Mỹ Dạy Tiếng Anh" <no-reply@<domain>>` (domain đã xác thực trên Resend). |
| `RESEND_API_KEY` | Resend HTTP API token (`re_...`) | empty string | Secret operator — cấu hình qua CI/CD secrets hoặc Alchemy environment, **không commit vào code**. Boot sẽ throw ngay nếu `MAILER_IMPL=resend` mà key rỗng. |

### Production procedure

1. **Cấu hình Domain trên Resend**:
   - Tạo tài khoản hoặc đăng nhập vào [Resend Dashboard](https://resend.com/domains).
   - Thêm domain (ví dụ: `msmy.io.vn`) và cấu hình các bản ghi DNS (DKIM, SPF, MX) theo hướng dẫn trên Cloudflare DNS.
   - Chờ trạng thái domain chuyển sang `Verified`.
2. **Cấu hình Secret**:
   - Tạo API Key tại Resend Dashboard với quyền `Sending access`.
   - Đặt trên GitHub environment `production` (Settings → Environments → production), **trước khi deploy**. `deploy.yml` đọc đúng environment này và truyền sang Alchemy; đặt ở nơi khác (ví dụ chỉ trên Cloudflare dashboard) sẽ bị ghi đè về `log` ở lần deploy kế tiếp:
     ```bash
     gh secret set RESEND_API_KEY --env production
     gh variable set MAILER_IMPL --env production --body "resend"
     gh variable set MAIL_FROM --env production --body '"Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>'
     gh variable set MAIL_FROM --env staging --body '"Cô Mỹ Dạy Tiếng Anh" <no-reply@msmy.io.vn>'
     ```
   - `MAIL_FROM` phải đủ cặp `< >`; thiếu `>` thì Resend từ chối địa chỉ người gửi.
   - Staging làm tương tự với `--env staging` (đã đặt `MAIL_FROM` đồng bộ thương hiệu Cô Mỹ Dạy Tiếng Anh).
3. **Deploy & Kiểm tra**:
   - Deploy server worker.
   - Đăng ký thử 1 tài khoản học viên thật qua trang đăng nhập hợp nhất (`https://lms.<domain>/login` — redirect sang `https://lms.<domain>/student`, xem bảng topology trên).
   - Kiểm tra email xác thực được gửi đến hộp thư người nhận (inbox, không vào spam) và URL verify hoạt động chính xác.

### Quota & Monitoring

- **Free tier Resend**: 100 email/ngày, tối đa 3.000 email/tháng.
- **Lưu ý quan trọng**: Quota này **chia sẻ chung** giữa email xác thực tài khoản (học viên & giáo viên), email thông báo nghiệp vụ (như chốt khai giảng `class_opening_confirmed`), email nhắc link buổi học Online trước 2 tiếng (`session_link_reminder` trên mỗi tick `*/10 * * * *`), và email nhắc hạn hằng ngày lúc 06:00 VN (`daily_deadline_reminder` qua cron `0 23 * * *`); các lượt gửi nền nhiều người nhận được giãn nhịp `550ms/email` (`apps/server/src/lib/notifications/emit.ts`, `daily-deadline-reminder.ts`, `session-link-reminder.ts`) để tránh chạm giới hạn 2 req/s của Resend.
- **Monitoring log**: Theo dõi log Workers qua Cloudflare Dashboard / log stream:
  - Tìm các thông điệp `Failed to send verification email` hoặc `resend send failed: 429` (vượt quota).
  - Khi gặp lỗi 429 hoặc 5xx từ Resend, `ResendMailer` tự động retry đúng 1 lần (tôn trọng header `Retry-After`).

### Chống lạm dụng (Abuse Prevention)

- Better-Auth đã tích hợp sẵn rate limiter rule cho endpoint `/send-verification-email`: tối đa 3 requests / 60 giây theo IP client (`rate-limiter/index.mjs`). Trên Cloudflare Workers, bộ đếm memory này được duy trì per-isolate.
- Endpoint có cơ chế chống rò rỉ danh tính (anti-enumeration): luôn trả về `{ status: true }` và duy trì timing floor tối thiểu 500ms ngay cả khi email không tồn tại hoặc đã được xác thực trước đó.
- Không tự ý cấu hình thêm rate limit tầng D1 trừ khi có bằng chứng tấn công mail-bombing thực tế.

### Sự cố thường gặp & Hướng xử lý

1. **Email rơi vào Spam / Junk**:
   - Kiểm tra lại trạng thái DKIM, SPF trên Resend Dashboard. Đảm bảo bản ghi DMARC đã được cấu hình trên domain.
2. **Kích hoạt tài khoản thủ công (Emergency unblock)**:
   - Nếu học viên không nhận được email do sự cố mail server nhưng cần vào lớp gấp, operator có thể kích hoạt trực tiếp trên D1:
     ```bash
     npx wrangler d1 execute teacher-os-db --command "UPDATE user SET email_verified = 1 WHERE lower(trim(email)) = 'student@example.com';"
     ```
   - Sau khi cập nhật, học viên bấm "Tôi đã xác thực — Kiểm tra lại" trên portal sẽ được tự động provision hồ sơ và vào trang tổng quan.
3. **Học viên phản ánh "Đã bấm gửi lại nhưng không nhận được email"**:
   - Kiểm tra xem server có đang chạy ở chế độ `LOG-ONLY` (quên cấu hình `MAILER_IMPL=resend` hoặc thiếu `RESEND_API_KEY`) hay không.
   - Kiểm tra log server xem có lỗi gửi mail từ Resend (quota, invalid recipient).


## GitHub webhook endpoint — issue #421

- **Payload URL:** `https://api.<domain>/webhooks/github` (prod) / `https://api.staging.<domain>/webhooks/github` (staging).
- **Content type:** `application/json` **bắt buộc** — form-encoded bị 415 theo hợp đồng endpoint.
- **Secret:** giá trị `GITHUB_WEBHOOK_SECRET` đã đặt ở GitHub environment; chọn event cần nhận trong trang cấu hình webhook.
- **Kiểm tra:** sau khi thêm webhook, GitHub gửi delivery `ping` — kiểm tra trả 200 trong tab "Recent Deliveries". Secret chưa set ⇒ endpoint trả 503 `GITHUB_WEBHOOK_DISABLED` (tính năng tắt, không ảnh hưởng phần khác).
- **Tên biến:** secret Actions/environment là `GH_WEBHOOK_SECRET` (GitHub Actions cấm tên secret bắt đầu `GITHUB_`); binding Worker là `GITHUB_WEBHOOK_SECRET`.
- Đặt secret ở **cả hai** environment (production và staging):
  ```bash
  gh secret set GH_WEBHOOK_SECRET --env production
  gh secret set GH_WEBHOOK_SECRET --env staging
  ```

## Student Invitation & Multi-Org (Migration 0025) — issue #263

- **Migration file:** `packages/db/src/migrations/0025_spotty_betty_ross.sql`
- **Schema changes:**
  1. `student_invitation`: Bảng mới lưu trữ lời mời học viên (`id`, `org_id`, `inviter_user_id`, `email`, `status`, `created_at`, `updated_at`).
  2. Partial unique index `student_invitation_org_email_pending_uq` trên `(org_id, lower(trim(email))) WHERE status = 'pending'` chống spam duplicate lời mời pending.
  3. Drop index `student_email_uq` (toàn cục) và tạo index `student_org_email_uq` scoped theo `(org_id, lower(trim(email)))` cho phép học viên học cùng lúc nhiều tổ chức (multi-org).
- **Rollback safety:** Forward-only. Dữ liệu `student_invitation` cascade delete theo tổ chức/người dùng.

## Rollback safety: migrations 0026–0032 (additive-only)

Tất cả các migration từ 0026 đến 0032 đều **additive-only** — chỉ thêm cột
nullable/có DEFAULT hoặc tạo bảng mới, không sửa/xóa cột hay bảng hiện có:

- **0026** (`0026_legal_master_chief.sql`): thêm 6 cột nullable vào `student`
  (trường khảo sát onboarding — `exam_interest`, `target_score`,
  `learning_goals`, `learning_goals_note`, `daily_study_hours`,
  `onboarding_completed_at`).
- **0027** (`0027_unknown_lizard.sql`): thêm `assignment_prompt.image_url`
  (`text DEFAULT '' NOT NULL`).
- **0028** (`0028_salty_purifiers.sql`): thêm
  `assignment_prompt.option_bank` (`text DEFAULT '[]' NOT NULL`) — file
  migration có ghi chú deploy-order: chạy migration trước worker mới.
- **0029** (`0029_marvelous_vapor.sql`): tạo bảng `assignment_test` +
  `assignment_test_part` (unique `(test_id, part)`) cho full-test builder.
- **0030** (`0030_previous_drax.sql`): tạo bảng `quiz_attempt` (unique
  `(assignment_id, student_id)` — 1 lượt làm bài mỗi lượt giao) cho luồng học
  viên làm bài trên student portal.
- **0031** (`0031_classy_victor_mancha.sql`): thêm `quiz_attempt.essay`
  (`text DEFAULT '' NOT NULL`) cho bài viết Writing (#304).
- **0032** (`0032_mature_saracen.sql`): thêm 5 cột nullable `media_*` vào
  `quiz_attempt` cho bài nói Speaking (#305).
- **0033** (`0033_adorable_felicia_hardy.sql`): thêm
  `quiz_attempt.grade_scores` (text JSON nullable), `grade_feedback`
  (`text DEFAULT '' NOT NULL`), `graded_at` (integer nullable) cho giáo viên
  chấm bài Writing/Speaking (#319). **DEPLOY ORDER**: migration phải chạy
  TRƯỚC worker; worker mới select cột `grade_*` ở `loadSnapshot` (mọi trang
  giáo viên) và ở select full `quiz_attempt` (màn làm bài/kết quả học viên)
  — thiếu cột thì các trang đó trả 500, trong khi `/readyz` vẫn xanh vì probe
  không kiểm cột.
- **0035** (`0035_ambiguous_freak.sql`): tạo bảng `quiz_attempt_annotation`
  (highlight + ghi chú giáo viên trên bài Writing, FK cascade theo
  `quiz_attempt`, #332). **DEPLOY ORDER**: migration chạy TRƯỚC worker; worker
  mới query bảng này ở GET `/api/grading/:attemptId` và summary học viên đã
  chấm — thiếu bảng thì trả 500, `/readyz` không phát hiện. Rollback code:
  bảng còn sót vô hại, không có bước hoàn tác dữ liệu.

Hệ quả rollback (worker rollback = redeploy commit cũ theo procedure
"Rollback code"):

- Code cũ không đọc/ghi bất kỳ cột hoặc bảng nào ở trên, nên việc bảng/cột mới
  còn sót lại trong D1 sau rollback là vô hại — **không có bước hoàn tác dữ liệu**.
- Mọi migration đều forward-only: không DROP, không sửa file migration đã apply.
- Chiều ngược lại mới rủi ro: worker mới cần bảng của 0029/0030 (và cột của
  0028) — deploy thiếu migration làm `/readyz` trả 503 vì probe tự sinh danh
  sách object bắt buộc từ schema barrel
  ([apps/server/src/routes/readiness.ts](../apps/server/src/routes/readiness.ts)).
  Alchemy apply migration trong cùng deploy; nếu tách bước, chạy migration
  trước worker (deploy-order note trong header file 0028/0029).
- Dữ liệu `quiz_attempt` / `assignment_test` cascade delete theo org /
  assignment / student; rollback worker không đụng tới dữ liệu này (chỉ
  procedure restore Time Travel mới ảnh hưởng).

## Speaking media storage (R2 + migration 0032) — issue #305

Bài nói Speaking của học viên (1 file audio/video ≤ 50 MB mỗi lượt làm bài)
lưu trong bucket R2 private `media`, bind vào Worker server dưới tên `MEDIA`
([packages/infra/alchemy.run.ts](../packages/infra/alchemy.run.ts)). Worker
là đường duy nhất đọc/ghi bucket, qua `/api/student/attempts/:id/media`.

### Preflight (release đầu tiên có #305)

1. **Bật R2 trên tài khoản Cloudflare** (Dashboard → R2 → Purchase/Enable,
   free tier). Chưa bật thì `alchemy deploy` fail ở bước tạo bucket. Cần cả
   cho `alchemy dev` local (bucket local tạo ở lần chạy đầu).
2. **Quyền token**: `CLOUDFLARE_API_TOKEN` của operator và của GitHub
   environment (prod + staging, xem "Automated production deploy") phải có
   quyền **Workers R2 Storage: Edit**. Thiếu quyền thì CI deploy fail giữa
   chừng sau khi đã đổi một phần resource.
3. **Diễn tập trên staging trước** (`deploy-staging.yml`), rồi mới prod.
4. **Backup D1** trước khi apply migration `0031_classy_victor_mancha.sql` +
   `0032_mature_saracen.sql` (theo quy trình Time Travel ở mục "D1 ledger").
   0031 thêm `quiz_attempt.essay` (`text DEFAULT '' NOT NULL`, #304); 0032 gồm
   5 câu `ALTER TABLE quiz_attempt ADD` cột nullable `media_key`, `media_name`,
   `media_type`, `media_size`, `media_uploaded_at`.

### Post-deploy

- `/readyz` chỉ kiểm bảng và index, **không kiểm cột**. Chạy thêm
  `SELECT media_key FROM quiz_attempt LIMIT 0` trên D1 của stage vừa deploy;
  lỗi "no such column" là NO-GO (mọi màn làm bài/kết quả sẽ 500). Tương tự
  cho release chấm bài (#319): chạy
  `SELECT grade_scores, grade_feedback, graded_at FROM quiz_attempt LIMIT 0`.
- Bucket private: `wrangler r2 bucket list` thấy mỗi stage có bucket riêng
  (staging không dùng chung bucket prod), và
  `wrangler r2 bucket dev-url get <tên bucket>` báo dev URL **tắt**. Không bật
  public domain cho bucket này.
- Smoke: học viên mở một đề Speaking, tải 1 file mp3 nhỏ, reload thấy file
  còn, nộp bài, màn kết quả "Nghe lại bài nói" phát được.

### Cửa sổ deploy và rollback

- Field `skill`/`media` mới của summary là optional: bundle student mới +
  server cũ chạy được. Bundle cũ đang mở + server mới có thể lỗi parse ở màn
  kết quả cho tới khi học viên reload (cùng cửa sổ đã chấp nhận ở #304).
- Rollback code an toàn: code cũ không đọc cột `media_*` và không bind
  `MEDIA`; cột và bucket còn sót lại là vô hại. Migration forward-only.
- Thiếu binding `MEDIA` (bucket chưa tạo) thì các route media trả 503, không
  ảnh hưởng Reading/Listening/Writing; đề Speaking không nộp được cho tới khi
  bucket có.
- Object mồ côi (Worker bị huỷ giữa upload và ghi DB, lệnh xoá best-effort
  lỗi, hoặc cascade xoá lượt giao/học viên) không tự dọn ở v1. Không dùng
  lifecycle rule theo prefix `quiz-media/` — nó xoá cả bài đã nộp; dọn bằng
  job đối chiếu với `quiz_attempt.media_key` (follow-up).

## SePay go-live (`my.sepay.vn` Webhooks + API v2) — issue #320

Tuition transfer matching (#320) uses standard SePay (`my.sepay.vn`) instead of Bank Hub, and ships disabled by default: with `SEPAY_WEBHOOK_SECRET` blank, `getSepay()` returns `undefined` and bank-link / webhook routes answer `503 SEPAY_DISABLED` (UI shows "Chưa bật"). Enabling is a per-stage operation.

### Checklist cấu hình production / staging

1. Trên `my.sepay.vn` (đã liên kết sẵn tài khoản ngân hàng nhận học phí):
   - Vào **Tích hợp / Integrations → Webhooks → Thêm Webhook**:
     - **URL nhận Webhook:**
       - Production: `https://api.msmy.io.vn/webhooks/sepay`
       - Staging: `https://api.staging.teacheros.io.vn/webhooks/sepay`
     - **Sự kiện:** `Tiền vào` (`Money in` / `In_only`).
     - **Content-Type:** `application/json`, bật **Tự động thử lại (Auto retry)**.
     - **Điều kiện lọc:** chọn tài khoản ngân hàng nhận học phí (nếu bật lọc theo VA trên `my.sepay.vn`, SePay sẽ không đẩy webhook với giao dịch thiếu `TKP<va>` — các giao dịch đó chỉ vào qua nút **Đối soát**; để webhook tự gạch nợ cả trường hợp phụ huynh gõ thiếu `TKP<va>`, gắn điều kiện lọc theo **tài khoản ngân hàng gốc** và để server tự lọc theo VA + mã hóa đơn của tổ chức); khuyến nghị bật **Nhận diện mã thanh toán** tiền tố `MSMY` dài **8 ký tự sau tiền tố** (tổng 12 ký tự `MSMYxxxxxxxx`, gồm chữ + số, hoặc để trống để server tự trích `MSMY...` / legacy `TOS...` không phân biệt hoa thường, kể cả khi dính liền `TKPMMYMSMY...`, `SEVQRTKPMMYMSMY...`, `TKPMMYTOS...`).
     - **Xác thực:** chọn **`HMAC-SHA256`** (`X-SePay-Signature` + `X-SePay-Timestamp`) và copy **Secret Key** ngay lúc tạo (chỉ hiện đầy đủ 1 lần).
   - *(Tùy chọn cho nút Đối soát)* Vào **Cấu hình công ty → API Access → + Thêm API** tạo **API Token** (64 ký tự).
2. Đặt secret/var trên **GitHub Environment** của từng stage (`production` hoặc `staging`, tách riêng — không đặt ở mức Repository):
   - `gh secret set SEPAY_WEBHOOK_SECRET --env <stage>`
   - `gh secret set SEPAY_API_TOKEN --env <stage>` *(tùy chọn; thiếu thì nút Đối soát báo `503 SEPAY_RECONCILE_DISABLED`)*
   - `gh variable set SEPAY_API_BASE_URL --env staging --body "https://userapi-sandbox.sepay.vn/v2"` *(chỉ cần nếu staging dùng SePay Test mode; production mặc định `https://userapi.sepay.vn/v2`)*
   - `deploy.yml` và `deploy-staging.yml` tự truyền 3 biến này sang `alchemy deploy`; không đặt tay trên Cloudflare Dashboard vì lần deploy CI kế tiếp sẽ ghi đè.
3. **Migration `0100` (`org_bank_link.va_code` — additive):** `0100_smooth_metal_master.sql` chỉ chạy `ALTER TABLE org_bank_link ADD va_code text DEFAULT '' NOT NULL;`. Trước khi deploy production, ghi lại bookmark **D1 Time Travel** (hoặc `wrangler d1 export … --remote`). Vì probe `/readyz` (`apps/server/src/routes/readiness.ts`) kiểm khớp chính xác tổng số cột schema, không lùi riêng Worker về bản trước `0100` trên D1 đã migrate và tuyệt đối không `DROP COLUMN` thủ công (`d1_migrations` đã ghi nhận `0100`).
4. Bấm **Test send** trên `my.sepay.vn` (gửi `id: 0`) để xác nhận server trả `200 {"success": true}`.
5. Mở trang Hồ sơ (`https://lms.<domain>/teacher/profile`, card **SePay — Nhận học phí qua chuyển khoản**), chọn ngân hàng, nhập **Số tài khoản gốc** (hoặc số VA độc lập nếu dùng BIDV/OCB/MSB/KienLongBank), nhập **Mã VA theo nội dung (TKP, tùy chọn)** (VD: `MMY` → QR/hướng dẫn tự thêm tiền tố `TKPMMY` trước mã `MSMYxxxxxxxx`), nhập **Chủ tài khoản**, bấm **Lưu tài khoản**.
6. Smoke sau bật: tạo 1 phiếu học phí thử → mở QR (kiểm tra `acc` là STK gốc, nội dung `TKPMMY MSMYxxxxxxxx`, riêng VietinBank có thêm `SEVQR `) → chuyển khoản thật một số tiền nhỏ → phiếu cập nhật `Thu một phần` / `Đã thu` trong ≤ 1 phút; bấm nút **Đối soát** xác nhận trả `{scanned, matched, unmatched}`.
7. Rollback tính năng: xóa/để rỗng `SEPAY_WEBHOOK_SECRET` trên GitHub Environment rồi redeploy → route ngân hàng trở về `503 SEPAY_DISABLED`, không cần revert migration `0100`.

### Lưu ý vận hành

- SePay tự retry webhook tối đa 7 lần theo Fibonacci (~33 phút) khi gặp lỗi mạng, timeout hoặc HTTP khác 200/201; nếu quá 33 phút vẫn thất bại, có thể bấm **Replay** trên `my.sepay.vn` hoặc bấm nút **Đối soát** trên app (quét 7 ngày gần nhất qua `GET /v2/transactions`, chống trùng 2 tầng theo `provider_txn_id` và fingerprint `reference_code + amount + transaction_date`).
- Khi giáo viên cấu hình **Mã VA theo nội dung** (`vaCode`, VD: `MMY`), cả webhook lẫn nút **Đối soát** ưu tiên khớp các giao dịch có `subAccount`/`va` khớp `MMY` hoặc `TKPMMY` (fallback tìm `(SEVQR)TKPMMY` trong nội dung nếu `subAccount` rỗng). Khi `subAccount`/`va` rỗng và thiếu tiền tố `TKP<va>` (do phụ huynh tự gõ nội dung), giao dịch vào đúng STK gốc vẫn được khớp/ghi nhận nếu mã thanh toán trùng một hóa đơn thuộc chính tổ chức đó (kể cả ghi nhận `invoice_paid` vào hàng đợi khi hóa đơn đã thu đủ), trong khi tiền cá nhân không mã, mã lạ, mã của tổ chức khác hoặc giao dịch mang `subAccount` thuộc VA khác vẫn bị lọc bỏ. Các STK cũ trong `past_bank_account_xids` đang được tổ chức khác (hoặc chính tổ chức) liên kết active cũng được bỏ qua để tránh ghi chéo sổ.
- Nếu giáo viên dùng ngân hàng BIDV cá nhân/hộ KD, OCB, MSB hoặc KienLongBank mà không dùng VA TKP, nhập **số tài khoản ảo (VA)** vào ô **Số tài khoản** trên `/teacher/profile` và để trống **Mã VA theo nội dung**.

## Built-in vocabulary library (migration 0037) — issue #361

- **Deploy order bắt buộc:** Chạy `db:migrate:deploy` (migration `0037`) **TRƯỚC** khi deploy worker (`snapshot` giáo viên và các route `/api/kernel/vocab-library/*`, `/api/student/vocab/*` đọc các bảng `vocab_library_*` cùng 2 cột `vocab_deck.source_library_deck_id` và `vocab_word.audio_url`).
- **Release train:** `vocabSessionCardSchema` thêm trường `hasAudio` với `.strict()` → `apps/server` và `apps/student` **BẮT BUỘC deploy cùng một bước** (`pnpm alchemy deploy`); không promote riêng lẻ từng gói.
- **Seed dữ liệu thư viện (20 khóa / 968 bài / 10.160 từ):** Xem hướng dẫn chi tiết và **Gate Giấy phép PROD** tại [`packages/db/scripts/README-seed-vocab-library.md`](../packages/db/scripts/README-seed-vocab-library.md). Trên **Staging**, `.github/workflows/deploy-staging.yml` tự động nạp và kiểm chứng (`--d1 --d1-stage staging --if-needed --verify`) sau bước `/readyz` trên mỗi lần deploy. Trên **Production**, việc nạp dữ liệu bị chặn cơ học (`assertNonProdD1Database` và `scripts/ci-workflow.test.mjs`) cho tới khi chủ sở hữu dự án xác nhận quyền sử dụng nội dung bằng văn bản (Open Question 1).

## Independent vocab hub & suggestions (migration 0038) — issue #363

- **Recreate bảng `vocab_deck` (`0038_wise_blizzard.sql`):** SQLite không hỗ trợ `ALTER COLUMN ... DROP NOT NULL`, nên migration `0038` thực hiện chuỗi `PRAGMA foreign_keys=OFF → CREATE TABLE __new_vocab_deck → INSERT SELECT → DROP TABLE vocab_deck → ALTER TABLE RENAME → PRAGMA foreign_keys=ON → CREATE INDEX` (cùng tạo bảng mới `vocab_suggestion`).
- **Diễn tập, Backup & Thời điểm chạy:** Bắt buộc diễn tập trên bản sao dữ liệu Staging trước khi lên Production; **backup/export D1 (hoặc ghi lại bookmark Time Travel)** trước khi apply `0038` trên PROD; chạy trong khung giờ thấp điểm (off-hours) vì cửa sổ ms-level giữa `DROP` và `RENAME` là forward-only, không rollback.
- **Deploy order & Release train:**
  1. Chạy `db:migrate:deploy` (`0038`) **TRƯỚC** khi deploy worker.
  2. Deploy `apps/server` trả trường optional `vocabSuggestions` trong kernel snapshot **TRƯỚC** (hoặc đồng thời trong cùng lượt `pnpm alchemy deploy`) với `apps/web` và `apps/student`.
  3. Mặc dù `vocabOverviewSchema` và `vocabOverviewDeckSchema` dùng `.catch()` fallback cho client mới đọc payload cũ, `apps/server`, `apps/web`, và `apps/student` vẫn phải đi cùng một release train để tránh bundle cũ `.strict()` từ chối trường `suggestions` mới.

## Student full vocabulary courses (migration 0039) — issue #366

- **Recreate bảng `vocab_card` (`0039_ambiguous_prowler.sql`):** Bỏ ràng buộc `FOREIGN KEY (word_id) REFERENCES vocab_word(id)` bằng chuỗi `PRAGMA foreign_keys=OFF → CREATE TABLE __new_vocab_card → INSERT SELECT → DROP TABLE vocab_card → ALTER TABLE RENAME → PRAGMA foreign_keys=ON → CREATE INDEX` (giữ nguyên `FOREIGN KEY (student_id) REFERENCES student(id) ON DELETE cascade` và 3 index) để `vocab_card.word_id` trỏ được tới cả `vocab_word.id` lẫn `vocab_library_word.id` (`libword-*`).
- **Diễn tập, Backup & Thời điểm chạy:** Ghi lại bookmark D1 Time Travel / backup trước khi apply `0039` trên PROD; chạy trong khung giờ thấp điểm (off-hours).
- **Deploy order & Release train:**
  1. Chạy `db:migrate:deploy` (`0039`) **TRƯỚC** khi deploy worker để học viên học bài thư viện (`libdeck-*`) không gặp lỗi khóa ngoại `SQLITE_CONSTRAINT_FOREIGNKEY`.
  2. Deploy đồng bộ `apps/server`, `apps/web`, và `apps/student` trong cùng một release train (vì `vocabStudentProgressDeckSchema` thêm trường `className` trên response `.strict()`).


## Library part groups (migration 0044) — issue #420/#424

- **Migration `0044_library_part_groups.sql` chỉ `ADD COLUMN`:** `ALTER TABLE library_test_part ADD groups text DEFAULT '[]' NOT NULL` — thuần thêm cột có default, không recreate bảng, không cần khung giờ thấp điểm.
- **Backup:** Ghi lại bookmark D1 Time Travel (hoặc backup/export D1) trước khi apply `0044` trên PROD.
- **Deploy order bắt buộc:** Chạy `db:migrate:deploy` (`0044`) **TRƯỚC** khi deploy worker — route admin `PUT /api/admin/library/tests/:testId/parts/:part` ghi cột `groups` ngay khi bundle mới lên.
- **Deploy skew — strict DTO (red-team A2/F3):** `libraryPartDtoSchema` và `libraryPartUpsertSchema` đều `.strict()` với key `groups` → worker server (`apps/server`) và bundle admin (`apps/admin`) **PHẢI cùng một release train** (precedent #304): alchemy deploy cả hai trong cùng một lần deploy; **reload tab admin sau deploy** (tab cũ strict-reject DTO mới → trang sửa đề báo lỗi; tab cũ bấm lưu trước khi reload sẽ bị 400/last-write-wins). Nếu rollback worker về pre-#420, phải rollback/hạ admin cùng lúc — admin mới gửi `groups` làm server cũ 400 mọi lần lưu part. Migration là `ADD COLUMN` nên rollback worker **không phá** dữ liệu `groups` đã ghi.
- **Deploy skew — groups corrupt guard (#425):** 2 key strict mới — `groupsCorrupt` (DTO part) và `discardCorruptGroups` (upsert) — rơi cùng ràng buộc release train ở trên. **Server mới + tab admin cũ:** server emit thêm `groupsCorrupt` vào DTO part, tab admin cũ schema `.strict()` sẽ reject response → trang sửa đề lỗi — **reload tab admin sau deploy, giống dòng trên**. **Admin mới + server cũ:** DTO parse OK nhờ `groupsCorrupt` có `.default(false)`, nhưng bấm «Lưu đè nhóm hỏng» gửi `discardCorruptGroups` → server cũ 400 (strict-reject) — rollback worker về pre-#425 phải hạ admin đồng thời. Chỉ dùng nút «Lưu đè nhóm hỏng» sau khi cả worker lẫn admin cùng bản mới.
- **Render contract (red-team S7):** `questions[].explanation` và `groups[].instruction` là rich text — mọi render site tương lai (PR3 web học viên) **PHẢI** dùng `RichTextBody` (DOMPurify, sink `dangerouslySetInnerHTML` duy nhất tại `packages/ui/src/lib/rich-text-sanitize.ts`); không dùng `dangerouslySetInnerHTML` trực tiếp.

## Admin console go-live (plan #413)

Cổng quản trị Cô Mỹ Dạy Tiếng Anh (`apps/admin`) được mount tại
`https://lms.<domain>/platform` (staging: `https://lms.staging.teacheros.io.vn/platform`;
domain cũ `https://admin.<domain>` trả 301 sang `https://lms.<domain>/platform`;
link cũ tới các trang của cổng quản trị dưới `https://lms.<domain>/admin/*` trả 302 sang cùng đường dẫn dưới `/platform`, danh sách ở `FORMER_CONSOLE_ROUTE_OWNERS` trong `apps/lms/src/routes-matcher.ts`; phần còn lại của `/admin` là khu chủ trung tâm;
dev cục bộ đi qua unified LMS port 8001 hoặc riêng 8004) và API của nó nằm ở `/api/admin` trên Worker API,
ngoài kernel tree.

### Binding bắt buộc

| Binding | Giá trị production | Ghi chú |
| --- | --- | --- |
| `ADMIN_ORIGINS` | `https://lms.<domain>` | Có default từ `APP_DOMAIN` (`alchemy.run.ts`); giá trị explicit thiếu `lmsOrigin` fail loud khi deploy |
| `ADMIN_EMAILS` | danh sách email phân tách dấu phẩy | **KHÔNG có default** — rỗng (không set) = không ai là admin; truyền từ `vars.ADMIN_EMAILS` trên cả `staging` và `production`; so khớp lowercase trong `requireAdmin` ở MỖI request (gỡ email khỏi danh sách là mất quyền ngay) |
| `TEACHER_EMAILS` | danh sách email phân tách dấu phẩy | **Bắt buộc trên production** (`resolveTeacherEmails` ném lỗi khi deploy nếu rỗng); ở môi trường khác rỗng = không giới hạn. Kiểm lowercase mỗi request ở kernel (`bootstrapMiddleware`) và khi phân loại role lúc sign-up (#513) |
| `LIBRARY_AUDIO` | R2 bucket `library-audio` | Private bucket tạo trong `alchemy.run.ts`; thiếu binding → route audio trả 503 `LIBRARY_AUDIO_DISABLED` |
| `MATERIALS` | R2 bucket `materials` | Private bucket tạo trong `alchemy.run.ts` (kho tài liệu/học liệu theo buổi học); thiếu binding → route file trả 503 `MATERIALS_DISABLED` |
| `RECORDINGS` | R2 bucket `recordings` | Private bucket riêng tạo trong `alchemy.run.ts` (video recording Zoom reup), lifecycle tự xoá object sau 90 ngày và huỷ multipart upload dở sau 1 ngày; thiếu binding → route phát video trả 503 `RECORDINGS_DISABLED`, sync giữ link chia sẻ Zoom |

### Quy trình cấp admin đầu tiên

#### Đường A — Tài khoản Google Workspace / Gmail (khuyến nghị khi có hộp thư Google)

1. Đặt `ADMIN_EMAILS=<email-vận-hành>` trong môi trường deploy (GitHub Environment `vars.ADMIN_EMAILS`,
   không ghi vào file `.env` cho production) rồi deploy.
2. Người vận hành mở `https://lms.<domain>/login` và đăng nhập bằng **Google OAuth** với đúng email trong `ADMIN_EMAILS`; role `admin` được cấp tự động theo allowlist (trên unified origin, `POST /api/auth/sign-up/email` chặn `403 ROLE_SIGNUP_FORBIDDEN` đối với email thuộc `ADMIN_EMAILS`/`TEACHER_EMAILS` để chống đăng ký chiếm chỗ, và mọi email ngoài danh sách không thể nhận role admin).
3. Đảm bảo tài khoản có `email_verified = 1` (Google OAuth xác thực sẵn) — `requireAdmin` đòi `email_verified` bên cạnh `role='admin'`.
4. Smoke: đăng nhập tại `https://lms.<domain>/login` → tự điều hướng sang `https://lms.<domain>/platform`, shell hiện mục
   "Thư viện đề" và `GET /api/admin/me` trả 200.

#### Đường B — Tài khoản Email/Mật khẩu không dùng Google OAuth (hoặc không có hộp thư nhận mail)

1. Thêm email vào GitHub Environment `vars.ADMIN_EMAILS` (`gh variable set ADMIN_EMAILS --env <staging|production> --body "...,<email>"`) và deploy để Worker `server` nhận allowlist mới.
2. Đặt secret tạm thời `ADMIN_BOOTSTRAP_PASSWORD` (`>= 8` ký tự) trên GitHub Environment tương ứng (`gh secret set ADMIN_BOOTSTRAP_PASSWORD --env <staging|production>` — không truyền mật khẩu qua workflow input hay tham số CLI).
3. Chạy workflow thủ công **Provision Admin Account** (`.github/workflows/provision-admin.yml`) theo thứ tự `audit` → `dry-run` → `apply` (với production bắt buộc `confirm_prod=prod`; bước `apply` băm scrypt bằng `better-auth/crypto`, gắn `role='admin'`, `email_verified=1`, thu hồi toàn bộ phiên cũ và verify lại bản ghi).
4. Xóa ngay secret tạm thời (`gh secret delete ADMIN_BOOTSTRAP_PASSWORD --env <staging|production>`) và kiểm tra đăng nhập bằng Email/Mật khẩu tại `https://lms.<domain>/login`.

**Tài khoản thử nhiều vai trò (chỉ staging):** workflow `.github/workflows/staging-test-accounts.yml` tạo hoặc khóa danh sách email cố định trong `packages/auth/src/staging-test-account-list.ts`.

1. Thêm email quản trị và giáo viên thử vào cuối `ADMIN_EMAILS` / `TEACHER_EMAILS` của Environment `staging`, đặt secret `STAGING_TEST_ACCOUNT_PASSWORD` (ít nhất 24 ký tự ngẫu nhiên), rồi deploy lại staging để Worker nhận danh sách mới.
2. Chạy `gh workflow run staging-test-accounts.yml --ref develop -f mode=apply`. File phải có trên `main` thì GitHub mới cho chạy; Environment `staging` chỉ nhận ref `develop` và `staging`.
3. Diễn tập lời mời nhân sự: email thử không nhận được thư, nên sau khi mời hoặc gửi lại, chạy `-f mode=invitation-links`. Mã trong link của lời mời đang chờ được thay bằng `HMAC-SHA256(mật khẩu thử, "staff-invitation:<id lời mời>")` dạng base64url. Mã không xuất hiện trong log.
4. Khi xong: chạy `-f mode=disable`, xóa secret, gỡ email thử khỏi hai biến rồi deploy lại staging.

**Diễn tập gộp giáo viên vào trung tâm (chỉ staging):** cùng workflow, thêm ba chế độ `merge-*`. Trước đó mọi tài khoản thử phải đăng nhập được, ba giáo viên thử đã vào `/` một lần để có không gian riêng, và `rehearsal-owner-a` đang là chủ của đúng một trung tâm đang mở. Script kiểm lại chủ sở hữu trong cơ sở dữ liệu và dừng trước câu ghi đầu tiên nếu có ai khác ở đó.

1. `-f mode=merge-seed -f merge_size=all`: điền trung tâm và không gian của giáo viên. `real` là `rehearsal-teacher-a`, `large` là `rehearsal-teacher-b`, `one-student` là `rehearsal-teacher-c`. Chạy lại chỉ thêm dòng còn thiếu; giáo viên đã gộp thì bị từ chối. Log có số dòng, khối lượng hoàn tác và các điểm chặn, trừ các điểm chặn phụ thuộc cấu hình nhận đăng ký (xem ở `/platform`).
2. `-f mode=merge-snapshot`: tạo artifact `merge-snapshot-<run id>` (giữ 3 ngày) chỉ gồm mã dòng của nơi thử, mã băm từng ô và số đếm. Đừng dùng ứng dụng trong lúc chụp, và đừng đổi `STAGING_TEST_ACCOUNT_PASSWORD` giữa hai lần chụp.
3. `-f mode=merge-seed-late -f merge_size=real`: sau khi gộp và mở khóa, thêm việc của những ngày sau đó để hoàn tác nặng hơn lúc gộp.
4. So hai bản chụp ở máy cá nhân, không cần quyền Cloudflare:

   ```bash
   gh run download <run id> --dir <thư mục ngoài repo>
   pnpm --filter @teacher-os/auth exec tsx ../../apps/server/scripts/merge-rehearsal-compare.ts <trước.jsonl> <sau.jsonl> \
     --ignore '*#rehearsal-late-' --ignore 'vocab_deck+' --ignore 'vocab_word+'
   ```

   Dùng đường dẫn tuyệt đối. Bỏ các `--ignore` nếu không chạy bước 3: hai dòng sau bỏ qua bản sao bộ từ mà lần hoàn tác tạo cho học viên về cùng giáo viên. Còn dòng `UNEXPLAINED` thì lệnh lỗi. Dòng `Changed outside the test organizations` nghĩa là dữ liệu của nơi khác đã đổi; staging đang có người dùng thì tìm hiểu trước khi bỏ qua bằng `--ignore '<bảng>@others'`.

Dữ liệu mẫu không có file thật trên R2: tài liệu, bản ghi âm bài nói và file đề nhập đều trỏ tới chỗ trống. Muốn thử file thật thì tải lên qua ứng dụng.

**Thử tính nguyên tử của `db.batch` trên D1 staging (bắt buộc trước khi gộp giáo viên nào vào trung tâm):** đăng nhập `/platform` của staging bằng tài khoản super admin, mở Console của trình duyệt và chạy:

```js
await (await fetch("https://api.<staging-domain>/api/admin/org-merge/batch-atomicity-probe", { method: "POST", credentials: "include" })).json()
```

Kết quả phải là `{ batchRejected: true, rowsLeft: 0, atomic: true }`. Khác đi thì dừng: không được dùng công cụ gộp. Route chỉ tạo dòng `organization` do nó tự đặt tên và tự dọn; nó trả `404` ở production và local vì chỉ mở khi `BETTER_AUTH_COOKIE_PREFIX` khác rỗng.

### Single-org allowlist giáo viên (`TEACHER_EMAILS`, #513)

1. **Hard Gate kiểm tra trước khi deploy production (#513, #524):** chạy truy vấn đọc `SELECT id, email, email_verified, created_at FROM user WHERE role = 'teacher';` trên D1 production để đối chiếu chính xác địa chỉ email và trạng thái xác thực của chủ app. **Bắt buộc tài khoản đưa vào `TEACHER_EMAILS` phải đã tồn tại (`role = 'teacher'`) VÀ có `email_verified = 1`** trước khi deploy (vì `bootstrapMiddleware` đòi `session.emailVerified === true` và trả 403 `ACCOUNT_TEACHER_EMAIL_UNVERIFIED` nếu chưa xác thực nhằm chống đăng ký chiếm chỗ). Nếu tài khoản chủ app trên D1 đang có `email_verified = 0`, chủ app phải xác thực qua email (hoặc nếu cập nhật `UPDATE user SET email_verified = 1` thủ công trên D1 thì bắt buộc chạy kèm `DELETE FROM session WHERE user_id = '<id>';` để thu hồi mọi session cũ trước khi mở gate).
2. Đặt biến `TEACHER_EMAILS` trên GitHub Environment `production` (`gh variable set TEACHER_EMAILS --env production --body "<email-chủ-app>"`, hoặc truyền trong môi trường deploy) khớp đúng email đã `email_verified = 1` trong kết quả truy vấn. Nếu `TEACHER_EMAILS` rỗng trên `APP_DOMAIN=msmy.io.vn`, Alchemy fail-closed ngay lúc deploy. Các tài khoản `role = 'teacher'` khác (nếu có) sẽ bị chặn ở mỗi request bằng 403 `ACCOUNT_TEACHER_NOT_ALLOWED`; không xoá dữ liệu trong bước này.
3. **Rollback / đổi danh sách:** đổi hoặc bổ sung email trong binding `TEACHER_EMAILS` rồi deploy lại; có hiệu lực ngay ở request kế tiếp và không cần migration D1.
4. **Chủ trung tâm và giáo viên đứng lớp không cần có trong danh sách này:** super admin tạo trung tâm rồi gửi lời mời; người nhận vào được sau khi nhận lời mời. Người còn lời mời đang chờ (kể cả đã quá hạn) hoặc từng bị ngưng sẽ không được tự tạo không gian riêng, dù có trong danh sách: thu hồi lời mời nếu gửi nhầm.
5. **Nơi nhận mặc định:** khi một trung tâm được chọn làm nơi nhận mặc định, đăng ký từ website, học viên lạ và các script tự tìm trung tâm theo `TEACHER_EMAILS` đều vào trung tâm đó. Script vẫn ưu tiên mã trung tâm truyền tường minh; `LEAD_ORG_ID` rỗng vẫn tắt nhận đăng ký.

### Bucket `library-audio` (kho audio đề Listening)

- Bucket R2 riêng `library-audio` (tách khỏi `MEDIA` bài nói) — worker chỉ
  đọc/ghi qua adapter inject tại `/api/admin/library/tests/:id/parts/:slot/
  audio` (PUT upload / GET phát / DELETE dọn theo part, allowlist MIME
  MP3/M4A/WAV/AAC/OGG/WEBM, trần 50 MB).
- Xóa bộ đề/part phải dọn sạch object audio tương ứng; kiểm bằng cách GET
  lại URL audio sau khi xóa — phải trả 404.

### Kiểm domain custom

Sau deploy, xác nhận `https://lms.<domain>` gắn đúng Worker `lms` và các alias cũ (`app.`, `student.`, `admin.`) trả 301 về `https://lms.<domain>` (được kiểm tự động bởi bước `Smoke check LMS & legacy 301 redirects`),
certificates issue thành công, và session cookie
zone (`Domain=.<domain>`) hoạt động: đăng nhập admin tại `https://lms.<domain>/login` rồi gọi
`https://api.<domain>/api/admin/me` phải 200; một session teacher/student
gọi cùng endpoint phải 403 `ACCOUNT_NOT_ADMIN`.

## Bộ đề tự học theo lịch (migrations 0060–0061) — issue #533/#554

- **Pre-flight bắt buộc TRƯỚC khi merge `0061` vào `develop` (tự deploy staging) hoặc `main` (prod) (`study_pack_org_source_pack_uq`):** Vì `.github/workflows/deploy-staging.yml` và `.github/workflows/deploy.yml` tự động chạy `alchemy deploy` áp migration ngay khi push/merge, bắt buộc chạy truy vấn đọc trên D1 trước khi promote:
  ```sql
  SELECT org_id, source_pack_id, COUNT(*) AS cnt
  FROM study_pack
  WHERE source_pack_id IS NOT NULL
  GROUP BY org_id, source_pack_id
  HAVING COUNT(*) > 1;
  ```
  Kết quả phải trả `0` dòng. Nếu phát hiện cặp `(org_id, source_pack_id)` trùng (đặc biệt khi bản dư đã từng gán vào lớp nên bị `class_study_pack.pack_id` khóa `ON DELETE restrict`), giữ lại 1 bản chính và tách liên kết các bản dư bằng lệnh không xóa lịch sử lớp học:
  ```sql
  UPDATE study_pack SET source_pack_id = NULL WHERE id = '<id-ban-clone-du>';
  ```
- **Tính chất forward-only của `0060_study_pack.sql` — KHÔNG revert riêng Worker về trước `#533` (`0060`):**
  1. *Lộ sớm bài chưa đến giờ mở cho học viên:* Worker trước `0060` không có `visibleAssignmentFilter(now)` (`available_at IS NULL OR available_at <= now` tại `apps/server/src/lib/assignment-visibility.ts`) cũng như kiểm tra `available_at` trong `loadOwnedAttemptWithSkill` (`apps/server/src/routes/student.ts`). Nếu code cũ đọc vào dữ liệu `0060`, mọi dòng `class_assignment` tạo sẵn có `available_at > now` sẽ hiển thị và cho phép làm/nộp bài sớm trên cổng học viên.
  2. *Rò rỉ vào snapshot giáo viên & trần 200 bài:* Code cũ không lọc `class_study_pack_id IS NULL` trong `loadSnapshot` (`apps/server/src/routes/snapshot.ts`) và `POST /api/classes/:id/assignments` (`apps/server/src/routes/kernel.ts`), cũng không lọc `library_ref IS NULL` trên `assignment_prompt`, khiến toàn bộ bài tự học tràn vào danh sách bài tập thủ công của lớp và ngân hàng đề.
  3. *Đổ `/readyz` (`503`):* `0060_study_pack.sql` đã `DROP COLUMN plan_item_id` và `DROP TABLE self_study_plan*` đồng thời thêm 4 bảng mới và 3 cột mới. Probe trong `apps/server/src/routes/readiness.ts` kiểm tra đủ `REQUIRED_OBJECTS` của bundle và khớp tổng cột `REQUIRED_COLUMN_TOTAL`, nên hạ riêng Worker về trước `0060` sẽ làm `/readyz` trả `503 {"ok":false}`.
- **Tương thích ngược của `0061` (`study_pack_org_source_pack_uq`):**
  - Migration `0061` chỉ thêm 1 unique index mới, không đổi bảng hay cột. Vì `PROBE_QUERY` trong `apps/server/src/routes/readiness.ts` lọc `name IN (SELECT value FROM json_each(REQUIRED_OBJECTS))` theo danh sách của chính bundle đang chạy, việc lùi Worker từ bản `#554` (`0061`) về bản `#533` (`0060`) vẫn giữ `/readyz` trả `200 {"ok":true}`.
  - **Tuyệt đối KHÔNG chạy `DROP INDEX study_pack_org_source_pack_uq` trên D1** khi lùi Worker về `0060`: sổ cái migration của D1 đã đánh dấu `0061` hoàn tất, nếu xóa index tay thì lần deploy kế tiếp không chạy lại `0061` và sẽ đánh trượt `/readyz` (`503`).
- **Hướng xử lý sự cố / Rollback an toàn:**
  - Ưu tiên **forward-fix** trên nhánh `>= 0060` (hoặc hủy các `class_study_pack` đang chạy qua UI/API để thu hồi các bài chưa đến giờ mở).
  - Nếu khẩn cấp bắt buộc khôi phục toàn bộ hệ thống về trước `#533` (`0060`), phải khôi phục đồng bộ D1 bằng **D1 Time Travel** về đúng bookmark trước khi chạy `0060` cùng lúc với việc hạ Worker và các bundle frontend.

## Ngân hàng tài liệu & buổi học thủ công (migrations 0065–0068) — issue #644/#649/#655/#663

- **Additive-only:** `0065` thêm cột nullable `student.entry_score`; `0066` tạo `material_folder`, `material`, `lesson_material`; `0067` tạo `class_session` và thêm `class.scheduling_mode` (`DEFAULT 'auto' NOT NULL`); `0068` tạo `syllabus_lesson_material`. Không đổi/xóa cột hay bảng cũ — nguồn sự thật là các file trong `packages/db/src/migrations/`.
- **Binding bắt buộc:** R2 bucket `materials` (binding `MATERIALS`, xem bảng binding ở "Admin console go-live") được tạo cùng deploy; khi `dry_run` kiểm plan không replace/delete bucket này.
- **Rollback:** không `DROP` tay các bảng/cột trên D1 khi lùi Worker (sổ cái `d1_migrations` đã ghi nhận, deploy sau sẽ không chạy lại). Ưu tiên forward-fix; Worker cũ không đọc `class_session`/`lesson_material` nên buổi thủ công và tài liệu theo buổi sẽ không hiển thị cho tới khi deploy lại bản mới.
- **Audit `lesson_material` mồ côi do holiday shift trước fix #659/#662:** chạy tay workflow `.github/workflows/audit-663.yml` (`workflow_dispatch`, chọn `staging`/`prod`; read-only, chỉ in số tổng hợp). Cleanup (`--apply`) không nằm trong workflow — chạy cục bộ theo hướng dẫn ở đầu `packages/db/scripts/audit-663-orphan-materials.ts`, và trên prod chỉ khi owner đã duyệt số liệu audit.

## Zoom thay Google Meet, nhóm bộ từ vựng (migrations 0075–0082) — issue #831/#832/#842

- **Hình dạng migration:** `0075`–`0077`, `0079`, `0080`, `0082` chỉ thêm cột/bảng/index (`0080` tạo `vocab_group` và cột `vocab_deck.group_id` `ON DELETE set null`). `0078` tạo `class_session_meeting` theo cột Google Meet, rồi `0081` recreate bảng đó (`PRAGMA foreign_keys=OFF → __new_class_session_meeting → INSERT SELECT → DROP → RENAME`) để bỏ các cột Google; `0082` thêm cột Zoom. Prod chưa từng có `0078` nên cả chuỗi chạy trên bảng rỗng; trên staging, dữ liệu link/ghi hình Google Meet cũ bị bỏ — dọn tay theo README "Zoom (Server-to-Server OAuth)". Nguồn sự thật là các file trong `packages/db/src/migrations/`.
- **Secret:** đặt `ZOOM_*` ở environment `production` trước khi deploy nếu muốn bật Zoom ngay (xem "Secret inventory"); thiếu secret thì Worker vẫn lên, tính năng Zoom tắt êm.
- **Rollback:** không lùi riêng Worker về bản trước `0075`. Probe `/readyz` (`apps/server/src/routes/readiness.ts`) so khớp **chính xác** tổng số cột của schema trong bundle, nên Worker cũ chạy trên D1 đã có cột mới sẽ trả `503`. Không `DROP` tay bảng/cột trên D1 (sổ cái `d1_migrations` đã ghi nhận); ưu tiên forward-fix.

## Unified LMS cutover, cron 06:00 VN & migrations 0083–0086

- **Cửa sổ cutover Unified LMS (`packages/infra/scripts/detach-legacy-worker-domains.ts`):** Lần deploy cutover đầu tiên gỡ custom domain `app./student./admin.<domain>` khỏi 3 Worker cũ (`web`, `student`, `admin`) *trước* khi `pnpm alchemy deploy` build và gắn lại vào Worker `lms`, tạo **downtime 3–10 phút** trên các domain cũ (các lần deploy sau script này là idempotent no-op). Nếu `alchemy deploy` lỗi giữa chừng sau bước detach, 3 domain cũ rơi vào trạng thái mồ côi cho tới khi re-run deploy thành công hoặc rollback. Trước khi cutover prod: sao lưu D1, xác nhận zone `msmy.io.vn` không có bản ghi DNS thủ công tại `lms`, chạy `Deploy Production` với `dry_run=true` trước (xác nhận 0 delete/replace trên D1/R2), và thực hiện ngoài giờ cao điểm (tránh giờ học buổi tối và sát mốc 06:00 VN).
- **Khóa tự đăng ký bằng mật khẩu cho `ADMIN_EMAILS` / `TEACHER_EMAILS` (`#908`):** Trên unified origin, `packages/auth/src/index.ts` chặn `POST /api/auth/sign-up/email` (trả `403 ROLE_SIGNUP_FORBIDDEN`) và mọi luồng tạo user ngoài Google OAuth callback unified cho các email nằm trong `ADMIN_EMAILS` hoặc `TEACHER_EMAILS`. Tài khoản mới thuộc allowlist chỉ có thể được khởi tạo qua **Tiếp tục với Google** tại `https://lms.<domain>/login`; tài khoản đã tồn tại vẫn đăng nhập bình thường.
- **Cron Trigger của Worker `server` (`packages/infra/alchemy.run.ts`, `apps/server/src/lib/scheduled.ts`):**
  - Đăng ký duy nhất 1 trigger `*/10 * * * *` mỗi stage để giữ gọn trên một lịch chung (hệ thống vận hành trên **Cloudflare Workers Paid**: 30s CPU mặc định/lượt cron, 10.000 subrequests, 128 MB RAM).
  - Tick trong khung `23:00–23:09 UTC` (`06:00 Asia/Ho_Chi_Minh`) chạy email digest nhắc hạn bài tập & tự học **trước** (`daily_deadline_reminder`, email-only, idempotent theo ngày, giãn nhịp `550ms/email` cho giới hạn 2 req/s của Resend; an toàn trên staging khi `MAILER_IMPL=log`) vì mỗi ngày chỉ có một tick và việc tải video có thể khiến runtime huỷ cả lượt. Tiếp theo, mọi tick 10 phút đều chạy email nhắc link buổi học Online trước 2 tiếng (`session_link_reminder`, email-only, idempotent theo `(classId, date, time, studentId)`, bỏ qua buổi chưa có link Zoom để tự gửi bù khi giáo viên bổ sung kịp giờ học, resolve mailer lazy khi có email cần gửi), rồi chạy bước dọn/phục hồi bản ghi `notification_record` kẹt ở trạng thái `queued` quá 15 phút (`runStuckNotificationRecoveryCron`: thu hồi ngay bản ghi quá `2h`/hết lượt/thiếu email hoặc hoàn tất thuần `in_app` tối đa `50`/tick, và tự thử gửi lại cửa sổ `[15m, 2h)` tối đa `15`/tick với `maxPasses: 1` + `25s` budget + đối chiếu quyền sống `session_link_reminder`, giữ nguyên `resend_epoch` và lazy `getMailer`). Cuối cùng mọi tick chạy `runRecordingSyncCron` (`apps/server/src/lib/zoom/session-zoom-service.ts`): xoá video R2 hết hạn, thử lại Trash bản gốc Zoom còn `pending`/`failed` (ghim theo `recording_zoom_meeting_uuid`), rồi lấy recording và reup lên bucket `recordings` trong trần `15s` REST / `60s` reup / `90s` tick budget với lease `3 phút`, tối đa `3` lần thử trước khi chuyển fallback link Zoom. Lỗi giữa các tác vụ được cô lập hoàn toàn. Sau deploy, xác nhận cron `*/10 * * * *` active trên Cloudflare Dashboard của Worker `server` và kiểm tra log lượt chạy 06:00 VN đầu tiên.
- **Hình dạng & Rollback migrations `0083`–`0086`:** Toàn bộ là **additive-only** (`0083` tạo `course_catalog_seed`, `course_category`, `course` + cột nullable `placement_test_submission.final_course_id`; `0084` thêm 2 cột nullable nhận xét tiêu chí trên `placement_test_submission`; `0085` thêm `assignment_prompt.groups` `DEFAULT '[]' NOT NULL`; `0086` thêm 3 cột `class.opening_*`, 2 cột nullable `notification_record.html_body`/`text_body` và index `notification_record_org_event_ref_idx` — nguồn sự thật trong `packages/db/src/migrations/`). Không lùi riêng Worker về bản trước `0083` trên D1 đã migrate vì `/readyz` (`apps/server/src/routes/readiness.ts`) so khớp chính xác tổng số cột; không `DROP` tay bảng/cột đã ghi trong `d1_migrations`, ưu tiên forward-fix.

## Tài liệu chung theo lớp & một lượt tự luyện đang làm (migrations 0087–0090) — issue #875/#880/#914

- **Hình dạng migration:** `0087` (backfill `assignment_prompt.groups` từ `library_test_part`) và `0089` (sửa câu trống Q5 đề Listening "history of bikes") chỉ `UPDATE` dữ liệu, idempotent; `0088` tạo bảng `class_material` (additive). Nguồn sự thật là các file trong `packages/db/src/migrations/`.
- **`0090` là migration xoá dữ liệu:** gom trùng các lượt `quiz_attempt` tự luyện `in_progress` cùng `(org_id, student_id, test_id)` — giữ lượt có nhiều nội dung nhất, **`DELETE` các lượt còn lại** — rồi tạo partial unique index `quiz_attempt_practice_in_progress_uq`. Các dòng bị xoá không khôi phục được bằng forward migration; sao lưu D1 (`wrangler d1 export … --remote`) hoặc ghi lại bookmark Time Travel trước khi promote, và rehearse trên staging trước.
- **Rollback:** `/readyz` lọc theo danh sách bảng/index/cột của chính bundle đang chạy, nên Worker cũ vẫn trả `200` trên D1 đã có `0088`–`0090`. Tuy vậy Worker trước #880 mở lượt tự luyện theo kiểu đọc-rồi-ghi, không có nhánh khôi phục xung đột unique ở `POST /api/student/practice/:testId/attempts`, nên race double-click sẽ trả lỗi thay vì resume. Không `DROP INDEX quiz_attempt_practice_in_progress_uq` tay (sổ cái `d1_migrations` đã ghi nhận `0090`); ưu tiên forward-fix, chỉ dùng D1 Time Travel khi cần khôi phục các lượt đã bị gom.

## Khóa trùng tên danh mục khóa học ở tầng DB (migration 0093) — issue #908

- **Hình dạng migration (`0093_orange_vin_gonzales.sql`):** Không xoá dữ liệu (non-destructive). Trước khi tạo 2 expression unique index `course_category_org_name_uq` (`(org_id, lower(trim(name)))`) và `course_org_category_name_uq` (`(org_id, category_id, lower(trim(name)))`), migration chạy 2 lượt `UPDATE` khử trùng bằng `rowid` (ưu tiên hậu tố ` (rn)` rồi rơi sang ` (#rowid)` / ` (#rowid-rn)` trong giới hạn 80/120 ký tự), giữ nguyên toàn bộ `id`, số bản ghi và FK từ `placement_test_submission.final_course_id`. Lưu ý SQLite `lower()` chỉ xử lý chữ cái ASCII; tầng ứng dụng giữ nguyên `normalizeCourseNameKey` cho Unicode tiếng Việt và gom khoảng trắng.
- **Rollback:** Chỉ thêm 2 unique index (không đổi bảng/cột) nên Worker cũ vẫn qua `/readyz` (`200`). Tuyệt đối không chạy `DROP INDEX course_category_org_name_uq` / `course_org_category_name_uq` tay trên D1 vì `d1_migrations` đã ghi nhận `0093`; ưu tiên forward-fix.

## Dọn dữ liệu đề Reading/Listening và backfill thư viện Reading (migrations 0091–0094) — issue #882/#884/#887

- **Hình dạng migration:** `0091` (sửa tiêu đề trùng của đề Reading "Investment in shares") và `0092` (khử trùng đề Listening "history of bikes", chuẩn hóa nguồn `Unknown`) chỉ `UPDATE` dữ liệu trên `library_test`, `library_test_part`, `assignment_test`, `assignment_prompt`, idempotent. `0094` backfill `collection`, `test_group` và `part` cho toàn bộ đề Reading trên 5 bảng bằng bảng trung gian `_tmp_reading_meta_*` / `_tmp_blocked_prompt_*` được tạo rồi `DROP` ngay trong cùng migration; không xoá bản ghi nghiệp vụ. `0093` đã mô tả ở mục trên. Nguồn sự thật là các file trong `packages/db/src/migrations/`.
- **Trước khi promote:** `0094` (~80 KB) ghi hàng loạt vào kho đề của mọi org; ghi bookmark Time Travel của D1 trước khi deploy.
- **Rollback:** Cả ba chỉ sửa giá trị cột đã tồn tại (không đổi schema) nên Worker cũ vẫn qua `/readyz`. Không tự `UPDATE` ngược trên D1 vì `d1_migrations` đã ghi nhận; ưu tiên forward-fix hoặc khôi phục từ bookmark Time Travel.

## Giao bài theo học viên, bài tập theo buổi & reup recording Zoom lên R2 (migrations 0095–0098) — issue #958/#998/#994

- **Hình dạng migration:** `0095` thêm cột `class_assignment.target_scope` (`DEFAULT 'class' NOT NULL`). `0096` chỉ `UPDATE`/`INSERT OR IGNORE`, không xoá bản ghi: chuyển sang `target_scope = 'selected'` các bài giao cả lớp (không thuộc study pack) mà có học viên active ghi danh trước ngày giao, không được cấp gói buổi sau đó, nhưng chưa có dòng `class_assignment_target`; rồi với bài còn `class` và có hạn nộp, gán bù target (`submitted_at` rỗng) cho học viên active của lớp active đã ghi danh hoặc được cấp gói buổi trong khoảng từ ngày giao đến hạn nộp. Học viên demo bị bỏ qua. `0097` thêm `class_assignment.session_date` kèm index `class_assignment_class_session_idx` và 4 cột trên `lesson_material` (`category` mặc định `lecture`, `source_title`, `source_page_start`, `source_page_end`). `0098` thêm 6 cột `recording_*` trên `class_session_meeting` (`recording_zoom_trash_status` mặc định `none`) và index `class_session_meeting_recording_expires_idx`. Nguồn sự thật là các file trong `packages/db/src/migrations/`.
- **`0096` gán bù cả bài đã quá hạn (chủ đích):** migration không lọc theo thời điểm hiện tại, nên bài đã qua hạn cũng nhận target chưa nộp; số "quá hạn chưa nộp" trên dashboard giáo viên có thể tăng ngay sau deploy. Báo trước cho giáo viên.
- **Trước khi merge vào `main`:** `0096` ghi hàng loạt trên mọi org — export D1 (`wrangler d1 export … --remote`) hoặc ghi bookmark Time Travel trước khi merge, và rehearse trên staging. Bucket `recordings` (binding `RECORDINGS`, xem bảng binding ở "Admin console go-live") được tạo cùng deploy; khi `dry_run` kiểm plan không replace/delete bucket này. Bổ sung scope Trash cloud recording cho app Zoom trước khi deploy (README "Zoom (Server-to-Server OAuth)"); thiếu scope thì bản gốc vẫn nằm trên Zoom và cron thử lại Trash mỗi giờ (#1004).
- **Rollback:** không lùi riêng Worker về bản trước `0095`. `0095`, `0097`, `0098` thêm cột vào bảng đã có, mà `/readyz` (`apps/server/src/routes/readiness.ts`) so khớp **chính xác** tổng số cột của các bảng trong bundle, nên Worker cũ trên D1 đã migrate sẽ trả `503`. Không `DROP` tay cột/index và không xoá tay target đã gán bù (`d1_migrations` đã ghi nhận); ưu tiên forward-fix, chỉ dùng export/Time Travel khi cần khôi phục dữ liệu `0096`. Không xoá bucket `recordings`: recording đã bị Trash trên Zoom thì bản R2 là bản duy nhất app còn phát được.

## Token MCP cho Claude Desktop & Google Antigravity (migration 0099; mở rộng Antigravity: 0 DB migration) — issue #1029

- **Hình dạng migration:** `0099` chỉ tạo bảng `mcp_token` và hai index `mcp_token_hash_uq`, `mcp_token_user_org_idx` (additive, không sửa dữ liệu cũ). Nguồn sự thật là `packages/db/src/migrations/0099_daffy_gressill.sql`. Đợt mở rộng hỗ trợ **Google Antigravity** (endpoint `/mcp/`, `TEACHER_MCP_INSTRUCTIONS`, prompts client-agnostic, UI tab chọn client tại `/teacher/profile`) có **0 DB migration** — tái sử dụng nguyên bảng `mcp_token` từ `0099` và không làm thay đổi `/readyz`.
- **Trước khi merge vào `main`:** với đợt `0099` lần đầu, export D1 (`wrangler d1 export … --remote`) hoặc ghi bookmark Time Travel; với đợt mở rộng Google Antigravity (0 DB migration), không cần chạy migration mới.
- **Vận hành token:** đăng xuất hoặc đặt lại mật khẩu không thu hồi token MCP, và giáo viên được chọn token không hết hạn. Khi nghi lộ token (bao gồm `.agents/mcp_config.json` hoặc shell history), thu hồi tại `/teacher/profile`; gỡ email khỏi `TEACHER_EMAILS` rồi deploy lại (biến này là Worker binding) cũng chặn token của email đó. Hướng dẫn kết nối: `docs/claude-desktop-mcp.md` và `docs/antigravity-mcp.md`.
- **Sau deploy:** kiểm `/readyz` trả `200`, tạo thử một lịch Zoom và xem log có `ZOOM_INVALID_CONFIG` hay không (`ZOOM_HOST_USER`). Với MCP (`/mcp` và `/mcp/`), chạy smoke check sau (không lưu token vào log/chat/repo):
  ```bash
  # POST /mcp và POST /mcp/ initialize -> 200, Cache-Control chứa no-store, result.instructions có mặt
  curl -sS -i -X POST "<API_URL>/mcp" \
    -H "Authorization: Bearer <PAT>" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}'
  curl -sS -i -X POST "<API_URL>/mcp/" \
    -H "Authorization: Bearer <PAT>" \
    -H "Content-Type: application/json" \
    -H "Accept: application/json, text/event-stream" \
    -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}'
  # GET /mcp/ -> 405 Method Not Allowed, Allow: POST, Cache-Control: no-store
  curl -sS -i "<API_URL>/mcp/" -H "Authorization: Bearer <PAT>" -H "Accept: text/event-stream"
  # Path lạ -> 404 Not Found
  curl -sS -o /dev/null -w "%{http_code}\n" -X POST "<API_URL>/mcpfoo" -H "Authorization: Bearer <PAT>"
  ```
- **Rollback:** `0099` chỉ thêm bảng mới; ưu tiên forward-fix, không `DROP` tay bảng đã ghi trong `d1_migrations`. Riêng đợt mở rộng **Google Antigravity** có **0 DB migration** và không đổi `/readyz` nên có thể rollback Worker độc lập an toàn.

## Gỡ mềm học viên khỏi lớp (migration 0101) — issue #1055/#1063

- **Hình dạng migration:** `0101` thêm cột `enrollment.removed_at` và tạo lại unique index `enrollment_class_student_uq` thành partial index (`status != 'removed'`) để học viên đã gỡ có thể được ghi danh lại. Không sửa dữ liệu cũ. Nguồn sự thật là `packages/db/src/migrations/0101_flawless_magneto.sql`; quy tắc nghiệp vụ nằm ở `docs/project-overview-pdr.md`.
- **Trước khi merge vào `main`:** export D1 (`wrangler d1 export … --remote`) hoặc ghi bookmark Time Travel.
- **Sau deploy:** kiểm `/readyz` trả `200`.
- **Rollback:** probe `/readyz` (`apps/server/src/routes/readiness.ts`) so khớp chính xác tổng số cột, nên không lùi riêng Worker về bản trước `0101` trên D1 đã migrate. Ưu tiên forward-fix; không `DROP COLUMN` hay đổi index bằng tay khi `d1_migrations` đã ghi nhận `0101`.

## Index đọc trang giáo viên (migration 0102) — issue #1068

- **Hình dạng migration:** `0102_teacher_page_read_indexes.sql` là migration **index-only**: tạo `class_assignment_org_pack_idx` trên `class_assignment(org_id, class_study_pack_id)` và `quiz_attempt_org_status_mode_idx` trên `quiz_attempt(org_id, status, mode)` (non-unique). Không tạo/sửa bảng hay cột, không sửa dữ liệu.
- **Trước khi merge vào `main`:** export D1 (`wrangler d1 export … --remote`) hoặc ghi bookmark Time Travel.
- **Sau deploy:** `/readyz` lấy tên index từ schema (`apps/server/src/routes/readiness.ts`), nên chỉ trả `200` sau khi `0102` áp xong.
- **Rollback:** như `0103` bên dưới: không đổi số cột nên lùi riêng Worker vẫn giữ `/readyz` `200`; không `DROP INDEX` tay khi `d1_migrations` đã ghi nhận `0102`. Ưu tiên forward-fix.

## Index `lesson(date, status)` cho cron nhắc link buổi học (migration 0103) — issue #1053

- **Hình dạng migration:** `0103_lesson_date_status_idx.sql` là migration **thuần cộng thêm (index-only)** — chỉ chạy ``CREATE INDEX `lesson_date_status_idx` ON `lesson` (`date`,`status`);`` (non-unique), không tạo/sửa bảng hay cột và không sửa dữ liệu cũ. Phục vụ truy vấn cron `runSessionLinkReminderCron` (`WHERE date IN (?, ?) AND status = 'upcoming'`) tránh quét toàn bảng `lesson` mỗi 10 phút.
- **Trước khi merge vào `main`:** ghi lại bookmark **D1 Time Travel** hoặc export D1 (`wrangler d1 export … --remote`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) tự động đưa `lesson_date_status_idx` vào `REQUIRED_OBJECTS`, nên chỉ trả `200 {"ok":true}` sau khi `0103` áp thành công (trả `503 {"ok":false}` nếu Worker mới chạy trên D1 chưa có `0103`).
- **Rollback:** khác với `0101` (thêm cột), `0103` không làm thay đổi `REQUIRED_COLUMN_TOTAL` và `PROBE_QUERY` chỉ lọc theo danh sách `REQUIRED_OBJECTS` của bundle đang chạy — nên lùi riêng Worker về bản ngay trước `0103` trên D1 đã migrate vẫn giữ `/readyz` trả `200 {"ok":true}`. **Tuyệt đối không** chạy `DROP INDEX lesson_date_status_idx` thủ công trên D1 khi rollback vì `d1_migrations` đã ghi nhận `0103_lesson_date_status_idx.sql` (lần deploy sau không chạy lại `0103` và `/readyz` sẽ fail `503`). Ưu tiên forward-fix.

## Cache giải thích AI sau nộp bài (migration 0104) — PR #1097

- **Hình dạng migration:** `0104_quiz_explanation_cache.sql` là migration **thuần cộng thêm**: chỉ tạo bảng mới `quiz_explanation_cache` cùng unique index `quiz_explanation_cache_scope_hash_uq` và index `quiz_explanation_cache_status_idx`. Không sửa bảng hay dữ liệu cũ.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc export D1 (`wrangler d1 export … --remote`). Đọc thêm mục "Giải thích AI tự bật trên production" bên dưới.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) lấy danh sách bảng/index và tổng số cột từ schema của bundle, nên Worker mới chỉ trả `200` sau khi `0104` áp xong.
- **Rollback:** Worker cũ không khai báo bảng này nên `0104` một mình không làm `/readyz` của Worker cũ đổi kết quả (các migration cùng đợt `0105`, `0106`, `0108` thì có). Không `DROP TABLE` tay khi `d1_migrations` đã ghi nhận `0104`; ưu tiên forward-fix.

## Giải thích AI tự bật trên production — PR #1097

- **Điều kiện bật:** `createQuizExplanationGenerator` (`apps/server/src/lib/quiz-explanation/openai-generator.ts`) trả generator khi `OPENAI_API_KEY` khác rỗng, không có cờ bật/tắt riêng. `deploy.yml` đã truyền secret `OPENAI_API_KEY` của environment `production` (cùng secret dùng cho chấm nháp AI bài test đầu vào), nên tính năng bật ngay khi deploy nếu secret đó tồn tại. Model lấy từ `vars.OPENAI_EXPLANATION_MODEL`; để trống thì dùng `DEFAULT_OPENAI_EXPLANATION_MODEL` trong cùng file.
- **Phạm vi chi phí:** giải thích được sinh khi học viên mở màn xem lại bài tự chấm mà part đó chưa có cache, kể cả bài nộp trước release, nên sẽ có một đợt chi phí ban đầu. Các giới hạn còn thiếu ghi ở `docs/tech-debt.md` (TD-23).
- **Trước khi merge vào `main`:** xác nhận secret `OPENAI_API_KEY` của `production` còn hợp lệ và dùng được model đã chọn; đặt trần chi tiêu (usage limit) cho project OpenAI.
- **Tắt khẩn cấp:** hiện chỉ có cách gỡ `OPENAI_API_KEY` rồi deploy lại; việc này tắt luôn chấm nháp AI bài test đầu vào.
- **Sau deploy:** kiểm `/readyz` trả `200 {"ok":true}`; chạy workflow `audit-1084.yml` với `stage=prod` (xem TD-21 trong `docs/tech-debt.md`); theo dõi log Worker `server` có tiền tố `[quiz-explanation]` (`start failed`, `poll failed`, `background task crashed` trong `apps/server/src/lib/quiz-explanation/service.ts`) và chi phí trên dashboard OpenAI trong 24 giờ đầu.

## Giới hạn runtime reup Zoom, buổi nhiều đoạn & ghim UUID Trash (migration 0105) — issue #1016

- **Hình dạng migration:** `0105_zoom_recording_reup_lease_partial_uuid.sql` là migration **thuần cộng thêm (additive-only)** trên bảng `class_session_meeting` — chỉ chạy 5 lệnh `ALTER TABLE ADD`: `recording_reup_attempts` (`DEFAULT 0 NOT NULL`), `recording_reup_lease_until`, `recording_next_retry_at`, `recording_partial` (`DEFAULT false NOT NULL`), và `recording_zoom_meeting_uuid`. Không rebuild bảng, không tạo index, không sửa/xoá dữ liệu cũ. Nguồn sự thật là `packages/db/src/migrations/0105_zoom_recording_reup_lease_partial_uuid.sql`.
- **Trước khi merge vào `main`:** ghi lại bookmark **D1 Time Travel** hoặc export D1 (`wrangler d1 export … --remote`) trước khi promote; xác nhận granular scope `cloud_recording:delete:meeting_recording:admin` đã bật trên app Server-to-Server OAuth Zoom để Trash hoạt động đúng khi chạy cron.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) cộng thêm 5 cột vào `REQUIRED_COLUMN_TOTAL`, nên chỉ trả `200 {"ok":true}` sau khi `0105` áp thành công.
- **Rollback:** Không lùi riêng Worker về bản trước `0105` trên D1 đã migrate vì `/readyz` so khớp chính xác tổng số cột sẽ trả `503` (trừ khi thực sự cần cứu khẩn cấp). **Tuyệt đối không** `ALTER TABLE DROP COLUMN` thủ công khi `d1_migrations` đã ghi nhận `0105`; ưu tiên forward-fix.

## Backoff và trần thử lại Trash recording Zoom (migration 0106) — issue #1004

- **Hình dạng migration:** `0106_zoom_trash_retry_backoff.sql` là migration **thuần cộng thêm** trên `class_session_meeting`: thêm `recording_zoom_trash_attempts` (`DEFAULT 0 NOT NULL`), `recording_zoom_trash_next_retry_at`, và index `class_session_meeting_trash_retry_idx`. Không sửa dữ liệu cũ.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc export D1 (`wrangler d1 export … --remote`).
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) cộng thêm 2 cột vào `REQUIRED_COLUMN_TOTAL` và thêm index mới vào `REQUIRED_OBJECTS`, nên chỉ trả `200 {"ok":true}` sau khi `0106` áp xong. Theo dõi log cron của Worker `server` để thấy lượt Trash retry và reup chạy xong trong giới hạn của mỗi lượt.
- **Rollback:** như `0105`: không lùi riêng Worker về bản trước `0106` trên D1 đã migrate (`/readyz` trả `503` vì tổng số cột lệch); không `DROP COLUMN`/`DROP INDEX` tay khi `d1_migrations` đã ghi nhận `0106`. Ưu tiên forward-fix.

## Xoá trình độ của lớp và giáo trình Giao tiếp (migration 0107) — issue #1102

- **Hình dạng migration:** `0107_clear_communication_class_syllabus_level.sql` chỉ có hai lệnh `UPDATE` đặt `level = ''` cho các dòng `class` và `syllabus` có `type = 'communication'` và `level <> ''`. Không đổi schema; dòng loại khác giữ nguyên. Chạy lại không đổi kết quả (`apps/server/src/communication-class-level-migration.test.ts`).
- **Mất dữ liệu, không lùi được:** giá trị `level` cũ của các dòng này bị ghi đè và repo không giữ bản sao. Cách duy nhất để lấy lại là bản backup D1 có từ trước khi `0107` chạy.
- **Trước khi merge vào `main` (bắt buộc):** ghi bookmark **D1 Time Travel** (`wrangler d1 time-travel info <prod-d1-name>`) hoặc export D1 (`wrangler d1 export … --remote`). Ghi lại số dòng bị ảnh hưởng bằng truy vấn chỉ đọc, không select nội dung:

  ```bash
  wrangler d1 execute <prod-d1-name> --remote --command \
    "SELECT 'class' AS tbl, COUNT(*) AS n FROM class WHERE type = 'communication' AND level <> '' UNION ALL SELECT 'syllabus', COUNT(*) FROM syllabus WHERE type = 'communication' AND level <> '';"
  ```

- **Trong lúc rolling deploy:** Worker cũ còn có thể ghi lại `level` cho lớp Giao tiếp. Code mới chuẩn hoá qua `normalizeClassLevel` (`packages/api/src/contracts.ts`), trả rỗng cho loại lớp không dùng Band, nên lần ghi tiếp theo tự xoá lại.
- **Sau deploy:** chạy lại truy vấn trên; kết quả mong đợi là `0` cho cả hai bảng.
- **Rollback:** không đổi schema nên lùi riêng Worker không làm `/readyz` thay đổi vì `0107` (các migration thêm cột cùng đợt vẫn chặn việc lùi riêng Worker). Không có câu `UPDATE` ngược nào khôi phục được giá trị cũ; nếu cần lấy lại thì khôi phục từ bookmark Time Travel hoặc bản export, cân nhắc dữ liệu ghi sau thời điểm đó. Không sửa tay `d1_migrations`.

## Tách khóa Idempotency-Key Resend theo đợt gửi lại thông báo (migration 0108) — issue #904

- **Hình dạng migration:** `0108_notification_record_resend_epoch.sql` là migration **thuần cộng thêm (additive-only)** trên bảng `notification_record` — chỉ chạy `ALTER TABLE notification_record ADD resend_epoch integer DEFAULT 0 NOT NULL;`, không rebuild bảng và không sửa/xoá dữ liệu cũ (các dòng `failed` trước deploy tự nhận `resend_epoch = 0` và lượt gửi lại thủ công kế tiếp nâng lên `1` để dùng khóa `:resend:1`).
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` và kiểm chứng trên staging (`develop`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) cộng thêm `1` cột vào `REQUIRED_COLUMN_TOTAL`, nên chỉ trả `200 {"ok":true}` sau khi `0108` áp xong.
- **Rollback:** Không lùi riêng Worker về bản trước `0108` trên D1 đã migrate vì `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL` sẽ trả `503 {"ok":false}`; **tuyệt đối không** `ALTER TABLE notification_record DROP COLUMN resend_epoch` thủ công khi `d1_migrations` đã ghi nhận `0108`. Ưu tiên forward-fix.

## Phục hồi bản ghi thông báo kẹt ở trạng thái queued (migration 0109) — issue #905

- **Hình dạng migration:** `0109_notification_record_queued_at.sql` là migration **thuần cộng thêm (additive-only)** trên bảng `notification_record` — chỉ thêm cột nullable `queued_at` (`integer`, timestamp ms) và tạo composite index `notification_record_status_queued_idx(status, queued_at, created_at)`, không rebuild bảng và không sửa/xoá dữ liệu cũ (các dòng cũ giữ `queued_at = NULL` và truy vấn dùng `coalesce(queued_at, created_at)`).
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` và kiểm chứng trên staging (`develop`) trước khi promote.
- **Đo tồn đọng trước khi merge:** lượt cron đầu sau deploy xử lý cả các dòng `queued` cũ: nhóm `15m-2h` được gửi email thật, nhóm `>=2h` chuyển `failed`, dòng có `sent_at` khác `NULL` bị chốt `sent` mà không gửi. Chạy query chỉ đọc này trên D1 production để biết trước số dòng mỗi nhóm:

  ```sql
  SELECT (sent_at IS NOT NULL) AS has_sent_at,
         CASE WHEN created_at <= (unixepoch()*1000 - 7200000) THEN '>=2h'
              WHEN created_at <= (unixepoch()*1000 - 900000) THEN '15m-2h'
              ELSE '<15m' END AS age,
         event_type, count(*)
  FROM notification_record WHERE status = 'queued' GROUP BY 1,2,3;
  ```
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) cộng thêm `1` cột vào `REQUIRED_COLUMN_TOTAL` và thêm `notification_record_status_queued_idx` vào `REQUIRED_OBJECTS`, nên chỉ trả `200 {"ok":true}` sau khi `0109` áp xong. Theo dõi log cron `[notifications] stuck queued recovery:` trên Worker `server` để bảo đảm các bản ghi tồn đọng `>= 2h` được thu hồi dần theo lô `50`/tick.
- **Rollback:** Không lùi riêng Worker về bản trước `0109` trên D1 đã migrate vì `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL` sẽ trả `503 {"ok":false}`; **tuyệt đối không** `DROP INDEX notification_record_status_queued_idx` hay `ALTER TABLE notification_record DROP COLUMN queued_at` thủ công khi `d1_migrations` đã ghi nhận `0109`. Ưu tiên forward-fix.

## Điểm danh vắng dời buổi và buổi bù (migration 0110) — issue #948

- **Hình dạng migration:** `0110_attendance_absence_shift.sql` là migration **thuần cộng thêm (additive-only)**: tạo bảng mới `attendance_absence_shift` (FK `ON DELETE cascade` tới `organization`, `class`, `enrollment` và hai lần tới `lesson` cho buổi gốc/buổi bù) cùng 3 unique index (`attendance_absence_shift_source_uq`, `attendance_absence_shift_makeup_uq`, `attendance_absence_shift_enrollment_makeup_uq`) và 3 index tra cứu (`attendance_absence_shift_org_idx`, `attendance_absence_shift_enrollment_idx`, `attendance_absence_shift_class_idx`). Không sửa bảng hay dữ liệu cũ (`apps/server/src/attendance-absence-shift-migration.test.ts`). Giá trị mới `excused_shift` của `lesson.attendance` là cột `text` có sẵn nên không cần đổi schema.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` và kiểm chứng trên staging (`develop`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) lấy danh sách bảng/index và tổng số cột từ schema Drizzle, nên bảng mới, 6 index và các cột của bảng này tự vào `REQUIRED_OBJECTS` / `REQUIRED_COLUMN_TOTAL`; endpoint chỉ trả `200 {"ok":true}` sau khi `0110` áp xong.
- **Tab web mở từ trước deploy:** bản cũ không gửi `?v=2` nên thấy `excused_shift` là `excused`; khi tab đó lưu lại cả ca, server giữ nguyên `excused_shift` và buổi bù (`preserveExcusedShift`). Giáo viên cần tải lại trang để thấy đúng trạng thái.
- **Rollback:** riêng `0110` không làm `/readyz` của bản cũ đổi kết quả (bản cũ không khai báo bảng mới nên không đếm nó), nhưng `0109` cùng đợt vẫn chặn việc lùi riêng Worker. Dù vậy không nên lùi riêng Worker sau khi giáo viên đã điểm danh: bản cũ không biết giá trị `excused_shift` trong `lesson.attendance` và không quản lý các buổi bù đã sinh trong `lesson`. **Tuyệt đối không** `DROP TABLE attendance_absence_shift` thủ công khi `d1_migrations` đã ghi nhận `0110`: buổi bù trong `lesson` vẫn còn nhưng mất liên kết với buổi gốc. Ưu tiên forward-fix; cần quay về trạng thái trước thì khôi phục từ bookmark/bản export, cân nhắc dữ liệu ghi sau thời điểm đó.

## Index `vocab_review_log(student_id, deck_id, reviewed_at)` cho `/progress/overview` (migration 0111) — issue #1128

- **Hình dạng migration:** `0111_vocab_review_log_student_deck_reviewed_idx.sql` là migration **thuần cộng thêm (index-only)** — chỉ chạy ``CREATE INDEX `vocab_review_log_student_deck_reviewed_idx` ON `vocab_review_log` (`student_id`,`deck_id`,`reviewed_at`);`` (non-unique), giữ nguyên index cũ `vocab_review_log_student_reviewed_idx`, không tạo/sửa bảng hay cột và không sửa dữ liệu cũ (`packages/db/src/schema/vocab.test.ts`). Phục vụ correlated `MAX(reviewed_at)` theo từng `(student_id, deck_id)` trong `GET /api/kernel/vocab/progress/overview` tránh quét toàn bộ lịch sử `vocab_review_log` của học viên (kết hợp cùng skip-scan `WITH RECURSIVE` + `EXISTS` trên `vocab_review_log_student_reviewed_idx` cho streak vượt quá cửa sổ 30 ngày).
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` và kiểm chứng trên staging (`develop`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) tự động đưa `vocab_review_log_student_deck_reviewed_idx` vào `REQUIRED_OBJECTS` (không đổi `REQUIRED_COLUMN_TOTAL`), nên chỉ trả `200 {"ok":true}` sau khi `0111` áp thành công (trả `503 {"ok":false}` nếu Worker mới chạy trên D1 chưa có `0111`).
- **Rollback:** `0111` không làm thay đổi `REQUIRED_COLUMN_TOTAL` và `PROBE_QUERY` chỉ lọc theo danh sách `REQUIRED_OBJECTS` của bundle đang chạy — nên lùi riêng Worker về bản ngay trước `0111` trên D1 đã migrate vẫn giữ `/readyz` trả `200 {"ok":true}`. **Tuyệt đối không** chạy `DROP INDEX vocab_review_log_student_deck_reviewed_idx` thủ công trên D1 khi rollback vì `d1_migrations` đã ghi nhận `0111_vocab_review_log_student_deck_reviewed_idx.sql` (lần deploy sau không chạy lại `0111` và `/readyz` sẽ fail `503`). Ưu tiên forward-fix.

## Index `due_at` và `due` trên `class_assignment` (migration 0112) — issue #906

- **Hình dạng migration:** `0112_class_assignment_due_indexes.sql` là migration **thuần cộng thêm (index-only)** — chỉ tạo 2 non-unique index ``class_assignment_due_at_idx`` trên `class_assignment(due_at)` và ``class_assignment_due_idx`` trên `class_assignment(due)`, không tạo/sửa bảng hay cột và không sửa dữ liệu cũ. Phục vụ truy vấn cron `runDailyDeadlineReminderCron` (`WHERE (due_at IS NOT NULL AND due_at >= ? AND due_at < ?) OR (due_at IS NULL AND due = ?)`) chuyển sang `MULTI-INDEX OR` thay vì quét bảng khi số lượng bài tập tăng lớn.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc export D1 (`wrangler d1 export … --remote`) và kiểm chứng trên staging (`develop`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) tự động đưa `class_assignment_due_at_idx` và `class_assignment_due_idx` vào `REQUIRED_OBJECTS` (không làm thay đổi `REQUIRED_COLUMN_TOTAL`), nên chỉ trả `200 {"ok":true}` sau khi `0112` áp thành công (trả `503 {"ok":false}` nếu Worker mới chạy trên D1 chưa có `0112`).
- **Rollback:** `0112` không thay đổi `REQUIRED_COLUMN_TOTAL` và `PROBE_QUERY` chỉ lọc theo danh sách `REQUIRED_OBJECTS` của bundle đang chạy, nên lùi riêng Worker về bản ngay trước `0112` trên D1 đã migrate vẫn giữ `/readyz` trả `200 {"ok":true}` (trừ các migration thêm cột cùng đợt như `0108`/`0109`). **Tuyệt đối không** chạy `DROP INDEX class_assignment_due_at_idx` hay `DROP INDEX class_assignment_due_idx` thủ công trên D1 khi rollback vì `d1_migrations` đã ghi nhận `0112_class_assignment_due_indexes.sql` (lần deploy sau không chạy lại `0112` và `/readyz` sẽ fail `503`). Ưu tiên forward-fix.

## Nội dung bài tập, word bank Speaking và media từ vựng (migration 0113–0118) — issue #1141, #1140, #1145, #1149, #1150

- **Hình dạng migration:**
  - Thêm cột (additive): `0114` thêm `assignment_prompt.word_bank` (`text NOT NULL DEFAULT '[]'`), `0115` thêm `study_pack_exercise.image_url` (`text NOT NULL DEFAULT ''`), `0117` thêm `vocab_word.image_key`, `image_url`, `synonyms` (nullable). Tổng cộng `5` cột mới.
  - Sửa dữ liệu (forward-only, idempotent): `0113` chuyển phần hướng dẫn ngữ pháp của 8 bài Foun GT1 sang rich HTML, chỉ khi `passage` còn khớp nguyên văn nội dung cũ (bản giáo viên đã sửa được giữ nguyên, `apps/server/src/foun-gt1-grammar-guide-migration.test.ts`). `0116` và `0118` gán ảnh minh hoạ bài đọc cho `study_pack_exercise` và bản sao `assignment_prompt`, chỉ khi `image_url` đang rỗng. `0117` backfill `vocab_word.image_url` từ `vocab_library_word.picture_url` cho từ đã clone, chỉ khi `image_url` và `image_key` đều `NULL`.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` (bốn migration dữ liệu không lưu preimage nên bookmark/bản export là đường quay lại duy nhất) và kiểm chứng trên staging (`develop`) trước khi promote.
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) cộng `5` cột mới vào `REQUIRED_COLUMN_TOTAL`, nên chỉ trả `200 {"ok":true}` sau khi `0114`, `0115` và `0117` áp xong. Kiểm tra nhanh một bài Foun GT1 grammar (ví dụ `sysex-foun-gt1-b13`) hiển thị in đậm và một bài Reading Self-study có ảnh minh hoạ.
- **Rollback:** **không** lùi riêng Worker về v0.0.36 trên D1 đã migrate: `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL`, bản cũ đếm thiếu 5 cột nên trả `503 {"ok":false}`. Không `ALTER TABLE … DROP COLUMN` hay hoàn tác `UPDATE` thủ công khi `d1_migrations` đã ghi nhận các migration này. Ưu tiên forward-fix; cần quay về trạng thái trước thì khôi phục từ bookmark/bản export, cân nhắc dữ liệu ghi sau thời điểm đó.

## Ngân hàng mẫu tin nhắn (migration 0119), gom nhóm từ vựng và Nhật ký cập nhật — issue #1163, #1164, #1165

- **Hình dạng migration:** `0119_message_templates.sql` là migration **thuần cộng thêm (additive-only)** tạo 2 bảng `message_template` (`11` cột, FK `ON DELETE cascade` tới `organization`, `CHECK(category IN ('tuition', 'feedback', 'daily_lesson'))`) và `message_template_seed` (`2` cột, FK tới `organization`), tổng cộng `13` cột mới cùng 2 index (`message_template_org_category_sort_idx`, unique `message_template_org_default_slug_uq`). Không sửa bảng hay dữ liệu hiện có; lazy-seed chạy khi đọc/thao tác kho mẫu của tổ chức.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` và xác nhận bản dựng staging (`develop`) đã áp dụng `0119` và pass smoke check (`Deploy Staging`).
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) tự động đưa 2 bảng, 2 index và `13` cột mới vào `REQUIRED_OBJECTS` / `REQUIRED_COLUMN_TOTAL`, nên chỉ trả `200 {"ok":true}` sau khi `0119` áp xong. Với `#1164`, `vocabOverviewDeckSchema` và `vocabSuggestionItemSchema` dùng `.strict()`; do `server` deploy trước `lms` (~2 phút chuyển bản), tab học viên mở từ trước deploy có thể báo lỗi parse schema cho tới khi tải lại trang — nên promote vào giờ thấp điểm.
- **Rollback:** **không** lùi riêng Worker về `v0.0.38` trên D1 đã migrate `0119`: `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL`, bản cũ đếm thiếu `13` cột nên trả `503 {"ok":false}`. **Tuyệt đối không** `DROP TABLE message_template` / `message_template_seed` thủ công khi `d1_migrations` đã ghi nhận `0119_message_templates.sql`. Ưu tiên forward-fix.

## Đợt phát hành `v0.0.41`: Pool tài khoản Zoom, hộp thư thông báo giáo viên và dọn/backfill dữ liệu từ vựng (migration 0120, 0121, 0122, 0125) — issue #1189, #1193, #1215

*(Lưu ý đánh số: `0123`, `0124`, `0126` và `0127` đã có trên `main` trước đó; 4 migration mới của `v0.0.41` từ `develop` là `0120`, `0121`, `0122` và `0125`.)*

- **Hình dạng migration:**
  - `0120_backfill_vocab_word_library_images.sql` (forward-only data backfill, không đổi schema): điền `vocab_word.image_url` từ `vocab_library_word.picture_url` (`https://mochien3.1-api.mochidemy.com/%`) cho các từ thuộc deck `lang = 'en'` chưa có `image_key` và `image_url` (ưu tiên khớp theo `source_library_deck_id` + `lower(trim(word))`, sau đó fallback khớp toàn cục theo `lower(trim(word))`).
  - `0121_zoom_account_pool.sql` (additive-only): tạo bảng `zoom_account` (`17` cột, 2 index: unique `zoom_account_account_client_uq` và `zoom_account_enabled_cooldown_idx`) và thêm `3` cột nullable vào `class_session_meeting` (`zoom_account_id` FK `zoom_account(id) ON DELETE SET NULL`, `scheduled_start_ms`, `scheduled_end_ms`) cùng `1` index (`class_session_meeting_zoom_account_window_idx`). Tổng cộng `+20` cột, `+3` index.
  - `0122_teacher_notification.sql` (additive-only): tạo bảng `teacher_notification` (`13` cột, FK `org_id` → `organization(id) ON DELETE cascade`, `student_id` nullable → `student(id) ON DELETE set null`) cùng `3` index (`teacher_notification_org_idempotency_key` unique, `teacher_notification_org_created_idx`, `teacher_notification_org_read_created_idx`).
  - `0125_clean_paraphrase_vocab_examples.sql` (forward-only data migration, không đổi schema): chuẩn hoá `vocab_word.example` bắt đầu bằng `paraphrase:` (không phân biệt hoa/thường) bằng cách bỏ prefix `paraphrase:` và hậu tố kỹ năng ở cuối `(basic listening)` / `(reading)` / `(listening)` / `(writing)` / `(speaking)` (rỗng thì đặt `NULL`), đồng thời cập nhật `updated_at`.
- **Trước khi merge vào `main`:** ghi bookmark **D1 Time Travel** hoặc `wrangler d1 export … --remote` (`0120` và `0125` sửa trực tiếp `vocab_word` nên bookmark/bản export là đường quay lại duy nhất) và xác nhận bản dựng staging (`develop`) đã áp dụng đủ các migration trên và pass smoke check. Về cấu hình Worker `server` (`packages/infra/alchemy.run.ts`): `ZOOM_CREDENTIALS_ENCRYPTION_KEY` là tuỳ chọn (rỗng thì `apps/server/src/index.ts` fallback về `BETTER_AUTH_SECRET` để mã hoá `zoom_account.client_secret_encrypted`); `CLOUDFLARE_EMAIL_FROM` / `CLOUDFLARE_EMAIL_VERIFIED_ADDRESSES` fail-open (chỉ gắn binding `EMAIL` khi đã cấu hình).
- **Sau deploy:** `/readyz` (`apps/server/src/routes/readiness.ts`) tự động đưa `2` bảng (`zoom_account`, `teacher_notification`), `6` index và tổng cộng `+33` cột mới (`20` từ `0121`, `13` từ `0122`) vào `REQUIRED_OBJECTS` / `REQUIRED_COLUMN_TOTAL`, nên chỉ trả `200 {"ok":true}` sau khi cả `0121` và `0122` áp xong.
- **Rollback:** **không** lùi riêng Worker cũ về bản trước `0121`/`0122` trên D1 đã migrate vì `/readyz` so khớp chính xác `REQUIRED_COLUMN_TOTAL` sẽ trả `503 {"ok":false}` (lệch `33` cột). **Tuyệt đối không** `DROP TABLE zoom_account`, `DROP TABLE teacher_notification`, `ALTER TABLE … DROP COLUMN` (`class_session_meeting.zoom_account_id`, `scheduled_start_ms`, `scheduled_end_ms`) hay hoàn tác `UPDATE` thủ công khi `d1_migrations` đã ghi nhận các migration này. Ưu tiên forward-fix; cần quay về trạng thái dữ liệu trước `0120`/`0125` thì khôi phục từ bookmark/bản export, cân nhắc dữ liệu ghi sau thời điểm đó.
