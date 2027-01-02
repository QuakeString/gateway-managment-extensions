///
/// Copyright © 2016-2025 The Thingsboard Authors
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

import { ReportStrategyConfig } from '../../../shared/models/public-api';

export enum S7PlcModel {
  S7_200 = 'S7-200',
  S7_200Smart = 'S7-200Smart',
  LOGO = 'LOGO',
  S7_300 = 'S7-300',
  S7_400 = 'S7-400',
  S7_1200 = 'S7-1200',
  S7_1500 = 'S7-1500',
}

export enum S7ValueType {
  BOOL = 'bool',
  UINT8 = 'uint8',
  INT8 = 'int8',
  UINT16 = 'uint16',
  INT16 = 'int16',
  UINT32 = 'uint32',
  INT32 = 'int32',
  FLOAT32 = 'float32',
  FLOAT64 = 'float64',
  STRING = 'string',
  /** S5 timer word: time base and three BCD digits, sent in milliseconds. */
  S5TIME = 's5time',
  /** IEC TIME: 32 bits, sent in milliseconds. */
  TIME = 'time',
}

export interface S7DataKey {
  tag: string;
  address: string;
  valueType?: S7ValueType;
  /** Calibration — `modifier` (one of multiply / divide / add /
   *  subtract) and `scaling` (2-point linear) are mutually exclusive
   *  in the UI; both absent means the raw value is reported as-is.
   *  Exactly one of `multiplier` / `divider` / `adder` / `subtractor`
   *  is set when modifier mode is active. Matches the shape used by
   *  Modbus / Ethernet-IP so the data-keys panel stays consistent
   *  across connectors. */
  multiplier?: number;
  divider?: number;
  adder?: number;
  subtractor?: number;
  scaling?: S7Scaling;
  reportStrategy?: ReportStrategyConfig;
}

export interface S7Scaling {
  rawMin: number;
  rawMax: number;
  engMin: number;
  engMax: number;
}

export interface S7RpcConfig {
  method: string;
  address: string;
  valueType?: S7ValueType;
  operation: 'read' | 'write';
}

export interface S7RedundancyConfig {
  enabled: boolean;
  standbyHost: string;
  standbyPort: number;
  standbyRack: number;
  standbySlot: number;
  heartbeatIntervalMs: number;
  heartbeatTimeoutMs: number;
  failureThreshold: number;
}

export const S7_REDUNDANCY_CAPABLE_MODELS: Set<S7PlcModel> = new Set([
  S7PlcModel.S7_300,
  S7PlcModel.S7_400,
  S7PlcModel.S7_1500,
]);

export interface TimeSyncConfig {
  enabled: boolean;
  intervalSec?: number;
  targetReference?: string;   // IEC 61850 only
}

/** S7CommPlus (S7-1200/1500 over TLS, by tag name) or classic S7comm (PUT/GET). */
export enum S7Protocol {
  S7COMM = 's7comm',
  S7COMMPLUS = 's7commplus',
}

export const S7_PLUS_CAPABLE_MODELS: Set<S7PlcModel> = new Set([
  S7PlcModel.S7_1200,
  S7PlcModel.S7_1500,
]);

export interface S7TlsConfig {
  enabled: boolean;
  /** PEM of the CA (or the PLC's own certificate). */
  caCertificate?: string;
  /** SHA-256 of the PLC's certificate. */
  certificateFingerprint?: string;
}

export interface S7DeviceConfig {
  deviceName: string;
  deviceType: string;
  host: string;
  port: number;
  rack: number;
  slot: number;
  model: S7PlcModel;
  pollPeriod: number;
  connectAttemptCount: number;
  waitAfterFailedAttemptsMs: number;
  reportStrategy?: ReportStrategyConfig;
  redundancy?: S7RedundancyConfig;
  timeSync?: TimeSyncConfig;
  timeseries: S7DataKey[];
  attributes: S7DataKey[];
  attributeUpdates: S7DataKey[];
  rpc: S7RpcConfig[];
  protocol?: S7Protocol;
  tls?: S7TlsConfig;
  password?: string;
  username?: string;
  /** S7CommPlus: how often the PLC samples subscribed tags, ms (gateway default 100). */
  subscriptionCycleMs?: number;
  /** S7CommPlus: how often the gateway checks for a program change, ms (gateway default 30000). */
  programCheckMs?: number;
  /** S7CommPlus: open the session the way TIA Portal does rather than as an HMI. */
  engineeringSession?: boolean;
  /** S7CommPlus: send the PLC's identity and RUN/STOP as attributes (gateway default true). */
  plcInfo?: boolean;
  /** S7CommPlus: how often RUN/STOP is checked, ms (gateway default 5000). */
  stateCheckMs?: number;
  /** S7CommPlus: raise the PLC's own alarms on the device (gateway default off). */
  plcAlarms?: S7AlarmsConfig;
}

export type S7AlarmSeverity = 'CRITICAL' | 'MAJOR' | 'MINOR' | 'WARNING' | 'INDETERMINATE';

export interface S7AlarmsConfig {
  enabled: boolean;
  /** The PLC's alarms carry no severity SENTIENT knows (gateway default MAJOR). */
  severity?: S7AlarmSeverity;
  /** Windows language id of the alarm texts; without it English, then any. */
  language?: number;
}

export interface S7BasicConfig {
  devices: S7DeviceConfig[];
}

export enum S7ValueKey {
  TIMESERIES = 'timeseries',
  ATTRIBUTES = 'attributes',
  ATTRIBUTES_UPDATES = 'attributeUpdates',
  RPC = 'rpc',
}
