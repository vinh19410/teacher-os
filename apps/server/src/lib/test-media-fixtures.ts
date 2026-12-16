/**
 * Bộ tạo fixture nhị phân hợp lệ tối thiểu dùng chung cho các route test
 * upload của `apps/server` (#681). Các helper dùng header thật của từng họ
 * container — trùng khớp header `ffmpeg` thật mà `packages/api/src/lib/
 * quiz-media.test.ts` đã xác thực — để không tự bịa byte hợp lệ rồi lệch
 * với matcher dùng chung tại `@teacher-os/api`.
 */

function hexToBytes(hex: string): Uint8Array {
	const clean = hex.replace(/\s+/g, "");
	const out = new Uint8Array(clean.length / 2);
	for (let i = 0; i < out.length; i += 1) {
		out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
	}
	return out;
}

function withFill(
	header: Uint8Array,
	length: number,
	fill: number,
): Uint8Array {
	const out = new Uint8Array(Math.max(length, header.byteLength));
	out.set(header);
	out.fill(fill, header.byteLength);
	return out;
}

const FFMPEG_HEADERS = {
	mp3Id3:
		"4944330400000000003354495432000000060000035465737400545353450000000f0000034c61766636302e31362e3130300000000000000000000000fffb40",
	mp3Raw: "fffb9064",
	wav: "524946468606000057415645666d74201000000001000100803e0000007d0000020010004c4953541a000000494e464f495346540e0000004c61766636302e31",
	wavRf64:
		"52463634ffffffff57415645647336341c000000aa060000000000004006000000000000200300000000000000000000666d74201000000001000100803e0000",
	ogg: "4f67675300020000000000000000ef133b2f000000007afe6a0201134f707573486561640101380180bb00000000004f67675300000000000000000000ef133b",
	webm: "1a45dfa39f4286810142f7810142f2810442f381084282847765626d4287810442858102185380670100000000000205114d9b74ba4dbb8b53ab841549a96653",
	m4a: "0000001c667479704d344120000002004d34412069736f6d69736f320000000866726565000000296d646174de02004c61766336302e33312e31303200023040",
	movQt:
		"00000014667479707174202000000200717420200000000877696465000002d96d646174000002ae0605ffffaadc45e9bde6d948b7962cd820d923eeef783236",
	movWideMdat: "0000000877696465000000106d64617400000000",
	aacAdts:
		"fff15040039ffcde02004c61766336302e33312e313032000230400efff15040017ffc01182007fff15040017ffc01182007fff15040017ffc01182007",
	png: "89504e470d0a1a0a0000000d49484452000000040000000408020000002693092900000009704859730000000100000001004f25c4d60000000f49444154789c",
	jpeg: "ffd8ffe000104a46494600010200000100010000fffe00104c61766336302e33312e31303200ffdb004300080404040404050505050505060606060606060606",
};

/** MPEG-1 Layer III frame (`FF FB 90 64`) + fill. `length >= 4`. */
export function mp3Bytes(length = 16, fill = 1): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.mp3Raw), length, fill);
}

/**
 * ID3v2.4 hợp lệ 14 byte mở đầu (major 4, flags 0, 4 synchsafe size byte,
 * padding `00` tại `10..13` — vượt qua kiểm frame ID chống `ID3<html>`)
 * + UTF-8 tag text. Trùng header ID3v2.4 của các fixture MP3 thật trong repo
 * (`speaking-sample.mp3`, `placement-seed/clip-*.mp3`).
 */
export function mp3Id3Bytes(tagText = ""): Uint8Array {
	const header = new Uint8Array([
		0x49, 0x44, 0x33, 4, 0, 0, 0, 0, 0, 4, 0, 0, 0, 0,
	]);
	const tag = new TextEncoder().encode(tagText);
	const out = new Uint8Array(header.byteLength + tag.byteLength);
	out.set(header);
	out.set(tag, header.byteLength);
	return out;
}

/** M4A `ftypM4A ` + `free` + `mdat` header thật (`ffmpeg`). `length >= 16`. */
export function mp4Bytes(length = 16, fill = 7, brand = "M4A "): Uint8Array {
	if (brand === "M4A ") {
		return withFill(hexToBytes(FFMPEG_HEADERS.m4a), length, fill);
	}
	if (brand === "qt  ") {
		return withFill(hexToBytes(FFMPEG_HEADERS.movQt), length, fill);
	}
	const brandBytes = new TextEncoder().encode(brand.padEnd(4, " ").slice(0, 4));
	const header = new Uint8Array([
		0,
		0,
		0,
		16,
		0x66,
		0x74,
		0x79,
		0x70,
		...brandBytes,
		0,
		0,
		0,
		0,
	]);
	return withFill(header, length, fill);
}

