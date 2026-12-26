import { describe, expect, it } from "vitest";
import { copyClassId } from "./content-ownership";

const TEACHING = [{ id: "cls-b" }];
const own = (classId: string | null, shared = false) => ({ classId, shared });

describe("copyClassId", () => {
	it("keeps a copy private when its source belongs to no class", () => {
		expect(copyClassId(TEACHING, own(null), "cls-b")).toBeUndefined();
	});

	it("does not move content of a class the author left into another class", () => {
		expect(copyClassId(TEACHING, own("cls-a"), undefined)).toBeUndefined();
		expect(copyClassId(TEACHING, own("cls-a"), "cls-b")).toBeUndefined();
	});

	it("keeps the source class, and uses the only class for bank content", () => {
		expect(copyClassId(TEACHING, own("cls-b"), undefined)).toBe("cls-b");
		expect(copyClassId(TEACHING, undefined, undefined)).toBe("cls-b");
		expect(copyClassId(TEACHING, own("cls-a", true), undefined)).toBe("cls-b");
	});
});
