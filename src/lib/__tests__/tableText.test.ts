import { describe, expect, it } from "vitest";
import { decodeText, parseTable } from "../tableText";

describe("parseTable", () => {
  it("reads an Excel paste (tabs), keeping empty cells and dropping empty rows", () => {
    expect(parseTable("학번\t이름\t\n2021000001\t김가나\t재학\r\n\n2021000002\t\t휴학\n")).toEqual([
      ["학번", "이름", ""],
      ["2021000001", "김가나", "재학"],
      ["2021000002", "", "휴학"],
    ]);
  });

  it("reads CSV with quoted commas, quotes, line breaks and a BOM", () => {
    expect(parseTable('\uFEFF학번,이름,비고\r\n2021000001,"김, 가나","줄\n바꿈 ""따옴표"""\r\n')).toEqual([
      ["학번", "이름", "비고"],
      ["2021000001", "김, 가나", '줄\n바꿈 "따옴표"'],
    ]);
    expect(parseTable("")).toEqual([]);
    // A quoted line break in the first header cell: the tab after it still makes this a paste
    expect(parseTable('"학번\n(필수)"\t이름\n2026000001\t김가나')).toEqual([["학번\n(필수)", "이름"], ["2026000001", "김가나"]]);
    // Blank lines above the table do not hide its tabs
    expect(parseTable("\n \r\n학번\t이름\n2026000001\t김가나")).toEqual([["학번", "이름"], ["2026000001", "김가나"]]);
    // A tab inside a quoted CSV cell does not
    expect(parseTable('"a\tb",c\n1,2')).toEqual([["a\tb", "c"], ["1", "2"]]);
    // Whitespace-separated lines without tabs or commas (e.g. hand-typed roster)
    expect(parseTable("202312345 김가나\n202412345 이다라")).toEqual([["202312345", "김가나"], ["202412345", "이다라"]]);
  });
});

describe("decodeText", () => {
  it("reads UTF-8, and falls back to EUC-KR (Korean Excel's CSV) when the bytes are not UTF-8", () => {
    expect(decodeText(new TextEncoder().encode("학번,이름").buffer as ArrayBuffer)).toBe("학번,이름");
    const euckr = new Uint8Array([0xc7, 0xd0, 0xb9, 0xf8, 0x2c, 0xc0, 0xcc, 0xb8, 0xa7]); // "학번,이름"
    expect(decodeText(euckr.buffer)).toBe("학번,이름");
  });
});
