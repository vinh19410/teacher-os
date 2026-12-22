/**
 * E2E API boot shim (issue #59): assembles the real server — buildApp DI +
 * REAL better-auth over libsql with real migrations — under plain node, so
 * Playwright can drive the full stack without Cloudflare credentials.
 * alchemy dev (workerd) cannot run in CI: its state store demands Cloudflare
 * credentials even for emulated resources.
 */

import { appendFileSync, mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { serve } from "@hono/node-server";
import { createClient } from "@libsql/client";
import { createAuth } from "@teacher-os/auth";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import * as schema from "@teacher-os/db/schema/index";
import { seedStudyPacks } from "@teacher-os/db/seed/study-packs";
import { seedVocabLibrary } from "@teacher-os/db/seed/vocab-library";
import { and, eq } from "drizzle-orm";
import { drizzle } from "drizzle-orm/libsql";
import { migrate } from "drizzle-orm/libsql/migrator";
import { buildApp, type Db, type MediaStore } from "server/app";
import { createFakeAiGrader } from "server/lib/ai-grading/fake-grader";
import { createFakeCommentSuggester } from "server/lib/comment-suggestion/fake-comment-suggester";
import { createFakeExamExtractor } from "server/lib/exam-import/fake-extractor";
import { createFakePlacementAiGrader } from "server/lib/placement-ai/fake-grader";
import { createFakeQuizExplanationGenerator } from "server/lib/quiz-explanation/fake-generator";
import { createFakeSpeakingAnalyzer } from "server/lib/speaking-analysis/fake-analyzer";
import { isAllowedStudyPackAudioUrl } from "server/lib/study-pack-audio";
import { createFakeVocabAudioGenerator } from "server/lib/vocab/fake-audio-generator";
import {
	createFakeReadingIllustrationGenerator,
	createFakeVocabImageGenerator,
} from "server/lib/vocab/fake-image-generator";
import { createFakeZoom } from "server/lib/zoom/fake-zoom-client";
import { runRecordingSyncCron } from "server/lib/zoom/session-zoom-service";
import { getSessionUser } from "server/session";
import { ZOOM_ERROR_CODES } from "../../../packages/api/src/contracts";
import {
	ZoomIntegrationError,
	type ZoomLiveMeetingSummary,
} from "../../server/src/lib/zoom/zoom-client";
import { createFakeSepay } from "./fake-sepay";
import { createFsMediaStore } from "./fs-media-store";
import { createFsRecordingStore } from "./fs-recording-store";

// Port override chỉ phục vụ chạy e2e song song với dev server đang chiếm
// 8000 (workerd của main worktree) — mặc định giữ 8000 như CI (playwright
// config cùng đọc E2E_API_PORT để fail-loud semantics không đổi).
const PORT = Number(process.env.E2E_API_PORT ?? 8000);
// Loopback-only: this shim serves a real better-auth instance; never expose
// it beyond the test machine.
const HOSTNAME = process.env.E2E_HOSTNAME ?? "::";
const LMS_ORIGIN = `http://localhost:${Number(process.env.E2E_LMS_PORT ?? process.env.E2E_WEB_PORT ?? 8001)}`;
// Allowlist email admin của e2e — đăng ký qua unified origin với email
// nằm trong danh sách này sẽ được gán role admin.
const ADMIN_EMAILS = (process.env.E2E_ADMIN_EMAILS ?? "admin@e2e.local")
	.split(",")
	.map((s) => s.trim())
	.filter((s) => s.length > 0);
// #742: allowlist email giáo viên động trong E2E (rỗng mặc định; spec đặt rồi
// reset trong beforeEach/afterEach).
const runtimeTeacherEmails: string[] = (process.env.E2E_TEACHER_EMAILS ?? "")
	.split(",")
	.map((s) => s.trim())
	.filter((s) => s.length > 0);
const MAIL_LOG_PATH = fileURLToPath(
	new URL("../.mail-log.jsonl", import.meta.url).href,
);
rmSync(MAIL_LOG_PATH, { force: true });

const recordingMailer: Mailer = {
	async send(input) {
		const verifyMatch = input.text.match(
			/https?:\/\/[^\s]*\/verify-email\?[^\s]+/,
		);
		const resetMatch = input.text.match(
			/https?:\/\/[^\s]*\/api\/auth\/reset-password\/[^\s?]+\?[^\s]+/,
		);
		const base = {
			// Plan TOS-21 (#454) + #570: lưu TOÀN BỘ thư và khóa idempotency để E2E kiểm chứng.
			to: input.to,
			subject: input.subject,
			replyTo: input.replyTo ?? null,
			fromName: input.fromName ?? null,
			idempotencyKey: input.idempotencyKey ?? null,
		};
		const at = new Date().toISOString();
		if (
			!verifyMatch &&
			!resetMatch &&
			input.to.trim().toLowerCase().endsWith("@bounce.test")
		) {
			const failedLine = JSON.stringify({ ...base, failed: true, at });
			appendFileSync(MAIL_LOG_PATH, `${failedLine}\n`, "utf8");
			throw new Error("mailbox unavailable");
		}
		const line = verifyMatch
			? JSON.stringify({ ...base, url: verifyMatch[0], at })
			: resetMatch
				? JSON.stringify({
						...base,
						url: resetMatch[0],
						kind: "password-reset",
						at,
					})
				: JSON.stringify({
						...base,
						text: input.text,
						error: "no-verify-url",
						at,
					});
		appendFileSync(MAIL_LOG_PATH, `${line}\n`, "utf8");
	},
};
const DB_PATH = fileURLToPath(new URL("../local.db", import.meta.url).href);
const MIGRATIONS_DIR = fileURLToPath(
	new URL("../../../packages/db/src/migrations", import.meta.url).href,
);

// Wipe db + WAL siblings so every run starts from a clean slate (orphaned WAL
// files could otherwise replay stale pages into the fresh database).
for (const suffix of ["", "-wal", "-shm"]) {
	rmSync(`${DB_PATH}${suffix}`, { force: true });
}
const client = createClient({ url: `file:${DB_PATH}` });
await client.execute("PRAGMA journal_mode = WAL;");
await client.execute("PRAGMA busy_timeout = 5000;");
const libsql = drizzle(client, { schema });
await migrate(libsql, { migrationsFolder: MIGRATIONS_DIR });
await client.execute("PRAGMA foreign_keys = ON;");
try {
	await seedVocabLibrary(client);
} catch (err) {
	console.error(
		"[vocab-library-seed] failed — every spec will fail; check CSV/EXPECTED_COUNTS first",
		err,
	);
	throw err;
}
try {
	await seedStudyPacks(client);
} catch (err) {
	console.error(
		"[study-packs-seed] failed — check seed-data/study-packs/ JSON bundle",
		err,
	);
	throw err;
}

const auth = createAuth({
	db: libsql,
	corsOrigin: [LMS_ORIGIN],
	unifiedOrigins: [LMS_ORIGIN],
	studentOrigins: [LMS_ORIGIN],
	adminOrigins: [LMS_ORIGIN],
	adminEmails: ADMIN_EMAILS,
	teacherEmails: runtimeTeacherEmails,
	secret: "e2e-local-secret-0123456789abcdef0123456789abcdef",
	baseURL: `http://localhost:${PORT}`,
	googleClientId: "e2e-dummy",
	googleClientSecret: "e2e-dummy",
	mailer: recordingMailer,
});

// Lead intake (#506): org đích cố định cho POST /public/leads — spec e2e
// reassign membership giáo viên sang org này (cùng trick seedOrgMember) để
// /leads thấy lead. Idempotent: boot chạy 1 lần/run (db bị wipe) nhưng
// INSERT OR IGNORE vẫn an toàn khi retry.
const LEAD_ORG_ID = "e2e-lead-org";
await client.execute({
	sql: "INSERT OR IGNORE INTO organization (id, name, created_at) VALUES (?, ?, ?)",
	args: [LEAD_ORG_ID, "Org Lead E2E", Date.now()],
});
// Origin form profile trong e2e (port 8105, AGENTS.md mục vận hành).
const LEAD_ORIGIN = `http://localhost:${Number(process.env.E2E_PROFILE_PORT ?? 8105)}`;

// File bài nói Speaking (#305) ghi xuống thư mục tạm mỗi lần boot — adapter
// lưu trữ thật cho runtime Node, giống libsql thay D1.
const MEDIA_DIR = mkdtempSync(join(tmpdir(), "teacher-os-e2e-media-"));
const rawMediaStore = createFsMediaStore(MEDIA_DIR);
const mediaStoreGetCounts = new Map<string, number>();
const mediaStore: MediaStore = {
	...rawMediaStore,
	async get(key, range) {
		mediaStoreGetCounts.set(key, (mediaStoreGetCounts.get(key) ?? 0) + 1);
		return rawMediaStore.get(key, range);
	},
};

// Kho audio thư viện đề (#413 phase 3) — thư mục tạm RIÊNG để xoá sạch
// không đụng media bài nói; cùng adapter FS.
const LIBRARY_AUDIO_DIR = mkdtempSync(
	join(tmpdir(), "teacher-os-e2e-library-audio-"),
);
const libraryAudioStore = createFsMediaStore(LIBRARY_AUDIO_DIR);

// Ngân hàng tài liệu (bucket `materials` ở production) — thư mục tạm riêng,
// cùng adapter FS.
const MATERIALS_DIR = mkdtempSync(join(tmpdir(), "teacher-os-e2e-materials-"));
const materialsStore = createFsMediaStore(MATERIALS_DIR);

// Video recording buổi học Zoom (bucket `recordings` ở production) — thư mục tạm riêng.
const RECORDINGS_DIR = mkdtempSync(
	join(tmpdir(), "teacher-os-e2e-recordings-"),
);
const recordingStore = createFsRecordingStore(RECORDINGS_DIR);

// File đề gốc nhập AI (TOS-24 #470) — thư mục tạm RIÊNG, cùng bucket-logic
// MEDIA của production; extractor là fake (đề cố định, pageCount 2) nên
// E2E không đụng Workers AI.
const EXAM_IMPORT_DIR = mkdtempSync(
	join(tmpdir(), "teacher-os-e2e-exam-import-"),
);
const examImportStore = createFsMediaStore(EXAM_IMPORT_DIR);

// Fake SePay (#320): webhook secret + client stub cho E2E.
const fakeSepay = createFakeSepay();

const placementAiGrader = createFakePlacementAiGrader();
const fakeCommentSuggester = createFakeCommentSuggester();
const fakeSpeakingAnalyzerCalls = { transcribe: 0, start: 0, poll: 0 };
const fakeSpeakingAnalyzer = createFakeSpeakingAnalyzer({
	calls: fakeSpeakingAnalyzerCalls,
});
const quizExplanationGenerator = createFakeQuizExplanationGenerator();
const fakeVocabAudioGenerator = createFakeVocabAudioGenerator();
const fakeVocabImageGenerator = createFakeVocabImageGenerator();
const fakeReadingIllustrationGenerator =
	createFakeReadingIllustrationGenerator();
const fakeZoom = createFakeZoom();
// Đồng hồ máy chủ có thể dịch chuyển tạm thời trong E2E (luôn reset về null ở finally).
let runtimeNowMs: number | null = null;

const app = buildApp({
	getDb: () => libsql as unknown as Db,
	corsOrigin: [LMS_ORIGIN],
	getSessionUser: (headers) => getSessionUser(auth, headers),
	authHandler: (req) => auth.handler(req),
	getMediaStore: () => mediaStore,
	getLibraryAudioStore: () => libraryAudioStore,
	getMaterialsStore: () => materialsStore,
	getRecordingStore: () => recordingStore,
	// TOS-24 (#470) + TOS-27 (#473): file đề nhập AI (FS thay R2) + extractor
	// fake (tên tệp chứa `ai-fail` ném lỗi để E2E AC-004 kiểm hoàn trả Credit).
	getExamImportStore: () => examImportStore,
	getExamExtractor: () => createFakeExamExtractor(),
	// TOS-30 (#478): grader fake trả điểm cố định 6.5/7.0/6.0/6.5 — E2E
	// AC-001 thấy draft `ai_drafted` mà không đụng Workers AI. Pipeline chạy
	// fire-and-forget (không waitUntil trong Node) — test chờ qua UI.
	getAiGrader: () => createFakeAiGrader(),
	// #730: grader placement fake (rubric 3, lỗi = từ đầu tiên, transcript
	// cố định) — E2E chấm nháp Writing/Speaking offline, không gọi OpenAI.
	getPlacementAiGrader: () => placementAiGrader,
	// Generator giải thích đáp án fake offline cho E2E.
	getQuizExplanationGenerator: () => quizExplanationGenerator,
	// #1180 + Speaking transcript: gợi ý nhận xét AI & phân tích bài nói offline cho E2E.
	getCommentSuggester: () => fakeCommentSuggester,
	getSpeakingTranscriptAnalyzer: () => fakeSpeakingAnalyzer,
	speakingAnalysisRetryCooldownMs: 0,
	// Fake generator tạo ảnh minh họa từ vựng offline cho E2E (#1171).
	getVocabImageGenerator: () => fakeVocabImageGenerator,
	// Fake generator tạo audio phát âm từ vựng VieNeu offline cho E2E.
	// KHÔNG bật runInBackground toàn cục để giữ đồng bộ mail log của emitNotifications.
	getVocabAudioGenerator: () => fakeVocabAudioGenerator,
	// Fake generator tạo ảnh minh họa bài Reading Self Study 16:9 offline cho E2E.
	getReadingIllustrationGenerator: () => fakeReadingIllustrationGenerator,
	getZoomClient: () => fakeZoom.client,
	zoomCredentialsSecret: "e2e-local-secret-0123456789abcdef0123456789abcdef",
	zoomFetch: async (input, init) => {
		const url = typeof input === "string" ? input : input.toString();
		if (url.startsWith("https://zoom.us/oauth/token")) {
			const auth =
				(init?.headers as Record<string, string> | undefined)?.Authorization ??
				"";
			const rawBasic = auth.replace(/^Basic\s+/i, "");
			let decoded = "";
			try {
				decoded = atob(rawBasic);
			} catch {
				decoded = "";
			}
			const clientId = decoded.split(":")[0] ?? "";
			if (clientId === "bad-client") {
				return new Response(JSON.stringify({ message: "Invalid client" }), {
					status: 401,
					headers: { "Content-Type": "application/json" },
				});
			}
			return new Response(
				JSON.stringify({
					access_token: `e2e-zoom-tok-${clientId}`,
					expires_in: 3600,
				}),
				{
					status: 200,
					headers: { "Content-Type": "application/json" },
				},
			);
		}
		if (url.startsWith("https://api.zoom.us/v2/users/")) {
			const userPart = decodeURIComponent(
				url.replace("https://api.zoom.us/v2/users/", "").split("/")[0] ?? "",
			);
			if (userPart === "basic@e2e.local") {
				return new Response(
					JSON.stringify({ type: 1, email: "basic@e2e.local" }),
					{
						status: 200,
						headers: { "Content-Type": "application/json" },
					},
				);
			}
			return new Response(JSON.stringify({ type: 2, email: "pro@e2e.local" }), {
				status: 200,
				headers: { "Content-Type": "application/json" },
			});
		}
		return new Response(JSON.stringify({ message: "not mocked" }), {
			status: 404,
			headers: { "Content-Type": "application/json" },
		});
	},
	now: () => (runtimeNowMs !== null ? new Date(runtimeNowMs) : new Date()),
	adminEmails: ADMIN_EMAILS,
	teacherEmails: runtimeTeacherEmails,
	adminOrigins: [LMS_ORIGIN],
	getSepay: () => fakeSepay.sepay,
	// Plan TOS-21 (#454): hàng đợi thông báo dùng recordingMailer để E2E đọc được thư đã gửi.
	mailer: recordingMailer,
	// Link tuyệt đối trong email thông báo trỏ cổng học viên e2e.
	studentOrigin: `${LMS_ORIGIN}/student`,
	// Plan TOS-22 (#463): không chờ 2s/5s giữa các lượt retry trong E2E.
	notificationRetryDelaysMs: [0, 0],
	// #570: tắt chờ 60s khi gửi lại lời mời học viên trong E2E.
	inviteResendCooldownMs: 0,
	// Báo cáo học tập hằng tuần: tắt chờ 60s giữa các lượt "Gửi báo cáo ngay" trong E2E.
	weeklyReportManualCooldownMs: 0,
	// Plan TOS-33 (#481): không chờ 1s/2s giữa 3 lượt retry chấm bài trong E2E.
	aiRetryDelaysMs: [0, 0],
	// Lead intake (#506): org đích cố định + origin profile e2e (port 8105);
	// secret HMAC tái dùng secret auth; email link trỏ app giáo viên e2e.
	leadOrgId: LEAD_ORG_ID,
	leadOrigins: [LEAD_ORIGIN],
	leadIpSecret: "e2e-local-secret-0123456789abcdef0123456789abcdef",
	appOrigin: `${LMS_ORIGIN}/teacher`,
	// Deterministic offline MP3 stub for curated Listening audio proxy in E2E
	fetchExternalAudio: async (input, init) => {
		const url =
			typeof input === "string"
				? input
				: input instanceof URL
					? input.toString()
					: input.url;
		if (!isAllowedStudyPackAudioUrl(url)) {
			return new Response("not found", { status: 404 });
		}
		// 10 contiguous MPEG-1 Layer 3 128kbps 44.1kHz frames (417 bytes/frame = 4170 bytes)
		// so Chromium's audio decoder reaches readyState >= 1 (HAVE_METADATA).
		const frameSize = 417;
		const frameCount = 10;
		const bytes = new Uint8Array(frameSize * frameCount);
		for (let i = 0; i < frameCount; i += 1) {
			const offset = i * frameSize;
			bytes[offset] = 0xff;
			bytes[offset + 1] = 0xfb;
			bytes[offset + 2] = 0x90;
			bytes[offset + 3] = 0x00;
		}
		const total = bytes.byteLength;
		const reqHeaders = new Headers(
			init?.headers ?? (input instanceof Request ? input.headers : undefined),
		);
		const rangeHeader = reqHeaders.get("range");
		if (rangeHeader) {
			const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader.trim());
			if (!match) {
				return new Response(null, {
					status: 416,
					headers: {
						"accept-ranges": "bytes",
						"content-range": `bytes */${total}`,
					},
				});
			}
			const [, rawStart, rawEnd] = match;
			if (rawStart === "" && rawEnd === "") {
				return new Response(null, {
					status: 416,
					headers: {
						"accept-ranges": "bytes",
						"content-range": `bytes */${total}`,
					},
				});
			}
			let start: number;
			let end: number;
			if (rawStart === "" && rawEnd !== "") {
				const suffix = Number(rawEnd);
				if (!Number.isFinite(suffix) || suffix <= 0) {
					return new Response(null, {
						status: 416,
						headers: {
							"accept-ranges": "bytes",
							"content-range": `bytes */${total}`,
						},
					});
				}
				start = Math.max(0, total - suffix);
				end = total - 1;
			} else {
				start = Number(rawStart);
				end = rawEnd === "" ? total - 1 : Math.min(Number(rawEnd), total - 1);
				if (
					!Number.isFinite(start) ||
					!Number.isFinite(end) ||
					start < 0 ||
					start >= total ||
					end < start
				) {
					return new Response(null, {
						status: 416,
						headers: {
							"accept-ranges": "bytes",
							"content-range": `bytes */${total}`,
						},
					});
				}
			}
			const slice = bytes.subarray(start, end + 1);
			return new Response(slice, {
				status: 206,
				headers: {
					"content-type": "audio/mpeg",
					"accept-ranges": "bytes",
					"content-range": `bytes ${start}-${end}/${total}`,
					"content-length": String(slice.byteLength),
				},
			});
		}
		return new Response(bytes, {
			status: 200,
			headers: {
				"content-type": "audio/mpeg",
				"accept-ranges": "bytes",
				"content-length": String(total),
			},
		});
	},
});

