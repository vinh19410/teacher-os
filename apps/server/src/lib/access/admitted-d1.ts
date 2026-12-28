import * as schema from "@teacher-os/db/schema/index";
import { drizzle } from "drizzle-orm/d1";
import type { Db } from "../../app";
import { assertStillAdmitted } from "./write-admission";

const WRITES = /^\s*(insert|update|delete|replace)\b/i;
const CTE_WRITES = /^\s*with\b[\s\S]*\b(insert|update|delete|replace)\s/i;

const isWrite = (statement: string): boolean =>
	WRITES.test(statement) || CTE_WRITES.test(statement);

/**
 * Cơ sở dữ liệu xét lại quyền ngay trước mỗi câu lệnh ghi, dù nó đến từ route, dịch
 * vụ hay việc chạy nền của request. Đặt ở đây thì route mới không thể quên.
 */
export function admitWrites(database: D1Database): D1Database {
	const reader = drizzle(database, { schema }) as unknown as Db;
	const originals = new WeakMap<D1PreparedStatement, D1PreparedStatement>();

	const admitted = (statement: D1PreparedStatement): D1PreparedStatement => {
		const proxy = new Proxy(statement, {
			get(target, name) {
				if (name === "bind") {
					return (...values: unknown[]) => admitted(target.bind(...values));
				}
				const value: unknown = Reflect.get(target, name, target);
				if (typeof value !== "function") return value;
				return async (...args: unknown[]) => {
					await assertStillAdmitted(reader);
					return Reflect.apply(value, target, args);
				};
			},
		});
		originals.set(proxy, statement);
		return proxy;
	};

	return new Proxy(database, {
		get(target, name) {
			if (name === "prepare") {
				return (query: string) => {
					const statement = target.prepare(query);
					return isWrite(query) ? admitted(statement) : statement;
				};
			}
			if (name === "batch") {
				return async (statements: D1PreparedStatement[]) => {
					if (statements.some((statement) => originals.has(statement))) {
						await assertStillAdmitted(reader);
					}
					return target.batch(
						statements.map(
							(statement) => originals.get(statement) ?? statement,
						),
					);
				};
			}
			const value: unknown = Reflect.get(target, name, target);
			return typeof value === "function" ? value.bind(target) : value;
		},
	});
}
