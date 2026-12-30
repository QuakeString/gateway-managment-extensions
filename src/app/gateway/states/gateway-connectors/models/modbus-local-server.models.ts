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

import { LocalServerState, ValueRef, ValueScope } from '../../../shared/public-api';
import { ModbusOrderType, ModbusParity, ModbusProtocolType, ModbusSlave } from './modbus.models';

/** The first gateway version with this server (`docs/MODBUS_SERVER.md` in sentient-gateway-rs). */
export const MODBUS_LOCAL_SERVER_VERSION = '4.23.0';

export type ModbusTable = 'holding' | 'input' | 'coil' | 'discrete';

/** As a register list names them; the prefix of the usual numbering. */
export const MODBUS_TABLES: Array<{ id: ModbusTable; prefix: number; label: string; one: string }> = [
  { id: 'holding', prefix: 4, label: 'gateway.local-server.holding-registers', one: 'gateway.local-server.holding' },
  { id: 'input', prefix: 3, label: 'gateway.local-server.input-registers', one: 'gateway.local-server.input' },
  { id: 'coil', prefix: 0, label: 'gateway.local-server.coils', one: 'gateway.local-server.coil' },
  { id: 'discrete', prefix: 1, label: 'gateway.local-server.discrete-inputs', one: 'gateway.local-server.discrete' },
];

export const isBitTable = (table: ModbusTable): boolean => table === 'coil' || table === 'discrete';
/** Input registers and discrete inputs are read only in Modbus. */
export const isWritableTable = (table: ModbusTable): boolean => table === 'holding' || table === 'coil';

export type ModbusServerDataType = 'Boolean' | 'Int16' | 'UInt16' | 'Int32' | 'UInt32' | 'Int64' | 'UInt64' | 'Float' | 'Double';

const LENGTHS: Record<ModbusServerDataType, number> =
  { Boolean: 1, Int16: 1, UInt16: 1, Int32: 2, UInt32: 2, Float: 2, Int64: 4, UInt64: 4, Double: 4 };

/** A data type as one choice: `Int16, x10` is the type with a scale. */
export const modbusTypeId = ({ dataType, scale }: Pick<ModbusServerRegister, 'dataType' | 'scale'>): string =>
  scale && scale !== 1 ? `${dataType}, x${scale}` : dataType;

export const MODBUS_TYPE_IDS = ['Boolean', 'Int16', 'Int16, x10', 'Int16, x100', 'UInt16', 'UInt16, x10', 'UInt16, x100',
  'Int32', 'UInt32', 'Int64', 'UInt64', 'Float', 'Double'];

export const modbusTypeOf = (id: string): Pick<ModbusServerRegister, 'dataType' | 'scale'> => {
  const [dataType, scale] = id.split(', x');
  return { dataType: dataType as ModbusServerDataType, ...(scale ? { scale: Number(scale) } : {}) };
};

export interface ModbusServerRegister {
  table: ModbusTable;
  /** From 0. */
  address: number;
  dataType: ModbusServerDataType;
  /** The register holds the value times this. */
  scale?: number;
  /** A device's value, whether a device is connected, or a register of the server's own. */
  source?: 'value' | 'status' | 'fixed';
  device?: string;
  scope?: ValueScope;
  key?: string;
  name?: string;
  unit?: string;
  /** What a fixed one begins with. */
  value?: number | boolean;
  access?: 'read' | 'readWrite';
  writeMethod?: string;
  min?: number;
  max?: number;
}

export type ModbusServerType = 'tcp' | 'udp' | 'serial';
export type ModbusByteOrder = 'ABCD' | 'CDAB' | 'BADC' | 'DCBA';
export type ModbusOfflineResponse = 'error' | 'last' | 'fixed';