// #533 E2E-only helper: deterministically shift available_at / due_at of
// class_assignment rows so Playwright specs can test scheduled release and
// overdue cutoffs without cron or wall-clock waits.
app.post("/__e2e/study-pack-shift", async (c) => {
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object") {
		return c.json({ error: "invalid-body" }, 400);
	}
	const assignmentId =
		"assignmentId" in raw && typeof raw.assignmentId === "string"
			? raw.assignmentId.trim()
			: "";
	const classStudyPackId =
		"classStudyPackId" in raw && typeof raw.classStudyPackId === "string"
			? raw.classStudyPackId.trim()
			: "";
	const availableAtMs =
		"availableAtMs" in raw && typeof raw.availableAtMs === "number"
			? Math.trunc(raw.availableAtMs)
			: undefined;
	const dueAtMs =
		"dueAtMs" in raw && typeof raw.dueAtMs === "number"
			? Math.trunc(raw.dueAtMs)
			: undefined;

	if (!assignmentId && !classStudyPackId) {
		return c.json({ error: "missing-target" }, 400);
	}
	const setClauses: string[] = [];
	const args: (string | number)[] = [];
	if (availableAtMs !== undefined) {
		setClauses.push("available_at = ?");
		args.push(availableAtMs);
	}
	if (dueAtMs !== undefined) {
		setClauses.push("due_at = ?");
		args.push(dueAtMs);
	}
	if (setClauses.length === 0) {
		return c.json({ error: "missing-fields" }, 400);
	}
	const whereClauses: string[] = [];
	if (assignmentId) {
		whereClauses.push("id = ?");
		args.push(assignmentId);
	}
	if (classStudyPackId) {
		whereClauses.push("class_study_pack_id = ?");
		args.push(classStudyPackId);
	}
	const res = await client.execute({
		sql: `UPDATE class_assignment SET ${setClauses.join(", ")} WHERE ${whereClauses.join(" AND ")}`,
		args,
	});
	return c.json({ ok: true, rowsAffected: res.rowsAffected });
});

