import assert from "node:assert/strict";
import { execSync, spawn, spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { mkdtemp, writeFile } from "node:fs/promises";
import http from "node:http";
import net from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { fileURLToPath, pathToFileURL } from "node:url";
import vm from "node:vm";

const here = dirname(fileURLToPath(import.meta.url));
const root = join(here, "..");
const lib = await import(
	pathToFileURL(join(here, "design-compare/harness-lib.mjs")).href
);
const FETCH_DESIGN = join(here, "design-compare/fetch-design.sh");
const {
	parseCliArgs,
	buildCenterDashboardRegex,
	buildChildEnv,
	buildServeLmsBootArgs,
	redactLog,
	isPortFreeOnLoopback,
	probeFreePort,
	reserveFreePort,
	resolveAppScreenUrl,
	buildTeacherDashboardRegex,
	buildStudentLandingRegex,
	hasSessionTokenCookie,
	waitForUrlMatch,
	evaluateAppScreenReadiness,
	waitForAppScreenReady,
	isDesignV2Fingerprint,
	verifyDesignV2Server,
	loadPngJs,
	inspectPngBuffer,
	assertNonBlankPngFile,
	shouldCompose,
	ensurePrivateDir,
	killProcessGroup,
	killProcessGroupSync,
	spawnAsync,
} = lib;

const { PNG } = loadPngJs(root);

// ── helpers ──────────────────────────────────────────────────────────────
function fillPng(png, fn) {
	for (let y = 0; y < png.height; y++)
		for (let x = 0; x < png.width; x++)
			fn(png.data, (png.width * y + x) << 2, x, y);
	return PNG.sync.write(png);
}

const blankWhite = () =>
	fillPng(new PNG({ width: 40, height: 40 }), (d, i) => {
		d[i] = 255;
		d[i + 1] = 255;
		d[i + 2] = 255;
		d[i + 3] = 255;
	});
const blankTransparent = () =>
	fillPng(new PNG({ width: 40, height: 40 }), (d, i) => {
		d[i] = 0;
		d[i + 1] = 0;
		d[i + 2] = 0;
		d[i + 3] = 0;
	});
const blankDark = () =>
	fillPng(new PNG({ width: 40, height: 40 }), (d, i) => {
		d[i] = 12;
		d[i + 1] = 12;
		d[i + 2] = 14;
		d[i + 3] = 255;
	});
const realContent = () =>
	fillPng(new PNG({ width: 100, height: 100 }), (d, i, x, y) => {
		const inBlock = x >= 30 && x < 70 && y >= 30 && y < 70;
		d[i] = inBlock ? 60 : 255;
		d[i + 1] = inBlock ? 80 : 255;
		d[i + 2] = inBlock ? 120 : 255;
		d[i + 3] = 255;
	});
// Viền tối 2px quanh nền trắng 1440×900 (~0.72% pixel) — phải bị chặn.
const borderOnly = () =>
	fillPng(new PNG({ width: 1440, height: 900 }), (d, i, x, y) => {
		const onBorder = x < 2 || y < 2 || x >= 1438 || y >= 898;
		d[i] = onBorder ? 20 : 255;
		d[i + 1] = onBorder ? 20 : 255;
		d[i + 2] = onBorder ? 20 : 255;
		d[i + 3] = 255;
	});
// Badge màu 44×44 ở góc dưới-phải của trang trắng 1440×900 (~0.15%) — phải bị chặn.
const cornerBadgeOnly = () =>
	fillPng(new PNG({ width: 1440, height: 900 }), (d, i, x, y) => {
		const inBadge =
			x >= 1440 - 60 &&
			x < 1440 - 60 + 44 &&
			y >= 900 - 60 &&
			y < 900 - 60 + 44;
		d[i] = inBadge ? 200 : 255;
		d[i + 1] = inBadge ? 60 : 255;
		d[i + 2] = inBadge ? 20 : 255;
		d[i + 3] = 255;
	});

/** HTTP serverloopback trả payload theo path (cho test fetch-design.sh). */
function startHttpServer({ rootHtml, artSource, rootStatus = 200 }) {
	return new Promise((resolve) => {
		const srv = net.createServer((socket) => {
			socket.on("error", () => {});
			socket.on("data", (chunk) => {
				const reqLine = String(chunk).split("\r\n")[0] ?? "";
				let body = "";
				let status = 200;
				if (reqLine.includes(" / ")) {
					status = rootStatus;
					body = rootHtml;
				} else if (reqLine.startsWith("GET /src/lib/art.tsx")) {
					body = artSource;
				} else {
					socket.write(
						"HTTP/1.1 404 Not Found\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
					);
					return;
				}
				socket.write(
					`HTTP/1.1 ${status} X\r\nContent-Type: text/plain\r\nContent-Length: ${Buffer.byteLength(body)}\r\nConnection: close\r\n\r\n${body}`,
				);
			});
		});
		srv.listen(0, "127.0.0.1", () =>
			resolve({ srv, port: srv.address().port }),
		);
	});
}

const DESIGN_ROOT = '<html><body><div id="root"></div></body></html>';
const DESIGN_ART = `export function TeacherDesk() {}\n${"// padding for sigpipe trap\n".repeat(4_000)}`;

async function withTempDir(fn) {
	const dir = await mkdtemp(join(tmpdir(), "design-compare-test-"));
	try {
		return await fn(dir);
	} finally {
		rmSync(dir, { recursive: true, force: true });
	}
}

function runFetchDesign(env) {
	// spawn BẤT ĐỒNG BỘ (không spawnSync): fake HTTP server chạy TRONG cùng
	// process test — spawnSync sẽ block event loop, server không trả lời được
	// curl → timeout giả. Đúng luôn lớp lỗi mà #546 sửa trong capture.mjs.
	// cwd = thư mục tạm: script cũ resolve DIR theo pwd — cách ly để test
	// không bao giờ gh repo clone / ghi vào worktree thật; script mới neo
	// ROOT_DIR theo vị trí script nên không phụ thuộc cwd.
	const cwd = mkdtempSync(join(tmpdir(), "design-compare-cwd-"));
	return new Promise((resolve) => {
		const child = spawn("bash", [FETCH_DESIGN, env.FETCH_CMD ?? "run"], {
			cwd,
			env: { ...process.env, ...env },
			stdio: ["ignore", "pipe", "pipe"],
		});
		let stdout = "";
		let stderr = "";
		child.stdout.on("data", (d) => {
			stdout += String(d);
		});
		child.stderr.on("data", (d) => {
			stderr += String(d);
		});
		const t0 = Date.now();
		child.on("close", (status) => {
			rmSync(cwd, { recursive: true, force: true });
			resolve({ status, stdout, stderr, elapsed: Date.now() - t0 });
		});
	});
}

// ── parseCliArgs ─────────────────────────────────────────────────────────
test("parseCliArgs: mặc định và parse các cờ hợp lệ", () => {
	assert.deepEqual(parseCliArgs([]), {
		screens: "all",
		side: "both",
		label: "new",
		keepDesign: false,
		force: false,
	});
	assert.deepEqual(
		parseCliArgs([
			"--force",
			"--keep-design",
			"--screens",
			"a,b",
			"--side",
			"app",
			"--label",
			"old",
		]),
		{
			screens: "a,b",
			side: "app",
			label: "old",
			keepDesign: true,
			force: true,
		},
	);
});

test("parseCliArgs: --side sai, cờ lạ, thiếu giá trị, --label traversal đều throw", () => {
	assert.throws(
		() => parseCliArgs(["--side", "diagonal"]),
		/--side không hợp lệ/,
	);
	assert.throws(() => parseCliArgs(["--unknown"]), /cờ không hợp lệ/);
	assert.throws(
		() => parseCliArgs(["--screens", "--force"]),
		/cờ --screens thiếu giá trị/,
	);
	assert.throws(
		() => parseCliArgs(["--screens"]),
		/cờ --screens thiếu giá trị/,
	);
	assert.throws(
		() => parseCliArgs(["--label", "../../.."]),
		/--label không hợp lệ/,
	);
	assert.throws(() => parseCliArgs(["--label", "New"]), /--label không hợp lệ/);
	assert.throws(
		() => parseCliArgs(["--label", "a".repeat(33)]),
		/--label không hợp lệ/,
	);
});

// ── buildChildEnv ────────────────────────────────────────────────────────
test("buildChildEnv: ánh xạ E2E_LMS_PORT/E2E_WEB_PORT, làm sạch env xung đột và validate port", () => {
	const env = buildChildEnv(
		{
			PATH: "/usr/bin",
			E2E_STUDENT_PORT: "8103",
			LMS_SKIP_PORTAL_ASSEMBLE: "1",
			LMS_REBUILD_PORTALS: "1",
			E2E_TEACHER_EMAILS: "blocked@example.com",
			E2E_ADMIN_EMAILS: "admin@example.com",
			ALCHEMY_CLOUDFLARE_VITE_INJECTED: "1",
			NODE_ENV: "production",
		},
		{ apiPort: 8000, lmsPort: 8001 },
	);
	assert.equal(env.VITE_TEACHER_SIGNUP_ENABLED, "true");
	assert.equal(env.VITE_STUDENT_PRACTICE_ENABLED, "true");
	assert.equal(env.VITE_SERVER_URL, "http://localhost:8000");
	assert.equal(env.E2E_API_PORT, "8000");
	assert.equal(env.E2E_LMS_PORT, "8001");
	assert.equal(env.E2E_WEB_PORT, "8001");
	assert.equal(env.E2E_STUDENT_PORT, undefined);
	assert.equal(env.LMS_SKIP_PORTAL_ASSEMBLE, undefined);
	assert.equal(env.LMS_REBUILD_PORTALS, undefined);
	assert.equal(env.E2E_TEACHER_EMAILS, undefined);
	assert.equal(env.E2E_ADMIN_EMAILS, undefined);
	assert.equal(env.ALCHEMY_CLOUDFLARE_VITE_INJECTED, undefined);
	assert.equal(env.NODE_ENV, undefined);
	assert.equal(env.PATH, "/usr/bin");

	const fallback = buildChildEnv({}, { apiPort: 8000, webPort: 8002 });
	assert.equal(fallback.E2E_LMS_PORT, "8002");
	assert.equal(fallback.E2E_WEB_PORT, "8002");

	const dirtyPorts = {
		E2E_API_PORT: "9000",
		E2E_LMS_PORT: "9001",
		E2E_WEB_PORT: "9002",
		VITE_SERVER_URL: "http://localhost:9000",
	};
	const apiOnly = buildChildEnv(dirtyPorts, { apiPort: 8000 });
	assert.equal(apiOnly.E2E_API_PORT, "8000");
	assert.equal(apiOnly.VITE_SERVER_URL, "http://localhost:8000");
	assert.equal(apiOnly.E2E_LMS_PORT, undefined);
	assert.equal(apiOnly.E2E_WEB_PORT, undefined);

	const lmsOnly = buildChildEnv(dirtyPorts, { lmsPort: 8001 });
	assert.equal(lmsOnly.E2E_LMS_PORT, "8001");
	assert.equal(lmsOnly.E2E_WEB_PORT, "8001");
	assert.equal(lmsOnly.E2E_API_PORT, undefined);
	assert.equal(lmsOnly.VITE_SERVER_URL, undefined);

	const overridden = buildChildEnv(
		{},
		{
			apiPort: 8000,
			lmsPort: 8001,
			extraEnv: {
				VITE_TEACHER_SIGNUP_ENABLED: "false",
				LMS_SKIP_PORTAL_ASSEMBLE: "1",
			},
		},
	);
	assert.equal(overridden.VITE_TEACHER_SIGNUP_ENABLED, "false");
	assert.equal(overridden.LMS_SKIP_PORTAL_ASSEMBLE, "1");

	for (const bad of [0, -1, 70000, Number.NaN, "abc"]) {
		assert.throws(
			() => buildChildEnv({}, { apiPort: bad }),
			/port không hợp lệ/,
		);
		assert.throws(
			() => buildChildEnv({}, { lmsPort: bad }),
			/port không hợp lệ/,
		);
	}
});

// ── redactLog ────────────────────────────────────────────────────────────
test("redactLog: che verify/reset/pay/GitHub token", () => {
	const redacted = redactLog(
		[
			"GET https://app/verify-email?token=abc123 ok",
			"GET https://app/api/auth/reset-password/zzz-secret-123 ok",
			"GET https://app/pay/p7Hq2xSecret ok",
			"git -c http.extraheader=x-access-token:ghp_ABCDEF1234567890 clone",
			"Authorization: Bearer github_pat_ABCDEF1234567890",
		].join("\n"),
	);
	assert.doesNotMatch(redacted, /abc123/);
	assert.doesNotMatch(redacted, /zzz-secret-123/);
	assert.doesNotMatch(redacted, /p7Hq2xSecret/);
	assert.doesNotMatch(redacted, /ghp_ABCDEF1234567890/);
	assert.doesNotMatch(redacted, /github_pat_ABCDEF1234567890/);
	assert.match(redacted, /\/verify-email\?token=\[redacted\]/);
	assert.match(redacted, /\/api\/auth\/reset-password\/\[redacted\]/);
	assert.match(redacted, /\/pay\/\[redacted\]/);
});

// ── probeFreePort / isPortFreeOnLoopback ─────────────────────────────────
test("isPortFreeOnLoopback: false khi cổng bị chiếm trên ::1 hoặc 127.0.0.1; true khi trống", async () => {
	const srv = net.createServer();
	await new Promise((resolve) => srv.listen(0, "127.0.0.1", resolve));
	const v4Port = srv.address().port;
	assert.equal(await isPortFreeOnLoopback(v4Port), false);
	const v6 = net.createServer();
	const v6Ok = await new Promise((resolve) => {
		v6.once("error", (err) => resolve(err.code));
		v6.listen(v4Port, "::1", () => resolve(true));
	});
	if (v6Ok === true) {
		assert.equal(await isPortFreeOnLoopback(v6Ok && v4Port), false);
		v6.close();
	}
	srv.close();
	const fresh = await probeFreePort();
	assert.equal(typeof fresh, "number");
	assert.ok(fresh >= 1 && fresh <= 65535);
	assert.equal(await isPortFreeOnLoopback(fresh), true);
});

test("probeFreePort: excludePorts bảo đảm các cổng cấp ra khác nhau", async () => {
	const p1 = await probeFreePort();
	const p2 = await probeFreePort({ excludePorts: new Set([p1]) });
	const p3 = await probeFreePort({ excludePorts: new Set([p1, p2]) });
	assert.notEqual(p1, p2);
	assert.notEqual(p2, p3);
	assert.notEqual(p1, p3);
});

// ── design-v2 fingerprint ────────────────────────────────────────────────
test("isDesignV2Fingerprint: khớp chữ ký, từ chối nội dung lạ", () => {
	assert.equal(
		isDesignV2Fingerprint({
			rootHtml: DESIGN_ROOT,
			artModuleSource: DESIGN_ART,
		}),
		true,
	);
	assert.equal(
		isDesignV2Fingerprint({
			rootHtml: "hello from stranger",
			artModuleSource: DESIGN_ART,
		}),
		false,
	);
	assert.equal(
		isDesignV2Fingerprint({
			rootHtml: DESIGN_ROOT,
			artModuleSource: "export const x = 1",
		}),
		false,
	);
});

test("verifyDesignV2Server: chấp nhận đúng chữ ký, từ chối HTML lạ", async () => {
	const good = await startHttpServer({
		rootHtml: DESIGN_ROOT,
		artSource: DESIGN_ART,
	});
	const bad = await startHttpServer({
		rootHtml: "hello from stranger",
		artSource: "// nothing",
	});
	try {
		assert.deepEqual(
			await verifyDesignV2Server(`http://127.0.0.1:${good.port}`),
			{ ok: true },
		);
		const res = await verifyDesignV2Server(`http://127.0.0.1:${bad.port}`);
		assert.equal(res.ok, false);
	} finally {
		good.srv.close();
		bad.srv.close();
	}
});

test("verifyDesignV2Server: từ chối redirect (SSRF) và body > 256KiB (OOM)", async () => {
	const redirectSrv = await new Promise((resolve) => {
		const srv = net.createServer((socket) => {
			socket.on("data", () => {
				socket.write(
					"HTTP/1.1 302 Found\r\nLocation: http://127.0.0.1:1/\r\nContent-Length: 0\r\nConnection: close\r\n\r\n",
				);
			});
		});
		srv.listen(0, "127.0.0.1", () =>
			resolve({ srv, port: srv.address().port }),
		);
	});
	const bigSrv = await startHttpServer({
		rootHtml: DESIGN_ROOT,
		artSource: `x\n${"y".repeat(300 * 1024)}`,
	});
	try {
		const redirect = await verifyDesignV2Server(
			`http://127.0.0.1:${redirectSrv.port}`,
		);
		assert.equal(redirect.ok, false);
		const big = await verifyDesignV2Server(`http://127.0.0.1:${bigSrv.port}`);
		assert.equal(big.ok, false);
		assert.match(big.reason, /quá lớn/);
	} finally {
		redirectSrv.srv.close();
		bigSrv.srv.close();
	}
});

// ── loadPngJs + inspectPngBuffer + assertNonBlankPngFile ─────────────────
test("loadPngJs: nạp PNG qua chuỗi phụ thuộc sẵn có, không đụng lockfile", () => {
	const loaded = loadPngJs(root);
	assert.equal(typeof loaded.PNG.sync.read, "function");
	assert.ok(["playwright-core", "pngjs"].includes(loaded.source));
});

test("inspectPngBuffer: trắng / trong suốt / tối đồng nhất đều bị chặn; ảnh có nội dung pass", () => {
	assert.equal(inspectPngBuffer(blankWhite(), PNG).ok, false);
	assert.equal(inspectPngBuffer(blankTransparent(), PNG).ok, false);
	assert.equal(inspectPngBuffer(blankDark(), PNG).ok, false);
	assert.equal(inspectPngBuffer(realContent(), PNG).ok, true);
});

test("inspectPngBuffer: viền 2px và badge góc nhỏ (<1% pixel khác màu chủ đạo) bị chặn", () => {
	assert.equal(inspectPngBuffer(borderOnly(), PNG).ok, false);
	assert.equal(inspectPngBuffer(cornerBadgeOnly(), PNG).ok, false);
});

test("assertNonBlankPngFile: ảnh trắng bị xoá khỏi đĩa rồi throw; ảnh thật giữ nguyên", async () => {
	await withTempDir(async (dir) => {
		const blankPath = join(dir, "blank.png");
		await writeFile(blankPath, blankWhite());
		await assert.rejects(
			() => assertNonBlankPngFile(blankPath, PNG),
			/trắng\/rỗng/,
		);
		assert.equal(existsSync(blankPath), false, "file ảnh trắng phải bị xoá");

		const okPath = join(dir, "ok.png");
		await writeFile(okPath, realContent());
		const res = await assertNonBlankPngFile(okPath, PNG);
		assert.equal(res.ok, true);
		assert.equal(existsSync(okPath), true);
	});
});

// ── shouldCompose ────────────────────────────────────────────────────────
test("shouldCompose: bảng chân trị missing/newer/older/force/no-input", async () => {
	await withTempDir(async (dir) => {
		const outOld = join(dir, "out-old.png");
		const outNew = join(dir, "out-new.png");
		const inA = join(dir, "in-a.png");
		const inB = join(dir, "in-b.png");
		await writeFile(inA, realContent());
		await writeFile(inB, realContent());
		await writeFile(outOld, blankWhite());
		await writeFile(outNew, blankWhite());
		const { utimesSync } = await import("node:fs");
		// outOld đặt mtime trong quá khứ (ghi tuần tự có thể cùng ms với input)
		const past = new Date(Date.now() - 10_000);
		utimesSync(outOld, past, past);
		// ép outFile mới hơn mọi input (utimesSync nhận Date, không phải ms)
		const later = new Date(Date.now() + 10_000);
		utimesSync(outNew, later, later);

		assert.equal(
			shouldCompose(join(dir, "missing-out.png"), [inA, inB]),
			true,
			"outFile thiếu → true",
		);
		assert.equal(
			shouldCompose(outNew, [inA, inB]),
			false,
			"outFile mới hơn mọi input → false",
		);
		assert.equal(
			shouldCompose(outOld, [inA, inB]),
			true,
			"input mới hơn outFile → true",
		);
		assert.equal(
			shouldCompose(outNew, [inA, inB], { force: true }),
			true,
			"force → true",
		);
		assert.equal(
			shouldCompose(outNew, [join(dir, "ghost.png")]),
			false,
			"không input tồn tại → false",
		);
		assert.equal(shouldCompose(outNew, []), false, "input rỗng → false");
	});
});

// ── ensurePrivateDir ─────────────────────────────────────────────────────
test("ensurePrivateDir: chmod 0o700 cả khi thư mục đã tồn tại", async () => {
	await withTempDir(async (dir) => {
		const sub = join(dir, "state");
		mkdirSync(sub, { recursive: true, mode: 0o755 });
		ensurePrivateDir(sub);
		const { statSync } = await import("node:fs");
		assert.equal(statSync(sub).mode & 0o777, 0o700);
	});
});

// ── killProcessGroup / spawnAsync ────────────────────────────────────────
const IGNORE_TERM_CHILD = `
process.on("SIGTERM", () => {});
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const grandchild = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 10000);"], {
	stdio: "ignore",
});
// node -e: đối số đầu tiên nằm ở argv[1] (không có script name)
fs.writeFileSync(process.argv[1], String(grandchild.pid));
setInterval(() => {}, 10000);
`;

async function spawnIgnoreTermGroup(gcFile) {
	return new Promise((resolve, reject) => {
		const child = spawn(process.execPath, ["-e", IGNORE_TERM_CHILD, gcFile], {
			detached: true,
			stdio: "ignore",
		});
		child.on("error", reject);
		// chờ grandchild pid được ghi
		const t0 = Date.now();
		const poll = () => {
			if (existsSync(gcFile) && readFileSyncSafe(gcFile)) return resolve(child);
			if (Date.now() - t0 > 5000)
				return reject(new Error("grandchild không kịp ghi"));
			setTimeout(poll, 50);
		};
		poll();
	});
}

function readFileSyncSafe(file) {
	try {
		return readFileSync(file, "utf8").trim();
	} catch {
		return "";
	}
}

const groupGone = (pgid) => {
	try {
		process.kill(-pgid, 0);
		return false;
	} catch {
		return true;
	}
};

/** Chờ group chết (SIGKILL đã bắn): member có thể thành zombie vài trăm ms
 * trước khi init reaped — assert ngay sẽ false-negative. */
async function waitForGroupGone(pgid, deadlineMs = 3_000) {
	const t0 = Date.now();
	while (!groupGone(pgid) && Date.now() - t0 < deadlineMs)
		await new Promise((r) => setTimeout(r, 100));
	return groupGone(pgid);
}

test("killProcessGroup: pgid của child đã thoát/reap → no-op không ném lỗi, không bắn tín hiệu", async () => {
	const done = spawn(process.execPath, ["-e", "process.exit(0)"], {
		detached: true,
		stdio: "ignore",
	});
	await new Promise((resolve) => done.on("exit", resolve));
	assert.equal(done.exitCode, 0);
	await assert.doesNotReject(() => killProcessGroup(done.pid, { graceMs: 50 }));
	assert.doesNotThrow(() => killProcessGroupSync(done.pid));
});

test("killProcessGroup: SIGTERM bị phớt lờ → leo thang SIGKILL, cả group chết sạch", async () => {
	await withTempDir(async (dir) => {
		const gcFile = join(dir, "gc.pid");
		const child = await spawnIgnoreTermGroup(gcFile);
		try {
			assert.equal(groupGone(child.pid), false);
			await killProcessGroup(child.pid, { graceMs: 300 });
			assert.equal(
				await waitForGroupGone(child.pid),
				true,
				"group phải chết sau SIGKILL leo thang",
			);
			const gc = Number(readFileSyncSafe(gcFile));
			if (Number.isInteger(gc) && gc > 0) {
				assert.throws(
					() => process.kill(gc, 0),
					/ESRCH/,
					"grandchild phải chết",
				);
			}
		} finally {
			try {
				process.kill(-child.pid, "SIGKILL");
			} catch {
				/* gone */
			}
		}
	});
});

test("spawnAsync: timeout giết sạch process group và reject lỗi timeout", async () => {
	await withTempDir(async (dir) => {
		const gcFile = join(dir, "gc.pid");
		let spawned;
		try {
			await assert.rejects(
				spawnAsync(process.execPath, ["-e", IGNORE_TERM_CHILD, gcFile], {
					timeoutMs: 150,
					onChild: (c) => {
						spawned = c;
					},
				}),
				/timeout 150ms/,
			);
			assert.ok(spawned?.pid > 1, "spawnAsync phải expose child");
			assert.equal(
				await waitForGroupGone(spawned.pid),
				true,
				"group của spawnAsync phải bị kill khi timeout",
			);
		} finally {
			if (spawned?.pid)
				try {
					process.kill(-spawned.pid, "SIGKILL");
				} catch {
					/* gone */
				}
		}
	});
});

test("spawnAsync: không shell:true, command thoát bình thường trả code", async () => {
	const r = await spawnAsync("node", ["-e", "console.log('ok-from-spawn')"]);
	assert.equal(r.code, 0);
	assert.match(r.log, /ok-from-spawn/);
});

// ── fetch-design.sh integration ──────────────────────────────────────────
test("fetch-design.sh: DESIGN_PORT không hợp lệ → exit 2", async () => {
	for (const bad of ["abc", "70000", ""]) {
		const r = await runFetchDesign({
			DESIGN_PORT: bad,
			DESIGN_CACHE_DIR: join(tmpdir(), "design-compare-unused"),
		});
		assert.notEqual(
			r.status,
			0,
			`DESIGN_PORT=${JSON.stringify(bad)} phải fail`,
		);
		assert.match(r.stderr, /DESIGN_PORT không hợp lệ|ngoài 1\.\.65535/);
	}
});

test("fetch-design.sh: listener lạ + đúng chữ ký design-v2 đều bị từ chối khi DESIGN_NO_REUSE=1 (exit 3, <5s, không đụng git)", async () => {
	await withTempDir(async (tmp) => {
		const foreign = await startHttpServer({
			rootHtml: "hello from stranger",
			artSource: "// nothing",
		});
		const designLike = await startHttpServer({
			rootHtml: DESIGN_ROOT,
			artSource: DESIGN_ART,
		});
		try {
			for (const [name, srv, msg] of [
				["foreign", foreign, "occupied by another service"],
				["design-like", designLike, "occupied by another design-v2"],
			]) {
				const r = await runFetchDesign({
					DESIGN_PORT: String(srv.port),
					DESIGN_CACHE_DIR: join(tmp, name),
					DESIGN_NO_REUSE: "1",
				});
				assert.equal(
					r.status,
					3,
					`${name}: kỳ vọng exit 3, got ${r.status}\nstdout=${r.stdout}\nstderr=${r.stderr}`,
				);
				assert.ok(
					r.elapsed < 5_000,
					`${name}: phải fail <5s (took ${r.elapsed}ms)`,
				);
				assert.match(r.stderr, new RegExp(msg));
				assert.doesNotMatch(r.stdout, /already on/);
				assert.equal(
					existsSync(join(tmp, name)),
					false,
					`${name}: không được tạo cache dir trước khi check port`,
				);
			}
			// không DESIGN_NO_REUSE: design-v2 thật (chữ ký khớp) cho phép reuse thủ công
			const reuse = await runFetchDesign({
				DESIGN_PORT: String(designLike.port),
				DESIGN_CACHE_DIR: join(tmp, "reuse"),
			});
			assert.equal(
				reuse.status,
				0,
				`stdout=${reuse.stdout}\nstderr=${reuse.stderr}`,
			);
			assert.match(reuse.stdout, /already on 127\.0\.0\.1/);
		} finally {
			foreign.srv.close();
			designLike.srv.close();
		}
	});
});

test("fetch-design.sh stop: pid đúng danh tính (vite + --port) → kill cả group; pid sai danh tính → chỉ xoá file", async () => {
	await withTempDir(async (tmp) => {
		const cache = join(tmp, ".cache/design-v2");
		mkdirSync(cache, { recursive: true });
		const port = 43210;
		// 1) leader cmdline chứa "vite" + "--port 43210"
		const leaderScript = `
process.on("SIGTERM", () => {});
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const gc = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 10000);"], { stdio: "ignore" });
fs.writeFileSync(${JSON.stringify(join(cache, "gc-1.pid"))}, String(gc.pid));
setInterval(() => {}, 10000);
`;
		const leaderPath = join(tmp, "fake-vite-server.js");
		writeFileSync(leaderPath, leaderScript);
		const leader = spawn(
			process.execPath,
			[leaderPath, "--port", String(port)],
			{
				detached: true,
				stdio: "ignore",
			},
		);
		const t0 = Date.now();
		while (!readFileSyncSafe(join(cache, "gc-1.pid")) && Date.now() - t0 < 5000)
			await new Promise((r) => setTimeout(r, 50));
		writeFileSync(join(cache, `.pid-${port}`), `${leader.pid}\n`);
		const stop = spawnSync("bash", [FETCH_DESIGN, "stop"], {
			cwd: tmp,
			env: {
				...process.env,
				DESIGN_PORT: String(port),
				DESIGN_CACHE_DIR: cache,
			},
			encoding: "utf8",
			timeout: 15_000,
		});
		assert.equal(stop.status, 0, stop.stderr);
		assert.match(stop.stdout, /design v2 stopped/);
		assert.equal(
			existsSync(join(cache, `.pid-${port}`)),
			false,
			"pid file phải bị xoá",
		);
		const gc1 = Number(readFileSyncSafe(join(cache, "gc-1.pid")));
		assert.equal(await waitForGroupGone(leader.pid), true, "leader phải chết");
		if (Number.isInteger(gc1) && gc1 > 0)
			assert.throws(
				() => process.kill(gc1, 0),
				/ESRCH/,
				"grandchild phải chết",
			);

		// 2) stale pid: sleep 30 (không phải vite) → không bị kill, file xoá
		const sleeper = spawn("sleep", ["30"], { detached: true, stdio: "ignore" });
		try {
			const port2 = 43211;
			writeFileSync(join(cache, `.pid-${port2}`), `${sleeper.pid}\n`);
			const stop2 = spawnSync("bash", [FETCH_DESIGN, "stop"], {
				cwd: tmp,
				env: {
					...process.env,
					DESIGN_PORT: String(port2),
					DESIGN_CACHE_DIR: cache,
				},
				encoding: "utf8",
				timeout: 15_000,
			});
			assert.equal(stop2.status, 0, stop2.stderr);
			assert.doesNotThrow(
				() => process.kill(sleeper.pid, 0),
				"tiến trình lạ KHÔNG được kill",
			);
			assert.equal(
				existsSync(join(cache, `.pid-${port2}`)),
				false,
				"stale pid file phải bị xoá",
			);
		} finally {
			try {
				process.kill(-sleeper.pid, "SIGKILL");
			} catch {
				/* gone */
			}
		}
	});
});

test("fetch-design.sh run: spawn qua fake pnpm → .pid-$PORT + log + stop giết cả group", async () => {
	await withTempDir(async (tmp) => {
		const cache = join(tmp, ".cache/design-v2");
		mkdirSync(join(cache, "node_modules"), { recursive: true });
		// repo git thật với HEAD == DESIGN_V2_SHA → skip clone/fetch/checkout
		execSync(
			"git init -q && git -c user.email=t@t.local -c user.name=t commit --allow-empty -q -m x",
			{ cwd: cache },
		);
		const sha = execSync("git rev-parse HEAD", {
			cwd: cache,
			encoding: "utf8",
		}).trim();
		// fake pnpm: `exec vite --host H --port P --strictPort` → server giả lập
		// chữ ký design-v2 + gc phớt lờ SIGTERM; wrapper giữ nhóm tiến trình.
		const bin = join(tmp, "bin");
		mkdirSync(bin, { recursive: true });
		const serverJs = join(tmp, "fake-vite-server.js");
		writeFileSync(
			serverJs,
			`const http = require("node:http");
const ROOT = ${JSON.stringify(DESIGN_ROOT)};
const ART = ${JSON.stringify(DESIGN_ART)};
http.createServer((req, res) => {
  const body = req.url === "/src/lib/art.tsx" ? ART : ROOT;
  res.writeHead(200, { "Content-Type": "text/plain", "Content-Length": Buffer.byteLength(body) });
  res.end(body);
}).listen(Number(process.argv[2]), "127.0.0.1");
process.on("SIGTERM", () => {});
setInterval(() => {}, 10000);
`,
		);
		const fakePnpm = join(bin, "pnpm");
		writeFileSync(
			fakePnpm,
			`#!/usr/bin/env node
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const args = process.argv.slice(2);
if (args[0] !== "exec" || args[1] !== "vite") process.exit(2);
const port = args[args.indexOf("--port") + 1];
const server = spawn(process.execPath, [${JSON.stringify(serverJs)}, port], { stdio: "ignore" });
const gc = spawn(process.execPath, ["-e", "process.on('SIGTERM', () => {}); setInterval(() => {}, 10000);"], { stdio: "ignore" });
fs.writeFileSync(${JSON.stringify(join(tmp, "pids.json"))}, JSON.stringify([server.pid, gc.pid]));
process.on("SIGTERM", () => {});
setInterval(() => {}, 10000);
`,
		);
		chmodSync(fakePnpm, 0o755);
		const port = 43212;
		try {
			const r = await runFetchDesign({
				DESIGN_PORT: String(port),
				DESIGN_CACHE_DIR: cache,
				DESIGN_V2_SHA: sha,
				PATH: `${bin}:${process.env.PATH}`,
			});
			assert.equal(r.status, 0, `stdout=${r.stdout}\nstderr=${r.stderr}`);
			assert.match(
				r.stdout,
				new RegExp(`design v2 on 127\\.0\\.0\\.1:${port} \\(pgid \\d+\\)`),
			);
			assert.ok(
				existsSync(join(cache, `.pid-${port}`)),
				"pid file phải được ghi",
			);
			assert.ok(
				existsSync(join(cache, `.dev-${port}.log`)),
				"log theo port phải được ghi",
			);
			const pgid = Number(
				readFileSync(join(cache, `.pid-${port}`), "utf8").trim(),
			);
			const pids = JSON.parse(readFileSyncSafe(join(tmp, "pids.json")) || "[]");
			const stop = spawnSync("bash", [FETCH_DESIGN, "stop"], {
				cwd: tmp,
				env: {
					...process.env,
					DESIGN_PORT: String(port),
					DESIGN_CACHE_DIR: cache,
				},
				encoding: "utf8",
				timeout: 20_000,
			});
			assert.equal(stop.status, 0, stop.stderr);
			assert.equal(
				await waitForGroupGone(pgid),
				true,
				"server + gc (phớt lờ SIGTERM) phải chết sau SIGKILL leo thang",
			);
			for (const p of pids) {
				if (Number.isInteger(p) && p > 0)
					assert.throws(
						() => process.kill(p, 0),
						/ESRCH/,
						`pid ${p} phải chết`,
					);
			}
		} finally {
			// test fail giữa chừng → không để lại server giả chiếm port
			spawnSync("bash", [FETCH_DESIGN, "stop"], {
				cwd: tmp,
				env: {
					...process.env,
					DESIGN_PORT: String(port),
					DESIGN_CACHE_DIR: cache,
				},
				encoding: "utf8",
				timeout: 20_000,
			});
		}
	});
});

// ── reserveFreePort / unified LMS URL & regex helpers (#939) ─────────────
test("reserveFreePort: giữ cổng bận trên loopback tới khi release(), không deadlock khi có TCP client và idempotent", async () => {
	const hold1 = await reserveFreePort();
	let hold2 = null;
	let probeSocket = null;
	try {
		assert.equal(typeof hold1.port, "number");
		assert.ok(hold1.port >= 1 && hold1.port <= 65535);
		assert.equal(await isPortFreeOnLoopback(hold1.port), false);

		// Mở một TCP client tới cổng đang giữ chỗ và KHÔNG đóng trước khi release()
		// để chứng minh không bị deadlock vì net.Server thiếu closeAllConnections.
		probeSocket = net.connect({ host: "127.0.0.1", port: hold1.port });
		probeSocket.on("error", () => {});
		await new Promise((resolve) => setTimeout(resolve, 30));

		hold2 = await reserveFreePort({ excludePorts: new Set([hold1.port]) });
		assert.notEqual(hold2.port, hold1.port);
		assert.equal(await isPortFreeOnLoopback(hold2.port), false);

		const releaseResult = await Promise.race([
			hold1.release().then(() => "released"),
			new Promise((resolve) => setTimeout(() => resolve("timeout"), 1_000)),
		]);
		assert.equal(
			releaseResult,
			"released",
			"release() không được treo khi có TCP client kết nối vào cổng giữ chỗ",
		);
		await hold1.release();
		assert.equal(await isPortFreeOnLoopback(hold1.port), true);
	} finally {
		probeSocket?.destroy();
		await hold1.release();
		if (hold2) await hold2.release();
	}
});

test("resolveAppScreenUrl: map đúng prefix /teacher, /student, root và fail-closed với auth/path/origin không hợp lệ", () => {
	const origin = "http://localhost:8101";
	assert.equal(
		resolveAppScreenUrl(origin, null, "/login"),
		"http://localhost:8101/login",
	);
	assert.equal(
		resolveAppScreenUrl(`${origin}/`, null, "/pay/abc123"),
		"http://localhost:8101/pay/abc123",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "teacher", "/dashboard"),
		"http://localhost:8101/teacher/dashboard",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "teacher", "/teacher/classes/c1"),
		"http://localhost:8101/teacher/classes/c1",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "teacher", "/classes/a..b"),
		"http://localhost:8101/teacher/classes/a..b",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "center", "/dashboard"),
		"http://localhost:8101/admin/dashboard",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "center", "/admin/people?q=1"),
		"http://localhost:8101/admin/people?q=1",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "student", "/"),
		"http://localhost:8101/student/",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "student", "/practice/vocabulary"),
		"http://localhost:8101/student/practice/vocabulary",
	);
	assert.equal(
		resolveAppScreenUrl(origin, "student", "/student/history"),
		"http://localhost:8101/student/history",
	);

	for (const badAuth of [undefined, "", "admin", "guest", "toString"]) {
		assert.throws(
			() => resolveAppScreenUrl(origin, badAuth, "/dashboard"),
			/auth không hợp lệ/,
		);
	}
	for (const badOrigin of [
		"",
		"http://user:pass@localhost:8101",
		"http://localhost:8101/sub",
		"http://localhost:8101?a=1",
		"javascript:alert(1)",
	]) {
		assert.throws(
			() => resolveAppScreenUrl(badOrigin, null, "/login"),
			/origin không hợp lệ/,
		);
	}
	for (const badPath of [
		"dashboard",
		"//evil.example/pwn",
		"/\\evil.example",
		"/../student/history",
		"/classes/%2e%2e/%2e%2e/student/history",
		"/classes/%252e%252e/student",
		"/classes/%5cevil",
		"/classes/%E0%A4%A",
		"/dashboard\n",
	]) {
		assert.throws(
			() => resolveAppScreenUrl(origin, "teacher", badPath),
			/appPath không hợp lệ/,
		);
	}
});

