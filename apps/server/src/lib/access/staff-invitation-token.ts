const TOKEN_BYTES = 32;
/** 32 byte ngẫu nhiên viết bằng base64url, không có ký tự đệm. */
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

export function createStaffInvitationToken(): string {
	const bytes = crypto.getRandomValues(new Uint8Array(TOKEN_BYTES));
	return btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");
}

export function isStaffInvitationToken(value: string): boolean {
	return TOKEN_PATTERN.test(value);
}

/**
 * Token có đủ 256 bit ngẫu nhiên nên SHA-256 không cần muối: tra theo giá trị
 * băm không để lộ token qua thời gian phản hồi hay qua bản sao cơ sở dữ liệu.
 */
export async function hashStaffInvitationToken(token: string): Promise<string> {
	const digest = await crypto.subtle.digest(
		"SHA-256",
		new TextEncoder().encode(token),
	);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, "0"),
	).join("");
}
