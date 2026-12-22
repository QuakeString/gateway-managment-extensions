///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///

/**
 * One value out of a packed one (an OPC UA Byte array, a ByteString or a
 * status word): the `extract` block of a key, as the gateway reads it.
 *
 *   { byteOffset: 4, dataType: 'Float' }           big endian unless said
 *   { byteOffset: 0, dataType: 'Byte', bit: 3 }    one flag, true or false
 *   { byteOffset: 8, dataType: 'String', length: 16 }
 */
export interface PackedValueConfig {
  byteOffset?: number;
  dataType?: string;
  byteOrder?: 'big' | 'little';
  bit?: number;
  length?: number;
}

export interface PackedDataType {
  value: string;
  label: string;
  /** Bytes it takes; absent for the types that take a length. */
  bytes?: number;
  integer?: boolean;
}

export const PACKED_DATA_TYPES: PackedDataType[] = [
  { value: 'SByte', label: 'Int8', bytes: 1, integer: true },
  { value: 'Byte', label: 'UInt8', bytes: 1, integer: true },
  { value: 'Int16', label: 'Int16', bytes: 2, integer: true },
  { value: 'UInt16', label: 'UInt16', bytes: 2, integer: true },
  { value: 'Int32', label: 'Int32', bytes: 4, integer: true },
  { value: 'UInt32', label: 'UInt32', bytes: 4, integer: true },
  { value: 'Int64', label: 'Int64', bytes: 8, integer: true },
  { value: 'UInt64', label: 'UInt64', bytes: 8, integer: true },
  { value: 'Float', label: 'Float', bytes: 4 },
  { value: 'Double', label: 'Double', bytes: 8 },
  { value: 'String', label: 'String' },
  { value: 'ByteString', label: 'Bytes' },
];

/** The highest byte offset, bit and length the gateway takes. */
export const PACKED_MAX = 65535;

const ALIASES: Record<string, string> = {
  int8: 'SByte', uint8: 'Byte', float32: 'Float', float64: 'Double', bytes: 'ByteString',
};

export function packedDataType(value: any): PackedDataType | undefined {
  const name = String(value ?? '').trim().toLowerCase();
  const wanted = (ALIASES[name] ?? name).toLowerCase();
  return PACKED_DATA_TYPES.find(t => t.value.toLowerCase() === wanted);
}

/** The highest bit of an integer type; undefined for the other types. */
export function packedMaxBit(dataType: any): number | undefined {
  const type = packedDataType(dataType);
  return type?.integer ? (type.bytes ?? 0) * 8 - 1 : undefined;
}

/** A whole number, also when a hand-written config carries it as text. */
export function wholeOrNull(value: any): number | null {
  if (value === null || value === undefined || String(value).trim() === '') {
    return null;
  }
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

/** A form's fields for a stored block; no data type means "not packed". */
export function packedFields(config: PackedValueConfig | null | undefined): Required<Record<keyof PackedValueConfig, any>> {
  const bit = wholeOrNull(config?.bit);
  return {
    // The gateway reads a bit without a data type from a single byte.
    dataType: packedDataType(config?.dataType)?.value ?? config?.dataType ?? (bit !== null ? 'Byte' : ''),
    byteOffset: wholeOrNull(config?.byteOffset) ?? 0,
    byteOrder: String(config?.byteOrder ?? '').trim().toLowerCase() === 'little' ? 'little' : 'big',
    bit,
    length: wholeOrNull(config?.length),
  };
}

/** The stored block for a form's fields: only what the data type uses and
 *  what differs from the gateway's defaults. */
export function packedConfig(fields: PackedValueConfig): PackedValueConfig | null {
  if (!fields.dataType) {
    return null;
  }
  const type = packedDataType(fields.dataType);
  const bit = wholeOrNull(fields.bit);
  const length = wholeOrNull(fields.length);
  return {
    byteOffset: wholeOrNull(fields.byteOffset) ?? 0,
    dataType: fields.dataType,
    ...(fields.byteOrder === 'little' && { byteOrder: 'little' as const }),
    ...(type?.integer && bit !== null && { bit }),
    ...(type && !type.bytes && length !== null && { length }),
  };
}
