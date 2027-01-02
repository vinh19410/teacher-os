import {
	DICTIONARY_ERROR_CODES,
	normalizeDictionaryWord,
} from "@teacher-os/api/contracts";
import {
	vocabDeck,
	vocabLibraryWord,
	vocabWord,
} from "@teacher-os/db/schema/index";
import { and, eq } from "drizzle-orm";
import { Hono } from "hono";
import type { AppDeps } from "../app";
import {
	createDictionaryRateLimiter,
	type DictionaryRateLimiter,
} from "../lib/dictionary/rate-limit";
import { lookupStudentDictionaryWord } from "../lib/dictionary/service";
import {
	createDictionaryApiUpstream,
	type DictionaryUpstreamClient,
} from "../lib/dictionary/upstream";
import {
	proxyAllowedLibraryMedia,
	serveStoredVocabAudio,
} from "../lib/vocab/vocab-media";
import { studentCanLookUpDeckCondition } from "../lib/vocab-provision";
import { createStudentGuard, type StudentEnv } from "./student";

export interface StudentDictionaryRouteDeps
	extends Pick<
		AppDeps,
		| "getDb"
		| "getSessionUser"
		| "getMediaStore"
		| "adminEmails"
		| "teacherEmails"
		| "now"
	> {
	dictionaryUpstream?: DictionaryUpstreamClient;
	dictionaryRateLimiter?: DictionaryRateLimiter;
}

/**
 * `GET /api/student/dictionary?word=...` & `GET /api/student/dictionary/audio/:wordId` (LMS-FB-24):
 * - Guard quyền học viên qua `createStudentGuard`.
 * - Rate limit 60 req/phút/user (`429` + `Retry-After`).
 * - Waterfall: `vocab_library_word` → `dictionary_vi_entry` → nghĩa tự soạn và từ gốc → `dictionary_cache` → `api.dictionaryapi.dev`.
 * - Chỉ trả `audioUrl` first-party (R2 / same-origin proxy); giữ nguyên CSP nghiêm ngặt.
 */
export function studentDictionaryRoutes(deps: StudentDictionaryRouteDeps) {
	const router = new Hono<StudentEnv>();
	const requireStudent = createStudentGuard(deps);
	const nowMs = deps.now
		? () => deps.now?.().getTime() ?? Date.now()
		: Date.now;
	const rateLimiter =
		deps.dictionaryRateLimiter ?? createDictionaryRateLimiter({ now: nowMs });
	const upstream = deps.dictionaryUpstream ?? createDictionaryApiUpstream();

	router.use("/dictionary", requireStudent);
	router.use("/dictionary/*", requireStudent);

	router.get("/dictionary", async (c) => {
		const rawWord = c.req.query("word") ?? "";
		const normalized = normalizeDictionaryWord(rawWord);
		if (!normalized) {
			return c.json(
				{
					error:
						"Từ cần tra không hợp lệ (chỉ hỗ trợ 1–64 ký tự chữ cái tiếng Anh).",
					code: DICTIONARY_ERROR_CODES.INVALID_WORD,
				},
				400,
			);
		}

		const { student: s, userId, orgId } = c.get("studentCtx");
		const rl = rateLimiter.consume(userId);
		if (!rl.allowed) {
			c.header("Retry-After", String(rl.retryAfterSeconds));
			return c.json(
				{
					error: "Bạn tra từ quá nhanh. Vui lòng chờ một chút rồi thử lại.",
					code: DICTIONARY_ERROR_CODES.RATE_LIMITED,
				},
				429,
			);
		}

		const result = await lookupStudentDictionaryWord({
			db: deps.getDb(),
			orgId,
			studentId: s.id,
			word: normalized,
			upstream,
			now: nowMs,
		});

		if (!result.ok) {
			return c.json({ error: result.error, code: result.code }, result.status);
		}

		if (result.data.found) {
			c.header("Cache-Control", "private, max-age=300");
		}
		return c.json(result.data);
	});

	router.get("/dictionary/audio/:wordId", async (c) => {
		const { student: s, orgId } = c.get("studentCtx");
		const wordId = c.req.param("wordId");
		const rangeHeader = c.req.header("Range");
		const db = deps.getDb();

		if (!wordId.startsWith("libword-")) {
			const [row] = await db
				.select({
					word: vocabWord.word,
					audioKey: vocabWord.audioKey,
					audioUrl: vocabWord.audioUrl,
				})
				.from(vocabWord)
				.innerJoin(vocabDeck, eq(vocabWord.deckId, vocabDeck.id))
				.where(
					and(
						eq(vocabWord.id, wordId),
						studentCanLookUpDeckCondition(s.id, orgId),
					),
				)
				.limit(1);

			if (row) {
				if (row.audioKey !== null && row.audioKey.trim().length > 0) {
					const store = deps.getMediaStore?.();
					if (!store) {
						return c.json({ error: "media storage unavailable" }, 503);
					}
					return serveStoredVocabAudio({
						store,
						key: row.audioKey,
						word: row.word,
						notFoundCode: DICTIONARY_ERROR_CODES.AUDIO_NOT_FOUND,
						rangeHeader,
					});
				}
				if (row.audioUrl !== null && row.audioUrl.trim().length > 0) {
					return proxyAllowedLibraryMedia({
						url: row.audioUrl,
						kind: "audio",
						notFoundCode: DICTIONARY_ERROR_CODES.AUDIO_NOT_FOUND,
						rangeHeader,
					});
				}
			}
		}

		const [libRow] = await db
			.select({ audioUrl: vocabLibraryWord.audioUrl })
			.from(vocabLibraryWord)
			.where(eq(vocabLibraryWord.id, wordId))
			.limit(1);

		if (libRow?.audioUrl && libRow.audioUrl.trim().length > 0) {
			return proxyAllowedLibraryMedia({
				url: libRow.audioUrl,
				kind: "audio",
				notFoundCode: DICTIONARY_ERROR_CODES.AUDIO_NOT_FOUND,
				rangeHeader,
			});
		}

		return c.json(
			{
				error: "audio not found",
				code: DICTIONARY_ERROR_CODES.AUDIO_NOT_FOUND,
			},
			404,
		);
	});

	return router;
}
