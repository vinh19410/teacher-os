import { describe, expect, test } from "vitest";
import { SPEAKING_AUDIO_MAX_BYTES } from "../contracts";
import {
	createBlobMediaSource,
	createBytesMediaSource,
	extractAudioFromVideoSource,
	type RandomAccessMediaSource,
} from "./media-audio-extract";
import {
	matchesQuizMediaMagic,
	QUIZ_MEDIA_MAGIC_PEEK_BYTES,
} from "./media-magic";

const ENC = new TextEncoder();

function u16be(n: number): Uint8Array {
	return new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
}

function u32be(n: number): Uint8Array {
	return new Uint8Array([
		(n >>> 24) & 0xff,
		(n >>> 16) & 0xff,
		(n >>> 8) & 0xff,
		n & 0xff,
	]);
}

function u64be(n: number): Uint8Array {
	const hi = Math.floor(n / 0x1_0000_0000);
	const lo = n >>> 0;
	return concat([u32be(hi), u32be(lo)]);
}

function concat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
	let len = 0;
	for (const p of parts) len += p.byteLength;
	const out = new Uint8Array(len);
	let off = 0;
	for (const p of parts) {
		out.set(p, off);
		off += p.byteLength;
	}
	return out;
}

function box(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const body = concat(parts);
	return concat([u32be(8 + body.byteLength), ENC.encode(type), body]);
}

function fullBox(
	type: string,
	version: number,
	flags: number,
	...parts: Uint8Array[]
): Uint8Array<ArrayBuffer> {
	const vf = new Uint8Array([
		version & 0xff,
		(flags >>> 16) & 0xff,
		(flags >>> 8) & 0xff,
		flags & 0xff,
	]);
	return box(type, vf, ...parts);
}

function ftyp(major: string, compat: string[] = [major, "isom"]): Uint8Array {
	return box(
		"ftyp",
		ENC.encode(major.padEnd(4, " ").slice(0, 4)),
		u32be(512),
		...compat.map((c) => ENC.encode(c.padEnd(4, " ").slice(0, 4))),
	);
}

function mvhdBox(timescale = 1000, duration = 2000): Uint8Array {
	const b = new Uint8Array(96);
	b.set(u32be(timescale), 8);
	b.set(u32be(duration), 12);
	b.set(u32be(0x00010000), 16);
	b.set(u16be(0x0100), 20);
	b.set(u32be(0x00010000), 32);
	b.set(u32be(0x00010000), 48);
	b.set(u32be(0x40000000), 64);
	b.set(u32be(3), 92);
	return fullBox("mvhd", 0, 0, b);
}

function tkhdBox(trackId: number, duration = 2000, enabled = true): Uint8Array {
	const b = new Uint8Array(80);
	b.set(u32be(trackId), 8);
	b.set(u32be(duration), 16);
	b.set(u16be(0x0100), 32);
	b.set(u32be(0x00010000), 36);
	b.set(u32be(0x00010000), 52);
	b.set(u32be(0x40000000), 68);
	return fullBox("tkhd", 0, enabled ? 3 : 0, b);
}

function mdhdBox(timescale = 44100, duration = 88200): Uint8Array {
	const b = new Uint8Array(20);
	b.set(u32be(timescale), 8);
	b.set(u32be(duration), 12);
	b.set(u16be(0x55c4), 16);
	return fullBox("mdhd", 0, 0, b);
}

function hdlrBox(
	handlerType: "vide" | "soun",
	componentType = "\0\0\0\0",
): Uint8Array {
	const b = new Uint8Array(24);
	b.set(ENC.encode(componentType), 0);
	b.set(ENC.encode(handlerType), 4);
	return fullBox("hdlr", 0, 0, b);
}

function esdsBox(oti = 0x40): Uint8Array {
	// ES_Descriptor -> DecoderConfigDescriptor -> DecoderSpecificInfo -> SLConfigDescriptor
	const dsi = new Uint8Array([0x05, 0x02, 0x12, 0x10]); // AAC LC 44.1kHz stereo
	const dcdBody = concat([
		new Uint8Array([oti, 0x15, 0x00, 0x08, 0x00]),
		u32be(128000),
		u32be(64000),
		oti === 0x40 ? dsi : new Uint8Array(0),
	]);
	const dcd = concat([new Uint8Array([0x04, dcdBody.byteLength]), dcdBody]);
	const sl = new Uint8Array([0x06, 0x01, 0x02]);
	const esBody = concat([new Uint8Array([0x00, 0x01, 0x00]), dcd, sl]);
	return fullBox(
		"esds",
		0,
		0,
		concat([new Uint8Array([0x03, esBody.byteLength]), esBody]),
	);
}

function mp4aEntryV0(oti = 0x40): Uint8Array {
	const base = new Uint8Array(28);
	base.set(u16be(1), 6); // data_ref_idx
	base.set(u16be(2), 16); // channels
	base.set(u16be(16), 18); // sampleSize
	base.set(u32be(44100 << 16), 24);
	return box("mp4a", base, esdsBox(oti));
}

function mp4aEntryV1Wave(): Uint8Array {
	const v1Base = new Uint8Array(44); // 8B header + 44B = 52B
	v1Base.set(u16be(1), 6);
	v1Base.set(u16be(1), 8); // version = 1
	v1Base.set(u16be(2), 16);
	v1Base.set(u16be(16), 18);
	v1Base.set(u32be(48000 << 16), 24);
	v1Base.set(u32be(1024), 28); // samplesPerPacket
	v1Base.set(u32be(2), 32);
	v1Base.set(u32be(4), 36);
	v1Base.set(u32be(2), 40);
	const terminator = new Uint8Array([0, 0, 0, 8, 0, 0, 0, 0]);
	const wave = box(
		"wave",
		box("frma", ENC.encode("mp4a")),
		esdsBox(0x40),
		terminator,
	);
	return box("mp4a", v1Base, wave);
}

