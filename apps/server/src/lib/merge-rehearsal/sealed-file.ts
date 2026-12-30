import {
	createCipheriv,
	createDecipheriv,
	hkdfSync,
	randomBytes,
} from "node:crypto";

/**
 * File của lần gộp thử: một dòng JSON đọc được, rồi IV, thẻ xác thực và nội dung mã
 * hóa AES-256-GCM. Artifact của repo công khai ai cũng tải được, nên dòng đọc được chỉ
 * nói file là gì; dòng đó cũng được xác thực, sửa một chữ là không mở được.
 */
const FILE_TYPE = "teacher-os-merge-trial";
const FILE_VERSION = 1;
const CIPHER = "aes-256-gcm";
const IV_BYTES = 12;
const TAG_BYTES = 16;
const LONGEST_HEADER = 512;
const NEW_LINE = 0x0a;
/** Khóa ngắn hơn có thể dò được từ file đã tải về. */
const SHORTEST_SECRET = 32;

export interface FileInfo {
	stage: string;
	kind: "snapshot" | "report";
	/** Thời điểm của bản chụp; rỗng với báo cáo. */
	label: string;
}

export interface TrialKeys {
	hash: Buffer;
	seal: Buffer;
}

/** Hai khóa riêng cho hai việc, từ khóa mà môi trường đã có sẵn. */
export function deriveTrialKeys(secret: string | undefined): TrialKeys {
	const master = secret?.trim() ?? "";
	if (master.length < SHORTEST_SECRET) {
		throw new Error(
			`BETTER_AUTH_SECRET is missing or shorter than ${SHORTEST_SECRET} characters.`,
		);
	}
	const derive = (purpose: string): Buffer =>
		Buffer.from(
			hkdfSync(
				"sha256",
				master,
				"teacher-os:merge-trial:salt:v1",
				`teacher-os:merge-trial:${purpose}:v1`,
				32,
			),
		);
	return { hash: derive("cell-hash"), seal: derive("aes-gcm") };
}

export function sealFile(
	{ seal }: TrialKeys,
	{ stage, kind, label }: FileInfo,
	text: string,
): Buffer {
	const header = Buffer.from(
		`${JSON.stringify({ type: FILE_TYPE, version: FILE_VERSION, stage, kind, label })}\n`,
	);
	const iv = randomBytes(IV_BYTES);
	const cipher = createCipheriv(CIPHER, seal, iv).setAAD(header);
	const sealed = [cipher.update(text, "utf8"), cipher.final()];
	return Buffer.concat([header, iv, cipher.getAuthTag(), ...sealed]);
}

function readHeader(header: Buffer): Record<string, unknown> {
	try {
		const parsed: unknown = JSON.parse(new TextDecoder().decode(header));
		if (typeof parsed === "object" && parsed !== null) {
			return parsed as Record<string, unknown>;
		}
	} catch {
		// File lạ: nơi gọi báo lỗi chung, không in nội dung của nó ra.
	}
	return {};
}

/** Mở file và kiểm tra đó đúng là file đang cần. */
export function openFile(
	{ seal }: TrialKeys,
	expected: FileInfo,
	file: Buffer,
): string {
	const end = file.subarray(0, LONGEST_HEADER).indexOf(NEW_LINE) + 1;
	const header = file.subarray(0, end);
	const { type, version, ...info } = readHeader(header);
	const body = file.subarray(end);
	if (type !== FILE_TYPE || body.length < IV_BYTES + TAG_BYTES) {
		throw new Error("This is not a merge trial file, or it was cut short.");
	}
	if (version !== FILE_VERSION) {
		throw new Error("This merge trial file has another version.");
	}
	for (const name of ["stage", "kind", "label"] as const) {
		if (info[name] !== expected[name]) {
			throw new Error(
				`Expected a file with ${name} "${expected[name]}", but this one has another ${name}.`,
			);
		}
	}
	const decipher = createDecipheriv(CIPHER, seal, body.subarray(0, IV_BYTES), {
		authTagLength: TAG_BYTES,
	});
	decipher.setAAD(header);
	decipher.setAuthTag(body.subarray(IV_BYTES, IV_BYTES + TAG_BYTES));
	try {
		return Buffer.concat([
			decipher.update(body.subarray(IV_BYTES + TAG_BYTES)),
			decipher.final(),
		]).toString("utf8");
	} catch {
		throw new Error(
			"Cannot decrypt the file: BETTER_AUTH_SECRET is not the one it was written with, or the file was changed.",
		);
	}
}
