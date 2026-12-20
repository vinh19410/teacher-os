# Đặc tả Kỹ thuật (Tech Spec) — Mở rộng Teacher OS Remote MCP hỗ trợ Google Antigravity

- **Feature / Nhánh:** `feat/mcp-antigravity` (nền `origin/develop @ 34d37100`)
- **Worktree:** `/data/projects/teacher-os-feat-mcp-antigravity`
- **File sở hữu duy nhất (Đợt 1):** `/data/projects/teacher-os-feat-mcp-antigravity/plans/261220-mcp-antigravity/tech-spec.md`
- **Tác giả:** Khoa (System Architect)
- **Ngày lập:** `2026-12-20`
- **Trạng thái:** `Wave 1 — Ready for Wave 2 Implementation & PO/UX/QA Sign-off`
- **Mã nguồn & tài liệu đã đọc và xác minh trực tiếp trong worktree:**
  - Backend:
    - `apps/server/src/app.ts` (middleware `secureHeaders`, `corsMiddleware` dòng 825–871, `isMcpTokenPath` dòng 363–367, `app.route("/mcp", mcpRoutes(deps))` dòng 1034)
    - `apps/server/src/routes/mcp.ts` (`MAX_MCP_BODY_BYTES`, `buildMcpNoStoreResponse`, `parseBearerToken`, `normalizeOrigins`, `mcpRoutes`)
    - `apps/server/src/routes/mcp-tokens.ts` (`mcpTokenRoutes`, `mcpPath: "/mcp" as const` dòng 67)
    - `apps/server/src/lib/mcp/server.ts` (`buildTeacherMcpServer` dòng 391–1118, prompts `create_ielts_prompt` dòng 418–454 và `create_ielts_full_test` dòng 456–488)
    - `apps/server/src/lib/mcp/vocab-tools.ts` (`registerVocabMcpSurface`, prompt `import_vocab_decks` dòng 204–245)
    - `apps/server/src/lib/mcp/class-assignment-tools.ts` (`registerClassAssignmentMcpSurface`, prompt `assign_homework_to_session` dòng 108–149)
    - `apps/server/src/lib/mcp/token-service.ts` (`McpPrincipal`, `hashMcpToken`, `listMcpTokens`, `createMcpToken`, `revokeMcpToken`, `verifyMcpBearerToken`)
    - `apps/server/src/lib/mcp/helpers.ts` (`CHARACTER_LIMIT`, `TeacherMcpDeps`, `buildTeacherUrls`, `jsonToolResult`, `toolError`, `formatZodIssues`, `shrinkPageToLimit`)
    - `apps/server/src/lib/mcp/catalog.ts` (`buildAssignmentCatalog`), `apps/server/src/lib/mcp/vocab-catalog.ts` (`buildVocabCatalog`)
    - `apps/server/src/log-redaction.ts` (`redactResetToken` redact `tos_mcp_[A-Za-z0-9_-]{8,}`)
    - `apps/server/src/index.ts` (lazy `get mailer()` getter dòng 258–260, `assumeEmailVerified`, `teacherEmails`, `appOrigin`, `studentOrigin`, `runInBackground`)
  - Contracts & DB:
    - `packages/api/src/mcp-token-contracts.ts` (`MCP_TOKEN_MAX_ACTIVE`, `MCP_TOKEN_PREFIX`, `mcpTokenListResponseSchema` với `mcpPath: z.literal("/mcp")`)
    - `packages/db/src/schema/mcp-token.ts` (bảng `mcp_token`, unique index `mcp_token_hash_uq`, index `mcp_token_user_org_idx`)
  - Frontend:
    - `apps/web/src/lib/repos/mcp-tokens.ts` (`fetchMcpTokens`, `createMcpTokenRequest`, `revokeMcpTokenRequest`, `buildClaudeDesktopConfigJson`)
    - `apps/web/src/lib/repos/api-base-url.ts` (`getApiBaseUrl`)
    - `apps/web/src/lib/auth-client.ts` (`getServerUrl`)
    - `apps/web/src/components/profile/mcp-token-card.tsx` (`McpTokenCard`)
    - `apps/web/src/routes/_auth/profile.tsx` (`ProfileRoute`, `PageHead`)
  - Tests:
    - `apps/server/src/routes/mcp.test.ts` (1,340 dòng)
    - `apps/server/src/routes/mcp-tokens.test.ts` (258 dòng)
    - `apps/web/src/lib/repos/mcp-tokens.test.ts` (113 dòng)
    - `apps/web/src/components/profile/mcp-token-card.test.tsx` (308 dòng)
    - `apps/web/src/routes/_auth/profile.test.tsx` (313 dòng)
  - Docs:
    - `docs/claude-desktop-mcp.md`, `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md`, `docs/codebase-summary.md`
  - Kiểm chứng runtime & đặc tả ngoài:
    - `@modelcontextprotocol/server@2.4.0` (`dist/mcp-BCJHyo7l.d.mts`, `dist/createMcpHandler-DzlXH0KL.d.mts`, đối chiếu trực tiếp với `@modelcontextprotocol/client@2.4.0` trên Node.js).
    - `hono@4.13.2` (kiểm chứng trực tiếp hành vi `strict: true`, `app.route("/mcp", r)` + `app.route("/mcp/", r)` và bypass middleware).
    - Tài liệu chính thức Google Antigravity đã fetch trực tiếp: `https://antigravity.google/docs/mcp.md` và `https://antigravity.google/docs/build-mcp-servers.md`.

> [!NOTE]
> Tài liệu dành cho repo public: **không** chứa token thật, UUID lớp/tổ chức thật hay PII học viên. Mọi định danh mẫu (`tos_mcp_demo_token_0001`, `https://api.example.com/mcp`, `https://lms.example.com/teacher`) đều là dữ liệu minh họa giả lập.

---

## 0. Tóm tắt Phạm vi, Xác nhận 0 DB Migration & Bảng ADRs (`ADR-1..ADR-8`)

### 0.1. Mục tiêu & phạm vi Đợt triển khai

Mở rộng endpoint Remote Streamable HTTP MCP hiện có của Teacher OS (`/mcp`) để hỗ trợ gốc **Google Antigravity** trên toàn bộ 4 bề mặt chính thức:

1. **Antigravity App** (giao diện desktop: `Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom`, lưu ý chuyển *Interface Layout* sang *Software Engineering* nếu đang ở *Knowledge Work*).
2. **Antigravity IDE** (`…` góc agent side panel → `MCP Servers → Manage MCP Servers → View raw config`).
3. **Antigravity CLI (`agy`)** (`agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os <mcpUrl>` và trình quản lý tương tác `/mcp`).
4. **IDE Extensions** (VS Code, JetBrains, Android Studio, Visual Studio, Zed, Xcode, Eclipse — dùng chung `mcp_config.json` tại `~/.gemini/config/mcp_config.json` hoặc `<workspace>/.agents/mcp_config.json`).

**Không cần Node.js hay `npx mcp-remote`** khi dùng Google Antigravity vì Antigravity hỗ trợ gốc Remote Streamable HTTP qua khóa `serverUrl` (`url` cũng hợp lệ) và custom `headers`.

**Ngoài phạm vi đợt này (Out of scope):**
- Không xây dựng OAuth 2.1 / PKCE / CIMD / DCR authorization server (giữ PAT `tos_mcp_...`).
- Không tách per-token scopes (giữ 3 coarse scopes hiện tại: `assignments:write`, `vocab:write`, `classes:assign`).
- Không thêm/đổi tên/xóa bất kỳ tool, resource hay prompt nào (giữ nguyên **23 tools**, **2 resources**, **4 prompts**).
- Không thay đổi schema D1, không thêm migration, không đổi `/readyz`.

### 0.2. Xác nhận **0 DB Migration**

Kiểm toán `packages/db/src/schema/mcp-token.ts` và `packages/db/src/migrations/0099_daffy_gressill.sql`:

| Thành phần | Hiện trạng | Đủ cho Antigravity? |
| --- | --- | --- |
| Bảng `mcp_token` | `id`, `org_id`, `user_id`, `name`, `token_prefix`, `token_hash`, `expires_at`, `last_used_at`, `revoked_at`, `created_at` | **Đủ 100%.** Không có ràng buộc client type (`name` là nhãn gợi nhớ tự do 1–80 ký tự, ví dụ `"Antigravity MacBook"`). |
| Index | `mcp_token_hash_uq` (unique trên `token_hash`), `mcp_token_user_org_idx` (trên `user_id, org_id`) | **Đủ 100%.** |
| Wire contract `packages/api/src/mcp-token-contracts.ts` | `mcpTokenCreateSchema`, `mcpTokenSummarySchema`, `mcpTokenListResponseSchema` (`mcpPath: z.literal("/mcp")`), `mcpTokenCreateResponseSchema`, `mcpTokenRevokeResponseSchema` | **Đủ 100%.** Giữ nguyên không đổi. |
| Probe `/readyz` | Kiểm bảng/index/cột schema D1 | **Không ảnh hưởng.** |

