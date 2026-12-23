///
/// Copyright © 2016-2025 The SENTIENT Authors
///
/// Licensed under the Apache License, Version 2.0 (the "License");
/// you may not use this file except in compliance with the License.
/// You may obtain a copy of the License at
///
///     http://www.apache.org/licenses/LICENSE-2.0
///

import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  DestroyRef,
  EventEmitter,
  inject,
  Input,
  OnInit,
  Output,
  ViewChild,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import {
  AbstractControl,
  FormArray,
  FormBuilder,
  FormGroup,
  ReactiveFormsModule,
  ValidationErrors,
  Validators,
} from '@angular/forms';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';
import { generateSecret } from '@core/public-api';
import { TbPopoverComponent } from '@shared/components/popover.component';
import { mappingValueTypesMap, MappingValueType, noLeadTrailSpacesRegex, ReportStrategyDefaultValue } from '../../../../../shared/public-api';
import {
  bitValidator,
  byteNumberValidator,
  CalibrationBlockComponent,
  CalibrationConfig,
  IndustrialKeysPanelComponent,
  IndustrialKeysSortFieldOption,
  PACKED_DATA_TYPES,
  packedConfig,
  packedDataType,
  packedFields,
  ReportStrategyComponent,
} from '../../../../../shared/components/public-api';
import {
  methodCallLabel,
  MIN_METHOD_PERIOD,
  OpcUaMethodCall,
  OpcUaMethodCallKey,
  parseConditionValue,
  PERIOD_UNITS,
  splitPeriod,
} from './opc-ua-method-calls-panel.models';

const CALIBRATION_FIELDS = ['multiplier', 'divider', 'adder', 'subtractor', 'scaling'] as const;

const periodValidator = (control: AbstractControl): ValidationErrors | null => {
  const value = control.value;
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const unit = Number(control.parent?.get('unit')?.value ?? 1000);
  return Number(value) * unit >= MIN_METHOD_PERIOD ? null : { period: true };
};

/** Output and value of a condition go together: both or neither. */
const conditionValidator = (other: 'output' | 'value') => (control: AbstractControl): ValidationErrors | null => {
  const empty = (v: any) => v === null || v === undefined || String(v).trim() === '';
  return empty(control.value) && !empty(control.parent?.get(other)?.value) ? { required: true } : null;
};

const conditionOutput = conditionValidator('value');
const conditionValue = conditionValidator('output');

/**
 * Scheduled method calls of an OPC UA mapping: methods the gateway calls on
 * its own every so often, whose outputs feed time series and attributes.
 * A row holds tables (arguments, keys), so full screen shows the same list.
 */
@Component({
  selector: 'st-opc-ua-method-calls-panel',
  templateUrl: './opc-ua-method-calls-panel.component.html',
  styleUrls: ['./opc-ua-method-calls-panel.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    CommonModule,
    SharedModule,
    ReactiveFormsModule,
    IndustrialKeysPanelComponent,
    CalibrationBlockComponent,
    ReportStrategyComponent,
  ],
})
export class OpcUaMethodCallsPanelComponent implements OnInit {

  @Input() calls: OpcUaMethodCall[] = [];
  @Input() withReportStrategy = true;

  @Output() callsApplied = new EventEmitter<OpcUaMethodCall[]>();

  @ViewChild(IndustrialKeysPanelComponent) shell!: IndustrialKeysPanelComponent;

  readonly ReportStrategyDefaultValue = ReportStrategyDefaultValue;
  readonly units = PERIOD_UNITS;
  readonly dataTypes = PACKED_DATA_TYPES;
  readonly argumentTypes = Object.values(MappingValueType) as MappingValueType[];
  readonly argumentTypesMap = mappingValueTypesMap;
  readonly searchFields = ['search'];
  readonly sortFields: IndustrialKeysSortFieldOption[] = [
    { value: 'search', label: 'gateway.method' },
    { value: 'every', label: 'gateway.method-calls.every' },
  ];

  callsFormArray: FormArray;

  /** The key rows whose further settings are open. */
  private readonly openKeys = new Set<AbstractControl>();

  private readonly fb = inject(FormBuilder);
  private readonly cd = inject(ChangeDetectorRef);
  private readonly destroyRef = inject(DestroyRef);
  private readonly popover = inject<TbPopoverComponent<OpcUaMethodCallsPanelComponent>>(TbPopoverComponent, { optional: true });

  ngOnInit(): void {
    this.callsFormArray = this.fb.array((this.calls ?? []).map(call => this.createCall(call)));
  }

  list(row: AbstractControl, name: 'arguments' | 'accept' | 'keys'): FormArray<FormGroup> {
    return row.get(name) as FormArray<FormGroup>;
  }

  label(row: FormGroup): string {
    return methodCallLabel(row.getRawValue());
  }