/** Legacy QuickTime `wide` (8B) + `mdat` (size 16) không có `ftyp`. */
export function movLegacyWideMdatBytes(length = 24, fill = 8): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.movWideMdat), length, fill);
}

/** WAV `RIFF` + `WAVEfmt ` header thật (`ffmpeg`, PCM 16 kHz mono). */
export function wavBytes(length = 24, fill = 2): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.wav), length, fill);
}

/** WAV `RF64` + `ds64` header thật (`ffmpeg -rf64 always`). */
export function wavRf64Bytes(length = 28, fill = 2): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.wavRf64), length, fill);
}

/** OGG Opus BOS trang đầu (`ffmpeg -c:a libopus`). `length >= 28`. */
export function oggBytes(length = 28, fill = 3): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.ogg), length, fill);
}

/** WebM Opus EBML + DocType "webm" (`ffmpeg -c:a libopus`). `length >= 36`. */
export function webmBytes(length = 36, fill = 4): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.webm), length, fill);
}

/** AAC ADTS header thật (`ffmpeg -c:a aac -f adts`). `length >= 7`. */
export function aacAdtsBytes(length = 16, fill = 5): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.aacAdts), length, fill);
}

/** PNG `89 50 4E 47 0D 0A 1A 0A` + IHDR thật (`ffmpeg`). `length >= 8`. */
export function pngBytes(length = 16, fill = 9): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.png), length, fill);
}

/** JPEG `FF D8 FF E0` (JFIF APP0) thật (`ffmpeg`). `length >= 4`. */
export function jpegBytes(length = 16, fill = 10): Uint8Array {
	return withFill(hexToBytes(FFMPEG_HEADERS.jpeg), length, fill);
}

/** `FTYPM4A ` M4A cho ca dương `.m4a` + `audio/mp4` (`mp4Bytes(16, 7, "M4A ")`). */
export const m4aFtypBytes = (length = 16, fill = 7): Uint8Array =>
	mp4Bytes(length, fill, "M4A ");

/** QuickTime `ftypqt  ` MOV (`movQtFtypBytes`). */
export const movQtFtypBytes = (length = 20, fill = 6): Uint8Array =>
	mp4Bytes(length, fill, "qt  ");

// ─── Real Parseable Video Container Builders (for extraction & E2E tests) ─────

const FIXTURE_ENC = new TextEncoder();

function fxU16be(n: number): Uint8Array {
	return new Uint8Array([(n >>> 8) & 0xff, n & 0xff]);
}

function fxU32be(n: number): Uint8Array {
	return new Uint8Array([
		(n >>> 24) & 0xff,
		(n >>> 16) & 0xff,
		(n >>> 8) & 0xff,
		n & 0xff,
	]);
}