### 0.3. Bảng Quyết định Kiến trúc (ADRs)

| ADR | Quyết định | Lý do / Trade-off | Hệ quả |
| --- | --- | --- | --- |
| **ADR-1** | Mount cùng một `mcpRouter = mcpRoutes(deps)` lên cả `"/mcp"` và `"/mcp/"` tại `apps/server/src/app.ts`, kèm helper `isMcpEndpointPath(pathname)` để bypass `corsMiddleware` cho đúng 2 path. | Hono mặc định `strict: true` nên `/mcp/` trả `404`. Redirect `301`/`308` làm mất `POST` body hoặc strip `Authorization` và thêm RTT; `strict: false` trên root app làm đổi hành vi trailing slash của toàn bộ `/api/*`. | `/mcp` và `/mcp/` xử lý đồng nhất 100%; `/mcpfoo`, `/mcp/foo`, `/mcp//`, `/mcp-tokens` vẫn `404`. |
| **ADR-2** | Giữ nguyên `mcpPath: z.literal("/mcp")` trong `packages/api/src/mcp-token-contracts.ts` và `apps/server/src/routes/mcp-tokens.ts`. | `"/mcp"` là canonical endpoint; `"/mcp/"` chỉ là alias tương thích trailing slash. Tránh deploy skew với tab trình duyệt cũ parse `.literal("/mcp")`. | 0 thay đổi ở `packages/api`, tương thích ngược 100%. |
| **ADR-3** | Truyền `TEACHER_MCP_INSTRUCTIONS` (tiếng Anh ngắn gọn, `<= 1,500` ký tự) vào `new McpServer({ name, version }, { instructions })` tại `apps/server/src/lib/mcp/server.ts`. | Antigravity lazy-load mọi tool mặc định (chỉ đưa tên tool vào system prompt và ghi `instructions.md` từ `initialize.result.instructions`). | Cải thiện tỷ lệ chọn đúng workflow/safety rule cho cả Antigravity lẫn mọi MCP client hỗ trợ `instructions`. |
| **ADR-4** | Đổi `description` của 4 MCP prompts từ `"Hướng dẫn Claude ..."` sang `"Hướng dẫn trợ lý AI ..."`. | Gỡ giả định client cố định mà không phá contract. | Giữ nguyên 100% tên tool/resource/prompt, `title`, `argsSchema`, `messages`. |
| **ADR-5** | Tái sử dụng nguyên Teacher PAT (`Authorization: Bearer tos_mcp_...`), **không** làm OAuth 2.1 server trong đợt này. | Giảm blast radius và giữ nguyên 0 DB migration; đáp ứng trực tiếp cả App, IDE, Extensions và CLI qua custom HTTP header. | Đưa OAuth 2.1 + PKCE + CIMD/DCR vào lộ trình Phase 2 nếu phân phối Marketplace Plugin / Remote Agents. |
| **ADR-6** | Thêm `buildMcpEndpointUrl`, `buildAntigravityConfigJson`, `buildAntigravityCliCommand` tại `apps/web/src/lib/repos/mcp-tokens.ts`; giữ nguyên chữ ký & đầu ra `buildClaudeDesktopConfigJson`. | Tách logic thuần (dễ unit-test) khỏi component UI; bảo toàn mask-by-default và tương thích 100% với Claude Desktop. | `McpTokenCard` hiển thị tab chọn client gọn gàng mà không lặp logic chuẩn hoá URL hay escape shell. |
| **ADR-7** | Tạo mới `docs/antigravity-mcp.md`, **giữ nguyên** đường dẫn `docs/claude-desktop-mcp.md` (thêm callout liên kết chéo), cập nhật `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md` (và tùy chọn `docs/codebase-summary.md`). | Không làm gãy bất kỳ link cũ nào đang trỏ tới `docs/claude-desktop-mcp.md` từ repo/PR/notes bên ngoài. | Tách rõ luồng không cần Node.js (Antigravity) và luồng `npx mcp-remote` (Claude Desktop). |
| **ADR-8** | Bảo toàn toàn bộ ranh giới bảo mật hiện hành (TA 403, `TEACHER_EMAILS`, `assumeEmailVerified`, strict `Origin` check, `512 KiB`, `no-store`, lazy `mailer`, 0 tool xoá, 0 PII học viên) + cảnh báo `.agents/mcp_config.json` & shell history trong UI/docs. | Antigravity hỗ trợ config theo workspace (dễ bị commit nhầm lên Git) và CLI nhận bearer token trực tiếp trên dòng lệnh. | Ngăn rò rỉ PAT ngoài ý muốn trên máy giáo viên/dev. |

---

## 1. Routing & Middleware (`/mcp` và `/mcp/`)

### 1.1. Nguyên nhân gốc (đã kiểm chứng trên `hono@4.13.2`)

Hiện trạng tại `apps/server/src/app.ts`:
- Dòng 861–869: middleware bọc `corsMiddleware` chỉ kiểm `c.req.path === "/mcp"`.
- Dòng 1034: `app.route("/mcp", mcpRoutes(deps));` với `router.all("/", ...)` bên trong `apps/server/src/routes/mcp.ts`.

Kết quả thực nghiệm trực tiếp với `hono@4.13.2` (mặc định `strict: true`):

| Thiết lập | `POST /mcp` | `POST /mcp/` | `GET /mcp/` | `DELETE /mcp/` | `POST /mcp/foo` | `POST /mcp//` | `POST /mcpfoo` | `POST /mcp-tokens` |
| --- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Hiện tại (`app.route("/mcp", r)`) | `200` | **`404`** | **`404`** | `404` | `404` | `404` | `404` | `404` |
| `new Hono({ strict: false })` ở sub-router | `200` | **`404`** | **`404`** | `404` | `404` | `404` | `404` | `404` |
| **ADR-1 (`app.route("/mcp", r)` + `app.route("/mcp/", r)`)** | **`200`** | **`200`** | **`200` (→ `405` từ SDK)** | **`200` (→ `405` từ SDK)** | **`404`** | **`404`** | **`404`** | **`404`** |

Trong tài liệu chính thức của Google Antigravity (`https://antigravity.google/docs/mcp.md`), mọi ví dụ remote Streamable HTTP đều có dấu `/` ở cuối (`"serverUrl": "https://api.example.com/mcp/"`, `agy mcp add --type http -H "Authorization: Bearer ..." my-remote-server https://api.example.com/mcp/`). Nếu không hỗ trợ `/mcp/`, người dùng dán URL theo tài liệu hoặc proxy thêm `/` sẽ nhận `404 Not Found`.

**Các phương án bị loại:**
1. **`301`/`308` redirect `/mcp/` → `/mcp`:** `301` có thể đổi `POST` thành `GET` hoặc làm mất body; một số HTTP client bỏ header `Authorization` qua redirect; tạo thêm round-trip trên mọi JSON-RPC call.
2. **`new Hono({ strict: false })` trên root app:** ảnh hưởng toàn bộ `/api/*`, `/public/*`, `/webhooks/*`, mở rộng bán kính thay đổi ngoài phạm vi MCP.
3. **`app.route("/mcp/", r)` thiếu cập nhật bypass `corsMiddleware`:** request `OPTIONS /mcp/` hoặc `POST /mcp/` có header `Origin` sẽ bị global `corsMiddleware` can thiệp và gắn `Access-Control-Allow-Credentials: true`.
4. **Dùng `startsWith("/mcp")`:** nguy hiểm vì khớp nhầm `/mcpfoo`, `/mcp-tokens`, `/mcp/foo`.

### 1.2. Thay đổi chính xác tại `apps/server/src/app.ts`

1. Thêm helper module-private cạnh `isMcpTokenPath` (dòng 363–367):

```ts
function isMcpEndpointPath(pathname: string): boolean {
	return pathname === "/mcp" || pathname === "/mcp/";
}
```

2. Cập nhật điều kiện bỏ qua `corsMiddleware` (dòng 860–871):

```ts
	app.use("/*", async (c, next) => {
		if (
			isMcpEndpointPath(c.req.path) ||
			c.req.path === "/public/leads" ||
			c.req.path.startsWith("/public/leads/") ||
			c.req.path === "/public/placement-test" ||
			c.req.path.startsWith("/public/placement-test/") ||
			c.req.path.startsWith("/public/library-images/")
		) {
			return next();
		}
		return corsMiddleware(c, next);
	});
```

