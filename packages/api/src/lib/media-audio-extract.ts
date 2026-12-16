import { SPEAKING_AUDIO_MAX_BYTES } from "../contracts";
import {
	matchesQuizMediaMagic,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
} from "./media-magic";

export type ExtractedAudioMime =
	| "audio/mp4"
	| "audio/webm"
	| "audio/wav"
	| "audio/mpeg";

export type AudioExtractFailureCode =
	| "no_audio_track"
	| "audio_too_large"
	| "unsupported_container"
	| "corrupt_container"
	| "aborted";

export type AudioExtractContainerKind = "mp4" | "quicktime" | "fmp4" | "webm";

export interface RandomAccessMediaSource {
	/** Tổng kích thước file (byte) biết trước. */
	readonly size: number;
	/**
	 * `true` nếu `readRange` gần như miễn phí (Browser `File.slice` hoặc `Uint8Array`);
	 * `false`/undefined nếu mỗi `readRange` tốn 1 network subrequest (Cloudflare R2).
	 */
	readonly cheapRangeReads?: boolean;
	/** Đọc chính xác `[offset, offset + length)` (clamp không vượt EOF). */
	readRange(
		offset: number,
		length: number,
		signal?: AbortSignal,
	): Promise<Uint8Array>;
	/** Mở stream đọc tuần tự từ `offset` (mặc định `0`) đến EOF. */
	openStream(
		offset?: number,
		signal?: AbortSignal,
	): Promise<ReadableStream<Uint8Array>>;
}

export interface ExtractAudioOptions {
	mimeHint?: string | null;
	/** Mặc định `SPEAKING_AUDIO_MAX_BYTES` (25 MB). */
	maxOutputBytes?: number;
	/** Trần dung lượng metadata (`moov` / `moof` / `Tracks`), mặc định 8 MB. */
	maxMetadataBytes?: number;
	signal?: AbortSignal;
}

export type AudioExtractResult =
	| {
			ok: true;
			bytes: Uint8Array<ArrayBuffer>;
			mime: ExtractedAudioMime;
			extension: "m4a" | "webm" | "wav" | "mp3";
			sourceContainer: AudioExtractContainerKind;
			audioCodec: string;
	  }
	| {
			ok: false;
			code: AudioExtractFailureCode;
			reason: string;
			extractedSize?: number;
	  };

const DEFAULT_MAX_METADATA_BYTES = 8 * 1024 * 1024;
const MAX_TOP_LEVEL_BOXES = 4_096;
const MAX_BOX_DEPTH = 16;
const MAX_AUDIO_SAMPLES = 2_000_000;
const MAX_CHUNKS = 500_000;
const MAX_EBML_ELEMENTS = 1_000_000;
const MAX_BLOCK_GROUP_BYTES = 1024 * 1024;
const MAX_SUBREQUEST_BATCHES = 12;
const BROWSER_GAP_MERGE_BYTES = 64 * 1024;
const WORKER_GAP_MERGE_BYTES = 128 * 1024;
const MAX_COALESCE_BATCH_BYTES = 2 * 1024 * 1024;

const BANNED_IMAGE_FTYP_BRANDS: Readonly<Record<string, true>> = {
	heic: true,
	heix: true,
	hevc: true,
	hevx: true,
	mif1: true,
	msf1: true,
	avif: true,
	avis: true,
	"jp2 ": true,
};

const LEGACY_QT_START_ATOMS: Readonly<Record<string, true>> = {
	wide: true,
	moov: true,
	mdat: true,
	free: true,
	skip: true,
	pnot: true,
	junk: true,
};

const SKIPPABLE_TOP_LEVEL_BOXES: Readonly<Record<string, true>> = {
	mdat: true,
	free: true,
	skip: true,
	wide: true,
	junk: true,
	pnot: true,
};

const PCM_FOURCCS: Readonly<Record<string, true>> = {
	sowt: true,
	twos: true,
	lpcm: true,
	"raw ": true,
	in24: true,
	in32: true,
	fl32: true,
};

const MP3_FOURCCS: Readonly<Record<string, true>> = {
	".mp3": true,
	"mp3 ": true,
	"ms\x00U": true,
};

class ExtractError extends Error {
	readonly code: AudioExtractFailureCode;
	readonly extractedSize?: number;

	constructor(
		code: AudioExtractFailureCode,
		message: string,
		extractedSize?: number,
	) {
		super(message);
		this.name = "ExtractError";
		this.code = code;
		this.extractedSize = extractedSize;
	}
}

function throwIfAborted(signal?: AbortSignal): void {
	if (signal?.aborted) {
		throw new ExtractError("aborted", "extraction aborted");
	}
}

function isAbortLike(error: unknown, signal?: AbortSignal): boolean {
	if (signal?.aborted) return true;
	if (error instanceof ExtractError && error.code === "aborted") return true;
	if (error instanceof DOMException && error.name === "AbortError") return true;
	if (
		error instanceof Error &&
		(error.name === "AbortError" || error.name === "TimeoutError")
	) {
		return true;
	}
	return false;
}

export function createBlobMediaSource(blob: Blob): RandomAccessMediaSource {
	return {
		size: blob.size,
		cheapRangeReads: true,
		async readRange(offset, length, signal) {
			throwIfAborted(signal);
			const start = Math.max(0, Math.min(offset, blob.size));
			const end = Math.max(start, Math.min(start + length, blob.size));
			const buf = await blob.slice(start, end).arrayBuffer();
			throwIfAborted(signal);
			return new Uint8Array(buf);
		},
		async openStream(offset, signal) {
			throwIfAborted(signal);
			const start = Math.max(0, Math.min(offset ?? 0, blob.size));
			return blob.slice(start).stream() as ReadableStream<Uint8Array>;
		},
	};
}

export function createBytesMediaSource(
	bytes: Uint8Array,
): RandomAccessMediaSource {
	return {
		size: bytes.byteLength,
		cheapRangeReads: true,
		async readRange(offset, length, signal) {
			throwIfAborted(signal);
			const start = Math.max(0, Math.min(offset, bytes.byteLength));
			const end = Math.max(start, Math.min(start + length, bytes.byteLength));
			return bytes.subarray(start, end);
		},
		async openStream(offset, signal) {
			throwIfAborted(signal);
			const start = Math.max(0, Math.min(offset ?? 0, bytes.byteLength));
			return new ReadableStream<Uint8Array>({
				start(controller) {
					if (start < bytes.byteLength) {
						controller.enqueue(bytes.subarray(start));
					}
					controller.close();
				},
			});
		},
	};
}

// ─── Binary Primitive Helpers ─────────────────────────────────────────────────

function readUint16BE(buf: Uint8Array, offset: number): number {
	return (((buf[offset] ?? 0) << 8) | (buf[offset + 1] ?? 0)) >>> 0;
}

function readUint24BE(buf: Uint8Array, offset: number): number {
	return (
		(((buf[offset] ?? 0) << 16) |
			((buf[offset + 1] ?? 0) << 8) |
			(buf[offset + 2] ?? 0)) >>>
		0
	);
}

function readUint32BE(buf: Uint8Array, offset: number): number {
	return (
		(((buf[offset] ?? 0) << 24) |
			((buf[offset + 1] ?? 0) << 16) |
			((buf[offset + 2] ?? 0) << 8) |
			(buf[offset + 3] ?? 0)) >>>
		0
	);
}

function readInt32BE(buf: Uint8Array, offset: number): number {
	return (
		((buf[offset] ?? 0) << 24) |
		((buf[offset + 1] ?? 0) << 16) |
		((buf[offset + 2] ?? 0) << 8) |
		(buf[offset + 3] ?? 0)
	);
}

function readUint64Safe(buf: Uint8Array, offset: number): number {
	const hi = readUint32BE(buf, offset);
	const lo = readUint32BE(buf, offset + 4);
	const value = hi * 0x1_0000_0000 + lo;
	if (!Number.isSafeInteger(value)) {
		throw new ExtractError(
			"corrupt_container",
			"64-bit integer exceeds safe range",
		);
	}
	return value;
}

function readFloat64BE(buf: Uint8Array, offset: number): number {
	const view = new DataView(buf.buffer, buf.byteOffset, buf.byteLength);
	return view.getFloat64(offset, false);
}

function readFourCC(buf: Uint8Array, offset: number): string {
	return String.fromCharCode(
		buf[offset] ?? 0,
		buf[offset + 1] ?? 0,
		buf[offset + 2] ?? 0,
		buf[offset + 3] ?? 0,
	);
}

function writeUint16BE(buf: Uint8Array, offset: number, val: number): void {
	buf[offset] = (val >>> 8) & 0xff;
	buf[offset + 1] = val & 0xff;
}

function writeUint32BE(buf: Uint8Array, offset: number, val: number): void {
	buf[offset] = (val >>> 24) & 0xff;
	buf[offset + 1] = (val >>> 16) & 0xff;
	buf[offset + 2] = (val >>> 8) & 0xff;
	buf[offset + 3] = val & 0xff;
}

function writeFourCC(buf: Uint8Array, offset: number, fourcc: string): void {
	for (let i = 0; i < 4; i += 1) {
		buf[offset + i] = fourcc.charCodeAt(i) & 0xff;
	}
}

function concatUint8Arrays(
	parts: readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
	let total = 0;
	for (const p of parts) {
		total += p.byteLength;
	}
	const out = new Uint8Array(total);
	let offset = 0;
	for (const p of parts) {
		out.set(p, offset);
		offset += p.byteLength;
	}
	return out;
}

function makeBox(
	type: string,
	payload: Uint8Array | readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
	const body = Array.isArray(payload)
		? concatUint8Arrays(payload)
		: (payload as Uint8Array);
	const out = new Uint8Array(8 + body.byteLength);
	writeUint32BE(out, 0, out.byteLength);
	writeFourCC(out, 4, type);
	out.set(body, 8);
	return out;
}

function makeFullBox(
	type: string,
	version: number,
	flags: number,
	payload: Uint8Array | readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
	const header = new Uint8Array(4);
	header[0] = version & 0xff;
	header[1] = (flags >>> 16) & 0xff;
	header[2] = (flags >>> 8) & 0xff;
	header[3] = flags & 0xff;
	const parts = Array.isArray(payload)
		? [header, ...(payload as readonly Uint8Array[])]
		: [header, payload as Uint8Array];
	return makeBox(type, parts);
}

// ─── Stream Byte Reader (supports peek + zero-alloc skip) ─────────────────────

class StreamByteReader {
	private readonly reader: ReadableStreamDefaultReader<Uint8Array>;
	private readonly signal?: AbortSignal;
	private current: Uint8Array = new Uint8Array(0);
	private pos = 0;
	private eofReached = false;
	public bytesRead = 0;

	constructor(stream: ReadableStream<Uint8Array>, signal?: AbortSignal) {
		this.reader = stream.getReader();
		this.signal = signal;
	}

	async close(): Promise<void> {
		try {
			await this.reader.cancel();
		} catch {
			// Ignore stream cancel errors during cleanup.
		}
	}

	private async ensureAvailable(needed: number): Promise<boolean> {
		while (this.current.byteLength - this.pos < needed) {
			throwIfAborted(this.signal);
			if (this.eofReached) return false;
			const { value, done } = await this.reader.read();
			throwIfAborted(this.signal);
			if (done || !value) {
				this.eofReached = true;
				return false;
			}
			if (value.byteLength === 0) continue;
			const remaining = this.current.byteLength - this.pos;
			if (remaining === 0) {
				this.current = value;
				this.pos = 0;
			} else {
				const merged = new Uint8Array(remaining + value.byteLength);
				merged.set(this.current.subarray(this.pos), 0);
				merged.set(value, remaining);
				this.current = merged;
				this.pos = 0;
			}
		}
		return true;
	}

	async isEof(): Promise<boolean> {
		const hasOne = await this.ensureAvailable(1);
		return !hasOne;
	}

	async peek(length: number): Promise<Uint8Array> {
		await this.ensureAvailable(length);
		const avail = Math.min(length, this.current.byteLength - this.pos);
		return this.current.subarray(this.pos, this.pos + avail);
	}

	async readExact(length: number): Promise<Uint8Array<ArrayBuffer>> {
		if (length === 0) return new Uint8Array(0);
		const ok = await this.ensureAvailable(length);
		if (!ok) {
			throw new ExtractError("corrupt_container", "unexpected EOF in stream");
		}
		const slice = new Uint8Array(length);
		slice.set(this.current.subarray(this.pos, this.pos + length));
		this.pos += length;
		this.bytesRead += length;
		return slice;
	}

	async readUpTo(length: number): Promise<Uint8Array<ArrayBuffer>> {
		if (length === 0) return new Uint8Array(0);
		await this.ensureAvailable(length);
		const take = Math.min(length, this.current.byteLength - this.pos);
		const out = new Uint8Array(take);
		out.set(this.current.subarray(this.pos, this.pos + take));
		this.pos += take;
		this.bytesRead += take;
		return out;
	}

	async skipExact(length: number): Promise<void> {
		let remaining = length;
		while (remaining > 0) {
			throwIfAborted(this.signal);
			const avail = this.current.byteLength - this.pos;
			if (avail > 0) {
				const take = Math.min(avail, remaining);
				this.pos += take;
				this.bytesRead += take;
				remaining -= take;
				continue;
			}
			if (this.eofReached) {
				throw new ExtractError(
					"corrupt_container",
					"unexpected EOF while skipping bytes",
				);
			}
			const { value, done } = await this.reader.read();
			throwIfAborted(this.signal);
			if (done || !value) {
				this.eofReached = true;
				throw new ExtractError(
					"corrupt_container",
					"unexpected EOF while skipping bytes",
				);
			}
			if (value.byteLength === 0) continue;
			this.current = value;
			this.pos = 0;
		}
	}
}

// ─── ISO BMFF / QuickTime Structures ──────────────────────────────────────────

interface BoxSlice {
	type: string;
	offset: number;
	headerSize: number;
	size: number;
	payloadStart: number;
	payloadEnd: number;
}

function iterateChildBoxes(
	buf: Uint8Array,
	start: number,
	end: number,
	onBox: (box: BoxSlice) => void,
	allowNullTerminator = false,
): void {
	let cursor = start;
	let count = 0;
	while (cursor + 8 <= end) {
		count += 1;
		if (count > MAX_TOP_LEVEL_BOXES) {
			throw new ExtractError("corrupt_container", "too many nested boxes");
		}
		const rawSize = readUint32BE(buf, cursor);
		const type = readFourCC(buf, cursor + 4);
		if (allowNullTerminator && rawSize === 8 && type === "\0\0\0\0") {
			break;
		}
		if (allowNullTerminator && rawSize === 0) {
			break;
		}
		let boxSize: number;
		let headerSize = 8;
		if (rawSize === 0) {
			boxSize = end - cursor;
		} else if (rawSize === 1) {
			if (cursor + 16 > end) {
				throw new ExtractError("corrupt_container", "truncated largesize box");
			}
			boxSize = readUint64Safe(buf, cursor + 8);
			headerSize = 16;
		} else if (rawSize >= 8) {
			boxSize = rawSize;
		} else {
			throw new ExtractError("corrupt_container", "invalid box size < 8");
		}
		if (boxSize < headerSize || cursor + boxSize > end) {
			throw new ExtractError("corrupt_container", "child box out of bounds");
		}
		const nextCursor = cursor + boxSize;
		if (nextCursor <= cursor) {
			throw new ExtractError("corrupt_container", "box cursor stalled");
		}
		onBox({
			type,
			offset: cursor,
			headerSize,
			size: boxSize,
			payloadStart: cursor + headerSize,
			payloadEnd: nextCursor,
		});
		cursor = nextCursor;
	}
}