test("buildTeacherDashboardRegex & buildStudentLandingRegex: neo chặt origin và path đích", () => {
	const origin = "http://localhost:46291";
	const centerRe = buildCenterDashboardRegex(origin);
	assert.equal(centerRe.test(`${origin}/admin/dashboard`), true);
	assert.equal(centerRe.test(`${origin}/teacher/dashboard`), false);
	const teacherRe = buildTeacherDashboardRegex(origin);
	assert.equal(teacherRe.test(`${origin}/teacher/dashboard`), true);
	assert.equal(teacherRe.test(`${origin}/teacher/dashboard/`), true);
	assert.equal(teacherRe.test(`${origin}/teacher/dashboard?x=1`), true);
	assert.equal(teacherRe.test(`${origin}/teacher/dashboard#top`), true);
	assert.equal(
		teacherRe.test(`${origin}/login?returnUrl=/teacher/dashboard`),
		false,
	);
	assert.equal(teacherRe.test(`${origin}/teacher/dashboard2`), false);
	assert.equal(teacherRe.test("http://evil.local/teacher/dashboard"), false);

	const studentRe = buildStudentLandingRegex(origin);
	assert.equal(studentRe.test(`${origin}/student`), true);
	assert.equal(studentRe.test(`${origin}/student/`), true);
	assert.equal(studentRe.test(`${origin}/student?tab=1`), true);
	assert.equal(studentRe.test(`${origin}/student/?tab=1`), true);
	assert.equal(studentRe.test(`${origin}/`), false);
	assert.equal(studentRe.test(`${origin}/student2`), false);
	assert.equal(studentRe.test(`${origin}/student/classes`), false);
	assert.equal(studentRe.test(`${origin}/teacher`), false);
	assert.equal(studentRe.test("http://localhost:99999/student"), false);
});

