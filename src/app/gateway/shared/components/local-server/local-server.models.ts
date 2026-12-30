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

import { DeviceService } from '@core/public-api';
import { Observable, throwError } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

/** The gateway's connectors page a server page belongs to. */
export interface LocalServerGateway {
  gatewayDeviceId: string;
  connectorName: string;
}

export type ValueScope = 'telemetry' | 'attribute';

/** One value of one device, under the names its connector uses. */
export interface ValueRef {
  device: string;
  scope: ValueScope;
  key: string;
}

/** A device the gateway's connectors have read. */
export interface GatewayDeviceInfo {
  name: string;
  /** Its name in SENTIENT, after a rename. */
  platformName: string;
  connector: string;
  connectorType: string;
  keys: number;
}

export interface GatewayValue {
  scope: ValueScope;
  key: string;
  value: any;
  /** Its device has gone offline since. */
  stale?: boolean;
}

export interface ServerAddress {
  url: string;
  network?: string;
}

export interface ServerNetwork {
  name: string;
  address: string;
}

/** What every server the gateway runs says about itself. */
export interface LocalServerState {
  running: boolean;
  error?: string;
  endpoints?: ServerAddress[];
  /** The gateway runs in a container with a network of its own. */
  container?: boolean;
  networks?: ServerNetwork[];
  clients?: object[];
  writes?: ServerWrite[];
  tags?: number;
  badTags?: string[];
  badTagCount?: number;
  problems?: string[];
}

/** What a client wrote, or tried to. */
export interface ServerWrite {
  ts: number;
  client: string;
  tag: string;
  device: string;
  value: any;
  unit?: string;
  ok: boolean;
  error?: string;
}

export const valueRefId = ({ device, scope, key }: ValueRef): string => JSON.stringify([device, scope, key]);

export const shownValue = (value: any): string =>
  value === null || value === undefined ? '' : typeof value === 'object' ? JSON.stringify(value) : String(value);

/** A gateway RPC; an answer that says it failed is an error. */
export function gatewayCall<T>(deviceService: DeviceService, gatewayDeviceId: string, method: string, params: object = {}): Observable<T> {
  return deviceService.sendTwoWayRpcCommand(gatewayDeviceId, { method, params, timeout: 30000 },
    { ignoreErrors: true, ignoreLoading: true } as any).pipe(
    map((answer: any) => answer?.result ?? answer?.resp ?? answer ?? {}),
    switchMap((body: any) => body.success === false || body.error
      ? throwError(() => new Error(body.error))
      : [body as T])
  );
}

const WRITE_LISTS = ['rpc', 'rpc_methods', 'serverSideRpc'];
const WRITE_NAMES = ['method', 'methodName', 'methodRPC', 'methodFilter', 'tag'];

/** The names of the write methods a connector's configuration has for a device. */
export function writeMethodsOf(config: any, device: string): string[] {
  const found = (node: any, names: Set<string>): Set<string> => {
    if (!node || typeof node !== 'object') {
      return names;
    }
    for (const [key, value] of Object.entries(node)) {
      if (WRITE_LISTS.includes(key) && Array.isArray(value)) {
        for (const entry of value) {
          const name = WRITE_NAMES.map(n => entry?.[n]).find(n => typeof n === 'string' && n);
          if (name) {
            names.add(name);
          }
        }
      } else {
        found(value, names);
      }
    }
    return names;
  };
  const own = (node: any): any => {
    if (!node || typeof node !== 'object') {
      return null;
    }
    if ([node.deviceName, node.deviceInfo?.deviceNameExpression, node.name].includes(device)) {
      return node;
    }
    for (const child of Object.values(node)) {
      const match = own(child);
      if (match) {
        return match;
      }
    }
    return null;
  };
  // A device whose name comes out of an expression is not in there by name.
  return [...found(own(config) ?? config, new Set())];
}

/** Saves a file from the browser. */
export function saveFile(name: string, content: BlobPart, type: string): void {
  const url = URL.createObjectURL(new Blob([content], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = name;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url));
}

export const csvLine = (cells: Array<string | number>): string => cells.map(cell => {
  let text = String(cell ?? '');
  // A spreadsheet would run it as a formula.
  if (/^[=+@\t\r]/.test(text) || /^-\D/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}).join(',');
