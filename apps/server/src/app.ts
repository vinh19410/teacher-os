import {
	ACCOUNT_ERROR_CODES,
	type AccountErrorCode,
	STUDENT_ERROR_CODES,
	WRITE_LOCKED_ERROR,
} from "@teacher-os/api/contracts";
import {
	MAINTENANCE_OFF,
	MAINTENANCE_STATUS_PATH,
	type PublicMaintenanceStatus,
} from "@teacher-os/api/maintenance-contracts";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import { crossSubDomainCookieDomain } from "@teacher-os/auth/topology";
import { membership } from "@teacher-os/db/schema/membership";
import { organization } from "@teacher-os/db/schema/organization";
import type { DrizzleD1Database } from "drizzle-orm/d1";
import { type Context, Hono } from "hono";
import { cors } from "hono/cors";
import { logger } from "hono/logger";
import { secureHeaders } from "hono/secure-headers";
import type { ClassScope } from "./lib/access/class-scope";
import { requireRouteScope } from "./lib/access/require-route-scope";
import {
	loadMembershipAccess,
	selfProvisionBlocker,
	teacherGateError,
} from "./lib/access/teacher-gate";
import {
	admitRequests,
	admitStaff,
	admitUploads,
} from "./lib/access/write-admission";
import { isReadMethod, isWriteLocked } from "./lib/access/write-lock";
import type { AiGrader } from "./lib/ai-grading/grader";
import {
	type ApiCtxCookieConfig,
	buildApiCtxSetCookie,
	payloadToSessionUser,
	readExactCookie,
	resolveApiCtxCookieNames,
	serializeClearApiCtxCookie,
	verifyApiCtxCookie,
} from "./lib/api-ctx-cookie";
import type { CommentSuggestionRateLimiter } from "./lib/comment-suggestion/rate-limit";
import type { CommentSuggester } from "./lib/comment-suggestion/suggester";
import type { DictionaryRateLimiter } from "./lib/dictionary/rate-limit";
import type { DictionaryUpstreamClient } from "./lib/dictionary/upstream";
import type { ExamExtractor } from "./lib/exam-import/extractor";
import {
	createMaintenanceReader,
	createMaintenanceTesterCheck,
	isOpenDuringMaintenance,
	maintenanceResponse,
} from "./lib/maintenance";
import type { MediaStore } from "./lib/media-store";
import type { PlacementAiGrader } from "./lib/placement-ai/grader";
import type { QuizExplanationGenerator } from "./lib/quiz-explanation/generator";
import type { RecordingStore } from "./lib/recording-store";
import { createAdminMeRoutes } from "./lib/require-admin";
import type { SepayContext } from "./lib/sepay/sepay-client";
import type { SpeakingTranscriptAnalyzer } from "./lib/speaking-analysis/analyzer";
import type { SpeakingAnalysisRateLimiter } from "./lib/speaking-analysis/rate-limit";

export type { ZoomPoolMode } from "@teacher-os/api/contracts";

import type { ReadingIllustrationGenerator } from "./lib/study-pack/reading-image-generator";
import type { VocabAudioGenerator } from "./lib/vocab/audio-generator";
import type { VocabImageGenerator } from "./lib/vocab/image-generator";
import type { ZoomClient, ZoomConfig } from "./lib/zoom/zoom-client";
import { redactResetToken } from "./log-redaction";
import { adminFeedbackRoutes } from "./routes/admin-feedback";
import { adminLibraryRoutes } from "./routes/admin-library";
import { adminMaintenanceRoutes } from "./routes/admin-maintenance";
import { adminTeacherUiRoutes } from "./routes/admin-teacher-ui";
import { adminZoomRoutes } from "./routes/admin-zoom";
import { creditRoutes } from "./routes/credits";
import { examImportRoutes } from "./routes/exam-imports";
import { githubWebhookRoutes } from "./routes/github-webhooks";
import { kernelRoutes } from "./routes/kernel";
import { mcpRoutes } from "./routes/mcp";
import { platformCenterRoutes } from "./routes/platform-centers";
import { platformOrgMergeRoutes } from "./routes/platform-org-merge";
import { publicLeadRoutes } from "./routes/public-leads";
import { publicLibraryImagesRoutes } from "./routes/public-library-images";
import { publicPayRoutes } from "./routes/public-pay";
import { publicPlacementTestRoutes } from "./routes/public-placement-test";
import { publicSpeechModelsRoutes } from "./routes/public-speech-models";
import { readinessRoute } from "./routes/readiness";
import { sepayWebhookRoutes } from "./routes/sepay-webhooks";
import { staffInvitationRoutes } from "./routes/staff-invitations";
import { studentRoutes } from "./routes/student";
import { studentClassmatesRoutes } from "./routes/student-classmates";
import { studentDictionaryRoutes } from "./routes/student-dictionary";
import { studentFeedbackRoutes } from "./routes/student-feedback";
import { studentHistoryRoutes } from "./routes/student-history";
import { studentMaterialRoutes } from "./routes/student-materials";
import { studentPlacementTestRoutes } from "./routes/student-placement-test";
import { studentPracticeRoutes } from "./routes/student-practice";
import { zoomMeetingRoutes } from "./routes/zoom-meeting";
import type { SessionUser } from "./session";

export type Db = DrizzleD1Database<Record<string, never>>;
export type { ApiCtxCookieConfig } from "./lib/api-ctx-cookie";
// Re-export cho adapter lưu trữ của e2e (package `server` chỉ export
// `.`, `./app`, `./session`).
export {
	enforceDeclaredSize,
	type MediaByteRange,
	MediaSizeMismatchError,
	type MediaStore,
	type StoredMedia,
	type StoredMediaMeta,
} from "./lib/media-store";
export type {
	RecordingByteRange,
	RecordingPutResult,
	RecordingStore,
	StoredRecording,
	StoredRecordingMeta,
} from "./lib/recording-store";
// Re-export cho e2e fake (pattern tương tự MediaStore ở dưới).
export type {
	SepayClient,
	SepayContext,
	SepayTransaction,
	SepayTransactionPage,
} from "./lib/sepay/sepay-client";

export interface KernelCtx {
	orgId: string;
	userId: string;
	/** TOS-17 (#451): `membership.role` của thành viên trong org. Optional cho
	 * các test harness cục bộ tự set kernelCtx không qua bootstrapMiddleware. */
	role?: string;
	/** Phiên đang gọi; dùng để không cấp quyền lâu dài cho phiên đã bị xóa. */
	sessionId?: string;
	/** Chỉ có với `class_teacher`; đọc qua `classScopeOf(ctx)`, không đọc thẳng. */
	classScope?: ClassScope;
}

export type ServerApp = Hono<{ Variables: { kernelCtx: KernelCtx } }>;

