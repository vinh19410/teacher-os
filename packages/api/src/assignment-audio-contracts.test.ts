import { describe, expect, test } from "vitest";
import {
	ASSIGNMENT_AUDIO_R2_PREFIX,
	ASSIGNMENT_PROMPT_ERROR_CODES,
	assignmentPromptCreateSchema,
	assignmentPromptUpdateSchema,
	buildAssignmentAudioKey,
	isManagedAssignmentAudioKey,
	isValidAssignmentAudioFileId,
} from "./contracts";

const VALID_FILE_ID = "123e4567-e89b-12d3-a456-426614174000.mp3";

function baseListeningCreate(overrides: Record<string, unknown> = {}) {
	return {
		skill: "listening",
		part: "s1",
		type: "form",
		title: "Listening S1",
		band: "7.0",
		source: "",
		prompt: "",
		passage: "",
		intro: "",
		transcript: "",
		cueTopic: "",
		cuePoints: "",
		audioName: "",
		imageUrl: "",
		questions: [{ stem: "Name: ____", opts: null, answer: "Alice", alts: "" }],
		optionBank: [],
		note: "",
		status: "ready",
		...overrides,
	};
}

describe("assignment audio contracts", () => {
	test("validates assignment audio file IDs and builds/checks managed R2 keys", () => {
		expect(ASSIGNMENT_AUDIO_R2_PREFIX).toBe("assignment-audio/");
		expect(isValidAssignmentAudioFileId(VALID_FILE_ID)).toBe(true);
		expect(
			isValidAssignmentAudioFileId("123e4567-e89b-12d3-a456-426614174000.WEBM"),
		).toBe(true);
		expect(isValidAssignmentAudioFileId("../evil.mp3")).toBe(false);
		expect(isValidAssignmentAudioFileId("not-a-uuid.mp3")).toBe(false);
		expect(
			isValidAssignmentAudioFileId("123e4567-e89b-12d3-a456-426614174000.exe"),
		).toBe(false);

		const key = buildAssignmentAudioKey("org-1", VALID_FILE_ID);
		expect(key).toBe(`assignment-audio/org-1/${VALID_FILE_ID}`);
		expect(isManagedAssignmentAudioKey(key)).toBe(true);
		expect(
			isManagedAssignmentAudioKey(`assignment-audio/org-1/../${VALID_FILE_ID}`),
		).toBe(false);
		expect(isManagedAssignmentAudioKey("library/t1/s1/audio.mp3")).toBe(false);
		expect(isManagedAssignmentAudioKey(null)).toBe(false);
	});

	test("assignmentPromptCreateSchema enforces real audio for ready listening and allows draft without audio", () => {
		const onlyName = assignmentPromptCreateSchema.safeParse(
			baseListeningCreate({ audioName: "fake-only-name.mp3", status: "ready" }),
		);
		expect(onlyName.success).toBe(false);
		if (!onlyName.success) {
			expect(onlyName.error.issues[0]?.path).toEqual(["audioName"]);
			expect(onlyName.error.issues[0]?.message).toBe(
				"audio required when ready",
			);
		}

		expect(
			assignmentPromptCreateSchema.safeParse(
				baseListeningCreate({ status: "draft", audioName: "" }),
			).success,
		).toBe(true);

		expect(
			assignmentPromptCreateSchema.safeParse(
				baseListeningCreate({
					audioName: "lesson.mp3",
					audioFileId: VALID_FILE_ID,
				}),
			).success,
		).toBe(true);

		expect(
			assignmentPromptCreateSchema.safeParse(
				baseListeningCreate({
					audioUrl: "https://www.listenaminute.com/a/art.mp3",
				}),
			).success,
		).toBe(true);

		expect(
			assignmentPromptCreateSchema.safeParse(
				baseListeningCreate({
					copyAudioFromPromptId: "prompt-source-1",
				}),
			).success,
		).toBe(true);
	});

	test("assignmentPromptCreateSchema rejects audioFileId and copyAudioFromPromptId on non-listening skills", () => {
		const readingWithFileId = assignmentPromptCreateSchema.safeParse({
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Reading",
			band: "7.0",
			source: "",
			prompt: "",
			passage: "<p>Passage</p>",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			audioFileId: VALID_FILE_ID,
			imageUrl: "",
			questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
			optionBank: [],
			note: "",
			status: "ready",
		});
		expect(readingWithFileId.success).toBe(false);

		const readingWithCopy = assignmentPromptCreateSchema.safeParse({
			skill: "reading",
			part: "p1",
			type: "tfng",
			title: "Reading",
			band: "7.0",
			source: "",
			prompt: "",
			passage: "<p>Passage</p>",
			intro: "",
			transcript: "",
			cueTopic: "",
			cuePoints: "",
			audioName: "",
			copyAudioFromPromptId: "prompt-source-1",
			imageUrl: "",
			questions: [{ stem: "Q1", opts: null, answer: "TRUE", alts: "" }],
			optionBank: [],
			note: "",
			status: "ready",
		});
		expect(readingWithCopy.success).toBe(false);
	});

	test("assignmentPromptUpdateSchema accepts audioFileId string/null and rejects copyAudioFromPromptId", () => {
		expect(
			assignmentPromptUpdateSchema.safeParse({ audioFileId: VALID_FILE_ID })
				.success,
		).toBe(true);
		expect(
			assignmentPromptUpdateSchema.safeParse({ audioFileId: null }).success,
		).toBe(true);
		expect(
			assignmentPromptUpdateSchema.safeParse({ audioFileId: "bad-id.mp3" })
				.success,
		).toBe(false);
		expect(
			assignmentPromptUpdateSchema.safeParse({
				copyAudioFromPromptId: "prompt-source-1",
			}).success,
		).toBe(false);

		expect(ASSIGNMENT_PROMPT_ERROR_CODES.INVALID_AUDIO_FILE).toBe(
			"INVALID_AUDIO_FILE",
		);
		expect(ASSIGNMENT_PROMPT_ERROR_CODES.AUDIO_STORAGE_UNAVAILABLE).toBe(
			"AUDIO_STORAGE_UNAVAILABLE",
		);
	});
});