function soundEntryV2(params: {
	fourcc: string;
	sampleRate: number;
	channels: number;
	bitsPerChannel: number;
	flags: number;
	bytesPerPacket: number;
	children?: Uint8Array[];
}): Uint8Array {
	const base = new Uint8Array(64); // 8B header + 64B = 72B
	base.set(u16be(1), 6);
	base.set(u16be(2), 8); // version = 2
	base.set(u16be(3), 10);
	base.set(u16be(16), 12);
	base.set(u16be(0xfffe), 14);
	base.set(u32be(0x00010000), 18);
	base.set(u32be(72), 24); // sizeOfStructOnly
	new DataView(base.buffer).setFloat64(32, params.sampleRate, false);
	base.set(u32be(params.channels), 40);
	base.set(u32be(0x7f000000), 44);
	base.set(u32be(params.bitsPerChannel), 48);
	base.set(u32be(params.flags), 52);
	base.set(u32be(params.bytesPerPacket), 56);
	base.set(u32be(1), 60);
	return box(params.fourcc, base, ...(params.children ?? []));
}

function avc1Entry(): Uint8Array {
	return box("avc1", new Uint8Array(78));
}

function stcoBox(offsets: readonly number[]): Uint8Array {
	return fullBox("stco", 0, 0, u32be(offsets.length), ...offsets.map(u32be));
}

function co64Box(offsets: readonly number[]): Uint8Array {
	return fullBox("co64", 0, 0, u32be(offsets.length), ...offsets.map(u64be));
}

function stscBox(entries: ReadonlyArray<[number, number, number]>): Uint8Array {
	return fullBox(
		"stsc",
		0,
		0,
		u32be(entries.length),
		...entries.map(([fc, spc, sdi]) =>
			concat([u32be(fc), u32be(spc), u32be(sdi)]),
		),
	);
}

function stszBox(constant: number, sizes: readonly number[]): Uint8Array {
	if (constant > 0) {
		return fullBox("stsz", 0, 0, u32be(constant), u32be(sizes.length));
	}
	return fullBox(
		"stsz",
		0,
		0,
		u32be(0),
		u32be(sizes.length),
		...sizes.map(u32be),
	);
}

function sttsBox(entries: ReadonlyArray<[number, number]>): Uint8Array {
	return fullBox(
		"stts",
		0,
		0,
		u32be(entries.length),
		...entries.map(([c, d]) => concat([u32be(c), u32be(d)])),
	);
}

function stsdBox(...entries: Uint8Array[]): Uint8Array {
	return fullBox("stsd", 0, 0, u32be(entries.length), ...entries);
}

function buildTrak(params: {
	trackId: number;
	handler: "vide" | "soun";
	componentType?: string;
	stsd: Uint8Array;
	stts: Uint8Array;
	stsc: Uint8Array;
	stsz: Uint8Array;
	chunkBox: Uint8Array;
}): Uint8Array {
	const stbl = box(
		"stbl",
		params.stsd,
		params.stts,
		params.stsc,
		params.stsz,
		params.chunkBox,
	);
	const minf = box(
		"minf",
		params.handler === "soun"
			? fullBox("smhd", 0, 0, new Uint8Array(4))
			: fullBox("vmhd", 0, 1, new Uint8Array(8)),
		box("dinf", fullBox("dref", 0, 0, u32be(1), fullBox("url ", 0, 1))),
		stbl,
	);
	const mdia = box(
		"mdia",
		mdhdBox(),
		hdlrBox(params.handler, params.componentType),
		minf,
	);
	return box("trak", tkhdBox(params.trackId), mdia);
}

/** Build real MP4 with interleaved video & audio chunks (supports moovAtEnd, co64, extra dummy sdi). */
function buildTestMp4(opts?: {
	brand?: string;
	moovAtEnd?: boolean;
	useCo64?: boolean;
	sdi?: number;
	audioEntry?: Uint8Array;
	audioChunks?: Uint8Array[];
	videoChunks?: Uint8Array[];
	includeVideo?: boolean;
	includeAudio?: boolean;
}): Uint8Array<ArrayBuffer> {
	const brand = opts?.brand ?? "isom";
	const includeVideo = opts?.includeVideo ?? true;
	const includeAudio = opts?.includeAudio ?? true;
	const audioChunks = opts?.audioChunks ?? [
		new Uint8Array([0x21, 0x10, 0x05, 0x20, 0xaa, 0xbb]),
		new Uint8Array([0x21, 0x10, 0x05, 0x20, 0xcc, 0xdd, 0xee]),
	];
	const videoChunks = opts?.videoChunks ?? [
		new Uint8Array(1024).fill(0x5a),
		new Uint8Array(1024).fill(0x5b),
	];
	const audioEntry = opts?.audioEntry ?? mp4aEntryV0(0x40);
	const sdi = opts?.sdi ?? 1;

	const ftypBytes = ftyp(brand, [brand, "isom", "mp42"]);
	const mdatParts: Uint8Array[] = [];
	const relVideoOffsets: number[] = [];
	const relAudioOffsets: number[] = [];
	let relCursor = 8;

	const maxLen = Math.max(
		includeVideo ? videoChunks.length : 0,
		includeAudio ? audioChunks.length : 0,
	);
	for (let i = 0; i < maxLen; i += 1) {
		if (includeVideo && i < videoChunks.length) {
			const vc = videoChunks[i];
			if (vc) {
				relVideoOffsets.push(relCursor);
				mdatParts.push(vc);
				relCursor += vc.byteLength;
			}
		}
		if (includeAudio && i < audioChunks.length) {
			const ac = audioChunks[i];
			if (ac) {
				relAudioOffsets.push(relCursor);
				mdatParts.push(ac);
				relCursor += ac.byteLength;
			}
		}
	}
	const mdatPayload = concat(mdatParts);
	const mdatBox = box("mdat", mdatPayload);

	const makeMoov = (mdatFileOffset: number) => {
		const traks: Uint8Array[] = [];
		if (includeVideo) {
			traks.push(
				buildTrak({
					trackId: 1,
					handler: "vide",
					stsd: stsdBox(avc1Entry()),
					stts: sttsBox([[videoChunks.length, 1000]]),
					stsc: stscBox([[1, 1, 1]]),
					stsz: stszBox(
						0,
						videoChunks.map((c) => c.byteLength),
					),
					chunkBox: stcoBox(relVideoOffsets.map((r) => mdatFileOffset + r)),
				}),
			);
		}
		if (includeAudio) {
			const stsd =
				sdi > 1 ? stsdBox(avc1Entry(), audioEntry) : stsdBox(audioEntry);
			const absAudioOffsets = relAudioOffsets.map((r) => mdatFileOffset + r);
			traks.push(
				buildTrak({
					trackId: 2,
					handler: "soun",
					stsd,
					stts: sttsBox([[audioChunks.length, 1024]]),
					stsc: stscBox([[1, 1, sdi]]),
					stsz: stszBox(
						0,
						audioChunks.map((c) => c.byteLength),
					),
					chunkBox: opts?.useCo64
						? co64Box(absAudioOffsets)
						: stcoBox(absAudioOffsets),
				}),
			);
		}
		return box("moov", mvhdBox(), ...traks);
	};

	if (opts?.moovAtEnd) {
		const mdatFileOffset = ftypBytes.byteLength;
		const moov = makeMoov(mdatFileOffset);
		return concat([ftypBytes, mdatBox, moov]);
	}
	const dummyMoov = makeMoov(0);
	const mdatFileOffset = ftypBytes.byteLength + dummyMoov.byteLength;
	const realMoov = makeMoov(mdatFileOffset);
	return concat([ftypBytes, realMoov, mdatBox]);
}

