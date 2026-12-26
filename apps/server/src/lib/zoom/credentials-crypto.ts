import { ZOOM_ERROR_CODES } from "@teacher-os/api/contracts";
import { ZoomIntegrationError } from "./zoom-client";

const ENCRYPTION_VERSION = "v1";
const HKDF_SALT = new TextEncoder().encode(
	"teacher-os:zoom-credentials:salt:v1",
);
const HKDF_INFO = new TextEncoder().encode(
	"teacher-os:zoom-credentials:aes-gcm:v1",
);
const IV_BYTES = 12;

function toBase64Url(bytes: Uint8Array): string {
	let bin = "";
	for (let i = 0; i < bytes.length; i += 1) {
		bin += String.fromCharCode(bytes[i] ?? 0);
	}
	return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/g, "");
}

function fromBase64Url(encoded: string): Uint8Array {
	const normalized = encoded.replace(/-/g, "+").replace(/_/g, "/");
	const padLen = (4 - (normalized.length % 4)) % 4;
	const padded = normalized + "=".repeat(padLen);
	const bin = atob(padded);
	const out = new Uint8Array(bin.length);
	for (let i = 0; i < bin.length; i += 1) {
		out[i] = bin.charCodeAt(i);
	}
	return out;
}

/**
 * Derive khóa AES-256-GCM 256-bit bằng HKDF-SHA256 từ master secret
 * (`ZOOM_CREDENTIALS_ENCRYPTION_KEY` hoặc `BETTER_AUTH_SECRET`).
 */
export async function deriveZoomAesKey(
	masterSecret: string,
): Promise<CryptoKey> {
	const trimmed = masterSecret.trim();
	if (!trimmed) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Thiếu khóa mã hóa thông tin Zoom trên máy chủ.",
			503,
		);
	}
	const keyMaterial = await crypto.subtle.importKey(
		"raw",
		new TextEncoder().encode(trimmed),
		"HKDF",
		false,
		["deriveKey"],
	);
	return crypto.subtle.deriveKey(
		{
			name: "HKDF",
			hash: "SHA-256",
			salt: HKDF_SALT,
			info: HKDF_INFO,
		},
		keyMaterial,
		{ name: "AES-GCM", length: 256 },
		false,
		["encrypt", "decrypt"],
	);
}

/** Mã hóa `clientSecret` theo định dạng `v1:<iv_b64url>:<ciphertext_b64url>`. */
export async function encryptZoomSecret(
	plaintext: string,
	masterSecret: string,
): Promise<string> {
	const key = await deriveZoomAesKey(masterSecret);
	const iv = crypto.getRandomValues(new Uint8Array(IV_BYTES));
	const data = new TextEncoder().encode(plaintext);
	const encrypted = new Uint8Array(
		await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, data),
	);
	return `${ENCRYPTION_VERSION}:${toBase64Url(iv)}:${toBase64Url(encrypted)}`;
}

/** Giải mã `clientSecretEncrypted` (`v1:...`). Ném `ZoomIntegrationError` nếu sai khóa hoặc bị sửa. */
export async function decryptZoomSecret(
	encoded: string,
	masterSecret: string,
): Promise<string> {
	const parts = encoded.split(":");
	if (parts.length !== 3 || parts[0] !== ENCRYPTION_VERSION) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Định dạng secret Zoom đã mã hóa không hợp lệ.",
			500,
		);
	}
	const key = await deriveZoomAesKey(masterSecret);
	let iv: Uint8Array;
	let ciphertext: Uint8Array;
	try {
		iv = fromBase64Url(parts[1] ?? "");
		ciphertext = fromBase64Url(parts[2] ?? "");
	} catch {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Không giải mã được secret Zoom (dữ liệu hỏng).",
			500,
		);
	}
	if (iv.byteLength !== IV_BYTES || ciphertext.byteLength === 0) {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Độ dài dữ liệu mã hóa secret Zoom không hợp lệ.",
			500,
		);
	}
	try {
		const decrypted = await crypto.subtle.decrypt(
			{
				name: "AES-GCM",
				iv: iv as BufferSource,
			},
			key,
			ciphertext as BufferSource,
		);
		return new TextDecoder().decode(decrypted);
	} catch {
		throw new ZoomIntegrationError(
			ZOOM_ERROR_CODES.INVALID_CONFIG,
			"Không giải mã được secret Zoom (khóa mã hóa không khớp).",
			500,
		);
	}
}

/** Tạo gợi ý hiển thị an toàn (chỉ giữ tối đa 4 ký tự cuối). */
export function maskZoomSecretHint(plaintext: string): string {
	const trimmed = plaintext.trim();
	if (trimmed.length < 4) return "••••";
	return `••••${trimmed.slice(-4)}`;
}
