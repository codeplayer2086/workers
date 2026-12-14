import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { writeFileSync, unlinkSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { buildXlsxWorkbook } from './xlsx-export.ts';

test('buildXlsxWorkbook generates a valid OOXML xlsx archive with escaped inlineStr cells', () => {
  const buffer = buildXlsxWorkbook({
    sheetName: 'Agents: List/2026',
    columns: [
      { header: '#', width: 8 },
      { header: 'Full Name', width: 28 },
      { header: 'Phone Number', width: 20 },
      { header: 'NID Number', width: 24 },
      { header: 'Address', width: 46 },
    ],
    rows: [
      [1, 'Rahim & Sons <Dhaka>', '+8801712345678', '01995123456789012', '=cmd|"/c calc"!A0\nLine 2'],
      [2, 'Karim', '01800000001', null, undefined],
    ],
  });

  // Verify ZIP signature PK\x03\x04
  assert.equal(buffer.subarray(0, 4).toString('binary'), 'PK\x03\x04');

  const tempPath = join(tmpdir(), `xlsx-test-${Date.now()}.xlsx`);
  writeFileSync(tempPath, buffer);
  try {
    const inspected = execFileSync(
      'python3',
      [
        '-c',
        [
          'import json, sys, zipfile, xml.etree.ElementTree as ET',
          'with zipfile.ZipFile(sys.argv[1], "r") as z:',
          '    bad = z.testzip()',
          '    assert bad is None, f"Corrupt entry: {bad}"',
          '    names = z.namelist()',
          '    wb = z.read("xl/workbook.xml").decode("utf-8")',
          '    sheet = z.read("xl/worksheets/sheet1.xml").decode("utf-8")',
          '    ET.fromstring(z.read("[Content_Types].xml"))',
          '    ET.fromstring(z.read("_rels/.rels"))',
          '    ET.fromstring(z.read("xl/_rels/workbook.xml.rels"))',
          '    ET.fromstring(wb)',
          '    ET.fromstring(z.read("xl/styles.xml"))',
          '    ET.fromstring(sheet)',
          '    print(json.dumps({"names": names, "wb": wb, "sheet": sheet}))',
        ].join('\n'),
        tempPath,
      ],
      { encoding: 'utf8' }
    );

    const parsed = JSON.parse(inspected) as { names: string[]; wb: string; sheet: string };
    assert.deepEqual(parsed.names, [
      '[Content_Types].xml',
      '_rels/.rels',
      'xl/_rels/workbook.xml.rels',
      'xl/workbook.xml',
      'xl/styles.xml',
      'xl/worksheets/sheet1.xml',
    ]);
    assert.match(parsed.wb, /name="Agents  List 2026"/);
    assert.match(parsed.sheet, /Rahim &amp; Sons &lt;Dhaka&gt;/);
    assert.match(parsed.sheet, /\+8801712345678/);
    assert.match(parsed.sheet, /01995123456789012/);
    assert.match(parsed.sheet, /t="inlineStr"/);
    assert.match(parsed.sheet, /=cmd\|&quot;\/c calc&quot;!A0/);
  } finally {
    unlinkSync(tempPath);
  }
});
