/**
 * Đưa mô hình nhận diện giọng nói (danh sách ở
 * `packages/api/src/lib/speech-models.ts`) từ Hugging Face lên bucket R2
 * `library-audio`. Chạy lại an toàn: tệp đã có thì bỏ qua.
 *
 *   CLOUDFLARE_ACCOUNT_ID=... CLOUDFLARE_API_TOKEN=... \
 *     pnpm --filter @teacher-os/db exec tsx scripts/sync-speech-models.ts --stage staging
 */
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { resolveR2BucketName } from "../src/seed/r2-audio";
import { syncSpeechModelsToR2 } from "../src/seed/speech-models";
import { redactSensitive } from "./seed-vocab-library";

export function parseSyncSpeechModelsArgs(argv: readonly string[]): {
	stage: "staging" | "prod";
	dryRun: boolean;
} {
	const { values } = parseArgs({
		args: [...argv],
		options: {
			stage: { type: "string" },
			"allow-prod": { type: "boolean", default: false },
			"dry-run": { type: "boolean", default: false },
		},
	});
	const { stage } = values;
	if (stage !== "staging" && stage !== "prod") {
		throw new Error("--stage must be staging or prod");
	}
	if (stage === "prod" && !values["allow-prod"] && !values["dry-run"]) {
		throw new Error(
			"Targeting production R2 requires --allow-prod (or use --dry-run to preview).",
		);
	}
	return { stage, dryRun: values["dry-run"] };
}

async function main(argv: readonly string[]): Promise<void> {
	const { stage, dryRun } = parseSyncSpeechModelsArgs(argv);
	const log = (line: string) => console.log(`[speech-models] ${line}`);
	const accountId = process.env.CLOUDFLARE_ACCOUNT_ID?.trim();
	const apiToken = process.env.CLOUDFLARE_API_TOKEN?.trim();
	if (!accountId || !apiToken) {
		throw new Error(
			"Missing required environment variables: CLOUDFLARE_ACCOUNT_ID, CLOUDFLARE_API_TOKEN",
		);
	}
	try {
		const bucketName = await resolveR2BucketName({
			stage,
			accountId,
			apiToken,
		});
		const { total, existing, uploaded } = await syncSpeechModelsToR2({
			accountId,
			apiToken,
			bucketName,
			dryRun,
			log,
		});
		log(
			`stage=${stage} total=${total} existing=${existing} uploaded=${uploaded}`,
		);
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		throw new Error(redactSensitive(message, [apiToken, accountId]));
	}
}

const entryArg = process.argv[1];
if (entryArg && import.meta.url === pathToFileURL(resolve(entryArg)).href) {
	main(process.argv.slice(2)).catch((error) => {
		console.error(
			`[speech-models] ERROR: ${error instanceof Error ? error.message : String(error)}`,
		);
		process.exitCode = 1;
	});
}
