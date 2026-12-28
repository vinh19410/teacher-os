/**
 * Dữ liệu và bản chụp để diễn tập việc gộp giáo viên vào trung tâm, chỉ trên D1
 * **staging**. Chạy qua workflow `staging-test-accounts.yml`; không có tham số chọn
 * môi trường, và `resolveAuthD1Database` từ chối tên D1 giống production.
 *
 * - `merge-seed`: điền trung tâm của `rehearsal-owner-a` và không gian riêng của các
 *   giáo viên thử. Chạy lại chỉ thêm dòng còn thiếu.
 * - `merge-seed-late`: sau khi gộp, thêm việc của những ngày sau đó.
 * - `merge-snapshot`: chụp mọi bảng thành mã băm, không ghi gì vào cơ sở dữ liệu.
 *
 *   ... tsx ../../apps/server/scripts/merge-rehearsal.ts --mode merge-seed --size real
 *   ... tsx ../../apps/server/scripts/merge-rehearsal.ts --mode merge-snapshot --out file.jsonl
 *
 * Repo công khai nên log chỉ có tên bảng và số đếm.
 */
import { writeFileSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
	resolveAuthD1Database,
	scrubSecrets,
} from "@teacher-os/auth/provision-admin";
import {
	createRestConnection,
	type D1Connection,
} from "../src/lib/merge-rehearsal/d1-connection";
import {
	seedLaterWork,
	seedOrganizations,
	teachersOfSize,
} from "../src/lib/merge-rehearsal/seed";
import { SIZE_NAMES } from "../src/lib/merge-rehearsal/seed-sizes";
import { takeSnapshot } from "../src/lib/merge-rehearsal/snapshot";
import { writeSnapshot } from "../src/lib/merge-rehearsal/snapshot-format";

const MODES = ["merge-seed", "merge-seed-late", "merge-snapshot"] as const;
const SIZES = ["all", ...SIZE_NAMES] as const;

interface Arguments {
	mode: (typeof MODES)[number];
	size: (typeof SIZES)[number];
	out: string;
}

export function parseArguments(argv: readonly string[]): Arguments {
	const { values } = parseArgs({
		args: [...argv],
		options: {
			mode: { type: "string" },
			size: { type: "string", default: "all" },
			out: { type: "string", default: "" },
		},
	});
	const mode = MODES.find((candidate) => candidate === values.mode);
	const size = SIZES.find((candidate) => candidate === values.size);
	if (!mode || !size) {
		throw new Error(
			`usage: merge-rehearsal.ts --mode <${MODES.join("|")}> [--size <${SIZES.join("|")}>] [--out <file>]`,
		);
	}
	if (mode === "merge-snapshot" && values.out === "") {
		throw new Error("merge-snapshot needs --out <file>");
	}
	return { mode, size, out: values.out };
}

const sum = (counts: Record<string, number>): number =>
	Object.values(counts).reduce((total, count) => total + count, 0);

/** Chạy một chế độ và trả về phần được phép in ra. */
export async function runMode(
	connection: D1Connection,
	{ mode, size, out }: Arguments,
	options: { password: string | undefined; now: Date },
): Promise<object> {
	const teachers = teachersOfSize(size);
	switch (mode) {
		case "merge-seed": {
			const { added, addedIn, merges } = await seedOrganizations(
				connection,
				teachers,
				options.now,
			);
			return { addedRows: sum(added), addedIn, added, merges };
		}
		case "merge-seed-late": {
			const added = await seedLaterWork(connection, teachers, options.now);
			return { addedRows: sum(added), added };
		}
		case "merge-snapshot": {
			const snapshot = await takeSnapshot(connection, options);
			writeFileSync(out, writeSnapshot(snapshot));
			return {
				tables: Object.fromEntries(
					[...snapshot.tables.values()].map(({ name, rows, others }) => [
						name,
						{ test: rows.size, others: others.rows },
					]),
				),
			};
		}
	}
}

async function main(): Promise<void> {
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
	const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
	const password = process.env.STAGING_TEST_ACCOUNT_PASSWORD;
	const startedAt = Date.now();
	try {
		const args = parseArguments(process.argv.slice(2));
		if (!accountId || !apiToken) {
			throw new Error("Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN.");
		}
		const database = await resolveAuthD1Database({
			stage: "staging",
			accountId,
			apiToken,
		});
		const connection = createRestConnection({
			accountId,
			databaseId: database.id,
			apiToken,
			secrets: [password],
		});
		const result = await runMode(connection, args, {
			password,
			now: new Date(startedAt),
		});
		const seconds = Math.round((Date.now() - startedAt) / 1000);
		console.log(`[merge-rehearsal] ${args.mode} (${seconds}s)`);
		console.log(JSON.stringify(result, null, 2));
	} catch (error) {
		console.error(
			scrubSecrets(error instanceof Error ? error.message : String(error), [
				accountId,
				apiToken,
				password,
			]),
		);
		process.exitCode = 1;
	}
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	await main();
}
