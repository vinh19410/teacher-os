import { createHash } from "node:crypto";
import {
	SPEECH_MODELS,
	type SpeechModel,
} from "@teacher-os/api/lib/speech-models";
import { describe, expect, it } from "vitest";
import { parseSyncSpeechModelsArgs } from "../../scripts/sync-speech-models";
import {
	MAX_SPEECH_MODEL_FILE_BYTES,
	syncSpeechModelsToR2,
} from "./speech-models";

const contents: Record<string, string> = {
	"onnx/model.onnx": "weights",
	"config.json": "{}",
};
const MODEL: SpeechModel = {
	dir: "tiny-1",
	repo: "org/tiny",
	revision: "abc",
	files: Object.entries(contents).map(([path, text]) => ({
		path,
		bytes: text.length,
		sha256: createHash("sha256").update(text).digest("hex"),
	})),
};

function fakeCloud(stored: Record<string, number>, hub = contents) {
	const downloads: string[] = [];
	const puts: string[] = [];
	const fetchImpl = (async (
		input: string | URL | Request,
		init?: RequestInit,
	) => {
		const url = new URL(String(input));
		if (url.hostname === "huggingface.co") {
			downloads.push(url.pathname);
			const path = url.pathname.replace("/org/tiny/resolve/abc/", "");
			return new Response(hub[path] ?? null, { status: hub[path] ? 200 : 404 });
		}
		if (init?.method === "PUT") {
			const key = decodeURIComponent(url.pathname.split("/objects/")[1] ?? "");
			puts.push(key);
			stored[key] = (init.body as Uint8Array).byteLength;
			return Response.json({ success: true });
		}
		const key = url.searchParams.get("prefix") ?? "";
		return Response.json({
			success: true,
			result: key in stored ? [{ key, size: stored[key] }] : [],
		});
	}) as typeof fetch;
	const run = (dryRun = false) =>
		syncSpeechModelsToR2({
			accountId: "account",
			apiToken: "token",
			bucketName: "bucket",
			dryRun,
			models: [MODEL],
			fetchImpl,
			log: () => {},
		});
	return { run, downloads, puts };
}

describe("syncSpeechModelsToR2", () => {
	it("uploads missing and wrong-sized files, then does nothing on the next run", async () => {
		const cloud = fakeCloud({ "speech-models/tiny-1/onnx/model.onnx": 1 });
		expect(await cloud.run()).toEqual({ total: 2, existing: 0, uploaded: 2 });
		expect(cloud.puts).toEqual([
			"speech-models/tiny-1/onnx/model.onnx",
			"speech-models/tiny-1/config.json",
		]);
		expect(await cloud.run()).toEqual({ total: 2, existing: 2, uploaded: 0 });
		expect(cloud.downloads).toHaveLength(2);
	});

	it("only reports on a dry run", async () => {
		const cloud = fakeCloud({});
		expect(await cloud.run(true)).toEqual({
			total: 2,
			existing: 0,
			uploaded: 0,
		});
		expect(cloud.downloads).toEqual([]);
		expect(cloud.puts).toEqual([]);
	});

	it("never uploads a file whose checksum differs", async () => {
		const cloud = fakeCloud({}, { ...contents, "onnx/model.onnx": "WEIGHTS" });
		await expect(cloud.run()).rejects.toThrow(/Checksum mismatch/);
		expect(cloud.puts).toEqual([]);
	});
});

describe("speech model manifest", () => {
	it("fits the upload limit and lists config.json last, as the ready signal", () => {
		for (const model of SPEECH_MODELS) {
			expect(model.dir).toContain(model.revision.slice(0, 12));
			expect(model.files.at(-1)?.path).toBe("config.json");
			for (const file of model.files) {
				expect(file.bytes).toBeLessThanOrEqual(MAX_SPEECH_MODEL_FILE_BYTES);
				expect(file.sha256).toMatch(/^[0-9a-f]{64}$/);
			}
		}
	});
});

describe("parseSyncSpeechModelsArgs", () => {
	it("needs an explicit stage, and a second flag to write to production", () => {
		expect(() => parseSyncSpeechModelsArgs([])).toThrow(/--stage/);
		expect(() => parseSyncSpeechModelsArgs(["--stage", "prod"])).toThrow(
			/--allow-prod/,
		);
		expect(parseSyncSpeechModelsArgs(["--stage", "prod", "--dry-run"])).toEqual(
			{ stage: "prod", dryRun: true },
		);
		expect(
			parseSyncSpeechModelsArgs(["--stage", "prod", "--allow-prod"]),
		).toEqual({ stage: "prod", dryRun: false });
	});
});
