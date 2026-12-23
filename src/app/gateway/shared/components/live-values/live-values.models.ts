///
/// Copyright © 2016-2026 The SENTIENT Authors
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

/**
 * Live values in the key spreadsheet: what the gateway already sends to
 * SENTIENT for a key, shown beside the key. Nothing extra is read from the
 * device.
 */

/** Where a list's values land in SENTIENT. */
export type LiveValuesScope = 'timeseries' | 'attributes';

/** What a device or mapping dialog tells its keys panel about its device. */
export interface LiveValuesSource {
  scope: LiveValuesScope;
  /** Name of the list in the saved configuration, e.g. `timeseries`. */
  listKey: string;
  /** The device's name, or the expression that builds the names. */
  device: string;
  /** What `device` is: a name; a template with `${…}` parts between fixed
   *  text; or a rule whose text says nothing about the names (a topic
   *  pattern, a node id). */
  deviceKind: 'name' | 'template' | 'rule';
}

/** The connector page the open dialog belongs to. */
export interface ConnectorSnapshot {
  gatewayId: string;
  connectorName: string;
  enabled: boolean;
  /** The configuration as last saved. */
  savedConfig: any;
}

export interface LiveDevice {
  id: string;
  name: string;
}

export interface LiveValue {
  value: any;
  ts: number;
  /** Counts value changes since the sheet opened; drives the short tint. */
  changes: number;
}

/** How a row relates to the saved settings. */
export interface LiveRowState {
  kind: 'saved' | 'edited' | 'new' | 'dynamic';
  /** The key whose value the row shows. */
  valueKey: string;
  /** Address in the saved settings, for an edited row. */
  savedAddress?: string;
  /** The saved settings hold this device's list. */
  inSavedConfig: boolean;
}

export interface LiveCell {
  text: string;
  updated: string;
  style: '' | 'st-live-old' | 'st-live-wait' | 'st-live-edited' | 'st-live-none';
  changes: number;
  tip: string;
  updatedTip: string;
}

/** Scope of a list by its name in the configuration; null for lists that
 *  write to the device (RPC, attribute updates) and SNMP notifications. */
export const liveScopeOf = (listKey: string): LiveValuesScope | null => {
  switch (listKey) {
    case 'timeseries':
    case 'telemetry':
      return 'timeseries';
    case 'attributes':
      return 'attributes';
    default:
      return null;
  }
};

/** The source for a device dialog, where the device has a plain name. */
export function liveValuesOfDevice(listKey: string, deviceName: string): LiveValuesSource | null {
  const scope = liveScopeOf(listKey);
  return scope && { scope, listKey, device: (deviceName ?? '').trim(), deviceKind: 'name' };
}

const BYTE_SLICE = /\[-?\d*:-?\d*\]/;
const TEMPLATE_PART = /\$\{[^}]*\}|\[-?\d*:-?\d*\]/;

/** The source for a mapping (OPC UA, MQTT, REST), whose device name may be
 *  built from the received data and so stand for several devices. */
export function liveValuesOfMapping(listKey: string, deviceInfo: any): LiveValuesSource | null {
  const scope = liveScopeOf(listKey);
  if (!scope) {
    return null;
  }
  const device = String(deviceInfo?.deviceNameExpression ?? '').trim();
  const from = deviceInfo?.deviceNameExpressionSource;
  let deviceKind: LiveValuesSource['deviceKind'] = 'rule';
  if (from === 'constant') {
    deviceKind = 'name';
  } else if (device.includes('${') || (from !== 'topic' && BYTE_SLICE.test(device))) {
    deviceKind = 'template';
  } else if (from === 'message' || from === 'request') {
    deviceKind = 'name';   // text without an expression is used as it is
  }
  return { scope, listKey, device, deviceKind };
}

/** Whether a template can produce this device name: `Pump ${Number}` can
 *  give "Pump 3", not "Fan 3". */
export function templateMatches(template: string, name: string): boolean {
  const pattern = template.split(TEMPLATE_PART)
    .map(text => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'))
    .join('.+');
  return new RegExp(`^${pattern}$`).test(name);
}

/** The name an entry's value arrives under. */
export const entryName = (entry: any): string => String(entry?.tag ?? entry?.key ?? '').trim();

/** Where an entry reads from, as the sheet shows it; empty when it takes
 *  more than one field to say it. */
export const entryAddress = (entry: any): string => {
  const address = [entry?.address, entry?.plcTag, entry?.reference, entry?.oid, entry?.value]
    .find(part => typeof part === 'string' || typeof part === 'number');
  return address === undefined ? '' : String(address);
};

/** Fields that do not change what a value is. */
const NEUTRAL_FIELDS = new Set(['id', 'reportStrategy']);

const canonical = (value: any): string => {
  if (value === null || value === undefined) return '';
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  if (typeof value === 'object') {
    return `{${Object.keys(value).sort().map(k => `${k}:${canonical(value[k])}`).join(',')}}`;
  }
  return String(value);
};

/** Compared to tell whether a row was edited since the panel opened. */
export const entryFingerprint = (entry: any): string =>
  canonical(Object.fromEntries(Object.entries(entry ?? {}).filter(([k]) => !NEUTRAL_FIELDS.has(k))));

/** Same settings in every field both sides have: an older configuration
 *  names some fields differently, which is not an edit. */
export const sameSettings = (saved: any, current: any): boolean =>
  Object.keys(saved ?? {}).every(k => NEUTRAL_FIELDS.has(k) || !(k in (current ?? {}))
    || canonical(saved[k]) === canonical(current[k]));

const DEVICE_FIELDS = ['deviceName', 'deviceNameExpression', 'deviceNamePattern',
  'deviceNameJsonExpression', 'deviceNameTopicExpression'];

/** The saved list(s) of one device or mapping, by key name; null when the
 *  saved configuration does not hold it. */
export function savedEntries(config: any, source: LiveValuesSource): Map<string, any[]> | null {
  let found: Map<string, any[]> | null = null;
  const walk = (node: any): void => {
    if (!node || typeof node !== 'object') return;
    if (Array.isArray(node)) {
      node.forEach(walk);
      return;
    }
    const named = DEVICE_FIELDS.some(f => {
      const name = node[f] ?? node.deviceInfo?.[f];
      return typeof name === 'string' && name.trim() === source.device;
    });
    if (named && source.device) {
      const list = node[source.listKey];
      found = found ?? new Map();
      (Array.isArray(list) ? list : []).forEach(entry => {
        const name = entryName(entry);
        found.set(name, [...(found.get(name) ?? []), entry]);
      });
      return;
    }
    Object.values(node).forEach(walk);
  };
  walk(config);
  return found;
}
