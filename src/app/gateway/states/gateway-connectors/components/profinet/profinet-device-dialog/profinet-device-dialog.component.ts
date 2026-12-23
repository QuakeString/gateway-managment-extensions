///
/// Copyright © 2016-2025 The Sentient Authors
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

import {
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  Inject,
  OnDestroy,
  inject,
  computed,
  signal,
} from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { createKeysWriteHandler } from '../../../../../shared/components/add-to-write/add-to-write.handler';
import { profinetAdapter } from '../../../../../shared/components/add-to-write/write-adapters';
import { AbstractControl, FormBuilder, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { DeviceViewSwitchComponent, DeviceDialogView, initialDeviceDialogView } from '../../../../../shared/public-api';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { Store } from '@ngrx/store';
import { TranslateService } from '@ngx-translate/core';
import { AppState, DeviceService } from '@core/public-api';
import { Router } from '@angular/router';
import { Subscription } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DeviceProfileNameAutocompleteComponent, } from '../../../../../shared/public-api';
import {
  PROFINET_DEFAULT_POLL_PERIOD_MS,
  PROFINET_DEFAULT_REDUCTION_RATIO,
  PROFINET_REDUCTION_RATIOS,
  ProfinetArea,
  ProfinetAttributeUpdate,
  ProfinetDeviceConfig,
  ProfinetIolinkRead,
  ProfinetKey,
  ProfinetModuleConfig,
  ProfinetRpcConfig,
  ProfinetSensorFile,
  ProfinetValueKey,
} from '../../../models/public-api';
import {
  ProfinetDataKeysPanelComponent,
  ProfinetSubmodulePlace,
} from '../profinet-data-keys-panel/profinet-data-keys-panel.component';
import {
  GsdmlDap,
  GsdmlDocument,
  GsdmlModule,
  GsdmlSubslot,
  dapConfig,
  decodeGsdml,
  diagnosisConfig,
  gsdmlNumber,
  keysFor,
  moduleConfig,
  modulesForSlot,
  parseGsdml,
  pluggedModule,
  subslotsOf,
} from '../profinet-gsdml';
import {
  IoLinkPort,
  isAtPort,
  portShortName,
  ProfinetSensorDialogComponent,
  ProfinetSensorDialogData,
  ProfinetSensorDialogResult,
} from '../profinet-sensor-dialog/profinet-sensor-dialog.component';
import {
  ProfinetScanDialogComponent,
  ProfinetScanDialogData,
  ProfinetStation,
} from '../profinet-scan-dialog/profinet-scan-dialog.component';

export interface ProfinetDeviceDialogData {
  device?: ProfinetDeviceConfig;
  isEdit: boolean;
  /** The connector's other devices: names and names of station stay unique. */
  otherDevices: ProfinetDeviceConfig[];
  gatewayDeviceId?: string;
  connectorName?: string;
}

/** A slot of an imported GSDML's DAP and the module chosen for it. */
interface SlotChoice {
  slot: number;
  moduleId: string;
  options: GsdmlModule[];
  fixed: boolean;
  /** The chosen module's subslots, such as an IO-Link master's ports. */
  subslots: { place: GsdmlSubslot; submoduleId: string }[];
}

/** One submodule the device reports, as the gateway's `profinet_identify` answers it. */
interface ReportedSubmodule {
  api: number;
  slot: number;
  moduleIdent: number;
  subslot: number;
  submoduleIdent: number;
  /** Order number of what is there, such as the sensor on an IO-Link port. */
  orderId?: string;
}

/** What the device says is plugged into it, or why it is not known. */
interface DeviceReport {
  state: 'reading' | 'read' | 'failed';
  /** The device asked: address and identity. */
  of: string;
  submodules: ReportedSubmodule[];
  error?: string;
}

/** The API of an IO-Link master's ports. */
const IOLINK_API = 0x4E01;

type ProfinetKeys = Array<ProfinetKey | ProfinetAttributeUpdate | ProfinetRpcConfig>;