/**
 * Every collaborator that touches Cloudflare bindings is injected so the
 * middleware + route chain can run under plain node in tests.
 */
export interface AppDeps {
	getDb(): Db;
	corsOrigin: string | string[];
	getSessionUser(headers: Headers): Promise<SessionUser | null>;
	authHandler(req: Request): Response | Promise<Response>;
	/**
	 * Kho file bài nói Speaking (#305) — R2 ở production, đĩa ở e2e. Optional:
	 * test hiện có không cần storage; vắng mặt (hoặc binding thiếu → trả
	 * undefined) thì các route media trả 503.
	 */
	getMediaStore?(): MediaStore | undefined;
	/**
	 * Kho audio thư viện đề (#413 phase 3) — R2 ở production, đĩa ở e2e.
	 * Vắng mặt → các route audio của /api/admin/library trả 503
	 * LIBRARY_AUDIO_DISABLED, cùng hợp đồng với `getMediaStore`.
	 */
	getLibraryAudioStore?(): MediaStore | undefined;
	/**
	 * Kho file của ngân hàng tài liệu (bucket `materials`) — R2 ở production,
	 * đĩa ở e2e. Vắng mặt → route upload/tải file tài liệu trả 503
	 * MATERIALS_DISABLED; link và metadata vẫn hoạt động.
	 */
	getMaterialsStore?(): MediaStore | undefined;
	/**
	 * Kho video recording buổi học Zoom (bucket `recordings`, vòng đời 90 ngày) —
	 * R2 ở production, đĩa ở e2e. Vắng mặt → route phát video trả 503
	 * RECORDINGS_DISABLED và sync fallback về link chia sẻ Zoom.
	 */
	getRecordingStore?(): RecordingStore | undefined;
	/**
	 * Plan #413: allowlist email admin (binding ADMIN_EMAILS đã parse; so
	 * khớp lowercase trong requireAdmin). Rỗng = không ai là admin.
	 */
	adminEmails?: string[];
	/**
	 * Email được vào xem khi LMS đang bảo trì (binding MAINTENANCE_TESTER_EMAILS
	 * đã parse; so khớp lowercase). Rỗng/vắng ⇒ bảo trì chặn tất cả.
	 */
	maintenanceTesterEmails?: string[];
	/**
	 * Allowlist email giáo viên (binding TEACHER_EMAILS). Rỗng = không giới hạn.
	 */
	teacherEmails?: string[];
	/**
	 * Cờ QA staging (`AUTH_ASSUME_EMAIL_VERIFIED === "true"`, bị chặn fail-closed
	 * trên production bởi `resolveAssumeEmailVerified`). Truyền đồng bộ với
	 * `getSessionUser` xuống `/mcp` để tài khoản giáo viên QA credential chưa xác
	 * thực email không bị `403 forbidden_teacher`. Mặc định `false`.
	 */
	assumeEmailVerified?: boolean;
	/**
	 * Plan #413: origin của console admin dùng cho CSRF /api/admin — cố ý
	 * tách khỏi `corsOrigin` (gồm cả origin teacher/student). Rỗng → mọi
	 * write /api/admin bị 403 (fail-closed).
	 */
	adminOrigins?: string | string[];
	/** Route thử tính nguyên tử của lô trên D1 thật; chỉ bật ở staging. */
	batchProbeEnabled?: boolean;
	/**
	 * SePay cá nhân thường (#320) — vắng mặt (thiếu SEPAY_WEBHOOK_SECRET) thì
	 * các route ngân hàng trả 503 SEPAY_DISABLED, y hệt hợp đồng của `getMediaStore`.
	 */
	getSepay?(): SepayContext | undefined;
	/**
	 * Webhook GitHub (#421) — secret HMAC dùng chung. Rỗng/vắng (chưa cấu
	 * hình binding) thì `/webhooks/github` trả 503 GITHUB_WEBHOOK_DISABLED,
	 * cùng hợp đồng fail-closed với `getSepay`.
	 */
	githubWebhookSecret?: string;
	/**
	 * Chạy việc dọn dẹp sau response (xoá object R2 bù trừ) — production
	 * truyền `waitUntil` để việc không bị huỷ khi client ngắt kết nối.
	 */
	runInBackground?(promise: Promise<unknown>): void;
	/**
	 * Mailer dùng chung cho hàng đợi thông báo (#454, plan TOS-21 D6) —
	 * production truyền Resend/log qua index.ts, e2e truyền recordingMailer.
	 * Vắng mặt → bản ghi vẫn tạo, email giữ `queued` + log cảnh báo.
	 */
	mailer?: Mailer;
	/**
	 * Origin cổng học viên đầu tiên cho link tuyệt đối trong email thông báo
	 * (#454). `env.STUDENT_ORIGINS` là chuỗi thô nên caller parse
	 * (`parseCORSOrigins(...)[0]`); vắng mặt → link tương đối (test node).
	 */
	studentOrigin?: string;
	/**
	 * TOS-22 (#463) D6: khoảng chờ (ms) giữa các lượt thử lại email thông báo.
	 * Production bỏ trống (dùng mặc định [2000, 5000]); chỉ test/E2E truyền [0, 0].
	 */
	notificationRetryDelaysMs?: number[];
	/**
	 * #1110: khoảng giãn (ms) giữa hai email liên tiếp khi gửi nền (`runInBackground`).
	 * Production bỏ trống (mặc định 550ms); test có thể truyền 0 để tắt chờ pacing.
	 */
	notificationSendIntervalMs?: number;
	/**
	 * #570: khoảng chờ chống spam (ms) giữa các lần gửi lại email lời mời học viên.
	 * Production mặc định 60_000 (60s); E2E truyền 0 để kiểm thử không cần sleep.
	 */
	inviteResendCooldownMs?: number;
	/**
	 * Cooldown chống spam (ms) giữa các lượt bấm "Gửi ngay" báo cáo tuần.
	 * Production mặc định 60_000 (60s); test/E2E truyền 0.
	 */
	weeklyReportManualCooldownMs?: number;
	/**
	 * TOS-33 (#481) D3: khoảng chờ (ms) giữa các lượt gọi grader trong vòng
	 * "Thử chấm lại AI" / reserve đầu. Production bỏ trống ([1s, 2s]);
	 * test/E2E truyền [0, 0].
	 */
	aiRetryDelaysMs?: number[];
	/**
	 * TOS-24 (#470): extractor bóc tách đề — Workers AI ở production (từ
	 * binding `AI`), fake ở e2e/test. Vắng mặt → route /api/exam-imports
	 * trả 503 EXAM_IMPORT_DISABLED, cùng hợp đồng fail-closed với
	 * `getMediaStore`.
	 */
	getExamExtractor?(): ExamExtractor | undefined;
	/**
	 * TOS-24 (#470): kho file đề gốc nhập AI — dùng chung bucket MEDIA với
	 * prefix `exam-imports/<orgId>/`. Vắng mặt → 503 EXAM_IMPORT_DISABLED.
	 */
	getExamImportStore?(): MediaStore | undefined;
	/**
	 * TOS-30 (#478): grader chấm nháp AI — Workers AI ở production (từ
	 * binding `AI`), fake ở e2e/test. Vắng mặt → bỏ qua chấm nháp (không draft,
	 * không đụng Credit), cùng hợp đồng fail-closed với `getExamExtractor`.
	 */
	getAiGrader?(): AiGrader | undefined;
	/**
	 * #730: grader nháp AI Writing/Speaking bài test đầu vào — OpenAI ở
	 * production (bật khi có OPENAI_API_KEY, độc lập AI_ENABLED), fake ở
	 * e2e/test. Vắng mặt → bài có thứ để chấm bị đánh dấu AI_GRADING_DISABLED.
	 */
	getPlacementAiGrader?(): PlacementAiGrader | undefined;
	/**
	 * #1180: gợi ý nhận xét tổng quan bằng AI (Human-in-the-Loop) cho cả
	 * Placement và Grading Writing/Speaking — OpenAI ở production (khi có
	 * OPENAI_API_KEY), fake ở test/E2E. Vắng mặt → 503 AI_COMMENT_DISABLED.
	 */
	getCommentSuggester?(): CommentSuggester | undefined;
	/** Rate limiter gợi ý nhận xét AI — test có thể inject để kiểm soát cửa sổ. */
	commentSuggestionRateLimiter?: CommentSuggestionRateLimiter;
	/** Speaking Transcript & Grammar/Idea Analysis (OpenAI STT + Responses API). */
	getSpeakingTranscriptAnalyzer?(): SpeakingTranscriptAnalyzer | undefined;
	speakingAnalysisRateLimiter?: SpeakingAnalysisRateLimiter;
	speakingAnalysisRetryCooldownMs?: number;
	/** LMS-FB-24: DI client upstream & rate limiter cho `GET /api/student/dictionary`. */
	dictionaryUpstream?: DictionaryUpstreamClient;
	dictionaryRateLimiter?: DictionaryRateLimiter;
	/**
	 * Generator giải thích câu hỏi tự chấm (OpenAI `gpt-6-luna` ở production,
	 * bật khi có OPENAI_API_KEY; fake ở E2E/test). Vắng mặt → bỏ qua sinh mới,
	 * vẫn đọc giải thích thủ công / cache sẵn có.
	 */
	getQuizExplanationGenerator?(): QuizExplanationGenerator | undefined;
	/** Generator tạo ảnh minh họa từ vựng qua GLM Image API (#1171). */
	getVocabImageGenerator?(): VocabImageGenerator | undefined;
	/** Generator tạo giọng đọc từ vựng qua VieNeu Cloud TTS (Phương án 1, giọng mặc định `michael`). */
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	/** Generator tạo ảnh minh họa 16:9 cho bài Reading Self Study qua GLM Image API. */
	getReadingIllustrationGenerator?(): ReadingIllustrationGenerator | undefined;
	/** Cooldown thử lại khi job tạo giải thích failed (test inject ngắn hơn). */
	quizExplanationRetryCooldownMs?: number;
	/**
	 * Lead intake (#506 D4): org đích cho POST /public/leads — org lấy từ
	 * env, KHÔNG tin client. Rỗng/vắng ⇒ route trả 503 LEAD_INTAKE_DISABLED
	 * (fail-closed như getBankHub).
	 */
	leadOrgId?: string;
	/**
	 * Lead intake (#506 D5): origin profile được phép POST /public/leads —
	 * tách khỏi `corsOrigin` (biến đó nuôi better-auth trustedOrigins và bị
	 * check topology). Rỗng ⇒ mọi POST bị 403 (fail-closed).
	 */
	leadOrigins?: string[];
	/**
	 * Lead intake (#506 D7): secret HMAC băm IP chống spam. Vắng ⇒ ipHash
	 * rỗng ⇒ bước tần suất IP bỏ qua (trần ngày vẫn chạy).
	 */
	leadIpSecret?: string;
	/**
	 * Origin app web đầu tiên cho link tuyệt đối trong email báo lead mới
	 * (#506 D13) — cùng cách `studentOrigin`.
	 */
	appOrigin?: string;
	/**
	 * Optional fetch implementation cho audio proxy của bộ đề tự học (#702)
	 * — production dùng `fetch` mặc định, E2E/test inject mock offline.
	 */
	fetchExternalAudio?: typeof fetch;
	/** Zoom Server-to-Server OAuth; test/E2E inject fake client. */
	zoom?: ZoomConfig;
	zoomFetch?: typeof fetch;
	getZoomClient?: () => ZoomClient;
	/** Khóa mã hóa `client_secret_encrypted` của bảng `zoom_account`. */
	zoomCredentialsSecret?: string;
	/** Đồng hồ server có thể inject cho test/E2E (mặc định `() => new Date()`). */
	now?: () => Date;
	/**
	 * Signed HMAC context cookie (`api_ctx`) loại bỏ 2–3 hop D1 auth+membership.
	 * Opt-in: vắng mặt (các test unit mock `buildApp`) thì hành vi giữ nguyên 100%.
	 */
	apiCtxCookie?: ApiCtxCookieConfig;
}