3. Mount một instance `mcpRouter` duy nhất lên cả hai đường dẫn (dòng 1034):

```ts
	// Remote Streamable HTTP MCP endpoint: mounted outside /api/* and global
	// cookie CORS so Bearer PAT auth + explicit Origin checks govern access.
	// Mount both "/mcp" (canonical) and "/mcp/" (Antigravity docs trailing-slash form)
	// onto one router instance without redirects or relaxing global Hono strict mode.
	const mcpRouter = mcpRoutes(deps);
	app.route("/mcp", mcpRouter);
	app.route("/mcp/", mcpRouter);
```

Đã kiểm chứng `app.routes` trên `hono@4.13.2` cho đúng 2 entry:
`[{ method: "ALL", path: "/mcp" }, { method: "ALL", path: "/mcp/" }]` — không nhân đôi middleware hay `createMcpHandler`, handler chỉ chạy 1 lần cho mỗi request (kể cả khi kèm query string như `/mcp?x=1` hoặc `/mcp/?x=1`), và không làm lộ `api_ctx` hay `bootstrapMiddleware` (vì nằm ngoài `/api/*`).

> [!IMPORTANT]
> Middleware `app.use("/*", secureHeaders(...))` và HTTPS redirect `301` (dòng 803–822) vẫn chạy trước như cũ. Riêng local/loopback (`localhost`, `127.0.0.1`, `0.0.0.0`, `[::1]`, `::1`, `*.localhost`, `*.local`) không bị redirect HTTPS. Trên production/staging, toàn bộ client phải gọi `https://`.

### 1.3. Đối chiếu toàn bộ path & HTTP method sau thay đổi

| Request | Khớp `isMcpEndpointPath`? | Khớp route | Kết quả mong đợi |
| --- | :---: | --- | --- |
| `POST /mcp` | Có | `mcpRouter` | `200` (JSON-RPC) / `202` (notification) / `401` / `403` / `413` kèm `Cache-Control: no-store` |
| `POST /mcp/` | Có | `mcpRouter` | Giống hệt `POST /mcp` |
| `GET /mcp`, `GET /mcp/` | Có | `mcpRouter` | `405` (`Allow: POST`, `Cache-Control: no-store`) sau khi qua auth/origin |
| `DELETE /mcp`, `DELETE /mcp/` | Có | `mcpRouter` | `405` (`Allow: POST`, `Cache-Control: no-store`) sau khi qua auth/origin |
| `OPTIONS /mcp`, `OPTIONS /mcp/` | Có | `mcpRouter` | **Không** qua global `corsMiddleware` (không có `Access-Control-Allow-Credentials: true`); origin lạ → `403`, thiếu Bearer → `401`, có Bearer hợp lệ → `405` |
| `POST /mcp/foo` | Không | — | `404 Not Found` |
| `POST /mcp//` | Không | — | `404 Not Found` |
| `POST /mcpfoo` | Không | — | `404 Not Found` |
| `POST /mcp-tokens` | Không | — | `404 Not Found` |
| `GET/POST/DELETE /api/mcp-tokens*` | Không | `kernelRoutes` | Giữ nguyên (cookie session, bypass `api_ctx` qua `isMcpTokenPath`) |

### 1.4. Kiểm toán `apps/server/src/routes/mcp.ts` (giữ nguyên logic runtime)

Không cần sửa logic runtime trong `apps/server/src/routes/mcp.ts` (chỉ có thể cập nhật JSDoc dòng 47 từ `(/mcp)` sang `(/mcp and /mcp/)`). Toàn bộ 7 lớp bảo vệ áp dụng nguyên vẹn cho cả `/mcp` và `/mcp/`:

1. **`Origin` check (DNS-rebinding defense):** nếu header `Origin` tồn tại (`origin !== undefined`), bắt buộc trim + lowercase khớp chính xác `allowedOrigins` (derived từ `deps.corsOrigin`); rỗng hoặc không khớp → `403 { error: "origin not allowed" }` kèm `NO_STORE`. Không gửi `Origin` (hành vi chuẩn của desktop/CLI MCP clients) → cho phép tiếp tục qua lớp Bearer PAT.
2. **Body size limit (`413`):** `MAX_MCP_BODY_BYTES = 512 * 1024` được kiểm trước khi gọi auth (qua `Content-Length`) và tiếp tục kiểm ở `createMcpHandler(..., { maxRequestBodySize: MAX_MCP_BODY_BYTES })` khi client dùng chunked transfer.
3. **Bearer extraction (`401`):** `parseBearerToken` chỉ chấp nhận `Authorization: Bearer <token>` không rỗng (không đọc token từ cookie hay query string); thiếu/sai format → `401 { error: "unauthorized" }` kèm `WWW-Authenticate: Bearer realm="teacher-os-mcp"` và `NO_STORE`.
4. **Token verification (`verifyMcpBearerToken` trong `apps/server/src/lib/mcp/token-service.ts`):**
   - Kiểm prefix `tos_mcp_` và độ dài > prefix.
   - Băm `SHA-256` đối chiếu `mcp_token.token_hash`, kiểm `revokedAt === null` và `expiresAt` chưa hết hạn → sai/revoked/expired trả `401` kèm `WWW-Authenticate`.
   - Kiểm `resolveUserRole(row.userRole) === "teacher"` → khác trả `403 forbidden_role`.
   - Nếu `teacherEmails` khác rỗng: kiểm email lowercase nằm trong allowlist **và** (`deps.assumeEmailVerified === true || row.emailVerified === true`) → sai trả `403 forbidden_teacher`.
   - Kiểm `membership` khớp `(orgId, userId)` và `canPublishGrade(member.role)` (chặn TA) → sai trả `403 forbidden_membership`.
   - Cập nhật `lastUsedAt` có throttle `60_000 ms` qua `runInBackground` nếu có.
5. **No-store response wrapper:** `buildMcpNoStoreResponse` áp đặt `Cache-Control: no-store` (giữ `no-transform` thành `no-store, no-transform` cho SSE) và ép `body: null` cho status `204`/`205`/`304`.
6. **Lazy `mailer` getter:** giữ `get mailer() { return deps.mailer; }` khi truyền xuống `buildTeacherMcpServer` để read tools và failed writes không bao giờ kích hoạt `getMailer()`.
7. **Path independence trong `@modelcontextprotocol/server@2.4.0`:** đã kiểm tra `dist/` của SDK — `createMcpHandler` với `legacy: "stateless"` không phân nhánh theo dấu `/` cuối trên request pathname (hàm `stripTrailingSlash` chỉ dùng cho OAuth Protected Resource Metadata, không bật ở endpoint này). Đã xác nhận thực nghiệm cả `POST /mcp` lẫn `POST /mcp/` đều trả `200` SSE/JSON-RPC chuẩn.

### 1.5. Kiểm toán `packages/api/src/mcp-token-contracts.ts`

- **Giữ nguyên 100%** `mcpPath: z.literal("/mcp")` tại `mcpTokenListResponseSchema` (dòng 36) và `mcpPath: "/mcp" as const` tại `apps/server/src/routes/mcp-tokens.ts` (dòng 67).
- Lý do: `/mcp` vẫn là canonical URL (mọi helper frontend `buildMcpEndpointUrl`, `buildAntigravityConfigJson`, `buildAntigravityCliCommand`, `buildClaudeDesktopConfigJson` đều xuất `<base>/mcp`). Đổi literal sẽ làm hỏng các tab trình duyệt cũ đang mở khi deploy rolling và phá test contract `packages/api/src/mcp-token-contracts.test.ts` mà không đem lại lợi ích kỹ thuật.

---

## 2. `McpServer` `instructions` & Prompts Client-Agnostic

### 2.1. Xác nhận chữ ký API của `@modelcontextprotocol/server@2.4.0`

Trích xuất trực tiếp từ `node_modules/.pnpm/@modelcontextprotocol+server@2.4.0/node_modules/@modelcontextprotocol/server/dist/mcp-BCJHyo7l.d.mts`:

```ts
type ServerOptions = ProtocolOptions & {
  capabilities?: ServerCapabilities;
  instructions?: string;
  // ...
};

type McpServerOptions = ServerOptions & {
  maxToolInputElements?: number;
};

declare class McpServer {
  constructor(serverInfo: Implementation, options?: McpServerOptions);
  // ...
}
```