// #742 E2E-only helper: bật/tắt allowlist TEACHER_EMAILS trong lúc chạy spec
// drift org mà không cần khởi động lại boot:api (luôn reset về [] ở afterEach).
app.post("/__e2e/teacher-emails", async (c) => {
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || !("emails" in raw)) {
		return c.json({ error: "invalid-body" }, 400);
	}
	const emails = Array.isArray(raw.emails)
		? raw.emails
				.filter((item): item is string => typeof item === "string")
				.map((item) => item.trim())
				.filter((item) => item.length > 0)
		: null;
	if (!emails) {
		return c.json({ error: "invalid-emails" }, 400);
	}
	runtimeTeacherEmails.splice(0, runtimeTeacherEmails.length, ...emails);
	return c.json({ ok: true, teacherEmails: [...runtimeTeacherEmails] });
});

function isLoopbackHostHeader(hostHeader: string | undefined): boolean {
	if (!hostHeader) return false;
	try {
		const hostname = new URL(
			`http://${hostHeader.trim()}`,
		).hostname.toLowerCase();
		return (
			hostname === "localhost" ||
			hostname === "127.0.0.1" ||
			hostname === "[::1]"
		);
	} catch {
		return false;
	}
}

function isLoopbackRemoteAddress(remoteAddress: string | undefined): boolean {
	return (
		remoteAddress === "127.0.0.1" ||
		remoteAddress === "::1" ||
		remoteAddress === "::ffff:127.0.0.1"
	);
}

