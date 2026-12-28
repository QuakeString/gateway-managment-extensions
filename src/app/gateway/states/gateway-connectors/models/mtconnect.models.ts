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

import { Observable, throwError } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
import { DeviceService } from '@core/public-api';

/** How the gateway reaches an MTConnect agent. */
export interface MtConnectConnection {
  url: string;
  security?: { type: 'anonymous' | 'basic'; username?: string; password?: string };
  sslVerify?: boolean;
  timeoutMs?: number;
}

export interface MtConnectKey {
  tag: string;
  /** The gateway's address grammar, `docs/MTCONNECT.md` there. */
  address: string;
  multiplier?: number;
  [other: string]: unknown;
}

export type MtConnectSeverity = 'CRITICAL' | 'MAJOR' | 'MINOR' | 'WARNING' | 'INDETERMINATE';

export interface MtConnectAlarms {
  enabled: boolean;
  warnings?: boolean;
  /** Of a fault. */
  severity?: MtConnectSeverity;
}

export interface MtConnectDeviceConfig extends MtConnectConnection {
  /** The machine's uuid and name at the agent. */
  machine: string;
  machineName: string;
  deviceName: string;
  deviceType: string;
  pollPeriod: number;
  alarms?: MtConnectAlarms;
  timeseries: MtConnectKey[];
  attributes: MtConnectKey[];
  rpc?: unknown[];
  [other: string]: unknown;
}

export interface MtConnectBasicConfig {
  devices: MtConnectDeviceConfig[];
}

/** A machine as its agent describes it. */
export interface MtConnectMachine {
  machine: string;
  machineName: string;
  manufacturer?: string | null;
  model?: string | null;
  serialNumber?: string | null;
}

/** One value a machine can give. */
export interface MtConnectValue {
  address: string;
  value?: unknown;
  name?: string;
  /** An axis of a position, or an entry of a data set. */
  part?: string;
  category?: 'DERIVED' | 'SAMPLE' | 'EVENT' | 'CONDITION';
  type?: string;
  subType?: string;
  unit?: string;
  component?: string;
  componentName?: string;
}

export const MTCONNECT_DEFAULT_PORT = 5000;
export const MTCONNECT_DEFAULT_POLL_PERIOD = 1000;
export const MTCONNECT_DEFAULT_TIMEOUT = 5000;
export const MTCONNECT_DEFAULT_ALARMS: MtConnectAlarms = { enabled: false, warnings: false, severity: 'MAJOR' };

/** A feed rate is in mm/s in the standard, and in mm/min on every machine. */
const PER_MINUTE = 60;

/**
 * What a machine that is set up for the first time sends: the keys an OEE
 * dashboard needs, by the names the Fanuc connector gives them. Of each, the
 * first item with the first sub-type that the machine has.
 */
const STANDARD_KEYS: { tag: string; address?: string; type?: string[]; subTypes?: string[] }[] = [
  { tag: 'machineState', address: '@state' },
  { tag: 'alarmActive', address: '@alarmActive' },
  { tag: 'alarmCount', address: '@alarmCount' },
  { tag: 'alarm', address: '@alarm' },
  { tag: 'mode', type: ['CONTROLLER_MODE'] },
  { tag: 'runStatus', type: ['EXECUTION'] },
  { tag: 'emergency', type: ['EMERGENCY_STOP'] },
  { tag: 'programNumber', type: ['PROGRAM'], subTypes: ['MAIN', '', 'ACTIVE'] },
  { tag: 'partsCount', type: ['PART_COUNT'], subTypes: ['ALL', '', 'COMPLETE', 'GOOD'] },
  { tag: 'toolNumber', type: ['TOOL_NUMBER', 'TOOL_ID', 'TOOL_ASSET_ID'] },
  { tag: 'spindleSpeed', type: ['ROTARY_VELOCITY', 'SPINDLE_SPEED'], subTypes: ['ACTUAL', ''] },
  { tag: 'feedRate', type: ['PATH_FEEDRATE'], subTypes: ['ACTUAL', ''] },
];

/** The standard keys this machine has, by address. */
export function mtconnectStandardKeys(values: MtConnectValue[]): Map<string, Partial<MtConnectKey> & { tag: string }> {
  const keys = new Map<string, Partial<MtConnectKey> & { tag: string }>();
  for (const { tag, address, type, subTypes } of STANDARD_KEYS) {
    const items = address ? values.filter(v => v.address === address)
      : type.flatMap(t => values.filter(v => v.type === t && !v.part));
    const item = subTypes
      ? subTypes.map(sub => items.find(v => (v.subType ?? '') === sub)).find(Boolean)
      : items[0];
    if (item) {
      keys.set(item.address, { tag, ...(tag === 'feedRate' && item.unit === 'MILLIMETER/SECOND' ? { multiplier: PER_MINUTE } : {}) });
    }
  }
  return keys;
}

