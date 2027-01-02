/**
 * Fail-closed Content Quality Gate (CQG-01..CQG-05) cho toàn bộ bộ đề tự học
 * trong `packages/db/seed-data/study-packs/` (LMS-FB-23, 25, 27).
 *
 * 5 rule bắt buộc:
 * - CQG-01: Chặn bài multi-type thiếu `groups` hợp lệ (phủ kín & liền mạch mọi câu hỏi).
 * - CQG-02: Chặn hack `"(lựa chọn X/Y)"` trong câu hỏi, option, intro, hoặc group instruction.
 * - CQG-03: Chặn chuỗi rò rỉ đáp án `-->` trong passage, intro, transcript, prompt/stem, option, hoặc instruction.
 * - CQG-04: Kiểm tra `sourceChecksum` (SHA-256) & độ khớp văn bản gốc khi có bản tham chiếu trong `docs/`.
 * - CQG-05: Validate schema JSON (`libraryExerciseCreateSchema`/`UpdateSchema` + `studyPackCreateSchema`) & audio manifest keys.
 */
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import {
	isValidStudyPackAudioKey,
	libraryExerciseCreateSchema,
	libraryExerciseUpdateSchema,
	libraryQuestionGroupSchema,
	studyPackCreateSchema,
} from "@teacher-os/api/contracts";
import { hasShadowingVideo } from "@teacher-os/api/lib/shadowing";
import {
	computeExerciseSourceChecksum,
	DEFAULT_STUDY_PACK_DATA_DIR,
	normalizeContentForChecksum,
} from "./study-packs";

export type ContentQualityRuleCode =
	| "CQG-01"
	| "CQG-02"
	| "CQG-03"
	| "CQG-04"
	| "CQG-05";

export interface ContentQualityViolation {
	rule: ContentQualityRuleCode;
	fileName: string;
	exerciseId: string;
	field?: string;
	message: string;
}

export interface ContentQualityReport {
	ok: boolean;
	dataDir: string;
	packsChecked: number;
	exercisesChecked: number;
	audioManifestsChecked: number;
	referenceDocsChecked: number;
	violations: ContentQualityViolation[];
	countsByRule: Record<ContentQualityRuleCode, number>;
}

export interface RawStudyPackBundle {
	pack: {
		id: string;
		title: string;
		description: string;
		level: string;
		status: "draft" | "ready";
	};
	exercises: Array<Record<string, unknown> & { id: string }>;
	items: Array<{
		id: string;
		packId: string;
		dayIndex: number;
		sourceKind: "library_exercise";
		sourceId: string;
		note: string;
	}>;
}

export interface AudioManifestEntry {
	dayIndex: number;
	exerciseId: string;
	audioKey: string;
	youtubeId?: string;
	sourceUrl?: string;
}

export const MULTI_SELECT_HACK_REGEX = /\(\s*lựa\s+chọn\s+\d+\s*\/\s*\d+\s*\)/i;
export const ANSWER_LEAK_ARROW_REGEX = /-->/;
export const MIN_REFERENCE_OVERLAP_RATIO = 0.85;

export const DEFAULT_REPO_ROOT = resolve(
	dirname(fileURLToPath(import.meta.url)),
	"../../../..",
);

/**
 * Bản tham chiếu sạch trong `docs/` cho các bài IELTS Bridge có nguồn gốc Cambridge/Collection.
 * Dùng cho CQG-04 đối chiếu độ khớp văn bản gốc (passage / transcript) fail-closed.
 */