function matchStudentRoutePattern(pattern, subPath) {
	const norm = (p) => p.replace(/\/+$/, "") || "/";
	const patSegs = norm(pattern).split("/").filter(Boolean);
	const valSegs = norm(subPath).split("/").filter(Boolean);
	for (let i = 0; i < patSegs.length; i += 1) {
		const seg = patSegs[i];
		if (seg === "$") return valSegs.length >= i;
		if (i >= valSegs.length) return false;
		if (seg.startsWith("$")) continue;
		if (seg !== valSegs[i]) return false;
	}
	return valSegs.length === patSegs.length;
}

test("screens.json: toàn bộ màn khớp apps/lms/src/routes-matcher.ts và apps/student/src/routeTree.gen.ts", async () => {
	const { isValidLmsRootRoute, isValidTeacherSubRoute } = await import(
		pathToFileURL(join(root, "apps/lms/src/routes-matcher.ts")).href
	);
	const studentRouteTree = readFileSync(
		join(root, "apps/student/src/routeTree.gen.ts"),
		"utf8",
	);
	const blockMatch = studentRouteTree.match(
		/export interface FileRoutesByTo \{([\s\S]*?)\n\}/,
	);
	assert.ok(blockMatch, "phải đọc được FileRoutesByTo trong apps/student");
	const studentRoutes = [...blockMatch[1].matchAll(/^\s*'([^']+)':/gm)].map(
		(m) => m[1],
	);
	assert.ok(
		studentRoutes.length > 10,
		`kỳ vọng >10 route trong apps/student, đọc được ${studentRoutes.length}`,
	);
	assert.equal(
		matchStudentRoutePattern("/classes/$classId", "/classes/a/b"),
		false,
	);
	assert.equal(matchStudentRoutePattern("/vocab/$", "/vocab/deck/1"), true);

	const cfg = JSON.parse(
		readFileSync(join(here, "design-compare/screens.json"), "utf8"),
	);
	assert.ok(cfg.screens.length > 0);
	const origin = "http://localhost:8101";
	for (const sc of cfg.screens) {
		const filled = sc.app.replace(/\{seed\.(\w+)\}/g, "sample-id");
		const resolved = resolveAppScreenUrl(origin, sc.auth, filled);
		const pathname = new URL(resolved).pathname;
		if (sc.auth === null) {
			assert.equal(
				isValidLmsRootRoute(pathname),
				true,
				`${sc.id}: root route ${pathname} không hợp lệ trong apps/lms/src/routes-matcher.ts`,
			);
		} else if (sc.auth === "teacher" || sc.auth === "center") {
			const prefix = sc.auth === "teacher" ? "/teacher" : "/admin";
			assert.ok(
				pathname.startsWith(`${prefix}/`),
				`${sc.id}: route phải bắt đầu bằng ${prefix}/ (nhận ${pathname})`,
			);
			const subPath = pathname.slice(prefix.length) || "/";
			assert.equal(
				isValidTeacherSubRoute(subPath),
				true,
				`${sc.id}: subPath ${subPath} không hợp lệ trong apps/lms/src/routes-matcher.ts`,
			);
		} else if (sc.auth === "student") {
			assert.ok(
				pathname === "/student" || pathname.startsWith("/student/"),
				`${sc.id}: student route phải bắt đầu bằng /student (nhận ${pathname})`,
			);
			const subPath = pathname.slice("/student".length) || "/";
			assert.ok(
				studentRoutes.some((pat) => matchStudentRoutePattern(pat, subPath)),
				`${sc.id}: student subPath ${subPath} không khớp route nào trong apps/student/src/routeTree.gen.ts`,
			);
		} else {
			assert.fail(`${sc.id}: auth không hợp lệ ${JSON.stringify(sc.auth)}`);
		}
	}
});

