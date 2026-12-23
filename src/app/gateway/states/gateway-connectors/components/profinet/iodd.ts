///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///
/// Unless required by applicable law or agreed to in writing, software
/// distributed under the License is distributed on an "AS IS" BASIS,
/// WITHOUT WARRANTIES OR CONDITIONS OF ANY KIND, either express or implied.
/// See the License for the specific language governing permissions and
/// limitations under the License.
///

import { ProfinetIolinkRead, ProfinetKey, ProfinetValueType, ProfinetPlace } from '../../models/public-api';

/**
 * An IO-Link sensor's description file (IODD), as far as its values go:
 * IO-Link Interface and System Specification, "IODD 1.1". Used to name the
 * values in a PROFINET IO-Link master's port, which its GSDML knows only as a
 * block of bytes, and to find those the sensor only gives when asked.
 */

/** One value of the sensor's process data. */
export interface IoddValue {
  /** The IODD's name for it. */
  name: string;
  /** Its place in the process data; undefined when a key cannot hold it. */
  place?: Pick<ProfinetPlace, 'offset' | 'type' | 'bit' | 'length'>;
  gradient?: number;
  offset?: number;
}

/** What the sensor sends, in one of its settings if it has several. */
export interface IoddProcessData {
  /** The setting it applies to, as `Name = value`; empty when there is one only. */
  condition: string;
  /** Octets. */
  length: number;
  values: IoddValue[];
}

/** Values the sensor has but does not send: one read brings them all. */
export interface IoddParameter {
  index: number;
  name: string;
  /** As its description gives it, such as `mm/s`; empty if it does not. */
  unit: string;
  values: IoddValue[];
}

export interface IoddDocument {
  vendorName: string;
  deviceName: string;
  /** Names and product numbers of its variants, to tell the sensor by. */
  products: string[];
  processData: IoddProcessData[];
  parameters: IoddParameter[];
}

type Text = (n: Element | undefined) => string;

/** More than this is a recording or a table, not values to follow. */
const MAX_ARRAY = 32;

const MAX_XML = 20 * 1024 * 1024;

function children(parent: Element | undefined, localName: string): Element[] {
  return parent ? Array.from(parent.children).filter(c => c.localName === localName) : [];
}

function child(parent: Element | undefined, localName: string): Element | undefined {
  return children(parent, localName)[0];
}

function find(parent: Element | undefined, localName: string): Element | undefined {
  return parent ? Array.from(parent.getElementsByTagNameNS('*', localName))[0] : undefined;
}

function num(n: Element | undefined, name: string): number | undefined {
  const v = n?.getAttribute(name);
  return v === null || v === undefined || v.trim() === '' || Number.isNaN(Number(v)) ? undefined : Number(v);
}

/** `RecordT` of `xsi:type="RecordT"`. */
function typeName(n: Element): string {
  return (n.getAttribute('xsi:type') ?? '').split(':').pop();
}

/** Bits of a simple type; undefined for one without a fixed length. */
function bitsOf(t: Element): number | undefined {
  switch (typeName(t)) {
    case 'BooleanT': return 1;
    case 'Float32T': return 32;
    case 'IntegerT':
    case 'UIntegerT': return num(t, 'bitLength');
    case 'StringT':
    case 'OctetStringT': return (num(t, 'fixedLength') ?? 0) * 8 || undefined;
    default: return undefined;
  }
}

/**
 * Where a value lies. IO-Link counts bits from the end of the process data,
 * the last octet's lowest bit being 0; a key counts octets from the start.
 */
function placeOf(t: Element, bitOffset: number, total: number): IoddValue['place'] {
  const bits = bitsOf(t);
  if (!bits || bitOffset + bits > total) {
    return undefined;
  }
  if (typeName(t) === 'BooleanT') {
    return { offset: total / 8 - 1 - Math.floor(bitOffset / 8), type: ProfinetValueType.BOOL, bit: bitOffset % 8 };
  }
  if (bitOffset % 8 || bits % 8) {
    return undefined;
  }
  const offset = (total - bitOffset - bits) / 8;
  switch (typeName(t)) {
    case 'Float32T': return { offset, type: ProfinetValueType.FLOAT32 };
    case 'StringT': return { offset, type: ProfinetValueType.STRING, length: bits / 8 };
    case 'OctetStringT': return { offset, type: ProfinetValueType.BYTES, length: bits / 8 };
    default: {
      const type = `${typeName(t) === 'IntegerT' ? 'int' : 'uint'}${bits}`;
      return [8, 16, 32, 64].includes(bits) ? { offset, type } : undefined;
    }
  }
}