interface ApiRequestState {
	timing: {
		authMs?: number;
		membershipMs?: number;
		maintenanceMs?: number;
	};
	cachedSession?: { resolved: true; user: SessionUser | null };
	pendingApiCtxSetCookie?: string;
	pendingApiCtxAction?: "set" | "clear";
	hadRawApiCtx?: boolean;
}

interface ApiCtxRuntime {
	config: ApiCtxCookieConfig;
	names: { sessionCookieName: string; apiCtxCookieName: string };
}

const AUTH_CLEAR_POST_PATHS = new Set([
	"/api/auth/sign-out",
	"/api/auth/reset-password",
	"/api/auth/change-password",
	"/api/auth/update-user",
	"/api/auth/verify-email",
	"/api/auth/revoke-session",
	"/api/auth/revoke-sessions",
	"/api/auth/revoke-other-sessions",
	"/api/auth/delete-user",
	"/api/auth/change-email",
]);

const PUBLIC_CACHE_CONTROL_RE = /\bpublic\b/i;
const PRIVATE_OR_NO_STORE_RE = /\b(?:private|no-store)\b/i;

function isAuthGateForbiddenCode(code: unknown): boolean {
	if (typeof code !== "string") return false;
	return (
		code.startsWith("ACCOUNT_") ||
		code.startsWith("ADMIN_") ||
		code === STUDENT_ERROR_CODES.EMAIL_UNVERIFIED
	);
}