function isLoopbackRequest(c: {
	env: unknown;
	req: { header: (name: string) => string | undefined };
}): boolean {
	const env = c.env as
		| { incoming?: { socket?: { remoteAddress?: string } } }
		| undefined;
	return (
		isLoopbackHostHeader(c.req.header("host")) &&
		isLoopbackRemoteAddress(env?.incoming?.socket?.remoteAddress)
	);
}

// E2E-only helper: tạo/cập nhật idempotent tài khoản credential (admin/teacher/student)
// mà không mở bất kỳ cờ bypass nào trong `@teacher-os/auth` (giữ 100% parity bảo mật
// với production khi POST /api/auth/sign-up/email chặn email thuộc ADMIN_EMAILS/TEACHER_EMAILS).
app.post("/__e2e/seed-user", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object") {
		return c.json({ error: "invalid-body" }, 400);
	}
	const record = raw as Record<string, unknown>;
	const email =
		typeof record.email === "string" ? record.email.trim().toLowerCase() : "";
	const password = typeof record.password === "string" ? record.password : "";
	const name =
		typeof record.name === "string" && record.name.trim().length > 0
			? record.name.trim()
			: "E2E User";
	const role =
		record.role === undefined
			? "student"
			: record.role === "admin" ||
					record.role === "teacher" ||
					record.role === "student"
				? record.role
				: null;
	const emailVerified =
		record.emailVerified === undefined
			? true
			: typeof record.emailVerified === "boolean"
				? record.emailVerified
				: null;
	if (!email || !password || role === null || emailVerified === null) {
		return c.json({ error: "invalid-fields" }, 400);
	}

	const authCtx = await auth.$context;
	const passwordHash = await authCtx.password.hash(password);
	const emailVerifiedInt = emailVerified ? 1 : 0;
	const now = Date.now();

	const existing = await client.execute({
		sql: "SELECT id FROM user WHERE lower(email) = lower(?) LIMIT 1",
		args: [email],
	});
	let userId = existing.rows[0]?.id ? String(existing.rows[0].id) : "";

	if (!userId) {
		const candidateId = crypto.randomUUID();
		try {
			await client.batch(
				[
					{
						sql: `INSERT INTO user (id, name, email, email_verified, role, created_at, updated_at)
							VALUES (?, ?, ?, ?, ?, ?, ?)`,
						args: [candidateId, name, email, emailVerifiedInt, role, now, now],
					},
					{
						sql: `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
							VALUES (?, ?, 'credential', ?, ?, ?, ?)`,
						args: [
							crypto.randomUUID(),
							candidateId,
							candidateId,
							passwordHash,
							now,
							now,
						],
					},
				],
				"write",
			);
			return c.json({ ok: true, id: candidateId, email, role, emailVerified });
		} catch (err) {
			// Concurrent seed race on user.email -> fall through to update path.
			const retryRow = await client.execute({
				sql: "SELECT id FROM user WHERE lower(email) = lower(?) LIMIT 1",
				args: [email],
			});
			if (!retryRow.rows[0]?.id) {
				throw err;
			}
			userId = String(retryRow.rows[0].id);
		}
	}

	await client.execute({
		sql: "UPDATE user SET name = ?, role = ?, email_verified = ?, updated_at = ? WHERE id = ?",
		args: [name, role, emailVerifiedInt, now, userId],
	});
	const updatedAccount = await client.execute({
		sql: "UPDATE account SET password = ?, updated_at = ? WHERE user_id = ? AND provider_id = 'credential'",
		args: [passwordHash, now, userId],
	});
	if (Number(updatedAccount.rowsAffected) === 0) {
		await client.execute({
			sql: `INSERT INTO account (id, account_id, provider_id, user_id, password, created_at, updated_at)
				VALUES (?, ?, 'credential', ?, ?, ?, ?)`,
			args: [crypto.randomUUID(), userId, userId, passwordHash, now, now],
		});
	}

	return c.json({ ok: true, id: userId, email, role, emailVerified });
});

