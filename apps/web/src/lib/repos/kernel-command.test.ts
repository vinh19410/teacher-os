import type { AssignmentPromptCreate } from "@teacher-os/api/contracts";
import { afterEach, describe, expect, test, vi } from "vitest";

import { HttpError } from "../kernel-load-state";
import {
	createKernelCommandBus,
	type KernelWriteEnvelope,
	kernelCommand,
	postKernelCommand,
} from "./kernel";

/**
 * Issue #173: the report modal's write must map to POST /api/reports with
 * exactly the five fields reportCreateSchema accepts (.strict() — anything
 * extra 400s).
 */
describe("kernelCommand create-report", () => {
	test("maps to /api/reports with the five-field body", () => {
		const payload = {
			studentId: "s1",
			period: "08–14/09",
			content: "Tuần học tốt.",
			channel: "Zalo OA",
			status: "sent" as const,
		};
		const request = kernelCommand({
			type: "create-report",
			payload: { ...payload },
		});
		expect(request.path).toBe("/api/reports");
		expect(request.body).toEqual(payload);
	});
});

describe("kernelCommand create-assignment-prompt (#218)", () => {
	test("maps to /api/assignments/prompts with the exact v2 body", () => {
		const payload: AssignmentPromptCreate = {
			skill: "writing",
			part: "task2",
			type: "discuss",
			title: "Discuss both views",
			band: "7.0",
			source: "Cambridge 10, Test 2",
			prompt: "Some people think…",
			passage: "",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [],
			optionBank: [],
			note: "",
			status: "ready",
		};
		const request = kernelCommand({
			type: "create-assignment-prompt",
			payload: { ...payload },
		});
		expect(request.path).toBe("/api/assignments/prompts");
		expect(request.body).toEqual(payload);
	});

	test("forwards optional hybrid writing section on auto-gradable prompt (#574)", () => {
		const payload: AssignmentPromptCreate = {
			skill: "grammar",
			part: "tenses",
			type: "mcq",
			title: "Grammar + Writing",
			band: "6.5",
			source: "",
			prompt: "",
			passage: "",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			imageUrl: "",
			questions: [
				{ stem: "She ___ home.", opts: ["go", "goes"], answer: "B", alts: "" },
			],
			optionBank: [],
			note: "",
			status: "ready",
			writing: {
				part: "task2",
				type: "discuss",
				prompt: "<p>Discuss remote work.</p>",
			},
		};
		const request = kernelCommand({
			type: "create-assignment-prompt",
			payload: { ...payload },
		});
		expect(request.body).toEqual(payload);
	});
});

describe("kernelCommand delete-syllabus (#211)", () => {
	test("maps to /api/syllabus-templates/:id/remove with an empty body", () => {
		const request = kernelCommand({
			type: "delete-syllabus",
			syllabusId: "sy-1",
		});
		expect(request.path).toBe("/api/syllabus-templates/sy-1/remove");
		expect(request.body).toEqual({});
	});
});

describe("kernelCommand update-class-status (#694)", () => {
	test("maps to POST /api/classes/:id/status with exact status body", () => {
		const pauseReq = kernelCommand({
			type: "update-class-status",
			classId: "cl-1/special",
			status: "paused",
		});
		expect(pauseReq.path).toBe("/api/classes/cl-1%2Fspecial/status");
		expect(pauseReq.method ?? "POST").toBe("POST");
		expect(pauseReq.body).toEqual({ status: "paused" });
	});
});