interface ParsedEsds {
	objectTypeIndication: number;
	streamType: number;
	bufferSizeDB: number;
	maxBitrate: number;
	avgBitrate: number;
	decoderSpecificInfo: Uint8Array | null;
}

function readDescriptorLength(
	buf: Uint8Array,
	pos: number,
	end: number,
): { length: number; nextPos: number } {
	let len = 0;
	let count = 0;
	let p = pos;
	while (p < end && count < 4) {
		const b = buf[p] ?? 0;
		p += 1;
		count += 1;
		len = (len << 7) | (b & 0x7f);
		if ((b & 0x80) === 0) {
			return { length: len, nextPos: p };
		}
	}
	throw new ExtractError(
		"unsupported_container",
		"invalid ESDS descriptor length",
	);
}

function encodeDescriptor(
	tag: number,
	body: Uint8Array,
): Uint8Array<ArrayBuffer> {
	const len = body.byteLength;
	const lenBytes: number[] = [];
	if (len < 0x80) {
		lenBytes.push(len);
	} else {
		// 4-byte base-128 size encoding for larger payloads
		lenBytes.push(
			((len >>> 21) & 0x7f) | 0x80,
			((len >>> 14) & 0x7f) | 0x80,
			((len >>> 7) & 0x7f) | 0x80,
			len & 0x7f,
		);
	}
	const out = new Uint8Array(1 + lenBytes.length + len);
	out[0] = tag;
	for (let i = 0; i < lenBytes.length; i += 1) {
		out[1 + i] = lenBytes[i] ?? 0;
	}
	out.set(body, 1 + lenBytes.length);
	return out;
}

function parseEsdsBox(payload: Uint8Array): ParsedEsds {
	if (payload.byteLength < 8) {
		throw new ExtractError("unsupported_container", "esds box too short");
	}
	let p = 4; // skip FullBox version + flags
	const end = payload.byteLength;
	if (payload[p] !== 0x03) {
		throw new ExtractError("unsupported_container", "missing ES_Descriptor");
	}
	p += 1;
	const esLenInfo = readDescriptorLength(payload, p, end);
	p = esLenInfo.nextPos;
	const esEnd = Math.min(end, p + esLenInfo.length);
	if (p + 3 > esEnd) {
		throw new ExtractError("unsupported_container", "truncated ES_Descriptor");
	}
	const esFlags = payload[p + 2] ?? 0;
	p += 3;
	if ((esFlags & 0x80) !== 0) p += 2;
	if ((esFlags & 0x40) !== 0) {
		if (p >= esEnd) {
			throw new ExtractError(
				"unsupported_container",
				"truncated ES_Descriptor URL",
			);
		}
		const urlLen = payload[p] ?? 0;
		p += 1 + urlLen;
	}
	if ((esFlags & 0x20) !== 0) p += 2;

	while (p < esEnd) {
		const tag = payload[p] ?? 0;
		p += 1;
		const lenInfo = readDescriptorLength(payload, p, esEnd);
		p = lenInfo.nextPos;
		const childEnd = Math.min(esEnd, p + lenInfo.length);
		if (tag === 0x04) {
			if (p + 13 > childEnd) {
				throw new ExtractError(
					"unsupported_container",
					"truncated DecoderConfigDescriptor",
				);
			}
			const objectTypeIndication = payload[p] ?? 0;
			const streamType = payload[p + 1] ?? 0x15;
			const bufferSizeDB = readUint24BE(payload, p + 2);
			const maxBitrate = readUint32BE(payload, p + 5);
			const avgBitrate = readUint32BE(payload, p + 9);
			let dp = p + 13;
			let decoderSpecificInfo: Uint8Array | null = null;
			while (dp < childEnd) {
				const subTag = payload[dp] ?? 0;
				dp += 1;
				const subLen = readDescriptorLength(payload, dp, childEnd);
				dp = subLen.nextPos;
				const subEnd = Math.min(childEnd, dp + subLen.length);
				if (subTag === 0x05) {
					decoderSpecificInfo = payload.slice(dp, subEnd);
					break;
				}
				dp = subEnd;
			}
			return {
				objectTypeIndication,
				streamType,
				bufferSizeDB,
				maxBitrate,
				avgBitrate,
				decoderSpecificInfo,
			};
		}
		p = childEnd;
	}
	throw new ExtractError(
		"unsupported_container",
		"missing DecoderConfigDescriptor in esds",
	);
}

function buildNormalizedEsdsBox(esds: ParsedEsds): Uint8Array<ArrayBuffer> {
	const dcdFixed = new Uint8Array(13);
	dcdFixed[0] = esds.objectTypeIndication;
	dcdFixed[1] = esds.streamType || 0x15;
	dcdFixed[2] = (esds.bufferSizeDB >>> 16) & 0xff;
	dcdFixed[3] = (esds.bufferSizeDB >>> 8) & 0xff;
	dcdFixed[4] = esds.bufferSizeDB & 0xff;
	writeUint32BE(dcdFixed, 5, esds.maxBitrate);
	writeUint32BE(dcdFixed, 9, esds.avgBitrate);

	const dcdBody = esds.decoderSpecificInfo
		? concatUint8Arrays([
				dcdFixed,
				encodeDescriptor(0x05, esds.decoderSpecificInfo),
			])
		: dcdFixed;
	const dcd = encodeDescriptor(0x04, dcdBody);
	const slConfig = encodeDescriptor(0x06, new Uint8Array([0x02]));
	const esHeader = new Uint8Array([0x00, 0x01, 0x00]); // ES_ID=1, flags=0
	const esDesc = encodeDescriptor(
		0x03,
		concatUint8Arrays([esHeader, dcd, slConfig]),
	);
	return makeFullBox("esds", 0, 0, esDesc);
}

type AudioTrackKind = "mp4_sample_entry" | "raw_mp3" | "pcm";

interface NormalizedAudioFormat {
	kind: AudioTrackKind;
	codec: string;
	outputMime: ExtractedAudioMime;
	outputExtension: "m4a" | "mp3" | "wav";
	normalizedSampleEntry?: Uint8Array<ArrayBuffer>;
	channels: number;
	bitsPerSample: number;
	sampleRate: number;
	pcmFormat?: {
		fourcc: string;
		isFloat: boolean;
		isBigEndian: boolean;
		isSigned: boolean;
		bytesPerFrame: number;
	};
}

function findChildBoxRecursiveInWave(
	buf: Uint8Array,
	start: number,
	end: number,
	targetType: string,
): Uint8Array | null {
	let direct: Uint8Array | null = null;
	let waveSlice: BoxSlice | null = null;
	iterateChildBoxes(
		buf,
		start,
		end,
		(child) => {
			if (child.type === targetType && !direct) {
				direct = buf.slice(child.payloadStart, child.payloadEnd);
			} else if (child.type === "wave" && !waveSlice) {
				waveSlice = child;
			}
		},
		true,
	);
	if (direct) return direct;
	if (waveSlice) {
		const w = waveSlice as BoxSlice;
		let insideWave: Uint8Array | null = null;
		iterateChildBoxes(
			buf,
			w.payloadStart,
			w.payloadEnd,
			(child) => {
				if (child.type === targetType && !insideWave) {
					insideWave = buf.slice(child.payloadStart, child.payloadEnd);
				}
			},
			true,
		);
		if (insideWave) return insideWave;
	}
	return null;
}

function buildSoundSampleEntryV0(
	fourcc: string,
	channels: number,
	sampleSize: number,
	sampleRate: number,
	childBoxes: readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
	const children = concatUint8Arrays(childBoxes);
	const out = new Uint8Array(36 + children.byteLength);
	writeUint32BE(out, 0, out.byteLength);
	writeFourCC(out, 4, fourcc);
	// bytes 8..13 reserved = 0
	writeUint16BE(out, 14, 1); // data_reference_index = 1
	// bytes 16..23 version=0, revision=0, vendor=0
	writeUint16BE(out, 24, Math.min(Math.max(1, channels), 0xffff));
	writeUint16BE(out, 26, sampleSize || 16);
	// bytes 28..31 compressionId=0, packetSize=0
	const sr = Math.max(1, Math.min(0xffff, Math.round(sampleRate)));
	writeUint32BE(out, 32, (sr << 16) >>> 0);
	out.set(children, 36);
	return out;
}

function parseSoundSampleEntry(
	entry: Uint8Array,
	entryType: string,
): NormalizedAudioFormat {
	if (entry.byteLength < 36) {
		throw new ExtractError(
			"corrupt_container",
			"sound sample entry < 36 bytes",
		);
	}
	const version = readUint16BE(entry, 16);
	let channels = readUint16BE(entry, 24) || 2;
	let sampleSize = readUint16BE(entry, 26) || 16;
	let sampleRate = readUint32BE(entry, 32) >>> 16;
	let v1BytesPerFrame = 0;
	let lpcmFlags = 0;
	let childStart = 36;

	if (version === 1) {
		if (entry.byteLength < 52) {
			throw new ExtractError(
				"corrupt_container",
				"sound sample entry v1 < 52B",
			);
		}
		v1BytesPerFrame = readUint32BE(entry, 44);
		const v1BytesPerSample = readUint32BE(entry, 48);
		if (v1BytesPerSample > 0 && v1BytesPerSample <= 8) {
			sampleSize = v1BytesPerSample * 8;
		}
		childStart = 52;
	} else if (version === 2) {
		if (entry.byteLength < 72) {
			throw new ExtractError(
				"corrupt_container",
				"sound sample entry v2 < 72B",
			);
		}
		const structSize = readUint32BE(entry, 32);
		childStart =
			structSize >= 72 && structSize <= entry.byteLength ? structSize : 72;
		const fRate = readFloat64BE(entry, 40);
		if (Number.isFinite(fRate) && fRate > 0) {
			sampleRate = Math.round(fRate);
		}
		const v2Ch = readUint32BE(entry, 48);
		if (v2Ch > 0 && v2Ch <= 65535) channels = v2Ch;
		const v2Bits = readUint32BE(entry, 56);
		if (v2Bits > 0 && v2Bits <= 64) sampleSize = v2Bits;
		lpcmFlags = readUint32BE(entry, 60);
		v1BytesPerFrame = readUint32BE(entry, 64);
	}

	if (sampleRate <= 0) sampleRate = 44_100;

	if (Object.hasOwn(MP3_FOURCCS, entryType)) {
		return {
			kind: "raw_mp3",
			codec: entryType,
			outputMime: "audio/mpeg",
			outputExtension: "mp3",
			channels,
			bitsPerSample: sampleSize,
			sampleRate,
		};
	}

	if (entryType === "mp4a") {
		const esdsPayload = findChildBoxRecursiveInWave(
			entry,
			childStart,
			entry.byteLength,
			"esds",
		);
		if (!esdsPayload) {
			throw new ExtractError(
				"unsupported_container",
				"mp4a track missing esds box",
			);
		}
		const esds = parseEsdsBox(esdsPayload);
		if (
			esds.objectTypeIndication === 0x69 ||
			esds.objectTypeIndication === 0x6b
		) {
			return {
				kind: "raw_mp3",
				codec: "mp4a-mp3",
				outputMime: "audio/mpeg",
				outputExtension: "mp3",
				channels,
				bitsPerSample: sampleSize,
				sampleRate,
			};
		}
		if (
			esds.objectTypeIndication !== 0x40 &&
			esds.objectTypeIndication !== 0x66 &&
			esds.objectTypeIndication !== 0x67 &&
			esds.objectTypeIndication !== 0x68
		) {
			throw new ExtractError(
				"unsupported_container",
				`unsupported mp4a objectTypeIndication 0x${esds.objectTypeIndication.toString(16)}`,
			);
		}
		const normalizedEsds = buildNormalizedEsdsBox(esds);
		return {
			kind: "mp4_sample_entry",
			codec: "mp4a",
			outputMime: "audio/mp4",
			outputExtension: "m4a",
			normalizedSampleEntry: buildSoundSampleEntryV0(
				"mp4a",
				channels,
				sampleSize,
				sampleRate,
				[normalizedEsds],
			),
			channels,
			bitsPerSample: sampleSize,
			sampleRate,
		};
	}

	if (entryType === "Opus") {
		const dOpsPayload = findChildBoxRecursiveInWave(
			entry,
			childStart,
			entry.byteLength,
			"dOps",
		);
		if (!dOpsPayload) {
			throw new ExtractError(
				"unsupported_container",
				"Opus track missing dOps box",
			);
		}
		return {
			kind: "mp4_sample_entry",
			codec: "Opus",
			outputMime: "audio/mp4",
			outputExtension: "m4a",
			normalizedSampleEntry: buildSoundSampleEntryV0(
				"Opus",
				channels,
				sampleSize,
				sampleRate,
				[makeBox("dOps", dOpsPayload)],
			),
			channels,
			bitsPerSample: sampleSize,
			sampleRate,
		};
	}

	if (entryType === "alac") {
		const alacPayload = findChildBoxRecursiveInWave(
			entry,
			childStart,
			entry.byteLength,
			"alac",
		);
		if (!alacPayload || alacPayload.byteLength < 24) {
			throw new ExtractError(
				"unsupported_container",
				"alac track missing alac magic cookie",
			);
		}
		const alacBox =
			alacPayload.byteLength === 24
				? makeFullBox("alac", 0, 0, alacPayload)
				: makeBox("alac", alacPayload);
		return {
			kind: "mp4_sample_entry",
			codec: "alac",
			outputMime: "audio/mp4",
			outputExtension: "m4a",
			normalizedSampleEntry: buildSoundSampleEntryV0(
				"alac",
				channels,
				sampleSize,
				sampleRate,
				[alacBox],
			),
			channels,
			bitsPerSample: sampleSize,
			sampleRate,
		};
	}

	if (Object.hasOwn(PCM_FOURCCS, entryType)) {
		let bits = sampleSize || 16;
		let isFloat = false;
		let isBigEndian = false;
		let isSigned = true;
		if (entryType === "twos") {
			isBigEndian = true;
			isSigned = true;
		} else if (entryType === "sowt") {
			isBigEndian = false;
			isSigned = true;
		} else if (entryType === "raw ") {
			bits = 8;
			isSigned = false;
		} else if (entryType === "in24") {
			bits = 24;
			isBigEndian = true;
			isSigned = true;
		} else if (entryType === "in32") {
			bits = 32;
			isBigEndian = true;
			isSigned = true;
		} else if (entryType === "fl32") {
			bits = 32;
			isFloat = true;
			isBigEndian = true;
		} else if (entryType === "lpcm") {
			isFloat = (lpcmFlags & 1) !== 0;
			isBigEndian = (lpcmFlags & 2) !== 0;
			isSigned = (lpcmFlags & 4) !== 0;
		}
		const bytesPerSample = Math.max(1, Math.ceil(bits / 8));
		const bytesPerFrame =
			v1BytesPerFrame > 0 ? v1BytesPerFrame : channels * bytesPerSample;
		return {
			kind: "pcm",
			codec: entryType,
			outputMime: "audio/wav",
			outputExtension: "wav",
			channels,
			bitsPerSample: bits,
			sampleRate,
			pcmFormat: {
				fourcc: entryType,
				isFloat,
				isBigEndian,
				isSigned,
				bytesPerFrame,
			},
		};
	}

	throw new ExtractError(
		"unsupported_container",
		`unsupported audio codec ${entryType}`,
	);
}

