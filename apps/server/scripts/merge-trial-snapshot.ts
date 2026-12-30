/**
 * Chụp toàn bộ D1 ở ba thời điểm của một lần gộp thử (`before`, `merged`, `undone`) rồi
 * so với nhau. Chỉ đọc cơ sở dữ liệu. File ghi ra đều được mã hóa bằng khóa suy từ
 * `BETTER_AUTH_SECRET` của chính môi trường đó, vì artifact của repo công khai ai cũng
 * tải được. Trên GitHub: `merge-trial-snapshot-prod.yml`, hoặc các chế độ `trial-*` của
 * `staging-test-accounts.yml`.
 *
 *   ... --stage <staging|prod> --mode snapshot --label before --files <thư mục>
 *   ... --stage <staging|prod> --mode compare --files <thư mục> --ignore "lead+ notif+"
 *   ... --stage <staging|prod> --mode reveal --files <thư mục>
 *
 * `--files` là đường dẫn tuyệt đối của thư mục chứa `before.sealed`, `merged.sealed`,
 * `undone.sealed` và `report.sealed`. `compare` cần `before` cùng ít nhất một bản sau.
 * `--ignore` dùng cú pháp của `merge-rehearsal-compare.ts`, nhiều luật cách nhau bằng
 * dấu cách. `reveal` in báo cáo có mã dòng, nên chỉ chạy được ở máy cá nhân, với
 * `BETTER_AUTH_SECRET` của môi trường đó trong biến môi trường:
 *
 *   pnpm --filter @teacher-os/auth exec tsx \
 *     ../../apps/server/scripts/merge-trial-snapshot.ts --stage prod --mode reveal --files <thư mục>
 *
 * Mã thoát: 0 khi mọi khác biệt đều có lý do, 1 khi còn khác biệt chưa giải thích, 2
 * khi không chụp, không so hoặc không mở được.
 */
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { isAbsolute, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import {
	resolveAuthD1Database,
	scrubSecrets,
} from "@teacher-os/auth/provision-admin";
import { createRestConnection } from "../src/lib/merge-rehearsal/d1-connection";
import { ReadOnlyConnection } from "../src/lib/merge-rehearsal/read-only-connection";
import {
	deriveTrialKeys,
	openFile,
	sealFile,
} from "../src/lib/merge-rehearsal/sealed-file";
import { takeWholeSnapshot } from "../src/lib/merge-rehearsal/snapshot";
import { parseIgnore } from "../src/lib/merge-rehearsal/snapshot-diff";
import {
	parseSnapshot,
	type Snapshot,
	writeSnapshot,
} from "../src/lib/merge-rehearsal/snapshot-format";
import {
	compareTrial,
	TRIAL_LABELS,
	type TrialLabel,
} from "../src/lib/merge-rehearsal/trial-comparison";

const STAGES = ["staging", "prod"] as const;
const MODES = ["snapshot", "compare", "reveal"] as const;

interface Arguments {
	stage: (typeof STAGES)[number];
	mode: (typeof MODES)[number];
	label: TrialLabel | undefined;
	files: string;
	ignore: string[];
}

export function parseArguments(argv: readonly string[]): Arguments {
	const { values } = parseArgs({
		args: [...argv],
		options: {
			stage: { type: "string" },
			mode: { type: "string" },
			label: { type: "string" },
			files: { type: "string", default: "" },
			ignore: { type: "string", multiple: true, default: [] },
		},
	});
	const stage = STAGES.find((candidate) => candidate === values.stage);
	const mode = MODES.find((candidate) => candidate === values.mode);
	const label = TRIAL_LABELS.find((candidate) => candidate === values.label);
	if (!stage || !mode || !isAbsolute(values.files)) {
		throw new Error(
			`usage: merge-trial-snapshot.ts --stage <${STAGES.join("|")}> --mode <${MODES.join("|")}> --files <absolute folder> [--label <${TRIAL_LABELS.join("|")}>] [--ignore "<rule> <rule>"]`,
		);
	}
	if (mode === "snapshot" && !label) {
		throw new Error(`snapshot needs --label <${TRIAL_LABELS.join("|")}>`);
	}
	const ignore = values.ignore.flatMap((rules) =>
		rules.split(/\s+/).filter((rule) => rule !== ""),
	);
	return { stage, mode, label, files: values.files, ignore };
}

export interface TrialEnvironment {
	secret: string | undefined;
	/** Log ở đây ai cũng đọc được. */
	isPublic: boolean;
	now: () => Date;
	connect: () => Promise<{
		connection: ReadOnlyConnection;
		databaseId: string;
	}>;
	print: (line: string) => void;
}

/** Chạy một chế độ và trả về mã thoát. */
export async function runTrial(
	{ stage, mode, label, files, ignore }: Arguments,
	{ secret, isPublic, now, connect, print }: TrialEnvironment,
): Promise<number> {
	const keys = deriveTrialKeys(secret);
	const pathOf = (name: string) => join(files, `${name}.sealed`);
	const report = { stage, kind: "report", label: "" } as const;
	const open = (name: TrialLabel): Snapshot | undefined =>
		existsSync(pathOf(name))
			? parseSnapshot(
					openFile(
						keys,
						{ stage, kind: "snapshot", label: name },
						readFileSync(pathOf(name)),
					),
				)
			: undefined;

	switch (mode) {
		case "snapshot": {
			if (!label) throw new Error("snapshot needs a label");
			const startedAt = now();
			const { connection, databaseId } = await connect();
			const snapshot = await takeWholeSnapshot(connection, {
				hashKey: keys.hash,
				databaseId,
				now: startedAt,
			});
			mkdirSync(files, { recursive: true });
			writeFileSync(
				pathOf(label),
				sealFile(
					keys,
					{ stage, kind: "snapshot", label },
					writeSnapshot(snapshot),
				),
			);
			const seconds = Math.round(
				(now().getTime() - startedAt.getTime()) / 1000,
			);
			print(
				`Snapshot "${label}" of ${stage}: every table read in ${seconds}s with ${connection.calls} queries.`,
			);
			return 0;
		}
		case "compare": {
			const namesRow = ignore.some((rule) => parseIgnore(rule).idPrefix);
			if (namesRow && isPublic && stage === "prod") {
				throw new Error(
					"An ignore rule with a row ID does not belong in a public log. Use table+, table.column or table@others, or compare on your own machine.",
				);
			}
			const before = open("before");
			if (!before) throw new Error('Comparing needs the "before" snapshot.');
			const result = compareTrial(
				{ before, merged: open("merged"), undone: open("undone") },
				ignore,
			);
			writeFileSync(
				pathOf("report"),
				sealFile(keys, report, result.report.join("\n")),
			);
			for (const line of result.summary) print(line);
			return result.passed ? 0 : 1;
		}
		case "reveal": {
			if (isPublic) {
				throw new Error(
					"The report has row IDs. Read it on your own machine, never in a public log.",
				);
			}
			print(openFile(keys, report, readFileSync(pathOf("report"))));
			return 0;
		}
	}
}

async function main(): Promise<void> {
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim() ?? "";
	const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim() ?? "";
	const secret = process.env.BETTER_AUTH_SECRET;
	const secrets = [accountId, apiToken, secret, secret?.trim()];
	try {
		const args = parseArguments(process.argv.slice(2));
		process.exitCode = await runTrial(args, {
			secret,
			isPublic: Boolean(process.env.GITHUB_ACTIONS || process.env.CI),
			now: () => new Date(),
			print: console.log,
			connect: async () => {
				if (!accountId || !apiToken) {
					throw new Error(
						"Missing CLOUDFLARE_ACCOUNT_ID or CLOUDFLARE_API_TOKEN.",
					);
				}
				const { id } = await resolveAuthD1Database({
					stage: args.stage,
					accountId,
					apiToken,
				});
				const connection = createRestConnection({
					accountId,
					databaseId: id,
					apiToken,
					secrets,
				});
				return {
					databaseId: id,
					connection: new ReadOnlyConnection(connection),
				};
			},
		});
	} catch (error) {
		console.error(
			scrubSecrets(
				error instanceof Error ? error.message : String(error),
				secrets,
			),
		);
		process.exitCode = 2;
	}
}

if (
	process.argv[1] &&
	resolve(process.argv[1]) === fileURLToPath(import.meta.url)
) {
	await main();
}
