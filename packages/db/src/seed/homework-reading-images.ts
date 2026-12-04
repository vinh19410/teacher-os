import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { z } from "zod";
import {
	createD1StudyPackPromoteRunner,
	createLibsqlStudyPackPromoteRunner,
	resolveStudyPackD1Database,
	type StudyPackPromoteSqlRunner,
} from "./promote-study-packs";
import {
	headR2Object,
	putR2ObjectBytes,
	resolveR2BucketName,
} from "./r2-audio";
import { sqlQuoteString } from "./study-packs";

export const HOMEWORK_IMAGE_FILENAME_REGEX = /^hw-[a-z0-9-]+\.webp$/;
export const HOMEWORK_IMAGE_MAX_BYTES = 92_160;
export const HOMEWORK_IMAGE_WIDTH = 960;
export const HOMEWORK_IMAGE_HEIGHT = 540;
export const HOMEWORK_IMAGE_R2_PREFIX = "library-images/";

export const HOMEWORK_READING_MISSING_IMAGE_SQL = `
SELECT id, org_id, title, source, note, passage, image_url
FROM assignment_prompt
WHERE skill = 'reading'
	AND type <> 'diagram'
	AND TRIM(image_url) = ''
	AND (library_ref IS NULL OR library_ref NOT LIKE 'library_exercise:sysex-%')
ORDER BY created_at ASC, id ASC;
`.trim();

export {
	createD1StudyPackPromoteRunner,
	createLibsqlStudyPackPromoteRunner,
	headR2Object,
	putR2ObjectBytes,
	resolveR2BucketName,
	resolveStudyPackD1Database,
};

export const homeworkImageManifestEntrySchema = z.object({
	promptId: z.string().min(1),
	filename: z.string().regex(HOMEWORK_IMAGE_FILENAME_REGEX),
	localPath: z.string().min(1),
	tier: z.enum(["source", "open-internet", "ai-generated"]).optional(),
	sourceUrl: z.string().optional(),
	license: z.string().optional(),
});

export type HomeworkImageManifestEntry = z.infer<
	typeof homeworkImageManifestEntrySchema
>;

export interface HomeworkReadingAuditRow {
	id: string;
	orgId?: string;
	title: string;
	source: string;
	note: string;
	passage?: string;
}

export interface HomeworkReadingBackfillItem {
	promptId: string;
	orgId: string;
	title: string;
	previousImageUrl: string;
	nextImageUrl: string;
	filename: string;
	r2Key: string;
	localPath: string;
	bytes: Uint8Array;
	needsR2Upload: boolean;
}

export interface HomeworkReadingBackfillPlan {
	stage: "staging" | "prod";
	items: HomeworkReadingBackfillItem[];
	skipped: Array<{
		promptId: string;
		reason: string;
	}>;
}

function hasFourCc(bytes: Uint8Array, offset: number, fourCc: string): boolean {
	return (
		bytes[offset] === fourCc.charCodeAt(0) &&
		bytes[offset + 1] === fourCc.charCodeAt(1) &&
		bytes[offset + 2] === fourCc.charCodeAt(2) &&
		bytes[offset + 3] === fourCc.charCodeAt(3)
	);
}

/**
 * Đọc kích thước (width, height) từ header RIFF/WEBP (`VP8 `, `VP8L`, `VP8X`)
 * để xác thực tệp WebP hợp lệ và đúng kích thước 960×540 mà không cần binary ngoài.
 */
export function parseWebpDimensions(bytes: Uint8Array): {
	width: number;
	height: number;
} {
	if (
		bytes.byteLength < 30 ||
		!hasFourCc(bytes, 0, "RIFF") ||
		!hasFourCc(bytes, 8, "WEBP")
	) {
		throw new Error("File is not a valid RIFF/WEBP image.");
	}
	if (hasFourCc(bytes, 12, "VP8X")) {
		const b = bytes;
		const width =
			1 + ((b[24] ?? 0) | ((b[25] ?? 0) << 8) | ((b[26] ?? 0) << 16));
		const height =
			1 + ((b[27] ?? 0) | ((b[28] ?? 0) << 8) | ((b[29] ?? 0) << 16));
		return { width, height };
	}
	if (hasFourCc(bytes, 12, "VP8 ")) {
		if (bytes[23] !== 0x9d || bytes[24] !== 0x01 || bytes[25] !== 0x2a) {
			throw new Error("Invalid VP8 keyframe start code.");
		}
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const width = view.getUint16(26, true) & 0x3fff;
		const height = view.getUint16(28, true) & 0x3fff;
		return { width, height };
	}
	if (hasFourCc(bytes, 12, "VP8L")) {
		if (bytes[20] !== 0x2f) {
			throw new Error("Invalid VP8L signature byte.");
		}
		const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
		const bits = view.getUint32(21, true);
		const width = (bits & 0x3fff) + 1;
		const height = ((bits >> 14) & 0x3fff) + 1;
		return { width, height };
	}
	throw new Error("Unsupported WEBP chunk type.");
}