describe("kernelCommand assign-class-prompt & add-class-assignment-targets", () => {
	test("forwards optional targetScope on assign-class-prompt", () => {
		const withScope = kernelCommand({
			type: "assign-class-prompt",
			payload: {
				classId: "cl-1",
				promptId: "p-1",
				due: "2026-11-10",
				dueTime: "23:59",
				note: "",
				studentIds: ["st-1", "st-2"],
				targetScope: "class",
			},
		});
		expect(withScope.path).toBe("/api/classes/cl-1/assignments");
		expect(withScope.body).toEqual({
			promptId: "p-1",
			due: "2026-11-10",
			dueTime: "23:59",
			note: "",
			studentIds: ["st-1", "st-2"],
			targetScope: "class",
		});

		const withoutScope = kernelCommand({
			type: "assign-class-prompt",
			payload: {
				classId: "cl-1",
				promptId: "p-1",
				due: "2026-11-10",
				note: "",
				studentIds: ["st-1"],
			},
		});
		expect(withoutScope.body).not.toHaveProperty("targetScope");
	});

	test("maps add-class-assignment-targets to encoded POST .../targets with studentIds", () => {
		const req = kernelCommand({
			type: "add-class-assignment-targets",
			classId: "cl-1/a",
			assignmentId: "ca-1/b",
			studentIds: ["st-2", "st-3"],
		});
		expect(req.path).toBe("/api/classes/cl-1%2Fa/assignments/ca-1%2Fb/targets");
		expect(req.method ?? "POST").toBe("POST");
		expect(req.body).toEqual({ studentIds: ["st-2", "st-3"] });
	});

	afterEach(() => {
		vi.unstubAllGlobals();
	});

	test("preserves added count from POST .../targets response through postKernelCommand and command bus", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(JSON.stringify({ id: "ca-1", added: 2 }), {
					status: 200,
					headers: { "content-type": "application/json" },
				}),
			),
		);

		const bus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {},
			onAuthLost: () => {},
		});

		const result = await bus.run({
			type: "add-class-assignment-targets",
			classId: "cl-1",
			assignmentId: "ca-1",
			studentIds: ["st-2", "st-3"],
		});

		expect(result).toEqual({
			kind: "refreshed",
			id: "ca-1",
			added: 2,
			updated: undefined,
			skipped: undefined,
			duplicates: undefined,
		});
	});

	test("maps assign-class-prompts-bulk and forwards ids + count through postKernelCommand and command bus", async () => {
		const cmd = kernelCommand({
			type: "assign-class-prompts-bulk",
			payload: {
				classId: "cl-1/a",
				promptIds: ["p-1", "p-2", "p-3"],
				due: "2026-12-20",
				dueTime: "21:30",
				sessionDate: "2026-12-18",
				note: "Làm đủ 3 bài",
				studentIds: ["st-1", "st-2"],
				targetScope: "class",
			},
		});
		expect(cmd.path).toBe("/api/classes/cl-1%2Fa/assignments/bulk");
		expect(cmd.body).toEqual({
			promptIds: ["p-1", "p-2", "p-3"],
			due: "2026-12-20",
			dueTime: "21:30",
			sessionDate: "2026-12-18",
			note: "Làm đủ 3 bài",
			studentIds: ["st-1", "st-2"],
			targetScope: "class",
		});

		const minimalCmd = kernelCommand({
			type: "assign-class-prompts-bulk",
			payload: {
				classId: "cl-1",
				promptIds: ["p-1", "p-2"],
				due: "2026-12-20",
				note: "",
				studentIds: ["st-1"],
			},
		});
		expect(minimalCmd.body).not.toHaveProperty("dueTime");
		expect(minimalCmd.body).not.toHaveProperty("sessionDate");
		expect(minimalCmd.body).not.toHaveProperty("targetScope");

		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(
					JSON.stringify({ ids: ["ca-1", "ca-2", "ca-3"], count: 3 }),
					{
						status: 201,
						headers: { "content-type": "application/json" },
					},
				),
			),
		);

		const bus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {},
			onAuthLost: () => {},
		});

		const result = await bus.run({
			type: "assign-class-prompts-bulk",
			payload: {
				classId: "cl-1",
				promptIds: ["p-1", "p-2", "p-3"],
				due: "2026-12-20",
				note: "",
				studentIds: ["st-1"],
			},
		});

		expect(result).toEqual({
			kind: "refreshed",
			id: undefined,
			ids: ["ca-1", "ca-2", "ca-3"],
			count: 3,
			added: undefined,
			updated: undefined,
			skipped: undefined,
			duplicates: undefined,
		});
	});

	test("maps assign-class-test to one request carrying the delivery key", () => {
		const payload = {
			testId: "t-1",
			deliveryKey: "0f0a6c1e-8f5b-4b43-9d8a-6a7a2b6f1c11",
			due: "2026-12-20",
			dueTime: "21:30",
			sessionDate: "2026-12-18",
			note: "",
			studentIds: ["st-1"],
			targetScope: "class" as const,
		};
		expect(
			kernelCommand({
				type: "assign-class-test",
				payload: { classId: "cl-1/a", ...payload },
			}),
		).toEqual({
			path: "/api/classes/cl-1%2Fa/assignments/test",
			body: payload,
		});
		const minimal = kernelCommand({
			type: "assign-class-test",
			payload: {
				classId: "cl-1",
				testId: "t-1",
				deliveryKey: payload.deliveryKey,
				due: "2026-12-20",
				studentIds: ["st-1"],
			},
		});
		expect(minimal.body).toEqual({
			testId: "t-1",
			deliveryKey: payload.deliveryKey,
			due: "2026-12-20",
			note: "",
			studentIds: ["st-1"],
		});
	});

	test("recalls a whole test only when its delivery key is sent along", () => {
		const base = {
			type: "recall-class-assignment" as const,
			classId: "cl-1",
			assignmentId: "ca-1",
		};
		expect(kernelCommand(base).path).toBe("/api/classes/cl-1/assignments/ca-1");
		expect(kernelCommand({ ...base, deliveryKey: "key/1" })).toEqual({
			path: "/api/classes/cl-1/assignments/ca-1?delivery=key%2F1",
			method: "DELETE",
			body: undefined,
		});
	});

	test("maps update-class-assignment-deadline to encoded PATCH and preserves deadline fields", async () => {
		const fullReq = kernelCommand({
			type: "update-class-assignment-deadline",
			classId: "cl-1/a",
			assignmentId: "ca-1/b",
			due: "2026-12-20",
			dueTime: "21:30",
			notifyStudents: false,
		});
		expect(fullReq.path).toBe("/api/classes/cl-1%2Fa/assignments/ca-1%2Fb");
		expect(fullReq.method).toBe("PATCH");
		expect(fullReq.body).toEqual({
			due: "2026-12-20",
			dueTime: "21:30",
			notifyStudents: false,
		});

		const minimalReq = kernelCommand({
			type: "update-class-assignment-deadline",
			classId: "cl-1",
			assignmentId: "ca-1",
			due: "2026-12-20",
		});
		expect(minimalReq.body).toEqual({ due: "2026-12-20" });
		expect(minimalReq.body).not.toHaveProperty("dueTime");
		expect(minimalReq.body).not.toHaveProperty("notifyStudents");

		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(
				new Response(
					JSON.stringify({
						id: "ca-1",
						classId: "cl-1",
						due: "2026-12-20",
						dueAt: "2026-12-20T14:30:00.000Z",
						previousDue: "2026-12-10",
						previousDueAt: null,
						changed: true,
						notifiedStudentCount: 3,
					}),
					{
						status: 200,
						headers: { "content-type": "application/json" },
					},
				),
			),
		);

		const bus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {},
			onAuthLost: () => {},
		});

		const result = await bus.run({
			type: "update-class-assignment-deadline",
			classId: "cl-1",
			assignmentId: "ca-1",
			due: "2026-12-20",
			dueTime: "21:30",
			notifyStudents: true,
		});

		expect(result).toMatchObject({
			kind: "refreshed",
			id: "ca-1",
			due: "2026-12-20",
			dueAt: "2026-12-20T14:30:00.000Z",
			changed: true,
			notifiedStudentCount: 3,
		});
	});
});