interface ParsedStbl {
	format: NormalizedAudioFormat;
	sttsPayload: Uint8Array;
	stscRawEntries: Array<{
		firstChunk: number;
		samplesPerChunk: number;
		sdi: number;
	}>;
	sampleSizes: number[];
	chunkOffsets: number[];
	sgpdPayload: Uint8Array | null;
	sbgpPayload: Uint8Array | null;
	totalSamples: number;
}

interface ParsedMoovTrack {
	trackId: number;
	enabled: boolean;
	handlerType: string;
	tkhdDuration: number;
	mdhdTimescale: number;
	mdhdDuration: number;
	mdhdLanguage: number;
	edtsBox: Uint8Array | null;
	stbl: ParsedStbl | null;
	unsupportedReason?: ExtractError;
}

interface ParsedTrex {
	trackId: number;
	defaultSampleDescriptionIndex: number;
	defaultSampleDuration: number;
	defaultSampleSize: number;
	defaultSampleFlags: number;
}

interface ParsedMoov {
	mvhdTimescale: number;
	mvhdDuration: number;
	tracks: ParsedMoovTrack[];
	trexByTrackId: Map<number, ParsedTrex>;
	hasMvex: boolean;
}

function parseStsdEntries(
	stsdPayload: Uint8Array,
): Array<{ type: string; raw: Uint8Array }> {
	if (stsdPayload.byteLength < 8) {
		throw new ExtractError("corrupt_container", "stsd too short");
	}
	const entryCount = readUint32BE(stsdPayload, 4);
	if (entryCount === 0 || entryCount > 256) {
		throw new ExtractError("corrupt_container", "invalid stsd entry count");
	}
	const out: Array<{ type: string; raw: Uint8Array }> = [];
	let cursor = 8;
	for (let i = 0; i < entryCount; i += 1) {
		if (cursor + 8 > stsdPayload.byteLength) {
			throw new ExtractError("corrupt_container", "truncated stsd entry");
		}
		const size = readUint32BE(stsdPayload, cursor);
		const type = readFourCC(stsdPayload, cursor + 4);
		if (size < 8 || cursor + size > stsdPayload.byteLength) {
			throw new ExtractError("corrupt_container", "stsd entry out of bounds");
		}
		out.push({ type, raw: stsdPayload.subarray(cursor, cursor + size) });
		cursor += size;
	}
	return out;
}

function parseStbl(
	stblBuf: Uint8Array,
	start: number,
	end: number,
): ParsedStbl {
	let stsdPayload: Uint8Array | null = null;
	let sttsPayload: Uint8Array | null = null;
	let stscPayload: Uint8Array | null = null;
	let stszPayload: Uint8Array | null = null;
	let stz2Payload: Uint8Array | null = null;
	let stcoPayload: Uint8Array | null = null;
	let co64Payload: Uint8Array | null = null;
	let sgpdPayload: Uint8Array | null = null;
	let sbgpPayload: Uint8Array | null = null;

	iterateChildBoxes(stblBuf, start, end, (box) => {
		const slice = stblBuf.subarray(box.payloadStart, box.payloadEnd);
		switch (box.type) {
			case "stsd":
				stsdPayload = slice;
				break;
			case "stts":
				sttsPayload = slice;
				break;
			case "stsc":
				stscPayload = slice;
				break;
			case "stsz":
				stszPayload = slice;
				break;
			case "stz2":
				stz2Payload = slice;
				break;
			case "stco":
				stcoPayload = slice;
				break;
			case "co64":
				co64Payload = slice;
				break;
			case "sgpd":
				sgpdPayload = stblBuf.slice(box.offset, box.payloadEnd);
				break;
			case "sbgp":
				sbgpPayload = stblBuf.slice(box.offset, box.payloadEnd);
				break;
		}
	});

	if (!stsdPayload) {
		throw new ExtractError("corrupt_container", "stbl missing stsd");
	}
	const stscRawEntries: ParsedStbl["stscRawEntries"] = [];
	if (stscPayload && (stscPayload as Uint8Array).byteLength >= 8) {
		const buf = stscPayload as Uint8Array;
		const count = readUint32BE(buf, 4);
		if (count > MAX_CHUNKS || 8 + count * 12 > buf.byteLength) {
			throw new ExtractError("corrupt_container", "invalid stsc table");
		}
		for (let i = 0; i < count; i += 1) {
			const off = 8 + i * 12;
			stscRawEntries.push({
				firstChunk: readUint32BE(buf, off),
				samplesPerChunk: readUint32BE(buf, off + 4),
				sdi: readUint32BE(buf, off + 8),
			});
		}
	}

	const entries = parseStsdEntries(stsdPayload);
	const preferredSdi = stscRawEntries[0]?.sdi ?? 1;
	const targetEntry =
		(preferredSdi >= 1 && entries[preferredSdi - 1]) || entries[0];
	if (!targetEntry) {
		throw new ExtractError("corrupt_container", "stsd has no entries");
	}
	const format = parseSoundSampleEntry(targetEntry.raw, targetEntry.type);

	const sampleSizes: number[] = [];
	let totalSamples = 0;
	if (stszPayload) {
		const buf = stszPayload as Uint8Array;
		if (buf.byteLength < 12) {
			throw new ExtractError("corrupt_container", "stsz too short");
		}
		const constantSize = readUint32BE(buf, 4);
		const count = readUint32BE(buf, 8);
		if (count > MAX_AUDIO_SAMPLES) {
			throw new ExtractError(
				"corrupt_container",
				"stsz sample count exceeds limit",
			);
		}
		totalSamples = count;
		if (constantSize > 0) {
			const effectiveSize =
				format.pcmFormat && constantSize <= 1
					? format.pcmFormat.bytesPerFrame
					: constantSize;
			for (let i = 0; i < count; i += 1) {
				sampleSizes.push(effectiveSize);
			}
		} else {
			if (12 + count * 4 > buf.byteLength) {
				throw new ExtractError("corrupt_container", "truncated stsz entries");
			}
			for (let i = 0; i < count; i += 1) {
				const rawSample = readUint32BE(buf, 12 + i * 4);
				const effectiveSize =
					format.pcmFormat && rawSample === 1
						? format.pcmFormat.bytesPerFrame
						: rawSample;
				sampleSizes.push(effectiveSize);
			}
		}
	} else if (stz2Payload) {
		const buf = stz2Payload as Uint8Array;
		if (buf.byteLength < 12) {
			throw new ExtractError("corrupt_container", "stz2 too short");
		}
		const fieldSize = buf[7] ?? 0;
		const count = readUint32BE(buf, 8);
		if (count > MAX_AUDIO_SAMPLES) {
			throw new ExtractError(
				"corrupt_container",
				"stz2 sample count exceeds limit",
			);
		}
		totalSamples = count;
		if (fieldSize === 16) {
			if (12 + count * 2 > buf.byteLength) {
				throw new ExtractError("corrupt_container", "truncated stz2 16-bit");
			}
			for (let i = 0; i < count; i += 1) {
				sampleSizes.push(readUint16BE(buf, 12 + i * 2));
			}
		} else if (fieldSize === 8) {
			if (12 + count > buf.byteLength) {
				throw new ExtractError("corrupt_container", "truncated stz2 8-bit");
			}
			for (let i = 0; i < count; i += 1) {
				sampleSizes.push(buf[12 + i] ?? 0);
			}
		} else if (fieldSize === 4) {
			const needed = Math.ceil(count / 2);
			if (12 + needed > buf.byteLength) {
				throw new ExtractError("corrupt_container", "truncated stz2 4-bit");
			}
			for (let i = 0; i < count; i += 1) {
				const byteVal = buf[12 + (i >> 1)] ?? 0;
				const nibble = (i & 1) === 0 ? (byteVal >>> 4) & 0x0f : byteVal & 0x0f;
				sampleSizes.push(nibble);
			}
		} else {
			throw new ExtractError("corrupt_container", "invalid stz2 field_size");
		}
	}

	const chunkOffsets: number[] = [];
	if (stcoPayload) {
		const buf = stcoPayload as Uint8Array;
		if (buf.byteLength < 8) {
			throw new ExtractError("corrupt_container", "stco too short");
		}
		const count = readUint32BE(buf, 4);
		if (count > MAX_CHUNKS || 8 + count * 4 > buf.byteLength) {
			throw new ExtractError("corrupt_container", "invalid stco table");
		}
		for (let i = 0; i < count; i += 1) {
			chunkOffsets.push(readUint32BE(buf, 8 + i * 4));
		}
	} else if (co64Payload) {
		const buf = co64Payload as Uint8Array;
		if (buf.byteLength < 8) {
			throw new ExtractError("corrupt_container", "co64 too short");
		}
		const count = readUint32BE(buf, 4);
		if (count > MAX_CHUNKS || 8 + count * 8 > buf.byteLength) {
			throw new ExtractError("corrupt_container", "invalid co64 table");
		}
		for (let i = 0; i < count; i += 1) {
			chunkOffsets.push(readUint64Safe(buf, 8 + i * 8));
		}
	}

	return {
		format,
		sttsPayload: sttsPayload
			? (sttsPayload as Uint8Array).slice()
			: new Uint8Array([0, 0, 0, 0, 0, 0, 0, 0]),
		stscRawEntries,
		sampleSizes,
		chunkOffsets,
		sgpdPayload,
		sbgpPayload,
		totalSamples,
	};
}

function parseMoovPayload(
	moovBuf: Uint8Array,
	start: number,
	end: number,
	depth = 0,
): ParsedMoov {
	if (depth > MAX_BOX_DEPTH) {
		throw new ExtractError("corrupt_container", "moov box depth exceeded");
	}
	let mvhdTimescale = 1000;
	let mvhdDuration = 0;
	const tracks: ParsedMoovTrack[] = [];
	const trexByTrackId = new Map<number, ParsedTrex>();
	let hasMvex = false;

	iterateChildBoxes(moovBuf, start, end, (box) => {
		if (box.type === "mvhd") {
			const p = box.payloadStart;
			const version = moovBuf[p] ?? 0;
			if (version === 0 && box.payloadEnd - p >= 20) {
				mvhdTimescale = readUint32BE(moovBuf, p + 12) || 1000;
				mvhdDuration = readUint32BE(moovBuf, p + 16);
			} else if (version === 1 && box.payloadEnd - p >= 32) {
				mvhdTimescale = readUint32BE(moovBuf, p + 20) || 1000;
				mvhdDuration = readUint64Safe(moovBuf, p + 24);
			}
		} else if (box.type === "mvex") {
			hasMvex = true;
			iterateChildBoxes(
				moovBuf,
				box.payloadStart,
				box.payloadEnd,
				(mvChild) => {
					if (
						mvChild.type === "trex" &&
						mvChild.payloadEnd - mvChild.payloadStart >= 24
					) {
						const tp = mvChild.payloadStart;
						const trackId = readUint32BE(moovBuf, tp + 4);
						trexByTrackId.set(trackId, {
							trackId,
							defaultSampleDescriptionIndex: readUint32BE(moovBuf, tp + 8) || 1,
							defaultSampleDuration: readUint32BE(moovBuf, tp + 12),
							defaultSampleSize: readUint32BE(moovBuf, tp + 16),
							defaultSampleFlags: readUint32BE(moovBuf, tp + 20),
						});
					}
				},
			);
		} else if (box.type === "trak") {
			let trackId = 0;
			let enabled = true;
			let tkhdDuration = 0;
			let handlerType = "";
			let mdhdTimescale = 44100;
			let mdhdDuration = 0;
			let mdhdLanguage = 0x55c4;
			let edtsBox: Uint8Array | null = null;
			let stblSlice: BoxSlice | null = null;

			iterateChildBoxes(
				moovBuf,
				box.payloadStart,
				box.payloadEnd,
				(tkChild) => {
					if (tkChild.type === "tkhd") {
						const tp = tkChild.payloadStart;
						if (tkChild.payloadEnd - tp >= 24) {
							const version = moovBuf[tp] ?? 0;
							const flags = readUint24BE(moovBuf, tp + 1);
							enabled = (flags & 0x01) !== 0;
							if (version === 0) {
								trackId = readUint32BE(moovBuf, tp + 12);
								tkhdDuration = readUint32BE(moovBuf, tp + 20);
							} else if (version === 1 && tkChild.payloadEnd - tp >= 36) {
								trackId = readUint32BE(moovBuf, tp + 20);
								tkhdDuration = readUint64Safe(moovBuf, tp + 28);
							}
						}
					} else if (tkChild.type === "edts") {
						if (tkChild.size <= 4096) {
							edtsBox = moovBuf.slice(tkChild.offset, tkChild.payloadEnd);
						}
					} else if (tkChild.type === "mdia") {
						iterateChildBoxes(
							moovBuf,
							tkChild.payloadStart,
							tkChild.payloadEnd,
							(mdChild) => {
								if (mdChild.type === "mdhd") {
									const mp = mdChild.payloadStart;
									const version = moovBuf[mp] ?? 0;
									if (version === 0 && mdChild.payloadEnd - mp >= 24) {
										mdhdTimescale = readUint32BE(moovBuf, mp + 12) || 44100;
										mdhdDuration = readUint32BE(moovBuf, mp + 16);
										mdhdLanguage = readUint16BE(moovBuf, mp + 20);
									} else if (version === 1 && mdChild.payloadEnd - mp >= 34) {
										mdhdTimescale = readUint32BE(moovBuf, mp + 20) || 44100;
										mdhdDuration = readUint64Safe(moovBuf, mp + 24);
										mdhdLanguage = readUint16BE(moovBuf, mp + 32);
									}
								} else if (mdChild.type === "hdlr") {
									const hp = mdChild.payloadStart;
									if (mdChild.payloadEnd - hp >= 12) {
										handlerType = readFourCC(moovBuf, hp + 8);
									}
								} else if (mdChild.type === "minf") {
									iterateChildBoxes(
										moovBuf,
										mdChild.payloadStart,
										mdChild.payloadEnd,
										(minfChild) => {
											if (minfChild.type === "stbl") {
												stblSlice = minfChild;
											}
										},
									);
								}
							},
						);
					}
				},
			);

			let stbl: ParsedStbl | null = null;
			let unsupportedReason: ExtractError | undefined;
			if (handlerType === "soun" && stblSlice) {
				const s = stblSlice as BoxSlice;
				try {
					stbl = parseStbl(moovBuf, s.payloadStart, s.payloadEnd);
				} catch (err) {
					if (
						err instanceof ExtractError &&
						err.code === "unsupported_container"
					) {
						unsupportedReason = err;
					} else {
						throw err;
					}
				}
			}

			tracks.push({
				trackId,
				enabled,
				handlerType,
				tkhdDuration,
				mdhdTimescale,
				mdhdDuration,
				mdhdLanguage,
				edtsBox,
				stbl,
				unsupportedReason,
			});
		}
	});

	return {
		mvhdTimescale,
		mvhdDuration,
		tracks,
		trexByTrackId,
		hasMvex,
	};
}