export const REFERENCE_DOC_BY_EXERCISE_ID: Readonly<Record<string, string>> = {
	"sysex-ielts-bridge-b01":
		"docs/reading-ielts/reading-practice/C11T4-an-introduction-to-film-sound.json",
	"sysex-ielts-bridge-b03":
		"docs/reading-ielts/reading-practice/C11T2-neuroaesthetics.json",
	"sysex-ielts-bridge-b04":
		"docs/listening_ielts/C10T1-S2-joining-the-leisure-club.json",
	"sysex-ielts-bridge-b42":
		"docs/listening_ielts/C10T2-S3-the-early-life-of-thor-heyerdahl.json",
	"sysex-ielts-bridge-b46":
		"docs/listening_ielts/C12T3-S3-stages-in-doing-a-tourism-case-study.json",
	"sysex-ielts-bridge-b56":
		"docs/listening_ielts/C12T2-S3-scandinavian-studies.json",
	"sysex-ielts-bridge-b60":
		"docs/listening_ielts/C11T4-S2-basement-of-museum.json",
};

function tokenizeNormalizedWords(text: string): Set<string> {
	const cleaned = normalizeContentForChecksum(text)
		.toLowerCase()
		.replace(/[^a-z0-9\s]+/g, " ");
	const tokens = cleaned.split(/\s+/).filter((w) => w.length >= 3);
	return new Set(tokens);
}

export function computeWordOverlapRatio(
	candidateText: string,
	referenceText: string,
): number {
	const cand = tokenizeNormalizedWords(candidateText);
	const ref = tokenizeNormalizedWords(referenceText);
	if (ref.size === 0) return 1;
	let overlap = 0;
	for (const token of ref) {
		if (cand.has(token)) overlap++;
	}
	return overlap / ref.size;
}

function extractReferencePrimaryText(
	doc: Record<string, unknown>,
	skill: string,
): string | null {
	if (skill === "reading") {
		const passageObj = doc.passage as
			| { title?: unknown; paragraphs?: unknown[] }
			| undefined;
		if (passageObj && Array.isArray(passageObj.paragraphs)) {
			const parts = passageObj.paragraphs
				.map((p) => String(p ?? "").trim())
				.filter(Boolean);
			if (parts.length > 0) return parts.join(" ");
		}
		return null;
	}
	if (skill === "listening") {
		const transcript = typeof doc.transcript === "string" ? doc.transcript : "";
		return transcript.trim().length > 0 ? transcript : null;
	}
	return null;
}

function emptyRuleCounts(): Record<ContentQualityRuleCode, number> {
	return {
		"CQG-01": 0,
		"CQG-02": 0,
		"CQG-03": 0,
		"CQG-04": 0,
		"CQG-05": 0,
	};
}

