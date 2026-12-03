import { describe, expect, it } from "vitest";
import { booksMovements, roleResolver, analyzeGstAdj } from "../src/gst-adj.js";
import { displayDate } from "../src/format.js";
import type { VoucherEntry, VoucherRow } from "../src/downstream.js";
import type { Head, ThreeBSummary } from "../src/gst-adj-3b.js";
import type { Itc2bEntry } from "../src/gst-adj-2b.js";
import { parseThreeB } from "../src/gst-adj-3b.js";
import { loadGstAdjConfig } from "../src/gst-adj-config.js";
import { make3bWorkbook } from "./helpers/gst-adj-3b.js";

function applyLegs(
  movements: Map<string, Map<string, number>>,
  entries: Array<{ month: string; legs: Array<{ dr: string; cr: string; amount: number }> }>,
): Map<string, Map<string, number>> {
  const result = new Map<string, Map<string, number>>();
  for (const [month, roleMap] of movements) {
    result.set(month, new Map(roleMap));
  }
  for (const entry of entries) {
    const mv = result.get(entry.month);
    if (!mv) continue;
    for (const leg of entry.legs) {
      mv.set(leg.dr, (mv.get(leg.dr) ?? 0) + leg.amount);
      mv.set(leg.cr, (mv.get(leg.cr) ?? 0) - leg.amount);
    }
  }
  return result;
}

const cfg = loadGstAdjConfig(undefined, () => {});

function makeAdjThreeB(overrides: Partial<ThreeBSummary>): ThreeBSummary {
  return {
    companyName: "Test Constructions",
    gstin: "33AAAAA0000A0Z0",
    state: "Tamil Nadu",
    months: ["2025-05"],
    outwardTaxable: {},
    outwardTax: {},
    rcmTax: {},
    itcRcm: {},
    itcOther: {},
    itcReversed: {},
    netItc: {},
    itcReclaimed: {},
    ...overrides,
  };
}

const emptyHead: Head = { igst: 0, cgst: 0, sgst: 0, cess: 0 };

function vr(date: string, entries: Array<[string, number]>, extra: Partial<VoucherRow> = {}): VoucherRow {
  return {
    date,
    voucherType: "Journal",
    voucherNumber: "1",
    partyLedgerName: "",
    cancelled: false,
    entries: entries.map(([ledger, amount]): VoucherEntry => ({ ledger, amount })),
    ...extra,
  };
}

function makeHead(h: Partial<Head>): Head {
  return { ...emptyHead, ...h };
}

function makeEntry(key: string, tax: Partial<Head>): Itc2bEntry {
  return {
    key,
    docNo: null,
    vchNo: null,
    date: "20250501",
    party: "P",
    gstin: "",
    tax: makeHead(tax) as Head,
  };
}

describe("booksMovements", () => {
  const vouchers = [
    vr("20250501", [["Input CGST A/c", -100], ["Sales", 100]]),
    vr("20250531", [["Output CGST A/c", -400], ["Sales", 400]]),
    vr("20250601" as unknown as string, [["Input CGST A/c", -50], ["P", 50]]),
  ];
  const mv = booksMovements(vouchers, roleResolver(cfg));
  it("maps month → ledger → net signed amount", () => {
    expect(mv.get("2025-05")!.get("Input CGST A/c")).toBe(-100);
    expect(mv.get("2025-05")!.get("Output CGST A/c")).toBe(-400);
    expect(mv.get("2025-06")!.get("Input CGST A/c")).toBe(-50);
  });
});