function codecPriorityScore(codec: string): number {
	if (codec === "mp4a") return 50;
	if (codec === "Opus") return 40;
	if (codec === "alac") return 30;
	if (codec === "mp4a-mp3" || Object.hasOwn(MP3_FOURCCS, codec)) return 20;
	if (Object.hasOwn(PCM_FOURCCS, codec)) return 10;
	return 0;
}

function selectBestAudioTrack(moov: ParsedMoov): ParsedMoovTrack {
	const soundTracks = moov.tracks.filter((t) => t.handlerType === "soun");
	if (soundTracks.length === 0) {
		throw new ExtractError("no_audio_track", "container has no sound track");
	}
	const supported = soundTracks.filter((t) => t.stbl !== null);
	if (supported.length === 0) {
		const firstReason = soundTracks[0]?.unsupportedReason;
		throw (
			firstReason ??
			new ExtractError("unsupported_container", "no supported audio codec")
		);
	}
	supported.sort((a, b) => {
		const aSamples = (a.stbl?.totalSamples ?? 0) > 0 ? 1 : 0;
		const bSamples = (b.stbl?.totalSamples ?? 0) > 0 ? 1 : 0;
		const aScore =
			(a.enabled ? 1000 : 0) +
			(moov.hasMvex ? 100 : aSamples * 100) +
			codecPriorityScore(a.stbl?.format.codec ?? "");
		const bScore =
			(b.enabled ? 1000 : 0) +
			(moov.hasMvex ? 100 : bSamples * 100) +
			codecPriorityScore(b.stbl?.format.codec ?? "");
		return bScore - aScore;
	});
	const best = supported[0];
	if (!best) {
		throw new ExtractError("no_audio_track", "no audio track selected");
	}
	return best;
}

// ─── Chunk Span & Adaptive mdat Reader ────────────────────────────────────────

interface AudioChunkSpan {
	chunkIndex: number;
	sourceOffset: number;
	byteLength: number;
	outputOffset: number;
	samplesInChunk: number;
}

interface ReadBatch {
	offset: number;
	length: number;
	spans: AudioChunkSpan[];
}

function buildAudioChunkSpans(
	stbl: ParsedStbl,
	sourceSize: number,
): { spans: AudioChunkSpan[]; totalAudioBytes: number } {
	if (stbl.sampleSizes.length === 0 || stbl.chunkOffsets.length === 0) {
		return { spans: [], totalAudioBytes: 0 };
	}
	const chunkCount = stbl.chunkOffsets.length;
	if (stbl.stscRawEntries.length === 0) {
		throw new ExtractError("corrupt_container", "stbl missing stsc entries");
	}

	const spans: AudioChunkSpan[] = [];
	let sampleIdx = 0;
	let outputOffset = 0;
	let stscIdx = 0;

	for (let chunkIdx = 0; chunkIdx < chunkCount; chunkIdx += 1) {
		const oneBasedChunk = chunkIdx + 1;
		while (
			stscIdx + 1 < stbl.stscRawEntries.length &&
			(stbl.stscRawEntries[stscIdx + 1]?.firstChunk ??
				Number.MAX_SAFE_INTEGER) <= oneBasedChunk
		) {
			stscIdx += 1;
		}
		const entry = stbl.stscRawEntries[stscIdx];
		if (!entry || entry.firstChunk > oneBasedChunk) {
			throw new ExtractError("corrupt_container", "invalid stsc first_chunk");
		}
		const samplesInChunk = entry.samplesPerChunk;
		if (sampleIdx + samplesInChunk > stbl.sampleSizes.length) {
			throw new ExtractError(
				"corrupt_container",
				"stsc sample count exceeds stsz",
			);
		}
		let byteLength = 0;
		for (let s = 0; s < samplesInChunk; s += 1) {
			byteLength += stbl.sampleSizes[sampleIdx + s] ?? 0;
		}
		sampleIdx += samplesInChunk;
		const sourceOffset = stbl.chunkOffsets[chunkIdx] ?? -1;
		if (
			sourceOffset < 0 ||
			byteLength < 0 ||
			sourceOffset + byteLength > sourceSize
		) {
			throw new ExtractError(
				"corrupt_container",
				"audio chunk offset out of bounds",
			);
		}
		if (byteLength > 0) {
			spans.push({
				chunkIndex: chunkIdx,
				sourceOffset,
				byteLength,
				outputOffset,
				samplesInChunk,
			});
			outputOffset += byteLength;
		}
	}

	return { spans, totalAudioBytes: outputOffset };
}

function coalesceReadRanges(
	sortedSpans: readonly AudioChunkSpan[],
	gapThreshold: number,
	maxBatchBytes: number,
): ReadBatch[] {
	const batches: ReadBatch[] = [];
	for (const span of sortedSpans) {
		if (span.byteLength === 0) continue;
		const last = batches[batches.length - 1];
		if (last) {
			const currentEnd = last.offset + last.length;
			const gap = span.sourceOffset - currentEnd;
			const newEnd = Math.max(currentEnd, span.sourceOffset + span.byteLength);
			const newLength = newEnd - last.offset;
			if (gap >= 0 && gap <= gapThreshold && newLength <= maxBatchBytes) {
				last.length = newLength;
				last.spans.push(span);
				continue;
			}
		}
		batches.push({
			offset: span.sourceOffset,
			length: span.byteLength,
			spans: [span],
		});
	}
	return batches;
}

async function readAudioSpansAdaptive(
	source: RandomAccessMediaSource,
	spans: readonly AudioChunkSpan[],
	totalAudioBytes: number,
	signal?: AbortSignal,
): Promise<Uint8Array<ArrayBuffer>> {
	const out = new Uint8Array(totalAudioBytes);
	if (spans.length === 0 || totalAudioBytes === 0) return out;

	const sorted = [...spans].sort((a, b) => a.sourceOffset - b.sourceOffset);
	const gap =
		source.cheapRangeReads === true
			? BROWSER_GAP_MERGE_BYTES
			: WORKER_GAP_MERGE_BYTES;
	const batches = coalesceReadRanges(sorted, gap, MAX_COALESCE_BATCH_BYTES);

	let totalBatchBytes = 0;
	for (const b of batches) totalBatchBytes += b.length;

	const useRangeReads =
		source.cheapRangeReads === true ||
		(batches.length <= MAX_SUBREQUEST_BATCHES &&
			totalBatchBytes <= totalAudioBytes * 2 + 1024 * 1024);

	if (useRangeReads) {
		for (const batch of batches) {
			throwIfAborted(signal);
			const data = await source.readRange(batch.offset, batch.length, signal);
			if (data.byteLength < batch.length) {
				throw new ExtractError(
					"corrupt_container",
					"truncated mdat range read",
				);
			}
			for (const span of batch.spans) {
				const rel = span.sourceOffset - batch.offset;
				out.set(data.subarray(rel, rel + span.byteLength), span.outputOffset);
			}
		}
		return out;
	}

	// Single sequential stream for heavily interleaved R2 objects
	const minOffset = sorted[0]?.sourceOffset ?? 0;
	let maxEnd = 0;
	for (const span of sorted) {
		maxEnd = Math.max(maxEnd, span.sourceOffset + span.byteLength);
	}
	const stream = await source.openStream(minOffset, signal);
	const reader = stream.getReader();
	let filePos = minOffset;
	let spanIdx = 0;

	try {
		while (spanIdx < sorted.length && filePos < maxEnd) {
			throwIfAborted(signal);
			const { value, done } = await reader.read();
			throwIfAborted(signal);
			if (done || !value) break;
			const chunkStart = filePos;
			const chunkEnd = filePos + value.byteLength;
			filePos = chunkEnd;

			// Advance past spans already finished
			while (
				spanIdx < sorted.length &&
				(sorted[spanIdx]?.sourceOffset ?? 0) +
					(sorted[spanIdx]?.byteLength ?? 0) <=
					chunkStart
			) {
				spanIdx += 1;
			}
			// Copy overlapping slices (check forward from spanIdx without consuming spans extending past chunkEnd)
			for (let i = spanIdx; i < sorted.length; i += 1) {
				const s = sorted[i];
				if (!s || s.sourceOffset >= chunkEnd) break;
				const sEnd = s.sourceOffset + s.byteLength;
				const ovStart = Math.max(chunkStart, s.sourceOffset);
				const ovEnd = Math.min(chunkEnd, sEnd);
				if (ovEnd > ovStart) {
					out.set(
						value.subarray(ovStart - chunkStart, ovEnd - chunkStart),
						s.outputOffset + (ovStart - s.sourceOffset),
					);
				}
			}
		}
	} finally {
		await reader.cancel().catch(() => {});
	}

	if (filePos < maxEnd) {
		throw new ExtractError("corrupt_container", "truncated mdat stream");
	}
	return out;
}

// ─── Output Builders: WAV & Faststart M4A ────────────────────────────────────

function computeWavOutputBytes(
	format: NormalizedAudioFormat,
	inputPcmBytes: number,
): number {
	const pcm = format.pcmFormat;
	if (!pcm) return 44 + inputPcmBytes;
	if (pcm.isFloat && format.bitsPerSample === 32) {
		// 32-bit float converts to 16-bit PCM (half size) for universal STT compatibility
		return 44 + Math.floor(inputPcmBytes / 2);
	}
	return 44 + inputPcmBytes;
}

function buildWavFromPcm(
	format: NormalizedAudioFormat,
	pcmInput: Uint8Array,
): Uint8Array<ArrayBuffer> {
	const pcm = format.pcmFormat;
	if (!pcm) {
		throw new ExtractError("corrupt_container", "missing PCM format");
	}
	let bitsPerSample = format.bitsPerSample || 16;
	let pcmBytes: Uint8Array<ArrayBuffer>;

	if (pcm.isFloat && bitsPerSample === 32) {
		const sampleCount = Math.floor(pcmInput.byteLength / 4);
		pcmBytes = new Uint8Array(sampleCount * 2);
		const inView = new DataView(
			pcmInput.buffer,
			pcmInput.byteOffset,
			pcmInput.byteLength,
		);
		const outView = new DataView(pcmBytes.buffer);
		for (let i = 0; i < sampleCount; i += 1) {
			const f = inView.getFloat32(i * 4, !pcm.isBigEndian);
			const clamped = Math.max(-1, Math.min(1, Number.isFinite(f) ? f : 0));
			const int16 =
				clamped < 0
					? Math.round(clamped * 0x8000)
					: Math.round(clamped * 0x7fff);
			outView.setInt16(i * 2, int16, true);
		}
		bitsPerSample = 16;
	} else if (pcm.isBigEndian && bitsPerSample === 16) {
		pcmBytes = new Uint8Array(pcmInput.byteLength);
		for (let i = 0; i + 1 < pcmInput.byteLength; i += 2) {
			pcmBytes[i] = pcmInput[i + 1] ?? 0;
			pcmBytes[i + 1] = pcmInput[i] ?? 0;
		}
	} else if (pcm.isBigEndian && bitsPerSample === 24) {
		pcmBytes = new Uint8Array(pcmInput.byteLength);
		for (let i = 0; i + 2 < pcmInput.byteLength; i += 3) {
			pcmBytes[i] = pcmInput[i + 2] ?? 0;
			pcmBytes[i + 1] = pcmInput[i + 1] ?? 0;
			pcmBytes[i + 2] = pcmInput[i] ?? 0;
		}
	} else if (pcm.isBigEndian && bitsPerSample === 32) {
		pcmBytes = new Uint8Array(pcmInput.byteLength);
		for (let i = 0; i + 3 < pcmInput.byteLength; i += 4) {
			pcmBytes[i] = pcmInput[i + 3] ?? 0;
			pcmBytes[i + 1] = pcmInput[i + 2] ?? 0;
			pcmBytes[i + 2] = pcmInput[i + 1] ?? 0;
			pcmBytes[i + 3] = pcmInput[i] ?? 0;
		}
	} else {
		pcmBytes = new Uint8Array(pcmInput.byteLength);
		pcmBytes.set(pcmInput);
	}

	const channels = Math.max(1, format.channels);
	const sampleRate = Math.max(1, format.sampleRate);
	const bytesPerSample = Math.max(1, Math.ceil(bitsPerSample / 8));
	const blockAlign = channels * bytesPerSample;
	const byteRate = sampleRate * blockAlign;
	const dataSize = pcmBytes.byteLength;

	const out = new Uint8Array(44 + dataSize);
	const view = new DataView(out.buffer);
	writeFourCC(out, 0, "RIFF");
	view.setUint32(4, 36 + dataSize, true);
	writeFourCC(out, 8, "WAVE");
	writeFourCC(out, 12, "fmt ");
	view.setUint32(16, 16, true);
	view.setUint16(20, 1, true); // PCM
	view.setUint16(22, channels, true);
	view.setUint32(24, sampleRate, true);
	view.setUint32(28, byteRate, true);
	view.setUint16(32, blockAlign, true);
	view.setUint16(34, bitsPerSample, true);
	writeFourCC(out, 36, "data");
	view.setUint32(40, dataSize, true);
	out.set(pcmBytes, 44);
	return out;
}

function buildM4aFtypBox(): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(20);
	writeFourCC(payload, 0, "M4A ");
	writeUint32BE(payload, 4, 512);
	writeFourCC(payload, 8, "M4A ");
	writeFourCC(payload, 12, "isom");
	writeFourCC(payload, 16, "iso2");
	return makeBox("ftyp", payload);
}

function buildMvhdBox(
	timescale: number,
	duration: number,
): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(96);
	writeUint32BE(payload, 8, timescale || 1000);
	writeUint32BE(payload, 12, Math.min(0xffffffff, Math.max(0, duration)));
	writeUint32BE(payload, 16, 0x00010000); // rate = 1.0
	writeUint16BE(payload, 20, 0x0100); // volume = 1.0
	// identity matrix @ 32..67
	writeUint32BE(payload, 32, 0x00010000);
	writeUint32BE(payload, 48, 0x00010000);
	writeUint32BE(payload, 64, 0x40000000);
	writeUint32BE(payload, 92, 2); // next_track_id = 2
	return makeFullBox("mvhd", 0, 0, payload);
}

function buildTkhdBox(duration: number): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(80);
	writeUint32BE(payload, 8, 1); // track_id = 1
	writeUint32BE(payload, 16, Math.min(0xffffffff, Math.max(0, duration)));
	writeUint16BE(payload, 32, 0x0100); // volume = 1.0
	writeUint32BE(payload, 36, 0x00010000);
	writeUint32BE(payload, 52, 0x00010000);
	writeUint32BE(payload, 68, 0x40000000);
	return makeFullBox("tkhd", 0, 0x000003, payload);
}

function buildMdhdBox(
	timescale: number,
	duration: number,
	language: number,
): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(20);
	writeUint32BE(payload, 8, timescale || 44100);
	writeUint32BE(payload, 12, Math.min(0xffffffff, Math.max(0, duration)));
	writeUint16BE(payload, 16, language || 0x55c4);
	return makeFullBox("mdhd", 0, 0, payload);
}

function buildHdlrSoundBox(): Uint8Array<ArrayBuffer> {
	const name = new TextEncoder().encode("SoundHandler\0");
	const payload = new Uint8Array(20 + name.byteLength);
	writeFourCC(payload, 4, "soun");
	payload.set(name, 20);
	return makeFullBox("hdlr", 0, 0, payload);
}

function buildDinfBox(): Uint8Array<ArrayBuffer> {
	const urlBox = makeFullBox("url ", 0, 0x000001, new Uint8Array(0));
	const count = new Uint8Array(4);
	writeUint32BE(count, 0, 1);
	const drefBox = makeFullBox("dref", 0, 0, [count, urlBox]);
	return makeBox("dinf", drefBox);
}

