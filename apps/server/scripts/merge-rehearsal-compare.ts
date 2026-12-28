/**
 * So hai file chụp của `merge-snapshot`, chạy ở máy cá nhân, không cần quyền nào:
 *
 *   pnpm --filter @teacher-os/auth exec tsx \
 *     ../../apps/server/scripts/merge-rehearsal-compare.ts before.jsonl after.jsonl \
 *     --ignore "*#rehearsal-late-" --ignore student.last_invite_email_at
 *
 * Đường dẫn file phải là đường dẫn tuyệt đối. `--ignore` nhận `bảng`, `bảng.cột`,
 * `bảng#đầu-mã-dòng`, `bảng+` (chỉ dòng mới) hoặc `bảng@others`; `*` là mọi bảng. `--ids 100` in thêm mã dòng.
 * Còn khác biệt chưa giải thích thì thoát với mã 1; không so được thì mã 2.
 */
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
	compareSnapshots,
	describeDifferences,
} from "../src/lib/merge-rehearsal/snapshot-diff";
import { parseSnapshot } from "../src/lib/merge-rehearsal/snapshot-format";

const DEFAULT_IDS = 5;

export function runCompare(
	argv: readonly string[],
	print: (line: string) => void,
): number {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			ignore: { type: "string", multiple: true, default: [] },
			ids: { type: "string", default: String(DEFAULT_IDS) },
		},
	});
	const [beforePath, afterPath, ...rest] = positionals;
	const shownIds = Number(values.ids);
	if (!beforePath || !afterPath || rest.length > 0 || !(shownIds >= 0)) {
		throw new Error(
			"usage: merge-rehearsal-compare.ts <before.jsonl> <after.jsonl> [--ignore <rule>]... [--ids <n>]",
		);
	}
	const read = (path: string) => parseSnapshot(readFileSync(path, "utf8"));
	const before = read(beforePath);
	const after = read(afterPath);
	const { expected, ignored, unexplained } = compareSnapshots(
		before,
		after,
		values.ignore,
	);
	print(`Before: ${before.takenAt}. After: ${after.takenAt}.`);
	for (const [title, differences] of [
		["Expected", expected],
		["Ignored on request", ignored],
		["UNEXPLAINED", unexplained],
	] as const) {
		print(`${title}: ${differences.length}`);
		for (const line of describeDifferences(differences, shownIds)) print(line);
	}
	return unexplained.length > 0 ? 1 : 0;
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	try {
		process.exitCode = runCompare(process.argv.slice(2), console.log);
	} catch (error) {
		console.error(error instanceof Error ? error.message : String(error));
		process.exitCode = 2;
	}
}