/** Throws an `Error` whose message says what is wrong with the file. */
export function parseIodd(xml: string, parser: DOMParser = new DOMParser()): IoddDocument {
  const doc = parser.parseFromString(xml, 'application/xml');
  if (doc.getElementsByTagName('parsererror').length) {
    throw new Error('not an XML file');
  }
  const root = doc.documentElement;
  if (root?.localName !== 'IODevice') {
    throw new Error(`not an IODD: the document is <${root?.localName}>, not <IODevice>`);
  }
  const texts = new Map<string, string>();
  for (const t of children(find(root, 'PrimaryLanguage'), 'Text')) {
    texts.set(t.getAttribute('id') ?? '', t.getAttribute('value') ?? '');
  }
  const text: Text = n => (texts.get(n?.getAttribute('textId') ?? '') ?? '').replace(/\s+/g, ' ').trim();
  const types = new Map<string, Element>();
  for (const t of children(find(root, 'DatatypeCollection'), 'Datatype')) {
    types.set(t.getAttribute('id') ?? '', t);
  }
  /** `<Datatype>` here, or the one a `<DatatypeRef>` names. */
  const typeOf = (n: Element, own: string): Element | undefined =>
    child(n, own) ?? types.get(child(n, 'DatatypeRef')?.getAttribute('datatypeId') ?? '');

  const scale = (n: Element | undefined) => ({ gradient: num(n, 'gradient'), offset: num(n, 'offset') });
  /** The values in data of a type; `scaleOf` takes a subindex, 0 for the whole. */
  const valuesOf = (type: Element, total: number, name: string,
                    scaleOf: (subindex: number) => Pick<IoddValue, 'gradient' | 'offset'>): IoddValue[] => {
    if (typeName(type) === 'RecordT') {
      return children(type, 'RecordItem').map(item => {
        const simple = typeOf(item, 'SimpleDatatype');
        return {
          name: text(child(item, 'Name')),
          place: simple && placeOf(simple, num(item, 'bitOffset') ?? 0, total),
          ...scaleOf(num(item, 'subindex')),
        };
      });
    }
    if (typeName(type) === 'ArrayT') {
      const simple = typeOf(type, 'SimpleDatatype');
      const each = simple && bitsOf(simple);
      const count = num(type, 'count') ?? 0;
      return each ? Array.from({ length: count }, (_, i) => ({
        name: `${name} ${i + 1}`.trim(),
        place: placeOf(simple, (count - 1 - i) * each, total),
        ...scaleOf(i + 1),
      })) : [];
    }
    return [{ name, place: placeOf(type, 0, total), ...scaleOf(0) }];
  };

  const identity = find(root, 'DeviceIdentity');
  const variants = children(child(identity, 'DeviceVariantCollection'), 'DeviceVariant');
  const shown = children(find(root, 'ProcessDataRefCollection'), 'ProcessDataRef');

  const processData = children(find(root, 'ProcessDataCollection'), 'ProcessData')
    .map((pd): IoddProcessData | undefined => {
      const input = child(pd, 'ProcessDataIn');
      const type = input && typeOf(input, 'Datatype');
      const bits = num(input, 'bitLength');
      if (!type || !bits) {
        return undefined;
      }
      // Bits that do not fill an octet are sent as a whole one.
      const total = Math.ceil(bits / 8) * 8;
      const info = shown.find(r => r.getAttribute('processDataId') === input.getAttribute('id'));
      const values = valuesOf(type, total, text(child(input, 'Name')), subindex => scale(subindex
        ? children(info, 'ProcessDataRecordItemInfo').find(i => num(i, 'subindex') === subindex)
        : child(info, 'ProcessDataInfo')));
      const condition = child(pd, 'Condition');
      const variableId = condition?.getAttribute('variableId');
      const variable = variableId ? Array.from(root.getElementsByTagNameNS('*', 'Variable'))
        .find(v => v.getAttribute('id') === variableId) : undefined;
      const wanted = condition?.getAttribute('value');
      const variableType = variable && typeOf(variable, 'Datatype');
      const choice = children(variableType, 'SingleValue').find(v => v.getAttribute('value') === wanted);
      return {
        condition: condition
          ? `${text(child(variable, 'Name')) || variableId} = ${text(child(choice, 'Name')) || wanted}` : '',
        length: total / 8,
        values,
      };
    })
    .filter((pd): pd is IoddProcessData => !!pd);

  // What the maker's own screens show, with its scaling. A parameter in
  // none of them is not meant for users.
  const menus = find(root, 'MenuCollection');
  const refs = ['VariableRef', 'RecordItemRef'].flatMap(name =>
    menus ? Array.from(menus.getElementsByTagNameNS('*', name)) : []);
  const parameters = children(find(root, 'VariableCollection'), 'Variable').flatMap((v): IoddParameter[] => {
    const id = v.getAttribute('id');
    const type = typeOf(v, 'Datatype');
    const index = num(v, 'index');
    const name = text(child(v, 'Name'));
    const description = text(child(v, 'Description'));
    const shownAs = refs.filter(r => r.getAttribute('variableId') === id);
    if (!type || index === undefined || v.getAttribute('accessRights') !== 'ro' || (menus && !shownAs.length)
      // Reading it starts it afresh.
      || /\bsince (the )?last read/i.test(`${name} ${description}`)
      || (typeName(type) === 'ArrayT' && (num(type, 'count') ?? 0) > MAX_ARRAY)) {
      return [];
    }
    const bits = typeName(type) === 'ArrayT'
      ? (num(type, 'count') ?? 0) * (bitsOf(typeOf(type, 'SimpleDatatype') ?? type) ?? 0)
      : bitsOf(type) ?? num(type, 'bitLength');
    if (!bits) {
      return [];
    }
    const values = valuesOf(type, Math.ceil(bits / 8) * 8, name, subindex => scale(
      shownAs.find(r => (num(r, 'subindex') ?? 0) === subindex)
      ?? shownAs.find(r => r.localName === 'VariableRef')))
      // Texts do not change, and are no time series.
      .filter(value => value.place && ![ProfinetValueType.STRING, ProfinetValueType.BYTES].includes(value.place.type as ProfinetValueType));
    return values.length ? [{ index, name, unit: /^\[([^\]]+)]/.exec(description)?.[1].trim() ?? '', values }] : [];
  });
  // Standard to every IO-Link device: 0 is good, 1 to 4 need attention.
  if (Array.from(root.getElementsByTagNameNS('*', 'StdVariableRef')).some(r => r.getAttribute('id') === 'V_DeviceStatus')) {
    parameters.unshift({
      index: 36, name: 'Device Status', unit: '',
      values: [{ name: 'Device Status', place: { offset: 0, type: ProfinetValueType.UINT8 } }],
    });
  }

  return {
    parameters,
    vendorName: identity?.getAttribute('vendorName') ?? '',
    deviceName: text(child(identity, 'DeviceName')),
    products: variants.flatMap(v => [text(child(v, 'Name')), v.getAttribute('productId') ?? '']).filter(p => p),
    processData,
  };
}

