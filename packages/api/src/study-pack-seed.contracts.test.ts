import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, expect, test } from "vitest";
import {
	isAllowedStudyPackAudioUrl,
	isValidStudyPackAudioKey,
	libraryExerciseCreateSchema,
	libraryExerciseUpdateSchema,
	studyPackCreateSchema,
} from "./contracts";

interface RawBundle {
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

const EXPECTED_SHADOWING_EXERCISE_IDS = new Set([
	"sysex-first-step-gt2-b02",
	"sysex-first-step-gt2-b04",
	"sysex-first-step-gt2-b06",
	"sysex-first-step-gt2-b09",
	"sysex-first-step-gt2-b20",
	"sysex-first-step-gt2-b22",
	"sysex-first-step-gt2-b24",
	"sysex-first-step-gt2-b26",
	"sysex-first-step-gt2-b28",
	"sysex-first-step-gt2-b39",
	"sysex-first-step-gt2-b41",
	"sysex-first-step-gt2-b43",
	"sysex-first-step-gt2-b46",
]);

function loadBundle(fileName: string): RawBundle {
	const jsonPath = resolve(
		import.meta.dirname,
		`../../db/seed-data/study-packs/${fileName}`,
	);
	return JSON.parse(readFileSync(jsonPath, "utf8")) as RawBundle;
}

describe("study-packs seed contracts (#702, #814)", () => {
	test("validates foun-gt1-discipline.json pack and all 69 library exercises", () => {
		const bundle = loadBundle("foun-gt1-discipline.json");

		expect(bundle.pack.id).toBe("syspack-foun-gt1-discipline");
		expect(bundle.pack.level).toBe("IELTS Foundation");
		expect(bundle.pack.status).toBe("ready");
		expect(bundle.exercises).toHaveLength(69);
		expect(bundle.items).toHaveLength(69);

		const packPayload = {
			title: bundle.pack.title,
			description: bundle.pack.description,
			level: bundle.pack.level,
			status: bundle.pack.status,
			items: bundle.items.map((item) => ({
				dayIndex: item.dayIndex,
				sourceKind: item.sourceKind,
				sourceId: item.sourceId,
				note: item.note,
			})),
		};
		const parsedPack = studyPackCreateSchema.safeParse(packPayload);
		expect(parsedPack.success).toBe(true);

		const seenStems = new Set<string>();
		let listeningCount = 0;

		for (const rawExercise of bundle.exercises) {
			const { id, ...createPayload } = rawExercise;
			expect(id).toMatch(/^sysex-foun-gt1-b\d{2}$/);
			const parsedEx = libraryExerciseCreateSchema.safeParse(createPayload);
			if (!parsedEx.success) {
				throw new Error(
					`Exercise ${id} failed libraryExerciseCreateSchema: ${JSON.stringify(parsedEx.error.issues)}`,
				);
			}
			expect(parsedEx.data.level).toBe("IELTS Foundation");
			expect(parsedEx.data.status).toBe("ready");

			if (parsedEx.data.skill === "listening") {
				listeningCount++;
				expect(isAllowedStudyPackAudioUrl(parsedEx.data.audioUrl)).toBe(true);
				expect(parsedEx.data.transcript.trim().length).toBeGreaterThan(20);
			} else {
				expect(parsedEx.data.audioUrl).toBe("");
			}

			for (const q of parsedEx.data.questions) {
				const normalizedStem = q.stem.trim().replace(/\s+/g, " ").toLowerCase();
				expect(seenStems.has(normalizedStem)).toBe(false);
				seenStems.add(normalizedStem);
			}
		}

		expect(listeningCount).toBe(28);
	});

	test("all 16 foun-gt1 grammar exercises use semantic rich HTML and formatted targets avoid nesting <strong> and <code>", () => {
		const bundle = loadBundle("foun-gt1-discipline.json");
		const grammarExercises = bundle.exercises.filter(
			(ex) => ex.skill === "grammar",
		);
		expect(grammarExercises).toHaveLength(16);

		// Legacy sysex-foun-gt1-b44 already embeds <code> inside <strong> and is
		// kept unchanged to preserve DB seed parity; newly formatted guides must
		// keep them unnested because Tiptap Code mark declares excludes: "_".
		const formattedTargetIds = new Set([
			"sysex-foun-gt1-b13",
			"sysex-foun-gt1-b16",
			"sysex-foun-gt1-b19",
			"sysex-foun-gt1-b23",
			"sysex-foun-gt1-b47",
			"sysex-foun-gt1-b50",
			"sysex-foun-gt1-b53",
			"sysex-foun-gt1-b54",
		]);
		const hasNestedStrongAndCode = (html: string): boolean => {
			let strongDepth = 0;
			let codeDepth = 0;
			for (const match of html.matchAll(/<(\/?)(strong|code)\b[^>]*>/gi)) {
				const isClose = match[1] === "/";
				const tag = (match[2] ?? "").toLowerCase();
				if (tag === "strong") {
					if (!isClose) {
						if (codeDepth > 0) return true;
						strongDepth += 1;
					} else if (strongDepth > 0) {
						strongDepth -= 1;
					}
				} else if (tag === "code") {
					if (!isClose) {
						if (strongDepth > 0) return true;
						codeDepth += 1;
					} else if (codeDepth > 0) {
						codeDepth -= 1;
					}
				}
			}
			return false;
		};

		for (const ex of grammarExercises) {
			const passage = String(ex.passage ?? "");
			expect(passage, `${ex.id} missing <h3>`).toMatch(/<h3>[\s\S]+<\/h3>/);
			expect(passage, `${ex.id} missing <strong>`).toMatch(
				/<strong>[\s\S]+<\/strong>/,
			);
			expect(passage, `${ex.id} missing <ul> or <ol>`).toMatch(
				/<(?:ul|ol)>[\s\S]*<li>[\s\S]+<\/li>[\s\S]*<\/(?:ul|ol)>/,
			);
			if (formattedTargetIds.has(ex.id)) {
				expect(
					hasNestedStrongAndCode(passage),
					`${ex.id} must not nest <strong> and <code> (Tiptap Code excludes "_")`,
				).toBe(false);
			}
		}
	});

	test("validates first-step-gt2.json pack, 73 exercises (48 reading + 25 listening), 14 unique R2 audioKeys, and audio manifest (#1075)", () => {
		const bundle = loadBundle("first-step-gt2.json");
		const manifestPath = resolve(
			import.meta.dirname,
			"../../db/seed-data/study-packs/first-step-gt2.audio-manifest.json",
		);
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Array<{
			dayIndex: number;
			exerciseId: string;
			audioKey: string;
			youtubeId: string;
			sourceUrl: string;
		}>;

		expect(bundle.pack.id).toBe("syspack-first-step-gt2");
		expect(bundle.pack.level).toBe("IELTS First Step");
		expect(bundle.pack.status).toBe("ready");
		expect(bundle.exercises).toHaveLength(73);
		expect(bundle.items).toHaveLength(73);

		const parsedPack = studyPackCreateSchema.safeParse({
			title: bundle.pack.title,
			description: bundle.pack.description,
			level: bundle.pack.level,
			status: bundle.pack.status,
			items: bundle.items.map((item) => ({
				dayIndex: item.dayIndex,
				sourceKind: item.sourceKind,
				sourceId: item.sourceId,
				note: item.note,
			})),
		});
		expect(parsedPack.success).toBe(true);
		expect(bundle.items.map((item) => item.dayIndex)).toEqual(
			Array.from({ length: 73 }, (_, i) => i + 1),
		);

		const listeningKeys = new Map<string, string>();
		const seenNotes = new Set<string>();
		const seenStems = new Set<string>();
		let readingCount = 0;
		let shadowingCount = 0;

		for (const rawExercise of bundle.exercises) {
			const {
				id,
				audioKey = "",
				...createPayload
			} = rawExercise as Record<string, unknown> & {
				id: string;
				audioKey?: string;
			};
			expect(id).toMatch(/^sysex-first-step-gt2-b\d{2}$/);
			const note = String(createPayload.note ?? "");
			expect(seenNotes.has(note)).toBe(false);
			seenNotes.add(note);

			const validationInput = { ...createPayload };
			if (createPayload.skill === "listening") {
				expect(typeof audioKey).toBe("string");
				expect(audioKey).toMatch(
					/^study-packs\/first-step-gt2\/parroto-[a-z0-9-]+\.mp3$/,
				);
				expect(isValidStudyPackAudioKey(audioKey)).toBe(true);
				expect(
					String(createPayload.transcript ?? "").trim().length,
				).toBeGreaterThan(20);
				listeningKeys.set(id, audioKey);
				validationInput.audioUrl =
					"https://listenaminute.com/a/placeholder.mp3";
			} else {
				readingCount++;
				expect(audioKey).toBe("");
				expect(createPayload.audioUrl).toBe("");
			}

			const parsedEx = libraryExerciseCreateSchema.safeParse(validationInput);
			if (!parsedEx.success) {
				throw new Error(
					`Exercise ${id} failed libraryExerciseCreateSchema: ${JSON.stringify(parsedEx.error.issues)}`,
				);
			}
			expect(parsedEx.data.level).toBe("IELTS First Step");
			expect(parsedEx.data.status).toBe("ready");

			const isShadowing = EXPECTED_SHADOWING_EXERCISE_IDS.has(id);
			if (isShadowing) {
				shadowingCount++;
				expect(parsedEx.data.skill).toBe("listening");
				expect(parsedEx.data.part).toBe("s1");
				expect(parsedEx.data.type).toBe("shadowing");
				expect(parsedEx.data.questions.length).toBeGreaterThanOrEqual(1);
				expect(parsedEx.data.questions.length).toBeLessThanOrEqual(40);
			} else {
				expect(parsedEx.data.type).not.toBe("shadowing");
			}

			for (const [qIndex, q] of parsedEx.data.questions.entries()) {
				const stem = q.stem;
				const normalizedStem = stem.trim().replace(/\s+/g, " ").toLowerCase();
				if (!isShadowing) {
					expect(
						seenStems.has(normalizedStem),
						`${id} q[${qIndex}] duplicates stem "${stem}"`,
					).toBe(false);
					seenStems.add(normalizedStem);
				} else {
					expect(q.type, `${id} q[${qIndex}] type`).toBe("shadowing");
					expect(q.opts ?? null, `${id} q[${qIndex}] opts`).toBeNull();
					expect(q.answer, `${id} q[${qIndex}] answer`).toBe("PASS");
					expect(q.alts, `${id} q[${qIndex}] alts`).toBe("");
					const vi = q.translation?.trim() ?? "";
					expect(
						vi.length,
						`${id} q[${qIndex}] missing translation`,
					).toBeGreaterThan(0);
					expect(
						vi.length,
						`${id} q[${qIndex}] translation > 500`,
					).toBeLessThanOrEqual(500);
					expect(
						stem,
						`${id} q[${qIndex}] contains parenthetical stage direction`,
					).not.toMatch(/^\([^)]+\)/);
				}
				expect(
					stem,
					`${id} q[${qIndex}] contains raw HTML/control markup`,
				).not.toMatch(
					/<[a-zA-Z/!]|quiz_section|answer_wrap|readonly value|onchange=/i,
				);
				expect(
					stem,
					`${id} q[${qIndex}] contains site chrome noise`,
				).not.toMatch(/\[Other Tests\]|Total questions:/i);
				expect(
					stem,
					`${id} q[${qIndex}] must contain alphabetical words`,
				).toMatch(/[A-Za-z]/);
				expect(
					stem,
					`${id} q[${qIndex}] leaked sibling placeholder N (N)`,
				).not.toMatch(/\b(\d+)\s*\(\1\)/);
				expect(q.answer, `${id} q[${qIndex}] answer has parens`).not.toMatch(
					/[()]/,
				);
				expect(q.alts, `${id} q[${qIndex}] alts has parens`).not.toMatch(
					/[()]/,
				);

				if (
					q.type === "mcq" ||
					q.type === "mcq1" ||
					q.type === "mcq3" ||
					q.type === "mcq_many"
				) {
					const opts = q.opts ?? [];
					expect(
						opts.length,
						`${id} q[${qIndex}] MCQ options collapsed`,
					).toBeGreaterThanOrEqual(2);
					const letterIdx = q.answer.trim().toUpperCase().charCodeAt(0) - 65;
					expect(
						letterIdx >= 0 && letterIdx < opts.length,
						`${id} q[${qIndex}] answer ${q.answer} out of opts range (len=${opts.length})`,
					).toBe(true);
				}
			}
		}

		expect(readingCount).toBe(48);
		expect(shadowingCount).toBe(13);
		expect(listeningKeys.size).toBe(25);
		expect(new Set(listeningKeys.values()).size).toBe(14);
		expect(manifest).toHaveLength(25);
		const youtubeByAudioKey = new Map<string, string>();
		for (const entry of manifest) {
			expect(listeningKeys.get(entry.exerciseId)).toBe(entry.audioKey);
			expect(entry.youtubeId.length).toBeGreaterThan(5);
			const existingYt = youtubeByAudioKey.get(entry.audioKey);
			if (existingYt) {
				expect(entry.youtubeId).toBe(existingYt);
			} else {
				youtubeByAudioKey.set(entry.audioKey, entry.youtubeId);
			}
		}
		expect(youtubeByAudioKey.size).toBe(14);
	});

	test("isAllowedStudyPackAudioUrl rejects embedded credentials and non-default ports", () => {
		expect(
			isAllowedStudyPackAudioUrl("https://listenaminute.com/a/accidents.mp3"),
		).toBe(true);
		expect(
			isAllowedStudyPackAudioUrl(
				"https://user:pass@listenaminute.com/a/accidents.mp3",
			),
		).toBe(false);
		expect(
			isAllowedStudyPackAudioUrl(
				"https://listenaminute.com:8443/a/accidents.mp3",
			),
		).toBe(false);
	});

	test("every /study-pack-images/... referenced in study-pack seeds exists and covers all 73 reading exercises + manifest", () => {
		const manifestPath = resolve(
			import.meta.dirname,
			"../../db/seed-data/study-packs/reading-illustrations-manifest.json",
		);
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Array<{
			exerciseId: string;
			packId: string;
			imageUrl: string;
			tier: string;
			width: number;
			height: number;
			bytes: number;
		}>;
		expect(manifest).toHaveLength(73);
		const manifestById = new Map(manifest.map((m) => [m.exerciseId, m]));

		let totalReadingExercises = 0;
		for (const fileName of [
			"foun-gt1-discipline.json",
			"first-step-gt2.json",
		]) {
			const bundle = loadBundle(fileName);
			for (const rawExercise of bundle.exercises) {
				const imageUrl =
					typeof rawExercise.imageUrl === "string"
						? rawExercise.imageUrl.trim()
						: "";
				if (rawExercise.skill === "reading") {
					totalReadingExercises++;
					expect(
						imageUrl.startsWith("/study-pack-images/"),
						`${rawExercise.id} must have bundled /study-pack-images/... imageUrl`,
					).toBe(true);
					const entry = manifestById.get(rawExercise.id);
					expect(
						entry,
						`Missing manifest entry for ${rawExercise.id}`,
					).toBeTruthy();
					expect(entry?.imageUrl).toBe(imageUrl);
					expect(entry?.packId).toBe(bundle.pack.id);
					expect(entry?.width).toBe(960);
					expect(entry?.height).toBe(540);
					expect(entry?.bytes).toBeLessThanOrEqual(92_160);
				}
				if (!imageUrl.startsWith("/study-pack-images/")) continue;
				const assetPath = resolve(
					import.meta.dirname,
					`../../ui/src/assets${imageUrl}`,
				);
				expect(
					existsSync(assetPath),
					`${rawExercise.id} missing asset at ${assetPath}`,
				).toBe(true);
			}
		}
		expect(totalReadingExercises).toBe(73);
		const gt2 = loadBundle("first-step-gt2.json");
		const b01 = gt2.exercises.find(
			(ex) => ex.id === "sysex-first-step-gt2-b01",
		);
		expect(b01?.imageUrl).toBe(
			"/study-pack-images/first-step-gt2/b01-disney-middle-east.webp",
		);
	});

	test("validates ielts-bridge.json pack, 62 clean exercises (30 reading + 32 listening), 40 multi-type groups, zero leaks/hacks, and 32/32 R2 audioKeys (LMS-FB-23/25/27)", () => {
		const bundle = loadBundle("ielts-bridge.json");
		const manifestPath = resolve(
			import.meta.dirname,
			"../../db/seed-data/study-packs/ielts-bridge.audio-manifest.json",
		);
		const manifest = JSON.parse(readFileSync(manifestPath, "utf8")) as Array<{
			dayIndex: number;
			exerciseId: string;
			audioKey: string;
			youtubeId: string;
			sourceUrl: string;
		}>;

		expect(bundle.pack.id).toBe("syspack-ielts-bridge");
		expect(bundle.pack.level).toBe("IELTS Bridge");
		expect(bundle.pack.status).toBe("ready");
		expect(bundle.exercises).toHaveLength(62);
		expect(bundle.items).toHaveLength(62);
		expect(bundle.items.map((item) => item.dayIndex)).toEqual(
			Array.from({ length: 62 }, (_, i) => i + 1),
		);

		const parsedPack = studyPackCreateSchema.safeParse({
			title: bundle.pack.title,
			description: bundle.pack.description,
			level: bundle.pack.level,
			status: bundle.pack.status,
			items: bundle.items.map((item) => ({
				dayIndex: item.dayIndex,
				sourceKind: item.sourceKind,
				sourceId: item.sourceId,
				note: item.note,
			})),
		});
		expect(parsedPack.success).toBe(true);

		let readingCount = 0;
		let listeningCount = 0;
		let multiTypeCount = 0;
		const listeningKeys = new Map<string, string>();

		for (const rawExercise of bundle.exercises) {
			const {
				id,
				audioKey = "",
				...createPayload
			} = rawExercise as Record<string, unknown> & {
				id: string;
				audioKey?: string;
			};
			expect(id).toMatch(/^sysex-ielts-bridge-b\d{2}$/);
			const validationInput = { ...createPayload };
			if (createPayload.skill === "listening") {
				listeningCount++;
				expect(typeof audioKey).toBe("string");
				expect(audioKey).toMatch(
					/^study-packs\/first-step-gt2\/sysex-first-step-gt2-b\d{2}\.mp3$/,
				);
				expect(isValidStudyPackAudioKey(audioKey)).toBe(true);
				listeningKeys.set(id, audioKey);
				validationInput.audioUrl =
					"https://listenaminute.com/a/placeholder.mp3";
			} else {
				readingCount++;
				expect(audioKey).toBe("");
			}

			const parsedEx = libraryExerciseCreateSchema.safeParse(validationInput);
			if (!parsedEx.success) {
				throw new Error(
					`Exercise ${id} failed libraryExerciseCreateSchema: ${JSON.stringify(parsedEx.error.issues)}`,
				);
			}
			expect(parsedEx.data.level).toBe("IELTS Bridge");
			expect(parsedEx.data.status).toBe("ready");
			expect(parsedEx.data.sourceUrl).toMatch(/^https?:\/\//);
			expect(parsedEx.data.sourceChecksum).toMatch(/^sha256:[a-f0-9]{64}$/);
			expect(parsedEx.data.contentVersion).toBe(2);

			// Zero answer leaks -->
			expect(parsedEx.data.passage).not.toContain("-->");
			expect(parsedEx.data.intro).not.toContain("-->");
			expect(parsedEx.data.transcript).not.toContain("-->");

			// Multi-type exercises must have >= 2 valid groups
			const distinctTypes = new Set(
				parsedEx.data.questions.map((q) => q.type ?? parsedEx.data.type),
			);
			if (distinctTypes.size > 1) {
				multiTypeCount++;
				expect(
					parsedEx.data.groups.length,
					`${id} multi-type missing groups`,
				).toBeGreaterThanOrEqual(2);
			}

			// Zero "(lựa chọn X/Y)" hack stems or [Title] • prefixes
			for (const [qi, q] of parsedEx.data.questions.entries()) {
				expect(q.stem, `${id} q[${qi}] hack stem`).not.toMatch(
					/\(lựa chọn \d+\/\d+\)/i,
				);
				expect(q.stem, `${id} q[${qi}] [Title] • prefix`).not.toMatch(
					/^\[[^\]]+\]\s*•/,
				);
				expect(q.stem, `${id} q[${qi}] leak -->`).not.toContain("-->");
			}
		}

		expect(readingCount).toBe(30);
		expect(listeningCount).toBe(32);
		expect(multiTypeCount).toBe(40);
		expect(listeningKeys.size).toBe(32);
		expect(manifest).toHaveLength(32);
		for (const entry of manifest) {
			expect(listeningKeys.get(entry.exerciseId)).toBe(entry.audioKey);
		}

		// Verify b32 uses matching + 11-item optionBank + answerSet
		const b32 = bundle.exercises.find(
			(ex) => ex.id === "sysex-ielts-bridge-b32",
		);
		expect(b32?.type).toBe("matching");
		const b32Groups = b32?.groups as Array<{ optionBank: string[] }>;
		expect(b32Groups).toHaveLength(1);
		expect(b32Groups[0]?.optionBank).toHaveLength(11);
	});

	test("all 204 study-pack exercises across all 3 bundles use single-line English-only intro descriptions (#1200)", () => {
		const vietnameseDiacriticRe =
			/[àáạảãâầấậẩẫăằắặẳẵèéẹẻẽêềếệểễìíịỉĩòóọỏõôồốộổỗơờớợởỡùúụủũưừứựửữỳýỵỷỹđ]/i;

		let checkedCount = 0;
		for (const fileName of [
			"foun-gt1-discipline.json",
			"first-step-gt2.json",
			"ielts-bridge.json",
		]) {
			const bundle = loadBundle(fileName);
			for (const rawExercise of bundle.exercises) {
				checkedCount += 1;
				const intro = String(rawExercise.intro ?? "");
				expect(
					intro.trim().length,
					`${rawExercise.id} empty intro`,
				).toBeGreaterThan(0);
				expect(intro, `${rawExercise.id} untrimmed intro`).toBe(intro.trim());
				expect(intro, `${rawExercise.id} multi-line intro`).not.toMatch(
					/[\r\n]/,
				);
				expect(
					intro,
					`${rawExercise.id} contains Vietnamese diacritics`,
				).not.toMatch(vietnameseDiacriticRe);
				expect(
					intro,
					`${rawExercise.id} still contains bilingual ' / ' separator`,
				).not.toContain(" / ");
				expect(intro, `${rawExercise.id} missing English text`).toMatch(
					/[A-Za-z]{3,}/,
				);
			}
		}
		expect(checkedCount).toBe(204);

		const foun = loadBundle("foun-gt1-discipline.json");
		const b13 = foun.exercises.find((ex) => ex.id === "sysex-foun-gt1-b13");
		expect(b13?.intro).toBe(
			"Complete each sentence with the correct present simple form of 'to be' (am, is, are, 'm not, isn't, or aren't).",
		);
		expect(String(b13?.passage ?? "")).toContain(
			"Grammar Guide — Present Simple of 'to be'",
		);
	});

	test("all 204 seed exercises (including 57 R2 listening exercises without audioUrl) validate cleanly against libraryExerciseUpdateSchema", () => {
		let checkedCount = 0;
		for (const fileName of [
			"foun-gt1-discipline.json",
			"first-step-gt2.json",
			"ielts-bridge.json",
		]) {
			const bundle = loadBundle(fileName);
			for (const rawExercise of bundle.exercises) {
				checkedCount += 1;
				const { id, audioKey: _audioKey, ...updatePayload } = rawExercise;
				const parsed = libraryExerciseUpdateSchema.safeParse(updatePayload);
				if (!parsed.success) {
					throw new Error(
						`Exercise ${id} failed libraryExerciseUpdateSchema: ${JSON.stringify(parsed.error.issues)}`,
					);
				}
			}
		}
		expect(checkedCount).toBe(204);
	});
});
