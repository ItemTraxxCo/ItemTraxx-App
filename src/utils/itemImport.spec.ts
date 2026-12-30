import { describe, expect, it } from "vitest";
import { parseItemCsv } from "./itemImport";
import { formatItemStatus, ITEM_STATUS_OPTIONS } from "./itemStatus";

describe("item import preview", () => {
  it("maps reordered headers, quoted fields and a missing optional column", () => {
    const result = parseItemCsv('\uFEFF Notes , BARCODE ,Name\r\n"Room 1, A",001,"Camera ""HD"""');
    expect(result.items).toEqual([{ name: 'Camera "HD"', barcode: "001", notes: "Room 1, A" }]);
    expect(result.issues).toEqual([]);
  });

  it("keeps exported status, notes and account access separate", () => {
    const result = parseItemCsv([
      "name,barcode,serial_number,status,notes,tenant_accounts",
      'Tripod,ITX-1,S1,in_repair,"Room 1, A","Studio, Lab"',
      "Camera,ITX-2,,,Studio,All",
    ].join("\n"));
    expect(result.items).toEqual([
      { name: "Tripod", barcode: "ITX-1", serial_number: "S1", status: "in_repair", notes: "Room 1, A" },
      { name: "Camera", barcode: "ITX-2", notes: "Studio" },
    ]);
    expect(result.hasAccounts).toBe(true);
  });

  it("preserves positional CSV without a header, including unquoted commas in notes", () => {
    expect(parseItemCsv("Camera,001,SN1,Room A, shelf 2\nTripod,002").items).toEqual([
      { name: "Camera", barcode: "001", serial_number: "SN1", notes: "Room A,shelf 2" },
      { name: "Tripod", barcode: "002" },
    ]);
  });

  it("keeps single header-like values in positional data", () => {
    for (const row of ["Notes,001", "Name,ABC", "Camera,SKU", "Camera,barcode"]) {
      expect(parseItemCsv(row).items).toHaveLength(1);
    }
  });

  it.each(ITEM_STATUS_OPTIONS)("accepts both the display label and code for %s", status => {
    const label = formatItemStatus(status).toUpperCase().replaceAll(" ", "  ");
    const result = parseItemCsv(`name,barcode,status\nCamera,A,${label}\nTripod,B,${status}`);
    expect(result.items.map(item => item.status)).toEqual([status, status]);
    expect(result.issues).toEqual([]);
  });

  it("does not treat an unknown column or the optional notes column as a serial number", () => {
    expect(parseItemCsv("name,barcode,notes,location\nTripod,001,Wide,Back room").items)
      .toEqual([{ name: "Tripod", barcode: "001", notes: "Wide" }]);
  });

  it("reports original line numbers across blank lines, quoted line breaks and duplicates", () => {
    const result = parseItemCsv([
      "", "name,barcode,notes", "Tripod,,", "", 'Camera,abc,"first', 'second"', "Stand,ABC,ok", "Duplicate,abc,", "",
    ].join("\r\n"));
    expect(result.issues.map(({ row, reason }) => [row, reason])).toEqual([
      [3, "Barcode is required."],
      [5, "Unsupported characters in notes."],
      [8, "Duplicate barcode in import."],
    ]);
    expect(result.sourceRows.get("abc")).toBe(7);
    expect(result.items.map(item => item.name)).toEqual(["Stand"]);
  });

  it.each([
    [",B", "Name is required."],
    ["N,", "Barcode is required."],
    ["N,bad code", "Barcode contains unsupported characters."],
    ["N," + "x".repeat(65), "Barcode cannot exceed 64 characters."],
    ["x".repeat(121) + ",B", "Name cannot exceed 120 characters."],
    ["N,B," + "x".repeat(65), "Serial number cannot exceed 64 characters."],
    ["N,B,," + "x".repeat(501), "Notes cannot exceed 500 characters."],
  ])("identifies invalid values in case %#", (record, expected) => {
    const result = parseItemCsv(record);
    expect(result.items).toHaveLength(0);
    expect(result.issues[0]?.reason).toBe(expected);
  });

  it("recovers valid barcodes escaped by the Items CSV exporter", () => {
    const result = parseItemCsv("name,barcode,tenant_accounts\nTripod,'@ABC,All\nCamera,'-123,All");
    expect(result.items.map(item => item.barcode)).toEqual(["@ABC", "-123"]);
  });

  it("reports extra values that would shift columns and preserves commas in legacy template notes", () => {
    const result = parseItemCsv("barcode,notes,name\n001,Room A, shelf 2,Camera");
    expect(result.issues[0]).toMatchObject({ row: 2, reason: expect.stringMatching(/more values/i) });
    const legacy = parseItemCsv("name,barcode,serial_number,notes\nCamera,001,,Room A, shelf 2");
    expect(legacy.items[0]?.notes).toBe("Room A,shelf 2");
  });

  it("rejects unknown status values without claiming their barcode", () => {
    const result = parseItemCsv("barcode,status,name\nABC,unknown,Test\nabc,damaged,Tripod");
    expect(result.issues[0]).toMatchObject({ row: 2, reason: expect.stringMatching(/status/i) });
    expect(result.items).toEqual([{ name: "Tripod", barcode: "abc", status: "damaged" }]);
  });

  it.each([
    ["name,sku\nCamera,001", /row 1.*barcode/i],
    [" SKU , Name \n001,Camera", /row 1.*barcode/i],
    ["Item name,barcode\nCamera,001", /row 1.*name/i],
    ["Item,SKU\nCamera,001", /row 1.*name/i],
    ["name,barcode,BARCODE\nCamera,1,2", /duplicate.*barcode/i],
    ["barcode,notes\n1,note", /name/i],
    ["name,serial_number,notes\nCamera,1,note", /barcode/i],
    ['name,barcode\n"unclosed,001', /row 2.*unclosed/i],
  ])("blocks ambiguous or broken CSV input", (csv, message) => {
    const result = parseItemCsv(csv);
    expect(result.items).toHaveLength(0);
    expect(result.error).toMatch(message);
  });
});
