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

import { AbstractControl, ValidationErrors } from '@angular/forms';
import {
  ConnectorBaseConfig_v3_5_2,
  ConnectorBaseConfig_v3_6,
  ConnectorBaseConfig_v3_6_2,
  ConnectorBaseConfig_v3_7_2,
  ConnectorLegacyConfig
} from '../../states/gateway-connectors/models/public-api';
import { ConfigurationModes, ReportStrategyConfig } from './report-strategy.models';

export const jsonRequired = (control: AbstractControl): ValidationErrors | null => !control.value ? {required: true} : null;

export enum GatewayLogLevel {
  NONE = 'NONE',
  CRITICAL = 'CRITICAL',
  ERROR = 'ERROR',
  WARNING = 'WARNING',
  INFO = 'INFO',
  DEBUG = 'DEBUG',
  TRACE = 'TRACE'
}

export enum GatewayVersion {
  v4_24_0 = '4.24.0',
  v4_22_0 = '4.22.0',
  v4_19_0 = '4.19.0',
  v4_8_0 = '4.8.0',
  v4_5_0 = '4.5.0',
  v4_4_0 = '4.4.0',
  v4_3_0 = '4.3.0',
  v3_7_3 = '3.7.3',
  v3_7_2 = '3.7.2',
  v3_7_0 = '3.7',
  v3_6_3 = '3.6.3',
  v3_6_2 = '3.6.2',
  v3_6_0 = '3.6',
  v3_5_2 = '3.5.2',
  Legacy = 'legacy'
}

export enum ConnectorType {
  MODBUS = 'modbus',
  OPCUA = 'opcua',
  S7 = 's7',
  ADS = 'ads',
  ETHERCAT = 'ethercat',
  FINS = 'fins',
  FOCAS = 'focas',
  DNP3 = 'dnp3',
  PROFINET = 'profinet',
  IOLINK = 'iolink',
  MTCONNECT = 'mtconnect',
  ONVIF = 'onvif',
  MCPROTOCOL = 'mcprotocol',
  IEC61850 = 'iec61850',
  ETHERNET_IP = 'ethernet_ip',
  MQTT = 'mqtt',
  BACNET = 'bacnet',
  REST = 'rest',
  SOCKET = 'socket',
  KNX = 'knx',
  BLE = 'ble',
  REQUEST = 'request',
  CAN = 'can',
  GRPC = 'grpc',
  ODBC = 'odbc',
  SNMP = 'snmp',
  FTP = 'ftp',
  XMPP = 'xmpp',
  OCPP = 'ocpp',
  CUSTOM = 'custom',
}

export const GatewayConnectorDefaultTypesTranslatesMap = new Map<ConnectorType, string>([
  [ConnectorType.MODBUS, 'MODBUS'],
  [ConnectorType.OPCUA, 'OPC UA'],
  [ConnectorType.S7, 'SIEMENS S7'],
  [ConnectorType.ADS, 'BECKHOFF ADS'],
  [ConnectorType.ETHERCAT, 'EtherCAT'],
  [ConnectorType.FINS, 'OMRON FINS'],
  [ConnectorType.FOCAS, 'FANUC FOCAS'],
  [ConnectorType.DNP3, 'DNP3'],
  [ConnectorType.PROFINET, 'PROFINET'],
  [ConnectorType.IOLINK, 'IO-Link Master'],
  [ConnectorType.MTCONNECT, 'MTConnect (CNC)'],
  [ConnectorType.ONVIF, 'ONVIF cameras'],
  [ConnectorType.MCPROTOCOL, 'Mitsubishi MC Protocol'],
  [ConnectorType.IEC61850, 'IEC 61850'],
  [ConnectorType.ETHERNET_IP, 'ETHERNET/IP'],
  [ConnectorType.MQTT, 'MQTT'],
  [ConnectorType.BACNET, 'BACNET'],
  [ConnectorType.REST, 'REST'],
  [ConnectorType.SOCKET, 'SOCKET'],
  [ConnectorType.KNX, 'KNX'],
  [ConnectorType.BLE, 'BLE'],
  [ConnectorType.REQUEST, 'REQUEST'],
  [ConnectorType.CAN, 'CAN'],
  [ConnectorType.GRPC, 'GRPC'],
  [ConnectorType.ODBC, 'ODBC'],
  [ConnectorType.SNMP, 'SNMP'],
  [ConnectorType.FTP, 'FTP'],
  [ConnectorType.XMPP, 'XMPP'],
  [ConnectorType.OCPP, 'OCPP'],
  [ConnectorType.CUSTOM, 'CUSTOM'],
]);