app.post("/__e2e/zoom-recording", async (c) => {
	const raw: unknown = await c.req.json().catch(() => null);
	const rec =
		raw && typeof raw === "object" ? (raw as Record<string, unknown>) : {};
	let ready: boolean | undefined;
	if ("ready" in rec) {
		ready = rec.ready === true;
		fakeZoom.setRecordingReady(ready);
	}
	if ("downloadError" in rec) {
		fakeZoom.setDownloadError(
			typeof rec.downloadError === "string" && rec.downloadError.length > 0
				? rec.downloadError
				: null,
		);
	}
	if ("trashError" in rec) {
		fakeZoom.setTrashError(
			typeof rec.trashError === "string" && rec.trashError.length > 0
				? rec.trashError
				: null,
		);
	}
	if ("hasMultipleSegments" in rec) {
		fakeZoom.setHasMultipleSegments(rec.hasMultipleSegments === true);
	}
	if ("instanceUuid" in rec) {
		fakeZoom.setInstanceUuid(
			typeof rec.instanceUuid === "string" && rec.instanceUuid.length > 0
				? rec.instanceUuid
				: null,
		);
	}
	return c.json({ ok: true, ...(ready !== undefined ? { ready } : {}) });
});

function parseZoomLiveFakeError(raw: unknown): Error | null | "invalid" {
	if (raw === null || raw === "") {
		return null;
	}
	if (raw === "scope_missing") {
		return new ZoomIntegrationError(
			ZOOM_ERROR_CODES.API_ERROR,
			"Missing scope",
			502,
			{ upstreamStatus: 400, zoomCode: 4711, isScopeMissing: true },
		);
	}
	if (typeof raw === "string") {
		return new ZoomIntegrationError(ZOOM_ERROR_CODES.API_ERROR, raw, 502);
	}
	return "invalid";
}

app.get("/__e2e/zoom-live", (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	return c.json({
		ok: true,
		liveMeetings: fakeZoom.getLiveMeetings(),
		calls: fakeZoom.calls.map((call) => ({ ...call })),
	});
});