/** `localServer` of a Modbus connector: the server the gateway itself runs. */
export interface ModbusLocalServer {
  enabled: boolean;
  server?: {
    type?: ModbusServerType;
    bindAddress?: string;
    port?: number;
    unitId?: number;
    maxClients?: number;
    serialPort?: string;
    baudrate?: number;
    bytesize?: number;
    stopbits?: number;
    parity?: ModbusParity;
  };
  byteOrder?: ModbusByteOrder;
  offlineResponse?: ModbusOfflineResponse;
  offlineValue?: number;
  maxAgeSeconds?: number;
  restrictClients?: boolean;
  allowedClients?: string[];
  tls?: { enabled: boolean; certfile?: string; keyfile?: string; cafile?: string };
  identity?: { vendor?: string; product?: string };
  saveRegisters?: { enabled: boolean; deviceName?: string; deviceType?: string };
  registers?: ModbusServerRegister[];
}

export interface ModbusServerClient {
  id: number;
  address: string;
  connected: number;
  /** Per second. */
  requests: number;
  errors: number;
}

export interface ModbusRefusedRequest {
  ts: number;
  client: string;
  reason: string;
  count: number;
}

/** What the gateway reports as `modbus_server_state_<connector name>`; `badTags` are `<table>/<address>`. */
export interface ModbusServerState extends LocalServerState {
  clients?: ModbusServerClient[];
  refused?: ModbusRefusedRequest[];
}

export const registerLength = ({ table, dataType }: Pick<ModbusServerRegister, 'table' | 'dataType'>): number =>
  isBitTable(table) ? 1 : LENGTHS[dataType] ?? 1;

export const registerId = ({ table, address }: ModbusServerRegister): string => `${table}/${address}`;

export const registerName = ({ name, key, device, source }: ModbusServerRegister): string =>
  name || key || (source === 'status' ? device : '');

export const registerRef = ({ source, device, scope, key }: ModbusServerRegister): ValueRef | null =>
  (source ?? 'value') === 'value' ? { device, scope: scope ?? 'telemetry', key } : null;

export const overlaps = (a: ModbusServerRegister, b: ModbusServerRegister): boolean =>
  a !== b && a.table === b.table && a.address < b.address + registerLength(b) && b.address < a.address + registerLength(a);

/**
 * The number clients use for an address: 40001 is holding register 0, and six
 * digits where five do not suffice. `fromZero`: the address itself.
 */
export function registerNumber(table: ModbusTable, address: number, fromZero: boolean): string {
  if (fromZero) {
    return String(address);
  }
  const { prefix } = MODBUS_TABLES.find(t => t.id === table);
  return `${prefix}${String(address + 1).padStart(address < 9999 ? 4 : 5, '0')}`;
}

/** The address a typed number means, or null. */
export function registerAddress(table: ModbusTable, text: string, fromZero: boolean): number | null {
  const number = String(text ?? '').trim();
  if (!/^\d{1,6}$/.test(number)) {
    return null;
  }
  const { prefix } = MODBUS_TABLES.find(t => t.id === table);
  let address = Number(number);
  if (!fromZero) {
    // Coils are often written without the zeros in front.
    if (prefix > 0) {
      if (number.length < 5 || number[0] !== String(prefix)) {
        return null;
      }
      address = Number(number.slice(1));
    }
    address -= 1;
  }
  return address >= 0 && address <= 65535 ? address : null;
}

export const registerRange = (register: ModbusServerRegister, fromZero: boolean): string => {
  const first = registerNumber(register.table, register.address, fromZero);
  const length = registerLength(register);
  return length > 1 ? `${first} - ${registerNumber(register.table, register.address + length - 1, fromZero)}` : first;
};

/** After the last one of the table. */
export const freeAddress = (registers: ModbusServerRegister[], table: ModbusTable): number =>
  registers.filter(r => r.table === table).reduce((end, r) => Math.max(end, r.address + registerLength(r)), 0);

/** Places registers one after the other from `start`, around those that are there. */
export function placeRegisters(registers: ModbusServerRegister[], added: ModbusServerRegister[],
                               start: Partial<Record<ModbusTable, number>> = {}): ModbusServerRegister[] {
  const next: Partial<Record<ModbusTable, number>> = {};
  const taken = [...registers].sort((a, b) => a.address - b.address);
  return added.map(register => {
    const placed = { ...register, address: next[register.table] ?? start[register.table] ?? freeAddress(registers, register.table) };
    for (const other of taken) {
      if (overlaps(placed, other)) {
        placed.address = other.address + registerLength(other);
      }
    }
    next[register.table] = placed.address + registerLength(placed);
    return placed;
  });
}

