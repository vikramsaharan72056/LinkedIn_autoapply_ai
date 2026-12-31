import { parseCsv } from './jobsearch.service';

describe('tracker CSV parsing', () => {
  it('reads the framework tracker header and quoted fields', () => {
    const csv = 'date,company,sector,role,role_type,channel,status,contact_person,fit_rating,notes,cv_file,cover_letter_file,source,deadline\n' + '2026-10-25,"Acme, Inc.",SaaS,"Full Stack Engineer",permanent,portal,drafted,,82,"Strong fit; ""senior"" title",cv/a.pdf,cover_letters/a.pdf,https://x/y,\n';
    const rows = parseCsv(csv);
    expect(rows[0]).toHaveLength(14);
    expect(rows[1][1]).toBe('Acme, Inc.');
    expect(rows[1][9]).toBe('Strong fit; "senior" title');
    expect(rows[1][13]).toBe('');
  });

  it('handles CRLF line endings and a trailing line without newline', () => {
    const rows = parseCsv('a,b\r\n1,2\r\n3,4');
    expect(rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });
});