app.post("/__e2e/zoom-live", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return c.json({ error: "invalid-body" }, 400);
	}
	const rec = raw as Record<string, unknown>;
	if ("meetings" in rec && rec.meetings !== undefined) {
		if (!Array.isArray(rec.meetings)) {
			return c.json({ error: "invalid-meetings" }, 400);
		}
		const normalized: ZoomLiveMeetingSummary[] = [];
		for (const entry of rec.meetings) {
			if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
				return c.json({ error: "invalid-meetings" }, 400);
			}
			const item = entry as Record<string, unknown>;
			if (
				typeof item.meetingId !== "string" ||
				item.meetingId.trim().length === 0
			) {
				return c.json({ error: "invalid-meetings" }, 400);
			}
			normalized.push({
				meetingId: item.meetingId.trim(),
				...(typeof item.uuid === "string" && item.uuid.trim()
					? { uuid: item.uuid.trim() }
					: {}),
				...(typeof item.topic === "string" && item.topic.trim()
					? { topic: item.topic.trim() }
					: {}),
				...(typeof item.startTime === "string" && item.startTime.trim()
					? { startTime: item.startTime.trim() }
					: {}),
			});
		}
		fakeZoom.setLiveMeetings(normalized);
	}
	if ("listLiveError" in rec && rec.listLiveError !== undefined) {
		const parsed = parseZoomLiveFakeError(rec.listLiveError);
		if (parsed === "invalid") {
			return c.json({ error: "invalid-list-live-error" }, 400);
		}
		fakeZoom.setListLiveError(parsed);
	}
	if ("endMeetingError" in rec && rec.endMeetingError !== undefined) {
		const parsed = parseZoomLiveFakeError(rec.endMeetingError);
		if (parsed === "invalid") {
			return c.json({ error: "invalid-end-meeting-error" }, 400);
		}
		fakeZoom.setEndMeetingError(parsed);
	}
	if (rec.resetCalls === true) {
		fakeZoom.calls.length = 0;
	}
	return c.json({
		ok: true,
		liveMeetings: fakeZoom.getLiveMeetings(),
		callsCount: fakeZoom.calls.length,
	});
});

app.post("/__e2e/run-recording-cron", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const rawText = await c.req.text();
	let record: Record<string, unknown> = {};
	if (rawText.length > 0) {
		let parsed: unknown;
		try {
			parsed = JSON.parse(rawText);
		} catch {
			return c.json({ error: "invalid-body" }, 400);
		}
		if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
			return c.json({ error: "invalid-body" }, 400);
		}
		record = parsed as Record<string, unknown>;
	}

	let nowDateMs: number | undefined;
	if ("nowIso" in record && record.nowIso !== undefined) {
		if (typeof record.nowIso !== "string") {
			return c.json({ error: "invalid-now-iso" }, 400);
		}
		const ms = Date.parse(record.nowIso);
		if (!Number.isFinite(ms)) {
			return c.json({ error: "invalid-now-iso" }, 400);
		}
		nowDateMs = ms;
	}

	let classId: string | undefined;
	if ("classId" in record && record.classId !== undefined) {
		if (
			typeof record.classId !== "string" ||
			record.classId.trim().length === 0
		) {
			return c.json({ error: "invalid-class-id" }, 400);
		}
		classId = record.classId.trim();
	}

	let trashCalls = 0;
	const scopedZoomClient = {
		...fakeZoom.client,
		async trashRecording(meetingId: string) {
			trashCalls += 1;
			return fakeZoom.client.trashRecording(meetingId);
		},
	};

	const res = await runRecordingSyncCron(
		{
			db: libsql as unknown as Db,
			getZoomClient: () => scopedZoomClient,
			recordingStore,
			now: () =>
				nowDateMs !== undefined
					? new Date(nowDateMs)
					: runtimeNowMs !== null
						? new Date(runtimeNowMs)
						: new Date(),
		},
		classId !== undefined ? { classId } : undefined,
	);
	return c.json({
		...res,
		trashCalls,
	});
});

// E2E-only helper: đặt hoặc khôi phục đồng hồ máy chủ cho các spec cần kiểm thử
// ranh giới thời gian (như khung giờ mở link Zoom) mà không phải chờ đồng hồ thật.
app.post("/__e2e/clock", async (c) => {
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || !("nowIso" in raw)) {
		return c.json({ error: "invalid-now-iso" }, 400);
	}
	if (raw.nowIso === null) {
		runtimeNowMs = null;
		return c.json({ ok: true, nowIso: null });
	}
	if (typeof raw.nowIso === "string") {
		const ms = Date.parse(raw.nowIso);
		if (Number.isFinite(ms)) {
			runtimeNowMs = ms;
			return c.json({ ok: true, nowIso: new Date(ms).toISOString() });
		}
	}
	return c.json({ error: "invalid-now-iso" }, 400);
});

// Speaking Transcript & Grammar/Idea E2E helper (loopback-only): đặt/reset cấu
// hình fakeSpeakingAnalyzer để test partial failure, retry hoặc transcript tuỳ chỉnh.
app.get("/__e2e/speaking-analysis", (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const attemptId = (c.req.query("attemptId") ?? "").trim();
	if (attemptId) {
		let mediaGetsForAttempt = 0;
		for (const [key, count] of mediaStoreGetCounts) {
			const segments = key.split("/");
			if (
				segments.length >= 4 &&
				segments[0] === "quiz-media" &&
				segments[2] === attemptId
			) {
				mediaGetsForAttempt += count;
			}
		}
		return c.json({
			calls: { ...fakeSpeakingAnalyzerCalls },
			mediaGetsForAttempt,
		});
	}
	return c.json({ calls: { ...fakeSpeakingAnalyzerCalls } });
});