// ── buildServeLmsBootArgs + serve-lms.mjs subprocess regression (#939) ───
test("buildServeLmsBootArgs: đặt sentinel ở argv[1] tránh kích hoạt isDirectRun và validate tham số", () => {
	const modulePath = join(root, "apps/lms/scripts/serve-lms.mjs");
	const args = buildServeLmsBootArgs({
		modulePath,
		distDir: "/tmp/isolated-lms",
		host: "127.0.0.1",
		port: 45409,
	});
	const sep = args.indexOf("--");
	assert.ok(sep > 0);
	assert.equal(args[sep + 1], "design-compare-lms");
	assert.notEqual(args[sep + 1], modulePath);
	assert.deepEqual(args.slice(sep + 2), [
		modulePath,
		"/tmp/isolated-lms",
		"127.0.0.1",
		"45409",
	]);

	assert.throws(
		() =>
			buildServeLmsBootArgs({ modulePath: "", distDir: "/tmp", port: 8080 }),
		/modulePath không hợp lệ/,
	);
	assert.throws(
		() => buildServeLmsBootArgs({ modulePath, distDir: "   ", port: 8080 }),
		/distDir không hợp lệ/,
	);
	assert.throws(
		() =>
			buildServeLmsBootArgs({
				modulePath,
				distDir: "/tmp",
				host: "",
				port: 8080,
			}),
		/host không hợp lệ/,
	);
	assert.throws(
		() => buildServeLmsBootArgs({ modulePath, distDir: "/tmp", port: 0 }),
		/port không hợp lệ/,
	);
});

