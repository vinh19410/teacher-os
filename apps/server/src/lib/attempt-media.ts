import { quizAttempt, quizAttemptMedia } from "@teacher-os/db/schema/index";
import { and, asc, eq, inArray, isNotNull, type SQL, sql } from "drizzle-orm";
import type { SQLiteColumn } from "drizzle-orm/sqlite-core";
import type { Db } from "../app";
import { parseByteRange } from "./byte-range";
import {
	mediaObjectResponse,
	toQuizAttemptMediaFromRow,
	toQuizAttemptMediaItem,
} from "./media-response";
import type { MediaStore } from "./media-store";

export { toQuizAttemptMediaFromRow, toQuizAttemptMediaItem };

export interface AttemptMediaRow {
	id: string;
	attemptId: string;
	orgId: string;
	position: number;
	mediaKey: string;
	mediaName: string;
	mediaType: string;
	mediaSize: number;
	uploadedAt: Date;
}

export interface AttemptMediaMirrorColumns {
	id: string;
	orgId: string;
	mediaKey: string | null;
	mediaName: string | null;
	mediaType: string | null;
	mediaSize: number | null;
	mediaUploadedAt: Date | null;
	startedAt?: Date | null;
}

export function synthesizeLegacyAttemptMediaRow(
	orgId: string,
	attempt: Omit<AttemptMediaMirrorColumns, "orgId">,
): AttemptMediaRow | null {
	if (attempt.mediaKey === null || attempt.mediaKey === "") return null;
	return {
		id: `qam_${attempt.id}`,
		attemptId: attempt.id,
		orgId,
		position: 1,
		mediaKey: attempt.mediaKey,
		mediaName: attempt.mediaName ?? "",
		mediaType: attempt.mediaType ?? "",
		mediaSize: Math.max(0, attempt.mediaSize ?? 0),
		uploadedAt: attempt.mediaUploadedAt ?? attempt.startedAt ?? new Date(0),
	};
}

/**
 * Dual-read danh sách file Speaking theo thứ tự nộp (`position ASC, uploaded_at ASC, id ASC`).
 * Nếu bảng con `quiz_attempt_media` chưa có dòng nhưng mirror `quiz_attempt.media_key`
 * còn giá trị (deploy-skew hoặc test seed raw `quiz_attempt`), tổng hợp phần tử
 * fallback dùng ID tất định `'qam_' || attempt.id`.
 */
export async function loadAttemptMediaList(
	db: Db,
	orgId: string,
	attempt: Omit<AttemptMediaMirrorColumns, "orgId">,
): Promise<AttemptMediaRow[]> {
	const rows = await db
		.select({
			id: quizAttemptMedia.id,
			attemptId: quizAttemptMedia.attemptId,
			orgId: quizAttemptMedia.orgId,
			position: quizAttemptMedia.position,
			mediaKey: quizAttemptMedia.mediaKey,
			mediaName: quizAttemptMedia.mediaName,
			mediaType: quizAttemptMedia.mediaType,
			mediaSize: quizAttemptMedia.mediaSize,
			uploadedAt: quizAttemptMedia.uploadedAt,
		})
		.from(quizAttemptMedia)
		.where(
			and(
				eq(quizAttemptMedia.orgId, orgId),
				eq(quizAttemptMedia.attemptId, attempt.id),
			),
		)
		.orderBy(
			asc(quizAttemptMedia.position),
			asc(quizAttemptMedia.uploadedAt),
			asc(quizAttemptMedia.id),
		);

	if (rows.length > 0) return rows;
	const legacy = synthesizeLegacyAttemptMediaRow(orgId, attempt);
	return legacy ? [legacy] : [];
}

/**
 * Dual-read theo lô nhiều attempt (chia chunk 90 id cho giới hạn 100 bind param của D1).
 */
