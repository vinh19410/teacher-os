/**
 * Fail-closed Content Quality Gate CLI (CQG-01..CQG-05) cho bộ đề tự học
 * (`packages/db/seed-data/study-packs/`).
 *
 * Usage:
 *   pnpm --filter @teacher-os/db exec tsx scripts/validate-study-pack-content.ts
 *   pnpm --filter @teacher-os/db exec tsx scripts/validate-study-pack-content.ts --data-dir <path>
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import {
	formatContentQualityReport,
	validateStudyPackDirectory,
} from "../src/seed/content-quality-gate";

export interface ValidateStudyPackArgs {
	dataDir: string | null;
	repoRoot: string | null;
	json: boolean;
	help: boolean;
}

const USAGE_TEXT = `usage: tsx packages/db/scripts/validate-study-pack-content.ts [options]

Options:
  --data-dir <path>   Override study-packs seed directory (default: packages/db/seed-data/study-packs)
  --repo-root <path>  Override repository root for docs/ reference matching
  --json              Output machine-readable JSON report
  --help, -h          Show this help message
`;

export function parseValidateStudyPackArgs(
	argv: readonly string[],
): ValidateStudyPackArgs {
	let dataDir: string | null = null;
	let repoRoot: string | null = null;
	let json = false;

	const requireNext = (flag: string, i: number): [string, number] => {
		const next = argv[i + 1];
		if (!next || next.startsWith("--")) {
			throw new Error(`Missing value for ${flag}`);
		}
		return [next, i + 1];
	};

	for (let i = 0; i < argv.length; i++) {
		const arg = argv[i];
		if (arg === "--data-dir") {
			[dataDir, i] = requireNext("--data-dir", i);
		} else if (arg === "--repo-root") {
			[repoRoot, i] = requireNext("--repo-root", i);
		} else if (arg === "--json") {
			json = true;
		} else if (arg === "--help" || arg === "-h") {
			return { dataDir: null, repoRoot: null, json: false, help: true };
		} else {
			throw new Error(`Unknown argument: ${arg}`);
		}
	}

	return { dataDir, repoRoot, json, help: false };
}

export async function runValidateStudyPackContentCli(
	argv: readonly string[],
	deps?: {
		writeStdout?: (chunk: string) => void;
	},
): Promise<{ ok: boolean }> {
	const write = deps?.writeStdout ?? ((s: string) => process.stdout.write(s));
	const args = parseValidateStudyPackArgs(argv);
	if (args.help) {
		write(USAGE_TEXT);
		return { ok: true };
	}

	const report = validateStudyPackDirectory({
		dataDir: args.dataDir ? resolve(args.dataDir) : undefined,
		repoRoot: args.repoRoot ? resolve(args.repoRoot) : undefined,
	});

	if (args.json) {
		write(`${JSON.stringify(report, null, 2)}\n`);
	} else {
		write(`${formatContentQualityReport(report)}\n`);
	}

	if (!report.ok) {
		throw new Error(
			`Content Quality Gate FAILED with ${report.violations.length} violation(s).`,
		);
	}
	return { ok: true };
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	runValidateStudyPackContentCli(process.argv.slice(2)).catch((err) => {
		console.error(
			`[validate-study-pack-content] ERROR: ${err instanceof Error ? err.message : String(err)}`,
		);
		process.exit(1);
	});
}