function httpGetClose(port, urlPath) {
	return new Promise((resolve, reject) => {
		const req = http.request(
			{
				hostname: "127.0.0.1",
				port,
				path: urlPath,
				method: "GET",
				agent: false,
				headers: {
					Accept: "text/html",
					Connection: "close",
				},
			},
			(res) => {
				const chunks = [];
				res.on("data", (c) => chunks.push(c));
				res.on("end", () =>
					resolve({
						status: res.statusCode ?? 0,
						body: Buffer.concat(chunks).toString("utf8"),
					}),
				);
			},
		);
		req.setTimeout(2_000, () => req.destroy(new Error("timeout")));
		req.on("error", reject);
		req.end();
	});
}

test("buildServeLmsBootArgs subprocess: nạp serve-lms.mjs đúng 1 lần với distDir cô lập dù E2E_LMS_PORT trùng port", async () => {
	await withTempDir(async (tmpDist) => {
		const marker = "<!-- isolated-lms-dist-marker -->";
		await writeFile(
			join(tmpDist, "index.html"),
			`<!doctype html><html><body>${marker}</body></html>`,
		);
		const port = await probeFreePort();
		const modulePath = join(root, "apps/lms/scripts/serve-lms.mjs");
		const child = spawn(
			process.execPath,
			buildServeLmsBootArgs({
				modulePath,
				distDir: tmpDist,
				host: "127.0.0.1",
				port,
			}),
			{
				cwd: root,
				detached: process.platform !== "win32",
				env: {
					...process.env,
					E2E_LMS_PORT: String(port),
					E2E_WEB_PORT: String(port),
					PORT: String(port),
				},
				stdio: ["ignore", "pipe", "pipe"],
			},
		);
		let stderr = "";
		child.stderr.on("data", (d) => {
			stderr += String(d);
		});
		try {
			const deadline = Date.now() + 10_000;
			let res = null;
			while (Date.now() < deadline) {
				if (child.exitCode !== null || child.signalCode !== null) {
					assert.fail(
						`serve-lms thoát sớm (code=${child.exitCode} signal=${child.signalCode}): ${stderr}`,
					);
				}
				try {
					res = await httpGetClose(port, "/login");
					if (res.status === 200) break;
				} catch {
					/* server đang khởi động */
				}
				await new Promise((r) => setTimeout(r, 100));
			}
			assert.ok(
				res && res.status === 200,
				`kỳ vọng HTTP 200, stderr=${stderr}`,
			);
			assert.match(res.body, /isolated-lms-dist-marker/);
		} finally {
			if (child.pid != null && process.platform !== "win32") {
				await killProcessGroup(child.pid, { graceMs: 1_000 });
			} else {
				child.kill("SIGKILL");
			}
		}
	});
});

