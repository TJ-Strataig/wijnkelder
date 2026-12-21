// Spreadsheets lezen in de browser, zonder externe bibliotheek: .xlsx (Excel 2007+, ook .xlsm) en .csv/.txt.
// Een .xlsx is een zip met XML. We lezen de centrale map van de zip, pakken de bestanden uit met de ingebouwde
// DecompressionStream('deflate-raw') en halen de cellen uit de XML. Het oude binaire .xls-formaat lezen we niet.

const decoder = new TextDecoder('utf-8');

export class SpreadsheetError extends Error {}

// ---- zip -------------------------------------------------------------------------------------

async function inflateRaw(bytes) {
  const stream = new Blob([bytes]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

/** Bestanden in een zip: Map naam → () => Promise<Uint8Array>. */
export function readZip(buffer) {
  const bytes = new Uint8Array(buffer);
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let eocd = -1;
  for (let i = bytes.length - 22; i >= Math.max(0, bytes.length - 65557); i--) {
    if (view.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new SpreadsheetError('Dit is geen geldig Excel-bestand (.xlsx).');
  const count = view.getUint16(eocd + 10, true);
  let p = view.getUint32(eocd + 16, true);
  const files = new Map();
  for (let n = 0; n < count; n++) {
    if (p + 46 > bytes.length || view.getUint32(p, true) !== 0x02014b50) throw new SpreadsheetError('Het Excel-bestand is beschadigd.');
    const method = view.getUint16(p + 10, true);
    const size = view.getUint32(p + 20, true);
    const nameLen = view.getUint16(p + 28, true);
    const extraLen = view.getUint16(p + 30, true);
    const commentLen = view.getUint16(p + 32, true);
    const offset = view.getUint32(p + 42, true);
    const name = decoder.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    files.set(name, async () => {
      if (view.getUint32(offset, true) !== 0x04034b50) throw new SpreadsheetError('Het Excel-bestand is beschadigd.');
      const start = offset + 30 + view.getUint16(offset + 26, true) + view.getUint16(offset + 28, true);
      const data = bytes.subarray(start, start + size);
      if (method === 0) return data;
      if (method === 8) return inflateRaw(data);
      throw new SpreadsheetError('Dit Excel-bestand gebruikt een onbekende compressie.');
    });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return files;
}

// ---- xml -------------------------------------------------------------------------------------

export function decodeXml(s) {
  return String(s).replace(/&(#x[0-9a-f]+|#\d+|amp|lt|gt|quot|apos);/gi, (m, e) => {
    const k = e.toLowerCase();
    if (k === 'amp') return '&';
    if (k === 'lt') return '<';
    if (k === 'gt') return '>';
    if (k === 'quot') return '"';
    if (k === 'apos') return "'";
    const code = k.startsWith('#x') ? parseInt(k.slice(2), 16) : parseInt(k.slice(1), 10);
    return Number.isFinite(code) ? String.fromCodePoint(code) : m;
  });
}

const attr = (tag, name) => {
  const m = new RegExp(`(?:^|\\s)${name}="([^"]*)"`).exec(tag);
  return m ? decodeXml(m[1]) : null;
};

// Tekst van een <si> of <is>: alle <t>-stukjes, zonder fonetische hulptekst (<rPh>).
function richText(xml) {
  const plain = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of plain.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += decodeXml(m[1]);
  return out;
}

function colIndex(ref) {
  const letters = /^[A-Z]+/.exec(ref || '')?.[0];
  if (!letters) return null;
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

// Ingebouwde datumformaten in Excel (14-22, 45-47) en eigen formaten met d/m/j.
const BUILTIN_DATE_FORMATS = new Set([14, 15, 16, 17, 18, 19, 20, 21, 22, 45, 46, 47]);
function isDateFormat(code) {
  const c = String(code).replace(/"[^"]*"|\[[^\]]*\]|\\./g, '');
  return /[dy]/i.test(c) || (/m/i.test(c) && !/[h0#?]/i.test(c));
}

export function excelSerialToIso(serial, date1904 = false) {
  const days = Number(serial) + (date1904 ? 1462 : 0);
  if (!Number.isFinite(days) || days < 1 || days > 2958465) return null;
  const ms = Math.round((days - 25569) * 86400000); // 25569 = 1-1-1970 in het 1900-systeem
  return new Date(ms).toISOString().slice(0, 10);
}

function formatNumber(v) {
  const n = Number(v);
  if (!Number.isFinite(n)) return v;
  return String(Math.round(n * 1e6) / 1e6);
}

// ---- xlsx ------------------------------------------------------------------------------------

// XML-tekst zonder naamruimte-voorvoegsels bij elementen (<x:c> → <c>), zodat ook niet-Excel-schrijvers werken.
async function readText(files, name) {
  const get = files.get(name);
  return get ? decoder.decode(await get()).replace(/<(\/?)[A-Za-z_][\w.-]*:(?=[A-Za-z_])/g, '<$1') : null;
}

function resolveTarget(target) {
  if (target.startsWith('/')) return target.slice(1);
  const parts = `xl/${target}`.split('/');
  const out = [];
  for (const part of parts) { if (part === '..') out.pop(); else if (part !== '.') out.push(part); }
  return out.join('/');
}

/** Leest een .xlsx: [{ name, rows: [[cel, ...], ...] }] met alle cellen als tekst (datums als JJJJ-MM-DD). */
export async function readXlsx(buffer) {
  const files = readZip(buffer);
  const workbook = await readText(files, 'xl/workbook.xml');
  if (!workbook) throw new SpreadsheetError('Dit is geen Excel-werkmap (.xlsx).');
  const date1904 = /<workbookPr\b[^>]*date1904="(1|true)"/.test(workbook);
  const rels = (await readText(files, 'xl/_rels/workbook.xml.rels')) || '';
  const relTarget = new Map([...rels.matchAll(/<Relationship\b([^>]*)\/?>/g)].map((m) => [attr(m[1], 'Id'), attr(m[1], 'Target')]));

  const shared = [];
  const sst = await readText(files, 'xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si>([\s\S]*?)<\/si>|<si\/>/g)) shared.push(m[1] ? richText(m[1]) : '');

  const dateStyles = [];
  const styles = await readText(files, 'xl/styles.xml');
  if (styles) {
    const custom = new Map([...styles.matchAll(/<numFmt\b([^>]*)\/?>/g)].map((m) => [Number(attr(m[1], 'numFmtId')), attr(m[1], 'formatCode') || '']));
    const xfs = /<cellXfs\b[^>]*>([\s\S]*?)<\/cellXfs>/.exec(styles)?.[1] || '';
    for (const m of xfs.matchAll(/<xf\b([^>]*?)(?:\/>|>)/g)) {
      const id = Number(attr(m[1], 'numFmtId') || 0);
      dateStyles.push(BUILTIN_DATE_FORMATS.has(id) || (custom.has(id) && isDateFormat(custom.get(id))));
    }
  }

  const sheets = [];
  for (const m of workbook.matchAll(/<sheet\b([^>]*)\/?>/g)) {
    const name = attr(m[1], 'name') || `Blad ${sheets.length + 1}`;
    const rid = attr(m[1], 'r:id');
    const target = relTarget.get(rid);
    const xml = target ? await readText(files, resolveTarget(target)) : null;
    if (!xml) continue;
    sheets.push({ name, rows: parseSheet(xml, shared, dateStyles, date1904) });
  }
  if (!sheets.length) throw new SpreadsheetError('Geen werkbladen gevonden in dit Excel-bestand.');
  return sheets;
}

function parseSheet(xml, shared, dateStyles, date1904) {
  const rows = [];
  const data = /<sheetData\b[^>]*>([\s\S]*?)<\/sheetData>/.exec(xml)?.[1] || '';
  let nextRow = 0;
  for (const rm of data.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const r = Number(attr(rm[1], 'r')) || nextRow + 1;
    nextRow = r;
    const cells = [];
    let nextCol = 0;
    for (const cm of (rm[2] || '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const a = cm[1];
      const col = colIndex(attr(a, 'r')) ?? nextCol;
      nextCol = col + 1;
      const inner = cm[2] || '';
      const t = attr(a, 't');
      const v = /<v(?:\s[^>]*)?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let value = '';
      if (t === 's') value = shared[Number(v)] ?? '';
      else if (t === 'inlineStr') value = richText(/<is>([\s\S]*?)<\/is>/.exec(inner)?.[1] || '');
      else if (t === 'str' || t === 'e') value = v !== undefined ? decodeXml(v) : '';
      else if (t === 'b') value = v === '1' ? 'ja' : v === '0' ? 'nee' : '';
      else if (v !== undefined) {
        const style = Number(attr(a, 's') || 0);
        value = t !== 'd' && dateStyles[style] ? (excelSerialToIso(v, date1904) || formatNumber(v)) : t === 'd' ? decodeXml(v).slice(0, 10) : formatNumber(decodeXml(v));
      }
      cells[col] = String(value).trim();
    }
    rows[r - 1] = Array.from(cells, (c) => c ?? '');
  }
  return Array.from(rows, (row) => row ?? []);
}

// ---- csv -------------------------------------------------------------------------------------

/** Tekst van een CSV-bestand: UTF-8, met terugval op Windows-1252 (oude Excel-export). */
export function decodeCsv(buffer) {
  const bytes = new Uint8Array(buffer);
  const text = new TextDecoder('utf-8').decode(bytes);
  if (!text.includes('\uFFFD')) return text.replace(/^\uFEFF/, '');
  return new TextDecoder('windows-1252').decode(bytes);
}

/** CSV met ; , of tab als scheidingsteken (wordt bepaald uit de eerste regels) en "..."-velden. */
export function parseCsv(text) {
  const sample = text.split(/\r?\n/).slice(0, 10).join('\n');
  const count = (ch) => sample.split(ch).length - 1;
  const sep = [';', '\t', ','].sort((a, b) => count(b) - count(a))[0];
  const rows = [];
  let row = [], cell = '', quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (quoted) {
      if (ch === '"' && text[i + 1] === '"') { cell += '"'; i++; }
      else if (ch === '"') quoted = false;
      else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === sep) { row.push(cell.trim()); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell.trim()); rows.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell.trim()); rows.push(row); }
  return rows;
}

// ---- algemeen --------------------------------------------------------------------------------

/** Leest een gekozen bestand: [{ name, rows }]. */
export async function readSpreadsheet(file) {
  const name = (file.name || '').toLowerCase();
  const buffer = await file.arrayBuffer();
  const head = new Uint8Array(buffer.slice(0, 8));
  if (head[0] === 0x50 && head[1] === 0x4b) return readXlsx(buffer);
  if (head[0] === 0xd0 && head[1] === 0xcf) throw new SpreadsheetError('Dit is een oud Excel-bestand (.xls). Open het in Excel en kies "Opslaan als" → Excel-werkmap (.xlsx) of CSV.');
  if (/\.(xlsx|xlsm)$/.test(name)) throw new SpreadsheetError('Dit Excel-bestand kan niet worden gelezen.');
  if (/\.(numbers|ods)$/.test(name)) throw new SpreadsheetError('Exporteer het bestand eerst als Excel (.xlsx) of CSV.');
  return [{ name: file.name || 'CSV', rows: parseCsv(decodeCsv(buffer)) }];
}

const filled = (row) => (row || []).filter((c) => String(c ?? '').trim() !== '').length;

/** Kopregel raden: binnen de eerste 15 rijen de rij met de meeste tekstcellen (geen getallen) waar data onder staat. */
export function guessHeaderRow(rows) {
  let best = 0, bestScore = -1;
  for (let i = 0; i < Math.min(rows.length, 15); i++) {
    const row = rows[i] || [];
    const text = row.filter((c) => String(c).trim() && !/^[\d.,\s€%-]+$/.test(String(c))).length;
    const below = rows.slice(i + 1, i + 4).some((r) => filled(r) >= 2);
    const score = text >= 2 && below ? text * 2 - (filled(row) - text) : -1;
    if (score > bestScore) { best = i; bestScore = score; }
  }
  return best;
}

/** Kolomnamen + gegevensrijen (met hun rijnummer in het bestand) onder de kopregel; lege rijen vallen weg. */
export function tableFrom(rows, headerIndex) {
  const header = (rows[headerIndex] || []).map((h, i) => String(h || '').trim() || `Kolom ${i + 1}`);
  const width = Math.max(header.length, ...rows.slice(headerIndex + 1).map((r) => (r || []).length), 0);
  while (header.length < width) header.push(`Kolom ${header.length + 1}`);
  const data = [];
  rows.slice(headerIndex + 1).forEach((r, i) => {
    if (filled(r) === 0) return;
    data.push({ row: headerIndex + i + 2, cells: header.map((_, c) => String(r?.[c] ?? '').trim()) });
  });
  return { columns: header, rows: data };
}