describe("knowing that the cached snapshot is out of date", () => {
	const action = {
		type: "update-class-notes",
		classId: "cl-1",
		notes: "",
	} as const;
	const setup = () => {
		const seen: boolean[] = [];
		const deps = {
			postCommand: vi.fn(async () => ({ id: "cl-1" }) as KernelWriteEnvelope),
			refetch: vi.fn(async () => {}),
			applyPatch: vi.fn(() => true),
			onAuthLost: () => {},
			onSnapshotOutdated: (outdated: boolean) => seen.push(outdated),
		};
		return { bus: createKernelCommandBus(deps), deps, seen };
	};

	test("a write without a reload marks it, only a full reload clears it", async () => {
		const { bus, deps, seen } = setup();
		deps.refetch.mockRejectedValue(new Error("offline"));
		expect((await bus.run(action)).kind).toBe("committed");
		expect(seen).toEqual([true]);
		expect(await bus.refresh()).toBe(false);
		deps.postCommand.mockResolvedValueOnce({
			patch: {},
		} as KernelWriteEnvelope);
		expect((await bus.run(action)).kind).toBe("refreshed");
		expect(deps.applyPatch).toHaveBeenCalled();
		expect(seen).toEqual([true]);
		deps.refetch.mockResolvedValue(undefined);
		expect(await bus.refresh()).toBe(true);
		expect(seen).toEqual([true, false]);
	});

	test("a lost answer marks it, a refusal does not", async () => {
		const { bus, deps, seen } = setup();
		deps.postCommand.mockRejectedValueOnce(new TypeError("lost"));
		expect((await bus.run(action)).kind).toBe("outcome-unknown");
		expect(seen).toEqual([true]);
		deps.postCommand.mockRejectedValueOnce(new HttpError(409, "refused"));
		expect((await bus.run(action)).kind).toBe("definite-failure");
		expect(seen).toEqual([true]);
	});
});