app.post("/__e2e/speaking-analysis", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return c.json({ error: "invalid-body" }, 400);
	}
	const rec = raw as Record<string, unknown>;
	if (rec.resetCalls === true) {
		fakeSpeakingAnalyzerCalls.transcribe = 0;
		fakeSpeakingAnalyzerCalls.start = 0;
		fakeSpeakingAnalyzerCalls.poll = 0;
	}
	if (rec.reset === true) {
		fakeSpeakingAnalyzer.resetRuntimeConfig();
		return c.json({ ok: true, reset: true });
	}
	type ConfigPatch = Parameters<
		typeof fakeSpeakingAnalyzer.setRuntimeConfig
	>[0];
	const patch: ConfigPatch = {};
	if ("failStart" in rec) {
		patch.failStart = rec.failStart === true;
	}
	if ("failPoll" in rec) {
		patch.failPoll = rec.failPoll === true;
	}
	if ("pendingPolls" in rec && typeof rec.pendingPolls === "number") {
		patch.pendingPolls = Math.max(0, Math.trunc(rec.pendingPolls));
	}
	if ("transcript" in rec && typeof rec.transcript === "string") {
		patch.transcript = rec.transcript;
	}
	if ("transcribeError" in rec) {
		patch.transcribeError =
			typeof rec.transcribeError === "string" && rec.transcribeError.length > 0
				? (rec.transcribeError as ConfigPatch["transcribeError"])
				: undefined;
	}
	fakeSpeakingAnalyzer.setRuntimeConfig(patch);
	return c.json({ ok: true });
});

app.post("/__e2e/speaking-legacy-video", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return c.json({ error: "invalid-body" }, 400);
	}
	const rec = raw as Record<string, unknown>;
	const orgId = typeof rec.orgId === "string" ? rec.orgId.trim() : "";
	const title = typeof rec.title === "string" ? rec.title.trim() : "";
	const studentEmail =
		typeof rec.studentEmail === "string"
			? rec.studentEmail.trim().toLowerCase()
			: "";
	const base64Bytes =
		typeof rec.base64Bytes === "string" ? rec.base64Bytes : "";
	const mediaName =
		typeof rec.mediaName === "string" && rec.mediaName.trim()
			? rec.mediaName.trim()
			: "legacy-speaking.mp4";
	const mediaType =
		typeof rec.mediaType === "string" && rec.mediaType.trim()
			? rec.mediaType.trim()
			: "video/mp4";
	if (!orgId || !title || !studentEmail || !base64Bytes) {
		return c.json({ error: "missing-required-fields" }, 400);
	}

	const [assignment] = await libsql
		.select({ id: schema.classAssignment.id })
		.from(schema.classAssignment)
		.where(
			and(
				eq(schema.classAssignment.orgId, orgId),
				eq(schema.classAssignment.title, title),
			),
		)
		.limit(1);
	const [student] = await libsql
		.select({ id: schema.student.id })
		.from(schema.student)
		.where(
			and(
				eq(schema.student.orgId, orgId),
				eq(schema.student.email, studentEmail),
			),
		)
		.limit(1);
	if (!assignment || !student) {
		return c.json({ error: "fixture-not-found" }, 404);
	}

	const bytes = new Uint8Array(Buffer.from(base64Bytes, "base64"));
	const attemptId = crypto.randomUUID();
	const oldKey = `quiz-media/${orgId}/${attemptId}/legacy-video.mp4`;
	const now = new Date();
	await mediaStore.put(
		oldKey,
		new ReadableStream<Uint8Array>({
			start(controller) {
				controller.enqueue(bytes);
				controller.close();
			},
		}),
		{ contentType: mediaType, size: bytes.byteLength },
	);

	const fakeMediaSize =
		typeof rec.fakeMediaSize === "number" && Number.isFinite(rec.fakeMediaSize)
			? Math.trunc(rec.fakeMediaSize)
			: 26 * 1024 * 1024;
	const errorCode =
		typeof rec.errorCode === "string" && rec.errorCode.length > 0
			? rec.errorCode
			: "SPEAKING_ANALYSIS_MEDIA_TOO_LARGE";

	await libsql.insert(schema.quizAttempt).values({
		id: attemptId,
		orgId,
		assignmentId: assignment.id,
		studentId: student.id,
		mode: "assignment",
		status: "submitted",
		questionsSnapshot: "[]",
		answers: "{}",
		essay: "",
		mediaKey: oldKey,
		mediaName,
		mediaType,
		mediaSize: fakeMediaSize,
		mediaUploadedAt: now,
		startedAt: now,
		submittedAt: now,
		gradedAt: null,
	});
	await libsql
		.update(schema.classAssignmentTarget)
		.set({ submittedAt: now.toISOString() })
		.where(
			and(
				eq(schema.classAssignmentTarget.orgId, orgId),
				eq(schema.classAssignmentTarget.assignmentId, assignment.id),
				eq(schema.classAssignmentTarget.studentId, student.id),
			),
		);
	await libsql.insert(schema.speakingTranscriptAnalysis).values({
		attemptId,
		orgId,
		mediaKey: oldKey,
		status: "failed",
		errorCode,
		startedAt: now,
		updatedAt: now,
	});

	return c.json({ ok: true, attemptId, oldKey });
});