Kiểm chứng runtime bằng `@modelcontextprotocol/client@2.4.0` (`StreamableHTTPClientTransport`):
- `POST /mcp/` với `method: "initialize"` trả JSON-RPC result chứa `"instructions": "..."`.
- `client.getInstructions()` đọc lại chính xác chuỗi đã cấu hình trên cả `/mcp` lẫn `/mcp/`.

### 2.2. Tại sao `instructions` quan trọng với Google Antigravity

Theo `https://antigravity.google/docs/mcp.md` (mục *Tool loading: lazy vs. eager*):
- Mặc định mọi MCP tool trong Antigravity đều **lazy-loaded**.
- Khi kết nối, Antigravity ghi schema từng tool ra `<app-data-dir>/mcp/<serverName>/<toolName>.json` (`~/.gemini/antigravity/mcp/<serverName>/` cho App/IDE hoặc `~/.gemini/antigravity-cli/mcp/<serverName>/` cho CLI) và **ghi kèm file `instructions.md` nếu server trả `instructions` lúc `initialize`**.
- Trong system prompt của agent, Antigravity chỉ liệt kê **tên tool** (nhóm `Eager`/`Lazy`) và đường dẫn thư mục chứa schema + `instructions.md`. Do đó, `instructions` ngắn gọn, giàu tín hiệu định tuyến workflow và ranh giới an toàn là nơi tốt nhất để agent gọi đúng chuỗi tool ngay từ lượt đầu mà không cần bật `eager: true` cho cả 23 tool (gây tốn token cố định ở mọi turn).

### 2.3. Nội dung & giới hạn độ dài `TEACHER_MCP_INSTRUCTIONS`

Khai báo export constant tại `apps/server/src/lib/mcp/server.ts` (để cả `buildTeacherMcpServer` lẫn `mcp.test.ts` import dùng lại trực tiếp, tránh drift):

- **Ngân sách độ dài cứng:** `<= 1,500` ký tự (tương đương ~250–300 tokens).
- **Ngôn ngữ:** tiếng Anh ngắn gọn, trực diện (phù hợp token-efficiency của system prompt/model instructions đa ngôn ngữ).
- **Nội dung chốt:**

```ts
export const TEACHER_MCP_INSTRUCTIONS = [
	"Teacher OS MCP for IELTS teachers (org-scoped, stateless).",
	"",
	"Workflows:",
	'1. Assignments & Full Tests: Call `get_assignment_catalog` (or read `teacheros://catalog/assignments`) before `create_assignment_prompt` / `create_assignment_test`. Default new prompts to `status="draft"`; Listening without audio and Diagram/Map without image+pins stay `draft`. Put Speaking chunks in `wordBank`, not `note`. Attempted prompts/tests allow metadata updates only.',
	"2. Vocab Bank (org bank only, `/teacher/vocab`): Call `get_vocab_catalog` (or read `teacheros://catalog/vocab`) before `import_vocab_decks`. Vietnamese `translation` is required. Batch 100-200 words (or CSV) within the 512 KiB body limit; check `duplicateTitles` warnings.",
	'3. Class Session Assignments: Run `list_classes` -> `list_class_sessions` -> `list_class_assignments` -> `list_assignment_prompts(status="ready")` -> `assign_prompt_to_class_session` with valid `session_date` and Vietnam-time (`Asia/Ho_Chi_Minh`) `due`/`due_time`.',
	"",
	"Safety:",
	"- No delete/remove tools; class assignments cannot be undone via MCP.",
	"- `assign_prompt_to_class_session` targets ALL active students (1-100) and sends immediate in-app + email notifications; confirm class, session, prompt, and due date/time if ambiguous.",
	"- Zero student PII, tuition, or media uploads; share returned web URLs (`editUrl`, `vocabBankUrl`, `classUrl`) for audio/images or web-only edits.",
].join("\n");
```

Kiểm tra độ dài chuỗi trên: 1,398 ký tự (`< 1,500` ký tự) — đủ bao quát 3 workflow, 2 resource URI, giới hạn 512 KiB, múi giờ VN `Asia/Ho_Chi_Minh`, draft-first, `wordBank`, lock rule, không tool xoá, xác nhận trước khi giao bài và không lộ PII/media upload. *(Không chèn secret, URL riêng tư hay tên client cụ thể vào `instructions`.)*

Cập nhật constructor trong `buildTeacherMcpServer` (`apps/server/src/lib/mcp/server.ts`, khoảng dòng 395–398):

```ts
	const server = new McpServer(
		{
			name: "teacher-os-mcp",
			version: "1.0.0",
		},
		{
			instructions: TEACHER_MCP_INSTRUCTIONS,
		},
	);
```

### 2.4. Tổng quát hóa 4 MCP prompt `description` sang client-agnostic

Giữ nguyên 100% `name`, `title`, `argsSchema`, và nội dung `messages` — **chỉ đổi duy nhất `description`**:

| # | File & dòng | Prompt `name` (giữ nguyên) | `description` hiện tại | `description` mới |
| --- | --- | --- | --- | --- |
| 1 | `apps/server/src/lib/mcp/server.ts:423` | `create_ielts_prompt` | `"Hướng dẫn Claude soạn một đề bài tập chuẩn Teacher OS (6 kỹ năng) bằng MCP tools."` | `"Hướng dẫn trợ lý AI soạn một đề bài tập chuẩn Teacher OS (6 kỹ năng) bằng MCP tools."` |
| 2 | `apps/server/src/lib/mcp/server.ts:461` | `create_ielts_full_test` | `"Hướng dẫn Claude soạn các part còn thiếu và ghép thành một Full Test hoàn chỉnh."` | `"Hướng dẫn trợ lý AI soạn các part còn thiếu và ghép thành một Full Test hoàn chỉnh."` |
| 3 | `apps/server/src/lib/mcp/vocab-tools.ts:209` | `import_vocab_decks` | `"Hướng dẫn Claude soạn và import bộ từ vựng (Word & Chunk, IPA, từ loại, nghĩa tiếng Việt, ví dụ) vào Ngân hàng từ vựng Teacher OS."` | `"Hướng dẫn trợ lý AI soạn và import bộ từ vựng (Word & Chunk, IPA, từ loại, nghĩa tiếng Việt, ví dụ) vào Ngân hàng từ vựng Teacher OS."` |
| 4 | `apps/server/src/lib/mcp/class-assignment-tools.ts:113` | `assign_homework_to_session` | `"Hướng dẫn Claude tìm đúng lớp học, buổi học hợp lệ, đề sẵn sàng (ready) và giao bài tập cho buổi học đó một cách an toàn."` | `"Hướng dẫn trợ lý AI tìm đúng lớp học, buổi học hợp lệ, đề sẵn sàng (ready) và giao bài tập cho buổi học đó một cách an toàn."` |

Đã grep toàn bộ `apps/server/src/lib/mcp/`: không còn bất kỳ chuỗi `"Claude"` nào khác trong tool/resource/prompt metadata. (2 chuỗi `"Claude Desktop"` ở `mcp.test.ts:145` và `mcp-class-assignments.test.ts:736` chỉ là fixture `name` khi tạo token test — giữ nguyên.)

---

## 3. Hợp đồng Helper Frontend & Ranh giới UI (`apps/web`)

### 3.1. Helper thuần tại `apps/web/src/lib/repos/mcp-tokens.ts`

Giữ nguyên toàn bộ API client hiện có (`mcpTokensQueryKey`, `McpTokenRequestError`, `fetchMcpTokens`, `mcpTokensQueryOptions`, `createMcpTokenRequest`, `revokeMcpTokenRequest`). Chuẩn hoá các builder config như sau:

```ts
export function buildMcpEndpointUrl(apiBaseUrl: string): string {
	const normalizedBase = apiBaseUrl.trim().replace(/\/+$/, "");
	return `${normalizedBase}/mcp`;
}

export function buildClaudeDesktopConfigJson(
	apiBaseUrl: string,
	token: string,
): string {
	const mcpUrl = buildMcpEndpointUrl(apiBaseUrl);
	return JSON.stringify(
		{
			mcpServers: {
				"teacher-os": {
					command: "npx",
					args: [
						"-y",
						"mcp-remote",
						mcpUrl,
						"--header",
						`Authorization:Bearer ${token}`,
					],
				},
			},
		},
		null,
		2,
	);
}

export function buildAntigravityConfigJson(
	apiBaseUrl: string,
	token: string,
): string {
	const mcpUrl = buildMcpEndpointUrl(apiBaseUrl);
	return JSON.stringify(
		{
			mcpServers: {
				"teacher-os": {
					serverUrl: mcpUrl,
					headers: {
						Authorization: `Bearer ${token}`,
					},
				},
			},
		},
		null,
		2,
	);
}

