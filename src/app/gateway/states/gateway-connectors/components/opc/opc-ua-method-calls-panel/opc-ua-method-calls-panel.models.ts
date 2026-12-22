///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///

import { PackedValueConfig } from '../../../../../shared/components/packed-value-block/packed-value-block.models';
import { ReportStrategyConfig } from '../../../../../shared/models/report-strategy.models';

/** A key fed by one output of a scheduled call. Other fields of a key
 *  (calibration, report strategy) sit beside these. */
export interface OpcUaMethodCallKey {
  key: string;
  /** Which output, counting from 0; absent means 0. */
  output?: number;
  extract?: PackedValueConfig;
  /** When to send the value; absent, the device's setting. */
  reportStrategy?: ReportStrategyConfig;
  [field: string]: any;
}

/** One `method_calls[]` entry of a mapping. */
export interface OpcUaMethodCall {
  method: string;
  /** Node of the object that holds the method; absent, the method is
   *  directly under the device's node. */
  object?: string;
  arguments?: Array<{ type?: string; value: any }>;
  /** Absent: the server's poll period. */
  periodInMillis?: number;
  accept?: Array<{ output?: number; value: any }>;
  timeseries?: OpcUaMethodCallKey[];
  attributes?: OpcUaMethodCallKey[];
}

/** The shortest period the gateway takes. */
export const MIN_METHOD_PERIOD = 100;

export const PERIOD_UNITS: Array<{ ms: number; label: string; short: string }> = [
  { ms: 1, label: 'gateway.method-calls.milliseconds', short: 'ms' },
  { ms: 1000, label: 'gateway.method-calls.seconds', short: 's' },
  { ms: 60000, label: 'gateway.method-calls.minutes', short: 'min' },
  { ms: 3600000, label: 'gateway.method-calls.hours', short: 'h' },
];

/** The largest unit that gives the period a whole number. */
export function splitPeriod(millis: any): { every: number | null; unit: number } {
  const ms = Number(millis);
  if (!(ms > 0)) {
    return { every: null, unit: 1000 };
  }
  const unit = [...PERIOD_UNITS].reverse().find(u => ms % u.ms === 0)?.ms ?? 1;
  return { every: ms / unit, unit };
}

/** "ReadISDU 4483": the arguments tell calls of one method apart; zeros at
 *  the end, usually a sub-index not used, are left out. */
export function methodCallLabel(call: { method?: string; arguments?: Array<{ value: any }> }): string {
  const values = (call?.arguments ?? []).map(a => String(a?.value ?? '').trim());
  while (values.length > 1 && ['0', ''].includes(values[values.length - 1])) {
    values.pop();
  }
  return [call?.method ?? '', ...values].filter(Boolean).join(' ');
}

/** What is typed in a condition's value box: 0, 1.5 and true as such,
 *  anything else as text. */
export function parseConditionValue(text: any): any {
  const trimmed = String(text ?? '').trim();
  if (trimmed === 'true' || trimmed === 'false') {
    return trimmed === 'true';
  }
  return /^-?\d+(\.\d+)?$/.test(trimmed) ? Number(trimmed) : trimmed;
}