// The first entry at or below the gateway's version wins. DNP3 exists in the
// Rust gateway from 4.3.0 (sentient-gateway-rs `docs/DNP3_PLAN.md`), PROFINET
// from 4.8.0 (`docs/PROFINET_PLAN.md`), IO-Link from 4.19.0 (`docs/IOLINK.md`),
// MTConnect from 4.22.0 (`docs/MTCONNECT.md`), ONVIF from 4.24.0 (`docs/ONVIF.md`).
const connectorTypesWithout = (...missing: ConnectorType[]): ConnectorType[] =>
  Object.values(ConnectorType).filter(type => !missing.includes(type));

export const ConnectorsTypesByVersion = new Map<GatewayVersion, ConnectorType[]>([
  [GatewayVersion.v4_24_0, connectorTypesWithout()],
  [GatewayVersion.v4_22_0, connectorTypesWithout(ConnectorType.ONVIF)],
  [GatewayVersion.v4_19_0, connectorTypesWithout(ConnectorType.ONVIF, ConnectorType.MTCONNECT)],
  [GatewayVersion.v4_8_0, connectorTypesWithout(ConnectorType.ONVIF, ConnectorType.MTCONNECT, ConnectorType.IOLINK)],
  [GatewayVersion.v4_3_0, connectorTypesWithout(ConnectorType.ONVIF, ConnectorType.MTCONNECT, ConnectorType.IOLINK, ConnectorType.PROFINET)],
  [GatewayVersion.v3_7_0, connectorTypesWithout(ConnectorType.ONVIF, ConnectorType.MTCONNECT, ConnectorType.IOLINK, ConnectorType.PROFINET, ConnectorType.DNP3)],
  [GatewayVersion.Legacy, connectorTypesWithout(ConnectorType.ONVIF, ConnectorType.MTCONNECT, ConnectorType.IOLINK, ConnectorType.PROFINET, ConnectorType.DNP3, ConnectorType.KNX)],
]);

export type ConnectorBaseConfig = ConnectorLegacyConfig
  | ConnectorBaseConfig_v3_7_2
  | ConnectorBaseConfig_v3_6_2
  | ConnectorBaseConfig_v3_6
  | ConnectorBaseConfig_v3_5_2;

export interface GatewayConnector<BaseConfig = ConnectorBaseConfig> extends GatewayConnectorBase {
  configurationJson: BaseConfig;
  basicConfig?: BaseConfig;
}

export interface GatewayConnectorBase {
  name: string;
  type: ConnectorType;
  configuration?: string;
  logLevel: string;
  key?: string;
  class?: string;
  mode?: ConfigurationModes;
  configVersion?: string;
  reportStrategy?: ReportStrategyConfig;
  sendDataOnlyOnChange?: boolean;
  enableRemoteLogging?: boolean;
  ts?: number;
}

export interface GatewayVersionedDefaultConfig {
  legacy: GatewayConnector<ConnectorLegacyConfig>;
  '3.5.2'?: GatewayConnector<ConnectorBaseConfig_v3_5_2>;
  '3.6'?: GatewayConnector<ConnectorBaseConfig_v3_6>;
  '3.6.2'?: GatewayConnector<ConnectorBaseConfig_v3_6_2>;
}

export interface Attribute {
  key: string;
  type: string;
  value: string;
}

export interface Timeseries {
  key: string;
  type: string;
  value: string;
}

export enum SocketEncoding {
  UTF8 = 'utf-8',
  HEX = 'hex',
  UTF16 = 'utf-16',
  UTF32 = 'utf-32',
  UTF16BE = 'utf-16-be',
  UTF16LE = 'utf-16-le',
  UTF32BE = 'utf-32-be',
  UTF32LE = 'utf-32-le',
}

export interface GatewayConfigCommand {
  attributeOnGateway: string;
  command: string;
  timeout: number;
  installCmd?: string;
}

export enum HTTPMethods {
  DELETE = 'DELETE',
  GET = 'GET',
  HEAD = 'HEAD',
  OPTIONS = 'OPTIONS',
  PATCH = 'PATCH',
  POST = 'POST',
  PUT = 'PUT',
}
