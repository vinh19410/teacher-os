import { getTableConfig } from "drizzle-orm/sqlite-core";
import { describe, expect, test } from "vitest";
import { inventoryOf } from "./inventory";
import {
	FOLLOWING_TABLES,
	MOVING_TABLES,
	referenceProbes,
} from "./row-selection";
import { ruleOf } from "./rules";
import { CLONES, HOME_RULES, SPLIT_LINKS } from "./split-rules";
import { parentTable } from "./split-sides";

const LINK_NAMES = Object.keys(SPLIT_LINKS);
const probes = referenceProbes().map(
	({ table, column }) => `${table}.${column}`,
);

describe("every table has a way back", () => {
	test("each moved or following table says where its new rows go", () => {
		expect(Object.keys(HOME_RULES).sort()).toEqual(
			[...MOVING_TABLES, ...FOLLOWING_TABLES].sort(),
		);
	});

	test("home rules follow columns that point to a known table", () => {
		for (const [table, rule] of Object.entries(HOME_RULES)) {
			for (const column of rule.type === "parent" ? rule.columns : []) {
				expect(HOME_RULES).toHaveProperty(parentTable(table, column));
			}
			if (rule.type === "creator") {
				expect(inventoryOf(table).columns).toEqual(
					expect.arrayContaining([rule.column, rule.createdAt]),
				);
			}
		}
	});

	test("every link that may be cut is a link the merge checks", () => {
		// Dòng này đi theo lớp khi tách, dù lúc gộp nó đi theo kỳ nghỉ.
		const followed = "organization_holiday_class.holiday_id";
		expect(LINK_NAMES.filter((name) => !probes.includes(name))).toEqual([
			followed,
		]);
	});

	test("every column that names a student has an answer for one who moved on", () => {
		// Bảng đi theo chính học viên thì hai đầu luôn cùng bên.
		const others = [...MOVING_TABLES, ...FOLLOWING_TABLES].filter((table) => {
			const rule = HOME_RULES[table];
			return !(rule?.type === "parent" && rule.columns.join() === "student_id");
		});
		const students = others.flatMap((table) =>
			Object.entries(ruleOf(table).references ?? {})
				.filter(([, { type }]) => type === "student")
				.map(([column]) => `${table}.${column}`),
		);
		expect(students.length).toBeGreaterThan(5);
		expect(students.filter((name) => SPLIT_LINKS[name] !== "student")).toEqual(
			[],
		);
	});

	test("a link that is dropped can be empty", () => {
		for (const [name, type] of Object.entries(SPLIT_LINKS)) {
			if (type !== "detach") continue;
			const [table = "", column = ""] = name.split(".");
			const found = getTableConfig(inventoryOf(table).table).columns.find(
				(candidate) => candidate.name === column,
			);
			expect([name, found?.notNull]).toEqual([name, false]);
		}
	});

	test("everything that is copied can be copied whole", () => {
		const copied = new Set(CLONES.map(({ table }) => table));
		for (const [name, type] of Object.entries(SPLIT_LINKS)) {
			const [table = "", column = ""] = name.split(".");
			if (type === "clone")
				expect(copied).toContain(parentTable(table, column));
		}
		for (const { table, inside, cleared = [] } of CLONES) {
			for (const column of Object.keys(ruleOf(table).references ?? {})) {
				const { type } = ruleOf(table).references?.[column] ?? {};
				const handled =
					column === inside ||
					cleared.includes(column) ||
					SPLIT_LINKS[`${table}.${column}`] === "clone" ||
					type === "external" ||
					type === "history";
				expect([`${table}.${column}`, handled]).toEqual([
					`${table}.${column}`,
					true,
				]);
			}
			// Dòng con của nội dung cũng phải được sao chép.
			for (const child of FOLLOWING_TABLES) {
				const { action } = ruleOf(child);
				const follows =
					action.type === "follow" &&
					inventoryOf(child).foreignKeys[action.via] === table;
				if (follows && table !== "organization_holiday") {
					expect(copied).toContain(child);
				}
			}
		}
	});
});
