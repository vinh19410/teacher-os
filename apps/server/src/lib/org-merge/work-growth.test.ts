import type { OrgMergeDifference } from "@teacher-os/api/org-merge-contracts";
import { expect, test, vi } from "vitest";
import type { StatementRun } from "../d1-test-client";
import { finishStep, startMerge, startUndo } from "./merge-control";
import { planOrgMerge, SETTLE_MS } from "./merge-run";
import {
	createMergeHarness,
	environmentAt,
	succeeded,
} from "./merge-test-fixtures";
import { releaseStep, resumeStep } from "./release";
import { checkRollback } from "./rollback-run";
import {
	changeWatchedCells,
	seedForGrowth,
	workAtCenter,
	writeLateAtCenter,
	writeLateAtSource,
} from "./work-growth-fixtures";

/**
 * Mọi câu lệnh của cả quá trình phải làm lượng việc tỉ lệ với số dòng. Kế hoạch truy
 * vấn không đủ để biết điều đó: đi hết một tập trong bộ nhớ cho từng dòng không hiện
 * ra là quét bảng. Vì vậy test này chạy trọn quá trình ở hai cỡ và đo từng câu.
 *
 * SQLite trong Node không cho đếm bước, nên thước đo là thời gian CPU của riêng luồng
 * chạy câu lệnh. Máy bận chỉ làm phép đo lớn lên, và mỗi câu lấy lần nhỏ nhất.
 */
vi.setConfig({ testTimeout: 1_800_000 });

const SMALL = 50;
const TIMES = 4;
/** Tuyến tính thì gấp 4, bình phương thì gấp 16. */
const MAX_GROWTH = 8;
/** Đồng hồ CPU của luồng nhảy từng mili giây, nên phép đo nhỏ có thể thiếu một nấc. */
const CLOCK_TICK_MICROS = 1_000;
/** Câu lệnh nhanh hơn mức này ở cỡ lớn thì sai số đo lớn hơn chính nó. */
const FLOOR_MICROS = 20_000;
const ATTEMPTS = 3;
/**
 * Vượt một trong hai mức này ở bất kỳ cỡ nào là hỏng, không cần đo tiếp; cả hai gấp
 * khoảng mười lần mức thường thấy. Một câu đang chạy thì không ngắt được, nhưng cỡ nhỏ
 * chạy trước, nên câu qua được ở đó chỉ còn chậm hơn vài chục lần ở cỡ lớn.
 */
const STATEMENT_LIMIT_MICROS = 2_000_000;
const TOTAL_LIMIT_MICROS = 240_000_000;
/** Không để phép đo lúc mở khóa bị cắt ngang vì máy đang bận. */
const MEASURE_ALL_MS = 600_000;

interface Measured extends StatementRun {
	step: string;
}

/** Chạy trọn việc gộp rồi hoàn tác, có dữ liệu mới ở mỗi lần chờ. */
async function measure(size: number, withPairs: boolean): Promise<Measured[]> {
	const h = await createMergeHarness();
	const scope = await seedForGrowth(h, size, withPairs ? size / 2 : 0);
	const measured: Measured[] = [];
	let spent = 0;
	const step = async <T extends { ok: boolean }>(
		name: string,
		run: () => Promise<T>,
	) => {
		let tooSlow: string | undefined;
		h.client.observe((statement) => {
			measured.push({ step: name, ...statement });
			spent += statement.cpuMicros;
			if (
				statement.cpuMicros <= STATEMENT_LIMIT_MICROS &&
				spent <= TOTAL_LIMIT_MICROS
			) {
				return;
			}
			const slowest = measured.reduce((a, b) =>
				b.cpuMicros > a.cpuMicros ? b : a,
			);
			tooSlow ??= `stopped in ${name} at ${size} rows after ${milliseconds(spent)} ms, slowest: ${milliseconds(slowest.cpuMicros)} ms: ${oneLine(slowest.sql).slice(0, 400)}`;
			// Dừng ngay: các câu còn lại, và các lần đo lại, có thể mất hàng giờ.
			throw new Error(tooSlow);
		});
		try {
			const result = await run();
			// Bước đang chạy có thể đã bắt lỗi, như lúc đếm phần còn lại khi mở khóa.
			if (tooSlow) throw new Error(tooSlow);
			return succeeded(result);
		} catch (error) {
			throw tooSlow ? new Error(tooSlow) : error;
		} finally {
			h.client.observe(undefined);
		}
	};
	const at = () => new Date(h.clock.now);
	const by = { adminUserId: "center-owner" };
	const environment = () => ({
		...environmentAt(h),
		maxTakeBackLoad: Number.MAX_SAFE_INTEGER,
	});
	const { batchId } = await step("dry-run", () =>
		planOrgMerge(h.db, { scope, ...by }, environment()),
	);
	await step("apply", () =>
		startMerge(h.db, { batchId, ...by }, environment()),
	);
	await writeLateAtSource(h, size, scope.studentPairs.length);
	const reason = "đo khối lượng công việc";
	const release = async (name: string) => {
		h.clock.now += SETTLE_MS;
		await step(`${name}-release`, () =>
			releaseStep(h.db, { batchId, reason, ...by }, at(), MEASURE_ALL_MS),
		);
		await step(`${name}-resume`, () =>
			resumeStep(h.db, { batchId, ...by }, at),
		);
		h.clock.now += SETTLE_MS;
	};
	const refused = (
		name: string,
		detail: (difference: OrgMergeDifference) => unknown,
		expected: [string, unknown][],
	) =>
		step(name, async () => {
			const result = await finishStep(h.db, batchId, at());
			const named =
				"verification" in result
					? result.verification.differences.map((one) => [
							one.check,
							detail(one),
						])
					: [];
			expect(named).toEqual(expected);
			return { ok: true };
		});
	await release("merge");
	// Một lần đối chiếu thấy lệch ở nhiều dòng, và nêu vài dòng làm ví dụ.
	await changeWatchedCells(h, "off", size);
	await refused("finish-refused", ({ examples }) => examples?.length, [
		["students:active", 5],
		["surveys:enabled-rules", 5],
		["packages:changed", 5],
		["packages:price", undefined],
	]);
	await changeWatchedCells(h, "on", size);
	await step("finish", () => finishStep(h.db, batchId, at()));
	await workAtCenter(h, size);
	const { checkId, report } = await step("undo-check", () =>
		checkRollback(h.db, batchId, at()),
	);
	if (!checkId) throw new Error(JSON.stringify(report));
	await step("undo", () => startUndo(h.db, { batchId, checkId, ...by }, at()));
	await writeLateAtCenter(h, size);
	h.clock.now += SETTLE_MS;
	// Lần đối chiếu trước khi mở khóa nhớ các dòng lệch, lần sau so lại với chúng.
	await changeWatchedCells(h, "off", size / 2);
	const rowsNow = ({ rows, refusedBefore }: OrgMergeDifference) =>
		refusedBefore === undefined ? "new" : refusedBefore === rows;
	const older = (detail: unknown): [string, unknown][] => [
		["students:active", detail],
		["surveys:enabled-rules", detail],
		["packages:changed", detail],
		["packages:price", "new"],
	];
	await refused("undo-finish-refused", rowsNow, older("new"));
	await release("undo");
	await refused("undo-finish-refused-again", rowsNow, older(true));
	await changeWatchedCells(h, "on", size / 2);
	await step("undo-finish", () => finishStep(h.db, batchId, at()));
	h.close();
	return measured;
}