function buildStsdSingleBox(
	normalizedEntry: Uint8Array,
): Uint8Array<ArrayBuffer> {
	const count = new Uint8Array(4);
	writeUint32BE(count, 0, 1);
	return makeFullBox("stsd", 0, 0, [count, normalizedEntry]);
}

function buildStscBoxFromSpans(
	spans: readonly { samplesInChunk: number }[],
): Uint8Array<ArrayBuffer> {
	const runs: Array<{ firstChunk: number; samplesPerChunk: number }> = [];
	for (let i = 0; i < spans.length; i += 1) {
		const spc = spans[i]?.samplesInChunk ?? 0;
		const last = runs[runs.length - 1];
		if (!last || last.samplesPerChunk !== spc) {
			runs.push({ firstChunk: i + 1, samplesPerChunk: spc });
		}
	}
	const payload = new Uint8Array(4 + runs.length * 12);
	writeUint32BE(payload, 0, runs.length);
	for (let i = 0; i < runs.length; i += 1) {
		const r = runs[i];
		if (!r) continue;
		const off = 4 + i * 12;
		writeUint32BE(payload, off, r.firstChunk);
		writeUint32BE(payload, off + 4, r.samplesPerChunk);
		writeUint32BE(payload, off + 8, 1); // sdi = 1
	}
	return makeFullBox("stsc", 0, 0, payload);
}

function buildStszBox(sampleSizes: readonly number[]): Uint8Array<ArrayBuffer> {
	const first = sampleSizes[0] ?? 0;
	const allEqual = first > 0 && sampleSizes.every((size) => size === first);
	if (allEqual) {
		const payload = new Uint8Array(8);
		writeUint32BE(payload, 0, first);
		writeUint32BE(payload, 4, sampleSizes.length);
		return makeFullBox("stsz", 0, 0, payload);
	}
	const payload = new Uint8Array(8 + sampleSizes.length * 4);
	writeUint32BE(payload, 0, 0);
	writeUint32BE(payload, 4, sampleSizes.length);
	for (let i = 0; i < sampleSizes.length; i += 1) {
		writeUint32BE(payload, 8 + i * 4, sampleSizes[i] ?? 0);
	}
	return makeFullBox("stsz", 0, 0, payload);
}

function buildStcoBox(
	chunkOffsets: readonly number[],
): Uint8Array<ArrayBuffer> {
	const payload = new Uint8Array(4 + chunkOffsets.length * 4);
	writeUint32BE(payload, 0, chunkOffsets.length);
	for (let i = 0; i < chunkOffsets.length; i += 1) {
		writeUint32BE(payload, 4 + i * 4, chunkOffsets[i] ?? 0);
	}
	return makeFullBox("stco", 0, 0, payload);
}

function buildSttsFromDurations(
	durations: readonly number[],
): Uint8Array<ArrayBuffer> {
	const runs: Array<{ count: number; delta: number }> = [];
	for (const d of durations) {
		const last = runs[runs.length - 1];
		if (last && last.delta === d) {
			last.count += 1;
		} else {
			runs.push({ count: 1, delta: d });
		}
	}
	const payload = new Uint8Array(4 + runs.length * 8);
	writeUint32BE(payload, 0, runs.length);
	for (let i = 0; i < runs.length; i += 1) {
		const r = runs[i];
		if (!r) continue;
		writeUint32BE(payload, 4 + i * 8, r.count);
		writeUint32BE(payload, 8 + i * 8, r.delta);
	}
	return makeFullBox("stts", 0, 0, payload);
}

function assembleFaststartM4a(params: {
	mvhdTimescale: number;
	mvhdDuration: number;
	tkhdDuration: number;
	mdhdTimescale: number;
	mdhdDuration: number;
	mdhdLanguage: number;
	edtsBox: Uint8Array | null;
	normalizedSampleEntry: Uint8Array;
	sttsBox: Uint8Array;
	stscBox: Uint8Array;
	stszBox: Uint8Array;
	chunkOutputOffsets: readonly number[];
	sgpdBox: Uint8Array | null;
	sbgpBox: Uint8Array | null;
	audioPayload: Uint8Array;
}): Uint8Array<ArrayBuffer> {
	const ftypBox = buildM4aFtypBox();
	const placeholderStco = buildStcoBox(params.chunkOutputOffsets.map(() => 0));

	const stblChildren: Uint8Array[] = [
		buildStsdSingleBox(params.normalizedSampleEntry),
		params.sttsBox,
		params.stscBox,
		params.stszBox,
		placeholderStco,
	];
	if (params.sgpdBox) stblChildren.push(params.sgpdBox);
	if (params.sbgpBox) stblChildren.push(params.sbgpBox);

	const stblBox = makeBox("stbl", stblChildren);
	const smhdBox = makeFullBox("smhd", 0, 0, new Uint8Array(4));
	const dinfBox = buildDinfBox();
	const minfBox = makeBox("minf", [smhdBox, dinfBox, stblBox]);
	const mdiaBox = makeBox("mdia", [
		buildMdhdBox(
			params.mdhdTimescale,
			params.mdhdDuration,
			params.mdhdLanguage,
		),
		buildHdlrSoundBox(),
		minfBox,
	]);

	const trakChildren: Uint8Array[] = [buildTkhdBox(params.tkhdDuration)];
	if (params.edtsBox) trakChildren.push(params.edtsBox);
	trakChildren.push(mdiaBox);
	const trakBox = makeBox("trak", trakChildren);

	const moovBox = makeBox("moov", [
		buildMvhdBox(params.mvhdTimescale, params.mvhdDuration),
		trakBox,
	]);

	const mdatDataStart = ftypBox.byteLength + moovBox.byteLength + 8;
	const patchedStco = buildStcoBox(
		params.chunkOutputOffsets.map((rel) => mdatDataStart + rel),
	);
	// Patch stco in moovBox (stco is fixed size, locate inside stbl or rebuild moov cleanly)
	stblChildren[4] = patchedStco;
	const finalStbl = makeBox("stbl", stblChildren);
	const finalMinf = makeBox("minf", [smhdBox, dinfBox, finalStbl]);
	const finalMdia = makeBox("mdia", [
		buildMdhdBox(
			params.mdhdTimescale,
			params.mdhdDuration,
			params.mdhdLanguage,
		),
		buildHdlrSoundBox(),
		finalMinf,
	]);
	const finalTrakChildren: Uint8Array[] = [buildTkhdBox(params.tkhdDuration)];
	if (params.edtsBox) finalTrakChildren.push(params.edtsBox);
	finalTrakChildren.push(finalMdia);
	const finalMoov = makeBox("moov", [
		buildMvhdBox(params.mvhdTimescale, params.mvhdDuration),
		makeBox("trak", finalTrakChildren),
	]);

	const mdatHeader = new Uint8Array(8);
	writeUint32BE(mdatHeader, 0, 8 + params.audioPayload.byteLength);
	writeFourCC(mdatHeader, 4, "mdat");

	return concatUint8Arrays([
		ftypBox,
		finalMoov,
		mdatHeader,
		params.audioPayload,
	]);
}

function estimateM4aOverhead(params: {
	edtsBox: Uint8Array | null;
	normalizedSampleEntry: Uint8Array;
	sttsBox: Uint8Array;
	stscBox: Uint8Array;
	stszBox: Uint8Array;
	chunkCount: number;
	sgpdBox: Uint8Array | null;
	sbgpBox: Uint8Array | null;
}): number {
	const ftypSize = 28;
	const mvhdSize = 108;
	const tkhdSize = 92;
	const edtsSize = params.edtsBox ? params.edtsBox.byteLength : 0;
	const mdhdSize = 32;
	const hdlrSize = 45;
	const smhdSize = 16;
	const dinfSize = 36;
	const stsdSize = 16 + params.normalizedSampleEntry.byteLength;
	const stcoSize = 16 + params.chunkCount * 4;
	const sgpdSize = params.sgpdBox ? params.sgpdBox.byteLength : 0;
	const sbgpSize = params.sbgpBox ? params.sbgpBox.byteLength : 0;
	const stblSize =
		8 +
		stsdSize +
		params.sttsBox.byteLength +
		params.stscBox.byteLength +
		params.stszBox.byteLength +
		stcoSize +
		sgpdSize +
		sbgpSize;
	const minfSize = 8 + smhdSize + dinfSize + stblSize;
	const mdiaSize = 8 + mdhdSize + hdlrSize + minfSize;
	const trakSize = 8 + tkhdSize + edtsSize + mdiaSize;
	const moovSize = 8 + mvhdSize + trakSize;
	return ftypSize + moovSize + 8;
}

// ─── Algorithm B: Fragmented MP4 Streaming Extractor ─────────────────────────

interface FragmentSampleSpan {
	sourceOffset: number;
	byteLength: number;
	duration: number;
}

function parseMoofAudioSpans(
	moofBuf: Uint8Array,
	moofFileOffset: number,
	audioTrackId: number,
	trexByTrackId: ReadonlyMap<number, ParsedTrex>,
	defaultSampleDurationFallback: number,
	totalSamplesSoFar: number,
): FragmentSampleSpan[] {
	const out: FragmentSampleSpan[] = [];
	let prevTrafEnd = moofFileOffset;
	let nonAudioSamplesInMoof = 0;

	iterateChildBoxes(moofBuf, 0, moofBuf.byteLength, (child) => {
		if (child.type !== "traf") return;
		let tfhdTrackId = 0;
		let baseDataOffset: number | null = null;
		let defaultBaseIsMoof = false;
		let tfhdDefaultDuration: number | null = null;
		let tfhdDefaultSize: number | null = null;

		const truns: Uint8Array[] = [];
		iterateChildBoxes(
			moofBuf,
			child.payloadStart,
			child.payloadEnd,
			(tChild) => {
				if (tChild.type === "tfhd") {
					const p = tChild.payloadStart;
					if (tChild.payloadEnd - p < 8) {
						throw new ExtractError("corrupt_container", "tfhd too short");
					}
					const flags = readUint24BE(moofBuf, p + 1);
					tfhdTrackId = readUint32BE(moofBuf, p + 4);
					let cursor = p + 8;
					if ((flags & 0x000001) !== 0) {
						if (cursor + 8 > tChild.payloadEnd) {
							throw new ExtractError(
								"corrupt_container",
								"truncated tfhd base_data_offset",
							);
						}
						baseDataOffset = readUint64Safe(moofBuf, cursor);
						cursor += 8;
					}
					if ((flags & 0x000002) !== 0) cursor += 4; // sample_description_index
					if ((flags & 0x000008) !== 0) {
						if (cursor + 4 > tChild.payloadEnd) {
							throw new ExtractError(
								"corrupt_container",
								"truncated tfhd default duration",
							);
						}
						tfhdDefaultDuration = readUint32BE(moofBuf, cursor);
						cursor += 4;
					}
					if ((flags & 0x000010) !== 0) {
						if (cursor + 4 > tChild.payloadEnd) {
							throw new ExtractError(
								"corrupt_container",
								"truncated tfhd default size",
							);
						}
						tfhdDefaultSize = readUint32BE(moofBuf, cursor);
						cursor += 4;
					}
					if ((flags & 0x000020) !== 0) cursor += 4; // default_sample_flags
					defaultBaseIsMoof = (flags & 0x020000) !== 0;
				} else if (tChild.type === "trun") {
					truns.push(moofBuf.subarray(tChild.payloadStart, tChild.payloadEnd));
				}
			},
		);

		const isAudioTraf = tfhdTrackId === audioTrackId;
		const trackTrex = trexByTrackId.get(tfhdTrackId);
		const defaultDuration =
			tfhdDefaultDuration ??
			trackTrex?.defaultSampleDuration ??
			defaultSampleDurationFallback;
		const defaultSize = tfhdDefaultSize ?? trackTrex?.defaultSampleSize ?? 0;

		const anchor =
			baseDataOffset !== null
				? baseDataOffset
				: defaultBaseIsMoof
					? moofFileOffset
					: prevTrafEnd;
		let runningOffset = anchor;

		for (const trun of truns) {
			if (trun.byteLength < 8) {
				throw new ExtractError("corrupt_container", "trun too short");
			}
			const flags = readUint24BE(trun, 1);
			const sampleCount = readUint32BE(trun, 4);
			if (
				sampleCount > MAX_AUDIO_SAMPLES ||
				(isAudioTraf
					? totalSamplesSoFar + out.length + sampleCount > MAX_AUDIO_SAMPLES
					: nonAudioSamplesInMoof + sampleCount > MAX_AUDIO_SAMPLES)
			) {
				throw new ExtractError(
					"corrupt_container",
					"fMP4 sample count exceeds limit",
				);
			}
			if (!isAudioTraf) {
				nonAudioSamplesInMoof += sampleCount;
			}
			let cursor = 8;
			if ((flags & 0x000001) !== 0) {
				if (cursor + 4 > trun.byteLength) {
					throw new ExtractError(
						"corrupt_container",
						"truncated trun data_offset",
					);
				}
				const dataOffset = readInt32BE(trun, cursor);
				runningOffset = anchor + dataOffset;
				if (runningOffset < 0) {
					throw new ExtractError("corrupt_container", "negative fMP4 span");
				}
				cursor += 4;
			}
			if ((flags & 0x000004) !== 0) {
				if (cursor + 4 > trun.byteLength) {
					throw new ExtractError(
						"corrupt_container",
						"truncated trun first_sample_flags",
					);
				}
				cursor += 4; // first_sample_flags
			}

			const hasDuration = (flags & 0x000100) !== 0;
			const hasSize = (flags & 0x000200) !== 0;
			const hasSampleFlags = (flags & 0x000400) !== 0;
			const hasSampleCto = (flags & 0x000800) !== 0;
			const perSampleBytes =
				(hasDuration ? 4 : 0) +
				(hasSize ? 4 : 0) +
				(hasSampleFlags ? 4 : 0) +
				(hasSampleCto ? 4 : 0);
			if (cursor + sampleCount * perSampleBytes > trun.byteLength) {
				throw new ExtractError("corrupt_container", "truncated trun entries");
			}

			if (!isAudioTraf && !hasSize) {
				if (sampleCount > 0 && (runningOffset < 0 || defaultSize < 0)) {
					throw new ExtractError("corrupt_container", "negative fMP4 span");
				}
				const nextOffset = runningOffset + sampleCount * defaultSize;
				if (!Number.isSafeInteger(nextOffset)) {
					throw new ExtractError("corrupt_container", "fMP4 offset overflow");
				}
				runningOffset = nextOffset;
				continue;
			}

			for (let i = 0; i < sampleCount; i += 1) {
				let duration = defaultDuration;
				let size = defaultSize;
				if (hasDuration) {
					duration = readUint32BE(trun, cursor);
					cursor += 4;
				}
				if (hasSize) {
					size = readUint32BE(trun, cursor);
					cursor += 4;
				}
				if (hasSampleFlags) cursor += 4; // sample_flags
				if (hasSampleCto) cursor += 4; // sample_cto

				if (runningOffset < 0 || size < 0) {
					throw new ExtractError("corrupt_container", "negative fMP4 span");
				}
				if (isAudioTraf) {
					out.push({
						sourceOffset: runningOffset,
						byteLength: size,
						duration,
					});
				}
				runningOffset += size;
				if (!Number.isSafeInteger(runningOffset)) {
					throw new ExtractError("corrupt_container", "fMP4 offset overflow");
				}
			}
		}
		prevTrafEnd = runningOffset;
	});

	return out;
}