describe("ids of the prompts attached to a test", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	test.each([
		[{ id: "at-1", promptIds: ["copy", "own"] }, ["copy", "own"]],
		[{ id: "at-1" }, undefined],
		[{ id: "at-1", promptIds: ["copy", 1] }, undefined],
	])("reads %j", async (body, promptIds) => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockResolvedValue(new Response(JSON.stringify(body))),
		);
		const bus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {},
			onAuthLost: () => {},
		});
		const result = await bus.run({
			type: "set-assignment-test-parts",
			testId: "at-1",
			parts: [
				{ part: "p1", promptId: "colleague" },
				{ part: "p2", promptId: "own" },
			],
		});
		expect(result.kind).toBe("refreshed");
		expect("promptIds" in result ? result.promptIds : undefined).toEqual(
			promptIds,
		);
	});
});

describe("kernelCommand duplicate-syllabus (Gap-3)", () => {
	afterEach(() => {
		vi.unstubAllGlobals();
	});

	test("encodes syllabusId, defaults method POST, and emits strict body without undefined keys", () => {
		const minimal = kernelCommand({
			type: "duplicate-syllabus",
			syllabusId: "sy-1/special",
			payload: { name: "IELTS 7.0 (Bản sao)" },
		});
		expect(minimal.path).toBe(
			"/api/syllabus-templates/sy-1%2Fspecial/duplicate",
		);
		expect(minimal.method ?? "POST").toBe("POST");
		expect(minimal.body).toEqual({ name: "IELTS 7.0 (Bản sao)" });
		expect(minimal.body).not.toHaveProperty("type");
		expect(minimal.body).not.toHaveProperty("level");
		expect(minimal.body).not.toHaveProperty("skills");
		expect(minimal.body).not.toHaveProperty("description");

		const full = kernelCommand({
			type: "duplicate-syllabus",
			syllabusId: "sy-1",
			payload: {
				name: "Bản sao đủ trường",
				type: "ielts",
				level: "Band 6.5",
				skills: ["Writing", "Speaking"],
				description: "Mô tả mới",
			},
		});
		expect(full.path).toBe("/api/syllabus-templates/sy-1/duplicate");
		expect(full.body).toEqual({
			name: "Bản sao đủ trường",
			type: "ielts",
			level: "Band 6.5",
			skills: ["Writing", "Speaking"],
			description: "Mô tả mới",
		});
	});

	test("createKernelCommandBus resolves refreshed with new id or committed when refetch fails twice", async () => {
		vi.stubGlobal(
			"fetch",
			vi.fn().mockImplementation(
				async () =>
					new Response(JSON.stringify({ ok: true, id: "sy-dup" }), {
						status: 201,
						headers: { "content-type": "application/json" },
					}),
			),
		);

		const okBus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {},
			onAuthLost: () => {},
		});
		const refreshed = await okBus.run({
			type: "duplicate-syllabus",
			syllabusId: "sy-1",
			payload: { name: "Copy OK" },
		});
		expect(refreshed).toMatchObject({ kind: "refreshed", id: "sy-dup" });

		let refetchCalls = 0;
		const committedBus = createKernelCommandBus({
			postCommand: (action) =>
				postKernelCommand("http://localhost:8000", action),
			refetch: async () => {
				refetchCalls += 1;
				throw new Error("snapshot 503");
			},
			onAuthLost: () => {},
		});
		const committed = await committedBus.run({
			type: "duplicate-syllabus",
			syllabusId: "sy-1",
			payload: { name: "Copy Committed" },
		});
		expect(refetchCalls).toBe(2);
		expect(committed).toMatchObject({ kind: "committed", id: "sy-dup" });
	});
});