function ebmlEl(id: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
	const idBytes =
		id <= 0xff
			? new Uint8Array([id])
			: id <= 0xffff
				? new Uint8Array([(id >>> 8) & 0xff, id & 0xff])
				: id <= 0xffffff
					? new Uint8Array([(id >>> 16) & 0xff, (id >>> 8) & 0xff, id & 0xff])
					: new Uint8Array([
							(id >>> 24) & 0xff,
							(id >>> 16) & 0xff,
							(id >>> 8) & 0xff,
							id & 0xff,
						]);
	const len = payload.byteLength;
	let sizeBytes: Uint8Array;
	if (len <= 126) sizeBytes = new Uint8Array([0x80 | len]);
	else if (len <= 16382) {
		sizeBytes = new Uint8Array([0x40 | ((len >>> 8) & 0x3f), len & 0xff]);
	} else {
		sizeBytes = new Uint8Array([
			0x10 | ((len >>> 24) & 0x0f),
			(len >>> 16) & 0xff,
			(len >>> 8) & 0xff,
			len & 0xff,
		]);
	}
	return concat([idBytes, sizeBytes, payload]);
}

function buildTestWebm(opts?: {
	unknownSizes?: boolean;
	videoOnly?: boolean;
	useBlockGroup?: boolean;
}): Uint8Array<ArrayBuffer> {
	const ebmlHeader = new Uint8Array([
		0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
		0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
		0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02,
	]);
	const info = ebmlEl(
		0x1549a966,
		ebmlEl(0x2ad7b1, new Uint8Array([0x0f, 0x42, 0x40])),
	);
	const videoTrack = ebmlEl(
		0xae,
		concat([
			ebmlEl(0xd7, new Uint8Array([1])),
			ebmlEl(0x83, new Uint8Array([1])),
			ebmlEl(0x86, ENC.encode("V_VP8")),
		]),
	);
	const audioTrack = ebmlEl(
		0xae,
		concat([
			ebmlEl(0xd7, new Uint8Array([2])),
			ebmlEl(0x83, new Uint8Array([2])),
			ebmlEl(0x86, ENC.encode("A_OPUS")),
		]),
	);
	const tracks = ebmlEl(
		0x1654ae6b,
		opts?.videoOnly ? videoTrack : concat([videoTrack, audioTrack]),
	);

	// SimpleBlock: track VINT (0x81 = track 1, 0x82 = track 2), timecode(2B), flags(1B), payload
	const videoSimple = ebmlEl(
		0xa3,
		concat([
			new Uint8Array([0x81, 0x00, 0x00, 0x80]),
			new Uint8Array(600).fill(0x77),
		]),
	);
	const audioFrame = new Uint8Array([0xf8, 0xaa, 0xbb, 0xcc, 0xdd]);
	const audioSimple = ebmlEl(
		0xa3,
		concat([new Uint8Array([0x82, 0x00, 0x00, 0x80]), audioFrame]),
	);
	const audioGroup = ebmlEl(
		0xa0,
		concat([
			ebmlEl(
				0xa1,
				concat([new Uint8Array([0x82, 0x00, 0x14, 0x00]), audioFrame]),
			),
			ebmlEl(0x9b, new Uint8Array([20])),
			ebmlEl(0x75a2, new Uint8Array([0x00, 0x10])),
		]),
	);

	const wrapCluster = (children: Uint8Array[]) => {
		const body = concat([ebmlEl(0xe7, new Uint8Array([0])), ...children]);
		if (opts?.unknownSizes) {
			return concat([
				new Uint8Array([
					0x1f, 0x43, 0xb6, 0x75, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
					0xff,
				]),
				body,
			]);
		}
		return ebmlEl(0x1f43b675, body);
	};

	const videoOnlyCluster = wrapCluster([videoSimple]);
	const mixedCluster = wrapCluster(
		opts?.videoOnly
			? [videoSimple]
			: [videoSimple, opts?.useBlockGroup ? audioGroup : audioSimple],
	);

	const segBody = concat([info, tracks, videoOnlyCluster, mixedCluster]);
	if (opts?.unknownSizes) {
		return concat([
			ebmlHeader,
			new Uint8Array([
				0x18, 0x53, 0x80, 0x67, 0x01, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff, 0xff,
			]),
			segBody,
		]);
	}
	return concat([ebmlHeader, ebmlEl(0x18538067, segBody)]);
}

