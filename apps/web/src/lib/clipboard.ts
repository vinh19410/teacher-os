export type ClipboardCopyResult = "copied" | "blocked" | "unsupported";

export async function copyTextToClipboard(
	text: string,
): Promise<ClipboardCopyResult> {
	const clipboard =
		typeof navigator !== "undefined" ? navigator.clipboard : undefined;
	if (!clipboard || typeof clipboard.writeText !== "function") {
		return "unsupported";
	}
	try {
		await clipboard.writeText(text);
		return "copied";
	} catch {
		return "blocked";
	}
}
