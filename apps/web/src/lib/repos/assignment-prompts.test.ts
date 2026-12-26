import type { KernelSnapshot } from "@teacher-os/api/contracts";
import { describe, expect, test } from "vitest";

import { mapAssignmentPrompts } from "./assignment-prompts";
import { kernelCommand } from "./kernel";

describe("mapAssignmentPrompts (#202)", () => {
	test("projects snapshot rows field-for-field", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap1",
					task: "task2",
					genre: "discuss",
					title: "Discuss both views",
					band: "7.0",
					source: "Cambridge 10",
					prompt: "Some people think…",
					audioName: "section1.mp3",
					imageUrl: "https://example.com/diagram.png",
					note: "",
					status: "ready",
					createdAt: "2026-09-18T10:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;

		expect(mapAssignmentPrompts(snapshot)).toEqual([
			{
				id: "ap1",
				task: "task2",
				genre: "discuss",
				title: "Discuss both views",
				band: "7.0",
				level: "",
				source: "Cambridge 10",
				prompt: "Some people think…",
				audioName: "section1.mp3",
				audioUrl: "",
				hasAudio: false,
				imageUrl: "https://example.com/diagram.png",
				optionBank: [],
				wordBank: [],
				note: "",
				status: "ready",
				writing: null,
				createdAt: "2026-09-18T10:00:00.000Z",
			},
		]);
	});

	test("missing imageUrl collapses to empty string (legacy rows) (#269)", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap2",
					task: "p1",
					genre: "tfng",
					title: "T",
					band: "6.5",
					source: "",
					prompt: "",
					note: "",
					status: "ready",
					createdAt: "2026-09-18T10:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;
		expect(mapAssignmentPrompts(snapshot)[0]?.imageUrl).toBe("");
	});

	test("unknown status values collapse to draft (honest UI default)", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap2",
					task: "task1",
					genre: "chart",
					title: "T",
					band: "6.5",
					source: "",
					prompt: "P",
					note: "n",
					status: "weird",
					createdAt: "2026-09-18T10:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;
		expect(mapAssignmentPrompts(snapshot)[0]?.status).toBe("draft");
	});

	test("optionBank projects through; legacy rows collapse to [] (phase-02 FR7)", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap-bank",
					task: "p3",
					genre: "features",
					title: "Features with bank",
					band: "7.0",
					source: "",
					prompt: "",
					note: "",
					status: "ready",
					optionBank: ["Brunel", "Darwin"],
					createdAt: "2026-09-25T00:00:00.000Z",
				},
				{
					id: "ap-legacy",
					task: "p3",
					genre: "features",
					title: "Legacy features",
					band: "7.0",
					source: "",
					prompt: "",
					note: "",
					status: "ready",
					createdAt: "2026-09-25T00:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;
		const [withBank, legacy] = mapAssignmentPrompts(snapshot);
		expect(withBank?.optionBank).toEqual(["Brunel", "Darwin"]);
		expect(legacy?.optionBank).toEqual([]);
		expect(withBank?.wordBank).toEqual([]);
		expect(legacy?.wordBank).toEqual([]);
	});

	test("wordBank projects through for Speaking rows and collapses to [] when omitted", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap-spk-wb",
					task: "part1",
					genre: "hometown",
					skill: "speaking",
					part: "part1",
					type: "hometown",
					title: "Hometown",
					band: "6.5",
					source: "",
					prompt: "<p>Where are you from?</p>",
					note: "",
					status: "ready",
					wordBank: ["born and raised in …", "bustling city"],
					createdAt: "2026-09-25T00:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;
		expect(mapAssignmentPrompts(snapshot)[0]?.wordBank).toEqual([
			"born and raised in …",
			"bustling city",
		]);
	});

	test("writing section projects through; absent writing maps to null (#574)", () => {
		const snapshot = {
			assignmentPrompts: [
				{
					id: "ap-hyb",
					task: "task2",
					genre: "",
					skill: "grammar",
					part: "tenses",
					type: "mcq",
					title: "Grammar + Writing",
					band: "6.5",
					source: "",
					prompt: "",
					note: "",
					status: "ready",
					writing: {
						part: "task2",
						type: "discuss",
						prompt: "<p>Write 250 words.</p>",
					},
					createdAt: "2026-11-04T00:00:00.000Z",
				},
				{
					id: "ap-pure",
					task: "task2",
					genre: "",
					skill: "grammar",
					part: "tenses",
					type: "mcq",
					title: "Pure Grammar",
					band: "6.5",
					source: "",
					prompt: "",
					note: "",
					status: "ready",
					createdAt: "2026-11-04T00:00:00.000Z",
				},
			],
		} as unknown as KernelSnapshot;
		const [hyb, pure] = mapAssignmentPrompts(snapshot);
		expect(hyb?.writing).toEqual({
			part: "task2",
			type: "discuss",
			prompt: "<p>Write 250 words.</p>",
		});
		expect(pure?.writing).toBeNull();
	});

	test("delete-assignment-prompt maps to DELETE /api/assignments/prompts/:id with no body", () => {
		expect(
			kernelCommand({ type: "delete-assignment-prompt", promptId: "ap-1" }),
		).toEqual({
			path: "/api/assignments/prompts/ap-1",
			method: "DELETE",
			body: undefined,
		});
	});

	test("replace-assignment-prompt maps to POST /api/assignments/prompts/:id/replace", () => {
		const payload = { replacementId: "ap-2", confirmedInProgressCount: 1 };
		expect(
			kernelCommand({
				type: "replace-assignment-prompt",
				promptId: "ap-1",
				payload,
			}),
		).toEqual({
			path: "/api/assignments/prompts/ap-1/replace",
			body: payload,
		});
	});

	test("mapAssignmentPrompts tính hasAudio từ row.hasAudio hoặc row.audioUrl", () => {
		const mapped = mapAssignmentPrompts({
			assignmentPrompts: [
				{
					id: "ap-r2",
					task: "s1",
					genre: "form",
					type: "form",
					skill: "listening",
					title: "R2 audio",
					band: "6.5",
					source: "",
					prompt: "",
					passage: "",
					intro: "",
					transcript: "",
					cueTopic: "",
					cuePoints: "",
					audioName: "track.mp3",
					audioUrl: "",
					hasAudio: true,
					imageUrl: "",
					questions: [],
					optionBank: [],
					wordBank: [],
					writing: null,
					note: "",
					level: "6.5",
					status: "ready",
					createdAt: "2026-09-01T00:00:00Z",
				},
				{
					id: "ap-missing",
					task: "s1",
					genre: "form",
					type: "form",
					skill: "listening",
					title: "Missing audio",
					band: "6.5",
					source: "",
					prompt: "",
					passage: "",
					intro: "",
					transcript: "",
					cueTopic: "",
					cuePoints: "",
					audioName: "legacy.mp3",
					audioUrl: "",
					hasAudio: false,
					imageUrl: "",
					questions: [],
					optionBank: [],
					wordBank: [],
					writing: null,
					note: "",
					level: "6.5",
					status: "ready",
					createdAt: "2026-09-01T00:00:00Z",
				},
			],
		} as unknown as KernelSnapshot);

		expect(mapped.find((p) => p.id === "ap-r2")?.hasAudio).toBe(true);
		expect(mapped.find((p) => p.id === "ap-missing")?.hasAudio).toBe(false);
	});
});
