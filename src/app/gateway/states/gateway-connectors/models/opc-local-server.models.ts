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

import { ServerAddress, ServerNetwork, ServerWrite, ValueRef } from '../../../shared/public-api';

/** The first gateway version with the OPC UA server (`docs/OPCUA_SERVER.md` in sentient-gateway-rs). */
export const OPC_LOCAL_SERVER_VERSION = '4.23.0';

export type OpcServerDataType = 'Boolean' | 'Int16' | 'UInt16' | 'Int32' | 'UInt32' | 'Int64' | 'UInt64' | 'Float' | 'Double' | 'String';

export const OPC_SERVER_DATA_TYPES: OpcServerDataType[] =
  ['Boolean', 'Int16', 'UInt16', 'Int32', 'UInt32', 'Int64', 'UInt64', 'Float', 'Double', 'String'];

export const isNumericType = (type: OpcServerDataType): boolean => type !== 'Boolean' && type !== 'String';

/** The namespace index of every tag. */
export const OPC_SERVER_NAMESPACE = 2;

export interface OpcServerTag extends ValueRef {
  name?: string;
  nodeId?: string;
  dataType: OpcServerDataType;
  unit?: string;
  description?: string;
  maxAgeSeconds?: number;
  access: 'read' | 'readWrite';
  writeMethod?: string;
  min?: number;
  max?: number;
}

export interface OpcServerUser {
  username: string;
  password: string;
}

/** `localServer` of an OPC UA connector: the server the gateway itself runs. */
export interface OpcLocalServer {
  enabled: boolean;
  server?: {
    bindAddress?: string;
    port?: number;
    advertisedAddress?: string;
    minSamplingIntervalMs?: number;
    maxClients?: number;
  };
  security?: {
    policies?: string[];
    unencrypted?: boolean;
    anonymous?: boolean;
    users?: OpcServerUser[];
  };
  offlineValue?: 'last' | 'none';
  maxAgeSeconds?: number;
  tags?: OpcServerTag[];
  autoDevices?: string[];
}

export interface OpcServerCertificate {
  name: string;
  thumbprint: string;
  /** ms since the epoch. */
  validTo?: number;
  /** When it was first seen, ms since the epoch. */
  seen?: number;
}

export interface OpcServerClient {
  id: number;
  name: string;
  uri?: string;
  user?: string;
  security?: string;
  connected: number;
  tags: number;
}

/** What the gateway reports as `opcua_server_state_<connector name>`. */
export interface OpcServerState {
  running: boolean;
  error?: string;
  endpoints?: ServerAddress[];
  /** The gateway runs in a container with a network of its own. */
  container?: boolean;
  networks?: ServerNetwork[];
  certificate?: OpcServerCertificate;
  certificates?: { trusted?: OpcServerCertificate[]; waiting?: OpcServerCertificate[]; refused?: OpcServerCertificate[] };
  clients?: OpcServerClient[];
  writes?: ServerWrite[];
  tags?: number;
  badTags?: string[];
  badTagCount?: number;
  problems?: string[];
}

export const opcTagIdentifier = ({ nodeId, device, scope, key }: OpcServerTag): string =>
  nodeId || (scope === 'attribute' ? `${device}/attributes/${key}` : `${device}/${key}`);

export const opcTagNodeId = (tag: OpcServerTag): string => `ns=${OPC_SERVER_NAMESPACE};s=${opcTagIdentifier(tag)}`;

export const opcTagName = (tag: OpcServerTag): string => tag.name || tag.key;

/** The type a client gets when nobody chose one. */
export const opcTypeOf = (value: any): OpcServerDataType =>
  typeof value === 'boolean' ? 'Boolean' : typeof value === 'number' ? 'Double' : 'String';
