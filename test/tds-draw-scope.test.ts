import { describe, expect, it } from "vitest";
import { analyzeTds, type TdsCtx } from "../src/tds.js";
import { projectLedgerRows } from "../src/tds-daybook.js";
import type { VoucherRow } from "../src/downstream.js";
import { EMPTY_TDS_OPERATOR, type OperatorFile } from "../src/tds-file.js";

const ctxFor = (operator: OperatorFile, parties: string[] = []): TdsCtx => ({
  tdsParties: parties,
  resolveSection: (ledger) => {
    const set = [...new Set(operator.sections.filter((s) => s.ledger === ledger).map((s) => s.section))].sort();
    return set.length === 1
      ? { section: set[0], candidates: [] }
      : { section: null, candidates: set.length > 1 ? set : [] };
  },
  dutySectionOf: (ledger) => {
    const set = [...new Set(operator.sections.filter((s) => s.ledger === ledger).map((s) => s.section))];
    return set.length === 1 ? set[0] : null;
  },
  dutyCandidatesOf: (ledger) =>
    [...new Set(operator.sections.filter((s) => s.ledger === ledger).map((s) => s.section))].sort(),
  panKeyOf: (party) => `Pan of ${party}`,
  entityOf: () => null,
  certificateRateOf: () => null,
  transporterDeclared: () => false,
  deducteeFiledReturn: () => false,
  asOnDate: "20260331",
  period: { fromDate: "20250401", toDate: "20260331" },
});

const operatorFor = (sections: Array<{ ledger: string; section: string; kind?: "expense" | "duty" }>): OperatorFile => ({
  ...EMPTY_TDS_OPERATOR,
  sections,
  parties: [],
});

const hints = (duty: string, party: string) => ({
  isDutyLedger: (n: string) => n === duty,
  isPartyLedger: (n: string) => n === party,
});

const project = (vouchers: VoucherRow[], ledgers: string[], duty: string, party: string) =>
  projectLedgerRows(vouchers, ledgers, hints(duty, party));

describe("draw scope: a duty credit is split only when it is the voucher's sole credit", () => {
  const party = "Annai Business Solutions A/c";
  const fees = "Professional Fees Paid - 18% A/c";
  const duty = "TDS Payable - 194J (Professional Fee) A/c";

  it("pairs the real 194J purchase voucher 3261 (no draw split)", () => {
    const op = operatorFor([
      { ledger: fees, section: "194J" },
      { ledger: duty, section: "194J", kind: "duty" },
    ]);
    const voucher: VoucherRow = {
      date: "20260113",
      voucherType: "Purchase - GST",
      voucherNumber: "3261",
      partyLedgerName: party,
      cancelled: false,
      entries: [
        { ledger: party, amount: -324000 },
        { ledger: fees, amount: 300000 },
        { ledger: "Input CGST A/c", amount: 27000 },
        { ledger: "Input SGST A/c", amount: 27000 },
        { ledger: duty, amount: -30000 },
      ],
    };
    const out = analyzeTds(
      project([voucher], [duty], duty, party),
      project([voucher], [fees], duty, party),
      project([voucher], [party], duty, party),
      ctxFor(op, [party]),
    );
    expect(out.events.deductions.map((d) => [d.party, d.tax])).toEqual([[party, 30000]]);
    expect(out.findings.filter((f) => f.check === "tds_not_deducted")).toEqual([]);
    expect(out.findings.filter((f) => f.check === "tds_short_deducted")).toEqual([]);
  });

  it("still splits a real 194T draw journal through the day-book projection", () => {
    const remun = "Partners Remuneration A/c";
    const duty194T = "TDS on Partners Remuneration- 194T";
    const alpha = "Partner Alpha Current A/c";
    const beta = "Partner Beta Current A/c";
    const op = operatorFor([
      { ledger: remun, section: "194T" },
      { ledger: duty194T, section: "194T", kind: "duty" },
    ]);
    const voucher: VoucherRow = {
      date: "20260331",
      voucherType: "Journal",
      voucherNumber: "R/1",
      partyLedgerName: "",
      cancelled: false,
      entries: [
        { ledger: alpha, amount: 1500000 },
        { ledger: beta, amount: 1500000 },
        { ledger: duty194T, amount: -3000000 },
      ],
    };
    const out = analyzeTds(
      project([voucher], [duty194T], duty194T, alpha),
      project([voucher], [remun], duty194T, alpha),
      [],
      ctxFor(op),
    );
    const deds = out.events.deductions.filter((d) => d.section === "194T");
    expect(deds.map((d) => [d.party, d.tax])).toEqual([
      [alpha, 1500000],
      [beta, 1500000],
    ]);
  });

  it.each([
    ["194C", "Contract Work Charges A/c", "TDS Payable - 194C A/c"],
    ["194Q", "Purchases - Goods A/c", "TDS Payable - 194Q A/c"],
    ["194A", "Interest on Loans A/c", "TDS Payable - 194A A/c"],
    ["194-I", "Rent A/c", "TDS Payable - 194-I A/c"],
  ])("does not stamp draws on a normal %s voucher with a party credit", (_section, expense, duty) => {
    const supplier = "Sample Supplier";
    const voucher: VoucherRow = {
      date: "20260113",
      voucherType: "Purchase - GST",
      voucherNumber: "V/1",
      partyLedgerName: supplier,
      cancelled: false,
      entries: [
        { ledger: supplier, amount: -1110000 },
        { ledger: expense, amount: 1000000 },
        { ledger: "Input CGST A/c", amount: 90000 },
        { ledger: "Input SGST A/c", amount: 90000 },
        { ledger: duty, amount: -100000 },
      ],
    };
    const out = project([voucher], [duty], duty, supplier);
    expect(out[0].rows[0].draws).toBeUndefined();
    expect(out[0].rows[0].counterparty).toBe(supplier);
  });
});