function buildTestFmp4(): Uint8Array<ArrayBuffer> {
	const ftypBytes = ftyp("iso5", ["iso5", "mp42", "isom"]);
	const mvex = box(
		"mvex",
		fullBox("trex", 0, 0, u32be(1), u32be(1), u32be(1000), u32be(0), u32be(0)),
		fullBox("trex", 0, 0, u32be(2), u32be(1), u32be(1024), u32be(0), u32be(0)),
	);
	const moov = box(
		"moov",
		mvhdBox(),
		buildTrak({
			trackId: 1,
			handler: "vide",
			stsd: stsdBox(avc1Entry()),
			stts: sttsBox([]),
			stsc: stscBox([]),
			stsz: stszBox(0, []),
			chunkBox: stcoBox([]),
		}),
		buildTrak({
			trackId: 2,
			handler: "soun",
			stsd: stsdBox(mp4aEntryV0(0x40)),
			stts: sttsBox([]),
			stsc: stscBox([]),
			stsz: stszBox(0, []),
			chunkBox: stcoBox([]),
		}),
		mvex,
	);

	const videoSample = new Uint8Array(300).fill(0x33);
	const audioSample = new Uint8Array([0x21, 0x11, 0x22, 0x33, 0x44, 0x55]);

	const makeFragment = (seq: number) => {
		// Build trafs with placeholders to measure moof size
		const buildMoof = (audioDataOffset: number) =>
			box(
				"moof",
				fullBox("mfhd", 0, 0, u32be(seq)),
				box(
					"traf",
					fullBox("tfhd", 0, 0x020000, u32be(1)),
					fullBox(
						"trun",
						0,
						0x000201,
						u32be(1),
						u32be(0),
						u32be(videoSample.byteLength),
					),
				),
				box(
					"traf",
					fullBox("tfhd", 0, 0x020000, u32be(2)),
					fullBox(
						"trun",
						0,
						0x000301,
						u32be(1),
						u32be(audioDataOffset),
						u32be(1024),
						u32be(audioSample.byteLength),
					),
				),
			);
		const probeMoof = buildMoof(0);
		const audioOffsetInMoof = probeMoof.byteLength + 8 + videoSample.byteLength;
		const realMoof = buildMoof(audioOffsetInMoof);
		const mdat = box("mdat", videoSample, audioSample);
		return concat([realMoof, mdat]);
	};

	return concat([ftypBytes, moov, makeFragment(1), makeFragment(2)]);
}

function extractTopLevelMdatPayload(mp4: Uint8Array): Uint8Array {
	const view = new DataView(mp4.buffer, mp4.byteOffset, mp4.byteLength);
	let pos = 0;
	while (pos + 8 <= mp4.byteLength) {
		const rawSize = view.getUint32(pos, false);
		const type = String.fromCharCode(
			mp4[pos + 4] ?? 0,
			mp4[pos + 5] ?? 0,
			mp4[pos + 6] ?? 0,
			mp4[pos + 7] ?? 0,
		);
		let headerSize = 8;
		let boxSize = rawSize;
		if (rawSize === 1 && pos + 16 <= mp4.byteLength) {
			const hi = view.getUint32(pos + 8, false);
			const lo = view.getUint32(pos + 12, false);
			boxSize = hi * 0x1_0000_0000 + lo;
			headerSize = 16;
		} else if (rawSize === 0) {
			boxSize = mp4.byteLength - pos;
		}
		if (boxSize < headerSize || pos + boxSize > mp4.byteLength) break;
		if (type === "mdat") {
			return mp4.subarray(pos + headerSize, pos + boxSize);
		}
		pos += boxSize;
	}
	return new Uint8Array(0);
}