/** One status bit for each device of the map, or none. Those that are there keep their address. */
export function withStatusBits(registers: ModbusServerRegister[], on: boolean): ModbusServerRegister[] {
  const devices = on ? [...new Set(registers.map(registerRef).filter(Boolean).map(ref => ref.device))] : [];
  const kept = registers.filter(r => r.source !== 'status' || devices.includes(r.device));
  const missing = devices.filter(device => !kept.some(r => r.source === 'status' && r.device === device));
  return !missing.length && kept.length === registers.length ? registers : [...kept, ...placeRegisters(kept,
    missing.map(device => ({ table: 'discrete', address: 0, dataType: 'Boolean', source: 'status', device })))];
}

/** What the gateway lacks before it lets clients write; empty: nothing. */
export function missingForWrite({ access, source, dataType, writeMethod, min, max }: ModbusServerRegister): '' | 'method' | 'limits' {
  if (access !== 'readWrite' || source === 'fixed') {
    return '';
  }
  return dataType !== 'Boolean' && (min == null || max == null || min > max) ? 'limits' : writeMethod ? '' : 'method';
}

const OLD_TYPES: Record<string, ModbusServerDataType> = {
  '8int': 'Int16', '8uint': 'UInt16', '16int': 'Int16', '16uint': 'UInt16', '32int': 'Int32', '32uint': 'UInt32',
  '64int': 'Int64', '64uint': 'UInt64', '32float': 'Float', '64float': 'Double',
};
const OLD_TABLES: Record<string, ModbusTable> = {
  holding_registers: 'holding', input_registers: 'input', coils_initializer: 'coil', discrete_inputs: 'discrete',
};

/** The earlier server's settings and fixed values, and how many of its entries have no place in this one. */
export function fromEarlierServer(slave: ModbusSlave): { server: ModbusLocalServer; left: number } {
  const registers: ModbusServerRegister[] = [];
  let left = 0;
  for (const [block, sections] of Object.entries(slave.values ?? {})) {
    const table = OLD_TABLES[block];
    for (const [section, entries] of Object.entries(sections ?? {})) {
      for (const entry of (entries as any[]) ?? []) {
        const dataType = isBitTable(table) ? 'Boolean' : OLD_TYPES[String(entry.type).toLowerCase()];
        const value = isBitTable(table) ? ['1', 'true', 'on'].includes(String(entry.value).toLowerCase()) : Number(entry.value);
        const register: ModbusServerRegister = {
          table, address: Number(entry.address), dataType, source: 'fixed', name: entry.tag, value,
          access: isWritableTable(table) ? 'readWrite' : 'read',
        };
        const fits = table && dataType && entry.value != null && entry.value !== '' && (value === true || value === false || Number.isFinite(value))
          && !registers.some(other => overlaps(register, other));
        if (fits && (section === 'attributes' || section === 'timeseries')) {
          registers.push(register);
        } else {
          left++;
        }
      }
    }
  }
  const little = (order: ModbusOrderType) => order === ModbusOrderType.LITTLE;
  const serial = slave.type === ModbusProtocolType.Serial;
  return {
    left,
    server: {
      enabled: true,
      server: {
        type: serial ? 'serial' : slave.type === ModbusProtocolType.UDP ? 'udp' : 'tcp',
        bindAddress: /^\d+(\.\d+){3}$/.test(slave.host ?? '') ? slave.host : '0.0.0.0',
        ...(serial ? { serialPort: String(slave.serialPort ?? slave.port ?? ''), baudrate: slave.baudrate } : { port: Number(slave.port) || 502 }),
        unitId: slave.unitId || 1,
      },
      byteOrder: little(slave.byteOrder) ? (little(slave.wordOrder) ? 'DCBA' : 'BADC') : little(slave.wordOrder) ? 'CDAB' : 'ABCD',
      offlineResponse: 'error',
      // As it was: open to everyone.
      restrictClients: false,
      saveRegisters: { enabled: !!slave.sendDataToThingsBoard, deviceName: slave.deviceName, deviceType: slave.deviceType },
      registers,
    },
  };
}