  every(row: FormGroup): string {
    const { every, unit } = row.getRawValue();
    return every ? `${every} ${this.units.find(u => u.ms === unit)?.short}` : '';
  }

  addCall(): void {
    const row = this.createCall(null);
    this.callsFormArray.insert(0, row);
    this.shell?.setLastAddedId(row.getRawValue().id);
    this.shell?.refresh();
  }

  deleteCall(index: number): void {
    this.callsFormArray.removeAt(index);
    this.callsFormArray.markAsDirty();
    this.shell?.refresh();
  }

  addArgument(row: FormGroup): void {
    this.list(row, 'arguments').push(this.createArgument({ type: MappingValueType.INTEGER, value: '' }));
    row.markAsDirty();
  }

  /** A value of the old type must not be sent as the new one. */
  argumentTypeChanged(argument: AbstractControl): void {
    const { type, value } = (argument as FormGroup).getRawValue();
    const control = argument.get('value');
    if (type === MappingValueType.BOOLEAN) {
      control.setValue(value === true || value === 'true');
    } else if (typeof value === 'boolean') {
      control.setValue('');
    } else {
      control.updateValueAndValidity();
    }
  }

  /** The next key usually reads the next bytes of the same output. */
  addKey(row: FormGroup): void {
    const keys = this.list(row, 'keys');
    const last = keys.at(-1)?.getRawValue();
    const next = this.createKey({ key: '' }, last?.kind ?? 'timeseries');
    if (last) {
      const bytes = packedDataType(last.dataType)?.bytes ?? 0;
      next.patchValue({
        output: last.output,
        dataType: last.dataType,
        byteOrder: last.byteOrder,
        byteOffset: (Number(last.byteOffset) || 0) + bytes,
      });
      this.applyKeyState(next);
    }
    keys.push(next);
    row.markAsDirty();
  }

  remove(row: FormGroup, name: 'arguments' | 'keys', index: number): void {
    this.openKeys.delete(this.list(row, name).at(index));
    this.list(row, name).removeAt(index);
    row.markAsDirty();
  }

  isKeyOpen(key: AbstractControl): boolean {
    return this.openKeys.has(key);
  }

  toggleKey(key: AbstractControl): void {
    if (!this.openKeys.delete(key)) {
      this.openKeys.add(key);
    }
  }

  /** Something is set that the closed row does not show. */
  hasMore(key: AbstractControl): boolean {
    const k = (key as FormGroup).getRawValue();
    const type = packedDataType(k.dataType);
    return k.kind === 'attributes'
      || !!k.reportStrategy
      || Object.keys(k.calibration ?? {}).length > 0
      || (type?.bytes > 1 && k.byteOrder === 'little')
      || (type?.integer && k.bit !== null && k.bit !== '')
      || (!!type && !type.bytes && k.length !== null && k.length !== '');
  }

  packed(key: AbstractControl): { order: boolean; bit: boolean; length: boolean } {
    const type = packedDataType(key.get('dataType')?.value);
    return { order: type?.bytes > 1, bit: !!type?.integer, length: !!type && !type.bytes };
  }

  apply(): void {
    this.callsApplied.emit(this.callsFormArray.controls.map(row => this.toCall(row as FormGroup)));
  }

  cancel(): void {
    this.popover?.hide();
  }

