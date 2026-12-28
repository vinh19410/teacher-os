import * as NodeServices from "@effect/platform-node/NodeServices";
import * as Alchemy from "alchemy";
import { AlchemyContextLive } from "alchemy/AlchemyContext";
import * as Apply from "alchemy/Apply";
import { provideFreshArtifactStore } from "alchemy/Artifacts";
import * as Command from "alchemy/Command";
import * as Plan from "alchemy/Plan";
import * as Provider from "alchemy/Provider";
import { inMemoryState } from "alchemy/State";
import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import {
	afterAll,
	beforeAll,
	beforeEach,
	describe,
	expect,
	it,
	vi,
} from "vitest";

const WORKERS = ["landing", "lms", "profile", "server"];

class MigrationFailed extends Data.TaggedError("MigrationFailed") {}

/** What the fake cloud sees: the committed files, and what a deploy finished. */
const cloud = vi.hoisted(() => ({
	migrations: "0001",
	code: 1,
	migrationFails: false,
	state: {},
	databaseStables: [] as readonly string[],
	finished: [] as string[],
	uploaded: [] as string[],
}));

// A developer's .env must not change which stack is evaluated.
vi.mock("dotenv", () => ({ config: () => ({}) }));

vi.mock("@alchemy.run/cloudflare", async (importActual) => {
	const actual = await importActual<typeof import("@alchemy.run/cloudflare")>();

	const redeployedWhenCodeChanges = (
		attributes: (id: string) => Record<string, unknown>,
		stables: string[],
	) => ({
		stables,
		diff: ({ output }: { output?: { code?: number } }) =>
			Effect.succeed(
				output?.code === cloud.code ? undefined : { action: "update" as const },
			),
		reconcile: ({ id }: { id: string }) =>
			Effect.sync(() => {
				cloud.finished.push(id);
				return { ...attributes(id), code: cloud.code };
			}),
		delete: () => Effect.void,
	});

	// The bug lives in which attributes the planner may treat as constants, so
	// that list has to come from the provider that ships with Alchemy.
	const database = Effect.gen(function* () {
		const live = yield* Provider.Provider(actual.D1.Database.Type).pipe(
			Effect.provide(actual.D1.ProviderLive() as never),
		) as unknown as Effect.Effect<{ stables?: readonly string[] }>;
		cloud.databaseStables = live.stables ?? [];
		return {
			stables: live.stables,
			diff: ({ output }: { output?: { migrationsHashes?: { x: string } } }) =>
				Effect.succeed(
					output?.migrationsHashes?.x === cloud.migrations
						? undefined
						: { action: "update" as const },
				),
			reconcile: () =>
				Effect.gen(function* () {
					// Long enough for a Worker that does not wait to finish first.
					yield* Effect.sleep("50 millis");
					if (cloud.migrationFails) return yield* new MigrationFailed();
					cloud.finished.push("database");
					return {
						databaseId: "database-id",
						accountId: "account-id",
						migrationsHashes: { x: cloud.migrations },
					};
				}),
			delete: () => Effect.void,
		};
	});

	return {
		...actual,
		state: () => inMemoryState(cloud.state),
		providers: () =>
			Layer.mergeAll(
				Provider.effect(actual.D1.Database, database as never) as never,
				Provider.succeed(
					actual.R2.Bucket as never,
					redeployedWhenCodeChanges(
						(id) => ({ bucketName: id }),
						["bucketName"],
					) as never,
				),
				Provider.succeed(
					actual.Worker as never,
					redeployedWhenCodeChanges(
						(id) => {
							cloud.uploaded.push(id);
							return {
								workerId: id,
								workerName: id,
								url: `https://${id}.example`,
							};
						},
						["workerId", "workerName"],
					) as never,
				),
				Provider.succeed(
					Command.Build as never,
					redeployedWhenCodeChanges(
						() => ({ outdir: "dist", hash: { input: "i", output: "o" } }),
						[],
					) as never,
				),
			),
	};
});

let stack: unknown;

/** Plans and applies the real stack with Alchemy's own engine. */
async function deploy() {
	cloud.finished = [];
	cloud.uploaded = [];
	const program = (
		stack as Effect.Effect<{ services: never }, unknown, unknown>
	).pipe(
		Effect.flatMap((compiled) =>
			Plan.make(compiled as never).pipe(
				Effect.flatMap((plan) => Apply.apply(plan as never)),
				Effect.provide(compiled.services),
				Effect.provideService(Alchemy.Stack as never, compiled as never),
			),
		),
		Effect.provideService(Alchemy.Stage as never, "staging" as never),
		provideFreshArtifactStore as never,
		Effect.provide(Layer.provideMerge(AlchemyContextLive, NodeServices.layer)),
		Effect.scoped,
	) as Effect.Effect<unknown, unknown>;
	const exit = await Effect.runPromiseExit(program);
	return {
		succeeded: Exit.isSuccess(exit),
		error: Exit.isFailure(exit) ? String(exit.cause) : "",
		workers: cloud.uploaded.toSorted(),
		finished: cloud.finished,
	};
}

describe("deploy order of the real stack", () => {
	beforeAll(async () => {
		vi.stubEnv("APP_DOMAIN", "staging.teacheros.io.vn");
		vi.stubEnv("BETTER_AUTH_SECRET", "test");
		vi.stubEnv("GOOGLE_CLIENT_ID", "test");
		vi.stubEnv("GOOGLE_CLIENT_SECRET", "test");
		for (const name of ["CORS_ORIGIN", "STUDENT_ORIGINS", "ADMIN_ORIGINS"]) {
			vi.stubEnv(name, undefined);
		}
		stack = (await import("../alchemy.run.ts")).default;
	}, 60_000);

	beforeEach(async () => {
		for (const key of Object.keys(cloud.state)) {
			delete (cloud.state as Record<string, unknown>)[key];
		}
		Object.assign(cloud, {
			migrations: "0001",
			code: 1,
			migrationFails: false,
		});
		const first = await deploy();
		expect(first.error).toBe("");
		expect(first.workers).toEqual(WORKERS);
		expect(cloud.databaseStables).toContain("databaseId");
	}, 30_000);

	afterAll(() => {
		vi.unstubAllEnvs();
	});

	it("uploads no Worker when the migration step fails", async () => {
		Object.assign(cloud, {
			migrations: "0002",
			code: 2,
			migrationFails: true,
		});

		const failed = await deploy();

		expect(failed.succeeded).toBe(false);
		expect(failed.error).toContain("MigrationFailed");
		expect(failed.workers).toEqual([]);
	}, 30_000);

	it("uploads every Worker after the migration step succeeds", async () => {
		Object.assign(cloud, { migrations: "0002", code: 2 });

		const { succeeded, workers, finished } = await deploy();

		expect(succeeded).toBe(true);
		expect(workers).toEqual(WORKERS);
		for (const worker of WORKERS) {
			expect(finished.indexOf(worker)).toBeGreaterThan(
				finished.indexOf("database"),
			);
		}
	}, 30_000);

	it("uploads the held-back Workers once the migration is fixed", async () => {
		Object.assign(cloud, {
			migrations: "0002",
			code: 2,
			migrationFails: true,
		});
		await deploy();
		cloud.migrationFails = false;

		const { succeeded, workers } = await deploy();

		expect(succeeded).toBe(true);
		expect(workers).toEqual(WORKERS);
	}, 30_000);

	it("changes nothing when neither the code nor the migrations changed", async () => {
		expect((await deploy()).finished).toEqual([]);
	}, 30_000);
});