export function validateStudyPackBundle(
	bundle: RawStudyPackBundle,
	options: {
		fileName: string;
		audioManifest?: readonly AudioManifestEntry[] | null;
		repoRoot?: string;
		referenceDocsByExerciseId?: Readonly<Record<string, string>>;
	},
): {
	violations: ContentQualityViolation[];
	referenceDocsChecked: number;
} {
	const violations: ContentQualityViolation[] = [];
	let referenceDocsChecked = 0;
	const fileName = options.fileName;
	const repoRoot = options.repoRoot ?? DEFAULT_REPO_ROOT;
	const refMap =
		options.referenceDocsByExerciseId ?? REFERENCE_DOC_BY_EXERCISE_ID;

	const push = (
		rule: ContentQualityRuleCode,
		exerciseId: string,
		message: string,
		field?: string,
	) => {
		violations.push({
			rule,
			fileName,
			exerciseId,
			...(field ? { field } : {}),
			message,
		});
	};

	// CQG-05: Pack-level schema & referential integrity
	if (!bundle || typeof bundle !== "object" || !bundle.pack) {
		push("CQG-05", "<bundle>", "Missing pack object in bundle JSON.");
		return { violations, referenceDocsChecked };
	}

	const packCheck = studyPackCreateSchema.safeParse({
		title: bundle.pack.title,
		description: bundle.pack.description,
		level: bundle.pack.level,
		status: bundle.pack.status,
		items: Array.isArray(bundle.items)
			? bundle.items.map((item) => ({
					dayIndex: item.dayIndex,
					sourceKind: item.sourceKind,
					sourceId: item.sourceId,
					note: item.note,
				}))
			: [],
	});
	if (!packCheck.success) {
		push(
			"CQG-05",
			bundle.pack.id || "<pack>",
			`Pack failed studyPackCreateSchema: ${packCheck.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
			"pack",
		);
	}

	const exercises = Array.isArray(bundle.exercises) ? bundle.exercises : [];
	const items = Array.isArray(bundle.items) ? bundle.items : [];
	const seenExIds = new Set<string>();
	const seenItemIds = new Set<string>();
	const seenDays = new Set<number>();
	const listeningAudioKeyByExId = new Map<string, string>();

	for (const rawEx of exercises) {
		const exId = typeof rawEx.id === "string" ? rawEx.id : "<unknown>";
		if (seenExIds.has(exId)) {
			push("CQG-05", exId, `Duplicate exercise id "${exId}".`, "id");
		}
		seenExIds.add(exId);

		const skill = typeof rawEx.skill === "string" ? rawEx.skill : "";
		const topType = typeof rawEx.type === "string" ? rawEx.type : "";
		const intro = typeof rawEx.intro === "string" ? rawEx.intro : "";
		const passage = typeof rawEx.passage === "string" ? rawEx.passage : "";
		const transcript =
			typeof rawEx.transcript === "string" ? rawEx.transcript : "";
		const audioUrl = typeof rawEx.audioUrl === "string" ? rawEx.audioUrl : "";
		const audioKey = typeof rawEx.audioKey === "string" ? rawEx.audioKey : "";
		const questions = Array.isArray(rawEx.questions)
			? (rawEx.questions as Array<Record<string, unknown>>)
			: [];
		const groupsRaw = Array.isArray(rawEx.groups) ? rawEx.groups : [];

		// --- CQG-01: Multi-type exercise MUST have valid contiguous groups covering every question ---
		const effectiveTypes = new Set<string>();
		for (const q of questions) {
			const qt =
				typeof q.type === "string" && q.type.trim().length > 0
					? q.type.trim()
					: topType;
			if (qt) effectiveTypes.add(qt);
		}
		const isMultiType = effectiveTypes.size > 1;
		if (isMultiType && groupsRaw.length < 2) {
			push(
				"CQG-01",
				exId,
				`Multi-type exercise (${[...effectiveTypes].join(", ")}) must define >= 2 valid IELTS groups (found ${groupsRaw.length}).`,
				"groups",
			);
		}
		if (groupsRaw.length > 0) {
			const parsedGroups = libraryQuestionGroupSchema
				.array()
				.safeParse(groupsRaw);
			if (!parsedGroups.success) {
				push(
					"CQG-01",
					exId,
					`Invalid groups schema: ${parsedGroups.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
					"groups",
				);
			} else {
				const groups = parsedGroups.data;
				if (groups[0] && groups[0].startIndex !== 0) {
					push(
						"CQG-01",
						exId,
						`First group must start at index 0 (got ${groups[0].startIndex}).`,
						"groups.0.startIndex",
					);
				}
				let totalCount = 0;
				const seenGroupIds = new Set<string>();
				for (const [gi, g] of groups.entries()) {
					if (gi > 0) {
						const prev = groups[gi - 1];
						if (prev && g.startIndex !== prev.startIndex + prev.count) {
							push(
								"CQG-01",
								exId,
								`Group "${g.id}" is not contiguous (expected startIndex=${prev.startIndex + prev.count}, got ${g.startIndex}).`,
								`groups.${gi}.startIndex`,
							);
						}
					}
					if (seenGroupIds.has(g.id)) {
						push(
							"CQG-01",
							exId,
							`Duplicate group id "${g.id}".`,
							`groups.${gi}.id`,
						);
					}
					seenGroupIds.add(g.id);
					totalCount += g.count;
					for (let qi = g.startIndex; qi < g.startIndex + g.count; qi++) {
						const q = questions[qi];
						if (!q) continue;
						const qt =
							typeof q.type === "string" && q.type.trim().length > 0
								? q.type.trim()
								: g.type;
						if (qt !== g.type) {
							push(
								"CQG-01",
								exId,
								`Question #${qi + 1} type "${qt}" does not match group "${g.id}" type "${g.type}".`,
								`questions.${qi}.type`,
							);
						}
					}
				}
				if (totalCount !== questions.length) {
					push(
						"CQG-01",
						exId,
						`Group counts sum (${totalCount}) does not match questions length (${questions.length}).`,
						"groups",
					);
				}
			}
		}

		// --- CQG-02: Block "(lựa chọn X/Y)" hack pattern anywhere in stems/options/intro/instructions ---
		if (MULTI_SELECT_HACK_REGEX.test(intro)) {
			push(
				"CQG-02",
				exId,
				`Multi-select hack pattern "(lựa chọn X/Y)" detected in intro.`,
				"intro",
			);
		}
		for (const [gi, g] of groupsRaw.entries()) {
			const gObj = g as Record<string, unknown>;
			if (
				typeof gObj.instruction === "string" &&
				MULTI_SELECT_HACK_REGEX.test(gObj.instruction)
			) {
				push(
					"CQG-02",
					exId,
					`Multi-select hack pattern "(lựa chọn X/Y)" detected in groups[${gi}].instruction.`,
					`groups.${gi}.instruction`,
				);
			}
		}
		for (const [qi, q] of questions.entries()) {
			const stem = typeof q.stem === "string" ? q.stem : "";
			if (MULTI_SELECT_HACK_REGEX.test(stem)) {
				push(
					"CQG-02",
					exId,
					`Multi-select hack pattern "(lựa chọn X/Y)" detected in questions[${qi}].stem: "${stem.slice(0, 80)}".`,
					`questions.${qi}.stem`,
				);
			}
			const opts = Array.isArray(q.opts) ? q.opts : [];
			for (const [oi, opt] of opts.entries()) {
				if (typeof opt === "string" && MULTI_SELECT_HACK_REGEX.test(opt)) {
					push(
						"CQG-02",
						exId,
						`Multi-select hack pattern "(lựa chọn X/Y)" detected in questions[${qi}].opts[${oi}].`,
						`questions.${qi}.opts.${oi}`,
					);
				}
			}
		}

		// --- CQG-03: Block answer-leak arrow chain "-->" in passage/intro/transcript/prompt/stem/options/instructions ---
		if (ANSWER_LEAK_ARROW_REGEX.test(passage)) {
			push(
				"CQG-03",
				exId,
				`Answer leak marker "-->" detected in passage.`,
				"passage",
			);
		}
		if (ANSWER_LEAK_ARROW_REGEX.test(intro)) {
			push(
				"CQG-03",
				exId,
				`Answer leak marker "-->" detected in intro.`,
				"intro",
			);
		}
		if (ANSWER_LEAK_ARROW_REGEX.test(transcript)) {
			push(
				"CQG-03",
				exId,
				`Answer leak marker "-->" detected in transcript.`,
				"transcript",
			);
		}
		for (const [gi, g] of groupsRaw.entries()) {
			const gObj = g as Record<string, unknown>;
			if (
				typeof gObj.instruction === "string" &&
				ANSWER_LEAK_ARROW_REGEX.test(gObj.instruction)
			) {
				push(
					"CQG-03",
					exId,
					`Answer leak marker "-->" detected in groups[${gi}].instruction.`,
					`groups.${gi}.instruction`,
				);
			}
		}
		for (const [qi, q] of questions.entries()) {
			const stem = typeof q.stem === "string" ? q.stem : "";
			if (ANSWER_LEAK_ARROW_REGEX.test(stem)) {
				push(
					"CQG-03",
					exId,
					`Answer leak marker "-->" detected in questions[${qi}].stem.`,
					`questions.${qi}.stem`,
				);
			}
			const opts = Array.isArray(q.opts) ? q.opts : [];
			for (const [oi, opt] of opts.entries()) {
				if (typeof opt === "string" && ANSWER_LEAK_ARROW_REGEX.test(opt)) {
					push(
						"CQG-03",
						exId,
						`Answer leak marker "-->" detected in questions[${qi}].opts[${oi}].`,
						`questions.${qi}.opts.${oi}`,
					);
				}
			}
		}

		// --- CQG-04: Verify sourceChecksum integrity & reference text parity ---
		const sourceChecksum =
			typeof rawEx.sourceChecksum === "string"
				? rawEx.sourceChecksum.trim()
				: "";
		const contentVersion =
			typeof rawEx.contentVersion === "number" ? rawEx.contentVersion : 1;
		const requiresChecksum =
			exId.startsWith("sysex-ielts-bridge-") || contentVersion >= 2;
		if (requiresChecksum && !sourceChecksum) {
			push(
				"CQG-04",
				exId,
				`Exercise "${exId}" (v${contentVersion}) is missing required sourceChecksum.`,
				"sourceChecksum",
			);
		} else if (sourceChecksum) {
			const expectedChecksum = computeExerciseSourceChecksum({
				skill,
				passage,
				transcript,
				questions: questions.map((q) => ({
					stem: typeof q.stem === "string" ? q.stem : "",
					answer: typeof q.answer === "string" ? q.answer : "",
				})),
			});
			if (sourceChecksum !== expectedChecksum) {
				push(
					"CQG-04",
					exId,
					`sourceChecksum mismatch (stored=${sourceChecksum.slice(0, 20)}..., computed=${expectedChecksum.slice(0, 20)}...).`,
					"sourceChecksum",
				);
			}
		}

		const refRelPath = refMap[exId];
		if (refRelPath) {
			const refFullPath = resolve(repoRoot, refRelPath);
			if (existsSync(refFullPath)) {
				referenceDocsChecked++;
				const refDoc = JSON.parse(readFileSync(refFullPath, "utf8")) as Record<
					string,
					unknown
				>;
				const refPrimary = extractReferencePrimaryText(refDoc, skill);
				if (refPrimary) {
					const candidatePrimary = skill === "reading" ? passage : transcript;
					const ratio = computeWordOverlapRatio(candidatePrimary, refPrimary);
					if (ratio < MIN_REFERENCE_OVERLAP_RATIO) {
						push(
							"CQG-04",
							exId,
							`Primary ${skill} text overlap with reference "${refRelPath}" is ${(ratio * 100).toFixed(1)}% (< ${(MIN_REFERENCE_OVERLAP_RATIO * 100).toFixed(0)}%).`,
							skill === "reading" ? "passage" : "transcript",
						);
					}
				}
			}
		}

		// --- CQG-05: Strict Zod schema validation + R2 audioKey format ---
		const { id: _id, audioKey: _ak, ...restPayload } = rawEx;
		const createCandidate = {
			...restPayload,
			...(skill === "listening" && !audioUrl && audioKey
				? { audioUrl: "https://listenaminute.com/a/placeholder.mp3" }
				: {}),
		};
		const createParsed = libraryExerciseCreateSchema.safeParse(createCandidate);
		if (!createParsed.success) {
			push(
				"CQG-05",
				exId,
				`Failed libraryExerciseCreateSchema: ${createParsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
				"schema",
			);
		}
		const updateParsed = libraryExerciseUpdateSchema.safeParse(restPayload);
		if (!updateParsed.success) {
			push(
				"CQG-05",
				exId,
				`Failed libraryExerciseUpdateSchema: ${updateParsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`).join("; ")}`,
				"schema",
			);
		}
		if (skill === "listening") {
			if (
				!audioUrl &&
				!audioKey &&
				!(updateParsed.success && hasShadowingVideo(updateParsed.data))
			) {
				push(
					"CQG-05",
					exId,
					"Listening exercise requires audioUrl, R2 audioKey or a video with marks.",
					"audioKey",
				);
			}
			if (audioKey) {
				if (!isValidStudyPackAudioKey(audioKey)) {
					push(
						"CQG-05",
						exId,
						`Invalid R2 audioKey format: "${audioKey}".`,
						"audioKey",
					);
				} else {
					listeningAudioKeyByExId.set(exId, audioKey);
				}
			}
		} else if (audioKey) {
			push(
				"CQG-05",
				exId,
				`Non-listening exercise must not specify audioKey ("${audioKey}").`,
				"audioKey",
			);
		}
	}

	// CQG-05: Item references & unique days
	for (const item of items) {
		if (seenItemIds.has(item.id)) {
			push("CQG-05", item.id, `Duplicate item id "${item.id}".`, "items");
		}
		seenItemIds.add(item.id);
		if (item.packId !== bundle.pack.id) {
			push(
				"CQG-05",
				item.id,
				`Item packId "${item.packId}" does not match bundle pack.id "${bundle.pack.id}".`,
				"items",
			);
		}
		if (!seenExIds.has(item.sourceId)) {
			push(
				"CQG-05",
				item.id,
				`Item references unknown exercise "${item.sourceId}".`,
				"items",
			);
		}
		if (seenDays.has(item.dayIndex)) {
			push(
				"CQG-05",
				item.id,
				`Duplicate dayIndex ${item.dayIndex} in pack "${bundle.pack.id}".`,
				"items",
			);
		}
		seenDays.add(item.dayIndex);
	}

	// CQG-05: Audio manifest parity check when manifest exists or R2 keys are used
	if (options.audioManifest !== undefined && options.audioManifest !== null) {
		const manifestByExId = new Map<string, string>();
		for (const entry of options.audioManifest) {
			if (!entry.exerciseId || !entry.audioKey) {
				push(
					"CQG-05",
					entry.exerciseId || "<manifest>",
					"Audio manifest entry missing exerciseId or audioKey.",
					"audioManifest",
				);
				continue;
			}
			if (!isValidStudyPackAudioKey(entry.audioKey)) {
				push(
					"CQG-05",
					entry.exerciseId,
					`Invalid audioKey in manifest: "${entry.audioKey}".`,
					"audioManifest",
				);
			}
			manifestByExId.set(entry.exerciseId, entry.audioKey);
		}
		for (const [exId, key] of listeningAudioKeyByExId.entries()) {
			const manifestKey = manifestByExId.get(exId);
			if (!manifestKey) {
				push(
					"CQG-05",
					exId,
					`Listening exercise R2 audioKey "${key}" is missing from audio manifest.`,
					"audioManifest",
				);
			} else if (manifestKey !== key) {
				push(
					"CQG-05",
					exId,
					`Audio manifest key mismatch: seed="${key}", manifest="${manifestKey}".`,
					"audioManifest",
				);
			}
		}
		for (const [exId, manifestKey] of manifestByExId.entries()) {
			if (!listeningAudioKeyByExId.has(exId)) {
				push(
					"CQG-05",
					exId,
					`Audio manifest entry "${exId}" (${manifestKey}) has no matching listening exercise in bundle.`,
					"audioManifest",
				);
			}
		}
	} else if (listeningAudioKeyByExId.size > 0) {
		push(
			"CQG-05",
			bundle.pack.id,
			`Bundle uses ${listeningAudioKeyByExId.size} R2 audioKey(s) but is missing companion *.audio-manifest.json.`,
			"audioManifest",
		);
	}

	return { violations, referenceDocsChecked };
}

