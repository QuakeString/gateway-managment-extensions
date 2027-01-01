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

/** One camera of the ONVIF connector (sentient-gateway-rs `docs/ONVIF.md`). */
export interface OnvifDeviceConfig {
  deviceName: string;
  deviceType?: string;
  /** `10.2.0.15`, `10.2.0.15:8000` or the device service URL. */
  address: string;
  username?: string;
  password?: string;
  events?: boolean;
  allEvents?: boolean;
  ptz?: boolean;
  [key: string]: unknown;
}

export interface OnvifBasicConfig {
  devices: OnvifDeviceConfig[];
}

/** What `onvif_scan` found. */
export interface OnvifFound {
  ip: string;
  xaddrs: string[];
  name?: string;
  hardware?: string;
  location?: string;
  kind: 'camera' | 'nvr';
}

export interface OnvifGateway {
  gatewayDeviceId: string;
  connectorName: string;
}

/** The address to save for a found camera: its device service URL when it gave one. */
export const onvifAddressOf = (found: OnvifFound): string => found.xaddrs?.find(x => x.startsWith('http')) ?? found.ip;

/** The host part of an address, to tell whether a found camera is set up already. */
export const onvifHostOf = (address: string): string =>
  (address ?? '').trim().replace(/^https?:\/\//, '').split(/[/:]/)[0].toLowerCase();

/** Searches the gateway's networks and `ranges` for ONVIF cameras. */
export function onvifScan(deviceService: DeviceService, gateway: OnvifGateway, ranges: string[], seconds = 4): Observable<OnvifFound[]> {
  return deviceService.sendTwoWayRpcCommand(gateway.gatewayDeviceId, {
    method: 'onvif_scan',
    params: { connectorName: gateway.connectorName, ranges, seconds },
    timeout: (seconds + 20) * 1000,
  }, { ignoreErrors: true, ignoreLoading: true } as any).pipe(
    map((answer: any) => answer?.result ?? answer ?? {}),
    switchMap((body: any) => body.success === false || body.error
      ? throwError(() => new Error(body.error))
      : [(body.found ?? []) as OnvifFound[]])
  );
}
