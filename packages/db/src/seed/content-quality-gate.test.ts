import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { gradeQuiz } from "@teacher-os/api/lib/grade-quiz";
import { afterEach, describe, expect, it } from "vitest";
import { runValidateStudyPackContentCli } from "../../scripts/validate-study-pack-content";
import {
	type RawStudyPackBundle,
	validateStudyPackBundle,
	validateStudyPackDirectory,
} from "./content-quality-gate";
import {
	computeExerciseSourceChecksum,
	DEFAULT_STUDY_PACK_DATA_DIR,
} from "./study-packs";

function loadRealIeltsBridgeBundle(): RawStudyPackBundle {
	return JSON.parse(
		readFileSync(
			join(DEFAULT_STUDY_PACK_DATA_DIR, "ielts-bridge.json"),
			"utf8",
		),
	) as RawStudyPackBundle;
}

function makeMinimalBundle(
	exercise: Record<string, unknown> & { id: string },
): RawStudyPackBundle {
	return {
		pack: {
			id: "syspack-test-golden",
			title: "Golden Test Pack",
			description: "Fixture bundle for CQG golden tests",
			level: "IELTS Bridge",
			status: "ready",
		},
		exercises: [exercise],
		items: [
			{
				id: "syspackitem-test-d01",
				packId: "syspack-test-golden",
				dayIndex: 1,
				sourceKind: "library_exercise",
				sourceId: exercise.id,
				note: "",
			},
		],
	};
}