function attachApiCtxSetCookieWithCacheGuard(
	c: Context,
	cookieHeader: string,
): void {
	const existingCacheControl = c.res.headers.get("cache-control") ?? "";
	if (PUBLIC_CACHE_CONTROL_RE.test(existingCacheControl)) {
		return;
	}
	const needsPrivateNoStore =
		!existingCacheControl || !PRIVATE_OR_NO_STORE_RE.test(existingCacheControl);
	mutateResponseHeaders(c, (headers) => {
		headers.append("Set-Cookie", cookieHeader);
		if (needsPrivateNoStore) {
			headers.set("Cache-Control", "private, no-store");
		}
	});
}

function isMcpTokenPath(pathname: string): boolean {
	return (
		pathname === "/api/mcp-tokens" || pathname.startsWith("/api/mcp-tokens/")
	);
}

function isMcpEndpointPath(pathname: string): boolean {
	return pathname === "/mcp" || pathname === "/mcp/";
}

function formatTimingMs(ms: number): string {
	return Number.isFinite(ms) ? Math.max(0, ms).toFixed(1) : "0.0";
}

function mutateResponseHeaders(
	c: Context,
	apply: (headers: Headers) => void,
): void {
	try {
		apply(c.res.headers);
	} catch {
		const headers = new Headers(c.res.headers);
		apply(headers);
		c.res = new Response(c.res.body, {
			status: c.res.status,
			statusText: c.res.statusText,
			headers,
		});
	}
}

function accountForbidden(c: Context, code: AccountErrorCode): Response {
	return c.json({ error: code, code }, 403);
}

/**
 * Loại tài khoản không bao giờ dùng app giáo viên. Mọi cổng chung một vùng
 * cookie nên phiên của cổng khác vẫn tới được đây; học viên và quản trị không
 * được có org hay tư cách thành viên trên kernel.
 */
function accountRoleError(session: SessionUser): AccountErrorCode | null {
	if (session.role === "student") {
		return ACCOUNT_ERROR_CODES.STUDENT_ON_TEACHER_APP;
	}
	if (session.role === "admin") {
		return ACCOUNT_ERROR_CODES.ADMIN_ON_TEACHER_APP;
	}
	return null;
}

function matchesApiPath(pathname: string): boolean {
	return pathname === "/api" || pathname.startsWith("/api/");
}

/** Better-Auth handles its own session bootstrapping under /api/auth. */
function isAuthPath(pathname: string): boolean {
	return pathname === "/api/auth" || pathname.startsWith("/api/auth/");
}

/** Các nhánh API tự gắn guard riêng và không bao giờ có `kernelCtx`. */
const SELF_GUARDED_API_PREFIXES = [
	"/api/auth",
	"/api/student",
	"/api/admin",
	// Người nhận lời mời thường còn là tài khoản học viên.
	"/api/staff-invitations",
] as const;

function isSelfGuardedPath(pathname: string): boolean {
	return SELF_GUARDED_API_PREFIXES.some(
		(prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
	);
}

/**
 * First request of a fresh teacher gets an empty org plus a `teacher`
 * membership — idempotent, unique per (orgId, userId), earliest org wins
 * if a concurrent bootstrap race creates two.
 */
function bootstrapMiddleware(
	deps: AppDeps,
	requestStateByHeaders: WeakMap<Headers, ApiRequestState>,
	apiCtxRuntime: ApiCtxRuntime | undefined,
	getNowMs: () => number,
) {
	return async (
		c: Context<{ Variables: { kernelCtx: KernelCtx } }>,
		next: () => Promise<void>,
	) => {
		const pathname = c.req.path;
		if (isSelfGuardedPath(pathname)) {
			return next();
		}

		const state = requestStateByHeaders.get(c.req.raw.headers);
		const bypassApiCtx = !apiCtxRuntime || isMcpTokenPath(pathname);

		let session: SessionUser | null = null;
		let rawSessionToken: string | null = null;
		let rawApiCtx: string | null = null;
		let hitPayload: Awaited<ReturnType<typeof verifyApiCtxCookie>> = null;

		const authStart = performance.now();
		if (bypassApiCtx) {
			session = await deps.getSessionUser(c.req.raw.headers);
			if (state) {
				state.timing.authMs = performance.now() - authStart;
			}
			if (!session) {
				if (apiCtxRuntime && state?.hadRawApiCtx) {
					state.pendingApiCtxAction = "clear";
					state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
						apiCtxRuntime.config,
					);
				}
				return next();
			}
		} else {
			rawSessionToken = readExactCookie(
				c.req.raw.headers,
				apiCtxRuntime.names.sessionCookieName,
			);
			rawApiCtx = readExactCookie(
				c.req.raw.headers,
				apiCtxRuntime.names.apiCtxCookieName,
			);
			if (!rawSessionToken) {
				if (state) {
					state.timing.authMs = performance.now() - authStart;
					if (rawApiCtx) {
						state.pendingApiCtxAction = "clear";
						state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
							apiCtxRuntime.config,
						);
					}
				}
				return next(); // 0 D1 queries when session_token cookie is absent
			}
			if (rawApiCtx) {
				const verified = await verifyApiCtxCookie(
					rawApiCtx,
					rawSessionToken,
					apiCtxRuntime.config,
					getNowMs(),
				);
				if (verified) {
					if (
						(verified.oid && verified.mr) ||
						verified.ur === "student" ||
						verified.ur === "admin"
					) {
						hitPayload = verified;
						session = payloadToSessionUser(verified);
					}
				}
			}
			if (!session) {
				session = await deps.getSessionUser(c.req.raw.headers);
			}
			if (state) {
				state.timing.authMs = performance.now() - authStart;
			}
			if (!session) {
				if (state && rawApiCtx) {
					state.pendingApiCtxAction = "clear";
					state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
						apiCtxRuntime.config,
					);
				}
				return next(); // unauthenticated: kernel routes answer 401
			}
		}

		const deny = (code: AccountErrorCode): Response => {
			if (state && apiCtxRuntime && rawApiCtx) {
				state.pendingApiCtxAction = "clear";
				state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
					apiCtxRuntime.config,
				);
			}
			return accountForbidden(c, code);
		};
		const teacherEmails = deps.teacherEmails ?? [];
		const roleError = accountRoleError(session);
		if (roleError) return deny(roleError);
		const writes = !isReadMethod(c.req.method);

		if (hitPayload?.oid && hitPayload?.mr) {
			// Bản lưu tạm có thể nhớ nơi vừa rời đi, nên khóa ghi luôn được đọc lại.
			if (writes && (await isWriteLocked(deps.getDb(), session.userId))) {
				return c.json(WRITE_LOCKED_ERROR, 423);
			}
			// Bản lưu tạm chỉ được ký sau khi đã qua cổng, nên không cần đọc lại
			// tư cách thành viên; danh sách email vẫn được xét ở mỗi request.
			const gateError = teacherGateError(session, teacherEmails, {
				role: hitPayload.mr,
				inActiveCenter: hitPayload.ct === 1,
			});
			if (gateError) return deny(gateError);
			if (state) {
				state.timing.membershipMs = 0;
			}
			c.set("kernelCtx", {
				orgId: hitPayload.oid,
				userId: hitPayload.uid,
				role: hitPayload.mr,
				sessionId: session.sessionId,
			});
			return next();
		}

		const memStart = performance.now();
		const db = deps.getDb();
		let rows = await loadMembershipAccess(db, session);
		if (rows.some((row) => row.suspended)) {
			return deny(ACCOUNT_ERROR_CODES.MEMBERSHIP_SUSPENDED);
		}
		if (rows[0]?.sessionEnded) {
			if (state && apiCtxRuntime && rawApiCtx) {
				state.pendingApiCtxAction = "clear";
				state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
					apiCtxRuntime.config,
				);
			}
			return c.json({ error: "unauthorized" }, 401);
		}
		if (writes && rows[0]?.writeLocked) {
			return c.json(WRITE_LOCKED_ERROR, 423);
		}
		const gateError = teacherGateError(session, teacherEmails, rows[0]);
		if (gateError) return deny(gateError);
		if (rows.length === 0) {
			const blocker = await selfProvisionBlocker(db, session);
			if (blocker) return deny(blocker);
			const orgId = crypto.randomUUID();
			await db.batch([
				db.insert(organization).values({ id: orgId, name: session.userName }),
				db.insert(membership).values({
					id: crypto.randomUUID(),
					orgId,
					userId: session.userId,
					role: "teacher",
				}),
			]);
			// Re-read: a racing request may have created an earlier org — first wins.
			rows = await loadMembershipAccess(db, session);
		}
		if (state) {
			state.timing.membershipMs = performance.now() - memStart;
		}
		const first = rows[0];
		if (!first) {
			if (state && apiCtxRuntime && rawApiCtx) {
				state.pendingApiCtxAction = "clear";
				state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
					apiCtxRuntime.config,
				);
			}
			return c.json({ error: "no membership after bootstrap" }, 403);
		}
		c.set("kernelCtx", {
			orgId: first.orgId,
			userId: session.userId,
			role: first.role,
			sessionId: session.sessionId,
		});
		if (!bypassApiCtx && apiCtxRuntime && rawSessionToken && state) {
			state.pendingApiCtxAction = "set";
			state.pendingApiCtxSetCookie = await buildApiCtxSetCookie(
				{
					session,
					orgId: first.orgId,
					memberRole: first.role,
					inActiveCenter: first.inActiveCenter,
				},
				rawSessionToken,
				apiCtxRuntime.config,
				getNowMs(),
			);
		}
		return next();
	};
}

