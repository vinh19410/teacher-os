/**
 * Offline ETL builder: trích xuất dữ liệu từ điển Anh–Việt từ bản dump Kaikki.org
 * (`vi-extract.jsonl.gz`, Wiktionary CC BY-SA 4.0) và đóng gói snapshot nén vào
 * `packages/db/seed-data/wiktionary-vi/`:
 *   - entries.ndjson.gz
 *   - manifest.json
 *   - NOTICE-CC-BY-SA-4.0.md
 *
 * Usage:
 *   pnpm --filter @teacher-os/db exec tsx scripts/build-wiktionary-vi-seed.ts
 *   pnpm --filter @teacher-os/db exec tsx scripts/build-wiktionary-vi-seed.ts --input /tmp/vi-extract.jsonl.gz
 */
import { createReadStream, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { createInterface } from "node:readline";
import { Readable } from "node:stream";
import type { ReadableStream as NodeReadableStream } from "node:stream/web";
import { fileURLToPath, pathToFileURL } from "node:url";
import { createGunzip } from "node:zlib";
import {
	extractWiktionaryViEntries,
	KAIKKI_VI_SOURCE_URL,
	WIKTIONARY_VI_LICENSE,
	writeWiktionaryViSeedSnapshot,
} from "../src/seed/wiktionary-vi";

const DEFAULT_OUT_DIR = fileURLToPath(
	new URL("../seed-data/wiktionary-vi", import.meta.url).href,
);

const MIN_REMOTE_ENTRY_COUNT = 80_000;

interface BuildArgs {
	inputPath: string | null;
	outDir: string;
	help: boolean;
}

const USAGE_TEXT =
	"usage: tsx packages/db/scripts/build-wiktionary-vi-seed.ts [--input <path.jsonl|.jsonl.gz>] [--out-dir <dir>]\n";

function parseArgs(argv: readonly string[]): BuildArgs {
	let inputPath: string | null = null;
	let outDir = DEFAULT_OUT_DIR;

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--input") {
			const next = argv[i + 1];
			if (!next || next.startsWith("--")) {
				throw new Error("Missing path argument for --input");
			}
			inputPath = next;
			i++;
		} else if (arg === "--out-dir") {
			const next = argv[i + 1];
			if (!next || next.startsWith("--")) {
				throw new Error("Missing directory argument for --out-dir");
			}
			outDir = resolve(next);
			i++;
		} else if (arg === "--help" || arg === "-h") {
			return { inputPath: null, outDir: DEFAULT_OUT_DIR, help: true };
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	return { inputPath, outDir, help: false };
}

function buildLicenseNotice(sourceUrl: string): string {
	return [
		"# Attribution Notice — Wiktionary English–Vietnamese Dictionary Data",
		"",
		"- **Dataset:** Vietnamese Wiktionary extract (`vi-extract.jsonl.gz`)",
		`- **Source:** [Kaikki.org](${sourceUrl}) (parsed from [vi.wiktionary.org](https://vi.wiktionary.org))`,
		`- **License:** ${WIKTIONARY_VI_LICENSE} ([Creative Commons Attribution-ShareAlike 4.0 International](https://creativecommons.org/licenses/by-sa/4.0/))`,
		'- **Modifications:** Filtered to normalized English headwords (`lang_code = "en"`), merged part-of-speech definitions, cleaned era markers, retained IPA strings and bilingual EN–VI examples, and stripped all third-party audio/media URLs.',
		"- **Terms:** Derivative extracts and redistributed dictionary entries remain under CC BY-SA 4.0 with attribution to Wiktionary / Kaikki.org.",
		"",
	].join("\n");
}

async function openLineStream(inputPath: string | null): Promise<{
	lines: AsyncIterable<string>;
	sourceUrl: string;
	close: () => void;
}> {
	if (inputPath) {
		const absPath = resolve(inputPath);
		const fileStream = createReadStream(absPath);
		const stream = absPath.endsWith(".gz")
			? fileStream.pipe(createGunzip())
			: fileStream;
		const rl = createInterface({
			input: stream,
			crlfDelay: Number.POSITIVE_INFINITY,
		});
		return {
			lines: rl,
			sourceUrl: KAIKKI_VI_SOURCE_URL,
			close: () => {
				rl.close();
				fileStream.destroy();
			},
		};
	}

	const res = await fetch(KAIKKI_VI_SOURCE_URL, {
		method: "GET",
		signal: AbortSignal.timeout(180_000),
	});
	if (!res.ok || !res.body) {
		throw new Error(
			`Failed to download ${KAIKKI_VI_SOURCE_URL}: HTTP ${res.status}`,
		);
	}
	const bodyStream = Readable.fromWeb(
		res.body as unknown as NodeReadableStream<Uint8Array>,
	);
	const gunzip = createGunzip();
	const unzipped = bodyStream.pipe(gunzip);
	const rl = createInterface({
		input: unzipped,
		crlfDelay: Number.POSITIVE_INFINITY,
	});
	return {
		lines: rl,
		sourceUrl: KAIKKI_VI_SOURCE_URL,
		close: () => {
			rl.close();
			gunzip.destroy();
			bodyStream.destroy();
		},
	};
}

export async function runBuildCli(argv: readonly string[]): Promise<void> {
	const args = parseArgs(argv);
	if (args.help) {
		process.stdout.write(USAGE_TEXT);
		return;
	}

	process.stdout.write(
		`[wiktionary-vi-build] Extracting from ${args.inputPath ?? KAIKKI_VI_SOURCE_URL}...\n`,
	);

	const source = await openLineStream(args.inputPath);
	try {
		const extracted = await extractWiktionaryViEntries(source.lines);
		if (!args.inputPath && extracted.entries.length < MIN_REMOTE_ENTRY_COUNT) {
			throw new Error(
				`Extracted only ${extracted.entries.length} entries (< ${MIN_REMOTE_ENTRY_COUNT}); aborting in case download was truncated.`,
			);
		}
		const manifest = writeWiktionaryViSeedSnapshot(args.outDir, {
			entries: extracted.entries,
			sha256: extracted.sha256,
			sourceVersion: extracted.sourceVersion,
			sourceUrl: source.sourceUrl,
		});
		writeFileSync(
			join(args.outDir, "NOTICE-CC-BY-SA-4.0.md"),
			buildLicenseNotice(source.sourceUrl),
			"utf8",
		);
		process.stdout.write(
			`[wiktionary-vi-build] Wrote ${manifest.entryCount} entries (${manifest.sourceVersion}, sha256=${manifest.sha256}) to ${args.outDir}\n`,
		);
	} finally {
		source.close();
	}
}

const entryArg = process.argv[1];
const isDirectExecution =
	entryArg !== undefined &&
	import.meta.url === pathToFileURL(resolve(entryArg)).href;

if (isDirectExecution) {
	runBuildCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[wiktionary-vi-build] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