describe("Content Quality Gate (CQG-01..05) — Golden Tests (LMS-FB-23, 25, 27)", () => {
	const tmpDirs: string[] = [];

	afterEach(() => {
		for (const dir of tmpDirs.splice(0, tmpDirs.length)) {
			rmSync(dir, { recursive: true, force: true });
		}
	});

	it("Golden #1 [NEGATIVE — CQG-03]: blocks original b01 Film Sound answer-leak arrow '-->' in passage", () => {
		const bridge = loadRealIeltsBridgeBundle();
		const cleanB01 = bridge.exercises.find(
			(e) => e.id === "sysex-ielts-bridge-b01",
		);
		if (!cleanB01) throw new Error("missing b01");

		const dirtyB01 = {
			...cleanB01,
			passage: `${String(cleanB01.passage)}\n\n--> Background music has more effect on some people than on others: NOT GIVEN`,
		};
		const res = validateStudyPackBundle(makeMinimalBundle(dirtyB01), {
			fileName: "fixture-b01.json",
		});
		expect(res.violations.some((v) => v.rule === "CQG-03")).toBe(true);
	});

	it("Golden #2 [NEGATIVE — CQG-03 & CQG-04]: blocks original b03 Neuroaesthetics 3 answer leaks and checksum/reference drift", () => {
		const bridge = loadRealIeltsBridgeBundle();
		const cleanB03 = bridge.exercises.find(
			(e) => e.id === "sysex-ielts-bridge-b03",
		);
		if (!cleanB03) throw new Error("missing b03");

		// Re-inject the exact original b03 leak pattern and corrupt passage vs C11T2-neuroaesthetics.json
		const dirtyPassage =
			"Short truncated text --> The discipline of neuroaesthetics aims to bring scientific objectivity. --> Alex Forsythe believes... --> She also observes...";
		const dirtyB03 = {
			...cleanB03,
			passage: dirtyPassage,
			sourceChecksum: computeExerciseSourceChecksum({
				skill: "reading",
				passage: dirtyPassage,
				transcript: "",
				questions: cleanB03.questions as Array<{
					stem: string;
					answer: string;
				}>,
			}),
		};
		const res = validateStudyPackBundle(makeMinimalBundle(dirtyB03), {
			fileName: "fixture-b03.json",
		});
		expect(res.violations.some((v) => v.rule === "CQG-03")).toBe(true);
		expect(
			res.violations.some(
				(v) =>
					v.rule === "CQG-04" && v.message.includes("C11T2-neuroaesthetics"),
			),
		).toBe(true);
	});

	it("Golden #3 [NEGATIVE — CQG-01 & CQG-02]: blocks original b04 multi-type missing groups and '(lựa chọn X/Y)' hack stems", () => {
		const bridge = loadRealIeltsBridgeBundle();
		const cleanB04 = bridge.exercises.find(
			(e) => e.id === "sysex-ielts-bridge-b04",
		);
		if (!cleanB04) throw new Error("missing b04");

		const origQs = (cleanB04.questions as Array<Record<string, unknown>>).map(
			(q, idx) =>
				idx === 0
					? { ...q, stem: "Questions 1 (lựa chọn 1/2)" }
					: idx === 1
						? { ...q, stem: "Questions 1 (lựa chọn 2/2)" }
						: q,
		);
		const dirtyB04 = {
			...cleanB04,
			groups: [],
			questions: origQs,
		};
		const res = validateStudyPackBundle(makeMinimalBundle(dirtyB04), {
			fileName: "fixture-b04.json",
			audioManifest: [
				{
					dayIndex: 1,
					exerciseId: "sysex-ielts-bridge-b04",
					audioKey: String(cleanB04.audioKey),
				},
			],
		});
		expect(res.violations.some((v) => v.rule === "CQG-01")).toBe(true);
		expect(
			res.violations.filter((v) => v.rule === "CQG-02").length,
		).toBeGreaterThanOrEqual(2);
	});

	it("Golden #4 [NEGATIVE — CQG-01]: blocks non-contiguous groups and group count mismatch", () => {
		const ex = {
			id: "sysex-test-bad-groups",
			skill: "reading",
			part: "p2",
			type: "tfng",
			title: "Broken Groups Exercise",
			band: "6.5",
			level: "IELTS Bridge",
			intro: "Read the passage and answer Questions 1-2.",
			passage: "A sample passage for testing broken groups.",
			audioUrl: "",
			audioKey: "",
			imageUrl: "",
			transcript: "",
			questions: [
				{
					stem: "Statement 1",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
				},
				{
					stem: "Choose A or B",
					opts: ["Alpha", "Beta"],
					answer: "A",
					alts: "",
					type: "mcq",
				},
			],
			optionBank: [],
			groups: [
				{
					id: "g1",
					type: "tfng",
					instruction: "Q1",
					startIndex: 0,
					count: 1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
				{
					id: "g2",
					type: "mcq",
					instruction: "Q3 (gap!)",
					startIndex: 2,
					count: 1,
					optionBank: [],
					answersInline: false,
					splitContent: false,
					dragDrop: false,
				},
			],
			note: "",
			status: "ready",
		};
		const res = validateStudyPackBundle(makeMinimalBundle(ex), {
			fileName: "fixture-bad-groups.json",
		});
		expect(
			res.violations.some(
				(v) => v.rule === "CQG-01" && v.message.includes("not contiguous"),
			),
		).toBe(true);
	});

	it("Golden #5 [NEGATIVE — CQG-02]: blocks '(lựa chọn X/Y)' hack inside option text", () => {
		const ex = {
			id: "sysex-test-hack-opt",
			skill: "reading",
			part: "p1",
			type: "mcq",
			title: "Hack Option Exercise",
			band: "6.0",
			level: "IELTS Bridge",
			intro: "Choose the correct letter.",
			passage: "Sample reading passage content.",
			audioUrl: "",
			audioKey: "",
			imageUrl: "",
			transcript: "",
			questions: [
				{
					stem: "Which option is right?",
					opts: ["Valid choice", "Bad choice (lựa chọn 1/2)"],
					answer: "A",
					alts: "",
					type: "mcq",
				},
			],
			optionBank: [],
			groups: [],
			note: "",
			status: "ready",
		};
		const res = validateStudyPackBundle(makeMinimalBundle(ex), {
			fileName: "fixture-hack-opt.json",
		});
		expect(
			res.violations.some(
				(v) => v.rule === "CQG-02" && v.field === "questions.0.opts.1",
			),
		).toBe(true);
	});

	it("Golden #6 [NEGATIVE — CQG-04]: blocks tampered passage with stale sourceChecksum", () => {
		const bridge = loadRealIeltsBridgeBundle();
		const cleanB07 = bridge.exercises.find(
			(e) => e.id === "sysex-ielts-bridge-b07",
		);
		if (!cleanB07) throw new Error("missing b07");

		const tamperedB07 = {
			...cleanB07,
			passage: `${String(cleanB07.passage)} TAMPERED SENTENCE`,
		};
		const res = validateStudyPackBundle(makeMinimalBundle(tamperedB07), {
			fileName: "fixture-tampered-b07.json",
		});
		expect(
			res.violations.some(
				(v) =>
					v.rule === "CQG-04" && v.message.includes("sourceChecksum mismatch"),
			),
		).toBe(true);
	});

	it("Golden #7 [NEGATIVE — CQG-05]: blocks missing audio manifest key and invalid mcq_many without answerSet", () => {
		const ex = {
			id: "sysex-test-bad-manifest",
			skill: "listening",
			part: "s1",
			type: "mcq_many",
			title: "Broken Listening Manifest",
			band: "6.0",
			level: "IELTS Bridge",
			intro: "Listen and choose TWO letters.",
			passage: "",
			audioUrl: "",
			audioKey: "study-packs/first-step-gt2/sysex-first-step-gt2-b99.mp3",
			imageUrl: "",
			transcript: "Sample listening transcript text.",
			questions: [
				{
					stem: "Choose TWO items.",
					opts: ["Item A", "Item B", "Item C"],
					answer: "A",
					alts: "",
					type: "mcq_many",
				},
			],
			optionBank: [],
			groups: [],
			note: "",
			status: "ready",
		};
		const res = validateStudyPackBundle(makeMinimalBundle(ex), {
			fileName: "fixture-bad-manifest.json",
			audioManifest: [],
		});
		expect(
			res.violations.some(
				(v) => v.rule === "CQG-05" && v.field === "audioManifest",
			),
		).toBe(true);
		expect(
			res.violations.some(
				(v) =>
					v.rule === "CQG-05" &&
					v.message.includes("mcq_many requires answerSet"),
			),
		).toBe(true);
	});

	it("Golden #8 [POSITIVE]: passes 100% across all 3 real study packs (204 exercises) in seed-data/study-packs", () => {
		const report = validateStudyPackDirectory();
		expect(report.violations).toEqual([]);
		expect(report.ok).toBe(true);
		expect(report.packsChecked).toBe(3);
		expect(report.exercisesChecked).toBe(204);
		expect(report.audioManifestsChecked).toBe(2);
		expect(report.referenceDocsChecked).toBeGreaterThanOrEqual(7);
	});

	it("Golden #9 [CLI FAIL-CLOSED]: CLI succeeds on real 3 packs and exits/throws non-zero on dirty directory", async () => {
		let okStdout = "";
		const passRes = await runValidateStudyPackContentCli([], {
			writeStdout: (c) => {
				okStdout += c;
			},
		});
		expect(passRes.ok).toBe(true);
		expect(okStdout).toContain("PASS");
		expect(okStdout).toContain("packs=3, exercises=204");

		const dir = mkdtempSync(join(tmpdir(), "cqg-dirty-"));
		tmpDirs.push(dir);
		const dirtyBundle = makeMinimalBundle({
			id: "sysex-ielts-bridge-b99",
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Dirty Fixture",
			band: "6.0",
			level: "IELTS Bridge",
			intro: "Read and answer.",
			passage: "Clean start --> leaked answer",
			audioUrl: "",
			audioKey: "",
			imageUrl: "",
			transcript: "",
			questions: [
				{
					stem: "Questions 1 (lựa chọn 1/2)",
					opts: null,
					answer: "TRUE",
					alts: "",
					type: "tfng",
				},
				{
					stem: "Q2",
					opts: ["A", "B"],
					answer: "A",
					alts: "",
					type: "mcq",
				},
			],
			optionBank: [],
			groups: [],
			note: "",
			status: "ready",
		});
		writeFileSync(
			join(dir, "dirty.json"),
			JSON.stringify(dirtyBundle, null, 2),
			"utf8",
		);

		let failStdout = "";
		await expect(
			runValidateStudyPackContentCli(["--data-dir", dir], {
				writeStdout: (c) => {
					failStdout += c;
				},
			}),
		).rejects.toThrow("Content Quality Gate FAILED");
		expect(failStdout).toContain("[CQG-01]");
		expect(failStdout).toContain("[CQG-02]");
		expect(failStdout).toContain("[CQG-03]");
		expect(failStdout).toContain("[CQG-04]");
	});
});

describe("IELTS Bridge — answer keys and instructions students can actually satisfy", () => {
	const exercises = loadRealIeltsBridgeBundle().exercises as unknown as Array<{
		id: string;
		questions: Array<{ stem: string; answer: string; alts: string }>;
		groups: Array<{ instruction: string; startIndex: number; count: number }>;
	}>;

	it("has no invisible characters in stems or accepted answers", () => {
		const invisible = /[\u00ad\u200b-\u200f\u2060\ufeff]/;
		const offenders = exercises.flatMap((ex) =>
			ex.questions.flatMap((q, i) =>
				[q.stem, q.answer, q.alts].some((text) => invisible.test(text))
					? [`${ex.id} #${i + 1}`]
					: [],
			),
		);
		expect(offenders).toEqual([]);
	});

	it("quotes the exercise's own question numbers in group instructions", () => {
		const offenders = exercises.flatMap((ex) =>
			ex.groups.flatMap((g) =>
				[...g.instruction.matchAll(/Questions (\d+)\s*[-–]\s*(\d+)/g)]
					.filter(
						([, from, to]) =>
							Number(from) !== g.startIndex + 1 ||
							Number(to) !== g.startIndex + g.count,
					)
					.map(([quoted]) => `${ex.id}: ${quoted}`),
			),
		);
		expect(offenders).toEqual([]);
	});

	it.each([
		[11, ["interbreeding", "Inter-breeding", "crossbreeding"]],
		[12, ["growth", "shape"]],
		[13, ["little-finger bone", "little finger bone"]],
	])(
		"accepts every published answer for Neanderthals question %i",
		(number, accepted) => {
			const ex = loadRealIeltsBridgeBundle().exercises.find(
				(e) => e.id === "sysex-ielts-bridge-b19",
			);
			if (!ex) throw new Error("missing b19");
			const questions = ex.questions as Parameters<typeof gradeQuiz>[0];
			for (const value of accepted) {
				const { verdicts } = gradeQuiz(questions, { [number - 1]: value });
				expect(verdicts[number - 1], value).toBe("correct");
			}
		},
	);
});
