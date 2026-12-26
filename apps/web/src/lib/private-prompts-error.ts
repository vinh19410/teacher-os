import {
	PRIVATE_PROMPTS_CODE,
	type PrivatePromptRef,
	type PrivatePromptsErrorResponse,
} from "@teacher-os/api/contracts";
import { isHttpError } from "./kernel-load-state";

function isPromptRef(value: unknown): value is PrivatePromptRef {
	if (typeof value !== "object" || value === null) return false;
	const { id, title } = value as Record<string, unknown>;
	return typeof id === "string" && typeof title === "string";
}

/** Thân lỗi 409 khi nội dung kho chung còn chứa đề riêng; thân khác trả `undefined`. */
export function parsePrivatePromptsError(
	body: unknown,
): PrivatePromptsErrorResponse | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { error, code, privatePrompts } = body as Record<string, unknown>;
	if (
		code !== PRIVATE_PROMPTS_CODE ||
		typeof error !== "string" ||
		!Array.isArray(privatePrompts)
	) {
		return undefined;
	}
	return { error, code, privatePrompts: privatePrompts.filter(isPromptRef) };
}

/** Lời giải thích của máy chủ kèm tên các đề phải chia sẻ trước. */
export function privatePromptsMessage(error: unknown): string | null {
	const refusal = isHttpError(error) ? error.privatePrompts : undefined;
	if (!refusal) return null;
	const titles = refusal.privatePrompts
		.map((prompt) => `“${prompt.title}”`)
		.join(", ");
	return titles ? `${refusal.error} Đề cần chia sẻ: ${titles}.` : refusal.error;
}