function escapeDoubleQuotedShellArg(value: string): string {
	return value.replace(/[\r\n]+/g, "").replace(/[\\"$`]/g, "\\$&");
}

export function buildAntigravityCliCommand(
	apiBaseUrl: string,
	token: string,
): string {
	const mcpUrl = buildMcpEndpointUrl(apiBaseUrl).replace(/[\r\n]+/g, "");
	const safeToken = escapeDoubleQuotedShellArg(token.trim());
	const safeUrl = /^[A-Za-z0-9_.:/-]+$/.test(mcpUrl)
		? mcpUrl
		: `"${escapeDoubleQuotedShellArg(mcpUrl)}"`;
	return `agy mcp add --type http -H "Authorization: Bearer ${safeToken}" teacher-os ${safeUrl}`;
}
```

**Ghi chú hợp đồng từng hàm:**
- `buildMcpEndpointUrl(apiBaseUrl)`:
  - Trim khoảng trắng đầu/cuối và xoá toàn bộ trailing slash (`/+$`), sau đó nối đúng `"/mcp"`.
  - Ví dụ: `"  https://api.example.com///  "` → `"https://api.example.com/mcp"`.
  - Lưu ý biên: chuỗi `apiBaseUrl` đến từ `getApiBaseUrl()` → `getServerUrl(env.VITE_SERVER_URL)` (luôn là origin đầy đủ `https://api.<domain>` hoặc `http://localhost:8000`). Nếu gọi trực tiếp với `"https://api.example.com/mcp"` (edge case người gọi truyền thừa), hàm này không tự đoán cắt `/mcp` — caller phải luôn truyền API base URL đúng hợp đồng `apiBaseUrl`.
- `buildClaudeDesktopConfigJson(apiBaseUrl, token)`:
  - **Tương thích ngược 100%**: đầu ra byte-for-byte giống hệt bản trước (kể cả format `Authorization:Bearer ${token}` không khoảng trắng sau `:` mà `mcp-remote` yêu cầu).
- `buildAntigravityConfigJson(apiBaseUrl, token)`:
  - Dùng khóa chính thức `serverUrl` (theo `https://antigravity.google/docs/mcp.md`), **không** dùng `httpUrl`/`sseUrl` (không được Antigravity hỗ trợ).
  - Không hard-code `timeoutSeconds` (giữ mặc định `180s`/tool call, `300s` connect của Antigravity là dư cho mọi tool dưới trần Cloudflare Workers).
  - Không đặt `tools.<name>.eager: true` (giữ lazy-loading tối ưu token kết hợp `TEACHER_MCP_INSTRUCTIONS`).
  - Header chuẩn RFC 6750: `"Authorization": "Bearer ${token}"` (có 1 dấu cách sau `Bearer`).
  - Ví dụ output (với token giả lập):
    ```json
    {
      "mcpServers": {
        "teacher-os": {
          "serverUrl": "https://api.example.com/mcp",
          "headers": {
            "Authorization": "Bearer tos_mcp_demo_token_0001"
          }
        }
      }
    }
    ```
- `buildAntigravityCliCommand(apiBaseUrl, token)`:
  - Khớp cú pháp chính thức trong `antigravity.google/docs/mcp.md`: `agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os <mcpUrl>`.
  - `escapeDoubleQuotedShellArg` loại bỏ `\r`/`\n` (chống chèn lệnh nhiều dòng) và escape `\`, `"`, `$`, `` ` `` bên trong cặp dấu ngoặc kép; nếu `mcpUrl` chứa ký tự lạ ngoài `[A-Za-z0-9_.:/-]` thì bọc ngoặc kép và escape tương tự.
  - Lưu ý hiển thị khi mask: `displayedToken` chứa ký tự `•` (`\u2022`) không thuộc nhóm escape nên preview hiển thị sạch mà không lộ secret; khi bấm **Sao chép lệnh CLI**, luôn truyền `createdSecret.rawToken`.
  - Tương thích POSIX shell (`bash`/`zsh` trên macOS/Linux) lẫn Windows (`PowerShell`/`cmd.exe` đối với token `tos_mcp_[A-Za-z0-9_-]+` và URL HTTPS chuẩn).
  - Lưu ý bảo mật kèm theo UI/docs: `agy mcp add` có thể lưu command vào shell history; nếu cần tránh history, giáo viên nên dán JSON trực tiếp vào `~/.gemini/config/mcp_config.json` hoặc thêm dấu cách đầu lệnh trên bash/zsh (`HISTCONTROL=ignorespace`).

### 3.2. Ranh giới tích hợp UI (`mcp-token-card.tsx` & `profile.tsx`)

*(Chi tiết layout/copy cuối cùng thuộc `ux-spec.md` & `po-spec.md`; mục này chốt ranh giới kỹ thuật & `data-testid` để không vỡ test hiện tại.)*

1. **Quản lý tab client trong `McpTokenCard` (`apps/web/src/components/profile/mcp-token-card.tsx`):**
   - State cục bộ: `const [clientTab, setClientTab] = useState<"antigravity" | "claude-desktop">("antigravity");` (hoặc giữ `"claude-desktop"` làm mặc định nếu `ux-spec.md` yêu cầu — đề xuất `"antigravity"` vì không cần Node.js; dù mặc định nào, chuyển tab không thay đổi `revealed` hay gọi lại API).
   - **Tập `data-testid` giữ nguyên tương thích ngược:**
     - `mcp-token-name-input`, `mcp-token-expiry-select`, `mcp-token-create-btn`, `mcp-token-forbidden-notice`
     - `mcp-token-reveal-panel`, `mcp-token-secret-value`, `mcp-token-toggle-reveal`, `mcp-token-copy-raw`, `mcp-token-dismiss-secret`
     - `mcp-token-config-preview`, `mcp-token-copy-json` (nội dung preview/copy tương ứng tab đang chọn: Antigravity JSON hoặc Claude Desktop JSON)
     - `mcp-token-item-${id}`, `mcp-token-revoke-${id}`, `mcp-token-confirm-revoke-${id}`
   - **Tập `data-testid` mới cho Antigravity:**
     - `mcp-client-tab-antigravity`
     - `mcp-client-tab-claude-desktop`
     - `mcp-token-endpoint-url` (hiển thị `buildMcpEndpointUrl(baseUrl)` — không chứa token)
     - `mcp-token-copy-endpoint-url`
     - `mcp-token-copy-bearer-header` (copy `Bearer ${createdSecret.rawToken}` để dán vào nút `+ Add extra header` của Antigravity App UI mà không cần gõ tay)
     - `mcp-token-antigravity-cli-preview` (hiển thị `buildAntigravityCliCommand(baseUrl, displayedToken)`)
     - `mcp-token-copy-antigravity-cli` (copy `buildAntigravityCliCommand(baseUrl, createdSecret.rawToken)`)
2. **6 bất biến bảo mật & responsive bắt buộc:**
   - Mọi preview chứa token (raw secret, JSON config, CLI command) **bắt buộc dùng `displayedToken`** (mask `tos_mcp_xxxxxx••••••••••` mặc định khi `revealed === false`); mọi nút copy **dùng `createdSecret.rawToken`**.
   - Đổi tab giữa Antigravity và Claude Desktop **không** tự đặt `revealed = true`.
   - Bấm **Đã lưu, đóng khung này** hoặc thu hồi đúng token đang mở (`createdSecret.token.id === tokenId`) phải reset cả `createdSecret = null` lẫn `revealed = false`.
   - **Không** lưu `rawToken` vào `localStorage`, `sessionStorage`, URL query/hash, hay `console.*`.
   - Khi `403` (TA): ẩn toàn bộ form, badge, tabs chọn client và hướng dẫn cấu hình; chỉ hiện hộp thông báo trung tính `mcp-token-forbidden-notice`.
   - Mọi khối `<pre>`/`<code>` dài (JSON, CLI command, URL, token) dùng `min-w-0 max-w-full overflow-x-auto` để không tràn layout ở viewport hẹp.
3. **Copy client-agnostic tại `profile.tsx` & `mcp-token-card.tsx`:**
   - `apps/web/src/routes/_auth/profile.tsx:69`: cập nhật `PageHead` `lead` từ `"… và kết nối Claude Desktop (MCP)."` → `"… và kết nối trợ lý AI qua MCP (Antigravity, Claude Desktop)."`.
   - `apps/web/src/components/profile/mcp-token-card.tsx`: cập nhật tiêu đề thẻ (`Kết nối trợ lý AI (MCP)` / `Google Antigravity & Claude Desktop (MCP)`), toast thành công (`Đã tạo mã kết nối MCP`), và 2 thông báo lỗi TA 403 (dòng 119, 147) sang ngôn ngữ client-agnostic — đồng bộ assert trong `apps/web/src/components/profile/mcp-token-card.test.tsx` (dòng 239, 263).

---

## 4. Chiến lược Cập nhật Tài liệu (`docs/`)

| File | Hành động | Nội dung chi tiết cần cập nhật |
| --- | --- | --- |
| `docs/antigravity-mcp.md` | **Tạo mới** | Hướng dẫn đầy đủ bằng tiếng Việt cho **Google Antigravity**: (1) Yêu cầu (không cần Node.js/`npx mcp-remote`, tài khoản Teacher OS hợp lệ); (2) Tạo mã tại `/teacher/profile` (giới hạn 10 mã, chọn hạn, thu hồi tức thì); (3) Cài đặt theo 4 bề mặt: **Antigravity App UI** (`Plugins → Installed → MCP Servers → Add MCP Server (+) → + Custom` → nhập `https://api.<domain>/mcp`, đặt tên `teacher-os`, `+ Add extra header` `Authorization` / `Bearer <token>` → `Add`; lưu ý đổi *Settings → General → Interface Layout* từ *Knowledge Work* sang *Software Engineering* nếu ẩn mục MCP Servers), **Antigravity IDE & Extensions** (`…` → `MCP Servers → Manage MCP Servers → View raw config`, global `~/.gemini/config/mcp_config.json` vs workspace `<workspace>/.agents/mcp_config.json` kèm cảnh báo Workspace Restricted Mode và **tuyệt đối không commit token vào Git**), **Antigravity CLI** (`agy mcp add --type http -H "Authorization: Bearer <token>" teacher-os https://api.<domain>/mcp`, `/mcp` panel, `agy mcp list/enable/disable/remove`, cảnh báo shell history); (4) Ghi chú lazy-loading & `instructions.md` tự động nạp; (5) Ví dụ prompt 3 nhóm workflow (Assignments & Full Test, Vocab Bank, Class Session Assignment); (6) Giới hạn an toàn (draft-first, lock, không xoá, không PII, không upload audio/ảnh); (7) Bảng xử lý sự cố (401 token hết hạn/thu hồi, 403 TA/`TEACHER_EMAILS`, Antigravity hiện nút *Authenticate*/OAuth thay vì header, Restricted Mode chặn config workspace, Knowledge Work layout ẩn menu MCP). |
| `docs/claude-desktop-mcp.md` | **Giữ nguyên đường dẫn** | Không đổi tên/di chuyển để **0 broken link**. Thêm callout `> [!TIP]` ngay sau đoạn mở đầu trỏ sang `[Google Antigravity](./antigravity-mcp.md)` cho người dùng không muốn cài Node.js/`npx mcp-remote`; cập nhật tham chiếu tên thẻ UI trên `/teacher/profile` nếu đổi sang client-agnostic. |
| `docs/index.md` | **Cập nhật** (dòng 11) | Giữ nguyên mục `[Claude Desktop MCP](./claude-desktop-mcp.md)` và thêm ngay dưới: `- [Google Antigravity MCP](./antigravity-mcp.md) - hướng dẫn kết nối Google Antigravity (App, IDE, Extensions, CLI) với Teacher OS qua Remote MCP (/mcp, /mcp/)`. |
| `docs/system-architecture.md` | **Cập nhật** (dòng 40, 75–77) | Dòng 40 (Boundary map): cập nhật `(/mcp, /mcp/)`, ghi nhận `TEACHER_MCP_INSTRUCTIONS` + prompts client-agnostic, và thêm link `[docs/antigravity-mcp.md](./antigravity-mcp.md)` cạnh `docs/claude-desktop-mcp.md`. Dòng 75–77: giữ nguyên quy tắc cũ, không đổi coarse scopes (`assignments:write`, `vocab:write`, `classes:assign`). |
| `docs/production-release-runbook.md` | **Cập nhật** (mục `## Token MCP ...` dòng 1052–1058) | Đổi/bổ sung tiêu đề bao gồm Google Antigravity (ghi rõ **0 DB migration**, tái sử dụng bảng `mcp_token` từ `0099`), thêm link `docs/antigravity-mcp.md`, và bổ sung smoke check `curl` cho `POST /mcp/` (`200`, có `instructions`, `Cache-Control: no-store`) và `GET /mcp/` (`405`). |
| `docs/codebase-summary.md` | **Tùy chọn cập nhật** (dòng 77) | Cập nhật `Remote MCP (/mcp, /mcp/)` và bổ sung tham chiếu `apps/web/src/lib/repos/mcp-tokens.ts`, `apps/web/src/components/profile/mcp-token-card.tsx`. |

---

## 5. Danh sách File Thay đổi Tối thiểu (Blast Radius)

| Nhóm | File | Loại thay đổi | Tóm tắt thay đổi | Mức rủi ro |
| --- | --- | --- | --- | :---: |
| Backend | `apps/server/src/app.ts` | Sửa nhỏ | Thêm `isMcpEndpointPath`, bypass `corsMiddleware` cho `/mcp` và `/mcp/`, mount chung `mcpRouter` lên cả 2 path. | Thấp |
| Backend | `apps/server/src/lib/mcp/server.ts` | Sửa nhỏ | Export `TEACHER_MCP_INSTRUCTIONS`, truyền `{ instructions }` vào `new McpServer(...)`, đổi `description` 2 prompts (`create_ielts_prompt`, `create_ielts_full_test`). | Thấp |
| Backend | `apps/server/src/lib/mcp/vocab-tools.ts` | 1 dòng | Đổi `description` prompt `import_vocab_decks` (`Claude` → `trợ lý AI`). | Rất thấp |
| Backend | `apps/server/src/lib/mcp/class-assignment-tools.ts` | 1 dòng | Đổi `description` prompt `assign_homework_to_session` (`Claude` → `trợ lý AI`). | Rất thấp |
| Backend | `apps/server/src/routes/mcp.ts` | Tùy chọn (comment) | Cập nhật JSDoc dòng 47 ghi `(/mcp and /mcp/)`; **0 thay đổi logic runtime**. | Không |
| Frontend | `apps/web/src/lib/repos/mcp-tokens.ts` | Mở rộng hàm thuần | Thêm `buildMcpEndpointUrl`, `buildAntigravityConfigJson`, `buildAntigravityCliCommand`; tái dùng helper trong `buildClaudeDesktopConfigJson`. | Thấp |
| Frontend | `apps/web/src/components/profile/mcp-token-card.tsx` | Mở rộng UI | Tabs Antigravity / Claude Desktop, hiển thị Endpoint URL + JSON + CLI command (masked mặc định) + copy buttons + copy client-agnostic + cảnh báo bảo mật `.agents/mcp_config.json`/shell history. | Thấp |
| Frontend | `apps/web/src/routes/_auth/profile.tsx` | 1 dòng | Cập nhật `PageHead` `lead` sang client-agnostic. | Rất thấp |
| Tests | `apps/server/src/routes/mcp.test.ts` | Bổ sung test | Bao phủ `/mcp/`, `instructions`, prompt descriptions, `OPTIONS`/Origin/401/403/413/405/`no-store`, negative paths `/mcpfoo`, `/mcp/foo`, `/mcp//`, `/mcp-tokens`, lazy `mailer`. | Không |
| Tests | `apps/web/src/lib/repos/mcp-tokens.test.ts` | Bổ sung test | Unit test 3 helper mới (`buildMcpEndpointUrl`, `buildAntigravityConfigJson`, `buildAntigravityCliCommand` gồm escape shell & CRLF) + giữ nguyên test `buildClaudeDesktopConfigJson`. | Không |
| Tests | `apps/web/src/components/profile/mcp-token-card.test.tsx` | Cập nhật & bổ sung | Cập nhật assert toast client-agnostic + kiểm tra tabs, mask mặc định mọi preview, copy raw token/JSON/header/CLI/URL, TA 403 ẩn tabs, tràn chữ 80 ký tự. | Không |
| Tests | `apps/web/src/routes/_auth/profile.test.tsx` | Bổ sung (nếu cần) | Xác minh `PageHead` lead mới (hoặc giữ nguyên vì hiện chưa assert câu lead). | Không |
| Docs | `docs/antigravity-mcp.md` | Tạo mới | Hướng dẫn 4 bề mặt Antigravity, ví dụ prompt, safety, troubleshooting. | Không |
| Docs | `docs/claude-desktop-mcp.md`, `docs/index.md`, `docs/system-architecture.md`, `docs/production-release-runbook.md` *(+ tùy chọn `docs/codebase-summary.md`)* | Cập nhật nhỏ | Liên kết chéo, ghi nhận `/mcp/`, `instructions`, 0 DB migration, smoke `curl`. | Không |
| **DB / Contracts / Infra** | **`packages/db/**`, `packages/api/**`, `packages/infra/**`** | **0 file** | **0 DB migration, 0 thay đổi wire contract, 0 thay đổi env/binding.** | **Không** |

---

## 6. Rà soát Bảo mật & Tương thích ngược

### 6.1. Ma trận kiểm soát bảo mật

| Vector bảo mật | Kiểm soát / Đánh giá | Trạng thái |
| --- | --- | :---: |
| **Lưu trữ & redact token** | D1 chỉ lưu SHA-256 hex digest (`mcp_token.token_hash`) + `token_prefix`; `redactResetToken` trong `apps/server/src/log-redaction.ts` che mọi `tos_mcp_[A-Za-z0-9_-]{8,}` trong logger middleware của Hono. | Giữ nguyên |
| **Cấm token trong query URL** | `parseBearerToken` chỉ đọc header `Authorization: Bearer ...`; truyền `?token=...` trả `401`. Không xuất query token ở bất kỳ helper/doc nào. | Giữ nguyên |
| **`Origin` check (DNS rebinding)** | Desktop/CLI Antigravity thường không gửi `Origin` → cho qua và xác thực bằng Bearer PAT. Nếu trình duyệt/trang web độc hại gửi `Origin` khác `CORS_ORIGIN` tới `/mcp` hoặc `/mcp/` → bị chặn `403 origin not allowed` (kể cả `OPTIONS`). | Đảm bảo trên cả `/mcp` và `/mcp/` |
| **Bypass global cookie CORS** | `isMcpEndpointPath(c.req.path)` bỏ qua `corsMiddleware` cho đúng `/mcp` và `/mcp/` → không bao giờ phát header `Access-Control-Allow-Credentials: true` cho MCP. | Đảm bảo (ADR-1) |
| **Trần kích thước request** | `MAX_MCP_BODY_BYTES = 512 * 1024` áp dụng trước auth (`Content-Length`) và trong `createMcpHandler` (`maxRequestBodySize`). | Giữ nguyên |
| **Chống cache response** | `buildMcpNoStoreResponse` gắn `Cache-Control: no-store` (hoặc `no-store, no-transform` cho SSE) trên mọi mã `200`, `202`, `204`, `304`, `401`, `403`, `405`, `413`. | Giữ nguyên |
| **Phân quyền PAT 4 lớp** | Token tồn tại/chưa thu hồi/chưa hết hạn (`401`) → `user.role === "teacher"` (`403 forbidden_role`) → `TEACHER_EMAILS` + `emailVerified || assumeEmailVerified` (`403 forbidden_teacher`) → `membership.role` qua `canPublishGrade` chặn TA (`403 forbidden_membership`). | Giữ nguyên |
| **Lazy `mailer`** | Getter `get mailer() { return deps.mailer; }` giữ nguyên; read tools và lỗi không kích hoạt `getMailer()`. | Giữ nguyên |
| **Không lộ PII / không tool xoá** | 23 tools giữ nguyên hoàn toàn (0 `delete`/`remove` tool); không trả tên/email/ID học viên, học phí hay secret Zoom. | Giữ nguyên |
| **Hành vi OAuth auto-discovery của Antigravity** | Tài liệu Antigravity ghi nếu gặp `401` mà server không có OAuth metadata, UI có thể hiển thị trạng thái *Authenticate*. Hướng dẫn & troubleshooting trong `docs/antigravity-mcp.md` phải nói rõ: **không bấm Authenticate OAuth**, thay vào đó kiểm tra lại header `Authorization: Bearer tos_mcp_...` (tạo mã mới tại `/teacher/profile` nếu hết hạn/thu hồi). | Đã xử lý qua docs/UI |
| **Lộ token qua `.agents/mcp_config.json` (Git)** | Antigravity nạp cả workspace config `<workspace>/.agents/mcp_config.json`. Nếu người dùng đặt token thật vào workspace repo và commit sẽ lộ PAT. **Khuyến nghị mặc định dùng global `~/.gemini/config/mcp_config.json`**; nếu buộc phải dùng file workspace thì thêm `.agents/mcp_config.json` vào `.gitignore`. | Cảnh báo rõ trong UI + `docs/antigravity-mcp.md` |
| **Lộ token qua shell history & shell injection** | `buildAntigravityCliCommand` escape `\`, `"`, `$`, `` ` `` và strip CRLF; UI/docs nhắc người dùng ưu tiên dán JSON nếu không muốn PAT lưu trong `~/.zsh_history` / `~/.bash_history` / PowerShell `PSReadLine`. | Đã xử lý |

### 6.2. Ma trận tương thích ngược

| Bề mặt hiện hữu | Ảnh hưởng | Cam kết |
| --- | --- | --- |
| Claude Desktop + `npx mcp-remote` (`POST /mcp`) | `instructions` là trường tùy chọn chuẩn MCP (2025-03-26+); endpoint `/mcp`, auth, 23 tools, 2 resources, 4 prompts giữ nguyên tên & schema. | **100% tương thích ngược.** |
| `buildClaudeDesktopConfigJson` | Chỉ tái dùng `buildMcpEndpointUrl`, giữ nguyên output byte-for-byte (`Authorization:Bearer <token>`). | **100% tương thích ngược.** |
| REST `/api/mcp-tokens` & `mcpTokenListResponseSchema` | `mcpPath: z.literal("/mcp")` không đổi. | **100% tương thích ngược.** |
| PAT đã phát hành trong D1 (`mcp_token`) | Không đổi schema, hash hay prefix; token cũ dùng ngay được cho cả Claude Desktop lẫn Antigravity. | **100% tương thích ngược.** |
| Liên kết tài liệu `docs/claude-desktop-mcp.md` | Giữ nguyên đường dẫn, không đổi tên file. | **0 broken link.** |

### 6.3. Lộ trình mở rộng Phase 2 (không nằm trong PR này)

Nếu sau này cần phân phối Teacher OS MCP lên **Antigravity Marketplace Plugins** hoặc dùng **Antigravity Remote Agents** (`antigravity.google.com`) không dán PAT thủ công:
1. Bổ sung OAuth 2.1 + PKCE (`S256`) + Protected Resource Metadata (`/.well-known/oauth-protected-resource`, `resource` khớp `/mcp`) + hỗ trợ **CIMD** (`https://antigravity.google/oauth/client-metadata.json` cho local surfaces) và/hoặc **DCR** (RFC 7591) với 2 redirect URI: `https://antigravity.google/oauth-callback` và `https://antigravity.google.com/oauth/callback`.
2. Thêm bảng/cột per-token `scopes` trong migration D1 riêng để tách quyền `assignments:write`, `vocab:write`, `classes:assign`.

---

## 7. Ma trận Kiểm thử Chi tiết

### 7.1. Backend — `apps/server/src/routes/mcp.test.ts`

| Mã TC | Kịch bản kiểm thử | Đầu vào / Điều kiện | Kỳ vọng |
| --- | --- | --- | --- |
| `T-BE-01` | `POST /mcp/` initialize + `instructions` | `StreamableHTTPClientTransport` trỏ `http://localhost:8000/mcp/` với Bearer `teacher1Token` | Kết nối thành công; `client.getInstructions()` bằng đúng `TEACHER_MCP_INSTRUCTIONS`; độ dài `TEACHER_MCP_INSTRUCTIONS.length <= 1500`; không rỗng; chứa cả 3 nhóm workflow và 2 URI `teacheros://catalog/assignments`, `teacheros://catalog/vocab`. |
| `T-BE-02` | `POST /mcp/` listTools khớp `POST /mcp` | Gọi `client.listTools()` qua `/mcp/` | Trả đúng 23 tool giống hệt `/mcp`; 0 tool chứa `delete`/`remove`. |
| `T-BE-03` | 4 prompts client-agnostic | Gọi `client.listPrompts()` | Đúng 4 prompt `create_ielts_prompt`, `create_ielts_full_test`, `import_vocab_decks`, `assign_homework_to_session`; mỗi `description` chứa `"trợ lý AI"` và **không** chứa `"Claude"` (không phân biệt hoa/thường). |
| `T-BE-04` | Auth `401` / `403` trên `/mcp/` | Thiếu Bearer, token sai, token hết hạn/thu hồi, token student/admin/TA, user ngoài `TEACHER_EMAILS` | Khớp 100% status code (`401`/`403`), header `WWW-Authenticate` (khi `401`), JSON error code, và `Cache-Control: no-store`. |
| `T-BE-05` | `Origin` check & bypass global CORS trên `/mcp/` | (a) `POST /mcp/` với `Origin: https://evil.example`; (b) `OPTIONS /mcp/` với `Origin: https://evil.example`; (c) `OPTIONS /mcp/` với `Origin: http://localhost:8001` không Bearer; (d) `POST /mcp/` với `Origin: http://localhost:8001` và Bearer hợp lệ | (a) `403`, `no-store`; (b) `403`, không có `Access-Control-Allow-Credentials`; (c) `401`, không có `Access-Control-Allow-Credentials`; (d) `200`, không có `Access-Control-Allow-Credentials`. |
| `T-BE-06` | `413` body limit trên `/mcp/` | `POST /mcp/` với `Content-Length: 614400` | `413 { error: "request body too large" }`, `Cache-Control: no-store`. |
| `T-BE-07` | `202` notification & `405` GET/DELETE trên `/mcp/` | `POST /mcp/` `notifications/initialized`; `GET /mcp/`; `DELETE /mcp/` với Bearer hợp lệ | Lần lượt `202`, `405`, `405`; tất cả đều có `Cache-Control` chứa `no-store` (`GET`/`DELETE` kèm `Allow: POST`). |
| `T-BE-08` | Negative path guard (không khớp rộng) | `POST` tới `/mcpfoo`, `/mcp/foo`, `/mcp//`, `/mcp-tokens` kèm Bearer hợp lệ | Toàn bộ trả `404 Not Found`. |
| `T-BE-09` | Parity `POST /mcp` (Claude Desktop) | Gọi `connectMcp` trỏ `/mcp` hiện có | Toàn bộ test suite cũ xanh; `client.getInstructions()` trả `TEACHER_MCP_INSTRUCTIONS`. |
| `T-BE-10` | Lazy `mailer` không kích hoạt trên `/mcp/` | Khởi tạo `buildApp` với getter `get mailer()` ném lỗi/tăng counter; gọi `initialize` + `listTools` + `list_classes` trên `/mcp/` | Counter = `0` (getter không được đọc). |

### 7.2. Frontend Repo Helpers — `apps/web/src/lib/repos/mcp-tokens.test.ts`

| Mã TC | Hàm kiểm thử | Đầu vào | Kỳ vọng |
| --- | --- | --- | --- |
| `T-FE-H01` | `buildMcpEndpointUrl` | `"https://api.example.com"`, `"  https://api.example.com///  "`, `"http://localhost:8000/"` | Trả `"https://api.example.com/mcp"`, `"https://api.example.com/mcp"`, `"http://localhost:8000/mcp"`. |
| `T-FE-H02` | `buildClaudeDesktopConfigJson` | `"https://api.example.com///"`, `"tos_mcp_demo_123"` | **Giữ nguyên** test hiện có: `npx -y mcp-remote https://api.example.com/mcp --header Authorization:Bearer tos_mcp_demo_123`. |
| `T-FE-H03` | `buildAntigravityConfigJson` | `"  https://api.example.com///  "`, `"tos_mcp_demo_123"` | Parse JSON hợp lệ: `{ mcpServers: { "teacher-os": { serverUrl: "https://api.example.com/mcp", headers: { Authorization: "Bearer tos_mcp_demo_123" } } } }`; không có `command`, `args`, `httpUrl`, `sseUrl`, `url`. |
| `T-FE-H04` | `buildAntigravityCliCommand` | (a) URL/token chuẩn; (b) token có khoảng trắng thừa; (c) token chứa `"`, `$`, `` ` ``, `\`, `\r\n`; (d) URL chứa ký tự ngoài `[A-Za-z0-9_.:/-]` | (a) `agy mcp add --type http -H "Authorization: Bearer tos_mcp_demo_123" teacher-os https://api.example.com/mcp`; (b) đã trim; (c) đã strip CRLF và escape `\"`, `\$`, `` \` ``, `\\`; (d) URL được bọc `"` và escape an toàn. |

### 7.3. Frontend Component — `apps/web/src/components/profile/mcp-token-card.test.tsx`

| Mã TC | Kịch bản kiểm thử | Kỳ vọng |
| --- | --- | --- |
| `T-FE-C01` | Tạo token mới & mask mặc định ở tab Antigravity | `mcp-token-secret-value`, `mcp-token-config-preview`, và `mcp-token-antigravity-cli-preview` đều **không** chứa `rawToken`; `mcp-token-endpoint-url` hiển thị đúng `https://api.staging.teacheros.io.vn/mcp`. |
| `T-FE-C02` | Copy ở tab Antigravity | Click `mcp-token-copy-endpoint-url` copy `<base>/mcp`; click `mcp-token-copy-bearer-header` copy `Bearer <rawToken>`; click `mcp-token-copy-json` copy JSON `serverUrl` có `rawToken`; click `mcp-token-copy-antigravity-cli` copy lệnh `agy mcp add` có `rawToken`. |
| `T-FE-C03` | Chuyển tab qua lại giữa Antigravity & Claude Desktop | Đổi `mcp-client-tab-claude-desktop` → preview chuyển sang `mcp-remote` (vẫn masked khi `revealed=false`), click `mcp-token-copy-json` copy JSON `mcp-remote` chứa `rawToken`; đổi lại Antigravity không tự unmask. |
| `T-FE-C04` | Reveal / Dismiss / Revoke token đang mở | Toggle `mcp-token-toggle-reveal` hiện `rawToken`; bấm `mcp-token-dismiss-secret` hoặc thu hồi đúng token đang mở làm mất hoàn toàn `mcp-token-reveal-panel`. |
| `T-FE-C05` | TA `403` (ban đầu & giữa phiên) | Cập nhật assert toast sang copy client-agnostic; `mcp-token-forbidden-notice` hiển thị trung tính, ẩn form, badge, tabs và hướng dẫn cấu hình. |
| `T-FE-C06` | Giới hạn 10/10 mã & lỗi non-403 | Giữ nguyên hành vi disable create button ở 10/10 và nút "Thử lại" ở lỗi 500. |
| `T-FE-C07` | Chống tràn Layout 80 ký tự | Device name 80 ký tự có `min-w-0 max-w-full truncate`; preview JSON, CLI command và token đều có `max-w-full overflow-x-auto`. |

### 7.4. Frontend Route — `apps/web/src/routes/_auth/profile.test.tsx`

| Mã TC | Kịch bản kiểm thử | Kỳ vọng |
| --- | --- | --- |
| `T-FE-R01` | Smoke render `PageHead` `lead` mới *(tùy chọn bổ sung)* | Xác minh `PageHead` chứa copy client-agnostic (`Antigravity`, `Claude Desktop`, `MCP`) mà không làm gãy bất kỳ assert hiện có nào. |

### 7.5. Lệnh kiểm chứng sau triển khai (Đợt 2) & Smoke `curl`

Chạy trong `/data/projects/teacher-os-feat-mcp-antigravity` sau khi Wave 2 triển khai code:

```bash
pnpm --filter server test src/routes/mcp.test.ts src/routes/mcp-tokens.test.ts src/routes/mcp-vocab.test.ts src/routes/mcp-class-assignments.test.ts
pnpm --filter web test src/lib/repos/mcp-tokens.test.ts src/components/profile/mcp-token-card.test.tsx src/routes/_auth/profile.test.tsx
pnpm check-types
pnpm exec biome check .
pnpm build
```

Smoke `curl` thủ công trên staging/local (thay `<API_URL>` và `<PAT>` trong phiên cục bộ — không lưu token vào log/chat/repo):

```bash
# 1. POST /mcp/ initialize -> 200, Cache-Control: no-store, result.instructions có mặt
curl -sS -i -X POST "<API_URL>/mcp/" \
  -H "Authorization: Bearer <PAT>" \
  -H "Content-Type: application/json" \
  -H "Accept: application/json, text/event-stream" \
  -d '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-03-26","capabilities":{},"clientInfo":{"name":"smoke","version":"1.0.0"}}}'

# 2. GET /mcp/ -> 405 Method Not Allowed, Allow: POST, Cache-Control: no-store
curl -sS -i "<API_URL>/mcp/" -H "Authorization: Bearer <PAT>" -H "Accept: text/event-stream"

# 3. Path lạ -> 404 Not Found
curl -sS -o /dev/null -w "%{http_code}\n" -X POST "<API_URL>/mcpfoo" -H "Authorization: Bearer <PAT>"
```