export function validateStudyPackDirectory(options?: {
	dataDir?: string;
	repoRoot?: string;
	referenceDocsByExerciseId?: Readonly<Record<string, string>>;
}): ContentQualityReport {
	const dataDir = options?.dataDir ?? DEFAULT_STUDY_PACK_DATA_DIR;
	const fileNames = readdirSync(dataDir)
		.filter(
			(name) => name.endsWith(".json") && !name.endsWith("-manifest.json"),
		)
		.sort((a, b) => a.localeCompare(b));

	const allViolations: ContentQualityViolation[] = [];
	const countsByRule = emptyRuleCounts();
	let packsChecked = 0;
	let exercisesChecked = 0;
	let audioManifestsChecked = 0;
	let referenceDocsChecked = 0;

	if (fileNames.length === 0) {
		allViolations.push({
			rule: "CQG-05",
			fileName: dataDir,
			exerciseId: "<dir>",
			message: `No study-pack JSON files found in ${dataDir}.`,
		});
	}

	for (const fileName of fileNames) {
		const fullPath = join(dataDir, fileName);
		let bundle: RawStudyPackBundle;
		try {
			bundle = JSON.parse(readFileSync(fullPath, "utf8")) as RawStudyPackBundle;
		} catch (err) {
			allViolations.push({
				rule: "CQG-05",
				fileName,
				exerciseId: "<json>",
				message: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}`,
			});
			continue;
		}

		packsChecked++;
		exercisesChecked += Array.isArray(bundle.exercises)
			? bundle.exercises.length
			: 0;

		const manifestFileName = fileName.replace(
			/\.json$/,
			".audio-manifest.json",
		);
		const manifestPath = join(dataDir, manifestFileName);
		let audioManifest: AudioManifestEntry[] | null = null;
		if (existsSync(manifestPath)) {
			audioManifestsChecked++;
			try {
				audioManifest = JSON.parse(
					readFileSync(manifestPath, "utf8"),
				) as AudioManifestEntry[];
			} catch (err) {
				allViolations.push({
					rule: "CQG-05",
					fileName: manifestFileName,
					exerciseId: "<manifest>",
					message: `Invalid audio manifest JSON: ${err instanceof Error ? err.message : String(err)}`,
				});
			}
		}

		const res = validateStudyPackBundle(bundle, {
			fileName,
			audioManifest,
			repoRoot: options?.repoRoot,
			referenceDocsByExerciseId: options?.referenceDocsByExerciseId,
		});
		referenceDocsChecked += res.referenceDocsChecked;
		allViolations.push(...res.violations);
	}

	for (const v of allViolations) {
		countsByRule[v.rule] = (countsByRule[v.rule] ?? 0) + 1;
	}

	return {
		ok: allViolations.length === 0,
		dataDir,
		packsChecked,
		exercisesChecked,
		audioManifestsChecked,
		referenceDocsChecked,
		violations: allViolations,
		countsByRule,
	};
}

export function formatContentQualityReport(
	report: ContentQualityReport,
): string {
	const lines = [
		`=== Study Pack Content Quality Gate (${report.ok ? "PASS" : "FAIL"}) ===`,
		`Directory: ${report.dataDir}`,
		`Checked: packs=${report.packsChecked}, exercises=${report.exercisesChecked}, audioManifests=${report.audioManifestsChecked}, referenceDocs=${report.referenceDocsChecked}`,
		`Violations: total=${report.violations.length} (CQG-01=${report.countsByRule["CQG-01"]}, CQG-02=${report.countsByRule["CQG-02"]}, CQG-03=${report.countsByRule["CQG-03"]}, CQG-04=${report.countsByRule["CQG-04"]}, CQG-05=${report.countsByRule["CQG-05"]})`,
	];

	for (const v of report.violations.slice(0, 50)) {
		const fieldSuffix = v.field ? ` [${v.field}]` : "";
		lines.push(
			`  - [${v.rule}] ${v.fileName} :: ${v.exerciseId}${fieldSuffix}: ${v.message}`,
		);
	}
	if (report.violations.length > 50) {
		lines.push(`  ... and ${report.violations.length - 50} more violation(s).`);
	}

	return lines.join("\n");
}