async function extractFragmentedMp4(params: {
	source: RandomAccessMediaSource;
	moov: ParsedMoov;
	track: ParsedMoovTrack;
	startOffset: number;
	maxOutputBytes: number;
	maxMetadataBytes: number;
	signal?: AbortSignal;
}): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	mime: ExtractedAudioMime;
	extension: "m4a" | "mp3" | "wav";
	audioCodec: string;
}> {
	const stbl = params.track.stbl;
	if (!stbl) {
		throw new ExtractError("no_audio_track", "fMP4 track missing stbl");
	}
	const format = stbl.format;
	const stream = await params.source.openStream(
		params.startOffset,
		params.signal,
	);
	const reader = new StreamByteReader(stream, params.signal);

	let fileOffset = params.startOffset;
	let boxCount = 0;
	let totalAudioBytes = 0;
	let totalSamples = 0;
	const sampleDurations: number[] = [];
	const sampleSizes: number[] = [];
	const extractedChunks: Uint8Array[] = [];
	let pendingSpans: FragmentSampleSpan[] = [];

	try {
		while (!(await reader.isEof())) {
			throwIfAborted(params.signal);
			boxCount += 1;
			if (boxCount > MAX_TOP_LEVEL_BOXES * 8) {
				throw new ExtractError("corrupt_container", "too many fMP4 boxes");
			}
			const boxStart = fileOffset;
			const hdr8 = await reader.readExact(8);
			const rawSize = readUint32BE(hdr8, 0);
			const type = readFourCC(hdr8, 4);
			let headerSize = 8;
			let boxSize: number;
			if (rawSize === 0) {
				boxSize = params.source.size - boxStart;
			} else if (rawSize === 1) {
				const ext = await reader.readExact(8);
				boxSize = readUint64Safe(ext, 0);
				headerSize = 16;
			} else if (rawSize >= 8) {
				boxSize = rawSize;
			} else {
				throw new ExtractError("corrupt_container", "invalid fMP4 box size");
			}
			if (boxSize < headerSize || boxStart + boxSize > params.source.size) {
				throw new ExtractError("corrupt_container", "fMP4 box out of bounds");
			}
			const payloadStart = boxStart + headerSize;
			const payloadSize = boxSize - headerSize;
			const boxEnd = boxStart + boxSize;

			if (type === "moof") {
				if (boxSize > params.maxMetadataBytes) {
					throw new ExtractError(
						"corrupt_container",
						"moof exceeds maxMetadataBytes",
					);
				}
				const moofPayload = await reader.readExact(payloadSize);
				const spans = parseMoofAudioSpans(
					moofPayload,
					boxStart,
					params.track.trackId,
					params.moov.trexByTrackId,
					1024,
					totalSamples,
				);
				for (const s of spans) {
					if (s.sourceOffset + s.byteLength > params.source.size) {
						throw new ExtractError(
							"corrupt_container",
							"fMP4 sample out of bounds",
						);
					}
					totalAudioBytes += s.byteLength;
					totalSamples += 1;
					sampleDurations.push(s.duration);
					sampleSizes.push(s.byteLength);
				}
				const projected =
					format.kind === "pcm"
						? computeWavOutputBytes(format, totalAudioBytes)
						: format.kind === "raw_mp3"
							? totalAudioBytes
							: totalAudioBytes + 4096;
				if (projected > params.maxOutputBytes) {
					throw new ExtractError(
						"audio_too_large",
						"extracted fMP4 audio exceeds maximum bytes",
						projected,
					);
				}
				pendingSpans = spans.sort((a, b) => a.sourceOffset - b.sourceOffset);
				fileOffset = boxEnd;
			} else if (type === "mdat" && pendingSpans.length > 0) {
				let cursor = payloadStart;
				for (const span of pendingSpans) {
					if (
						span.sourceOffset >= payloadStart &&
						span.sourceOffset + span.byteLength <= boxEnd
					) {
						if (span.sourceOffset > cursor) {
							await reader.skipExact(span.sourceOffset - cursor);
							cursor = span.sourceOffset;
						}
						if (span.byteLength > 0) {
							const data = await reader.readExact(span.byteLength);
							extractedChunks.push(data);
							cursor += span.byteLength;
						}
					}
				}
				if (boxEnd > cursor) {
					await reader.skipExact(boxEnd - cursor);
				}
				pendingSpans = [];
				fileOffset = boxEnd;
			} else {
				await reader.skipExact(payloadSize);
				fileOffset = boxEnd;
			}
		}
	} finally {
		await reader.close();
	}

	if (totalSamples === 0 || totalAudioBytes === 0) {
		throw new ExtractError("no_audio_track", "fMP4 has no audio samples");
	}

	const audioPayload = concatUint8Arrays(extractedChunks);
	if (format.kind === "raw_mp3") {
		return {
			bytes: audioPayload,
			mime: "audio/mpeg",
			extension: "mp3",
			audioCodec: format.codec,
		};
	}
	if (format.kind === "pcm") {
		return {
			bytes: buildWavFromPcm(format, audioPayload),
			mime: "audio/wav",
			extension: "wav",
			audioCodec: format.codec,
		};
	}
	if (!format.normalizedSampleEntry) {
		throw new ExtractError(
			"corrupt_container",
			"missing normalized sample entry",
		);
	}

	let totalDuration = 0;
	for (const d of sampleDurations) totalDuration += d;
	const mvhdDuration =
		params.track.mdhdTimescale > 0
			? Math.round(
					(totalDuration / params.track.mdhdTimescale) *
						params.moov.mvhdTimescale,
				)
			: totalDuration;

	const outBytes = assembleFaststartM4a({
		mvhdTimescale: params.moov.mvhdTimescale,
		mvhdDuration: mvhdDuration || params.moov.mvhdDuration,
		tkhdDuration: mvhdDuration || params.track.tkhdDuration,
		mdhdTimescale: params.track.mdhdTimescale,
		mdhdDuration: totalDuration || params.track.mdhdDuration,
		mdhdLanguage: params.track.mdhdLanguage,
		edtsBox: params.track.edtsBox,
		normalizedSampleEntry: format.normalizedSampleEntry,
		sttsBox: buildSttsFromDurations(sampleDurations),
		stscBox: buildStscBoxFromSpans([{ samplesInChunk: totalSamples }]),
		stszBox: buildStszBox(sampleSizes),
		chunkOutputOffsets: [0],
		sgpdBox: stbl.sgpdPayload,
		sbgpBox: stbl.sbgpPayload,
		audioPayload,
	});
	return {
		bytes: outBytes,
		mime: "audio/mp4",
		extension: "m4a",
		audioCodec: format.codec,
	};
}

// ─── Algorithm A: ISO BMFF / QuickTime Entry ─────────────────────────────────

async function extractIsoBmffOrQuickTime(params: {
	source: RandomAccessMediaSource;
	head: Uint8Array;
	hasFtyp: boolean;
	maxOutputBytes: number;
	maxMetadataBytes: number;
	signal?: AbortSignal;
}): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	mime: ExtractedAudioMime;
	extension: "m4a" | "mp3" | "wav";
	sourceContainer: "mp4" | "quicktime" | "fmp4";
	audioCodec: string;
}> {
	const { source, head, maxOutputBytes, maxMetadataBytes, signal } = params;
	let cursor = 0;
	let boxCount = 0;
	let containerKind: "mp4" | "quicktime" = params.hasFtyp ? "mp4" : "quicktime";
	let parsedMoov: ParsedMoov | null = null;
	let moovEndOffset = 0;
	let firstMoofOffset: number | null = null;

	const readBoxHeaderAt = async (offset: number): Promise<Uint8Array> => {
		const need = Math.min(8, source.size - offset);
		if (offset + need <= head.byteLength) {
			return head.subarray(offset, offset + need);
		}
		return source.readRange(offset, need, signal);
	};

	while (cursor + 8 <= source.size) {
		throwIfAborted(signal);
		boxCount += 1;
		if (boxCount > MAX_TOP_LEVEL_BOXES) {
			throw new ExtractError("corrupt_container", "too many top-level boxes");
		}
		const hdr = await readBoxHeaderAt(cursor);
		if (hdr.byteLength < 8) {
			throw new ExtractError("corrupt_container", "truncated top-level header");
		}
		const rawSize = readUint32BE(hdr, 0);
		const type = readFourCC(hdr, 4);
		let headerSize = 8;
		let boxSize: number;
		if (rawSize === 0) {
			boxSize = source.size - cursor;
		} else if (rawSize === 1) {
			if (cursor + 16 > source.size) {
				throw new ExtractError(
					"corrupt_container",
					"truncated largesize header",
				);
			}
			const ext =
				cursor + 16 <= head.byteLength
					? head.subarray(cursor + 8, cursor + 16)
					: await source.readRange(cursor + 8, 8, signal);
			if (ext.byteLength < 8) {
				throw new ExtractError(
					"corrupt_container",
					"truncated largesize header",
				);
			}
			boxSize = readUint64Safe(ext, 0);
			headerSize = 16;
		} else if (rawSize >= 8) {
			boxSize = rawSize;
		} else {
			throw new ExtractError("corrupt_container", "invalid top-level box size");
		}
		if (boxSize < headerSize || cursor + boxSize > source.size) {
			throw new ExtractError(
				"corrupt_container",
				"top-level box out of bounds",
			);
		}
		const nextCursor = cursor + boxSize;
		if (nextCursor <= cursor) {
			throw new ExtractError(
				"corrupt_container",
				"top-level box cursor stalled",
			);
		}

		if (type === "ftyp" && boxSize >= 16) {
			const ftypPayload = await source.readRange(
				cursor + headerSize,
				Math.min(boxSize - headerSize, 64),
				signal,
			);
			const majorBrand = readFourCC(ftypPayload, 0);
			if (Object.hasOwn(BANNED_IMAGE_FTYP_BRANDS, majorBrand)) {
				throw new ExtractError(
					"unsupported_container",
					`banned image brand ${majorBrand}`,
				);
			}
			if (majorBrand === "qt  ") {
				containerKind = "quicktime";
			}
		} else if (type === "moov") {
			if (boxSize > maxMetadataBytes) {
				throw new ExtractError("corrupt_container", "moov box exceeds limit");
			}
			const moovPayload = await source.readRange(
				cursor + headerSize,
				boxSize - headerSize,
				signal,
			);
			if (moovPayload.byteLength !== boxSize - headerSize) {
				throw new ExtractError("corrupt_container", "truncated moov payload");
			}
			parsedMoov = parseMoovPayload(moovPayload, 0, moovPayload.byteLength);
			moovEndOffset = nextCursor;

			if (parsedMoov.hasMvex) {
				// Fast path for fMP4: do not scan remaining moof boxes sequentially!
				const track = selectBestAudioTrack(parsedMoov);
				const fmp4Res = await extractFragmentedMp4({
					source,
					moov: parsedMoov,
					track,
					startOffset: moovEndOffset,
					maxOutputBytes,
					maxMetadataBytes,
					signal,
				});
				return { ...fmp4Res, sourceContainer: "fmp4" };
			}
			const best = selectBestAudioTrack(parsedMoov);
			if ((best.stbl?.totalSamples ?? 0) > 0) {
				// Non-fragmented moov has full stbl; no need to scan boxes past moov.
				break;
			}
		} else if (type === "moof") {
			if (firstMoofOffset === null) firstMoofOffset = cursor;
			if (parsedMoov !== null) break;
		} else if (!Object.hasOwn(SKIPPABLE_TOP_LEVEL_BOXES, type)) {
			// Other small metadata boxes (wide/meta/uuid/etc.) — safely skipped.
		}

		cursor = nextCursor;
	}

	if (!parsedMoov) {
		throw new ExtractError("corrupt_container", "ISO BMFF missing moov box");
	}

	const track = selectBestAudioTrack(parsedMoov);
	const stbl = track.stbl;
	if (!stbl) {
		throw new ExtractError("no_audio_track", "missing stbl on audio track");
	}

	if (firstMoofOffset !== null && stbl.totalSamples === 0) {
		const fmp4Res = await extractFragmentedMp4({
			source,
			moov: parsedMoov,
			track,
			startOffset: Math.min(moovEndOffset, firstMoofOffset),
			maxOutputBytes,
			maxMetadataBytes,
			signal,
		});
		return { ...fmp4Res, sourceContainer: "fmp4" };
	}

	if (stbl.totalSamples === 0) {
		throw new ExtractError("no_audio_track", "audio track has 0 samples");
	}

	const { spans, totalAudioBytes } = buildAudioChunkSpans(stbl, source.size);
	if (totalAudioBytes === 0 || spans.length === 0) {
		throw new ExtractError("no_audio_track", "audio track has 0 audio bytes");
	}

	const format = stbl.format;
	// Fail-fast BEFORE touching any mdat byte!
	if (format.kind === "raw_mp3") {
		if (totalAudioBytes > maxOutputBytes) {
			throw new ExtractError(
				"audio_too_large",
				"extracted MP3 audio exceeds maximum bytes",
				totalAudioBytes,
			);
		}
		const audioPayload = await readAudioSpansAdaptive(
			source,
			spans,
			totalAudioBytes,
			signal,
		);
		return {
			bytes: audioPayload,
			mime: "audio/mpeg",
			extension: "mp3",
			sourceContainer: containerKind,
			audioCodec: format.codec,
		};
	}

	if (format.kind === "pcm") {
		const projectedWavBytes = computeWavOutputBytes(format, totalAudioBytes);
		if (projectedWavBytes > maxOutputBytes) {
			throw new ExtractError(
				"audio_too_large",
				"extracted WAV audio exceeds maximum bytes",
				projectedWavBytes,
			);
		}
		const pcmPayload = await readAudioSpansAdaptive(
			source,
			spans,
			totalAudioBytes,
			signal,
		);
		const wavBytes = buildWavFromPcm(format, pcmPayload);
		return {
			bytes: wavBytes,
			mime: "audio/wav",
			extension: "wav",
			sourceContainer: containerKind,
			audioCodec: format.codec,
		};
	}

	if (!format.normalizedSampleEntry) {
		throw new ExtractError(
			"corrupt_container",
			"missing normalized sample entry",
		);
	}

	const sttsBox = makeBox("stts", stbl.sttsPayload);
	const stscBox = buildStscBoxFromSpans(spans);
	const stszBox = buildStszBox(stbl.sampleSizes);
	const overhead = estimateM4aOverhead({
		edtsBox: track.edtsBox,
		normalizedSampleEntry: format.normalizedSampleEntry,
		sttsBox,
		stscBox,
		stszBox,
		chunkCount: spans.length,
		sgpdBox: stbl.sgpdPayload,
		sbgpBox: stbl.sbgpPayload,
	});
	const projectedBytes = overhead + totalAudioBytes;
	if (projectedBytes > maxOutputBytes) {
		throw new ExtractError(
			"audio_too_large",
			"extracted M4A audio exceeds maximum bytes",
			projectedBytes,
		);
	}

	const audioPayload = await readAudioSpansAdaptive(
		source,
		spans,
		totalAudioBytes,
		signal,
	);
	const outBytes = assembleFaststartM4a({
		mvhdTimescale: parsedMoov.mvhdTimescale,
		mvhdDuration: parsedMoov.mvhdDuration,
		tkhdDuration: track.tkhdDuration,
		mdhdTimescale: track.mdhdTimescale,
		mdhdDuration: track.mdhdDuration,
		mdhdLanguage: track.mdhdLanguage,
		edtsBox: track.edtsBox,
		normalizedSampleEntry: format.normalizedSampleEntry,
		sttsBox,
		stscBox,
		stszBox,
		chunkOutputOffsets: spans.map((s) => s.outputOffset),
		sgpdBox: stbl.sgpdPayload,
		sbgpBox: stbl.sbgpPayload,
		audioPayload,
	});
	return {
		bytes: outBytes,
		mime: "audio/mp4",
		extension: "m4a",
		sourceContainer: containerKind,
		audioCodec: format.codec,
	};
}