  private createCall(call: OpcUaMethodCall | null): FormGroup {
    const { every, unit } = splitPeriod(call ? call.periodInMillis : 10000);
    const accept = call?.accept?.length ? call.accept : [{ output: null, value: null }];
    const row = this.fb.group({
      id: [generateSecret(5)],
      // Fields of a hand-written entry this panel does not know are kept.
      source: [call ?? {}],
      search: [''],
      method: [call?.method ?? '', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
      object: [call?.object ?? '', [Validators.pattern(noLeadTrailSpacesRegex)]],
      every: [every, [periodValidator]],
      unit: [unit],
      accept: this.fb.array(accept.map(condition => this.createCondition(condition))),
      arguments: this.fb.array((call?.arguments ?? []).map(argument => this.createArgument(argument))),
      keys: this.fb.array([
        ...(call?.timeseries ?? []).map(key => this.createKey(key, 'timeseries')),
        ...(call?.attributes ?? []).map(key => this.createKey(key, 'attributes')),
      ]),
    });
    this.recheckOnChange(row, 'unit', 'every');
    const searchText = () => row.get('search').setValue(this.searchText(row), { emitEvent: false });
    searchText();
    row.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(searchText);
    return row;
  }

  private searchText(row: FormGroup): string {
    const { object, keys } = row.getRawValue();
    return [this.label(row), object, ...keys.map((k: any) => k.key)].filter(Boolean).join(' ');
  }

  private createCondition(condition: { output?: number; value: any }): FormGroup {
    const given = condition.value !== null && condition.value !== undefined;
    const group = this.fb.group({
      output: [given ? Number(condition.output ?? 0) : null, [byteNumberValidator, conditionOutput]],
      value: [given ? String(condition.value) : null, [conditionValue]],
    });
    this.recheckOnChange(group, 'value', 'output');
    this.recheckOnChange(group, 'output', 'value');
    return group;
  }

  private createArgument(argument: { type?: string; value: any }): FormGroup {
    const value = argument?.value ?? '';
    const type = argument?.type ?? (typeof value === 'boolean' ? MappingValueType.BOOLEAN
      : typeof value === 'number' ? (Number.isInteger(value) ? MappingValueType.INTEGER : MappingValueType.DOUBLE)
      : MappingValueType.STRING);
    return this.fb.group({
      type: [type],
      value: [value, [(control: AbstractControl) => {
        const wanted = control.parent?.get('type')?.value;
        const text = String(control.value ?? '').trim();
        if (wanted === MappingValueType.INTEGER) {
          return /^-?\d+$/.test(text) ? null : { argument: 'gateway.method-calls.integer-error' };
        }
        return wanted === MappingValueType.DOUBLE && (text === '' || isNaN(Number(text)))
          ? { argument: 'gateway.method-calls.number-error' } : null;
      }]],
    });
  }

  private createKey(key: OpcUaMethodCallKey, kind: 'timeseries' | 'attributes'): FormGroup {
    const calibration: CalibrationConfig = {};
    CALIBRATION_FIELDS.filter(f => key[f] !== undefined && key[f] !== null).forEach(f => calibration[f] = key[f]);
    const part = packedFields(key.extract);
    const group = this.fb.group({
      source: [key],
      key: [key.key ?? '', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
      output: [Number(key.output ?? 0), [Validators.required, byteNumberValidator]],
      dataType: [part.dataType],
      byteOffset: [part.byteOffset, [byteNumberValidator]],
      byteOrder: [part.byteOrder],
      bit: [part.bit, [bitValidator]],
      length: [part.length, [byteNumberValidator]],
      calibration: [calibration],
      reportStrategy: [key.reportStrategy ?? null],
      kind: [kind],
    });
    this.applyKeyState(group);
    group.get('dataType').valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => this.applyKeyState(group));
    return group;
  }

  /** A field the data type does not use must not keep the key invalid. */
  private applyKeyState(key: FormGroup): void {
    const packed = this.packed(key);
    const states: Array<[string, boolean]> = [
      ['byteOffset', !!key.get('dataType').value], ['bit', packed.bit], ['length', packed.length],
    ];
    states.forEach(([name, on]) => on ? key.get(name).enable({ emitEvent: false }) : key.get(name).disable({ emitEvent: false }));
  }

  private recheckOnChange(group: FormGroup, changed: string, other: string): void {
    group.get(changed).valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      // The other control's own subscription must not answer back.
      group.get(other).updateValueAndValidity({ emitEvent: false });
      group.get(other).markAsTouched();
      this.cd.markForCheck();
    });
  }

  private toCall(row: FormGroup): OpcUaMethodCall {
    const raw = row.getRawValue();
    const { object, periodInMillis, accept, timeseries, attributes, ...source } = raw.source;
    const conditions = raw.accept
      .filter((c: any) => c.value !== null && String(c.value).trim() !== '')
      .map((c: any) => ({ output: Number(c.output), value: parseConditionValue(c.value) }));
    const keys = (kind: string) => raw.keys.filter((k: any) => k.kind === kind).map((k: any) => this.toKey(k));
    return {
      ...source,
      method: raw.method,
      ...(raw.object && { object: raw.object }),
      arguments: raw.arguments.map(({ type, value }: any) => ({
        type,
        value: type === MappingValueType.INTEGER || type === MappingValueType.DOUBLE ? Number(value) : value,
      })),
      ...(raw.every && { periodInMillis: Math.round(Number(raw.every) * raw.unit) }),
      ...(conditions.length && { accept: conditions }),
      ...(keys('timeseries').length && { timeseries: keys('timeseries') }),
      ...(keys('attributes').length && { attributes: keys('attributes') }),
    };
  }

  private toKey(raw: any): OpcUaMethodCallKey {
    const { output, extract, reportStrategy, ...source } = raw.source;
    CALIBRATION_FIELDS.forEach(f => delete source[f]);
    const part = packedConfig(raw);
    return {
      ...source,
      key: raw.key,
      ...(Number(raw.output) && { output: Number(raw.output) }),
      ...(part && { extract: part }),
      ...raw.calibration,
      ...(raw.reportStrategy && { reportStrategy: raw.reportStrategy }),
    };
  }
}