export function loadHomeworkImageManifest(
	manifestPath: string,
): HomeworkImageManifestEntry[] {
	const raw = JSON.parse(readFileSync(manifestPath, "utf8")) as unknown;
	const entries = z.array(homeworkImageManifestEntrySchema).parse(raw);
	const seenPromptIds = new Set<string>();
	for (const entry of entries) {
		if (seenPromptIds.has(entry.promptId)) {
			throw new Error(`Duplicate promptId "${entry.promptId}" in manifest.`);
		}
		seenPromptIds.add(entry.promptId);
	}
	return entries;
}

export async function auditHomeworkReadingImages(
	runner: StudyPackPromoteSqlRunner,
	options: { publicLogs?: boolean } = {},
): Promise<HomeworkReadingAuditRow[]> {
	const rows = await runner.queryRows(HOMEWORK_READING_MISSING_IMAGE_SQL);
	return rows.map((row) => {
		const base: HomeworkReadingAuditRow = {
			id: String(row.id),
			title: String(row.title ?? ""),
			source: String(row.source ?? ""),
			note: String(row.note ?? ""),
		};
		if (!options.publicLogs) {
			base.orgId = String(row.org_id ?? "");
			base.passage = String(row.passage ?? "");
		}
		return base;
	});
}

export async function buildHomeworkReadingBackfillPlan(options: {
	stage: "staging" | "prod";
	runner: StudyPackPromoteSqlRunner;
	manifest: HomeworkImageManifestEntry[];
	manifestDir?: string;
	checkR2Object: (objectKey: string) => Promise<{ exists: boolean }>;
}): Promise<HomeworkReadingBackfillPlan> {
	const baseDir = options.manifestDir ?? process.cwd();
	const missingRows = await options.runner.queryRows(
		HOMEWORK_READING_MISSING_IMAGE_SQL,
	);
	const eligibleById = new Map<
		string,
		{ id: string; orgId: string; title: string; imageUrl: string }
	>();
	for (const row of missingRows) {
		eligibleById.set(String(row.id), {
			id: String(row.id),
			orgId: String(row.org_id ?? ""),
			title: String(row.title ?? ""),
			imageUrl: String(row.image_url ?? ""),
		});
	}

	const items: HomeworkReadingBackfillItem[] = [];
	const skipped: Array<{ promptId: string; reason: string }> = [];

	for (const entry of options.manifest) {
		const resolvedPath = resolve(baseDir, entry.localPath);
		if (!existsSync(resolvedPath)) {
			throw new Error(
				`Missing local WebP image for prompt "${entry.promptId}": ${resolvedPath}`,
			);
		}
		const bytes = new Uint8Array(readFileSync(resolvedPath));
		if (bytes.byteLength === 0 || bytes.byteLength > HOMEWORK_IMAGE_MAX_BYTES) {
			throw new Error(
				`WebP image "${resolvedPath}" size ${bytes.byteLength} bytes must be 1..${HOMEWORK_IMAGE_MAX_BYTES}.`,
			);
		}
		const dims = parseWebpDimensions(bytes);
		if (
			dims.width !== HOMEWORK_IMAGE_WIDTH ||
			dims.height !== HOMEWORK_IMAGE_HEIGHT
		) {
			throw new Error(
				`WebP image "${resolvedPath}" dimensions ${dims.width}x${dims.height} must be ${HOMEWORK_IMAGE_WIDTH}x${HOMEWORK_IMAGE_HEIGHT}.`,
			);
		}

		const dbRow = eligibleById.get(entry.promptId);
		if (!dbRow) {
			skipped.push({
				promptId: entry.promptId,
				reason:
					"not missing reading illustration (missing, non-reading, diagram, system study-pack, or already has image_url)",
			});
			continue;
		}

		const r2Key = `${HOMEWORK_IMAGE_R2_PREFIX}${entry.filename}`;
		const r2Status = await options.checkR2Object(r2Key);
		items.push({
			promptId: dbRow.id,
			orgId: dbRow.orgId,
			title: dbRow.title,
			previousImageUrl: dbRow.imageUrl,
			nextImageUrl: `/public/library-images/${entry.filename}`,
			filename: entry.filename,
			r2Key,
			localPath: resolvedPath,
			bytes,
			needsR2Upload: !r2Status.exists,
		});
	}

	return {
		stage: options.stage,
		items,
		skipped,
	};
}

