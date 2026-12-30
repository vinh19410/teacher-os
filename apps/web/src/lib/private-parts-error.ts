import {
	PRIVATE_MATERIALS_CODE,
	PRIVATE_PROMPTS_CODE,
	type PrivateMaterialsErrorResponse,
	type PrivatePromptsErrorResponse,
} from "@teacher-os/api/contracts";
import { isHttpError } from "./kernel-load-state";

/** Một nội dung riêng nằm trong nội dung khác: chỉ cần mở được và gọi tên. */
interface PrivatePart {
	id: string;
	title: string;
}

function isPrivatePart(value: unknown): value is PrivatePart {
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
	return { error, code, privatePrompts: privatePrompts.filter(isPrivatePart) };
}

/** Thân lỗi 409 khi giáo trình còn gắn tài liệu riêng; thân khác trả `undefined`. */
export function parsePrivateMaterialsError(
	body: unknown,
): PrivateMaterialsErrorResponse | undefined {
	if (typeof body !== "object" || body === null) return undefined;
	const { error, code, privateMaterials } = body as Record<string, unknown>;
	if (
		code !== PRIVATE_MATERIALS_CODE ||
		typeof error !== "string" ||
		!Array.isArray(privateMaterials)
	) {
		return undefined;
	}
	return {
		error,
		code,
		privateMaterials: privateMaterials.filter(isPrivatePart),
	};
}

function withTitles(error: string, lead: string, parts: PrivatePart[]): string {
	const titles = parts.map((part) => `“${part.title}”`).join(", ");
	return titles ? `${error} ${lead}: ${titles}.` : error;
}

/** Lời giải thích của máy chủ kèm tên các đề phải chia sẻ trước. */
export function privatePromptsMessage(error: unknown): string | null {
	const refusal = isHttpError(error) ? error.privatePrompts : undefined;
	if (!refusal) return null;
	return withTitles(refusal.error, "Đề cần chia sẻ", refusal.privatePrompts);
}

/** Như trên, cho mọi loại nội dung riêng có thể nằm bên trong. */
export function privatePartsMessage(error: unknown): string | null {
	const refusal = isHttpError(error) ? error.privateMaterials : undefined;
	if (!refusal) return privatePromptsMessage(error);
	return withTitles(
		refusal.error,
		"Tài liệu cần chia sẻ",
		refusal.privateMaterials,
	);
}