// ── hasSessionTokenCookie & waitForUrlMatch (#939) ───────────────────────
test("hasSessionTokenCookie: nhận diện đúng cookie session_token và chặn cookie rỗng", () => {
	assert.equal(
		hasSessionTokenCookie([
			{ name: "better-auth.session_token", value: "tok1" },
		]),
		true,
	);
	assert.equal(
		hasSessionTokenCookie([
			{ name: "__Secure-better-auth.session_token", value: "tok2" },
		]),
		true,
	);
	assert.equal(
		hasSessionTokenCookie([
			{ name: "teacheros-staging.session_token", value: "tok3" },
		]),
		true,
	);
	assert.equal(
		hasSessionTokenCookie([{ name: "better-auth.session_token", value: "" }]),
		false,
	);
	assert.equal(
		hasSessionTokenCookie([{ name: "other_cookie", value: "abc" }]),
		false,
	);
	assert.equal(hasSessionTokenCookie([]), false);
	assert.equal(hasSessionTokenCookie(null), false);
});

test("waitForUrlMatch: khớp ngay, khớp sau chuyển hướng trung gian, fail-fast khi page đóng và redact khi timeout", async () => {
	const re = buildTeacherDashboardRegex("http://localhost:8101");

	// Khớp ngay
	const immediate = {
		isClosed: () => false,
		url: () => "http://localhost:8101/teacher/dashboard",
	};
	assert.equal(
		await waitForUrlMatch(immediate, re, { timeoutMs: 200, pollMs: 10 }),
		"http://localhost:8101/teacher/dashboard",
	);

	// Khớp sau các trạng thái trung gian (/login -> /teacher -> /teacher/dashboard)
	const urls = [
		"http://localhost:8101/login",
		"http://localhost:8101/teacher",
		"http://localhost:8101/teacher/dashboard",
	];
	let idx = 0;
	const transitioning = {
		isClosed: () => false,
		url: () => urls[Math.min(idx++, urls.length - 1)],
	};
	assert.equal(
		await waitForUrlMatch(transitioning, re, { timeoutMs: 500, pollMs: 10 }),
		"http://localhost:8101/teacher/dashboard",
	);

	// Fail-fast khi page đã đóng
	const closedPage = {
		isClosed: () => true,
		url: () => "http://localhost:8101/login",
	};
	await assert.rejects(
		() => waitForUrlMatch(closedPage, re, { timeoutMs: 500, pollMs: 10 }),
		/page đã đóng/,
	);

	// Timeout phải redact ?token=... trong URL cuối
	const stuckPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/login?token=SECRET_NAV_TOK_999",
	};
	let caught;
	try {
		await waitForUrlMatch(stuckPage, re, { timeoutMs: 40, pollMs: 10 });
	} catch (err) {
		caught = err;
	}
	assert.ok(caught instanceof Error);
	assert.equal(caught.message.includes("SECRET_NAV_TOK_999"), false);
	assert.match(caught.message, /\?token=\[redacted\]/);

	// Chặn RegExp có cờ g/y hoặc tham số không hợp lệ
	await assert.rejects(
		() => waitForUrlMatch(immediate, /dashboard/g),
		/cờ g\/y/,
	);
	await assert.rejects(
		() => waitForUrlMatch(immediate, /dashboard/y),
		/cờ g\/y/,
	);
	await assert.rejects(
		() => waitForUrlMatch(immediate, re, { timeoutMs: 0 }),
		/timeoutMs không hợp lệ/,
	);
	await assert.rejects(
		() => waitForUrlMatch(immediate, re, { pollMs: 0 }),
		/pollMs không hợp lệ/,
	);
});

