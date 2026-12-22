import type { CallToolResult } from "@modelcontextprotocol/server";
import type { Mailer } from "@teacher-os/auth/mail/mailer";
import type * as z from "zod/v4";
import type { Db } from "../../app";
import type { MediaStore } from "../media-store";
import type { VocabAudioGenerator } from "../vocab/audio-generator";

export const CHARACTER_LIMIT = 25_000;

export interface TeacherMcpDeps {
	getDb(): Db;
	appOrigin?: string;
	now?: () => Date;
	mailer?: Mailer;
	studentOrigin?: string;
	getMediaStore?(): MediaStore | undefined;
	getVocabAudioGenerator?(): VocabAudioGenerator | undefined;
	runInBackground?: (promise: Promise<unknown>) => void;
	notificationRetryDelaysMs?: number[];
	notificationSendIntervalMs?: number;
}

export interface TeacherMcpUrls {
	previewPrompt: (id: string) => string;
	editPrompt: (id: string) => string;
	bankList: string;
	testBuilder: (id: string) => string;
	vocabBank: string;
	classDetail: (id: string) => string;
	classAssignments: (id: string) => string;
}

export function buildTeacherUrls(
	appOrigin: string | undefined,
): TeacherMcpUrls {
	const base = (appOrigin ?? "").trim().replace(/\/+$/, "") || "/teacher";
	return {
		previewPrompt: (id: string) =>
			`${base}/assignments/preview?id=${encodeURIComponent(id)}`,
		editPrompt: (id: string) =>
			`${base}/assignments/new?promptId=${encodeURIComponent(id)}`,
		bankList: `${base}/assignments`,
		testBuilder: (id: string) =>
			`${base}/assignments/tests/${encodeURIComponent(id)}`,
		vocabBank: `${base}/vocab`,
		classDetail: (id: string) => `${base}/classes/${encodeURIComponent(id)}`,
		classAssignments: (id: string) =>
			`${base}/classes/${encodeURIComponent(id)}?tab=assignments`,
	};
}

export function jsonToolResult<T extends Record<string, unknown>>(
	output: T,
): CallToolResult {
	return {
		content: [{ type: "text", text: JSON.stringify(output) }],
		structuredContent: output,
	};
}

export function toolError(message: string): CallToolResult {
	return {
		content: [{ type: "text", text: message }],
		isError: true,
	};
}

export function formatZodIssues(issues: readonly z.core.$ZodIssue[]): string {
	return issues
		.map((issue) => {
			const path = issue.path.length > 0 ? issue.path.join(".") : "(root)";
			return `${path}: ${issue.message}`;
		})
		.join("; ");
}

export function shrinkPageToLimit<T>(
	items: T[],
	buildPage: (slice: T[]) => Record<string, unknown>,
): Record<string, unknown> {
	let current = items;
	while (
		current.length > 1 &&
		JSON.stringify(buildPage(current)).length > CHARACTER_LIMIT
	) {
		current = current.slice(0, Math.floor(current.length / 2));
	}
	return buildPage(current);
}