/** Từng câu theo đúng thứ tự chạy; số câu không được phụ thuộc số dòng. */
interface Growth {
	step: string;
	sql: string;
	small: number;
	large: number;
}

const growsTooFast = ({ small, large }: Growth): boolean =>
	large > FLOOR_MICROS && large > MAX_GROWTH * (small + CLOCK_TICK_MICROS);

/** Đo lại tới khi không còn câu nào đáng ngờ, mỗi câu giữ lần nhanh nhất. */
async function growthOf(
	withPairs: boolean,
	firstSmall: Measured[],
): Promise<Growth[]> {
	let found: Growth[] = [];
	for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
		const small = attempt === 0 ? firstSmall : await measure(SMALL, withPairs);
		const large = await measure(SMALL * TIMES, withPairs);
		expect(large.map(({ step }) => step)).toEqual(
			small.map(({ step }) => step),
		);
		found = large.map(({ step, sql, cpuMicros }, i) => ({
			step,
			sql,
			small: Math.min(
				small[i]?.cpuMicros ?? 0,
				found[i]?.small ?? Number.POSITIVE_INFINITY,
			),
			large: Math.min(cpuMicros, found[i]?.large ?? Number.POSITIVE_INFINITY),
		}));
		if (!found.some(growsTooFast)) break;
	}
	return found;
}

const milliseconds = (micros: number) => (micros / 1000).toFixed(1);
const oneLine = (sql: string): string => sql.replace(/\s+/g, " ");

/** Câu ghi, gọi tên theo bảng và cột mà nó ghi; `undefined` cho câu chỉ đọc. */
function writeName(sql: string): string | undefined {
	const text = oneLine(sql);
	if (/^insert into "org_merge_ledger"/.test(text)) {
		// Câu canh điều kiện chỉ ghi được khi phải làm hỏng cả lô.
		if (/SELECT \?, 'guard'/.test(text)) return undefined;
		const entry =
			/SELECT \?, '(\w+)', .*?, '([^']*)', '(?:update|insert)'/.exec(text);
		return `note ${entry?.[1]}.${entry?.[2]}`;
	}
	const write =
		/^(insert into|update|delete from) "(\w+)"(?: set "(\w+)")?/.exec(text);
	return write?.slice(1).filter(Boolean).join(" ");
}

/** Câu ghi không thể có dòng nào trong dữ liệu của test này, và vì sao. */
const NEVER_WRITES: Readonly<Record<string, string>> = {
	"insert into credit_wallet": "trung tâm đã có ví trước khi xem trước",
};

test.each([true, false])(
	"every statement does work in proportion to the rows (student pairs: %s)",
	async (withPairs) => {
		const small = await measure(SMALL, withPairs);
		if (withPairs) {
			// Câu không có dòng nào để ghi thì phép đo của nó không nói lên điều gì.
			const written = new Map<string, number>();
			for (const { sql, changes } of small) {
				const name = writeName(sql);
				if (name) written.set(name, (written.get(name) ?? 0) + changes);
			}
			const idle = [...written].flatMap(([name, rows]) =>
				rows === 0 ? [name] : [],
			);
			expect(idle, "not exercised").toEqual(Object.keys(NEVER_WRITES));
		}
		expect(
			(await growthOf(withPairs, small))
				.filter(growsTooFast)
				.map(
					(each) =>
						`${each.step}: ${milliseconds(each.small)} -> ${milliseconds(each.large)} ms: ${oneLine(each.sql).slice(0, 400)}`,
				),
		).toEqual([]);
	},
);
