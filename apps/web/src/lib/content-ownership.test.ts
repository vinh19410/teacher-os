import { describe, expect, it } from "vitest";
import { copyClassId, mergedClassId } from "./content-ownership";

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

describe("mergedClassId", () => {
	const BOTH = [{ id: "cls-a" }, { id: "cls-b" }];
	const source = (classId: string | null, shared = false) => ({
		ownership: {
			...own(classId, shared),
			ownerName: null,
			isMine: true,
			canEdit: true,
		},
	});

	it("keeps the class that every private source belongs to, whatever page is open", () => {
		const sources = [source("cls-a"), source("cls-a"), {}];
		expect(mergedClassId(BOTH, sources, undefined)).toBe("cls-a");
		expect(mergedClassId(BOTH, sources, "cls-b")).toBe("cls-a");
	});

	it("does not show one class the private content of another", () => {
		const sources = [source("cls-a"), source("cls-b")];
		expect(mergedClassId(BOTH, sources, undefined)).toBeUndefined();
		expect(mergedClassId(BOTH, sources, "cls-a")).toBeUndefined();
	});

	it("stays with its author when a private source has no class or a class they left", () => {
		expect(mergedClassId(BOTH, [source(null), {}], "cls-a")).toBeUndefined();
		expect(mergedClassId(BOTH, [source("cls-x"), {}], "cls-a")).toBeUndefined();
	});

	it("follows the open class when every source is shared", () => {
		expect(mergedClassId(BOTH, [source("cls-x", true), {}], "cls-b")).toBe(
			"cls-b",
		);
	});
});
