import {
	mkdtempSync,
	readdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	prepare,
	readWorkerVersions,
	verify,
	WORKER_IDS,
} from "./rehearse-failed-migration.ts";

const EMAIL = "someone@example.com";
const FOREIGN_WORKER = "another-project-api";

/** Lines copied from the deploy that motivated the rehearsal. */
const DEPLOY_LOG = [
	"[09:41:07.456] INFO: [database] update",
	...WORKER_IDS.map((id) => `[09:41:07.457] INFO: [${id}] update`),
	'[09:41:09.544] ERROR: [database] fail — RewrittenMigrationHistoryError: Applied migration history in "d1_migrations" does not match the local files',
].join("\n");

function cloudflare(
	version: (worker: string) => string = (worker) => `${worker}-v1`,
	missing?: string,
) {
	return vi.fn(async (input: unknown) => {
		const path = String(input).split("/workers/scripts")[1] ?? "";
		const worker = path.match(/^\/teacher-os-([a-z]+)-staging-/)?.[1] ?? "";
		const result = path.endsWith("/deployments")
			? {
					deployments: [
						{
							author_email: EMAIL,
							versions: [{ version_id: version(worker), percentage: 100 }],
						},
						{ versions: [{ version_id: "older", percentage: 100 }] },
					],
				}
			: [
					{ id: FOREIGN_WORKER },
					...WORKER_IDS.filter((id) => id !== missing).flatMap((id) => [
						{ id: `teacher-os-${id}-staging-abc123` },
						{ id: `teacher-os-${id}-prod-abc123` },
					]),
				];
		return Response.json({ success: true, result });
	});
}

describe("rehearse-failed-migration", () => {
	let dir: string;
	let logged: string[];
	const access = { stage: "staging", accountId: "account", apiToken: "token" };
	const files = () => ({
		versionsFile: join(dir, "versions.json"),
		deployLogFile: join(dir, "deploy.log"),
	});
	const recordThenVerify = async (
		deployLog: string,
		afterDeploy = cloudflare(),
	) => {
		writeFileSync(files().deployLogFile, deployLog);
		await prepare({
			...access,
			...files(),
			migrationsDir: dir,
			fetchImpl: cloudflare(),
		});
		await verify({ ...access, ...files(), fetchImpl: afterDeploy });
	};

	beforeEach(() => {
		dir = mkdtempSync(join(tmpdir(), "rehearsal-"));
		for (const name of ["0001_b.sql", "0000_a.sql", "0002_c.sql"]) {
			writeFileSync(join(dir, name), "SELECT 1;");
		}
		logged = [];
		vi.spyOn(console, "log").mockImplementation((line) => {
			logged.push(String(line));
		});
	});

	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(dir, { recursive: true, force: true });
	});

	it("passes when the migration failed and every Worker kept its version", async () => {
		await recordThenVerify(DEPLOY_LOG);

		expect(logged.at(-1)).toContain("Rehearsal passed");
	});

	it("removes only the oldest migration, which every database has applied", async () => {
		await recordThenVerify(DEPLOY_LOG);

		expect(readdirSync(dir).filter((name) => name.endsWith(".sql"))).toEqual([
			"0001_b.sql",
			"0002_c.sql",
		]);
	});

	it("keeps emails and other projects' Workers out of the file and the log", async () => {
		await recordThenVerify(DEPLOY_LOG);

		const output = `${readFileSync(files().versionsFile, "utf8")}${logged.join()}`;
		expect(output).toContain("server-v1");
		expect(output).not.toContain(EMAIL);
		expect(output).not.toContain(FOREIGN_WORKER);
	});

	it("fails when a Worker got a new version", async () => {
		await expect(
			recordThenVerify(
				DEPLOY_LOG,
				cloudflare((worker) => (worker === "lms" ? "lms-v2" : `${worker}-v1`)),
			),
		).rejects.toThrow("Rehearsal failed: lms runs a new version");
	});

	it("fails when the deploy stopped before the migration step", async () => {
		await expect(
			recordThenVerify(
				DEPLOY_LOG.replace(/^.*\[database\] fail.*$/m, "ERROR: bad token"),
			),
		).rejects.toThrow("did not fail at the migration step");
	});

	it("fails when a Worker had nothing to upload, which would prove nothing", async () => {
		await expect(
			recordThenVerify(DEPLOY_LOG.replace("[server] update", "[server] noop")),
		).rejects.toThrow("did not include an update of server");
	});

	it("refuses production", async () => {
		const fetchImpl = cloudflare();

		await expect(
			readWorkerVersions({ ...access, stage: "prod", fetchImpl }),
		).rejects.toThrow("only runs on staging");
		expect(fetchImpl).not.toHaveBeenCalled();
	});

	it("names only the expected Worker when one is missing", async () => {
		await expect(
			readWorkerVersions({
				...access,
				fetchImpl: cloudflare(undefined, "profile"),
			}),
		).rejects.toThrow(/^Expected one profile Worker on staging, found 0$/);
	});
});