/** PROFINET's NameOfStation: DNS labels in lower case, dot-separated. */
const NAME_OF_STATION = /^(?!port-\d{3})[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?(\.[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?)*$/;
const IPV4 = /^((25[0-5]|2[0-4]\d|1?\d?\d)\.){3}(25[0-5]|2[0-4]\d|1?\d?\d)$/;

function identHex(n: number): string {
  return `0x${n.toString(16).toUpperCase().padStart(4, '0')}`;
}

/** A 16-bit ident: decimal or 0x hex. */
function ident16(control: AbstractControl): ValidationErrors | null {
  const n = gsdmlNumber(`${control.value ?? ''}`);
  return n !== undefined && n >= 0 && n <= 0xFFFF ? null : { ident: true };
}

export function subslotNumber(v: number | string | undefined): number {
  return typeof v === 'number' ? v : (gsdmlNumber(v) ?? 1);
}

import { DataMappingComponent, DataMappingPanel, DataMappingRow } from '../../../../../shared/public-api';
@Component({
  selector: 'tb-profinet-device-dialog',
  templateUrl: './profinet-device-dialog.component.html',
  styleUrls: ['./profinet-device-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [
    DataMappingComponent,
    DeviceViewSwitchComponent,
    CommonModule,
    SharedModule,
    DeviceProfileNameAutocompleteComponent,
  ],
})
export class ProfinetDeviceDialogComponent extends DialogComponent<ProfinetDeviceDialogComponent, ProfinetDeviceConfig> implements OnDestroy {

  /** Connection or data mapping: a saved device opens on its data mapping. */
  view: DeviceDialogView = initialDeviceDialogView(!!this.data?.isEdit);

  readonly ValueKey = ProfinetValueKey;
  readonly reductionRatios = PROFINET_REDUCTION_RATIOS;
  isEdit: boolean;
  keysPopupClosed = true;

  /** A GSDML read and waiting for its modules to be placed. */
  gsdmlImport: {
    file: string;
    doc: GsdmlDocument;
    dapId: string;
    slots: SlotChoice[];
    generateKeys: boolean;
    /** Chosen by hand: a report that arrives later leaves the choice alone. */
    touched?: boolean;
  } | null = null;
  gsdmlError = '';

  /** What the device reports; null until it has been asked. */
  readonly report = signal<DeviceReport | null>(null);
  /** Applied as the device has it: its own port settings are kept. */
  readonly keptPortSettings = signal(false);
  private reportRequest?: Subscription;

  deviceForm = this.fb.group({
    deviceName: ['', [Validators.required, Validators.pattern(/\S/), this.unique('deviceName')]],
    deviceType: ['default'],
    nameOfStation: ['', [Validators.required, Validators.pattern(NAME_OF_STATION), this.unique('nameOfStation')]],
    ip: ['', [Validators.pattern(IPV4)]],
    netmask: ['255.255.255.0', [Validators.pattern(IPV4)]],
    gateway: ['', [Validators.pattern(IPV4)]],
    assignIp: [false],
    vendorId: ['', [Validators.required, ident16]],
    deviceId: ['', [Validators.required, ident16]],
    reductionRatio: [PROFINET_DEFAULT_REDUCTION_RATIO, [Validators.required]],
    watchdogFactor: [3, [Validators.required, Validators.min(1), Validators.max(255)]],
    dataHoldFactor: [3, [Validators.required, Validators.min(1), Validators.max(255)]],
    pollPeriod: [PROFINET_DEFAULT_POLL_PERIOD_MS, [Validators.required, Validators.min(10)]],
    readIm0: [true],
    sendParameters: [true],
    outputsEnabled: [false],
    recordWritesEnabled: [false],
    modules: [[] as ProfinetModuleConfig[], [(c: AbstractControl) => this.modulesValid(c)]],
    timeseries: [[] as ProfinetKey[]],
    attributes: [[] as ProfinetKey[]],
    attributeUpdates: [[] as ProfinetAttributeUpdate[]],
    rpc: [[] as ProfinetRpcConfig[]],
    iolinkReads: [[] as ProfinetIolinkRead[]],
    sensorFiles: [[] as ProfinetSensorFile[]],
  }, { validators: [(group: AbstractControl) => this.addressValid(group)] });

  /** The form's modules and time series, for what is computed from them. */
  private readonly modulesNow = signal<ProfinetModuleConfig[]>([]);
  readonly timeseriesNow = signal<ProfinetKey[]>([]);
  readonly readsNow = signal<ProfinetIolinkRead[]>([]);
  private readonly sensorFilesNow = signal<ProfinetSensorFile[]>([]);
  /** The port whose IODD is being chosen. */
  private sensorPort?: IoLinkPort;

  private gsdmlMeta: { file?: string; dap?: string } | undefined;
  /** The device's diagnosis texts, from its GSDML: kept as they came. */
  private diagnosisTexts: Pick<ProfinetDeviceConfig, 'channelDiagnosis' | 'unitDiagnosis'> = {};

  private readonly writeDialog = inject(MatDialog);
  private readonly deviceService = inject(DeviceService);

  constructor(
    protected store: Store<AppState>,
    protected router: Router,
    @Inject(MAT_DIALOG_DATA) public data: ProfinetDeviceDialogData,
    public dialogRef: MatDialogRef<ProfinetDeviceDialogComponent, ProfinetDeviceConfig>,
    private fb: FormBuilder,
    private cdr: ChangeDetectorRef,
    private matDialog: MatDialog,
    private translate: TranslateService,
  ) {
    super(store, router, dialogRef);
    this.isEdit = data.isEdit;
    const device = data.device;
    if (device) {
      this.deviceForm.patchValue({
        ...(device as any),
        vendorId: `${device.vendorId ?? ''}`,
        deviceId: `${device.deviceId ?? ''}`,
        ip: device.ip ?? '',
        netmask: device.netmask ?? '255.255.255.0',
        gateway: device.gateway ?? '',
        assignIp: !!device.assignIp,
        reductionRatio: device.reductionRatio ?? PROFINET_DEFAULT_REDUCTION_RATIO,
        watchdogFactor: device.watchdogFactor ?? 3,
        dataHoldFactor: device.dataHoldFactor ?? 3,
        pollPeriod: device.pollPeriod ?? PROFINET_DEFAULT_POLL_PERIOD_MS,
        readIm0: device.readIm0 !== false,
        sendParameters: device.sendParameters !== false,
        outputsEnabled: !!device.outputs?.enabled,
        recordWritesEnabled: !!device.recordWrites?.enabled,
        modules: device.modules ?? [],
        timeseries: device.timeseries ?? [],
        attributes: device.attributes ?? [],
        attributeUpdates: device.attributeUpdates ?? [],
        rpc: device.rpc ?? [],
        iolinkReads: device.iolinkReads ?? [],
        sensorFiles: device.sensorFiles ?? [],
      }, { emitEvent: false });
      this.gsdmlMeta = device.gsdml;
      this.diagnosisTexts = { channelDiagnosis: device.channelDiagnosis, unitDiagnosis: device.unitDiagnosis };
    }
    this.modulesNow.set(this.modules);
    this.readsNow.set((this.deviceForm.get('iolinkReads').value ?? []) as ProfinetIolinkRead[]);
    this.sensorFilesNow.set((this.deviceForm.get('sensorFiles').value ?? []) as ProfinetSensorFile[]);
    this.timeseriesNow.set((this.deviceForm.get('timeseries').value ?? []) as ProfinetKey[]);
    this.deviceForm.get('modules').valueChanges.pipe(takeUntilDestroyed())
      .subscribe(modules => this.modulesNow.set(modules ?? []));
    this.deviceForm.get('timeseries').valueChanges.pipe(takeUntilDestroyed())
      .subscribe(keys => this.timeseriesNow.set(keys ?? []));
  }

  get modules(): ProfinetModuleConfig[] {
    return (this.deviceForm.get('modules').value ?? []) as ProfinetModuleConfig[];
  }

  get cycleMs(): number {
    return Number(this.deviceForm.get('reductionRatio').value) || PROFINET_DEFAULT_REDUCTION_RATIO;
  }

  get gsdmlFile(): string | undefined {
    return this.gsdmlMeta?.file;
  }

  /** Every submodule with data, for the key panels. */
  get submodulePlaces(): ProfinetSubmodulePlace[] {
    return this.modules.flatMap(m => m.submodules.map(s => {
      const subslot = subslotNumber(s.subslot);
      const inputLength = s.inputLength ?? 0;
      const outputLength = s.outputLength ?? 0;
      const io = [inputLength ? `in ${inputLength}` : '', outputLength ? `out ${outputLength}` : ''].filter(x => x).join(', ');
      return {
        slot: m.slot,
        subslot,
        inputLength,
        outputLength,
        label: `${m.slot}/${subslot} ${s.name || m.name || ''}${io ? ` (${io})` : ''}`,
      };
    }));
  }

  /** Whether the modules have parameters to send at all. */
  get hasRecords(): boolean {
    return this.modules.some(m => m.submodules.some(s => s.records?.length));
  }

  moduleIo(m: ProfinetModuleConfig): string {
    const input = m.submodules.reduce((sum, s) => sum + (s.inputLength ?? 0), 0);
    const output = m.submodules.reduce((sum, s) => sum + (s.outputLength ?? 0), 0);
    return [input ? `in ${input}` : '', output ? `out ${output}` : ''].filter(x => x).join(' · ') || '—';
  }

  removeModule(slot: number): void {
    const control = this.deviceForm.get('modules');
    control.setValue(this.modules.filter(m => m.slot !== slot));
    control.markAsDirty();
  }

  ngOnDestroy(): void {
    this.reportRequest?.unsubscribe();
    super.ngOnDestroy();
  }

  cancel(): void {
    if (this.keysPopupClosed) {
      this.dialogRef.close(null);
    }
  }

  save(): void {
    if (this.deviceForm.invalid) {
      return;
    }
    const f = this.deviceForm.getRawValue();
    const trim = (v: string | null | undefined) => (v ?? '').trim();
    const ident = (v: string) => {
      const t = trim(v);
      return /^0x/i.test(t) ? t : Number(t);
    };
    const result: ProfinetDeviceConfig = {
      deviceName: trim(f.deviceName),
      deviceType: f.deviceType || 'default',
      nameOfStation: trim(f.nameOfStation),
      vendorId: ident(f.vendorId),
      deviceId: ident(f.deviceId),
      reductionRatio: Number(f.reductionRatio),
      watchdogFactor: Number(f.watchdogFactor),
      dataHoldFactor: Number(f.dataHoldFactor),
      pollPeriod: Number(f.pollPeriod),
      readIm0: !!f.readIm0,
      outputs: { enabled: !!f.outputsEnabled },
      recordWrites: { enabled: !!f.recordWritesEnabled },
      modules: f.modules as ProfinetModuleConfig[],
      timeseries: f.timeseries as ProfinetKey[],
      attributes: f.attributes as ProfinetKey[],
      attributeUpdates: f.attributeUpdates as ProfinetAttributeUpdate[],
      rpc: f.rpc as ProfinetRpcConfig[],
    };
    if (f.iolinkReads?.length) {
      result.iolinkReads = f.iolinkReads as ProfinetIolinkRead[];
    }
    if (f.sensorFiles?.length) {
      result.sensorFiles = f.sensorFiles as ProfinetSensorFile[];
    }
    if (trim(f.ip)) {
      result.ip = trim(f.ip);
      result.netmask = trim(f.netmask) || '255.255.255.0';
      if (trim(f.gateway)) {
        result.gateway = trim(f.gateway);
      }
    }
    if (f.assignIp) {
      result.assignIp = true;
    }
    if (!f.sendParameters) {
      result.sendParameters = false;
    }
    if (this.gsdmlMeta) {
      result.gsdml = this.gsdmlMeta;
    }
    if (this.diagnosisTexts.channelDiagnosis?.length) {
      result.channelDiagnosis = this.diagnosisTexts.channelDiagnosis;
    }
    if (this.diagnosisTexts.unitDiagnosis?.length) {
      result.unitDiagnosis = this.diagnosisTexts.unitDiagnosis;
    }
    // Anything the gateway reads that this form does not show is kept.
    const kept = this.data.device as any;
    for (const key of ['instance', 'reportStrategy']) {
      if (kept?.[key] !== undefined) {
        (result as any)[key] = kept[key];
      }
    }
    this.dialogRef.close(result);
  }

  // ── On the network ─────────────────────────────────────────────────────

  get canScan(): boolean {
    return !!(this.data.gatewayDeviceId && this.data.connectorName);
  }

  /** Pick the device from a scan of the link: its name, address and
   * identity fill the form. */
  findOnNetwork(): void {
    if (!this.canScan) {
      return;
    }
    this.matDialog.open<ProfinetScanDialogComponent, ProfinetScanDialogData, ProfinetStation>(
      ProfinetScanDialogComponent, {
        data: {
          gatewayDeviceId: this.data.gatewayDeviceId,
          connectorName: this.data.connectorName,
          pick: true,
        },
        disableClose: true,
        panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
        autoFocus: false,
        width: '900px',
      }
    ).afterClosed().subscribe(station => {
      if (!station) {
        return;
      }
      const patch: any = {};
      if (station.nameOfStation) {
        patch.nameOfStation = station.nameOfStation;
        // A device not yet named on the platform takes the station's name.
        if (!(this.deviceForm.get('deviceName').value ?? '').trim()) {
          patch.deviceName = station.nameOfStation;
        }
      }
      if (station.ipSet !== false && station.ip) {
        patch.ip = station.ip;
        patch.netmask = station.netmask ?? '255.255.255.0';
        patch.gateway = station.gateway && station.gateway !== station.ip ? station.gateway : '';
      }
      if (station.vendorId !== undefined && station.vendorId !== null) {
        patch.vendorId = identHex(station.vendorId);
      }
      if (station.deviceId !== undefined && station.deviceId !== null) {
        patch.deviceId = identHex(station.deviceId);
      }
      this.deviceForm.patchValue(patch);
      this.deviceForm.markAsDirty();
      this.readReport();
      this.cdr.markForCheck();
    });
  }

  // ── What the device reports ────────────────────────────────────────────

  /** The device to ask, once its address and identity are known. */
  private get reportTarget(): { ip: string; vendorId: number; deviceId: number } | null {
    const f = this.deviceForm.getRawValue();
    const ip = (f.ip ?? '').trim();
    const vendorId = gsdmlNumber(`${f.vendorId ?? ''}`) ?? this.gsdmlImport?.doc.vendorId;
    const deviceId = gsdmlNumber(`${f.deviceId ?? ''}`) ?? this.gsdmlImport?.doc.deviceId;
    return this.canScan && IPV4.test(ip) && vendorId !== undefined && deviceId !== undefined
      ? { ip, vendorId, deviceId } : null;
  }

  get canReadReport(): boolean {
    return !!this.reportTarget;
  }

  /** The GSDML and the device in the form are not the same type of device. */
  get gsdmlOfOtherDevice(): boolean {
    const target = this.reportTarget;
    const doc = this.gsdmlImport?.doc;
    return !!target && !!doc && (doc.vendorId !== target.vendorId || doc.deviceId !== target.deviceId);
  }

  /**
   * Ask the device, through the gateway, what is plugged into it. It only
   * reads, and opens no connection. `select`: choose what it reports even
   * where something is configured or chosen already.
   */
  readReport(select = false): void {
    const target = this.reportTarget;
    if (!target) {
      return;
    }
    const of = `${target.ip}/${target.vendorId}/${target.deviceId}`;
    this.reportRequest?.unsubscribe();
    this.report.set({ state: 'reading', of, submodules: [] });
    const failed = (error: string) => this.report.set({ state: 'failed', of, submodules: [], error });
    this.reportRequest = this.deviceService.sendTwoWayRpcCommand(this.data.gatewayDeviceId, {
      method: 'profinet_identify',
      params: { connectorName: this.data.connectorName, ...target },
      timeout: 15000,
    }, { ignoreLoading: true, ignoreErrors: true }).subscribe({
      next: (response: any) => {
        const body = response?.result ?? response ?? {};
        if (Array.isArray(body.value)) {
          this.report.set({ state: 'read', of, submodules: body.value });
          this.selectReported(select);
        } else {
          failed(body.error ?? '');
        }
        this.cdr.markForCheck();
      },
      error: () => {
        failed('');
        this.cdr.markForCheck();
      },
    });
  }

  /** The report, if it is of the device in the form. */
  private get currentReport(): ReportedSubmodule[] | null {
    const report = this.report();
    const t = this.reportTarget;
    return report?.state === 'read' && t && report.of === `${t.ip}/${t.vendorId}/${t.deviceId}`
      && !this.gsdmlOfOtherDevice ? report.submodules : null;
  }

  /** Choose the access point, modules and submodules the device reports. */
  private selectReported(force: boolean): void {
    const imp = this.gsdmlImport;
    const reported = this.currentReport;
    // What is configured, or chosen by hand, stays unless asked for.
    if (!imp || !reported || (!force && (imp.touched || this.modules.length))) {
      return;
    }
    const access = reported.find(r => r.slot === 0)?.moduleIdent;
    const dap = imp.doc.daps.find(d => d.moduleIdent === access);
    if (dap && dap.id !== imp.dapId) {
      imp.dapId = dap.id;
      this.onDapChosen();
    }
    for (const choice of imp.slots) {
      const inSlot = reported.filter(r => r.slot === choice.slot);
      if (!choice.fixed) {
        choice.moduleId = choice.options.find(m => m.ident === inSlot[0]?.moduleIdent)?.id ?? '';
      }
      this.onModuleChosen(choice);
      for (const plug of choice.subslots) {
        const ident = inSlot.find(r => r.subslot === plug.place.subslot)?.submoduleIdent;
        plug.submoduleId = plug.place.options.find(o => o.ident === ident)?.id ?? '';
      }
    }
    imp.touched = false;
  }

  /** What the device has in a slot; undefined when it is not known. */
  private reportedModule(choice: SlotChoice): number | null | undefined {
    const reported = this.currentReport;
    return reported ? reported.find(r => r.slot === choice.slot)?.moduleIdent ?? null : undefined;
  }

  /** Whether everything chosen is what the device reports. */
  get asReported(): boolean {
    return !!this.gsdmlImport && !!this.currentReport && this.gsdmlImport.slots.every(choice =>
      !this.moduleDiffers(choice) && choice.subslots.every(plug => !this.submoduleDiffers(choice, plug)));
  }

  /** The name of the module the device has in the slot, when another is chosen. */
  moduleDiffers(choice: SlotChoice): string | null {
    const ident = this.reportedModule(choice);
    const chosen = choice.options.find(m => m.id === choice.moduleId)?.ident ?? null;
    if (ident === undefined || ident === chosen) {
      return null;
    }
    const module = choice.options.find(m => m.ident === ident);
    return ident === null ? this.translate.instant('gateway.profinet-slot-empty') : module?.name || identHex(ident);
  }

  /** The name of the submodule the device has in the subslot, when another is chosen. */
  submoduleDiffers(choice: SlotChoice, plug: SlotChoice['subslots'][number]): string | null {
    const reported = this.reportedSubmodule(choice, plug);
    const chosen = plug.place.options.find(o => o.id === plug.submoduleId)?.ident;
    if (!reported || reported.submoduleIdent === chosen) {
      return null;
    }
    const option = plug.place.options.find(o => o.ident === reported.submoduleIdent);
    return option?.name || identHex(reported.submoduleIdent);
  }

  /** The order number of what is plugged there, such as an IO-Link port's sensor. */
  pluggedOrderId(choice: SlotChoice, plug: SlotChoice['subslots'][number]): string {
    const reported = this.reportedSubmodule(choice, plug);
    const option = plug.place.options.find(o => o.ident === reported?.submoduleIdent);
    // A port without data has no sensor to name.
    return option && (option.input.length || option.output.length) ? reported.orderId ?? '' : '';
  }

  private reportedSubmodule(choice: SlotChoice, plug: SlotChoice['subslots'][number]): ReportedSubmodule | undefined {
    const module = choice.options.find(m => m.id === choice.moduleId);
    return this.currentReport?.find(r => r.slot === choice.slot && r.moduleIdent === module?.ident
      && r.subslot === plug.place.subslot);
  }

  // ── GSDML import ───────────────────────────────────────────────────────

  /** Read a GSDML and offer its access points and modules, slot by slot. */
  onGsdmlFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (!file) {
      return;
    }
    // As bytes: older GSDMLs are ISO-8859-1, which `file.text()` would
    // read as UTF-8.
    file.arrayBuffer().then(buffer => {
      try {
        const doc = parseGsdml(decodeGsdml(new Uint8Array(buffer)));
        this.gsdmlImport = { file: file.name, doc, dapId: doc.daps[0].id, slots: [], generateKeys: true };
        this.onDapChosen();
        this.gsdmlError = '';
        this.keptPortSettings.set(false);
        if (this.currentReport) {
          this.selectReported(false);
        } else if (this.report()?.state !== 'reading') {
          this.readReport();
        }
      } catch (e) {
        this.gsdmlImport = null;
        this.gsdmlError = (e as Error).message;
      }
      this.cdr.markForCheck();
    });
  }

  get importDap(): GsdmlDap | undefined {
    return this.gsdmlImport?.doc.daps.find(d => d.id === this.gsdmlImport.dapId);
  }

  /** The DAP's slots, each with the modules it takes; fixed and used ones filled in. */
  onDapChosen(): void {
    const imp = this.gsdmlImport;
    const dap = this.importDap;
    if (!imp || !dap) {
      return;
    }
    // What is configured already, kept where the new DAP allows it.
    const current = new Map(this.modules.map(m => [m.slot, m.gsdmlId ?? '']));
    imp.slots = dap.physicalSlots.filter(slot => slot !== 0).map(slot => {
      const options = modulesForSlot(imp.doc, dap, slot);
      const fixed = dap.useableModules.find(u => u.fixedInSlots.includes(slot));
      const used = dap.useableModules.find(u => u.usedInSlots.includes(slot));
      const kept = options.find(m => m.id === current.get(slot));
      return {
        slot,
        options,
        fixed: !!fixed,
        moduleId: fixed?.moduleId ?? kept?.id ?? used?.moduleId ?? '',
        subslots: [],
      };
    }).filter(s => s.options.length);
    imp.slots.forEach(choice => this.onModuleChosen(choice));
  }

  /** The chosen module's subslots, each with the submodules it takes. */
  onModuleChosen(choice: SlotChoice): void {
    const module = choice.options.find(m => m.id === choice.moduleId);
    if (!module) {
      choice.subslots = [];
      return;
    }
    // What is plugged there already, when it is the same module.
    const current = new Map(this.modules
      .filter(m => m.slot === choice.slot && m.gsdmlId === module.id)
      .flatMap(m => m.submodules.map(s => [subslotNumber(s.subslot), gsdmlNumber(`${s.submoduleIdent}`)] as const)));
    choice.subslots = subslotsOf(this.gsdmlImport.doc, module).map(place => ({
      place,
      submoduleId: place.options.find(s => s.ident === current.get(place.subslot))?.id ?? place.usedId ?? '',
    }));
  }

  get importPlacedCount(): number {
    return (this.gsdmlImport?.slots ?? []).filter(s => s.moduleId).length;
  }

  /** The DAP and the placed modules become the device's modules; keys offered from their data. */
  applyGsdml(): void {
    const imp = this.gsdmlImport;
    const dap = this.importDap;
    if (!imp || !dap) {
      return;
    }
    const modules: ProfinetModuleConfig[] = [dapConfig(dap)];
    const placed: { slot: number; module: GsdmlModule }[] = [];
    for (const s of imp.slots) {
      const chosen = s.options.find(m => m.id === s.moduleId);
      const module = chosen && pluggedModule(chosen, s.subslots);
      // A module with nothing plugged in has no data to exchange.
      if (module?.submodules.length) {
        modules.push(...moduleConfig(module, s.slot));
        placed.push({ slot: s.slot, module });
      }
    }
    const patch: any = {
      modules,
      vendorId: identHex(imp.doc.vendorId),
      deviceId: identHex(imp.doc.deviceId),
    };
    // An IO-Link master whose ports are already as chosen was set up by
    // another system: sending the GSDML's port settings would undo that, or
    // be refused.
    const kept = this.asReported && this.currentReport.some(r => r.api === IOLINK_API);
    if (kept) {
      patch.sendParameters = false;
    } else if (this.currentReport) {
      patch.sendParameters = true;
    }
    this.keptPortSettings.set(kept);
    if (!(this.deviceForm.get('nameOfStation').value ?? '').trim() && dap.dnsCompatibleName) {
      patch.nameOfStation = dap.dnsCompatibleName.toLowerCase();
    }
    if (imp.generateKeys) {
      const f = this.deviceForm.getRawValue();
      const taken = new Set<string>([
        ...(f.timeseries as ProfinetKey[]).map(k => k.key),
        ...(f.attributes as ProfinetKey[]).map(k => k.key),
        ...(f.attributeUpdates as ProfinetAttributeUpdate[]).map(k => k.key),
      ]);
      // A key whose place is already configured is not added again.
      const at = (k: { slot: number; subslot?: number | string; offset?: number; bit?: number; area?: string }) =>
        `${k.slot}/${subslotNumber(k.subslot ?? 1)}/${k.offset ?? 0}/${k.bit ?? ''}/${k.area ?? ''}`;
      const readAt = new Set((f.timeseries as ProfinetKey[]).map(at));
      const writeAt = new Set((f.attributeUpdates as ProfinetAttributeUpdate[]).map(k => at({ ...k, area: 'output' })));
      const reads: ProfinetKey[] = [];
      const writes: ProfinetAttributeUpdate[] = [];
      for (const { slot, module } of placed) {
        for (const sub of module.submodules) {
          reads.push(...keysFor(slot, sub, ProfinetArea.INPUT, taken).filter(k => !readAt.has(at(k))));
          writes.push(...keysFor(slot, sub, ProfinetArea.OUTPUT, taken)
            .map(({ area: _area, ...k }) => k)
            .filter(k => !writeAt.has(at({ ...k, area: 'output' }))));
        }
      }
      patch.timeseries = [...(f.timeseries as ProfinetKey[]), ...reads];
      patch.attributeUpdates = [...(f.attributeUpdates as ProfinetAttributeUpdate[]), ...writes];
    }
    this.deviceForm.patchValue(patch);
    this.deviceForm.markAsDirty();
    this.gsdmlMeta = { file: imp.file, dap: dap.id };
    this.diagnosisTexts = diagnosisConfig(imp.doc);
    this.gsdmlImport = null;
    this.cdr.markForCheck();
  }

  // ── The sensors on an IO-Link master's ports ───────────────────────────

  /** The ports with data, for naming their sensors' values by an IODD. */
  private readonly ioLinkPorts = computed<IoLinkPort[]>(() =>
    this.modulesNow().filter(m => Number(m.api) === IOLINK_API).flatMap(m => m.submodules
      .map(s => ({ s, subslot: subslotNumber(s.subslot) }))
      // Subslot 1 is the master itself; its ports follow.
      .filter(({ s, subslot }) => subslot > 1 && s.inputLength > 0)
      .map(({ s, subslot }) => ({
        slot: m.slot,
        subslot,
        inputLength: s.inputLength,
        name: s.name || `${m.slot}/${subslot}`,
      }))));

  /** Empty for a device without IO-Link ports: nothing about sensors is shown. */
  readonly sensorPorts = computed(() => this.ioLinkPorts().map(port => {
    const file = this.sensorFilesNow().find(f => isAtPort(f, port));
    // Only what was chosen by an IODD counts; the port's status has keys too.
    const live = file ? this.timeseriesNow().filter(k => isAtPort(k, port) && k.area !== ProfinetArea.OUTPUT
      && (k.offset ?? 0) < this.sensorBytes(port)).length : 0;
    return {
      port,
      file,
      title: file ? portShortName(port) : port.name,
      sensor: file?.sensor ?? this.reportedSensor(port),
      live,
      scheduled: this.readsNow().filter(r => isAtPort(r, port)).reduce((sum, r) => sum + r.timeseries.length, 0),
    };
  }));

  importIodd(port: IoLinkPort, input: HTMLInputElement): void {
    this.sensorPort = port;
    input.click();
  }

  onSensorFile(input: HTMLInputElement): void {
    const file = input.files?.[0];
    input.value = '';
    if (file && this.sensorPort) {
      this.openSensor({ port: this.sensorPort, file });
    }
  }

  chooseSensorValues(port: IoLinkPort): void {
    this.openSensor({ port, remembered: this.sensorFilesNow().find(f => isAtPort(f, port)) });
  }

  private openSensor(source: Pick<ProfinetSensorDialogData, 'port' | 'file' | 'remembered'>): void {
    // The sensor's order number tells whether the file is the right one.
    if (!this.report()) {
      this.readReport();
    }
    this.matDialog.open<ProfinetSensorDialogComponent, ProfinetSensorDialogData, ProfinetSensorDialogResult>(
      ProfinetSensorDialogComponent, {
        data: {
          ...source,
          sensor: computed(() => this.reportedSensor(source.port)),
          keys: this.timeseriesNow(),
          reads: this.readsNow(),
        },
        disableClose: true,
        autoFocus: false,
        maxWidth: '100vw',
        panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      }).afterClosed().subscribe(result => {
        if (!result) {
          return;
        }
        const files = [...this.sensorFilesNow().filter(f => !isAtPort(f, source.port)), result.file];
        this.deviceForm.patchValue({ timeseries: result.keys, iolinkReads: result.reads, sensorFiles: files });
        this.deviceForm.markAsDirty();
        this.readsNow.set(result.reads);
        this.sensorFilesNow.set(files);
      });
  }

  private reportedSensor(port: IoLinkPort): string | undefined {
    return this.report()?.submodules.find(r => r.slot === port.slot && r.subslot === port.subslot)?.orderId;
  }

  /** The port's data without the quality octet the master adds at its end. */
  private sensorBytes(port: IoLinkPort): number {
    return port.inputLength % 2 ? port.inputLength - 1 : port.inputLength;
  }

  // ── Keys ───────────────────────────────────────────────────────────────

  /** The data mapping rows: the lists this device maps, in order. */
  readonly mappingRows: DataMappingRow[] = [
    { key: ProfinetValueKey.TIMESERIES, label: 'gateway.gw-timeseries', chip: e => e.key },
    { key: ProfinetValueKey.ATTRIBUTES, label: 'gateway.attributes', chip: e => e.key },
    { key: ProfinetValueKey.ATTRIBUTES_UPDATES, label: 'gateway.gw-attribute-updates', chip: e => e.key },
    { key: ProfinetValueKey.RPC, label: 'gateway.gw-rpc-methods', chip: e => e.method },
  ];

  /** The keys panel a row's edit button opens. */
  readonly keysPanel: DataMappingPanel = {
    component: ProfinetDataKeysPanelComponent,
    context: row => this.keysContext(row.key as ProfinetValueKey),
  };

  private keysContext(keysType: ProfinetValueKey): Record<string, any> {
    const keysControl = this.deviceForm.get(keysType);
    const panelTitles = {
      [ProfinetValueKey.TIMESERIES]: 'gateway.gw-timeseries',
      [ProfinetValueKey.ATTRIBUTES]: 'gateway.attributes',
      [ProfinetValueKey.ATTRIBUTES_UPDATES]: 'gateway.gw-attribute-updates',
      [ProfinetValueKey.RPC]: 'gateway.gw-rpc-methods',
    };
    const ctx = {
      keys: keysControl.value,
      keysType,
      panelTitle: panelTitles[keysType],
      addKeyTitle: keysType === ProfinetValueKey.RPC ? 'gateway.gw-add-method' : 'gateway.gw-add-key',
      deleteKeyTitle: 'gateway.gw-delete-key',
      noKeysText: 'gateway.gw-no-keys-configured-hint',
      submodules: this.submodulePlaces,
    };
    if (keysType === ProfinetValueKey.TIMESERIES || keysType === ProfinetValueKey.ATTRIBUTES) {
      (ctx as any).writeHandler = createKeysWriteHandler({
        dialog: this.writeDialog,
        adapter: profinetAdapter(),
        controls: {
          rpc: this.deviceForm.get(ProfinetValueKey.RPC),
          attributeUpdates: this.deviceForm.get(ProfinetValueKey.ATTRIBUTES_UPDATES),
        },
        changed: () => this.cdr.markForCheck(),
      });
    }
    return ctx;
  }


  // ── Validation ─────────────────────────────────────────────────────────

  private unique(field: 'deviceName' | 'nameOfStation'): ValidatorFn {
    return (control: AbstractControl): ValidationErrors | null => {
      const value = (control.value ?? '').trim();
      const taken = (this.data?.otherDevices ?? []).some(d => ((d as any)[field] ?? '').trim() === value);
      return value && taken ? { duplicate: true } : null;
    };
  }

  /** The DAP in slot 0 is what a Connect needs first. */
  private modulesValid(control: AbstractControl): ValidationErrors | null {
    const modules = (control.value ?? []) as ProfinetModuleConfig[];
    return modules.some(m => m.slot === 0) ? null : { noDap: true };
  }

  /** Assigning an address needs one. */
  private addressValid(group: AbstractControl): ValidationErrors | null {
    return group.get('assignIp')?.value && !(group.get('ip')?.value ?? '').trim() ? { assignNeedsIp: true } : null;
  }
}