/** A field its maker left without a meaning. */
export function ioddIsSpare(value: IoddValue): boolean {
  return !value.name || /\b(unused|reserved)\b/i.test(value.name);
}

/** The keys other parts of SENTIENT know, by what the value is. */
const KNOWN_KEYS: { key: string; name: RegExp }[] = [
  { key: 'x_rms_vel', name: /^v[- ]?rms\b.*\bx$/i },
  { key: 'y_rms_vel', name: /^v[- ]?rms\b.*\by$/i },
  { key: 'z_rms_vel', name: /^v[- ]?rms\b.*\bz$/i },
  { key: 'temperature', name: /^temp(erature|\.)?$/i },
];

/**
 * The key a value gets until the user names it. Some makers number a field
 * and name what it holds by default (`Value 0 (default: v-RMS: X)`): a
 * measurement is then named by what it holds, a bit by both.
 */
export function ioddSuggestKey(value: IoddValue): string {
  const held = /^(.*?)\s*\(\s*default:\s*(.+?)\s*\)$/i.exec(value.name);
  const bit = value.place?.type === ProfinetValueType.BOOL;
  const name = held && !bit ? held[2] : held ? `${held[1].replace(/^configurable\s+/i, '')} ${held[2]}` : value.name;
  const known = !bit && KNOWN_KEYS.find(k => k.name.test(name));
  return known ? known.key : keyOf(name);
}

/** The key for a parameter's value: `TD - Crest fct. (current)`, `X` gives `crest_factor_x`. */
export function ioddSuggestParameterKey(parameter: IoddParameter, value: IoddValue): string {
  const name = parameter.name
    .replace(/^[A-Z]{2} - /, '')
    .replace(/\(\s*current\s*\)/i, '')
    .replace(/\(\s*(max|min)imum since reset\s*\)/i, '$1')
    .replace(/\bfct\./i, 'factor');
  const own = value.name.startsWith(parameter.name)
    ? name + value.name.slice(parameter.name.length)
    // `Temperature` with `Max. temperature all time` says it once.
    : `${name} ${value.name.toLowerCase().replace(name.trim().toLowerCase(), '')}`;
  return keyOf(own).replace(/(^|_)(max|min)imum(?=_|$)/g, '$1$2');
}