app.post("/__e2e/speaking-multi-attempt", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const raw: unknown = await c.req.json().catch(() => null);
	if (!raw || typeof raw !== "object" || Array.isArray(raw)) {
		return c.json({ error: "invalid-body" }, 400);
	}
	const rec = raw as Record<string, unknown>;
	const orgId = typeof rec.orgId === "string" ? rec.orgId.trim() : "";
	const title = typeof rec.title === "string" ? rec.title.trim() : "";
	const studentEmail =
		typeof rec.studentEmail === "string"
			? rec.studentEmail.trim().toLowerCase()
			: "";
	const filesRaw = Array.isArray(rec.files) ? rec.files : [];
	if (
		!orgId ||
		!title ||
		!studentEmail ||
		filesRaw.length < 1 ||
		filesRaw.length > 10
	) {
		return c.json({ error: "missing-required-fields" }, 400);
	}

	const [assignment] = await libsql
		.select({ id: schema.classAssignment.id })
		.from(schema.classAssignment)
		.where(
			and(
				eq(schema.classAssignment.orgId, orgId),
				eq(schema.classAssignment.title, title),
			),
		)
		.limit(1);
	const [student] = await libsql
		.select({ id: schema.student.id })
		.from(schema.student)
		.where(
			and(
				eq(schema.student.orgId, orgId),
				eq(schema.student.email, studentEmail),
			),
		)
		.limit(1);
	if (!assignment || !student) {
		return c.json({ error: "fixture-not-found" }, 404);
	}

	const attemptId = crypto.randomUUID();
	const now = new Date();
	const usedPositions = new Set<number>();
	const builtRows: Array<{
		id: string;
		attemptId: string;
		orgId: string;
		position: number;
		mediaKey: string;
		mediaName: string;
		mediaType: string;
		mediaSize: number;
		uploadedAt: Date;
	}> = [];

	for (let i = 0; i < filesRaw.length; i += 1) {
		const entry = filesRaw[i];
		if (!entry || typeof entry !== "object" || Array.isArray(entry)) {
			return c.json({ error: "invalid-file-entry" }, 400);
		}
		const item = entry as Record<string, unknown>;
		const mediaName =
			typeof item.name === "string" && item.name.trim() ? item.name.trim() : "";
		if (!mediaName) {
			return c.json({ error: "missing-file-name" }, 400);
		}
		const mediaType =
			typeof item.type === "string" && item.type.trim()
				? item.type.trim()
				: "audio/mpeg";
		const position =
			typeof item.position === "number" &&
			Number.isInteger(item.position) &&
			item.position >= 1
				? item.position
				: i + 1;
		if (usedPositions.has(position)) {
			return c.json({ error: "duplicate-position" }, 400);
		}
		usedPositions.add(position);

		const skipStorePut = item.skipStorePut === true;
		const base64Bytes =
			typeof item.base64Bytes === "string" ? item.base64Bytes : "";
		let realByteLength = 0;
		const id = crypto.randomUUID();
		const mediaKey = `quiz-media/${orgId}/${attemptId}/${id}`;

		if (!skipStorePut) {
			if (!base64Bytes) {
				return c.json({ error: "missing-file-bytes" }, 400);
			}
			const bytes = new Uint8Array(Buffer.from(base64Bytes, "base64"));
			realByteLength = bytes.byteLength;
			await mediaStore.put(
				mediaKey,
				new ReadableStream<Uint8Array>({
					start(controller) {
						controller.enqueue(bytes);
						controller.close();
					},
				}),
				{ contentType: mediaType, size: bytes.byteLength },
			);
		}

		const mediaSize =
			typeof item.fakeMediaSize === "number" &&
			Number.isFinite(item.fakeMediaSize) &&
			item.fakeMediaSize >= 0
				? Math.trunc(item.fakeMediaSize)
				: realByteLength;

		builtRows.push({
			id,
			attemptId,
			orgId,
			position,
			mediaKey,
			mediaName,
			mediaType,
			mediaSize,
			uploadedAt: new Date(now.getTime() + i * 1000),
		});
	}

	const sorted = [...builtRows].sort((a, b) => {
		if (a.position !== b.position) return a.position - b.position;
		const tDiff = a.uploadedAt.getTime() - b.uploadedAt.getTime();
		if (tDiff !== 0) return tDiff;
		return a.id.localeCompare(b.id);
	});
	const mirror = sorted[0];
	if (!mirror) {
		return c.json({ error: "empty-media" }, 400);
	}

	await libsql.insert(schema.quizAttempt).values({
		id: attemptId,
		orgId,
		assignmentId: assignment.id,
		studentId: student.id,
		mode: "assignment",
		status: "submitted",
		questionsSnapshot: "[]",
		answers: "{}",
		essay: "",
		mediaKey: mirror.mediaKey,
		mediaName: mirror.mediaName,
		mediaType: mirror.mediaType,
		mediaSize: mirror.mediaSize,
		mediaUploadedAt: mirror.uploadedAt,
		startedAt: now,
		submittedAt: now,
		gradedAt: null,
	});
	await libsql.insert(schema.quizAttemptMedia).values(sorted);
	await libsql
		.update(schema.classAssignmentTarget)
		.set({ submittedAt: now.toISOString() })
		.where(
			and(
				eq(schema.classAssignmentTarget.orgId, orgId),
				eq(schema.classAssignmentTarget.assignmentId, assignment.id),
				eq(schema.classAssignmentTarget.studentId, student.id),
			),
		);

	return c.json({
		ok: true,
		attemptId,
		items: sorted.map((r) => ({
			id: r.id,
			position: r.position,
			mediaKey: r.mediaKey,
			name: r.mediaName,
			size: r.mediaSize,
		})),
	});
});

app.get("/__e2e/speaking-media-exists", async (c) => {
	if (!isLoopbackRequest(c)) {
		return c.json({ error: "forbidden" }, 403);
	}
	const key = c.req.query("key") ?? "";
	if (!key) {
		return c.json({ exists: false });
	}
	if (mediaStore.head) {
		const meta = await mediaStore.head(key);
		return c.json({ exists: Boolean(meta) });
	}
	const obj = await mediaStore.get(key);
	if (obj) {
		await obj.body.cancel().catch(() => {});
	}
	return c.json({ exists: Boolean(obj) });
});

const server = serve(
	{
		fetch: app.fetch,
		port: PORT,
		hostname: HOSTNAME,
	},
	() => console.log(`[e2e-boot] api on http://${HOSTNAME}:${PORT}`),
);

// Playwright teardown SIGTERMs the whole pnpm → tsx → node chain; close
// cleanly so back-to-back runs never fight over the port.
const shutdown = () =>
	server.close(() => {
		rmSync(MEDIA_DIR, { recursive: true, force: true });
		rmSync(LIBRARY_AUDIO_DIR, { recursive: true, force: true });
		rmSync(EXAM_IMPORT_DIR, { recursive: true, force: true });
		rmSync(MATERIALS_DIR, { recursive: true, force: true });
		rmSync(RECORDINGS_DIR, { recursive: true, force: true });
		process.exit(0);
	});
process.on("SIGTERM", shutdown);
process.on("SIGINT", shutdown);