/** Các kho file mà request ghi vào; mỗi lượt tải lên được xét lại khi ghi xong. */
const UPLOAD_STORES = [
	"getMediaStore",
	"getLibraryAudioStore",
	"getMaterialsStore",
	"getExamImportStore",
] as const;

function withAdmittedUploads(deps: AppDeps): AppDeps {
	const wrapped = new WeakMap<MediaStore, MediaStore>();
	const admit = (store: MediaStore | undefined): MediaStore | undefined => {
		if (!store) return undefined;
		const known = wrapped.get(store);
		if (known) return known;
		const admitted = admitUploads(store, deps.getDb);
		wrapped.set(store, admitted);
		return admitted;
	};
	// Giữ các getter lười trên `deps` thay vì sao chép.
	const result: AppDeps = Object.create(deps);
	for (const name of UPLOAD_STORES) {
		if (deps[name]) result[name] = () => admit(deps[name]?.());
	}
	return result;
}

export function buildApp(input: AppDeps) {
	const deps = withAdmittedUploads(input);
	const app = new Hono<{ Variables: { kernelCtx: KernelCtx } }>();
	const requestStateByHeaders = new WeakMap<Headers, ApiRequestState>();
	// Middleware giới hạn dung lượng body thay `c.req.raw` bằng một request mới,
	// nên route phía sau nó phải tra trạng thái theo context.
	const requestStateByContext = new WeakMap<Context, ApiRequestState>();
	const getNowMs = () => (deps.now ? deps.now().getTime() : Date.now());
	const maintenance = createMaintenanceReader(deps.getDb, getNowMs);
	const apiCtxRuntime: ApiCtxRuntime | undefined =
		deps.apiCtxCookie && deps.apiCtxCookie.secret.trim().length > 0
			? {
					config: {
						...deps.apiCtxCookie,
						cookieDomain: crossSubDomainCookieDomain(
							deps.apiCtxCookie.cookieDomain,
						),
					},
					names: resolveApiCtxCookieNames(deps.apiCtxCookie),
				}
			: undefined;

	const wrappedGetSessionUser = async (
		headers: Headers,
	): Promise<SessionUser | null> => {
		const state = requestStateByHeaders.get(headers);
		if (state?.cachedSession?.resolved) {
			return state.cachedSession.user;
		}
		const authStart = performance.now();
		if (!apiCtxRuntime) {
			const user = await deps.getSessionUser(headers);
			if (state) {
				state.timing.authMs = performance.now() - authStart;
				state.cachedSession = { resolved: true, user };
			}
			return user;
		}

		const rawSessionToken = readExactCookie(
			headers,
			apiCtxRuntime.names.sessionCookieName,
		);
		const rawApiCtx = readExactCookie(
			headers,
			apiCtxRuntime.names.apiCtxCookieName,
		);
		if (!rawSessionToken) {
			if (state) {
				state.timing.authMs = performance.now() - authStart;
				state.cachedSession = { resolved: true, user: null };
				if (rawApiCtx) {
					state.pendingApiCtxAction = "clear";
					state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
						apiCtxRuntime.config,
					);
				}
			}
			return null;
		}

		if (rawApiCtx) {
			const payload = await verifyApiCtxCookie(
				rawApiCtx,
				rawSessionToken,
				apiCtxRuntime.config,
				getNowMs(),
			);
			if (payload) {
				const user = payloadToSessionUser(payload);
				if (state) {
					state.timing.authMs = performance.now() - authStart;
					state.cachedSession = { resolved: true, user };
				}
				return user;
			}
		}

		const user = await deps.getSessionUser(headers);
		if (state) {
			state.timing.authMs = performance.now() - authStart;
			state.cachedSession = { resolved: true, user };
			if (user) {
				state.pendingApiCtxAction = "set";
				state.pendingApiCtxSetCookie = await buildApiCtxSetCookie(
					{ session: user },
					rawSessionToken,
					apiCtxRuntime.config,
					getNowMs(),
				);
			} else if (rawApiCtx) {
				state.pendingApiCtxAction = "clear";
				state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
					apiCtxRuntime.config,
				);
			}
		}
		return user;
	};

	const isMaintenanceTester = createMaintenanceTesterCheck(
		deps.maintenanceTesterEmails ?? [],
		wrappedGetSessionUser,
	);

	// Preserve lazy getters on `deps` (e.g. `get mailer()` in index.ts) instead of spreading.
	const cachedSessionDeps: AppDeps = Object.create(deps, {
		getSessionUser: {
			value: wrappedGetSessionUser,
			enumerable: true,
			configurable: true,
		},
	});

	app.use(
		logger((line, ...rest) => console.log(redactResetToken(line), ...rest)),
	);
	app.use(admitRequests(getNowMs));
	// Các route stream file/media xác thực bằng cookie `SameSite=None` (#305,
	// #515, #647, #675): đặt `Cross-Origin-Resource-Policy: same-site` để app
	// cùng site (web/student/admin) đọc/nhúng được nhưng chặn trang ngoài nhúng
	// `<audio>`/`<video>`/`<img>` kèm cookie, đồng thời đặt `Referrer-Policy:
	// no-referrer` tránh rò rỉ `?org=`/ID qua Referer. Đăng ký TRƯỚC
	// `secureHeaders` và ghi SAU `await next()` vì `secureHeaders` ghi đè cuối.
	for (const path of [
		"/api/student/attempts/:attemptId/media",
		"/api/student/attempts/:attemptId/media/:mediaId",
		"/api/student/attempts/:attemptId/feedback-audio",
		"/api/student/assignments/:assignmentId/audio",
		"/api/student/practice/:testId/audio",
		"/api/grading/:attemptId/media",
		"/api/grading/:attemptId/media/:mediaId",
		"/api/grading/:attemptId/feedback-audio",
		"/api/grading/:attemptId/audio",
		"/api/placement-test/audio/:id",
		"/api/student/placement-test/audio/:id",
		"/api/leads/:id/placement-submission/media",
		"/api/students/:id/placement-submission/media",
		"/api/exam-imports/:id/file",
		"/api/admin/library/tests/:testId/parts/:slot/audio",
		"/api/admin/library/exercises/:id/audio",
		"/api/student/dictionary/audio/:wordId",
		"/api/student/vocab/audio/:wordId",
		"/api/student/vocab/image/:wordId",
		"/api/kernel/vocab/words/:wordId/audio",
		"/api/kernel/vocab/words/:wordId/image",
		"/api/materials/:id/file",
		"/api/student/classes/:classId/materials/:materialId/file",
		"/api/student/classes/:classId/sessions/:date/materials/:materialId/file",
		"/api/classes/:classId/sessions/:date/recording/video",
		"/api/student/classes/:classId/sessions/:date/recording/video",
		"/api/study-packs/exercises/:id/audio",
		"/api/study-packs/:packId/items/:itemId/audio",
		"/api/assignments/audio/:fileId",
		"/api/assignments/prompts/:id/audio",
	]) {
		app.use(path, async (c, next) => {
			await next();
			c.res.headers.set("Cross-Origin-Resource-Policy", "same-site");
			c.res.headers.set("Referrer-Policy", "no-referrer");
		});
	}
	app.use(
		"/*",
		secureHeaders({
			strictTransportSecurity: "max-age=31536000; includeSubDomains",
			xFrameOptions: "DENY",
			xContentTypeOptions: "nosniff",
			referrerPolicy: "strict-origin-when-cross-origin",
			crossOriginResourcePolicy: "cross-origin",
			crossOriginOpenerPolicy: false,
		}),
	);
	app.use("/*", async (c, next) => {
		const url = new URL(c.req.url);
		const isLocal =
			url.hostname === "localhost" ||
			url.hostname === "127.0.0.1" ||
			url.hostname === "0.0.0.0" ||
			url.hostname === "[::1]" ||
			url.hostname === "::1" ||
			url.hostname.endsWith(".localhost") ||
			url.hostname.endsWith(".local");
		if (isLocal || url.protocol === "https:") {
			return next();
		}
		const forwarded = c.req.header("x-forwarded-proto");
		const firstProto = forwarded?.split(",")[0]?.trim().toLowerCase();
		if (firstProto === "https") {
			return next();
		}
		url.protocol = "https:";
		return c.redirect(url.toString(), 301);
	});
	// CORS toàn cục cho /api/* + auth — bọc trong lambda để /public/leads
	// bỏ qua được (xem comment ngay dưới).
	const corsMiddleware = cors({
		origin: deps.corsOrigin,
		// PATCH: full-test builder phase-2 (PATCH /assignments/prompts/:id,
		// /assignments/tests/:id) — coordinator-approved 2026-09-28.
		allowMethods: ["GET", "POST", "PUT", "PATCH", "DELETE", "OPTIONS"],
		// X-File-Name: tên file bài nói Speaking (#305), upload là raw body
		// nên tên đi qua header (encodeURIComponent).
		allowHeaders: [
			"Content-Type",
			"Authorization",
			"Range",
			"If-None-Match",
			"x-student-org-id",
			"X-File-Name",
			"X-Upload-Token",
			"X-Media-Filename",
			"X-Speaking-Duration",
			"X-Audio-Duration",
		],
		exposeHeaders: [
			"Accept-Ranges",
			"Content-Range",
			"Content-Length",
			"ETag",
			"Retry-After",
			"X-Server-Now",
			"Server-Timing",
		],
		maxAge: 86400,
		credentials: true,
	});
	// Lead intake (#506 D5): preflight của cors TOÀN CỤC trả sớm với origin
	// list teacher/student — /public/leads cần CORS riêng (origin profile,
	// không credentials) nên path này phải ĐI QUA không đụng middleware dưới.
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
	app.use("/api/*", async (c, next) => {
		const totalStart = performance.now();
		const state: ApiRequestState = { timing: {} };
		if (apiCtxRuntime) {
			state.hadRawApiCtx =
				readExactCookie(
					c.req.raw.headers,
					apiCtxRuntime.names.apiCtxCookieName,
				) !== null;
		}
		requestStateByHeaders.set(c.req.raw.headers, state);
		requestStateByContext.set(c, state);
		await next();

		if (apiCtxRuntime && !isAuthPath(c.req.path)) {
			let shouldClear =
				state.pendingApiCtxAction === "clear" ||
				(c.res.status === 401 && Boolean(state.hadRawApiCtx));

			if (
				!shouldClear &&
				c.res.status === 403 &&
				state.hadRawApiCtx &&
				(c.res.headers.get("content-type") ?? "")
					.toLowerCase()
					.includes("application/json")
			) {
				try {
					const body = (await c.res.clone().json()) as {
						code?: unknown;
						error?: unknown;
					} | null;
					if (
						isAuthGateForbiddenCode(body?.code) ||
						isAuthGateForbiddenCode(body?.error)
					) {
						shouldClear = true;
					}
				} catch {
					// Ignore unreadable or non-JSON 403 body
				}
			}

			if (shouldClear) {
				const clearCookie =
					state.pendingApiCtxAction === "clear" && state.pendingApiCtxSetCookie
						? state.pendingApiCtxSetCookie
						: serializeClearApiCtxCookie(apiCtxRuntime.config);
				attachApiCtxSetCookieWithCacheGuard(c, clearCookie);
			} else if (
				state.pendingApiCtxAction === "set" &&
				state.pendingApiCtxSetCookie &&
				c.res.status >= 200 &&
				c.res.status < 400
			) {
				attachApiCtxSetCookieWithCacheGuard(c, state.pendingApiCtxSetCookie);
			}
		}

		const timingParts: string[] = [];
		if (state.timing.authMs !== undefined) {
			timingParts.push(`auth;dur=${formatTimingMs(state.timing.authMs)}`);
		}
		if (state.timing.membershipMs !== undefined) {
			timingParts.push(
				`membership;dur=${formatTimingMs(state.timing.membershipMs)}`,
			);
		}
		if (state.timing.maintenanceMs !== undefined) {
			timingParts.push(
				`maintenance;dur=${formatTimingMs(state.timing.maintenanceMs)}`,
			);
		}
		timingParts.push(
			`total;dur=${formatTimingMs(performance.now() - totalStart)}`,
		);
		const timingHeader = timingParts.join(", ");
		mutateResponseHeaders(c, (headers) => {
			headers.set("Server-Timing", timingHeader);
		});
	});
	// Chặn khi đang bảo trì: sau CORS để trình duyệt đọc được lý do, trước mọi việc
	// tạo dữ liệu. Đường dẫn luôn mở được xét trước khi đọc cấu hình, nên đăng nhập và
	// nút tắt không phụ thuộc lần đọc đó. Phiên chỉ được đọc khi đang bật, để cho tài
	// khoản thử vào xem; MCP không dùng cookie nên luôn bị chặn.
	app.use("/*", async (c, next) => {
		const isMcp = isMcpEndpointPath(c.req.path);
		const gated =
			isMcp ||
			(matchesApiPath(c.req.path) && !isOpenDuringMaintenance(c.req.path));
		if (!gated || c.req.method === "OPTIONS") return next();
		const startedAt = performance.now();
		const fresh = isMcp || !isReadMethod(c.req.method);
		let status = await maintenance.read({ fresh });
		// Vừa tắt xong thì bản nhớ tạm còn nói đang bật; đọc lại trước khi từ chối.
		if (status.enabled && !fresh) {
			status = await maintenance.read({ fresh: true });
		}
		const state = requestStateByContext.get(c);
		if (state) state.timing.maintenanceMs = performance.now() - startedAt;
		if (!status.enabled) return next();
		const isTester = !isMcp && (await isMaintenanceTester(c.req.raw.headers));
		if (isTester && isReadMethod(c.req.method)) return next();
		return maintenanceResponse(c, status, { readOnly: isTester });
	});
	app.use(
		"/api/*",
		bootstrapMiddleware(deps, requestStateByHeaders, apiCtxRuntime, getNowMs),
	);
	const clearApiCtx = (c: Context): void => {
		const state = requestStateByContext.get(c);
		if (!state?.hadRawApiCtx || !apiCtxRuntime) return;
		state.pendingApiCtxAction = "clear";
		state.pendingApiCtxSetCookie = serializeClearApiCtxCookie(
			apiCtxRuntime.config,
		);
	};
	app.use("/api/*", async (c, next) => {
		const ctx: KernelCtx | undefined = c.get("kernelCtx");
		if (ctx && !isReadMethod(c.req.method)) admitStaff(ctx);
		return next();
	});
	// Chạy sau bootstrap để biết vai trò, trước mọi router để không route nào lọt.
	app.use(
		"/api/*",
		requireRouteScope({
			getDb: deps.getDb,
			onStaleMembership: clearApiCtx,
		}),
	);
	app.on(["POST", "GET"], "/api/auth/*", async (c) => {
		const res = await deps.authHandler(c.req.raw);
		if (!apiCtxRuntime) {
			return res;
		}
		const normalizedPath = c.req.path.replace(/\/+$/, "");
		const method = c.req.method.toUpperCase();
		const isResetPasswordPath =
			normalizedPath === "/api/auth/reset-password" ||
			normalizedPath.startsWith("/api/auth/reset-password/");
		let shouldClear =
			(method === "POST" && AUTH_CLEAR_POST_PATHS.has(normalizedPath)) ||
			(method === "GET" && normalizedPath === "/api/auth/verify-email") ||
			((method === "GET" || method === "POST") && isResetPasswordPath);
		if (
			!shouldClear &&
			method === "GET" &&
			normalizedPath === "/api/auth/get-session"
		) {
			if (res.status === 401) {
				shouldClear = true;
			} else if (res.ok) {
				try {
					const text = (await res.clone().text()).trim();
					if (text === "null") {
						shouldClear = true;
					}
				} catch {
					// ignore unreadable body
				}
			}
		}
		if (!shouldClear) {
			return res;
		}
		const existingCacheControl = res.headers.get("cache-control") ?? "";
		if (PUBLIC_CACHE_CONTROL_RE.test(existingCacheControl)) {
			return res;
		}
		const headers = new Headers(res.headers);
		headers.append(
			"Set-Cookie",
			serializeClearApiCtxCookie(apiCtxRuntime.config),
		);
		if (
			!existingCacheControl ||
			!PRIVATE_OR_NO_STORE_RE.test(existingCacheControl)
		) {
			headers.set("Cache-Control", "private, no-store");
		}
		return new Response(res.body, {
			status: res.status,
			statusText: res.statusText,
			headers,
		});
	});
	app.get("/", (c) => c.text("OK"));
	// SePay webhooks (#320): mounted outside /api/* so the bootstrap
	// middleware and Better Auth never run — auth is X-SePay-Signature HMAC-SHA256.
	app.route("/webhooks/sepay", sepayWebhookRoutes(deps));
	// GitHub webhooks (#421): cùng ngoài-/api treatment — auth là HMAC
	// X-Hub-Signature-256 trên raw body, không session.
	app.route(
		"/webhooks/github",
		githubWebhookRoutes({ secret: deps.githubWebhookSecret }),
	);
	// Public pay page data (#320): outside /api/* (bootstrap 403s student
	// roles there) and readable signed-out — the token is the capability.
	app.route("/public/pay", publicPayRoutes(deps));
	// Lead intake (#506): cùng treatment ngoài-/api/* như /public/pay — CORS
	// riêng + chống spam tự gắn trong router (public-leads.ts); global cors
	// bỏ qua path này (middleware ở trên).
	app.route("/public/leads", publicLeadRoutes(deps));
	// Bộ đề kiểm tra đầu vào công khai (#515): CORS theo leadOrigins, audio hỗ trợ Range.
	app.route("/public/placement-test", publicPlacementTestRoutes(deps));
	// Ảnh bản đồ/biểu đồ thư viện đề re-host trên R2 (read-only, immutable).
	app.route("/public/library-images", publicLibraryImagesRoutes(deps));
	// Mô hình nhận diện giọng nói cho bài shadowing, chạy trên máy học viên.
	app.route("/public/speech-models", publicSpeechModelsRoutes(deps));
	app.get(MAINTENANCE_STATUS_PATH, async (c) => {
		const status = await maintenance.read();
		const body: PublicMaintenanceStatus =
			status.enabled && (await isMaintenanceTester(c.req.raw.headers))
				? { ...MAINTENANCE_OFF, readOnly: true }
				: status;
		return c.json(body, 200, { "Cache-Control": "no-store" });
	});
	// Readiness probe: mounted outside /api/* so the bootstrap middleware and
	// Better Auth never run — it answers purely from the D1 schema catalog.
	app.get("/readyz", readinessRoute(deps));
	// Remote Streamable HTTP MCP endpoint: mounted outside /api/* and global
	// cookie CORS so Bearer PAT auth + explicit Origin checks govern access.
	// Mount both "/mcp" (canonical) and "/mcp/" (Antigravity docs trailing-slash form)
	// onto one router instance without redirects or relaxing global Hono strict mode.
	const mcpRouter = mcpRoutes(deps);
	app.route("/mcp", mcpRouter);
	app.route("/mcp/", mcpRouter);
	app.route("/api/student", studentRoutes(cachedSessionDeps));
	// Bạn cùng lớp (#378): sub-app cùng mount point, route riêng
	// /classes/:classId/classmates — guard tạo từ chung createStudentGuard.
	app.route("/api/student", studentClassmatesRoutes(cachedSessionDeps));
	// Tự luyện (#378 phase 10): sub-app cùng mount point — catalog + take +
	// start attempt practice; guard tự gắn trong router (bootstrapMiddleware
	// bỏ qua /api/student).
	app.route("/api/student", studentPracticeRoutes(cachedSessionDeps));
	// Lịch sử học tập (#378 phase 11): month/week/list — cùng mount point,
	// guard tự gắn trong router như practice.
	app.route("/api/student", studentHistoryRoutes(cachedSessionDeps));
	// Tài liệu buổi học (chỉ đọc): cùng mount point, guard học viên + kiểm
	// enrollment tự gắn trong router.
	app.route("/api/student", studentMaterialRoutes(cachedSessionDeps));
	// Kiểm tra đầu vào trong cổng học viên (#748): cùng mount point, guard học viên
	// + Origin CSRF tự gắn trong router.
	app.route("/api/student", studentPlacementTestRoutes(cachedSessionDeps));
	// Từ điển nhanh cho học viên (LMS-FB-24): guard học viên + rate limit 60 req/phút.
	app.route("/api/student", studentDictionaryRoutes(cachedSessionDeps));
	// Hệ thống Form Feedback Học viên: hàng đợi pending, nộp & để sau/bỏ qua.
	app.route("/api/student", studentFeedbackRoutes(cachedSessionDeps));
	// Plan #413 phase 3: router thật của thư viện đề — requireAdmin +
	// CSRF Origin(adminOrigins) tự gắn trong router; bootstrapMiddleware vẫn
	// bypass /api/admin nên không session teacher nào bootstrap org qua
	// đường này. Mount tại /api/admin/library; các nhánh admin khác (phase
	// sau) mount song song cùng guard.
	app.route(
		"/api/admin/library",
		adminLibraryRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			getLibraryAudioStore: deps.getLibraryAudioStore,
			getReadingIllustrationGenerator: deps.getReadingIllustrationGenerator,
			fetchExternalAudio: deps.fetchExternalAudio,
			runInBackground: deps.runInBackground,
		}),
	);
	app.route(
		"/api/admin/zoom",
		adminZoomRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			zoom: deps.zoom,
			zoomFetch: deps.zoomFetch,
			zoomCredentialsSecret: deps.zoomCredentialsSecret,
			now: deps.now,
		}),
	);
	app.route(
		"/api/admin/feedback",
		adminFeedbackRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			now: deps.now,
		}),
	);
	app.route(
		"/api/admin/maintenance",
		adminMaintenanceRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			reader: maintenance,
			now: deps.now,
		}),
	);
	app.route(
		"/api/admin/teacher-ui",
		adminTeacherUiRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			now: deps.now,
		}),
	);
	app.route(
		"/api/admin/centers",
		platformCenterRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			// Mailer thật được dựng khi đọc tới; không dựng nó cho mọi request.
			get mailer() {
				return deps.mailer;
			},
			appOrigin: deps.appOrigin,
			inviteResendCooldownMs: deps.inviteResendCooldownMs,
			now: deps.now,
		}),
	);
	app.route(
		"/api/admin/org-merge",
		platformOrgMergeRoutes({
			getDb: deps.getDb,
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
			adminOrigins: deps.adminOrigins ?? [],
			leadOrgId: deps.leadOrgId,
			teacherEmails: deps.teacherEmails,
			now: deps.now,
			batchProbeEnabled: deps.batchProbeEnabled,
		}),
	);
	app.route(
		"/api/staff-invitations",
		staffInvitationRoutes({
			getDb: deps.getDb,
			getSessionUser: deps.getSessionUser,
			adminEmails: deps.adminEmails ?? [],
			teacherEmails: deps.teacherEmails ?? [],
			allowedOrigins: [deps.corsOrigin].flat(),
			clearCachedContext: clearApiCtx,
			now: deps.now,
		}),
	);
	// Plan #413: GET /api/admin/me — identity admin sau gate, guard _auth của
	// console (apps/admin/src/routes/_auth/route.tsx) dùng để quyết shell hay
	// redirect /login?error=<mã gate>.
	app.route(
		"/api/admin",
		createAdminMeRoutes({
			getSessionUser: wrappedGetSessionUser,
			adminEmails: deps.adminEmails ?? [],
		}),
	);
	// TOS-24 (#470): nhập đề bằng AI + ví Credit — mount TRƯỚC kernelRoutes
	// để path riêng không bị kernel nuốt; guard 401/403 tự gắn trong router.
	app.route("/api", examImportRoutes(deps));
	app.route("/api", creditRoutes(deps));
	app.route("/api", zoomMeetingRoutes(deps));
	// TOS-33 (#481): grader + retry delays xuống routes chấm (ai-retry).
	app.route("/api", kernelRoutes(deps));

	return app;
}
