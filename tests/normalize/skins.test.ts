import { describe, it, expect } from "vitest";
import { resolvePainting } from "../../src/normalize/skins.js";

describe("resolvePainting", () => {
  const available = new Set(["hu_2", "hu_2_rw", "aimudeng_5_rw", "solo"]);

  it("keeps a painting that exists", () => {
    expect(resolvePainting("hu_2", available)).toBe("hu_2");
    expect(resolvePainting("aimudeng_5", available)).toBe("aimudeng_5"); // only _rw exists
  });

  it("falls back from an ASMR companion row to the skin it duplicates", () => {
    expect(resolvePainting("hu_2_asmr", available)).toBe("hu_2");
    expect(resolvePainting("aimudeng_5_asmr", available)).toBe("aimudeng_5");
  });

  it("leaves an unknown painting alone when there is nothing to fall back to", () => {
    expect(resolvePainting("nope_asmr", available)).toBe("nope_asmr");
  });

  it("does nothing without a directory scan", () => {
    expect(resolvePainting("hu_2_asmr", undefined)).toBe("hu_2_asmr");
  });
});
