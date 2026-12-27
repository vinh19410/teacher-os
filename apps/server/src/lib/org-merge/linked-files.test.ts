import * as schema from "@teacher-os/db/schema/index";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveClassScope } from "../access/class-scope";
import { locateAssignmentAudioKey } from "../assignments/assignment-audio-key";
import type { MediaStore } from "../media-store";
import { findPlacementAudio } from "../placement-audio-lookup";
import {
	createMergeHarness,
	type MergeHarness,
	merge,
	SOURCE,
	TARGET,
	TEACHER,
	undo,
} from "./merge-test-fixtures";

vi.setConfig({ testTimeout: 30_000 });

let h: MergeHarness;
beforeEach(async () => {
	h = await createMergeHarness({
		leadOrgId: TARGET,
		getLibraryAudioStore: () => ({
			put: async () => undefined,
			delete: async () => undefined,
			get: async () => null,
		}),
	});
});
afterEach(() => h.close());

describe("placement audio of another organization", () => {
	const AUDIO = "0f9d6c1e-0000-4000-8000-000000000001";
	const find = (orgId: string, reader: "public" | "signed-in" = "signed-in") =>
		findPlacementAudio(h.db, orgId, AUDIO, reader);
	/** Đường công khai chỉ trả 404 khi không tìm thấy dòng; kho của test luôn rỗng. */
	const isPublic = async (orgId: string) =>
		(await find(orgId, "public")) !== undefined;
	const addAudio = (orgId: string) =>
		h.db.insert(schema.placementTestAudio).values({
			id: AUDIO,
			orgId,
			objectKey: `placement/${orgId}/audio.mp3`,
			name: "audio.mp3",
			contentType: "audio/mpeg",
			size: 1,
		});
	const WITH_AUDIO = JSON.stringify({ parts: [{ audioId: AUDIO }] });
	const publish = (orgId: string, published = WITH_AUDIO) =>
		h.db.insert(schema.placementTest).values({ orgId, draft: "{}", published });
	const submit = (orgId: string) =>
		h.db.insert(schema.placementTestSubmission).values({
			id: `submission-${orgId}`,
			orgId,
			snapshotJson: WITH_AUDIO,
			answersJson: "{}",
			objectiveBreakdownJson: "{}",
			resultToken: `result-${orgId}`,
			fullName: "Học viên",
		} as typeof schema.placementTestSubmission.$inferInsert);

	test("a draft's file never opens, also not through the public address", async () => {
		await addAudio(SOURCE);
		await publish(TARGET, "{}");
		await merge(h);
		expect(await find(TARGET)).toBeUndefined();
		const res = await h.request(null, `/public/placement-test/audio/${AUDIO}`);
		expect(res.status).toBe(404);
	});

	test.each([
		["a published test", (orgId: string) => publish(orgId)],
		["a submitted test", submit],
	])("opens after a merge when %s uses it", async (_, use) => {
		await addAudio(SOURCE);
		await use(SOURCE);
		// Trung tâm phải có bài riêng thì mới gộp được.
		await publish(TARGET, "{}");
		await merge(h);
		expect(await find(TARGET)).toMatchObject({ orgId: SOURCE });
		expect(await find("org-other")).toBeUndefined();
		// Trang công khai của trung tâm chưa từng phát file này.
		expect(await isPublic(TARGET)).toBe(false);
	});

	test("the public address follows only the center's own published test", async () => {
		await addAudio(SOURCE);
		await publish(TARGET);
		await merge(h);
		expect(await isPublic(TARGET)).toBe(true);
	});

	test.each([
		["a question that mentions the id", { parts: [{ stem: `Mã ${AUDIO}` }] }],
		["another field with the id", { parts: [{ id: AUDIO }] }],
		["an address outside the player", { parts: [{ src: `/files/${AUDIO}` }] }],
	])("%s does not open the file", async (_, content) => {
		await addAudio(SOURCE);
		await publish(TARGET, JSON.stringify(content));
		await merge(h);
		expect(await find(TARGET)).toBeUndefined();
	});

	test("a published clip names its file by the address of the player", async () => {
		await addAudio(SOURCE);
		await publish(
			TARGET,
			JSON.stringify({
				clips: [{ src: `/public/placement-test/audio/${AUDIO}` }],
			}),
		);
		await merge(h);
		expect(await find(TARGET)).toMatchObject({ orgId: SOURCE });
	});

	test("the center's file closes for the teacher after the take-back", async () => {
		await addAudio(TARGET);
		await publish(TARGET);
		await undo(h, await merge(h));
		expect(await find(TARGET)).toBeDefined();
		expect(await find(SOURCE)).toBeUndefined();
		// Bài làm mang về nhà thì vẫn mở được file của nó.
		await submit(SOURCE);
		expect(await find(SOURCE)).toBeDefined();
	});
});

describe("assignment audio of another organization", () => {
	const FILE = "0f9d6c1e-0000-4000-8000-000000000002.mp3";
	const keyOf = (orgId: string) => `assignment-audio/${orgId}/${FILE}`;
	const storeWith = (key: string): MediaStore => ({
		put: async () => undefined,
		delete: async () => undefined,
		get: async () => null,
		head: async (asked) =>
			asked === key ? { size: 1, contentType: "audio/mpeg" } : null,
	});
	const addPrompt = (id: string, orgId: string, audioKey: string) =>
		h.db.insert(schema.assignmentPrompt).values({
			id,
			orgId,
			task: "task1",
			genre: "listening",
			title: id,
			prompt: "",
			audioKey,
		});

	test("after the take-back only files that a prompt at home uses open", async () => {
		await addPrompt("center-prompt", TARGET, keyOf(TARGET));
		await undo(h, await merge(h));
		const locate = (orgId: string) =>
			locateAssignmentAudioKey(h.db, storeWith(keyOf(TARGET)), orgId, FILE);
		expect(await locate(TARGET)).toBe(keyOf(TARGET));
		expect(await locate(SOURCE)).not.toBe(keyOf(TARGET));
		await addPrompt("copied-prompt", SOURCE, keyOf(TARGET));
		expect(await locate(SOURCE)).toBe(keyOf(TARGET));
	});

	test("the check for class teachers finds the prompt through the index", async () => {
		await addPrompt("old", SOURCE, keyOf(SOURCE));
		await merge(h);
		await h.addUser("colleague");
		await h.addMember("colleague", TARGET, "class_teacher");
		const batch = vi.spyOn(h.client, "batch");
		const may = async (userId: string) =>
			(
				await resolveClassScope(h.db, { orgId: TARGET, userId }, [
					{ kind: "prompt-audio-file", id: FILE },
				])
			).status;
		expect([await may(TEACHER), await may("colleague")]).toEqual([
			"ok",
			"denied",
		]);
		const [statements = []] = batch.mock.calls[0] ?? [];
		const check = statements.find((s) =>
			JSON.stringify(s).includes("audio_key"),
		);
		if (!check || typeof check === "string" || Array.isArray(check)) {
			throw new Error("no audio statement");
		}
		const plan = await h.client.execute({
			sql: `EXPLAIN QUERY PLAN ${check.sql}`,
			args: check.args,
		});
		const steps = plan.rows.map((row) => String(row.detail));
		expect(steps).toContainEqual(
			expect.stringMatching(
				/SEARCH assignment_prompt USING .*INDEX assignment_prompt_audio_key_idx/,
			),
		);
		expect(
			steps.filter((s) => /SCAN (assignment_prompt|visible)/.test(s)),
		).toEqual([]);
	});
});