export async function loadAttemptMediaBatch(
	db: Db,
	orgId: string,
	attempts: ReadonlyArray<Omit<AttemptMediaMirrorColumns, "orgId">>,
): Promise<Map<string, AttemptMediaRow[]>> {
	const byAttemptId = new Map<string, AttemptMediaRow[]>();
	if (attempts.length === 0) return byAttemptId;

	const ids = attempts.map((a) => a.id);
	const CHUNK_SIZE = 90;
	for (let i = 0; i < ids.length; i += CHUNK_SIZE) {
		const chunk = ids.slice(i, i + CHUNK_SIZE);
		const rows = await db
			.select({
				id: quizAttemptMedia.id,
				attemptId: quizAttemptMedia.attemptId,
				orgId: quizAttemptMedia.orgId,
				position: quizAttemptMedia.position,
				mediaKey: quizAttemptMedia.mediaKey,
				mediaName: quizAttemptMedia.mediaName,
				mediaType: quizAttemptMedia.mediaType,
				mediaSize: quizAttemptMedia.mediaSize,
				uploadedAt: quizAttemptMedia.uploadedAt,
			})
			.from(quizAttemptMedia)
			.where(
				and(
					eq(quizAttemptMedia.orgId, orgId),
					inArray(quizAttemptMedia.attemptId, chunk),
				),
			)
			.orderBy(
				asc(quizAttemptMedia.position),
				asc(quizAttemptMedia.uploadedAt),
				asc(quizAttemptMedia.id),
			);

		for (const row of rows) {
			const bucket = byAttemptId.get(row.attemptId);
			if (bucket) bucket.push(row);
			else byAttemptId.set(row.attemptId, [row]);
		}
	}

	for (const attempt of attempts) {
		if (!byAttemptId.has(attempt.id)) {
			const legacy = synthesizeLegacyAttemptMediaRow(orgId, attempt);
			byAttemptId.set(attempt.id, legacy ? [legacy] : []);
		}
	}

	return byAttemptId;
}

/**
 * Statement 0 idempotent trong write batch: promote dòng legacy `quiz_attempt.media_*`
 * vào `quiz_attempt_media` (`id = 'qam_' || qa.id`, `position = 1`) nếu bảng con chưa
 * có dòng nào, dùng typed Drizzle `insert().select()` (tương thích 100% D1 `db.batch`).
 */
export function buildPromoteLegacyMediaStmt(
	db: Db,
	orgId: string,
	attemptId: string,
	extraAttemptWhere?: SQL,
) {
	return db
		.insert(quizAttemptMedia)
		.select(
			db
				.select({
					id: sql<string>`'qam_' || ${quizAttempt.id}`.as("id"),
					attemptId: quizAttempt.id,
					orgId: quizAttempt.orgId,
					position: sql<number>`1`.as("position"),
					mediaKey: sql<string>`${quizAttempt.mediaKey}`.as("media_key"),
					mediaName: sql<string>`COALESCE(${quizAttempt.mediaName}, '')`.as(
						"media_name",
					),
					mediaType: sql<string>`COALESCE(${quizAttempt.mediaType}, '')`.as(
						"media_type",
					),
					mediaSize:
						sql<number>`CASE WHEN ${quizAttempt.mediaSize} IS NOT NULL AND ${quizAttempt.mediaSize} >= 0 THEN ${quizAttempt.mediaSize} ELSE 0 END`.as(
							"media_size",
						),
					uploadedAt:
						sql<Date>`COALESCE(${quizAttempt.mediaUploadedAt}, ${quizAttempt.submittedAt}, ${quizAttempt.startedAt}, cast(unixepoch('subsecond') * 1000 as integer))`.as(
							"uploaded_at",
						),
				})
				.from(quizAttempt)
				.where(
					and(
						eq(quizAttempt.id, attemptId),
						eq(quizAttempt.orgId, orgId),
						isNotNull(quizAttempt.mediaKey),
						sql`${quizAttempt.mediaKey} <> ''`,
						sql`NOT EXISTS (SELECT 1 FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId})`,
						extraAttemptWhere,
					),
				),
		)
		.onConflictDoNothing();
}

/**
 * Statement cuối trong write batch: đồng bộ 5 cột mirror `quiz_attempt.media_*`
 * theo file đầu tiên trong `quiz_attempt_media` (`ORDER BY position ASC, uploaded_at ASC, id ASC LIMIT 1`)
 * hoặc đặt về `NULL` khi hết file.
 */
export function buildSyncAttemptMediaMirrorStmt(
	db: Db,
	orgId: string,
	attemptId: string,
	extraAttemptWhere?: SQL,
) {
	const firstMirrorExpr = <T>(col: SQLiteColumn) =>
		sql<T>`(SELECT m.${sql.raw(col.name)} FROM ${quizAttemptMedia} m WHERE m.attempt_id = ${attemptId} AND m.org_id = ${orgId} ORDER BY m.position ASC, m.uploaded_at ASC, m.id ASC LIMIT 1)`;

	return db
		.update(quizAttempt)
		.set({
			mediaKey: firstMirrorExpr<string | null>(quizAttemptMedia.mediaKey),
			mediaName: firstMirrorExpr<string | null>(quizAttemptMedia.mediaName),
			mediaType: firstMirrorExpr<string | null>(quizAttemptMedia.mediaType),
			mediaSize: firstMirrorExpr<number | null>(quizAttemptMedia.mediaSize),
			mediaUploadedAt: firstMirrorExpr<Date | null>(
				quizAttemptMedia.uploadedAt,
			),
		})
		.where(
			and(
				eq(quizAttempt.id, attemptId),
				eq(quizAttempt.orgId, orgId),
				extraAttemptWhere,
			),
		);
}