const UNITS: Record<string, string> = {
  AMPERE: 'A', AMPERE_HOUR: 'Ah', BAR: 'bar', CELSIUS: '°C', COUNT: '', 'CUBIC_MILLIMETER/SECOND': 'mm³/s', DECIBEL: 'dB',
  DEGREE: '°', 'DEGREE/SECOND': '°/s', DEGREE_3D: '°', HERTZ: 'Hz', JOULE: 'J', KILOGRAM: 'kg', KILOWATT: 'kW', LITER: 'l',
  'LITER/SECOND': 'l/s', MICROMETER: 'µm', MILLIMETER: 'mm', 'MILLIMETER/SECOND': 'mm/s', MILLIMETER_3D: 'mm', NEWTON: 'N',
  NEWTON_METER: 'Nm', PASCAL: 'Pa', PERCENT: '%', PH: 'pH', 'REVOLUTION/MINUTE': 'rpm', 'REVOLUTION/SECOND': '1/s', SECOND: 's',
  VOLT: 'V', VOLT_AMPERE: 'VA', VOLT_AMPERE_REACTIVE: 'var', WATT: 'W', WATT_SECOND: 'Ws',
};

function unitOf(unit: string | undefined, multiplier?: number): string {
  if (unit === 'MILLIMETER/SECOND' && multiplier === PER_MINUTE) {
    return 'mm/min';
  }
  return !unit || multiplier ? '' : UNITS[unit] ?? unit.toLowerCase().replace(/_/g, ' ');
}

/** The value as a person reads it, calibrated as its key says. */
export function mtconnectFormat(value: Pick<MtConnectValue, 'value' | 'unit'>, multiplier?: number): string {
  const { value: raw, unit } = value;
  if (raw === null || raw === undefined || raw === '') {
    return '';
  }
  const text = (v: unknown): string => typeof v === 'number' ? `${Number((v * (multiplier || 1)).toPrecision(6))}`
    : Array.isArray(v) ? v.map(text).join('  ') : typeof v === 'object' ? JSON.stringify(v) : `${v}`;
  const shown = unitOf(unit, multiplier);
  return typeof raw === 'boolean' ? (raw ? 'Yes' : 'No') : shown ? `${text(raw)} ${shown}` : text(raw);
}

/** `ROTARY_VELOCITY` as `Rotary velocity`; `Linear` stays. */
function words(name: string): string {
  const text = name.replace(/^x:/i, '').replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ').toLowerCase();
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** What the value is, in the words of the standard. */
export function mtconnectLabel(value: MtConnectValue): string {
  const label = words(value.type ?? value.address) + (value.subType ? `, ${words(value.subType).toLowerCase()}` : '');
  return value.part ? `${label} ${value.part}` : label;
}

/** Where on the machine it is measured, with the machine's own name for it. */
export function mtconnectPlace(value: MtConnectValue): string {
  const component = value.component && value.component !== 'Device' ? words(value.component) : '';
  const place = [component, value.componentName && value.componentName.toLowerCase() !== component.toLowerCase()
    ? value.componentName : ''].filter(Boolean).join(' ');
  return [place, value.name].filter(Boolean).join(' · ');
}

/** The key a value gets until the user names it. */
export function mtconnectSuggestKey(value: MtConnectValue, taken: Set<string>): string {
  const base = [value.name || value.address.split('[')[0], value.part].filter(Boolean).join('_')
    .replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'value';
  let key = base;
  for (let n = 2; taken.has(key); n++) {
    key = `${base}_${n}`;
  }
  return key;
}

/** `Mazak INTEGREX i-200`, or the name it has at the agent. */
export function mtconnectMachineModel(machine: MtConnectMachine): string {
  const { manufacturer, model } = machine;
  return !manufacturer || model?.toLowerCase().startsWith(manufacturer.toLowerCase()) ? model || ''
    : [manufacturer, model].filter(Boolean).join(' ');
}

export function mtconnectConnection(config: Partial<MtConnectConnection>): MtConnectConnection {
  return {
    url: (config.url ?? '').trim(),
    security: config.security?.type === 'basic' ? { ...config.security } : { type: 'anonymous' },
    sslVerify: !!config.sslVerify,
    timeoutMs: config.timeoutMs || MTCONNECT_DEFAULT_TIMEOUT,
  };
}

/** Everything needed to ask an agent through the gateway. */
export interface MtConnectGateway {
  gatewayDeviceId: string;
  connectorName: string;
}

/** One call to the connector. A refusal arrives as an `Error` in its words. */
export function mtconnectCall<T>(deviceService: DeviceService, gateway: MtConnectGateway, method: string, params: object): Observable<T> {
  return deviceService.sendTwoWayRpcCommand(gateway.gatewayDeviceId, {
    method: `mtconnect_${method}`,
    params: { connectorName: gateway.connectorName, ...params },
    timeout: 30000,
  }, { ignoreErrors: true, ignoreLoading: true } as any).pipe(
    map((answer: any) => answer?.result ?? answer ?? {}),
    switchMap((body: any) => body.success === false || body.error
      ? throwError(() => new Error(body.error))
      : [body.value as T])
  );
}
