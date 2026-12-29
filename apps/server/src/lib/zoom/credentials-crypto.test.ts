import { describe, expect, it } from "vitest";
import {
	decryptZoomSecret,
	encryptZoomSecret,
	maskZoomSecretHint,
} from "./credentials-crypto";
import { ZoomIntegrationError } from "./zoom-client";

const MASTER_KEY = "test-master-secret-0123456789abcdef0123456789abcdef";

describe("Zoom credentials AES-256-GCM encryption", () => {
	it("mã hóa và giải mã round-trip chính xác với IV ngẫu nhiên mỗi lần", async () => {
		const secret = "zoom_client_secret_super_value_9f2a";
		const enc1 = await encryptZoomSecret(secret, MASTER_KEY);
		const enc2 = await encryptZoomSecret(secret, MASTER_KEY);

		expect(enc1).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
		expect(enc2).toMatch(/^v1:[A-Za-z0-9_-]+:[A-Za-z0-9_-]+$/);
		expect(enc1).not.toBe(enc2);
		expect(enc1).not.toContain(secret);

		expect(await decryptZoomSecret(enc1, MASTER_KEY)).toBe(secret);
		expect(await decryptZoomSecret(enc2, MASTER_KEY)).toBe(secret);
	});

	it("thất bại fail-closed khi sai master key hoặc ciphertext bị chỉnh sửa", async () => {
		const encrypted = await encryptZoomSecret("secret-xyz-1234", MASTER_KEY);
		await expect(
			decryptZoomSecret(encrypted, "wrong-master-key-0123456789abcdef"),
		).rejects.toBeInstanceOf(ZoomIntegrationError);

		const parts = encrypted.split(":");
		expect(parts).toHaveLength(3);
		const [version, iv, ct] = parts;
		if (!version || !iv || !ct) {
			throw new Error("Invalid encrypted secret format");
		}
		const tamperedCt = `${ct[0] === "A" ? "B" : "A"}${ct.slice(1)}`;
		expect(tamperedCt).not.toBe(ct);
		await expect(
			decryptZoomSecret(`${version}:${iv}:${tamperedCt}`, MASTER_KEY),
		).rejects.toBeInstanceOf(ZoomIntegrationError);

		await expect(
			decryptZoomSecret("v2:bad:format", MASTER_KEY),
		).rejects.toBeInstanceOf(ZoomIntegrationError);
	});

	it("fail-closed khi master key rỗng", async () => {
		await expect(encryptZoomSecret("abc", "   ")).rejects.toBeInstanceOf(
			ZoomIntegrationError,
		);
		await expect(decryptZoomSecret("v1:abc:def", "")).rejects.toBeInstanceOf(
			ZoomIntegrationError,
		);
	});

	it("tạo secret hint che toàn bộ phần đầu và chỉ giữ tối đa 4 ký tự cuối", () => {
		expect(maskZoomSecretHint("super-secret-9f2a")).toBe("••••9f2a");
		expect(maskZoomSecretHint("abcd")).toBe("••••abcd");
		expect(maskZoomSecretHint("abc")).toBe("••••");
		expect(maskZoomSecretHint("")).toBe("••••");
	});
});