describe("analyzeGstAdj", () => {
  const threeB = parseThreeB(make3bWorkbook({
    rows: [
      { label: "Tax on outward supply", values: Array(12).fill(0) },
      { label: "IGST on outward supply", values: Array(12).fill(0) },
      { label: "CGST on outward supply", values: [0, 400, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { label: "SGST on outward supply", values: [0, 400, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { label: "Cess on outward supply", values: Array(12).fill(0) },
      { label: "All other ITC", values: Array(12).fill(0) },
      { label: "IGST all other ITC", values: Array(12).fill(0) },
      { label: "CGST all other ITC", values: [0, 100, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0] },
      { label: "SGST all other ITC", values: Array(12).fill(0) },
      { label: "Cess all other ITC", values: Array(12).fill(0) },
      { label: "ITC reversed) as per rules 38", values: Array(12).fill(0) },
      { label: "IGST", values: Array(12).fill(0) },
      { label: "CGST", values: Array(12).fill(0) },
      { label: "SGST", values: Array(12).fill(0) },
      { label: "Cess", values: Array(12).fill(0) },
      { label: "ITC reversed) (2) others", values: Array(12).fill(0) },
      { label: "IGST", values: Array(12).fill(0) },
      { label: "CGST", values: Array(12).fill(0) },
      { label: "SGST", values: Array(12).fill(0) },
      { label: "Cess", values: Array(12).fill(0) },
      { label: "Net ITC available (a-b)", values: Array(12).fill(0) },
      { label: "IGST net ITC", values: Array(12).fill(0) },
      { label: "CGST net ITC", values: Array(12).fill(0) },
      { label: "SGST net ITC", values: Array(12).fill(0) },
      { label: "Cess net ITC", values: Array(12).fill(0) },
    ],
  }));

  it("books kinds 1 and 2 from the 3B", () => {
    const movements = new Map<string, Map<string, number>>();
    const mayMv = new Map<string, number>();
    mayMv.set("Output CGST A/c", -400);
    mayMv.set("Output SGST A/c", -400);
    mayMv.set("Input CGST A/c", 100);
    movements.set("2025-05", mayMv);

    const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

    const entries = result.entries;
    expect(entries).toHaveLength(2);

    const kind1 = entries.find((e) => e.kind === 1);
    expect(kind1).toBeDefined();
    expect(kind1!.month).toBe("2025-05");
    expect(kind1!.date).toBe("20250531");
    expect(kind1!.narration).toBe("being output gst for the month May 2025");
    expect(kind1!.legs).toHaveLength(2);
    expect(kind1!.legs[0]).toEqual({ dr: "Output CGST A/c", cr: "CGST Payable A/c", amount: 400 });
    expect(kind1!.legs[1]).toEqual({ dr: "Output SGST A/c", cr: "SGST Payable A/c", amount: 400 });

    const kind2 = entries.find((e) => e.kind === 2);
    expect(kind2).toBeDefined();
    expect(kind2!.month).toBe("2025-05");
    expect(kind2!.date).toBe("20250531");
    expect(kind2!.narration).toBe("being input gst for the month May 2025");
    expect(kind2!.legs).toHaveLength(1);
    expect(kind2!.legs[0]).toEqual({ dr: "CGST Payable A/c", cr: "Input CGST A/c", amount: 100 });
  });

  it("reports mismatch and review findings when books differ from 3B", () => {
    const movements = new Map<string, Map<string, number>>();
const mayMv = new Map<string, number>();
      mayMv.set("Output CGST A/c", 350);
      mayMv.set("Output SGST A/c", -400);
      mayMv.set("Input CGST A/c", 100);
    movements.set("2025-05", mayMv);

    const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

    const findings = result.findings;
    const cgstWarnings = findings.filter((f) => f.id === "gadj_3b_ledger_mismatch" && f.severity === "warning");
    const cgstReviews = findings.filter((f) => f.id === "gadj_3b_ledger_mismatch" && f.severity === "review");

    expect(cgstWarnings.length).toBeGreaterThanOrEqual(1);
    expect(cgstReviews.length).toBeGreaterThanOrEqual(1);
  });

  describe("kind 3 — reverse-charge journal", () => {
    it("books Dr Input / Cr Output for the RCM ITC, modelled on the hand-posted voucher", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, cgst: 200 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 200 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

      const kind3 = result.entries.find((e) => e.kind === 3);
      expect(kind3).toBeDefined();
      expect(kind3!.month).toBe("2025-05");
      expect(kind3!.date).toBe("20250531");
      expect(kind3!.narration).toBe("being reverse charge itc for the month May 2025");
      expect(kind3!.legs).toEqual([{ dr: "Input CGST A/c", cr: "Output CGST A/c", amount: 200 }]);

      const tieout = result.tieout.filter((t) => t.kind === 3);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({
        month: "2025-05", kind: 3, head: "cgst", entry: 200, threeB: 200,
        note: "reverse charge ITC booked: Dr Input / Cr Output, matched by the RCM portion of the kind 2 claim",
      });
      expect(result.findings.filter((f) => f.id === "gadj_3b_ledger_mismatch")).toHaveLength(0);
    });

    it("books one leg per head that carries RCM ITC", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, igst: 7979.4, cgst: 1620, sgst: 1620 } },
        rcmTax: { "2025-05": { ...emptyHead, igst: 7979.4, cgst: 1620, sgst: 1620 } },
      });
      const result = analyzeGstAdj({
        threeB, movements: new Map(), config: cfg, knownLedgers: new Set(),
      });

      const kind3 = result.entries.filter((e) => e.kind === 3);
      expect(kind3).toHaveLength(1);
      expect(kind3[0].legs).toEqual([
        { dr: "Input IGST A/c", cr: "Output IGST A/c", amount: 7979.4 },
        { dr: "Input CGST A/c", cr: "Output CGST A/c", amount: 1620 },
        { dr: "Input SGST A/c", cr: "Output SGST A/c", amount: 1620 },
      ]);
      expect(result.tieout.filter((t) => t.kind === 3)).toHaveLength(3);
    });

    it("books nothing when there is no RCM ITC in the 3B", () => {
      const result = analyzeGstAdj({
        threeB: makeAdjThreeB({}), movements: new Map(), config: cfg, knownLedgers: new Set(),
      });
      expect(result.entries.find((e) => e.kind === 3)).toBeUndefined();
      expect(result.tieout.filter((t) => t.kind === 3)).toHaveLength(0);
    });

    it("reports review finding when RCM ITC exceeds the RCM liability", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, cgst: 200 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 100 } },
      });
      const result = analyzeGstAdj({
        threeB, movements: new Map(), config: cfg, knownLedgers: new Set(),
      });

      expect(result.entries.find((e) => e.kind === 3)).toBeDefined();
      const findings = result.findings.filter(
        (f) => f.id === "gadj_3b_ledger_mismatch" && f.severity === "review",
      );
      expect(findings).toHaveLength(1);
      expect(findings[0].detail).toBe("RCM ITC without matching RCM liability for cgst");
    });
  });

  describe("kind 4 — 4(B)(1) reversal", () => {
    it("produces kind-4 entry with reversal narration and tieout", () => {
      const threeB = makeAdjThreeB({
        itcReversed: { "2025-05": { ...emptyHead, cgst: 50 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

      const entries = result.entries;
      const kind4 = entries.find((e) => e.kind === 4);
      expect(kind4).toBeDefined();
      expect(kind4!.month).toBe("2025-05");
      expect(kind4!.date).toBe("20250531");
      expect(kind4!.narration).toBe("being itc reversal 4(b)(1) for the month May 2025");
      expect(kind4!.legs).toHaveLength(1);
      expect(kind4!.legs[0]).toEqual({ dr: "Input CGST To Be Reversed A/c", cr: "Input CGST A/c", amount: 50 });

      const tieout = result.tieout.filter((t) => t.kind === 4);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({ month: "2025-05", kind: 4, head: "cgst", entry: 0, threeB: 50, note: "reversal already inside 4C (kind 2); ledger reclassification only" });
    });
  });

  describe("kind 1 — output tax carries the RCM liability", () => {
    it("moves outward tax plus RCM tax payable to the payable ledger", () => {
      const threeB = makeAdjThreeB({
        outwardTax: { "2025-05": { ...emptyHead, cgst: 400, sgst: 400 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 1620, sgst: 1620 } },
        itcRcm: { "2025-05": { ...emptyHead, cgst: 1620, sgst: 1620 } },
      });
      // Books hold the sales output only; the RCM credit arrives with kind 3.
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Output CGST A/c", -400);
      mayMv.set("Output SGST A/c", -400);
      movements.set("2025-05", mayMv);

      const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

      const kind1 = result.entries.find((e) => e.kind === 1);
      expect(kind1).toBeDefined();
      expect(kind1!.legs).toEqual([
        { dr: "Output CGST A/c", cr: "CGST Payable A/c", amount: 400 + 1620 },
        { dr: "Output SGST A/c", cr: "SGST Payable A/c", amount: 400 + 1620 },
      ]);
      expect(result.entries.find((e) => e.kind === 3)).toBeDefined();
      // The kind-3 RCM credit is what ties the books back to the RCM-inclusive
      // figure, so the 1,620 difference never becomes a mismatch finding.
      expect(result.findings.filter((f) => f.id === "gadj_3b_ledger_mismatch")).toHaveLength(0);
    });

    it("still warns when the books output does not reach the RCM-inclusive figure", () => {
      const threeB = makeAdjThreeB({
        outwardTax: { "2025-05": { ...emptyHead, cgst: 400 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 1620 } },
        itcRcm: { "2025-05": { ...emptyHead, cgst: 1620 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Output CGST A/c", -100);
      movements.set("2025-05", mayMv);

      const result = analyzeGstAdj({ threeB, movements, config: cfg, knownLedgers: new Set() });

      const mismatch = result.findings.filter(
        (f) => f.id === "gadj_3b_ledger_mismatch" && f.severity === "warning",
      );
      expect(mismatch).toHaveLength(1);
      expect(mismatch[0].detail).toBe("Output CGST A/c: books 1720 vs 3B 2020");
    });
  });

  describe("RCM matched against the kind 2 claim", () => {
    it("adds the booked RCM to the residual so the claim stops exceeding the books", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, cgst: 200 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 200 } },
        netItc: { "2025-05": { ...emptyHead, cgst: 300 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 100);
      movements.set("2025-05", mayMv);
      const listDiffs = { "2025-05": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      expect(result.entries.find((e) => e.kind === 8)).toBeUndefined();
      expect(result.findings.filter((f) => f.id === "gadj_claim_exceeds_books")).toHaveLength(0);
      expect(result.residual).toHaveLength(0);

      // books + kind 3 (RCM debit) + kind 2 (claim credit) net to zero on Input
      const adjusted = applyLegs(movements, result.entries.filter((e) => e.kind <= 3));
      expect(adjusted.get("2025-05")!.get("Input CGST A/c")).toBe(0);
    });

    it("still reports a shortfall the RCM does not explain", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, cgst: 200 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 200 } },
        netItc: { "2025-05": { ...emptyHead, cgst: 500 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 100);
      movements.set("2025-05", mayMv);
      const listDiffs = { "2025-05": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const over = result.findings.find((f) => f.id === "gadj_claim_exceeds_books");
      expect(over).toBeDefined();
      expect(over!.detail).toContain(displayDate("20250531"));
    });

    it("does not count the RCM when kind 3 itself is excluded", () => {
      const threeB = makeAdjThreeB({
        itcRcm: { "2025-05": { ...emptyHead, cgst: 200 } },
        rcmTax: { "2025-05": { ...emptyHead, cgst: 200 } },
        netItc: { "2025-05": { ...emptyHead, cgst: 300 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 100);
      movements.set("2025-05", mayMv);
      const listDiffs = { "2025-05": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({
        threeB, movements, config: cfg, listDiffs, excludeKinds: [3],
      });

      expect(result.entries.find((e) => e.kind === 3)).toBeUndefined();
      // 100 books - 300 claimed = -200: without the booked RCM the claim exceeds
      const over = result.findings.find((f) => f.id === "gadj_claim_exceeds_books");
      expect(over).toBeDefined();
    });
  });

  describe("run-level exclusions", () => {
    const exclThreeB = () => makeAdjThreeB({
      months: ["2025-04", "2025-05"],
      outwardTax: {
        "2025-04": { ...emptyHead, cgst: 400 },
        "2025-05": { ...emptyHead, cgst: 400 },
      },
      itcReversed: {
        "2025-04": { ...emptyHead, cgst: 50 },
        "2025-05": { ...emptyHead, cgst: 50 },
      },
      netItc: {
        "2025-04": { ...emptyHead, cgst: 100 },
        "2025-05": { ...emptyHead, cgst: 100 },
      },
    });

    it("emits no entries and reports no findings for an excluded month", () => {
      const movements = new Map<string, Map<string, number>>();
      const aprMv = new Map<string, number>();
      aprMv.set("Output CGST A/c", -400);
      aprMv.set("Input CGST A/c", 50);
      movements.set("2025-04", aprMv);
      const mayMv = new Map<string, number>();
      mayMv.set("Output CGST A/c", -400);
      mayMv.set("Input CGST A/c", 50);
      movements.set("2025-05", mayMv);

      const result = analyzeGstAdj({
        threeB: exclThreeB(), movements, config: cfg,
        listDiffs: {
          "2025-04": { newly: [], dropped: [] },
          "2025-05": { newly: [], dropped: [] },
        },
        excludeMonths: ["2025-04"],
      });

      expect(result.entries.filter((e) => e.month === "2025-04")).toHaveLength(0);
      expect(result.entries.filter((e) => e.month === "2025-05").length).toBeGreaterThan(0);
      expect(result.tieout.filter((t) => t.month === "2025-04")).toHaveLength(0);
      expect(result.findings.some((f) => f.detail.includes("30-Apr-2025"))).toBe(false);
      expect(result.findings.some((f) => f.detail.includes("31-May-2025"))).toBe(true);
      expect(result.exclusions.months).toEqual(["2025-04"]);
      expect(result.exclusions.kinds).toEqual([]);
    });

    it("emits no entry of an excluded kind but keeps the tie-out marked", () => {
      const result = analyzeGstAdj({
        threeB: exclThreeB(), movements: new Map(), config: cfg,
        excludeKinds: [4],
      });

      expect(result.entries.find((e) => e.kind === 4)).toBeUndefined();
      expect(result.entries.find((e) => e.kind === 1)).toBeDefined();
      const tie = result.tieout.filter((t) => t.kind === 4);
      expect(tie).toHaveLength(2);
      expect(tie[0].note).toBe(
        "reversal already inside 4C (kind 2); ledger reclassification only; excluded from this run",
      );
      expect(result.exclusions.kinds).toEqual([4]);
    });

    it("keeps the reversal entry when no exclusion is asked for", () => {
      const result = analyzeGstAdj({
        threeB: exclThreeB(), movements: new Map(), config: cfg,
      });
      expect(result.entries.filter((e) => e.kind === 4)).toHaveLength(2);
      expect(result.exclusions).toEqual({ months: [], kinds: [] });
    });

    it("refuses a month that is not YYYY-MM", () => {
      expect(() => analyzeGstAdj({
        threeB: exclThreeB(), movements: new Map(), config: cfg,
        excludeMonths: ["April"],
      })).toThrow(/YYYY-MM/);
    });

    it("refuses a kind outside the eight entry kinds", () => {
      expect(() => analyzeGstAdj({
        threeB: exclThreeB(), movements: new Map(), config: cfg,
        excludeKinds: [9],
      })).toThrow(/1\.\.8/);
      expect(() => analyzeGstAdj({
        threeB: exclThreeB(), movements: new Map(), config: cfg,
        excludeKinds: [1.5],
      })).toThrow(/1\.\.8/);
    });
  });

  describe("residual against a 4(B)(1) reversal left out of the run", () => {
    const revThreeB = () => makeAdjThreeB({
      netItc: { "2025-05": { ...emptyHead, cgst: 100 } },
      itcReversed: { "2025-05": { ...emptyHead, cgst: 50 } },
    });
    // Books hold exactly the 4C claim, so with no reversal subtracted the
    // residual is zero.
    const revMovements = () => {
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 100);
      movements.set("2025-05", mayMv);
      return movements;
    };
    const listDiffs = { "2025-05": { newly: [], dropped: [] } };

    it("does not subtract the reversal when kind 4 is excluded", () => {
      const result = analyzeGstAdj({
        threeB: revThreeB(), movements: revMovements(), config: cfg, listDiffs,
        excludeKinds: [4],
      });

      expect(result.entries.find((e) => e.kind === 4)).toBeUndefined();
      expect(result.tieout.filter((t) => t.kind === 4)).toHaveLength(1);
      expect(result.entries.find((e) => e.kind === 8)).toBeUndefined();
      expect(result.residual).toHaveLength(0);
      expect(result.findings.filter((f) => f.id === "gadj_claim_exceeds_books")).toHaveLength(0);
    });

    it("still subtracts the reversal when the kind 4 entry is posted", () => {
      const result = analyzeGstAdj({
        threeB: revThreeB(), movements: revMovements(), config: cfg, listDiffs,
      });

      expect(result.entries.find((e) => e.kind === 4)).toBeDefined();
      expect(result.entries.find((e) => e.kind === 8)).toBeUndefined();
      expect(result.residual).toHaveLength(0);
      expect(result.findings.filter((f) => f.id === "gadj_claim_exceeds_books")).toHaveLength(1);
    });
  });

  describe("kind 7 — TDS credit from config", () => {
    it("reports warning when tds ledger movement differs from config figure", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-05": { cgst: 300 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: true });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("GST TDS CGST A/c", -350);
      movements.set("2025-05", mayMv);
      const result = analyzeGstAdj({ threeB, movements, config: cfg7, knownLedgers: new Set() });

      const findings = result.findings.filter((f) => f.id === "gadj_tds_credit_unsupported");
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("warning");
      expect(findings[0].detail).toBe("tds credit 300 differs from books 350");
    });

    it("reports review when tds ledger has no books movement but exists in knownLedgers", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-05": { cgst: 300 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: true });
      const movements = new Map<string, Map<string, number>>();
      const knownLedgers = new Set<string>();
      knownLedgers.add("GST TDS CGST A/c");
      const result = analyzeGstAdj({ threeB, movements, config: cfg7, knownLedgers });

      const findings = result.findings.filter((f) => f.id === "gadj_tds_credit_unsupported");
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("review");
      expect(findings[0].detail).toBe("tds ledger has no books movement");
    });

    it("appends 3B section note when tdsSectionPresent is false", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-05": { cgst: 300 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: false });
      const movements = new Map<string, Map<string, number>>();
      const knownLedgers = new Set<string>();
      knownLedgers.add("GST TDS CGST A/c");
      const result = analyzeGstAdj({ threeB, movements, config: cfg7, knownLedgers });

      const findings = result.findings.filter((f) => f.id === "gadj_tds_credit_unsupported");
      expect(findings).toHaveLength(1);
      expect(findings[0].severity).toBe("review");
      expect(findings[0].detail).toBe("tds ledger has no books movement; the 3B workbook carries no TDS section; figure taken from config");
    });

    it("emits one kind 7 voucher for the month with Dr payable / Cr tds per head", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-05": { cgst: 300, sgst: 200 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: true });
      const result = analyzeGstAdj({ threeB, movements: new Map(), config: cfg7, knownLedgers: new Set() });

      const kind7 = result.entries.filter((e) => e.kind === 7);
      expect(kind7).toHaveLength(1);
      expect(kind7[0].month).toBe("2025-05");
      expect(kind7[0].narration).toBe("being tds credit for the month May 2025");
      expect(kind7[0].legs).toEqual([
        { dr: "CGST Payable A/c", cr: "GST TDS CGST A/c", amount: 300 },
        { dr: "SGST Payable A/c", cr: "GST TDS SGST A/c", amount: 200 },
      ]);
    });

    it("emits a single two-line kind 7 voucher when only one head has a figure", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-05": { sgst: 150 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: true });
      const result = analyzeGstAdj({ threeB, movements: new Map(), config: cfg7, knownLedgers: new Set() });

      const kind7 = result.entries.filter((e) => e.kind === 7);
      expect(kind7).toHaveLength(1);
      expect(kind7[0].legs).toEqual([
        { dr: "SGST Payable A/c", cr: "GST TDS SGST A/c", amount: 150 },
      ]);
    });

    it("emits no kind 7 entry when the month has no figure", () => {
      const cfg7 = { ...cfg, gstTdsCredit: { "2025-06": { cgst: 300 } } };
      const threeB = makeAdjThreeB({ tdsSectionPresent: true });
      const result = analyzeGstAdj({ threeB, movements: new Map(), config: cfg7, knownLedgers: new Set() });

      expect(result.entries.filter((e) => e.kind === 7)).toHaveLength(0);
    });
  });

  describe("kind 5 — newly listed in 2B", () => {
    it("produces kind-5 entry Dr unclaimed/Cr input when newly listed amount exceeds tolerance", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-05", "2025-06"],
        netItc: { "2025-05": { ...emptyHead, cgst: 600 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 1000);
      movements.set("2025-05", mayMv);
      const junMv = new Map<string, number>();
      junMv.set("Input CGST A/c", 600);
      movements.set("2025-06", junMv);

      const listDiffs = {
        "2025-05": {
          newly: [makeEntry("X-cgst-05", { cgst: 400 })],
          dropped: [],
        },
        "2025-06": { newly: [], dropped: [] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const kind5 = result.entries.find((e) => e.kind === 5);
      expect(kind5).toBeDefined();
      expect(kind5!.month).toBe("2025-05");
      expect(kind5!.date).toBe("20250531");
      expect(kind5!.narration).toBe("being input gst for the month May 2025");
      expect(kind5!.legs).toHaveLength(1);
      expect(kind5!.legs[0]).toEqual({ dr: "Unclaimed CGST A/c", cr: "Input CGST A/c", amount: 400 });

      const tieout = result.tieout.filter((t) => t.kind === 5);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({ month: "2025-05", kind: 5, head: "cgst", entry: 400, threeB: null, note: "newly listed in 2B" });
    });

    it("does not produce kind 5 when newly listed amount is within tolerance", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-05"],
        netItc: { "2025-05": { ...emptyHead, cgst: 600 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 1000);
      movements.set("2025-05", mayMv);

      const listDiffs = {
        "2025-05": {
          newly: [makeEntry("X-cgst-05", { cgst: 1 })],
          dropped: [],
        },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });
      expect(result.entries.find((e) => e.kind === 5)).toBeUndefined();
      expect(result.tieout.filter((t) => t.kind === 5)).toHaveLength(0);
    });
  });

  describe("kind 6 — reflected + claimed", () => {
    it("produces kind-6 entry Dr input/Cr unclaimed when reflected amount exceeds tolerance", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-06"],
        netItc: { "2025-06": { ...emptyHead, cgst: 1000 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const junMv = new Map<string, number>();
      junMv.set("Input CGST A/c", 600);
      movements.set("2025-06", junMv);

      const listDiffs = {
        "2025-06": { newly: [], dropped: [makeEntry("X-cgst-06", { cgst: 400 })] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const kind6 = result.entries.find((e) => e.kind === 6);
      expect(kind6).toBeDefined();
      expect(kind6!.month).toBe("2025-06");
      expect(kind6!.date).toBe("20250630");
      expect(kind6!.narration).toBe("being input gst for the month June 2025");
      expect(kind6!.legs).toHaveLength(1);
      expect(kind6!.legs[0]).toEqual({ dr: "Input CGST A/c", cr: "Unclaimed CGST A/c", amount: 400 });

      const tieout = result.tieout.filter((t) => t.kind === 6);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({ month: "2025-06", kind: 6, head: "cgst", entry: 400, threeB: null, note: "reflected+claimed" });
    });
  });

  describe("kind R — residual routing", () => {
    it("routes residual to toBeBooked when no residual mark", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-07"],
        netItc: { "2025-07": { ...emptyHead, cgst: 100 } },
        itcReversed: {},
      });
      const movements = new Map<string, Map<string, number>>();
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 300);
      movements.set("2025-07", julMv);

      const listDiffs = {
        "2025-07": { newly: [], dropped: [] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const kindR = result.entries.find((e) => e.kind === 8);
      expect(kindR).toBeDefined();
      expect(kindR!.month).toBe("2025-07");
      expect(kindR!.date).toBe("20250731");
      expect(kindR!.narration).toBe("being input gst for the month July 2025");
      expect(kindR!.legs).toHaveLength(1);
      expect(kindR!.legs[0]).toEqual({ dr: "Input CGST To Be Booked A/c", cr: "Input CGST A/c", amount: 200 });

      const tieout = result.tieout.filter((t) => t.kind === 8);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({ month: "2025-07", kind: 8, head: "cgst", entry: 200, threeB: null, note: "residual routed to toBeBooked" });
    });

    it("routes residual to toBeReversed when residual mark says so", () => {
      const cfgR = {
        ...cfg,
        residualMarks: { "2025-07": { cgst: "reversed" } },
      };
      const threeB = makeAdjThreeB({
        months: ["2025-07"],
        netItc: { "2025-07": { ...emptyHead, cgst: 100 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 300);
      movements.set("2025-07", julMv);

      const listDiffs = { "2025-07": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfgR, listDiffs });

      const kindR = result.entries.find((e) => e.kind === 8);
      expect(kindR).toBeDefined();
      expect(kindR!.legs[0]).toEqual({ dr: "Input CGST To Be Reversed A/c", cr: "Input CGST A/c", amount: 200 });

      const tieout = result.tieout.filter((t) => t.kind === 8);
      expect(tieout[0]).toEqual({ month: "2025-07", kind: 8, head: "cgst", entry: 200, threeB: null, note: "residual routed to toBeReversed" });
    });

    it("reports over-claim finding and produces no kind R when residual is negative", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-07"],
        netItc: { "2025-07": { ...emptyHead, cgst: 100 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 50);
      movements.set("2025-07", julMv);

      const listDiffs = { "2025-07": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      expect(result.entries.find((e) => e.kind === 8)).toBeUndefined();

      const overClaim = result.findings.find((f) => f.id === "gadj_claim_exceeds_books");
      expect(overClaim).toBeDefined();
      expect(overClaim!.severity).toBe("warning");
      expect(overClaim!.detail).toContain(displayDate("20250731"));
    });
  });

  describe("gadj_claim_exceeds_books", () => {
    it("fires with displayDate of last day of month when books credit is less than claimed", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-07"],
        netItc: { "2025-07": { ...emptyHead, cgst: 100 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 50);
      movements.set("2025-07", julMv);

      const listDiffs = { "2025-07": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const overClaim = result.findings.find((f) => f.id === "gadj_claim_exceeds_books");
      expect(overClaim).toBeDefined();
      expect(overClaim!.severity).toBe("warning");
      expect(overClaim!.detail).toContain(displayDate("20250731"));
      expect(result.entries.find((e) => e.kind === 8)).toBeUndefined();
      expect(result.residual).toHaveLength(0);
    });

    it("routes a negative residual (over-claim) to toBeReversed when the mark says so", () => {
      const cfgR = {
        ...cfg,
        residualMarks: { "2025-07": { cgst: "reversed" } },
      };
      const threeB = makeAdjThreeB({
        months: ["2025-07"],
        netItc: { "2025-07": { ...emptyHead, cgst: 100 } },
      });
      const movements = new Map<string, Map<string, number>>();
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 50);
      movements.set("2025-07", julMv);

      const listDiffs = { "2025-07": { newly: [], dropped: [] } };

      const result = analyzeGstAdj({ threeB, movements, config: cfgR, listDiffs });

      const kindR = result.entries.find((e) => e.kind === 8);
      expect(kindR).toBeDefined();
      expect(kindR!.legs).toHaveLength(1);
      expect(kindR!.legs[0]).toEqual({ dr: "Input CGST A/c", cr: "Input CGST To Be Reversed A/c", amount: 50 });

      const tieout = result.tieout.filter((t) => t.kind === 8);
      expect(tieout).toHaveLength(1);
      expect(tieout[0]).toEqual({
        month: "2025-07", kind: 8, head: "cgst", entry: 50, threeB: null,
        note: "residual shortfall routed to toBeReversed as an over-claim",
      });

      expect(result.residual).toEqual([
        { head: "cgst", route: "toBeReversed", amount: -50, months: ["2025-07"] },
      ]);

      const overClaim = result.findings.find((f) => f.id === "gadj_claim_exceeds_books");
      expect(overClaim).toBeDefined();
      expect(overClaim!.severity).toBe("warning");
      expect(overClaim!.detail).toContain(displayDate("20250731"));
      expect(overClaim!.detail).toContain("routed to toBeReversed as an over-claim");
    });
  });

  describe("gadj_list_reappearance", () => {
    it("flags review when a dropped key reappears in a later month", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-05", "2025-06", "2025-07"],
        netItc: {
          "2025-05": { ...emptyHead, cgst: 600 },
          "2025-06": { ...emptyHead, cgst: 1000 },
          "2025-07": { ...emptyHead, cgst: 100 },
        },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 1000);
      movements.set("2025-05", mayMv);
      const junMv = new Map<string, number>();
      junMv.set("Input CGST A/c", 600);
      movements.set("2025-06", junMv);
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 300);
      movements.set("2025-07", julMv);

      const listDiffs = {
        "2025-05": { newly: [makeEntry("X-cgst-05", { cgst: 400 })], dropped: [] },
        "2025-06": { newly: [], dropped: [makeEntry("X-cgst", { cgst: 400 })] },
        "2025-07": { newly: [], dropped: [makeEntry("X-cgst", { cgst: 400 })] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const reappearance = result.findings.find((f) => f.id === "gadj_list_reappearance");
      expect(reappearance).toBeDefined();
      expect(reappearance!.severity).toBe("review");
      expect(reappearance!.detail).toContain("X-cgst");

      const kind5may = result.entries.find((e) => e.kind === 5 && e.month === "2025-05");
      expect(kind5may).toBeDefined();

      const kind6jun = result.entries.find((e) => e.kind === 6 && e.month === "2025-06");
      expect(kind6jun).toBeDefined();
    });

    it("does not flag reappearance when key does not reappear", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-05", "2025-06"],
        netItc: {
          "2025-05": { ...emptyHead, cgst: 600 },
          "2025-06": { ...emptyHead, cgst: 1000 },
        },
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 1000);
      movements.set("2025-05", mayMv);
      const junMv = new Map<string, number>();
      junMv.set("Input CGST A/c", 600);
      movements.set("2025-06", junMv);

      const listDiffs = {
        "2025-05": { newly: [makeEntry("X-cgst-05", { cgst: 400 })], dropped: [] },
        "2025-06": { newly: [], dropped: [makeEntry("Y-cgst-06", { cgst: 400 })] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });
      expect(result.findings.filter((f) => f.id === "gadj_list_reappearance")).toHaveLength(0);
    });
  });

  describe("X-flow invariant", () => {
    it("X-flow: kinds 5/6/R produce balanced entries; applyLegs verifies net zero input", () => {
      const threeB = makeAdjThreeB({
        months: ["2025-05", "2025-06", "2025-07"],
        netItc: {
          "2025-05": { ...emptyHead, cgst: 600 },
          "2025-06": { ...emptyHead, cgst: 1000 },
          "2025-07": { ...emptyHead, cgst: 100 },
        },
        itcReversed: {},
      });
      const movements = new Map<string, Map<string, number>>();
      const mayMv = new Map<string, number>();
      mayMv.set("Input CGST A/c", 1000);
      movements.set("2025-05", mayMv);
      const junMv = new Map<string, number>();
      junMv.set("Input CGST A/c", 600);
      movements.set("2025-06", junMv);
      const julMv = new Map<string, number>();
      julMv.set("Input CGST A/c", 300);
      movements.set("2025-07", julMv);

      const listDiffs = {
        "2025-05": { newly: [makeEntry("X-cgst-05", { cgst: 400 })], dropped: [] },
        "2025-06": { newly: [], dropped: [makeEntry("X-cgst-06", { cgst: 400 })] },
        "2025-07": { newly: [], dropped: [] },
      };

      const result = analyzeGstAdj({ threeB, movements, config: cfg, listDiffs });

      const entries56R = result.entries.filter((e) => [5, 6, 8].includes(e.kind));
      const adjusted = applyLegs(movements, entries56R);

      const mayInput = adjusted.get("2025-05")!.get("Input CGST A/c") ?? 0;
      const junInput = adjusted.get("2025-06")!.get("Input CGST A/c") ?? 0;
      const julInput = adjusted.get("2025-07")!.get("Input CGST A/c") ?? 0;

      expect(mayInput).toBe(600);
      expect(junInput).toBe(1000);
      expect(julInput).toBe(100);

      const kind5may = result.entries.find((e) => e.kind === 5);
      expect(kind5may).toBeDefined();
      const kind6jun = result.entries.find((e) => e.kind === 6);
      expect(kind6jun).toBeDefined();
      const kindRjul = result.entries.find((e) => e.kind === 8);
      expect(kindRjul).toBeDefined();
      expect(kindRjul!.legs[0]).toEqual({ dr: "Input CGST To Be Booked A/c", cr: "Input CGST A/c", amount: 200 });

      const reappearance = result.findings.find((f) => f.id === "gadj_list_reappearance");
      expect(reappearance).toBeUndefined();
    });
  });
});