/**
 * Fingerprint tất định cho `speaking_transcript_analysis.media_key`:
 * - 1 file: trả về đúng raw `mediaKey` (100% tương thích ngược).
 * - `>= 2` file: `v2:<32-hex>` (SHA-256 theo thứ tự danh sách nộp).
 */
export async function computeSpeakingMediaFingerprint(
	items: ReadonlyArray<{ mediaKey: string }>,
): Promise<string> {
	if (items.length === 0) return "";
	if (items.length === 1) return items[0]?.mediaKey ?? "";
	const raw = items.map((item) => item.mediaKey).join("\n");
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(raw),
	);
	const hex = Array.from(new Uint8Array(digest), (b) =>
		b.toString(16).padStart(2, "0"),
	).join("");
	return `v2:${hex.slice(0, 32)}`;
}

/**
 * Hybrid opt-in deploy-skew safety (ADR-003):
 * chỉ gắn key `mediaItems` khi là Speaking và client yêu cầu `?mediaV=2` hoặc có `>= 2` file.
 */
export function shouldSerializeMediaItems(
	skill: string,
	mediaV: string | undefined,
	itemsCount: number,
): boolean {
	return skill === "speaking" && (mediaV === "2" || itemsCount > 1);
}

/**
 * Stream file bài nói Speaking (audio lẫn legacy video) có hỗ trợ HTTP `Range` (`206` / `416`)
 * và giữ nguyên security headers của `mediaObjectResponse`.
 */
export async function serveSpeakingMediaObject(params: {
	store: MediaStore;
	key: string;
	mediaType: string | null;
	mediaName: string | null;
	totalSize: number | null;
	rangeHeader?: string;
	vary?: string;
}): Promise<Response> {
	const { store, key, mediaType, mediaName, totalSize, rangeHeader, vary } =
		params;

	let total = typeof totalSize === "number" && totalSize > 0 ? totalSize : 0;
	const wantsRange =
		typeof rangeHeader === "string" &&
		rangeHeader.trim().startsWith("bytes=") &&
		!rangeHeader.includes(",");

	if (wantsRange && total === 0 && store.head) {
		const head = await store.head(key);
		if (!head) {
			return new Response(JSON.stringify({ error: "media not found" }), {
				status: 404,
				headers: { "Content-Type": "application/json; charset=utf-8" },
			});
		}
		total = head.size;
	}

	let requestedRange: { start: number; end: number } | null = null;
	if (wantsRange && total > 0) {
		requestedRange = parseByteRange(rangeHeader, total);
		if (!requestedRange) {
			const headers: Record<string, string> = {
				"Content-Type": "text/plain; charset=utf-8",
				"Content-Range": `bytes */${total}`,
				"Accept-Ranges": "bytes",
				"X-Content-Type-Options": "nosniff",
				"Cross-Origin-Opener-Policy": "same-origin",
				"Content-Security-Policy": "default-src 'none'; sandbox",
				"Cache-Control": "private, no-store",
			};
			if (vary) {
				headers.Vary = vary;
			}
			return new Response("Range Not Satisfiable", {
				status: 416,
				headers,
			});
		}
	}

	const object = await store.get(
		key,
		requestedRange
			? {
					offset: requestedRange.start,
					length: requestedRange.end - requestedRange.start + 1,
				}
			: undefined,
	);
	if (!object) {
		return new Response(JSON.stringify({ error: "media not found" }), {
			status: 404,
			headers: { "Content-Type": "application/json; charset=utf-8" },
		});
	}

	if (requestedRange && object.range) {
		return mediaObjectResponse(
			object,
			{ mediaType, mediaName },
			{
				acceptRanges: true,
				status: 206,
				contentRange: `bytes ${requestedRange.start}-${requestedRange.end}/${total}`,
				contentLength: object.range.length,
				vary,
			},
		);
	}

	return mediaObjectResponse(
		object,
		{ mediaType, mediaName },
		{
			acceptRanges: true,
			vary,
		},
	);
}