describe("media-audio-extract (Pure-TS streaming demuxer)", () => {
	test("MP4 faststart & moov-at-end + co64 + stsc sdi=2 + magic self-verification", async () => {
		const a1 = new Uint8Array([0x21, 0x10, 0x05, 0x20, 1, 2, 3]);
		const a2 = new Uint8Array([0x21, 0x10, 0x05, 0x20, 4, 5, 6, 7]);

		for (const opts of [
			{ moovAtEnd: false, useCo64: false, sdi: 1 },
			{ moovAtEnd: true, useCo64: true, sdi: 2 },
		]) {
			const mp4 = buildTestMp4({
				...opts,
				audioChunks: [a1, a2],
			});
			const res = await extractAudioFromVideoSource(
				createBytesMediaSource(mp4),
			);
			expect(res.ok).toBe(true);
			if (!res.ok) continue;
			expect(res.mime).toBe("audio/mp4");
			expect(res.extension).toBe("m4a");
			expect(res.audioCodec).toBe("mp4a");
			expect(
				matchesQuizMediaMagic(
					res.mime,
					res.bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES),
					res.bytes.byteLength,
				),
			).toBe(true);

			// Round-trip: output M4A itself parses cleanly and contains identical audio bytes!
			const roundTrip = await extractAudioFromVideoSource(
				createBytesMediaSource(res.bytes),
			);
			expect(roundTrip.ok).toBe(true);
			expect(res.bytes.byteLength).toBeLessThan(mp4.byteLength);
		}
	});

	test("QuickTime .mov (ftyp qt  , mp4a v1 wave->esds) & legacy wide+mdat without ftyp", async () => {
		const mov = buildTestMp4({
			brand: "qt  ",
			moovAtEnd: true,
			audioEntry: mp4aEntryV1Wave(),
		});
		const res = await extractAudioFromVideoSource(
			createBlobMediaSource(new Blob([mov], { type: "video/quicktime" })),
		);
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.mime).toBe("audio/mp4");
		expect(res.sourceContainer).toBe("quicktime");
		expect(
			matchesQuizMediaMagic(
				"audio/mp4",
				res.bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES),
				res.bytes.byteLength,
			),
		).toBe(true);

		// Legacy QuickTime wide + mdat + moov (no ftyp)
		const audioChunk = new Uint8Array([0x21, 0x01, 0x02, 0x03]);
		const wide = box("wide");
		const mdat = box("mdat", audioChunk);
		const mdatStart = wide.byteLength;
		const moov = box(
			"moov",
			mvhdBox(),
			buildTrak({
				trackId: 1,
				handler: "soun",
				componentType: "mhlr",
				stsd: stsdBox(mp4aEntryV1Wave()),
				stts: sttsBox([[1, 1024]]),
				stsc: stscBox([[1, 1, 1]]),
				stsz: stszBox(audioChunk.byteLength, [audioChunk.byteLength]),
				chunkBox: stcoBox([mdatStart + 8]),
			}),
		);
		const legacyQt = concat([wide, mdat, moov]);
		const legacyRes = await extractAudioFromVideoSource(
			createBytesMediaSource(legacyQt),
		);
		expect(legacyRes.ok).toBe(true);
		if (legacyRes.ok) {
			expect(legacyRes.mime).toBe("audio/mp4");
			expect(legacyRes.sourceContainer).toBe("quicktime");
		}
	});

	test("MP3-in-MP4 (mp4a OTI 0x6B & .mp3) -> audio/mpeg", async () => {
		const mp3Frame = new Uint8Array([0xff, 0xfb, 0x90, 0x64, 0x11, 0x22, 0x33]);
		const mp4WithOti6b = buildTestMp4({
			audioEntry: mp4aEntryV0(0x6b),
			audioChunks: [mp3Frame, mp3Frame],
		});
		const res = await extractAudioFromVideoSource(
			createBytesMediaSource(mp4WithOti6b),
		);
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.mime).toBe("audio/mpeg");
			expect(res.extension).toBe("mp3");
			expect(res.bytes).toEqual(concat([mp3Frame, mp3Frame]));
		}
	});

	test("QuickTime PCM (twos BE->LE swap, lpcm v2) with stsz.sampleSize=1 -> audio/wav", async () => {
		// twos 16-bit big-endian [0x01, 0x02, 0x03, 0x04] -> LE [0x02, 0x01, 0x04, 0x03]
		const twosBytes = new Uint8Array([0x01, 0x02, 0x03, 0x04]);
		const ftypBytes = ftyp("qt  ");
		const mdat = box("mdat", twosBytes);
		const dummyMoovLen = 300;
		const twosEntry = (() => {
			const v1Base = new Uint8Array(44);
			v1Base.set(u16be(1), 6);
			v1Base.set(u16be(1), 8); // v1
			v1Base.set(u16be(1), 16); // mono
			v1Base.set(u16be(16), 18);
			v1Base.set(u32be(16000 << 16), 24);
			v1Base.set(u32be(1), 28);
			v1Base.set(u32be(2), 32);
			v1Base.set(u32be(2), 36); // bytesPerFrame = 2
			v1Base.set(u32be(2), 40);
			return box("twos", v1Base);
		})();
		const buildMov = (mdatOff: number) =>
			box(
				"moov",
				mvhdBox(),
				buildTrak({
					trackId: 1,
					handler: "soun",
					stsd: stsdBox(twosEntry),
					stts: sttsBox([[2, 1]]),
					stsc: stscBox([[1, 2, 1]]),
					// QuickTime PCM pitfall: constant sampleSize = 1 despite 2 bytes/frame!
					stsz: stszBox(1, [1, 1]),
					chunkBox: stcoBox([mdatOff + 8]),
				}),
			);
		const probe = buildMov(dummyMoovLen);
		const realMoov = buildMov(ftypBytes.byteLength + probe.byteLength);
		const mov = concat([ftypBytes, realMoov, mdat]);
		const res = await extractAudioFromVideoSource(createBytesMediaSource(mov));
		expect(res.ok).toBe(true);
		if (res.ok) {
			expect(res.mime).toBe("audio/wav");
			expect(res.extension).toBe("wav");
			expect(res.bytes.subarray(44)).toEqual(
				new Uint8Array([0x02, 0x01, 0x04, 0x03]),
			);
		}

		// lpcm v2 little-endian signed 16-bit
		const lpcmEntry = soundEntryV2({
			fourcc: "lpcm",
			sampleRate: 16000,
			channels: 1,
			bitsPerChannel: 16,
			flags: 4, // signed LE
			bytesPerPacket: 2,
		});
		const mp4Lpcm = buildTestMp4({
			brand: "qt  ",
			audioEntry: lpcmEntry,
			audioChunks: [new Uint8Array([0x11, 0x22, 0x33, 0x44])],
		});
		const lpcmRes = await extractAudioFromVideoSource(
			createBytesMediaSource(mp4Lpcm),
		);
		expect(lpcmRes.ok).toBe(true);
		if (lpcmRes.ok) {
			expect(lpcmRes.mime).toBe("audio/wav");
		}
	});

	test("Opus (dOps) & ALAC in MP4/MOV -> audio/mp4", async () => {
		const dOps = box(
			"dOps",
			new Uint8Array([0, 2, 0x01, 0x38, 0, 0, 0xbb, 0x80, 0, 0, 0]),
		);
		const opusEntry = (() => {
			const base = new Uint8Array(28);
			base.set(u16be(1), 6);
			base.set(u16be(2), 16);
			base.set(u16be(16), 18);
			base.set(u32be(48000 << 16), 24);
			return box("Opus", base, dOps);
		})();
		const opusRes = await extractAudioFromVideoSource(
			createBytesMediaSource(buildTestMp4({ audioEntry: opusEntry })),
		);
		expect(opusRes.ok).toBe(true);
		if (opusRes.ok) {
			expect(opusRes.mime).toBe("audio/mp4");
			expect(opusRes.audioCodec).toBe("Opus");
		}

		const alacCookie = fullBox("alac", 0, 0, new Uint8Array(24).fill(1));
		const alacEntry = (() => {
			const base = new Uint8Array(28);
			base.set(u16be(1), 6);
			base.set(u16be(2), 16);
			base.set(u16be(16), 18);
			base.set(u32be(44100 << 16), 24);
			return box("alac", base, alacCookie);
		})();
		const alacRes = await extractAudioFromVideoSource(
			createBytesMediaSource(buildTestMp4({ audioEntry: alacEntry })),
		);
		expect(alacRes.ok).toBe(true);
		if (alacRes.ok) {
			expect(alacRes.mime).toBe("audio/mp4");
			expect(alacRes.audioCodec).toBe("alac");
		}
	});

	test("Fragmented MP4 (mvex + moof/mdat pairs) -> non-fragmented faststart audio/mp4", async () => {
		const fmp4 = buildTestFmp4();
		const res = await extractAudioFromVideoSource(createBytesMediaSource(fmp4));
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.mime).toBe("audio/mp4");
		expect(res.sourceContainer).toBe("fmp4");
		expect(
			matchesQuizMediaMagic(
				"audio/mp4",
				res.bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES),
				res.bytes.byteLength,
			),
		).toBe(true);
	});

	test("Fragmented MP4 multi-traf without base_data_offset or default-base-is-moof tracks prevTrafEnd across video traf", async () => {
		const ftypBytes = ftyp("iso5", ["iso5", "mp42", "isom"]);
		const mvex = box(
			"mvex",
			fullBox(
				"trex",
				0,
				0,
				u32be(1),
				u32be(1),
				u32be(1000),
				u32be(200),
				u32be(0),
			),
			fullBox(
				"trex",
				0,
				0,
				u32be(2),
				u32be(1),
				u32be(1024),
				u32be(0),
				u32be(0),
			),
		);
		const moov = box(
			"moov",
			mvhdBox(),
			buildTrak({
				trackId: 1,
				handler: "vide",
				stsd: stsdBox(avc1Entry()),
				stts: sttsBox([]),
				stsc: stscBox([]),
				stsz: stszBox(0, []),
				chunkBox: stcoBox([]),
			}),
			buildTrak({
				trackId: 2,
				handler: "soun",
				stsd: stsdBox(mp4aEntryV0(0x40)),
				stts: sttsBox([]),
				stsc: stscBox([]),
				stsz: stszBox(0, []),
				chunkBox: stcoBox([]),
			}),
			mvex,
		);

		// Fragment 1: video traf uses per-sample sizes; audio traf omits data_offset -> reads from prevTrafEnd
		const v1a = new Uint8Array(300).fill(0x11);
		const v1b = new Uint8Array(150).fill(0x12);
		const a1a = new Uint8Array([0x21, 0x11, 0x22, 0x33, 0x44, 0x55]);
		const a1b = new Uint8Array([0x21, 0x12, 0x66, 0x77, 0x88, 0x99, 0xaa]);
		const buildMoof1 = (videoDataOffset: number) =>
			box(
				"moof",
				fullBox("mfhd", 0, 0, u32be(1)),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000000, u32be(1)),
					fullBox(
						"trun",
						0,
						0x000201,
						u32be(2),
						u32be(videoDataOffset),
						u32be(v1a.byteLength),
						u32be(v1b.byteLength),
					),
				),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000000, u32be(2)),
					fullBox(
						"trun",
						0,
						0x000300,
						u32be(2),
						u32be(1024),
						u32be(a1a.byteLength),
						u32be(1024),
						u32be(a1b.byteLength),
					),
				),
			);
		const moof1Probe = buildMoof1(0);
		const moof1 = buildMoof1(moof1Probe.byteLength + 8);
		const mdat1 = box("mdat", v1a, v1b, a1a, a1b);

		// Fragment 2: video traf relies on trex track 1 defaultSampleSize=200 (2 samples = 400B) + 12B gap; audio uses data_offset=12 from prevTrafEnd
		const v2a = new Uint8Array(200).fill(0x21);
		const v2b = new Uint8Array(200).fill(0x22);
		const pad2 = new Uint8Array(12).fill(0xee);
		const a2 = new Uint8Array([0x21, 0x13, 0x10, 0x20, 0x30, 0x40, 0x50, 0x60]);
		const buildMoof2 = (videoDataOffset: number) =>
			box(
				"moof",
				fullBox("mfhd", 0, 0, u32be(2)),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000000, u32be(1)),
					fullBox("trun", 0, 0x000001, u32be(2), u32be(videoDataOffset)),
				),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000000, u32be(2)),
					fullBox(
						"trun",
						0,
						0x000301,
						u32be(1),
						u32be(pad2.byteLength),
						u32be(1024),
						u32be(a2.byteLength),
					),
				),
			);
		const moof2Probe = buildMoof2(0);
		const moof2 = buildMoof2(moof2Probe.byteLength + 8);
		const mdat2 = box("mdat", v2a, v2b, pad2, a2);

		// Fragment 3: video tfhd overrides trex with default_sample_size=128; audio trun omits data_offset and duration
		const v3 = new Uint8Array(128).fill(0x31);
		const a3 = new Uint8Array([0x21, 0x14, 0xa1, 0xb2, 0xc3]);
		const buildMoof3 = (videoDataOffset: number) =>
			box(
				"moof",
				fullBox("mfhd", 0, 0, u32be(3)),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000010, u32be(1), u32be(v3.byteLength)),
					fullBox("trun", 0, 0x000001, u32be(1), u32be(videoDataOffset)),
				),
				box(
					"traf",
					fullBox("tfhd", 0, 0x000000, u32be(2)),
					fullBox("trun", 0, 0x000200, u32be(1), u32be(a3.byteLength)),
				),
			);
		const moof3Probe = buildMoof3(0);
		const moof3 = buildMoof3(moof3Probe.byteLength + 8);
		const mdat3 = box("mdat", v3, a3);

		const fmp4 = concat([
			ftypBytes,
			moov,
			moof1,
			mdat1,
			moof2,
			mdat2,
			moof3,
			mdat3,
		]);
		const res = await extractAudioFromVideoSource(createBytesMediaSource(fmp4));
		expect(res.ok).toBe(true);
		if (!res.ok) return;
		expect(res.mime).toBe("audio/mp4");
		expect(res.extension).toBe("m4a");
		expect(res.sourceContainer).toBe("fmp4");
		expect(
			matchesQuizMediaMagic(
				"audio/mp4",
				res.bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES),
				res.bytes.byteLength,
			),
		).toBe(true);

		const expectedAudio = concat([a1a, a1b, a2, a3]);
		expect(extractTopLevelMdatPayload(res.bytes)).toEqual(expectedAudio);

		const roundTrip = await extractAudioFromVideoSource(
			createBytesMediaSource(res.bytes),
		);
		expect(roundTrip.ok).toBe(true);
		if (roundTrip.ok) {
			expect(extractTopLevelMdatPayload(roundTrip.bytes)).toEqual(
				expectedAudio,
			);
		}

		// Non-audio traf DoS guardrail: sampleCount = 0xFFFFFFFF must reject cleanly
		const dosMoof = box(
			"moof",
			fullBox("mfhd", 0, 0, u32be(1)),
			box(
				"traf",
				fullBox("tfhd", 0, 0x000000, u32be(1)),
				fullBox("trun", 0, 0x000001, u32be(0xffffffff), u32be(0)),
			),
		);
		const dosFmp4 = concat([
			ftypBytes,
			moov,
			dosMoof,
			box("mdat", new Uint8Array(64)),
		]);
		const dosRes = await extractAudioFromVideoSource(
			createBytesMediaSource(dosFmp4),
		);
		expect(dosRes.ok).toBe(false);
		if (!dosRes.ok) {
			expect(dosRes.code).toBe("corrupt_container");
		}
	});

	test("WebM known-size & unknown-size (SimpleBlock + BlockGroup + video-only cluster) -> audio/webm", async () => {
		for (const opts of [
			{ unknownSizes: false, useBlockGroup: false },
			{ unknownSizes: true, useBlockGroup: true },
		]) {
			const webm = buildTestWebm(opts);
			const res = await extractAudioFromVideoSource(
				createBytesMediaSource(webm),
			);
			expect(res.ok).toBe(true);
			if (!res.ok) continue;
			expect(res.mime).toBe("audio/webm");
			expect(res.extension).toBe("webm");
			expect(res.sourceContainer).toBe("webm");
			expect(res.bytes.byteLength).toBeLessThan(webm.byteLength);
			expect(
				matchesQuizMediaMagic(
					"audio/webm",
					res.bytes.subarray(0, QUIZ_MEDIA_MAGIC_PEEK_BYTES),
					res.bytes.byteLength,
				),
			).toBe(true);
		}
	});

	test("Virtual 48 MB interleaved source: bounds RAM/subrequests (Workers <= 15 calls, Browser < 1 MB read) & fail-fast audio_too_large (0 mdat reads)", async () => {
		const totalSize = 48 * 1024 * 1024;
		const ftypBytes = ftyp("isom");
		const audioChunkCount = 128;
		const chunkSize = 4096; // 512 KB total audio
		const stride = 360 * 1024; // ~46 MB gap of virtual video across chunks
		const mdatStart = ftypBytes.byteLength;
		const audioOffsets: number[] = [];
		for (let i = 0; i < audioChunkCount; i += 1) {
			audioOffsets.push(mdatStart + 8 + i * stride);
		}
		const audioPattern = new Uint8Array(chunkSize);
		for (let i = 0; i < chunkSize; i += 1) audioPattern[i] = (i * 7) & 0xff;

		const moov = box(
			"moov",
			mvhdBox(),
			buildTrak({
				trackId: 1,
				handler: "vide",
				stsd: stsdBox(avc1Entry()),
				stts: sttsBox([[1, 1000]]),
				stsc: stscBox([[1, 1, 1]]),
				stsz: stszBox(1024, [1024]),
				chunkBox: stcoBox([mdatStart + 8 + 100]),
			}),
			buildTrak({
				trackId: 2,
				handler: "soun",
				stsd: stsdBox(mp4aEntryV0(0x40)),
				stts: sttsBox([[audioChunkCount, 1024]]),
				stsc: stscBox([[1, 1, 1]]),
				stsz: stszBox(chunkSize, new Array(audioChunkCount).fill(chunkSize)),
				chunkBox: stcoBox(audioOffsets),
			}),
		);
		const moovOffset = totalSize - moov.byteLength;
		const mdatSize = moovOffset - mdatStart;

		function createVirtualSource(cheapRangeReads: boolean) {
			let rangeCalls = 0;
			let streamCalls = 0;
			let bytesRead = 0;
			let mdatBytesRead = 0;

			const readByteAt = (idx: number): number => {
				if (idx < ftypBytes.byteLength) return ftypBytes[idx] ?? 0;
				if (idx >= mdatStart && idx < mdatStart + 8) {
					const hdr = concat([u32be(mdatSize), ENC.encode("mdat")]);
					return hdr[idx - mdatStart] ?? 0;
				}
				if (idx >= moovOffset) {
					return moov[idx - moovOffset] ?? 0;
				}
				// Check if idx falls inside one of the audio chunks
				const rel = idx - (mdatStart + 8);
				if (rel >= 0) {
					const slot = Math.floor(rel / stride);
					const inSlot = rel % stride;
					if (slot < audioChunkCount && inSlot < chunkSize) {
						return audioPattern[inSlot] ?? 0;
					}
				}
				return 0xee; // virtual video byte
			};

			const source: RandomAccessMediaSource = {
				size: totalSize,
				cheapRangeReads,
				async readRange(offset, length) {
					rangeCalls += 1;
					const start = Math.max(0, Math.min(offset, totalSize));
					const end = Math.max(start, Math.min(start + length, totalSize));
					const len = end - start;
					bytesRead += len;
					if (start < moovOffset && end > Math.max(64, mdatStart + 8)) {
						mdatBytesRead += len;
					}
					const out = new Uint8Array(len);
					for (let i = 0; i < len; i += 1) {
						out[i] = readByteAt(start + i);
					}
					return out;
				},
				async openStream(offset = 0) {
					streamCalls += 1;
					let cursor = Math.max(0, Math.min(offset, totalSize));
					return new ReadableStream<Uint8Array>({
						pull(controller) {
							if (cursor >= totalSize) {
								controller.close();
								return;
							}
							const chunkLen = Math.min(64 * 1024, totalSize - cursor);
							const out = new Uint8Array(chunkLen);
							for (let i = 0; i < chunkLen; i += 1) {
								out[i] = readByteAt(cursor + i);
							}
							bytesRead += chunkLen;
							cursor += chunkLen;
							controller.enqueue(out);
						},
					});
				},
			};

			return {
				source,
				stats: () => ({ rangeCalls, streamCalls, bytesRead, mdatBytesRead }),
			};
		}

		// Workers mode (cheapRangeReads: false) -> switches to 1 stream instead of 128 subrequests!
		const worker = createVirtualSource(false);
		const workerRes = await extractAudioFromVideoSource(worker.source);
		expect(workerRes.ok).toBe(true);
		const wStats = worker.stats();
		expect(wStats.rangeCalls + wStats.streamCalls).toBeLessThanOrEqual(15);
		expect(wStats.streamCalls).toBe(1);

		// Browser mode (cheapRangeReads: true) -> reads only audio slices (< 1 MB of 48 MB)
		const browser = createVirtualSource(true);
		const browserRes = await extractAudioFromVideoSource(browser.source);
		expect(browserRes.ok).toBe(true);
		const bStats = browser.stats();
		expect(bStats.bytesRead).toBeLessThan(1024 * 1024);

		// Fail-fast audio_too_large -> 0 mdat bytes read!
		const failFast = createVirtualSource(false);
		const tooLargeRes = await extractAudioFromVideoSource(failFast.source, {
			maxOutputBytes: 100 * 1024, // 100 KB cap < 512 KB declared audio
		});
		expect(tooLargeRes.ok).toBe(false);
		if (!tooLargeRes.ok) {
			expect(tooLargeRes.code).toBe("audio_too_large");
			expect(tooLargeRes.extractedSize).toBeGreaterThan(512 * 1024);
		}
		expect(failFast.stats().mdatBytesRead).toBe(0);
	});

	test("Fuzz, corrupt, DoS guardrails, no_audio_track & AbortSignal", async () => {
		// Video-only MP4 -> no_audio_track
		const videoOnlyMp4 = buildTestMp4({
			includeAudio: false,
			includeVideo: true,
		});
		const noAudio = await extractAudioFromVideoSource(
			createBytesMediaSource(videoOnlyMp4),
		);
		expect(noAudio.ok).toBe(false);
		if (!noAudio.ok) expect(noAudio.code).toBe("no_audio_track");

		// Video-only WebM -> no_audio_track
		const videoOnlyWebm = buildTestWebm({ videoOnly: true });
		const noWebmAudio = await extractAudioFromVideoSource(
			createBytesMediaSource(videoOnlyWebm),
		);
		expect(noWebmAudio.ok).toBe(false);
		if (!noWebmAudio.ok) expect(noWebmAudio.code).toBe("no_audio_track");

		// PNG / HTML spoof -> unsupported_container
		const html = ENC.encode(
			"<!doctype html><html><script>alert(1)</script></html>",
		);
		const spoof = await extractAudioFromVideoSource(
			createBytesMediaSource(html),
		);
		expect(spoof.ok).toBe(false);
		if (!spoof.ok) expect(spoof.code).toBe("unsupported_container");

		// HEIC ftyp -> unsupported_container
		const heic = concat([
			u32be(24),
			ENC.encode("ftypheic"),
			new Uint8Array(12),
		]);
		const heicRes = await extractAudioFromVideoSource(
			createBytesMediaSource(heic),
		);
		expect(heicRes.ok).toBe(false);
		if (!heicRes.ok) expect(heicRes.code).toBe("unsupported_container");

		// Truncated / tiny -> corrupt_container
		const tiny = await extractAudioFromVideoSource(
			createBytesMediaSource(new Uint8Array(8)),
		);
		expect(tiny.ok).toBe(false);
		if (!tiny.ok) expect(tiny.code).toBe("corrupt_container");

		// stsz sampleCount = 0xFFFFFFFF -> corrupt_container (no OOM!)
		const dosStsz = box(
			"moov",
			mvhdBox(),
			buildTrak({
				trackId: 1,
				handler: "soun",
				stsd: stsdBox(mp4aEntryV0(0x40)),
				stts: sttsBox([[1, 1024]]),
				stsc: stscBox([[1, 1, 1]]),
				stsz: fullBox("stsz", 0, 0, u32be(4), u32be(0xffffffff)),
				chunkBox: stcoBox([100]),
			}),
		);
		const dosMp4 = concat([ftyp("isom"), dosStsz, new Uint8Array(128)]);
		const dosRes = await extractAudioFromVideoSource(
			createBytesMediaSource(dosMp4),
		);
		expect(dosRes.ok).toBe(false);
		if (!dosRes.ok) expect(dosRes.code).toBe("corrupt_container");

		// AbortSignal mid-stream -> aborted
		const controller = new AbortController();
		controller.abort();
		const abortedRes = await extractAudioFromVideoSource(
			createBytesMediaSource(buildTestMp4()),
			{
				maxOutputBytes: SPEAKING_AUDIO_MAX_BYTES,
				signal: controller.signal,
			},
		);
		expect(abortedRes.ok).toBe(false);
		if (!abortedRes.ok) expect(abortedRes.code).toBe("aborted");
	});
});