export function formatHomeworkPreimageBackup(
	plan: HomeworkReadingBackfillPlan,
): string {
	const payload = {
		stage: plan.stage,
		capturedAt: new Date().toISOString(),
		prompts: plan.items.map((item) => ({
			id: item.promptId,
			orgId: item.orgId,
			title: item.title,
			previousImageUrl: item.previousImageUrl,
			nextImageUrl: item.nextImageUrl,
			r2Key: item.r2Key,
		})),
	};
	return `${JSON.stringify(payload, null, 2)}\n`;
}

export function formatHomeworkRollbackSql(
	plan: HomeworkReadingBackfillPlan,
): string {
	if (plan.items.length === 0) {
		return "-- No assignment_prompt rows modified.\n";
	}
	return `${plan.items
		.map(
			(item) =>
				`UPDATE assignment_prompt SET image_url = ${sqlQuoteString(item.previousImageUrl)} WHERE id = ${sqlQuoteString(item.promptId)} AND image_url = ${sqlQuoteString(item.nextImageUrl)};`,
		)
		.join("\n")}\n`;
}

export async function applyHomeworkReadingBackfillPlan(options: {
	plan: HomeworkReadingBackfillPlan;
	runner: StudyPackPromoteSqlRunner;
	backupDir: string;
	uploadR2Object: (objectKey: string, bytes: Uint8Array) => Promise<void>;
	timestamp?: string;
}): Promise<{
	preimagePath: string;
	rollbackSqlPath: string;
	uploadedR2Count: number;
	updatedPromptCount: number;
}> {
	const stamp = (
		options.timestamp ?? new Date().toISOString().replace(/[:.]/g, "-")
	).replace(/[^a-zA-Z0-9_-]/g, "-");
	mkdirSync(options.backupDir, { recursive: true });
	const preimagePath = resolve(
		options.backupDir,
		`homework-reading-${options.plan.stage}-${stamp}.preimage.json`,
	);
	const rollbackSqlPath = resolve(
		options.backupDir,
		`homework-reading-${options.plan.stage}-${stamp}.rollback.sql`,
	);
	mkdirSync(dirname(preimagePath), { recursive: true });
	writeFileSync(
		preimagePath,
		formatHomeworkPreimageBackup(options.plan),
		"utf8",
	);
	writeFileSync(
		rollbackSqlPath,
		formatHomeworkRollbackSql(options.plan),
		"utf8",
	);

	let uploadedR2Count = 0;
	for (const item of options.plan.items) {
		if (!item.needsR2Upload) continue;
		await options.uploadR2Object(item.r2Key, item.bytes);
		uploadedR2Count++;
	}

	const statements = options.plan.items.map((item) => ({
		sql: `UPDATE assignment_prompt SET image_url = ? WHERE id = ? AND skill = 'reading' AND type <> 'diagram' AND TRIM(image_url) = ''`,
		args: [item.nextImageUrl, item.promptId],
	}));
	if (statements.length > 0) {
		await options.runner.run(statements);
	}

	let updatedPromptCount = 0;
	if (options.plan.items.length > 0) {
		const chunkSize = 80;
		const byId = new Map<string, string>();
		for (let i = 0; i < options.plan.items.length; i += chunkSize) {
			const chunk = options.plan.items.slice(i, i + chunkSize);
			const placeholders = chunk.map(() => "?").join(", ");
			const verifiedRows = await options.runner.queryRows(
				`SELECT id, image_url FROM assignment_prompt WHERE id IN (${placeholders})`,
				chunk.map((item) => item.promptId),
			);
			for (const row of verifiedRows) {
				byId.set(String(row.id), String(row.image_url ?? ""));
			}
		}
		for (const item of options.plan.items) {
			if (byId.get(item.promptId) === item.nextImageUrl) {
				updatedPromptCount++;
			} else {
				throw new Error(
					`Post-update verification failed for prompt "${item.promptId}".`,
				);
			}
		}
	}

	return {
		preimagePath,
		rollbackSqlPath,
		uploadedR2Count,
		updatedPromptCount,
	};
}