// ─── Algorithm C: WebM / EBML Streaming Extractor ─────────────────────────────

const EBML_ID = 0x1a45dfa3;
const SEGMENT_ID = 0x18538067;
const SEEK_HEAD_ID = 0x114d9b74;
const SEEK_ID = 0x4dbb;
const SEEK_ENTRY_ID = 0x53ab;
const SEEK_POS_ID = 0x53ac;
const INFO_ID = 0x1549a966;
const TRACKS_ID = 0x1654ae6b;
const TRACK_ENTRY_ID = 0xae;
const TRACK_NUMBER_ID = 0xd7;
const TRACK_TYPE_ID = 0x83;
const CODEC_ID = 0x86;
const CLUSTER_ID = 0x1f43b675;
const TIMESTAMP_ID = 0xe7;
const SIMPLE_BLOCK_ID = 0xa3;
const BLOCK_GROUP_ID = 0xa0;
const BLOCK_ID = 0xa1;
const BLOCK_DURATION_ID = 0x9b;
const DISCARD_PADDING_ID = 0x75a2;
const VOID_ID = 0xec;
const CRC32_ID = 0xbf;

const LEVEL1_ELEMENT_IDS = new Set<number>([
	SEEK_HEAD_ID,
	INFO_ID,
	TRACKS_ID,
	CLUSTER_ID,
	0x1c53bb6b, // Cues
	0x1254c367, // Tags
	0x1941a469, // Attachments
	0x1043a770, // Chapters
]);

const SUPPORTED_WEBM_AUDIO_CODECS = new Set(["A_OPUS", "A_VORBIS"]);

function readVintFromBuffer(
	buf: Uint8Array,
	pos: number,
	keepMarkerBit: boolean,
): { value: number; length: number; allOnes: boolean } | null {
	if (pos >= buf.byteLength) return null;
	const b0 = buf[pos] ?? 0;
	if (b0 === 0) return null;
	let len = 1;
	let mask = 0x80;
	while (len <= 8 && (b0 & mask) === 0) {
		len += 1;
		mask >>= 1;
	}
	if (len > 8 || pos + len > buf.byteLength) return null;

	const firstPayload = keepMarkerBit ? b0 : b0 & ~mask;
	let val = firstPayload;
	let allOnes = !keepMarkerBit && firstPayload === mask - 1;
	for (let i = 1; i < len; i += 1) {
		const bi = buf[pos + i] ?? 0;
		if (bi !== 0xff) allOnes = false;
		val = val * 256 + bi;
	}
	if (allOnes) {
		return { value: 0, length: len, allOnes: true };
	}
	if (!Number.isSafeInteger(val)) {
		throw new ExtractError(
			"corrupt_container",
			"EBML VINT exceeds safe integer",
		);
	}
	return { value: val, length: len, allOnes: false };
}

function encodeEbmlId(id: number): Uint8Array<ArrayBuffer> {
	if (id <= 0xff) return new Uint8Array([id]);
	if (id <= 0xffff) return new Uint8Array([(id >>> 8) & 0xff, id & 0xff]);
	if (id <= 0xffffff) {
		return new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff]);
	}
	return new Uint8Array([
		(id >>> 24) & 0xff,
		(id >>> 16) & 0xff,
		(id >>> 8) & 0xff,
		id & 0xff,
	]);
}

function encodeEbmlSize(size: number): Uint8Array<ArrayBuffer> {
	for (let len = 1; len <= 8; len += 1) {
		const maxPayload = 2 ** (7 * len) - 2; // never emit all-1s (unknown size)
		if (size <= maxPayload) {
			const out = new Uint8Array(len);
			let v = size;
			for (let i = len - 1; i >= 0; i -= 1) {
				out[i] = v & 0xff;
				v = Math.floor(v / 256);
			}
			out[0] = (out[0] ?? 0) | (1 << (8 - len));
			return out;
		}
	}
	throw new ExtractError("corrupt_container", "EBML size too large to encode");
}

function wrapEbmlElement(
	id: number,
	payload: Uint8Array | readonly Uint8Array[],
): Uint8Array<ArrayBuffer> {
	const idBytes = encodeEbmlId(id);
	const body = Array.isArray(payload)
		? concatUint8Arrays(payload)
		: (payload as Uint8Array);
	const sizeBytes = encodeEbmlSize(body.byteLength);
	return concatUint8Arrays([idBytes, sizeBytes, body]);
}

function buildCompactWebmEbmlHeader(): Uint8Array<ArrayBuffer> {
	// 36 bytes total: DocType "webm" sits inside bytes 0..63 for magic peek!
	return new Uint8Array([
		0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
		0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
		0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02,
	]);
}

async function readEbmlHeaderFromStream(reader: StreamByteReader): Promise<{
	id: number;
	size: number;
	unknownSize: boolean;
	headerBytes: number;
}> {
	const peek0 = await reader.peek(1);
	if (peek0.byteLength === 0) {
		throw new ExtractError(
			"corrupt_container",
			"unexpected EOF reading EBML ID",
		);
	}
	const b0 = peek0[0] ?? 0;
	if (b0 === 0) {
		throw new ExtractError("corrupt_container", "invalid EBML ID 0x00");
	}
	let idLen = 1;
	let mask = 0x80;
	while (idLen <= 4 && (b0 & mask) === 0) {
		idLen += 1;
		mask >>= 1;
	}
	if (idLen > 4) {
		throw new ExtractError("corrupt_container", "EBML ID > 4 bytes");
	}
	const idBytes = await reader.readExact(idLen);
	const idInfo = readVintFromBuffer(idBytes, 0, true);
	if (!idInfo) {
		throw new ExtractError("corrupt_container", "invalid EBML ID");
	}

	const peekSize0 = await reader.peek(1);
	if (peekSize0.byteLength === 0) {
		throw new ExtractError(
			"corrupt_container",
			"unexpected EOF reading EBML size",
		);
	}
	const sb0 = peekSize0[0] ?? 0;
	if (sb0 === 0) {
		throw new ExtractError("corrupt_container", "invalid EBML size 0x00");
	}
	let sizeLen = 1;
	let sMask = 0x80;
	while (sizeLen <= 8 && (sb0 & sMask) === 0) {
		sizeLen += 1;
		sMask >>= 1;
	}
	if (sizeLen > 8) {
		throw new ExtractError("corrupt_container", "EBML size > 8 bytes");
	}
	const sizeBytes = await reader.readExact(sizeLen);
	const sizeInfo = readVintFromBuffer(sizeBytes, 0, false);
	if (!sizeInfo) {
		throw new ExtractError("corrupt_container", "invalid EBML size");
	}
	return {
		id: idInfo.value,
		size: sizeInfo.value,
		unknownSize: sizeInfo.allOnes,
		headerBytes: idLen + sizeLen,
	};
}

async function peekEbmlIdFromStream(
	reader: StreamByteReader,
): Promise<number | null> {
	const first = await reader.peek(1);
	if (first.byteLength === 0) return null;
	const b0 = first[0] ?? 0;
	if (b0 === 0) return null;
	let idLen = 1;
	let mask = 0x80;
	while (idLen <= 4 && (b0 & mask) === 0) {
		idLen += 1;
		mask >>= 1;
	}
	if (idLen > 4) return null;
	const buf = await reader.peek(idLen);
	if (buf.byteLength < idLen) return null;
	const info = readVintFromBuffer(buf, 0, true);
	return info?.value ?? null;
}

function readEbmlElementFromBuffer(
	buf: Uint8Array,
	pos: number,
	end: number,
): {
	id: number;
	payloadStart: number;
	payloadEnd: number;
	nextPos: number;
} {
	const idInfo = readVintFromBuffer(buf, pos, true);
	if (!idInfo) {
		throw new ExtractError("corrupt_container", "invalid EBML element ID");
	}
	const sizeInfo = readVintFromBuffer(buf, pos + idInfo.length, false);
	if (!sizeInfo || sizeInfo.allOnes) {
		throw new ExtractError("corrupt_container", "invalid EBML element size");
	}
	const payloadStart = pos + idInfo.length + sizeInfo.length;
	const payloadEnd = payloadStart + sizeInfo.value;
	if (payloadEnd > end || payloadEnd <= pos) {
		throw new ExtractError("corrupt_container", "EBML element out of bounds");
	}
	return {
		id: idInfo.value,
		payloadStart,
		payloadEnd,
		nextPos: payloadEnd,
	};
}

function readEbmlUint(buf: Uint8Array, start: number, end: number): number {
	let val = 0;
	for (let i = start; i < end; i += 1) {
		val = val * 256 + (buf[i] ?? 0);
	}
	return val;
}

function readEbmlAscii(buf: Uint8Array, start: number, end: number): string {
	let out = "";
	for (let i = start; i < end; i += 1) {
		const b = buf[i] ?? 0;
		if (b === 0) break;
		out += String.fromCharCode(b);
	}
	return out;
}

function parseEbmlHeaderDocType(buf: Uint8Array): string {
	let p = 0;
	while (p < buf.byteLength) {
		const el = readEbmlElementFromBuffer(buf, p, buf.byteLength);
		if (el.id === 0x4282) {
			return readEbmlAscii(buf, el.payloadStart, el.payloadEnd);
		}
		p = el.nextPos;
	}
	return "";
}

function parseSeekHeadTracksOffset(buf: Uint8Array): number | null {
	let p = 0;
	while (p < buf.byteLength) {
		const el = readEbmlElementFromBuffer(buf, p, buf.byteLength);
		if (el.id === SEEK_ID) {
			let sp = el.payloadStart;
			let seekId = 0;
			let seekPos: number | null = null;
			while (sp < el.payloadEnd) {
				const sub = readEbmlElementFromBuffer(buf, sp, el.payloadEnd);
				if (sub.id === SEEK_ENTRY_ID) {
					seekId = readEbmlUint(buf, sub.payloadStart, sub.payloadEnd);
				} else if (sub.id === SEEK_POS_ID) {
					seekPos = readEbmlUint(buf, sub.payloadStart, sub.payloadEnd);
				}
				sp = sub.nextPos;
			}
			if (seekId === TRACKS_ID && seekPos !== null) {
				return seekPos;
			}
		}
		p = el.nextPos;
	}
	return null;
}

function selectWebmAudioTrack(tracksPayload: Uint8Array): {
	trackNumber: number;
	codecId: string;
	audioTracksBox: Uint8Array<ArrayBuffer>;
} {
	let p = 0;
	let hasAnyAudioTrack = false;
	const candidates: Array<{
		trackNumber: number;
		codecId: string;
		rawEntry: Uint8Array;
		score: number;
	}> = [];

	while (p < tracksPayload.byteLength) {
		const el = readEbmlElementFromBuffer(
			tracksPayload,
			p,
			tracksPayload.byteLength,
		);
		if (el.id === TRACK_ENTRY_ID) {
			let tp = el.payloadStart;
			let trackNumber = 0;
			let trackType = 0;
			let codecId = "";
			while (tp < el.payloadEnd) {
				const sub = readEbmlElementFromBuffer(tracksPayload, tp, el.payloadEnd);
				if (sub.id === TRACK_NUMBER_ID) {
					trackNumber = readEbmlUint(
						tracksPayload,
						sub.payloadStart,
						sub.payloadEnd,
					);
				} else if (sub.id === TRACK_TYPE_ID) {
					trackType = readEbmlUint(
						tracksPayload,
						sub.payloadStart,
						sub.payloadEnd,
					);
				} else if (sub.id === CODEC_ID) {
					codecId = readEbmlAscii(
						tracksPayload,
						sub.payloadStart,
						sub.payloadEnd,
					);
				}
				tp = sub.nextPos;
			}
			if (trackType === 2) {
				hasAnyAudioTrack = true;
				if (SUPPORTED_WEBM_AUDIO_CODECS.has(codecId) && trackNumber > 0) {
					candidates.push({
						trackNumber,
						codecId,
						rawEntry: tracksPayload.slice(el.payloadStart, el.payloadEnd),
						score: codecId === "A_OPUS" ? 2 : 1,
					});
				}
			}
		}
		p = el.nextPos;
	}

	if (!hasAnyAudioTrack) {
		throw new ExtractError(
			"no_audio_track",
			"WebM container has no audio track",
		);
	}
	if (candidates.length === 0) {
		throw new ExtractError(
			"unsupported_container",
			"WebM audio codec is not A_OPUS or A_VORBIS",
		);
	}
	candidates.sort((a, b) => b.score - a.score);
	const best = candidates[0];
	if (!best) {
		throw new ExtractError("no_audio_track", "no WebM audio track found");
	}
	const wrappedEntry = wrapEbmlElement(TRACK_ENTRY_ID, best.rawEntry);
	return {
		trackNumber: best.trackNumber,
		codecId: best.codecId,
		audioTracksBox: wrapEbmlElement(TRACKS_ID, wrappedEntry),
	};
}