/** The schedule entry that reads these values of a parameter. */
export function ioddRead(parameter: IoddParameter, chosen: { value: IoddValue; key: string; source?: Partial<ProfinetKey> }[],
                         port: { slot: number; subslot: number }, periodSeconds: number): ProfinetIolinkRead {
  return {
    name: parameter.name,
    slot: port.slot,
    subslot: port.subslot,
    index: parameter.index,
    periodSeconds,
    timeseries: chosen.map(({ value, key, source }) =>
      source ? { ...source, key } as ProfinetIolinkRead['timeseries'][number] : { key, ...value.place, ...calibration(value) }),
  };
}

function keyOf(name: string): string {
  return name.normalize('NFKD').replace(/[^A-Za-z0-9]+/g, '_').replace(/^_+|_+$/g, '').toLowerCase() || 'value';
}

function calibration(value: IoddValue): Pick<ProfinetKey, 'multiplier' | 'adder'> {
  return {
    ...(value.gradient !== undefined && value.gradient !== 1 ? { multiplier: value.gradient } : {}),
    ...(value.offset ? { adder: value.offset } : {}),
  };
}

/** A key for `value` in the port at `slot`/`subslot`. */
export function ioddKey(value: IoddValue, key: string, slot: number, subslot: number): ProfinetKey {
  return {
    key,
    slot,
    subslot,
    ...value.place,
    ...calibration(value),
  } as ProfinetKey;
}

/** An IODD's values, small enough to keep with the device: gzip in base64. */
export async function packIodd(doc: IoddDocument): Promise<string> {
  const packed = new Blob([JSON.stringify(doc)]).stream().pipeThrough(new CompressionStream('gzip'));
  const bytes = new Uint8Array(await new Response(packed).arrayBuffer());
  let text = '';
  bytes.forEach(b => text += String.fromCharCode(b));
  return btoa(text);
}

export async function unpackIodd(data: string): Promise<IoddDocument> {
  const bytes = Uint8Array.from(atob(data), c => c.charCodeAt(0));
  const doc = JSON.parse(await new Response(
    new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).text()) as IoddDocument;
  if (!Array.isArray(doc?.processData) || !Array.isArray(doc.parameters) || !Array.isArray(doc.products)) {
    throw new Error('it was not kept in full');
  }
  return doc;
}

/**
 * The IODD's XML from the file as downloaded: the XML itself, or the ZIP
 * that sensor makers offer, which holds it beside pictures and manuals.
 */
export async function readIoddFile(bytes: Uint8Array): Promise<Uint8Array> {
  if (!(bytes[0] === 0x50 && bytes[1] === 0x4B)) {
    return bytes;
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  // The end record: 22 octets, and a comment of up to 65535.
  let end = bytes.length - 22;
  while (end >= 0 && end > bytes.length - 22 - 0x10000 && view.getUint32(end, true) !== 0x06054B50) {
    end--;
  }
  const damaged = () => new Error('the ZIP file is damaged');
  if (end < 0 || view.getUint32(end, true) !== 0x06054B50) {
    throw damaged();
  }
  const found: { name: string; method: number; packed: number; size: number; at: number }[] = [];
  try {
    let at = view.getUint32(end + 16, true);
    for (let n = view.getUint16(end + 10, true); n > 0; n--) {
      if (view.getUint32(at, true) !== 0x02014B50) {
        throw damaged();
      }
      const nameLength = view.getUint16(at + 28, true);
      const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength));
      found.push({
        name,
        method: view.getUint16(at + 10, true),
        packed: view.getUint32(at + 20, true),
        size: view.getUint32(at + 24, true),
        at: view.getUint32(at + 42, true),
      });
      at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true);
    }
    // Beside the IODD, a ZIP may hold its texts in other languages
    // (`…-IODD1.1-de.xml`) and an IODD of the older version 1.0.1.
    const main = found
      .filter(f => /\.xml$/i.test(f.name) && !/__MACOSX|-[a-z]{2}\.xml$/i.test(f.name))
      .sort((a, b) => Number(/IODD1\.1/i.test(b.name)) - Number(/IODD1\.1/i.test(a.name)))[0];
    if (!main) {
      throw new Error('there is no IODD (XML file) in the ZIP file');
    }
    if (main.size > MAX_XML || view.getUint32(main.at, true) !== 0x04034B50) {
      throw damaged();
    }
    const start = main.at + 30 + view.getUint16(main.at + 26, true) + view.getUint16(main.at + 28, true);
    const data = bytes.subarray(start, start + main.packed);
    if (main.method === 0) {
      return data;
    }
    if (main.method !== 8) {
      throw damaged();
    }
    const stream = new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
    const xml = new Uint8Array(await new Response(stream).arrayBuffer());
    if (xml.length !== main.size) {
      throw damaged();
    }
    return xml;
  } catch (e) {
    // Reading past the end, or a stream that does not unpack.
    throw e instanceof RangeError || e instanceof TypeError ? damaged() : e;
  }
}
