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

/** How the gateway reaches the IO-Link master. */
export interface IoLinkConnection {
  host: string;
  port?: number | null;
  tls?: boolean;
  timeoutMs?: number;
  security?: { type: 'anonymous' | 'basic'; username?: string; password?: string };
}

export interface IoLinkKey {
  tag: string;
  /** The gateway's address grammar, `docs/IOLINK.md` there. */
  address: string;
  /** What the sensor calls a setting, shown in the dialog. */
  name?: string;
  multiplier?: number;
  pollPeriod?: number;
  [other: string]: unknown;
}

export interface IoLinkDeviceConfig {
  port: number;
  deviceName: string;
  deviceType: string;
  pollPeriod: number;
  parameterPeriod: number;
  vendorId?: number;
  deviceId?: number;
  /** Shown while the master cannot be asked. */
  sensorModel?: string;
  timeseries: IoLinkKey[];
  attributes: IoLinkKey[];
  attributeUpdates: IoLinkKey[];
  rpc?: unknown[];
  /** Records the raw vibration waveform; 0 = only on request. */
  waveform?: { periodMinutes: number };
  [other: string]: unknown;
}

export interface IoLinkBasicConfig extends IoLinkConnection {
  statusPeriod?: number;
  devices: IoLinkDeviceConfig[];
}

/** One value the sensor gives now. */
export interface IoLinkValue {
  address: string;
  name: string;
  value: unknown;
  unit?: string | null;
}

export type IoLinkPortStatus = 'online' | 'starting' | 'input' | 'output' | 'off' | 'empty' | 'wrongDevice';

export interface IoLinkPort {
  port: number;
  status: IoLinkPortStatus;
  vendorId?: number;
  deviceId?: number;
  vendorName?: string;
  productName?: string;
  serialNumber?: string;
  firmwareRevision?: string;
  /** Whether the master has the sensor's description (IODD). */
  hasDescription?: boolean;
  /** Whether the gateway can record the sensor's vibration waveform. */
  hasWaveform?: boolean;
  values?: IoLinkValue[];
  error?: string;
}

export interface IoLinkScan {
  master: { vendorName?: string; productName?: string; firmwareRevision?: string };
  ports: IoLinkPort[];
}

/** Everything a dialog needs to ask the master through the gateway. */
export interface IoLinkGateway {
  gatewayDeviceId: string;
  connectorName: string;
  /** As typed, so it can be tried before it is saved. */
  connection: IoLinkConnection;
}

export const IOLINK_DEFAULT_POLL_PERIOD = 1000;
export const IOLINK_DEFAULT_PARAMETER_PERIOD = 10000;

export const IOLINK_DEFAULT_WAVEFORM_PERIOD = 60;

/** What Asset Health reads from a vibration sensor, by the keys it knows. */
export const IOLINK_HEALTH_VALUES: { key: string; label: string; unit: string; name: RegExp }[] = [
  { key: 'x_rms_vel', label: 'gateway.iolink-vibration-x', unit: 'mm/s', name: /\bv ?rms\b.*\bx\b/i },
  { key: 'y_rms_vel', label: 'gateway.iolink-vibration-y', unit: 'mm/s', name: /\bv ?rms\b.*\by\b/i },
  { key: 'z_rms_vel', label: 'gateway.iolink-vibration-z', unit: 'mm/s', name: /\bv ?rms\b.*\bz\b/i },
  { key: 'temperature', label: 'gateway.iolink-temperature', unit: '°C', name: /\btemp(erature)?\b/i },
];

/** Whether the sensor is set up for Asset Health. */
export function iolinkForHealth(device: IoLinkDeviceConfig | undefined): boolean {
  return !!device && (!!device.waveform || (device.timeseries ?? []).some(k => /^[xyz]_rms_vel$/.test(k.tag)));
}

/** One call to the connector. A refusal arrives as an `Error` in its words. */
export function iolinkCall<T>(deviceService: DeviceService, gateway: IoLinkGateway, method: string, params: object = {}): Observable<T> {
  return deviceService.sendTwoWayRpcCommand(gateway.gatewayDeviceId, {
    method: `iolink_${method}`,
    params: { connectorName: gateway.connectorName, connection: gateway.connection, ...params },
    timeout: 30000,
  }, { ignoreErrors: true } as any).pipe(
    map((answer: any) => answer?.result ?? answer ?? {}),
    switchMap((body: any) => body.success === false || body.error
      ? throwError(() => new Error(body.error))
      : [body.value as T])
  );
}

/** `Value_0__default__v_RMS__X_` as a person reads it. */
export function iolinkValueName(value: Pick<IoLinkValue, 'name' | 'address'>): string {
  if (value.address === 'input') {
    return 'Switching input (pin 4)';
  }
  if (value.address === 'input2') {
    return 'Switching input (pin 2)';
  }
  return (value.name || '').replace(/_+/g, ' ').replace(/\s*\.\s*/g, ' / ').trim();
}

/** A field its maker left without a meaning. */
export function iolinkIsSpare(value: Pick<IoLinkValue, 'name'>): boolean {
  return /unused|reserved/i.test(value.name || '');
}

/** Measurements first, then the on/off bits, then the spare fields. */
export function iolinkSortValues(values: IoLinkValue[]): IoLinkValue[] {
  const rank = (v: IoLinkValue) => iolinkIsSpare(v) ? 2 : typeof v.value === 'boolean' ? 1 : 0;
  return [...values].sort((a, b) => rank(a) - rank(b));
}

/**
 * The key a value gets until the user names it. Some makers number a field
 * and name what it holds by default (`Value_0__default__v_RMS__X_`): the key
 * is what it holds.
 */
export function iolinkSuggestKey(value: Pick<IoLinkValue, 'name' | 'address'>, taken: string[]): string {
  const base = (value.name || value.address.split(/[:@]/)[0])
    .replace(/^value_*\d+_+default_+(?=.*\p{L})/iu, '').replace(/_+default_+(?=.*\p{L})/iu, '_').replace(/[^\p{L}\p{N}]+/gu, '_').replace(/^_+|_+$/g, '') || 'value';
  let key = base;
  for (let n = 2; taken.includes(key); n++) {
    key = `${base}_${n}`;
  }
  return key;
}

/** A value with the short form of its name, for a list. */
export function iolinkNamedValue(value: IoLinkValue): string {
  return value.name && !/^input2?$/.test(value.address)
    ? `${iolinkSuggestKey(value, []).replace(/_/g, ' ')}: ${iolinkFormatValue(value)}` : iolinkFormatValue(value);
}

export function iolinkFormatValue(value: Pick<IoLinkValue, 'value' | 'unit'> | null | undefined): string {
  if (!value || value.value === null || value.value === undefined) {
    return '';
  }
  const raw = value.value;
  const text = typeof raw === 'number' ? `${Number(raw.toPrecision(5))}`
    : typeof raw === 'boolean' ? (raw ? 'On' : 'Off')
    : typeof raw === 'string' ? raw : JSON.stringify(raw);
  return value.unit ? `${text} ${value.unit}` : text;
}