async function extractWebmAudio(params: {
	source: RandomAccessMediaSource;
	maxOutputBytes: number;
	maxMetadataBytes: number;
	signal?: AbortSignal;
}): Promise<{
	bytes: Uint8Array<ArrayBuffer>;
	mime: "audio/webm";
	extension: "webm";
	sourceContainer: "webm";
	audioCodec: string;
}> {
	const { source, maxOutputBytes, maxMetadataBytes, signal } = params;
	const stream = await source.openStream(0, signal);
	const reader = new StreamByteReader(stream, signal);
	let elementCount = 0;

	const tickElement = () => {
		elementCount += 1;
		if (elementCount > MAX_EBML_ELEMENTS) {
			throw new ExtractError(
				"corrupt_container",
				"EBML element limit exceeded",
			);
		}
	};

	try {
		const ebmlHdr = await readEbmlHeaderFromStream(reader);
		if (ebmlHdr.id !== EBML_ID || ebmlHdr.unknownSize || ebmlHdr.size > 4096) {
			throw new ExtractError(
				"unsupported_container",
				"invalid WebM EBML header",
			);
		}
		const ebmlBody = await reader.readExact(ebmlHdr.size);
		const docType = parseEbmlHeaderDocType(ebmlBody);
		if (docType !== "webm" && docType !== "matroska") {
			throw new ExtractError(
				"unsupported_container",
				`unsupported EBML DocType ${docType}`,
			);
		}

		const segHdr = await readEbmlHeaderFromStream(reader);
		if (segHdr.id !== SEGMENT_ID) {
			throw new ExtractError(
				"corrupt_container",
				"missing WebM Segment element",
			);
		}
		const segmentDataOffset = reader.bytesRead;
		const segmentEnd = segHdr.unknownSize
			? Number.MAX_SAFE_INTEGER
			: Math.min(source.size, segmentDataOffset + segHdr.size);

		const ebmlOutHeader = buildCompactWebmEbmlHeader();
		let infoElement: Uint8Array | null = null;
		let selectedAudioTrack: ReturnType<typeof selectWebmAudioTrack> | null =
			null;
		let tracksSeekOffset: number | null = null;
		const outClusters: Uint8Array[] = [];
		let audioBlockCount = 0;
		let runningOutputBytes = ebmlOutHeader.byteLength + 16;

		while (reader.bytesRead < segmentEnd && !(await reader.isEof())) {
			throwIfAborted(signal);
			tickElement();
			const el = await readEbmlHeaderFromStream(reader);

			if (el.id === SEEK_HEAD_ID) {
				if (!el.unknownSize && el.size <= maxMetadataBytes) {
					const buf = await reader.readExact(el.size);
					tracksSeekOffset = parseSeekHeadTracksOffset(buf);
				} else if (!el.unknownSize) {
					await reader.skipExact(el.size);
				} else {
					throw new ExtractError("corrupt_container", "unknown-size SeekHead");
				}
				continue;
			}

			if (el.id === INFO_ID) {
				if (el.unknownSize || el.size > maxMetadataBytes) {
					throw new ExtractError("corrupt_container", "invalid WebM Info");
				}
				const infoPayload = await reader.readExact(el.size);
				infoElement = wrapEbmlElement(INFO_ID, infoPayload);
				runningOutputBytes += infoElement.byteLength;
				if (runningOutputBytes > maxOutputBytes) {
					throw new ExtractError(
						"audio_too_large",
						"WebM header metadata exceeds maxOutputBytes",
						runningOutputBytes,
					);
				}
				continue;
			}

			if (el.id === TRACKS_ID) {
				if (el.unknownSize || el.size > maxMetadataBytes) {
					throw new ExtractError("corrupt_container", "invalid WebM Tracks");
				}
				const tracksPayload = await reader.readExact(el.size);
				if (!selectedAudioTrack) {
					selectedAudioTrack = selectWebmAudioTrack(tracksPayload);
					runningOutputBytes += selectedAudioTrack.audioTracksBox.byteLength;
					if (runningOutputBytes > maxOutputBytes) {
						throw new ExtractError(
							"audio_too_large",
							"WebM tracks metadata exceeds maxOutputBytes",
							runningOutputBytes,
						);
					}
				}
				continue;
			}

			if (el.id === CLUSTER_ID) {
				if (!selectedAudioTrack) {
					if (tracksSeekOffset !== null) {
						const absOffset = segmentDataOffset + tracksSeekOffset;
						const peekHdr = await source.readRange(absOffset, 12, signal);
						const idInfo = readVintFromBuffer(peekHdr, 0, true);
						const szInfo = idInfo
							? readVintFromBuffer(peekHdr, idInfo.length, false)
							: null;
						if (
							idInfo?.value === TRACKS_ID &&
							szInfo &&
							!szInfo.allOnes &&
							szInfo.value <= maxMetadataBytes
						) {
							const tPayload = await source.readRange(
								absOffset + idInfo.length + szInfo.length,
								szInfo.value,
								signal,
							);
							selectedAudioTrack = selectWebmAudioTrack(tPayload);
							runningOutputBytes +=
								selectedAudioTrack.audioTracksBox.byteLength;
						} else {
							throw new ExtractError(
								"unsupported_container",
								"WebM SeekHead Tracks invalid",
							);
						}
					} else {
						throw new ExtractError(
							"unsupported_container",
							"WebM Cluster appeared before Tracks",
						);
					}
				}

				const audioTrackNumber = selectedAudioTrack.trackNumber;
				const clusterEnd = el.unknownSize
					? segmentEnd
					: Math.min(segmentEnd, reader.bytesRead + el.size);
				const clusterChildren: Uint8Array[] = [];
				let clusterHasAudio = false;

				while (reader.bytesRead < clusterEnd && !(await reader.isEof())) {
					throwIfAborted(signal);
					if (el.unknownSize) {
						const nextId = await peekEbmlIdFromStream(reader);
						if (nextId === null || LEVEL1_ELEMENT_IDS.has(nextId)) {
							break;
						}
					}
					tickElement();
					const cEl = await readEbmlHeaderFromStream(reader);
					if (cEl.unknownSize) {
						throw new ExtractError(
							"corrupt_container",
							"unknown-size element inside WebM Cluster",
						);
					}

					if (cEl.id === TIMESTAMP_ID) {
						if (cEl.size > 16) {
							throw new ExtractError("corrupt_container", "invalid Timestamp");
						}
						const tsPayload = await reader.readExact(cEl.size);
						clusterChildren.push(wrapEbmlElement(TIMESTAMP_ID, tsPayload));
					} else if (cEl.id === SIMPLE_BLOCK_ID) {
						if (cEl.size < 4) {
							await reader.skipExact(cEl.size);
							continue;
						}
						const trackPeek = await reader.readUpTo(Math.min(4, cEl.size));
						const tVint = readVintFromBuffer(trackPeek, 0, false);
						if (!tVint) {
							throw new ExtractError(
								"corrupt_container",
								"invalid SimpleBlock track number",
							);
						}
						const remaining = cEl.size - trackPeek.byteLength;
						if (tVint.value === audioTrackNumber) {
							const rest = await reader.readExact(remaining);
							const payload = concatUint8Arrays([trackPeek, rest]);
							const wrapped = wrapEbmlElement(SIMPLE_BLOCK_ID, payload);
							runningOutputBytes += wrapped.byteLength;
							if (runningOutputBytes > maxOutputBytes) {
								throw new ExtractError(
									"audio_too_large",
									"extracted WebM audio exceeds maximum bytes",
									runningOutputBytes,
								);
							}
							clusterChildren.push(wrapped);
							clusterHasAudio = true;
							audioBlockCount += 1;
						} else {
							// Skip video SimpleBlock payload with 0 allocation
							await reader.skipExact(remaining);
						}
					} else if (cEl.id === BLOCK_GROUP_ID) {
						const bgEnd = reader.bytesRead + cEl.size;
						let discardedByTrack = false;
						let matchedAudio = false;
						let blockWrapped: Uint8Array | null = null;
						const keptSubElements: Uint8Array[] = [];
						let bufferedMetaSize = 0;

						while (reader.bytesRead < bgEnd) {
							throwIfAborted(signal);
							tickElement();
							const sub = await readEbmlHeaderFromStream(reader);
							if (sub.unknownSize || reader.bytesRead + sub.size > bgEnd) {
								throw new ExtractError(
									"corrupt_container",
									"invalid BlockGroup child size",
								);
							}
							if (discardedByTrack) {
								await reader.skipExact(sub.size);
								continue;
							}
							if (sub.id === BLOCK_ID) {
								if (sub.size < 4) {
									discardedByTrack = true;
									await reader.skipExact(sub.size);
									continue;
								}
								const trackPeek = await reader.readUpTo(Math.min(4, sub.size));
								const tVint = readVintFromBuffer(trackPeek, 0, false);
								const remaining = sub.size - trackPeek.byteLength;
								if (tVint && tVint.value === audioTrackNumber) {
									matchedAudio = true;
									const rest = await reader.readExact(remaining);
									blockWrapped = wrapEbmlElement(
										BLOCK_ID,
										concatUint8Arrays([trackPeek, rest]),
									);
								} else {
									discardedByTrack = true;
									keptSubElements.length = 0;
									await reader.skipExact(remaining);
								}
							} else if (
								sub.id === BLOCK_DURATION_ID ||
								sub.id === DISCARD_PADDING_ID
							) {
								if (
									bufferedMetaSize + sub.size <= MAX_BLOCK_GROUP_BYTES &&
									sub.size <= 64
								) {
									const subBytes = await reader.readExact(sub.size);
									bufferedMetaSize += sub.size;
									keptSubElements.push(wrapEbmlElement(sub.id, subBytes));
								} else {
									await reader.skipExact(sub.size);
								}
							} else {
								await reader.skipExact(sub.size);
							}
						}

						if (matchedAudio && blockWrapped) {
							const wrappedGroup = wrapEbmlElement(BLOCK_GROUP_ID, [
								blockWrapped,
								...keptSubElements,
							]);
							runningOutputBytes += wrappedGroup.byteLength;
							if (runningOutputBytes > maxOutputBytes) {
								throw new ExtractError(
									"audio_too_large",
									"extracted WebM audio exceeds maximum bytes",
									runningOutputBytes,
								);
							}
							clusterChildren.push(wrappedGroup);
							clusterHasAudio = true;
							audioBlockCount += 1;
						}
					} else {
						await reader.skipExact(cEl.size);
					}
				}

				if (clusterHasAudio) {
					const wrappedCluster = wrapEbmlElement(CLUSTER_ID, clusterChildren);
					// Account for Cluster header overhead (~6 bytes)
					runningOutputBytes += 6;
					if (runningOutputBytes > maxOutputBytes) {
						throw new ExtractError(
							"audio_too_large",
							"extracted WebM audio exceeds maximum bytes",
							runningOutputBytes,
						);
					}
					outClusters.push(wrappedCluster);
				}
				continue;
			}

			if (
				el.id === VOID_ID ||
				el.id === CRC32_ID ||
				el.id === 0x1c53bb6b || // Cues
				el.id === 0x1254c367 || // Tags
				el.id === 0x1941a469 || // Attachments
				el.id === 0x1043a770 // Chapters
			) {
				if (el.unknownSize) {
					throw new ExtractError(
						"corrupt_container",
						"unknown-size top-level non-cluster element",
					);
				}
				await reader.skipExact(el.size);
				continue;
			}

			if (el.unknownSize) {
				throw new ExtractError(
					"corrupt_container",
					"unknown-size unrecognized EBML element",
				);
			}
			await reader.skipExact(el.size);
		}

		if (!selectedAudioTrack || audioBlockCount === 0) {
			throw new ExtractError("no_audio_track", "WebM has 0 audio blocks");
		}

		const segmentParts: Uint8Array[] = [];
		if (infoElement) {
			segmentParts.push(infoElement);
		} else {
			// Minimal Info with TimecodeScale = 1_000_000 (1ms)
			segmentParts.push(
				wrapEbmlElement(
					INFO_ID,
					wrapEbmlElement(0x2ad7b1, new Uint8Array([0x0f, 0x42, 0x40])),
				),
			);
		}
		segmentParts.push(selectedAudioTrack.audioTracksBox, ...outClusters);

		const segmentElement = wrapEbmlElement(SEGMENT_ID, segmentParts);
		const finalBytes = concatUint8Arrays([ebmlOutHeader, segmentElement]);
		if (finalBytes.byteLength > maxOutputBytes) {
			throw new ExtractError(
				"audio_too_large",
				"extracted WebM output exceeds maximum bytes",
				finalBytes.byteLength,
			);
		}

		return {
			bytes: finalBytes,
			mime: "audio/webm",
			extension: "webm",
			sourceContainer: "webm",
			audioCodec: selectedAudioTrack.codecId,
		};
	} finally {
		await reader.close();
	}
}

// ─── Main Public Entrypoint & Self-Verification Gate ──────────────────────────

export async function extractAudioFromVideoSource(
	source: RandomAccessMediaSource,
	options?: ExtractAudioOptions,
): Promise<AudioExtractResult> {
	const signal = options?.signal;
	const maxOutputBytes = options?.maxOutputBytes ?? SPEAKING_AUDIO_MAX_BYTES;
	const maxMetadataBytes =
		options?.maxMetadataBytes ?? DEFAULT_MAX_METADATA_BYTES;

	try {
		throwIfAborted(signal);
		if (!Number.isSafeInteger(source.size) || source.size < 16) {
			return {
				ok: false,
				code: "corrupt_container",
				reason: "video container smaller than 16 bytes",
			};
		}

		const head = await source.readRange(0, Math.min(64, source.size), signal);
		if (head.byteLength < 16) {
			return {
				ok: false,
				code: "corrupt_container",
				reason: "truncated container header",
			};
		}

		let extracted: {
			bytes: Uint8Array<ArrayBuffer>;
			mime: ExtractedAudioMime;
			extension: "m4a" | "webm" | "wav" | "mp3";
			sourceContainer: AudioExtractContainerKind;
			audioCodec: string;
		};

		if (
			head[0] === 0x1a &&
			head[1] === 0x45 &&
			head[2] === 0xdf &&
			head[3] === 0xa3
		) {
			extracted = await extractWebmAudio({
				source,
				maxOutputBytes,
				maxMetadataBytes,
				signal,
			});
		} else if (readFourCC(head, 4) === "ftyp") {
			const majorBrand = readFourCC(head, 8);
			if (Object.hasOwn(BANNED_IMAGE_FTYP_BRANDS, majorBrand)) {
				return {
					ok: false,
					code: "unsupported_container",
					reason: `unsupported image brand ${majorBrand}`,
				};
			}
			extracted = await extractIsoBmffOrQuickTime({
				source,
				head,
				hasFtyp: true,
				maxOutputBytes,
				maxMetadataBytes,
				signal,
			});
		} else {
			const firstSize = readUint32BE(head, 0);
			const firstType = readFourCC(head, 4);
			const validLegacySize =
				firstSize === 0 ||
				firstSize === 1 ||
				(firstSize >= 8 && firstSize <= source.size);
			if (Object.hasOwn(LEGACY_QT_START_ATOMS, firstType) && validLegacySize) {
				extracted = await extractIsoBmffOrQuickTime({
					source,
					head,
					hasFtyp: false,
					maxOutputBytes,
					maxMetadataBytes,
					signal,
				});
			} else {
				return {
					ok: false,
					code: "unsupported_container",
					reason: "unrecognized video container magic bytes",
				};
			}
		}

		// Self-Verification Gate before emitting any success result
		if (extracted.bytes.byteLength === 0) {
			return {
				ok: false,
				code: "corrupt_container",
				reason: "extracted audio is empty",
			};
		}
		if (extracted.bytes.byteLength > maxOutputBytes) {
			return {
				ok: false,
				code: "audio_too_large",
				reason: "extracted audio exceeds maxOutputBytes",
				extractedSize: extracted.bytes.byteLength,
			};
		}
		const magicOk = matchesQuizMediaMagic(
			extracted.mime,
			extracted.bytes.subarray(
				0,
				Math.min(QUIZ_MEDIA_MAGIC_PEEK_BYTES, extracted.bytes.byteLength),
			),
			extracted.bytes.byteLength,
		);
		if (!magicOk) {
			return {
				ok: false,
				code: "corrupt_container",
				reason: `extracted ${extracted.mime} failed magic-byte self-check`,
			};
		}

		return {
			ok: true,
			bytes: extracted.bytes,
			mime: extracted.mime,
			extension: extracted.extension,
			sourceContainer: extracted.sourceContainer,
			audioCodec: extracted.audioCodec,
		};
	} catch (error) {
		if (isAbortLike(error, signal)) {
			return {
				ok: false,
				code: "aborted",
				reason: "extraction aborted",
			};
		}
		if (error instanceof ExtractError) {
			return {
				ok: false,
				code: error.code,
				reason: error.message,
				...(error.extractedSize !== undefined
					? { extractedSize: error.extractedSize }
					: {}),
			};
		}
		return {
			ok: false,
			code: "corrupt_container",
			reason:
				error instanceof Error ? error.message : "unexpected container error",
		};
	}
}