// ── evaluateAppScreenReadiness & waitForAppScreenReady (#987) ────────────
function matchesSimpleSelector(el, token) {
	if (el?.nodeType !== 1) return false;
	if (token === "*") return true;
	let rest = token.trim();
	const idMatch = rest.match(/#([A-Za-z0-9_-]+)/);
	if (idMatch) {
		if (el.id !== idMatch[1]) return false;
		rest = rest.replace(idMatch[0], "");
	}
	const attrMatches = [...rest.matchAll(/\[([^\]=]+)(?:="([^"]*)")?\]/g)];
	for (const m of attrMatches) {
		const attrName = m[1];
		const attrVal = m[2];
		if (!el.hasAttribute(attrName)) return false;
		if (attrVal !== undefined && el.getAttribute(attrName) !== attrVal) {
			return false;
		}
		rest = rest.replace(m[0], "");
	}
	const classMatches = [...rest.matchAll(/\.([A-Za-z0-9_-]+)/g)];
	for (const m of classMatches) {
		if (!el._classes.has(m[1])) return false;
		rest = rest.replace(m[0], "");
	}
	const tag = rest.trim().toUpperCase();
	if (tag && el.tagName !== tag) return false;
	return true;
}

function matchesDescendantSelector(el, selectorPart) {
	const tokens = selectorPart.match(/(?:\[[^\]]*\]|\S)+/g) ?? [];
	if (tokens.length === 0) return false;
	if (!matchesSimpleSelector(el, tokens[tokens.length - 1])) return false;
	let cur = el.parentElement;
	for (let i = tokens.length - 2; i >= 0; i -= 1) {
		while (cur && !matchesSimpleSelector(cur, tokens[i])) {
			cur = cur.parentElement;
		}
		if (!cur) return false;
		cur = cur.parentElement;
	}
	return true;
}

function matchesSelectorList(el, selector) {
	return selector
		.split(",")
		.map((part) => part.trim())
		.filter(Boolean)
		.some((part) => matchesDescendantSelector(el, part));
}

function collectDescendants(rootEl) {
	const out = [];
	const visit = (node) => {
		for (const child of node.children) {
			out.push(child);
			visit(child);
		}
	};
	visit(rootEl);
	return out;
}

function createMockElement(tag, props = {}) {
	const attrs = new Map(Object.entries(props.attrs ?? {}));
	if (props.id) attrs.set("id", props.id);
	if (props.hidden) attrs.set("hidden", "");
	const classNames = String(props.className ?? "")
		.split(/\s+/)
		.filter(Boolean);
	const el = {
		nodeType: 1,
		tagName: tag.toUpperCase(),
		id: props.id ?? "",
		_classes: new Set(classNames),
		_style: {
			display: "block",
			visibility: "visible",
			opacity: "1",
			...(props.style ?? {}),
		},
		_rect: {
			width: 100,
			height: 40,
			...(props.rect ?? {}),
		},
		parentElement: null,
		children: [],
		_text: props.text ?? "",
		getAttribute(name) {
			return attrs.has(name) ? attrs.get(name) : null;
		},
		hasAttribute(name) {
			return attrs.has(name);
		},
		getBoundingClientRect() {
			return { ...this._rect };
		},
		closest(selector) {
			let cur = this;
			while (cur && cur.nodeType === 1) {
				if (matchesSelectorList(cur, selector)) return cur;
				cur = cur.parentElement;
			}
			return null;
		},
		querySelectorAll(selector) {
			return collectDescendants(this).filter((node) =>
				matchesSelectorList(node, selector),
			);
		},
		querySelector(selector) {
			return this.querySelectorAll(selector)[0] ?? null;
		},
		get textContent() {
			if (this.children.length === 0) return this._text;
			return (
				this._text + this.children.map((child) => child.textContent).join("")
			);
		},
		get innerText() {
			if (this._style.display === "none") return "";
			if (this.children.length === 0) return this._text;
			return (
				this._text + this.children.map((child) => child.innerText).join(" ")
			);
		},
	};
	for (const child of props.children ?? []) {
		child.parentElement = el;
		el.children.push(child);
	}
	return el;
}

function createMockDocument(bodyChildren = [], { noBody = false } = {}) {
	const body = noBody
		? null
		: createMockElement("body", { children: bodyChildren });
	const doc = {
		body,
		querySelectorAll(selector) {
			if (!body) return [];
			return collectDescendants(body).filter((node) =>
				matchesSelectorList(node, selector),
			);
		},
		querySelector(selector) {
			return this.querySelectorAll(selector)[0] ?? null;
		},
	};
	const win = {
		getComputedStyle(el) {
			return el._style;
		},
	};
	return { document: doc, window: win };
}

test("redactLog: che cả token thường lẫn token percent-encoded bên trong returnUrl (#987)", () => {
	const raw = [
		"redirect https://app/login?returnUrl=%2Fverify-email%3Ftoken%3DSECRET_TOK_1%26next%3D%2Fx",
		"redirect https://app/login?returnUrl=%2Fpay%2Fp7Hq2xSecretPay",
		"redirect https://app/login?returnUrl=%2Fapi%2Fauth%2Freset-password%2FresetSecret99%3Fnext%3D1",
	].join("\n");
	const redacted = redactLog(raw);
	assert.doesNotMatch(redacted, /SECRET_TOK_1/);
	assert.doesNotMatch(redacted, /p7Hq2xSecretPay/);
	assert.doesNotMatch(redacted, /resetSecret99/);
	assert.match(redacted, /%26next%3D%2Fx/);
	assert.match(redacted, /%3Fnext%3D1/);
});

test("evaluateAppScreenReadiness: serialize-safe trong node:vm cô lập (zero outer closures)", () => {
	const main = createMockElement("main", {
		children: [createMockElement("h1", { text: "Chi tiết học viên" })],
	});
	const { document, window } = createMockDocument([main]);
	const source = `(${evaluateAppScreenReadiness.toString()})(authMode)`;
	const result = vm.runInNewContext(source, {
		document,
		window,
		authMode: "teacher",
	});
	assert.deepEqual({ ...result }, { ready: true, reason: "ready" });
});

test("evaluateAppScreenReadiness: kiểm tra đầy đủ no-body, boot-status, skeleton, fatal views, spinner, landmarks và placeholders", () => {
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([], { noBody: true }),
		),
		{ ready: false, reason: "no-body" },
	);

	// Check 1: #boot-status
	const boot = createMockElement("div", {
		id: "boot-status",
		text: "Đang tải…",
	});
	assert.deepEqual(
		evaluateAppScreenReadiness("teacher", createMockDocument([boot])),
		{ ready: false, reason: "boot-status" },
	);

	// Check 2: workspace-loading-skeleton (visible vs ancestor opacity:0)
	const skeleton = createMockElement("div", {
		attrs: { "data-testid": "workspace-loading-skeleton" },
	});
	assert.deepEqual(
		evaluateAppScreenReadiness("teacher", createMockDocument([skeleton])),
		{ ready: false, reason: "workspace-loading-skeleton" },
	);
	const hiddenSkeletonWrap = createMockElement("div", {
		style: { opacity: "0" },
		children: [
			createMockElement("div", {
				attrs: { "data-testid": "workspace-loading-skeleton" },
			}),
		],
	});
	const teacherMain = createMockElement("main", {
		children: [createMockElement("h1", { text: "Tổng quan" })],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([hiddenSkeletonWrap, teacherMain]),
		),
		{ ready: true, reason: "ready" },
	);

	// Check 3: KernelLoadError ([role="alert"] h1 ngoài toaster khi không có <main>)
	const kernelAlert = createMockElement("div", {
		attrs: { role: "alert" },
		children: [
			createMockElement("h1", {
				text: "Không tải được dữ liệu lớp/học viên\nchi tiết",
			}),
		],
	});
	const fatalRes = evaluateAppScreenReadiness(
		"teacher",
		createMockDocument([kernelAlert]),
	);
	assert.equal(fatalRes.ready, false);
	assert.equal(fatalRes.reason, "fatal-alert");
	assert.match(fatalRes.fatal, /Không tải được dữ liệu/);

	// Toast [role="alert"] bên trong [data-sonner-toaster] hoặc alert bên trong <main> không chặn
	const toaster = createMockElement("section", {
		attrs: { "data-sonner-toaster": "true", "aria-label": "Notifications" },
		children: [
			createMockElement("div", {
				attrs: { role: "alert" },
				children: [createMockElement("h1", { text: "Thông báo" })],
			}),
		],
	});
	const dashboardMain = createMockElement("main", {
		children: [
			createMockElement("div", {
				attrs: { role: "alert" },
				children: [
					createMockElement("h1", { text: "Không tải được nhắc việc" }),
				],
			}),
		],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([toaster, dashboardMain]),
		),
		{ ready: true, reason: "ready" },
	);

	// Check 3: các màn lỗi chặn thực tế (kể cả nằm trong <main> hoặc không có <main>)
	const blockedView = createMockElement("div", {
		children: [createMockElement("h2", { text: "Đây là tài khoản học viên" })],
	});
	assert.equal(
		evaluateAppScreenReadiness("teacher", createMockDocument([blockedView]))
			.reason,
		"fatal-view",
	);
	const notFoundMain = createMockElement("main", {
		children: [
			createMockElement("h1", { text: "404" }),
			createMockElement("h2", { text: "Trang không tồn tại" }),
		],
	});
	assert.equal(
		evaluateAppScreenReadiness("student", createMockDocument([notFoundMain]))
			.reason,
		"fatal-view",
	);
	const studentNotLinked = createMockElement("main", {
		children: [
			createMockElement("h2", { text: "Tài khoản chưa được liên kết" }),
		],
	});
	assert.equal(
		evaluateAppScreenReadiness(
			"student",
			createMockDocument([studentNotLinked]),
		).reason,
		"fatal-view",
	);
	const payFailed = createMockElement("main", {
		children: [
			createMockElement("p", {
				text: "Link thanh toán không tồn tại hoặc đã bị thu hồi.",
			}),
		],
	});
	assert.equal(
		evaluateAppScreenReadiness(null, createMockDocument([payFailed])).reason,
		"fatal-view",
	);

	// Check 4: visible svg.animate-spin vs hidden ancestor opacity:0 / 1x1 .sr-only
	const visibleSpinner = createMockElement("svg", {
		className: "size-6 animate-spin",
	});
	assert.deepEqual(
		evaluateAppScreenReadiness("student", createMockDocument([visibleSpinner])),
		{ ready: false, reason: "spinner" },
	);
	const hiddenSpinner = createMockElement("div", {
		style: { opacity: "0" },
		children: [createMockElement("svg", { className: "animate-spin" })],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"student",
			createMockDocument([hiddenSpinner, teacherMain]),
		),
		{ ready: true, reason: "ready" },
	);

	// Check 5: missing-main, empty-main, và auth: null (bỏ qua Sonner toaster + <form hidden>)
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([createMockElement("div", { text: "no main" })]),
		),
		{ ready: false, reason: "missing-main" },
	);
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([createMockElement("main")]),
		),
		{ ready: false, reason: "empty-main" },
	);
	const loginAuthSection = createMockElement("section", {
		attrs: { "aria-label": "Đăng nhập tài khoản" },
		children: [
			createMockElement("form", { hidden: true }),
			createMockElement("h1", { text: "Chào mừng trở lại" }),
			createMockElement("form", {
				children: [createMockElement("button", { text: "Đăng nhập" })],
			}),
		],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			null,
			createMockDocument([toaster, loginAuthSection]),
		),
		{ ready: true, reason: "ready" },
	);
	const payLoading = createMockElement("main", {
		children: [createMockElement("p", { text: "Đang tải…" })],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(null, createMockDocument([payLoading])),
		{ ready: false, reason: "missing-public-content" },
	);
	const payReady = createMockElement("main", {
		children: [createMockElement("h1", { text: "Nguyễn Minh Anh" })],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(null, createMockDocument([payReady])),
		{ ready: true, reason: "ready" },
	);

	// Check 6: aria-busy trên contentRoot và descendant; leaf "Đang tải..." vs .sr-only / script / non-leaf
	const busyMain = createMockElement("main", {
		attrs: { "aria-busy": "true" },
		children: [createMockElement("h2", { text: "Việc cần làm hôm nay" })],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness("teacher", createMockDocument([busyMain])),
		{ ready: false, reason: "aria-busy" },
	);
	const busyChildMain = createMockElement("main", {
		children: [
			createMockElement("section", {
				attrs: { "aria-busy": "true" },
				children: [createMockElement("h2", { text: "Lịch hôm nay" })],
			}),
		],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness("student", createMockDocument([busyChildMain])),
		{ ready: false, reason: "aria-busy" },
	);
	const loadingLeafMain = createMockElement("main", {
		children: [
			createMockElement("h1", { text: "Hồ sơ" }),
			createMockElement("p", { text: "  Đang tải trạng thái liên kết… " }),
		],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"teacher",
			createMockDocument([loadingLeafMain]),
		),
		{ ready: false, reason: "loading-placeholder" },
	);
	const srOnlyAndNonLeafMain = createMockElement("main", {
		children: [
			createMockElement("span", {
				rect: { width: 1, height: 1 },
				text: "Đang tải lịch hôm nay",
			}),
			createMockElement("script", { text: "Đang tải config" }),
			createMockElement("div", {
				children: [
					createMockElement("span", { text: "Đang tải" }),
					createMockElement("span", { text: " xong 100%" }),
				],
			}),
		],
	});
	// Child leaf <span>Đang tải</span> vẫn là leaf hiển thị -> bị bắt đúng;
	// nếu text thuộc node không phải leaf hoặc sr-only 1x1 + script -> bỏ qua.
	const nonLeafOnlyMain = createMockElement("main", {
		children: [
			createMockElement("span", {
				rect: { width: 1, height: 1 },
				text: "Đang tải lịch hôm nay",
			}),
			createMockElement("script", { text: "Đang tải config" }),
			createMockElement("div", {
				text: "Đang tải ",
				children: [createMockElement("strong", { text: "Chi tiết" })],
			}),
		],
	});
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"student",
			createMockDocument([nonLeafOnlyMain]),
		),
		{ ready: true, reason: "ready" },
	);
	assert.deepEqual(
		evaluateAppScreenReadiness(
			"student",
			createMockDocument([srOnlyAndNonLeafMain]),
		),
		{ ready: false, reason: "loading-placeholder" },
	);
});

test("waitForAppScreenReady: validate tham số và không truyền timeout <= 0 vào Playwright", async () => {
	const okPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/teacher/students/s1",
		evaluate: async () => ({ ready: true, reason: "ready" }),
		waitForLoadState: async () => {},
	};
	for (const badAuth of [undefined, "", "admin"]) {
		await assert.rejects(
			() => waitForAppScreenReady(okPage, { auth: badAuth }),
			/auth không hợp lệ/,
		);
	}
	for (const badOpt of [
		{ auth: "teacher", timeoutMs: 0 },
		{ auth: "teacher", timeoutMs: -1 },
		{ auth: "teacher", timeoutMs: Number.NaN },
		{ auth: "teacher", settleTimeoutMs: -1 },
		{ auth: "teacher", settleTimeoutMs: Number.NaN },
		{ auth: "teacher", pollMs: 0 },
		{ auth: "teacher", origin: "http://localhost:8101/sub" },
	]) {
		await assert.rejects(() => waitForAppScreenReady(okPage, badOpt));
	}
});

