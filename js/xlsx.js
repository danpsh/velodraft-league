// Minimal .xlsx reader (zip + DEFLATE through the browser's built-in
// DecompressionStream). Ported from the original VeloDraft scoring engine so
// the same results spreadsheets keep working. No dependencies.

async function inflateRaw(bytes) {
  const stream = new DecompressionStream('deflate-raw');
  const writer = stream.writable.getWriter();
  writer.write(bytes);
  writer.close();
  return new Uint8Array(await new Response(stream.readable).arrayBuffer());
}

const u16 = (b, o) => b[o] | (b[o + 1] << 8);
const u32 = (b, o) => (b[o] | (b[o + 1] << 8) | (b[o + 2] << 16) | (b[o + 3] << 24)) >>> 0;

async function unzip(buffer) {
  const b = new Uint8Array(buffer);
  let end = -1;
  for (let i = b.length - 22; i >= 0; i -= 1) {
    if (u32(b, i) === 0x06054b50) { end = i; break; }
  }
  if (end < 0) throw new Error('not a zip file');
  const dirOffset = u32(b, end + 16);
  const count = u16(b, end + 10);
  const entries = {};
  let p = dirOffset;
  for (let i = 0; i < count; i += 1) {
    const method = u16(b, p + 10);
    const size = u32(b, p + 20);
    const nameLength = u16(b, p + 28);
    const extraLength = u16(b, p + 30);
    const commentLength = u16(b, p + 32);
    const localOffset = u32(b, p + 42);
    const name = new TextDecoder().decode(b.subarray(p + 46, p + 46 + nameLength));
    const localNameLength = u16(b, localOffset + 26);
    const localExtraLength = u16(b, localOffset + 28);
    const start = localOffset + 30 + localNameLength + localExtraLength;
    entries[name] = { method, raw: b.subarray(start, start + size) };
    p += 46 + nameLength + extraLength + commentLength;
  }
  const files = {};
  for (const name of Object.keys(entries)) {
    const entry = entries[name];
    files[name] = entry.method === 0 ? entry.raw.slice() : await inflateRaw(entry.raw);
  }
  return files;
}

const decode = (bytes) => new TextDecoder().decode(bytes);

function unescapeXml(text) {
  return (text || '')
    .replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&#39;/g, "'").replace(/&quot;/g, '"')
    .replace(/&#(\d+);/g, (m, n) => String.fromCharCode(+n))
    .replace(/&#x([0-9a-fA-F]+);/g, (m, n) => String.fromCharCode(parseInt(n, 16)))
    .replace(/&amp;/g, '&');
}

function parseSharedStrings(xml) {
  const strings = [];
  const re = /<si>([\s\S]*?)<\/si>/g;
  let m;
  while ((m = re.exec(xml))) {
    const body = m[1].replace(/<rPh[\s\S]*?<\/rPh>/g, '');
    const parts = [...body.matchAll(/<t[^>]*>([\s\S]*?)<\/t>/g)].map((x) => x[1]);
    strings.push(unescapeXml(parts.join('')));
  }
  return strings;
}

function columnIndex(ref) {
  let n = 0;
  for (const c of ref.replace(/[0-9]/g, '')) n = n * 26 + (c.charCodeAt(0) - 64);
  return n - 1;
}

function parseSheet(xml, shared) {
  const rows = [];
  const rowRe = /<row[^>]*?>([\s\S]*?)<\/row>/g;
  let rowMatch;
  while ((rowMatch = rowRe.exec(xml))) {
    const cells = [];
    const cellRe = /<c[^>]*?r="([A-Z]+)\d+"([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
    let cell;
    while ((cell = cellRe.exec(rowMatch[1]))) {
      const index = columnIndex(cell[1]);
      const attrs = cell[2] || '';
      const inner = cell[3] || '';
      const typeMatch = /t="([^"]+)"/.exec(attrs);
      const type = typeMatch ? typeMatch[1] : '';
      let value = '';
      if (type === 'inlineStr') {
        const text = /<t[^>]*>([\s\S]*?)<\/t>/.exec(inner);
        value = text ? unescapeXml(text[1]) : '';
      } else {
        const v = /<v>([\s\S]*?)<\/v>/.exec(inner);
        if (type === 's') value = v ? shared[+v[1]] : '';
        else value = v ? unescapeXml(v[1]) : '';
      }
      cells[index] = value || '';
    }
    rows.push(cells);
  }
  return rows;
}

// Every worksheet in the workbook, keyed by its tab name.
// Each sheet is an array of rows; each row an array of cell strings.
export async function readSheets(arrayBuffer) {
  const files = await unzip(arrayBuffer);
  const shared = files['xl/sharedStrings.xml'] ? parseSharedStrings(decode(files['xl/sharedStrings.xml'])) : [];
  const workbook = files['xl/workbook.xml'] ? decode(files['xl/workbook.xml']) : '';
  const rels = files['xl/_rels/workbook.xml.rels'] ? decode(files['xl/_rels/workbook.xml.rels']) : '';
  const targets = {};
  for (const tag of rels.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = /Id="([^"]+)"/.exec(tag[0]);
    const target = /Target="([^"]+)"/.exec(tag[0]);
    if (id && target) targets[id[1]] = target[1];
  }
  const sheets = {};
  for (const tag of workbook.matchAll(/<sheet\b[^>]*>/g)) {
    const name = /name="([^"]+)"/.exec(tag[0]);
    const relId = /r:id="([^"]+)"/.exec(tag[0]);
    if (!name || !relId) continue;
    let target = targets[relId[1]];
    if (!target) continue;
    target = target.replace(/^\//, '');
    const file = files['xl/' + target]
      || files[Object.keys(files).find((n) => n.endsWith('/' + target.split('/').pop()))];
    if (file) sheets[unescapeXml(name[1])] = parseSheet(decode(file), shared);
  }
  return sheets;
}

// The first worksheet only.
export async function readFirstSheet(arrayBuffer) {
  const sheets = await readSheets(arrayBuffer);
  const first = Object.keys(sheets)[0];
  return first ? sheets[first] : [];
}

// Turn rows (first row = headers) into objects, skipping blank rows.
export function rowsToObjects(rows) {
  if (!rows || !rows.length) return [];
  const headers = Array.from(rows[0], (h) => (h || '').trim());
  return rows.slice(1)
    .filter((row) => row.length && row.some((cell) => cell !== '' && cell != null))
    .map((row) => {
      const object = {};
      headers.forEach((key, i) => { object[key] = row[i] !== undefined ? row[i] : ''; });
      return object;
    });
}