function fxConcat(parts: readonly Uint8Array[]): Uint8Array<ArrayBuffer> {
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

function fxBox(type: string, ...parts: Uint8Array[]): Uint8Array<ArrayBuffer> {
	const body = fxConcat(parts);
	return fxConcat([
		fxU32be(8 + body.byteLength),
		FIXTURE_ENC.encode(type),
		body,
	]);
}

function fxFullBox(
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
	return fxBox(type, vf, ...parts);
}

function fxMvhd(timescale = 1000, duration = 2000): Uint8Array {
	const b = new Uint8Array(96);
	b.set(fxU32be(timescale), 8);
	b.set(fxU32be(duration), 12);
	b.set(fxU32be(0x00010000), 16);
	b.set(fxU16be(0x0100), 20);
	b.set(fxU32be(0x00010000), 32);
	b.set(fxU32be(0x00010000), 48);
	b.set(fxU32be(0x40000000), 64);
	b.set(fxU32be(3), 92);
	return fxFullBox("mvhd", 0, 0, b);
}

function fxTkhd(trackId: number, duration = 2000): Uint8Array {
	const b = new Uint8Array(80);
	b.set(fxU32be(trackId), 8);
	b.set(fxU32be(duration), 16);
	b.set(fxU16be(0x0100), 32);
	b.set(fxU32be(0x00010000), 36);
	b.set(fxU32be(0x00010000), 52);
	b.set(fxU32be(0x40000000), 68);
	return fxFullBox("tkhd", 0, 3, b);
}

function fxMdhd(timescale = 44100, duration = 88200): Uint8Array {
	const b = new Uint8Array(20);
	b.set(fxU32be(timescale), 8);
	b.set(fxU32be(duration), 12);
	b.set(fxU16be(0x55c4), 16);
	return fxFullBox("mdhd", 0, 0, b);
}

function fxHdlr(handler: "vide" | "soun"): Uint8Array {
	const b = new Uint8Array(24);
	b.set(FIXTURE_ENC.encode(handler), 4);
	return fxFullBox("hdlr", 0, 0, b);
}

function fxEsdsAac(): Uint8Array {
	const dsi = new Uint8Array([0x05, 0x02, 0x12, 0x10]);
	const dcdBody = fxConcat([
		new Uint8Array([0x40, 0x15, 0x00, 0x08, 0x00]),
		fxU32be(128000),
		fxU32be(64000),
		dsi,
	]);
	const dcd = fxConcat([new Uint8Array([0x04, dcdBody.byteLength]), dcdBody]);
	const sl = new Uint8Array([0x06, 0x01, 0x02]);
	const esBody = fxConcat([new Uint8Array([0x00, 0x01, 0x00]), dcd, sl]);
	return fxFullBox(
		"esds",
		0,
		0,
		fxConcat([new Uint8Array([0x03, esBody.byteLength]), esBody]),
	);
}

function fxMp4aSampleEntry(qtV1Wave = false): Uint8Array {
	if (!qtV1Wave) {
		const base = new Uint8Array(28);
		base.set(fxU16be(1), 6);
		base.set(fxU16be(2), 16);
		base.set(fxU16be(16), 18);
		base.set(fxU32be(44100 << 16), 24);
		return fxBox("mp4a", base, fxEsdsAac());
	}
	const v1Base = new Uint8Array(44);
	v1Base.set(fxU16be(1), 6);
	v1Base.set(fxU16be(1), 8);
	v1Base.set(fxU16be(2), 16);
	v1Base.set(fxU16be(16), 18);
	v1Base.set(fxU32be(44100 << 16), 24);
	v1Base.set(fxU32be(1024), 28);
	v1Base.set(fxU32be(2), 32);
	v1Base.set(fxU32be(4), 36);
	v1Base.set(fxU32be(2), 40);
	const wave = fxBox(
		"wave",
		fxBox("frma", FIXTURE_ENC.encode("mp4a")),
		fxEsdsAac(),
	);
	return fxBox("mp4a", v1Base, wave);
}

function fxTrak(params: {
	trackId: number;
	handler: "vide" | "soun";
	stsd: Uint8Array;
	stts: Uint8Array;
	stsc: Uint8Array;
	stsz: Uint8Array;
	stco: Uint8Array;
}): Uint8Array {
	const stbl = fxBox(
		"stbl",
		params.stsd,
		params.stts,
		params.stsc,
		params.stsz,
		params.stco,
	);
	const minf = fxBox(
		"minf",
		params.handler === "soun"
			? fxFullBox("smhd", 0, 0, new Uint8Array(4))
			: fxFullBox("vmhd", 0, 1, new Uint8Array(8)),
		fxBox("dinf", fxFullBox("dref", 0, 0, fxU32be(1), fxFullBox("url ", 0, 1))),
		stbl,
	);
	return fxBox(
		"trak",
		fxTkhd(params.trackId),
		fxBox("mdia", fxMdhd(), fxHdlr(params.handler), minf),
	);
}

/**
 * MP4 hoặc MOV (`brand: "isom" | "qt  "`) hợp lệ có track video + audio AAC thật.
 */
export function minimalVideoMp4WithAacBytes(opts?: {
	brand?: "isom" | "qt  ";
	videoPayloadSize?: number;
	audioPayloadSize?: number;
	qtV1Wave?: boolean;
	moovAtEnd?: boolean;
}): Uint8Array<ArrayBuffer> {
	const brand = opts?.brand ?? "isom";
	const videoBytes = new Uint8Array(opts?.videoPayloadSize ?? 4096).fill(0x55);
	const audioBytes = new Uint8Array(opts?.audioPayloadSize ?? 128).fill(0x21);
	const ftypBox = fxBox(
		"ftyp",
		FIXTURE_ENC.encode(brand),
		fxU32be(512),
		FIXTURE_ENC.encode(brand),
		FIXTURE_ENC.encode("isom"),
	);
	const mdatBox = fxBox("mdat", videoBytes, audioBytes);

	const makeMoov = (mdatOffset: number) =>
		fxBox(
			"moov",
			fxMvhd(),
			fxTrak({
				trackId: 1,
				handler: "vide",
				stsd: fxFullBox(
					"stsd",
					0,
					0,
					fxU32be(1),
					fxBox("avc1", new Uint8Array(78)),
				),
				stts: fxFullBox("stts", 0, 0, fxU32be(1), fxU32be(1), fxU32be(1000)),
				stsc: fxFullBox(
					"stsc",
					0,
					0,
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
				),
				stsz: fxFullBox(
					"stsz",
					0,
					0,
					fxU32be(videoBytes.byteLength),
					fxU32be(1),
				),
				stco: fxFullBox("stco", 0, 0, fxU32be(1), fxU32be(mdatOffset + 8)),
			}),
			fxTrak({
				trackId: 2,
				handler: "soun",
				stsd: fxFullBox(
					"stsd",
					0,
					0,
					fxU32be(1),
					fxMp4aSampleEntry(opts?.qtV1Wave ?? brand === "qt  "),
				),
				stts: fxFullBox("stts", 0, 0, fxU32be(1), fxU32be(1), fxU32be(1024)),
				stsc: fxFullBox(
					"stsc",
					0,
					0,
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
				),
				stsz: fxFullBox(
					"stsz",
					0,
					0,
					fxU32be(audioBytes.byteLength),
					fxU32be(1),
				),
				stco: fxFullBox(
					"stco",
					0,
					0,
					fxU32be(1),
					fxU32be(mdatOffset + 8 + videoBytes.byteLength),
				),
			}),
		);

	if (opts?.moovAtEnd) {
		const mdatOff = ftypBox.byteLength;
		return fxConcat([ftypBox, mdatBox, makeMoov(mdatOff)]);
	}
	const probe = makeMoov(0);
	const mdatOff = ftypBox.byteLength + probe.byteLength;
	return fxConcat([ftypBox, makeMoov(mdatOff), mdatBox]);
}

/** Video MP4 chỉ có track hình ảnh (`no_audio_track`). */
export function minimalVideoMp4WithoutAudioBytes(
	videoPayloadSize = 1024,
): Uint8Array<ArrayBuffer> {
	const videoBytes = new Uint8Array(videoPayloadSize).fill(0x44);
	const ftypBox = fxBox(
		"ftyp",
		FIXTURE_ENC.encode("isom"),
		fxU32be(512),
		FIXTURE_ENC.encode("isom"),
	);
	const mdatBox = fxBox("mdat", videoBytes);
	const makeMoov = (mdatOffset: number) =>
		fxBox(
			"moov",
			fxMvhd(),
			fxTrak({
				trackId: 1,
				handler: "vide",
				stsd: fxFullBox(
					"stsd",
					0,
					0,
					fxU32be(1),
					fxBox("avc1", new Uint8Array(78)),
				),
				stts: fxFullBox("stts", 0, 0, fxU32be(1), fxU32be(1), fxU32be(1000)),
				stsc: fxFullBox(
					"stsc",
					0,
					0,
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
					fxU32be(1),
				),
				stsz: fxFullBox(
					"stsz",
					0,
					0,
					fxU32be(videoBytes.byteLength),
					fxU32be(1),
				),
				stco: fxFullBox("stco", 0, 0, fxU32be(1), fxU32be(mdatOffset + 8)),
			}),
		);
	const probe = makeMoov(0);
	return fxConcat([
		ftypBox,
		makeMoov(ftypBox.byteLength + probe.byteLength),
		mdatBox,
	]);
}

/** Fragmented MP4 (`mvex` + `moof/mdat`) có cả video & audio AAC. */
export function minimalFmp4WithAacBytes(): Uint8Array<ArrayBuffer> {
	const ftypBox = fxBox(
		"ftyp",
		FIXTURE_ENC.encode("iso5"),
		fxU32be(512),
		FIXTURE_ENC.encode("iso5"),
		FIXTURE_ENC.encode("isom"),
	);
	const mvex = fxBox(
		"mvex",
		fxFullBox(
			"trex",
			0,
			0,
			fxU32be(1),
			fxU32be(1),
			fxU32be(1000),
			fxU32be(0),
			fxU32be(0),
		),
		fxFullBox(
			"trex",
			0,
			0,
			fxU32be(2),
			fxU32be(1),
			fxU32be(1024),
			fxU32be(0),
			fxU32be(0),
		),
	);
	const emptyStts = fxFullBox("stts", 0, 0, fxU32be(0));
	const emptyStsc = fxFullBox("stsc", 0, 0, fxU32be(0));
	const emptyStsz = fxFullBox("stsz", 0, 0, fxU32be(0), fxU32be(0));
	const emptyStco = fxFullBox("stco", 0, 0, fxU32be(0));
	const moov = fxBox(
		"moov",
		fxMvhd(),
		fxTrak({
			trackId: 1,
			handler: "vide",
			stsd: fxFullBox(
				"stsd",
				0,
				0,
				fxU32be(1),
				fxBox("avc1", new Uint8Array(78)),
			),
			stts: emptyStts,
			stsc: emptyStsc,
			stsz: emptyStsz,
			stco: emptyStco,
		}),
		fxTrak({
			trackId: 2,
			handler: "soun",
			stsd: fxFullBox("stsd", 0, 0, fxU32be(1), fxMp4aSampleEntry(false)),
			stts: emptyStts,
			stsc: emptyStsc,
			stsz: emptyStsz,
			stco: emptyStco,
		}),
		mvex,
	);
	const videoSample = new Uint8Array(512).fill(0x66);
	const audioSample = new Uint8Array(96).fill(0x21);
	const buildMoof = (audioDataOff: number) =>
		fxBox(
			"moof",
			fxFullBox("mfhd", 0, 0, fxU32be(1)),
			fxBox(
				"traf",
				fxFullBox("tfhd", 0, 0x020000, fxU32be(1)),
				fxFullBox(
					"trun",
					0,
					0x000201,
					fxU32be(1),
					fxU32be(0),
					fxU32be(videoSample.byteLength),
				),
			),
			fxBox(
				"traf",
				fxFullBox("tfhd", 0, 0x020000, fxU32be(2)),
				fxFullBox(
					"trun",
					0,
					0x000301,
					fxU32be(1),
					fxU32be(audioDataOff),
					fxU32be(1024),
					fxU32be(audioSample.byteLength),
				),
			),
		);
	const probe = buildMoof(0);
	const realMoof = buildMoof(probe.byteLength + 8 + videoSample.byteLength);
	const mdat = fxBox("mdat", videoSample, audioSample);
	return fxConcat([ftypBox, moov, realMoof, mdat]);
}

function fxEbml(id: number, payload: Uint8Array): Uint8Array<ArrayBuffer> {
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
	const sizeBytes =
		len <= 126
			? new Uint8Array([0x80 | len])
			: new Uint8Array([0x40 | ((len >>> 8) & 0x3f), len & 0xff]);
	return fxConcat([idBytes, sizeBytes, payload]);
}

/** WebM hợp lệ có track video VP8 + track audio Opus. */
export function minimalVideoWebmWithOpusBytes(): Uint8Array<ArrayBuffer> {
	const ebmlHeader = new Uint8Array([
		0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42, 0x86, 0x81, 0x01, 0x42, 0xf7, 0x81,
		0x01, 0x42, 0xf2, 0x81, 0x04, 0x42, 0xf3, 0x81, 0x08, 0x42, 0x82, 0x84,
		0x77, 0x65, 0x62, 0x6d, 0x42, 0x87, 0x81, 0x04, 0x42, 0x85, 0x81, 0x02,
	]);
	const info = fxEbml(
		0x1549a966,
		fxEbml(0x2ad7b1, new Uint8Array([0x0f, 0x42, 0x40])),
	);
	const tracks = fxEbml(
		0x1654ae6b,
		fxConcat([
			fxEbml(
				0xae,
				fxConcat([
					fxEbml(0xd7, new Uint8Array([1])),
					fxEbml(0x83, new Uint8Array([1])),
					fxEbml(0x86, FIXTURE_ENC.encode("V_VP8")),
				]),
			),
			fxEbml(
				0xae,
				fxConcat([
					fxEbml(0xd7, new Uint8Array([2])),
					fxEbml(0x83, new Uint8Array([2])),
					fxEbml(0x86, FIXTURE_ENC.encode("A_OPUS")),
				]),
			),
		]),
	);
	const videoBlock = fxEbml(
		0xa3,
		fxConcat([
			new Uint8Array([0x81, 0x00, 0x00, 0x80]),
			new Uint8Array(512).fill(0x77),
		]),
	);
	const audioBlock = fxEbml(
		0xa3,
		fxConcat([
			new Uint8Array([0x82, 0x00, 0x00, 0x80]),
			new Uint8Array([0xf8, 0xaa, 0xbb, 0xcc]),
		]),
	);
	const cluster = fxEbml(
		0x1f43b675,
		fxConcat([fxEbml(0xe7, new Uint8Array([0])), videoBlock, audioBlock]),
	);
	return fxConcat([
		ebmlHeader,
		fxEbml(0x18538067, fxConcat([info, tracks, cluster])),
	]);
}