test("waitForAppScreenReady: chờ waterfall mount xong trước settle, không lặp networkidle và chống timeout:0", async () => {
	const probes = [
		{ ready: false, reason: "boot-status" },
		{ ready: false, reason: "spinner" },
		{ ready: false, reason: "workspace-loading-skeleton" },
		{ ready: true, reason: "ready" }, // end of Phase 1
		{ ready: true, reason: "ready" }, // final re-check after Phase 2
	];
	let probeIdx = 0;
	let idleCalls = 0;
	let fontCalls = 0;
	let rafCalls = 0;
	const events = [];
	const page = {
		isClosed: () => false,
		url: () => "http://localhost:8101/teacher/students/s1",
		async evaluate(fn, arg) {
			const src = fn.toString();
			if (src.includes("fonts")) {
				fontCalls += 1;
				events.push("fonts");
				return;
			}
			if (src.includes("requestAnimationFrame")) {
				rafCalls += 1;
				events.push("raf");
				return;
			}
			assert.equal(arg, "teacher");
			const next = probes[Math.min(probeIdx, probes.length - 1)];
			probeIdx += 1;
			events.push(`probe:${next.reason}`);
			return next;
		},
		async waitForLoadState(state, opts) {
			idleCalls += 1;
			assert.equal(state, "networkidle");
			assert.ok(opts.timeout >= 50, "không bao giờ truyền timeout <= 0");
			events.push(`idle:${opts.timeout}`);
		},
	};
	await waitForAppScreenReady(page, {
		auth: "teacher",
		origin: "http://localhost:8101",
		timeoutMs: 5_000,
		settleTimeoutMs: 2_000,
		pollMs: 5,
	});
	assert.equal(probeIdx, 5);
	assert.equal(fontCalls, 1);
	assert.equal(idleCalls, 1);
	assert.equal(rafCalls, 1);
	assert.deepEqual(events.slice(0, 4), [
		"probe:boot-status",
		"probe:spinner",
		"probe:workspace-loading-skeleton",
		"probe:ready",
	]);
	assert.equal(events[4], "fonts");
	assert.ok(events[5].startsWith("idle:"));
	assert.equal(events[6], "raf");
	assert.equal(events[7], "probe:ready");

	// Khi re-check trên cùng document phát hiện spinner quay lại, quay về poll mà KHÔNG gọi lại networkidle
	let sameDocProbes = 0;
	let sameDocIdleCalls = 0;
	const flakySameDocPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/teacher/tuition/inv1",
		async evaluate(fn, arg) {
			const src = fn.toString();
			if (src.includes("fonts") || src.includes("requestAnimationFrame"))
				return;
			assert.equal(arg, "teacher");
			sameDocProbes += 1;
			if (sameDocProbes === 2) return { ready: false, reason: "spinner" };
			return { ready: true, reason: "ready" };
		},
		async waitForLoadState() {
			sameDocIdleCalls += 1;
			const err = new Error("Timeout 1000ms exceeded");
			err.name = "TimeoutError";
			throw err; // màn polling timeout networkidle -> best-effort
		},
	};
	await waitForAppScreenReady(flakySameDocPage, {
		auth: "teacher",
		timeoutMs: 5_000,
		settleTimeoutMs: 1_000,
		pollMs: 5,
	});
	assert.equal(
		sameDocIdleCalls,
		1,
		"không lặp lại networkidle trên cùng document",
	);
	assert.equal(sameDocProbes, 4);

	// Khi remaining <= headroom (idleBudget < 50), KHÔNG được gọi waitForLoadState("networkidle")
	let calledWhenTight = 0;
	let tightProbes = 0;
	const tightBudgetPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/pay/abc12345",
		async evaluate(fn, arg) {
			const src = fn.toString();
			if (src.includes("fonts") || src.includes("requestAnimationFrame"))
				return;
			assert.equal(arg, null);
			tightProbes += 1;
			if (tightProbes === 1) {
				await new Promise((r) => setTimeout(r, 920));
				return { ready: false, reason: "loading-placeholder" };
			}
			return { ready: true, reason: "ready" };
		},
		async waitForLoadState() {
			calledWhenTight += 1;
		},
	};
	await waitForAppScreenReady(tightBudgetPage, {
		auth: null,
		timeoutMs: 1_200,
		settleTimeoutMs: 400,
		pollMs: 5,
	});
	assert.equal(
		calledWhenTight,
		0,
		"không được gọi networkidle khi idleBudget < 50",
	);
});

test("waitForAppScreenReady: reset networkidle khi nav error ở Phase 2, fail-fast redirect/fatal/closed và redact 1 dòng", async () => {
	// Transient nav error ở Phase 1 và Phase 2 (reset networkIdleAttempted khi sang document mới)
	let step = 0;
	let navIdleCalls = 0;
	const navPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/student/",
		async evaluate(fn, arg) {
			const src = fn.toString();
			if (src.includes("fonts")) {
				if (step === 2) {
					step += 1;
					throw new Error(
						"Execution context was destroyed, most likely because of a navigation",
					);
				}
				return;
			}
			if (src.includes("requestAnimationFrame")) return;
			assert.equal(arg, "student");
			step += 1;
			if (step === 1) {
				throw new Error("Execution context was destroyed");
			}
			return { ready: true, reason: "ready" };
		},
		async waitForLoadState() {
			navIdleCalls += 1;
		},
	};
	await waitForAppScreenReady(navPage, {
		auth: "student",
		origin: "http://localhost:8101",
		timeoutMs: 2_000,
		settleTimeoutMs: 500,
		pollMs: 5,
	});
	assert.equal(
		navIdleCalls,
		1,
		"document mới sau nav error ở fonts phải được chạy networkidle",
	);

	// Phase 1 transient nav error sau khi Phase 2 recheck trả chưa ready cũng phải reset networkIdleAttempted
	let p1NavCalls = 0;
	let p1IdleCalls = 0;
	const p1NavResetPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/student/",
		async evaluate(fn, arg) {
			const src = fn.toString();
			if (src.includes("fonts") || src.includes("requestAnimationFrame"))
				return;
			assert.equal(arg, "student");
			p1NavCalls += 1;
			if (p1NavCalls === 2) return { ready: false, reason: "spinner" };
			if (p1NavCalls === 3) {
				throw new Error("Execution context was destroyed");
			}
			return { ready: true, reason: "ready" };
		},
		async waitForLoadState() {
			p1IdleCalls += 1;
		},
	};
	await waitForAppScreenReady(p1NavResetPage, {
		auth: "student",
		origin: "http://localhost:8101",
		timeoutMs: 2_000,
		settleTimeoutMs: 500,
		pollMs: 5,
	});
	assert.equal(
		p1IdleCalls,
		2,
		"transient nav error ở Phase 1 phải reset networkIdleAttempted cho document mới",
	);

	// Non-transient TypeError trong evaluate phải throw ngay, không nuốt đến timeout
	const typeErrPage = {
		isClosed: () => false,
		url: () => "http://localhost:8101/teacher/dashboard",
		async evaluate() {
			throw new TypeError("boom-evaluate");
		},
	};
	await assert.rejects(
		() =>
			waitForAppScreenReady(typeErrPage, { auth: "teacher", timeoutMs: 1_000 }),
		/boom-evaluate/,
	);

	// Fail-fast khi page đóng
	await assert.rejects(
		() =>
			waitForAppScreenReady(
				{
					isClosed: () => true,
					url: () => "http://localhost:8101/teacher/dashboard",
				},
				{ auth: "teacher" },
			),
		/page đã đóng/,
	);

	// Fail-fast khi cross-origin hoặc redirect khỏi portal, redact cả percent-encoded secret, 1 dòng
	for (const [badUrl, expectedSecret] of [
		[
			"http://localhost:8101/login?returnUrl=%2Fverify-email%3Ftoken%3DSECRET_ENC_123",
			"SECRET_ENC_123",
		],
		["http://localhost:8101/student/?token=SECRET_RAW_456", "SECRET_RAW_456"],
		["http://evil.local/teacher/dashboard?token=SECRET_EVIL", "SECRET_EVIL"],
	]) {
		let err;
		try {
			await waitForAppScreenReady(
				{ isClosed: () => false, url: () => badUrl },
				{ auth: "teacher", origin: "http://localhost:8101", timeoutMs: 500 },
			);
		} catch (e) {
			err = e;
		}
		assert.ok(err instanceof Error);
		assert.equal(err.message.includes("\n"), false, "lỗi phải là 1 dòng");
		assert.equal(err.message.includes(expectedSecret), false);
	}

	// auth: null chặn /teacher/dashboard và cho phép /pay/<token>
	await assert.rejects(
		() =>
			waitForAppScreenReady(
				{
					isClosed: () => false,
					url: () => "http://localhost:8101/teacher/dashboard",
				},
				{ auth: null, origin: "http://localhost:8101", timeoutMs: 500 },
			),
		/ngoài allowlist/,
	);

	// Fail-fast khi fatal alert chứa nhiều dòng + token
	let fatalErr;
	try {
		await waitForAppScreenReady(
			{
				isClosed: () => false,
				url: () => "http://localhost:8101/teacher/dashboard",
				evaluate: async () => ({
					ready: false,
					reason: "fatal-alert",
					fatal: "Lỗi\n?token=SECRET_FATAL_99",
				}),
			},
			{ auth: "teacher", timeoutMs: 500 },
		);
	} catch (e) {
		fatalErr = e;
	}
	assert.ok(fatalErr instanceof Error);
	assert.equal(fatalErr.message.includes("\n"), false);
	assert.equal(fatalErr.message.includes("SECRET_FATAL_99"), false);

	// Timeout phải 1 dòng, chứa auth + lastReason và che /pay/<token>
	let timeoutErr;
	try {
		await waitForAppScreenReady(
			{
				isClosed: () => false,
				url: () => "http://localhost:8101/pay/SECRET_PAY_TOK_88",
				evaluate: async () => ({
					ready: false,
					reason: "missing-public-content",
				}),
			},
			{ auth: null, timeoutMs: 40, pollMs: 10 },
		);
	} catch (e) {
		timeoutErr = e;
	}
	assert.ok(timeoutErr instanceof Error);
	assert.equal(timeoutErr.message.includes("\n"), false);
	assert.match(timeoutErr.message, /missing-public-content/);
	assert.match(timeoutErr.message, /\/pay\/\[redacted\]/);
	assert.equal(timeoutErr.message.includes("SECRET_PAY_TOK_88"), false);

	// Malformed page.url() ném lỗi 1 dòng đã redact thay vì TypeError thô
	await assert.rejects(
		() =>
			waitForAppScreenReady(
				{
					isClosed: () => false,
					url: () => "not-a-valid-url?token=SECRET_BAD",
				},
				{ auth: "teacher", timeoutMs: 200 },
			),
		/URL không hợp lệ/,
	);
});
