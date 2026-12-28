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

import { Component, Inject, OnDestroy, Renderer2, ViewContainerRef, ChangeDetectionStrategy } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import {
  OpcUaNodeBrowserDialogComponent,
  OpcUaNodeBrowserDialogData,
  OpcUaNodeBrowserDialogResult,
} from '../opc/opc-ua-node-browser-dialog/opc-ua-node-browser-dialog.component';
import { Store } from '@ngrx/store';
import { AppState, deleteNullProperties } from '@core/public-api';
import { FormBuilder, UntypedFormGroup, Validators } from '@angular/forms';
import { DialogComponent, SharedModule } from '@shared/public-api';
import { Router } from '@angular/router';
import {
  AttributesUpdate,
  ConnectorMapping,
  ConnectorMappingFormValue,
  ConverterMappingFormValue,
  MqttConverterType,
  ConvertorTypeTranslationsMap,
  DataConversionTranslationsMap,
  DeviceConnectorMapping,
  DeviceInfoType,
  HelpLinkByMappingTypeMap,
  MappingHintTranslationsMap,
  MappingInfo,
  MappingKeysAddKeyTranslationsMap,
  MappingKeysDeleteKeyTranslationsMap,
  MappingKeysNoKeysTextTranslationsMap,
  MappingKeysPanelTitleTranslationsMap,
  MappingKeysType,
  MappingType,
  MappingTypeTranslationsMap,
  OPCUaSourceType,
  QualityTypes,
  QualityTypeTranslationsMap,
  RequestMappingData,
  RequestType,
  RequestTypesTranslationsMap,
  RpcMethod,
  ServerSideRPCType,
  MQTTSourceType,
  SourceTypeTranslationsMap,
  SourceType,
} from '../../models/public-api';
import { Subject } from 'rxjs';
import { startWith, takeUntil } from 'rxjs/operators';
import { MatButton } from '@angular/material/button';
import { TbPopoverService } from '@shared/components/popover.service';
import { TranslateService } from '@ngx-translate/core';
import {
  Attribute,
  ConnectorType,
  noLeadTrailSpacesRegex,
  ReportStrategyDefaultValue,
  Timeseries
} from '../../../../shared/models/public-api';
import { CommonModule } from '@angular/common';
import { EllipsisChipListDirective } from '../../../../shared/directives/public-api';
import { ConnectorMappingHelpLinkPipe } from '../../pipes/public-api';
import { DeviceInfoTableComponent } from '../device-info-table/device-info-table.component';
import { MappingDataKeysPanelComponent } from '../mapping-data-keys-panel/mapping-data-keys-panel.component';
import { ErrorTooltipIconComponent } from '../../../../shared/components/error-icon/error-icon.component';
import { TbPopoverComponent } from '@shared/components/popover.component';
import { ReportStrategyComponent } from '../../../../shared/components/report-strategy/report-strategy.component';
import { createKeysWriteHandler } from '../../../../shared/components/add-to-write/add-to-write.handler';
import { liveValuesOfMapping } from '../../../../shared/components/live-values/live-values.models';
import {
  OpcUaMethodCallsPanelComponent
} from '../opc/opc-ua-method-calls-panel/opc-ua-method-calls-panel.component';
import { methodCallLabel, OpcUaMethodCall } from '../opc/opc-ua-method-calls-panel/opc-ua-method-calls-panel.models';
import { opcUaAdapter } from '../../../../shared/components/add-to-write/write-adapters';

@Component({
  selector: 'tb-mapping-dialog',
  templateUrl: './mapping-dialog.component.html',
  styleUrls: ['./mapping-dialog.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    CommonModule,
    SharedModule,
    ConnectorMappingHelpLinkPipe,
    EllipsisChipListDirective,
    DeviceInfoTableComponent,
    ErrorTooltipIconComponent,
    ReportStrategyComponent,
  ]
})
export class MappingDialogComponent extends DialogComponent<MappingDialogComponent, ConnectorMapping> implements OnDestroy {

  mappingForm: UntypedFormGroup;

  readonly MappingType = MappingType;
  readonly qualityTypes = QualityTypes;
  readonly QualityTranslationsMap = QualityTypeTranslationsMap;
  // The gateway loads no custom converters, so Custom is offered only for a
  // mapping that was saved with it (set in the constructor).
  convertorTypes: MqttConverterType[] = (Object.values(MqttConverterType) as MqttConverterType[])
    .filter(type => type !== MqttConverterType.CUSTOM);
  readonly ConvertorTypeEnum = MqttConverterType;
  readonly ConvertorTypeTranslationsMap = ConvertorTypeTranslationsMap;
  readonly sourceTypes: SourceType[] = Object.values(MQTTSourceType) as MQTTSourceType[];
  readonly OPCUaSourceTypes = Object.values(OPCUaSourceType) as Array<OPCUaSourceType>;
  readonly OPCUaSourceTypesEnum = OPCUaSourceType;
  readonly sourceTypesEnum = MQTTSourceType;
  readonly SourceTypeTranslationsMap = SourceTypeTranslationsMap;
  readonly requestTypes: RequestType[] = Object.values(RequestType) as RequestType[];
  readonly RequestTypeEnum = RequestType;
  readonly RequestTypesTranslationsMap = RequestTypesTranslationsMap;
  readonly DeviceInfoType = DeviceInfoType;
  readonly ServerSideRPCType = ServerSideRPCType;
  readonly MappingKeysType = MappingKeysType;
  readonly MappingHintTranslationsMap = MappingHintTranslationsMap;
  readonly MappingTypeTranslationsMap = MappingTypeTranslationsMap;
  readonly DataConversionTranslationsMap = DataConversionTranslationsMap;
  readonly HelpLinkByMappingTypeMap = HelpLinkByMappingTypeMap;
  readonly ConnectorType = ConnectorType;
  readonly ReportStrategyDefaultValue = ReportStrategyDefaultValue;

  keysPopupClosed = true;

  private destroy$ = new Subject<void>();
  private popoverComponent: TbPopoverComponent<MappingDataKeysPanelComponent | OpcUaMethodCallsPanelComponent>;

  constructor(protected store: Store<AppState>,
              protected router: Router,
              @Inject(MAT_DIALOG_DATA) public data: MappingInfo,
              public dialogRef: MatDialogRef<MappingDialogComponent, ConnectorMapping>,
              private fb: FormBuilder,
              private popoverService: TbPopoverService,
              private renderer: Renderer2,
              private viewContainerRef: ViewContainerRef,
              private translate: TranslateService,
              private matDialog: MatDialog) {
    super(store, router, dialogRef);

    this.createMappingForm();
    if (this.mappingForm.get('converter.type')?.value === MqttConverterType.CUSTOM) {
      this.convertorTypes = Object.values(MqttConverterType) as MqttConverterType[];
    }
  }

  /**
   * Open the OPC-UA node browser filtered to the given section, then
   * merge picked Variable nodes into that section's form control.
   * Mirrors the IEC 61850 device-dialog's `browseAndOpen` pattern —
   * each of timeseries/attributes/attribute-updates gets its own
   * browse entry point instead of a single row-level browse menu.
   *
   * For attribute-updates we reuse the browser's 'attributes' mode
   * (Variables) since the data shape is identical; the result is just
   * written into the `attributes_updates` form control.
   */
  browseOpcuaNodes(section: 'timeseries' | 'attributes' | 'attribute_updates' | 'rpc_methods'): void {
    if (!this.data.gatewayDeviceId || !this.data.connectorName) {
      return;
    }

    // Map the caller's logical section to (form-control name, browser
    // target). Variable sections reuse 'attributes' / 'timeseries'
    // modes; attribute_updates reuses 'attributes' browse but writes
    // into the `attributes_updates` control; rpc_methods browses Method
    // nodes and writes into `rpc_methods`.
    const formKey = section === 'attribute_updates' ? 'attributes_updates' : section;
    const browserTarget: 'timeseries' | 'attributes' | 'rpc_methods' =
      section === 'attribute_updates' ? 'attributes'
      : section === 'rpc_methods'     ? 'rpc_methods'
      : section;

    const currentRaw: any[] = this.mappingForm.get(formKey)?.value || [];
    const existingValues = section === 'rpc_methods'
      ? currentRaw.map(r => r?.method).filter(Boolean)
      : currentRaw.map(t => t?.value).filter(Boolean);

    // Scope the browse tree to the current mapping's device so the
    // operator only sees keys under *their* device, not every device
    // the server exposes. 'devices' mode keeps the full /Objects tree.
    const rootDevicePattern: string | undefined =
      (this.mappingForm.get('deviceNodePattern')?.value || undefined);

    this.matDialog.open<
      OpcUaNodeBrowserDialogComponent,
      OpcUaNodeBrowserDialogData,
      OpcUaNodeBrowserDialogResult
    >(OpcUaNodeBrowserDialogComponent, {
      data: {
        gatewayDeviceId: this.data.gatewayDeviceId,
        connectorName: this.data.connectorName,
        targetSection: browserTarget,
        existingValues,
        rootDevicePattern,
      },
      disableClose: true,
      panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      autoFocus: false,
    }).afterClosed().subscribe(result => {
      if (!result) return;
      const ctrl = this.mappingForm.get(formKey);
      if (!ctrl) return;

      if (section === 'rpc_methods') {
        if (!result.rpcMethods?.length) return;
        ctrl.patchValue([...currentRaw, ...result.rpcMethods]);
      } else {
        if (!result.tags?.length) return;
        ctrl.patchValue([...currentRaw, ...result.tags]);
      }
      ctrl.markAsDirty();
    });
  }

  /** Pick Method nodes under this mapping's device and add each as a call
   *  every 10 seconds; its arguments and keys are filled in afterwards. */
  browseMethodCalls(): void {
    if (!this.data.gatewayDeviceId || !this.data.connectorName) {
      return;
    }
    this.matDialog.open<
      OpcUaNodeBrowserDialogComponent,
      OpcUaNodeBrowserDialogData,
      OpcUaNodeBrowserDialogResult
    >(OpcUaNodeBrowserDialogComponent, {
      data: {
        gatewayDeviceId: this.data.gatewayDeviceId,
        connectorName: this.data.connectorName,
        targetSection: 'rpc_methods',
        methodsOnly: true,
        existingValues: [],
        rootDevicePattern: this.mappingForm.get('deviceNodePattern')?.value || undefined,
      },
      disableClose: true,
      panelClass: ['tb-dialog', 'tb-fullscreen-dialog'],
      autoFocus: false,
    }).afterClosed().subscribe(result => {
      if (!result?.rpcMethods?.length) return;
      const control = this.mappingForm.get('method_calls');
      const added: OpcUaMethodCall[] = result.rpcMethods.map(method => ({ ...method, periodInMillis: 10000 }));
      control.patchValue([...(control.value || []), ...added]);
      control.markAsDirty();
    });
  }

  manageMethodCalls($event: Event, matButton: MatButton): void {
    $event?.stopPropagation();
    if (this.popoverComponent && !this.popoverComponent.tbHidden) {
      this.popoverComponent.hide();
    }
    const trigger = matButton._elementRef.nativeElement;
    if (this.popoverService.hasPopover(trigger)) {
      this.popoverService.hidePopover(trigger);
      return;
    }
    const control = this.mappingForm.get('method_calls');
    this.keysPopupClosed = false;
    const popover = this.popoverService.displayPopover(trigger, this.renderer,
      this.viewContainerRef, OpcUaMethodCallsPanelComponent, 'leftBottom', false, null,
      { calls: control.value, withReportStrategy: this.data.withReportStrategy },
      {},
      {}, {}, true);
    this.popoverComponent = popover;
    popover.tbComponentRef.instance.callsApplied.pipe(takeUntil(this.destroy$)).subscribe(calls => {
      popover.hide();
      control.patchValue(calls);
      control.markAsDirty();
    });
    popover.tbHideStart.pipe(takeUntil(this.destroy$)).subscribe(() => {
      this.keysPopupClosed = true;
    });
  }

  get converterAttributes(): Array<string> {
    if (this.converterType) {
      return this.mappingForm.get('converter').get(this.converterType).value.attributes.map((value: Attribute) => value.key);
    }
  }

  get converterTelemetry(): Array<string> {
    if (this.converterType) {
      return this.mappingForm.get('converter').get(this.converterType).value.timeseries.map((value: Timeseries) => value.key);
    }
  }

  /** Label shown next to the mapping-dialog title — identifies *which*
   *  device this mapping belongs to so the toolbar reads
   *  "Data mapping — Simulator" instead of a bare "Data mapping".
   *  OPC-UA uses `deviceNodePattern`; other connectors fall back to a
   *  deviceInfo-derived name expression when present. */
  get mappingDeviceLabel(): string {
    if (this.data?.mappingType === MappingType.OPCUA) {
      const pattern = this.mappingForm?.get('deviceNodePattern')?.value;
      if (pattern) return String(pattern);
    }
    const info: any = this.mappingForm?.get('deviceInfo')?.value;
    const name = info?.deviceNameExpression || info?.deviceName;
    return name ? String(name) : '';
  }

  get opcAttributes(): Array<string> {
    return this.mappingForm.get('attributes').value?.map((value: Attribute) => value.key) || [];
  }

  get opcTelemetry(): Array<string> {
    return this.mappingForm.get('timeseries').value?.map((value: Timeseries) => value.key) || [];
  }

  get opcRpcMethods(): Array<string> {
    return this.mappingForm.get('rpc_methods').value?.map((value: RpcMethod) => value.method) || [];
  }

  get opcMethodCalls(): Array<string> {
    return this.mappingForm.get('method_calls').value?.map(methodCallLabel) || [];
  }

  get opcAttributesUpdates(): Array<string> {
    return this.mappingForm.get('attributes_updates')?.value?.map((value: AttributesUpdate) => value.key) || [];
  }

  get converterType(): MqttConverterType {
    return this.mappingForm.get('converter')?.get('type').value;
  }

  get customKeys(): Array<string> {
    return Object.keys(this.mappingForm.get('converter').get('custom').value.extensionConfig);
  }

  get requestMappingType(): RequestType {
    return this.mappingForm.get('requestType').value;
  }

  get responseTimeoutErrorTooltip(): string {
    const control = this.mappingForm.get('requestValue.serverSideRpc.responseTimeout');
    if (control.hasError('required')) {
      return this.translate.instant('gateway.response-timeout-required');
    } else if (control.hasError('min')) {
      return this.translate.instant('gateway.response-timeout-limits-error', {min: 1});
    }
    return '';
  }


  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
    super.ngOnDestroy();
  }

  private createMappingForm(): void {
    switch (this.data.mappingType) {
      case MappingType.DATA:
        this.mappingForm = this.fb.group({});
        this.createDataMappingForm();
        break;
      case MappingType.REQUESTS:
        this.mappingForm = this.fb.group({});
        this.createRequestMappingForm();
        break;
      case MappingType.OPCUA:
        this.createOPCUAMappingForm();
    }
  }

  cancel(): void {
    if (this.keysPopupClosed) {
      this.dialogRef.close(null);
    }
  }

  add(): void {
    if (this.mappingForm.valid) {
      this.dialogRef.close(this.prepareMappingData());
    }
  }

  manageKeys($event: Event, matButton: MatButton, keysType: MappingKeysType): void {
    $event?.stopPropagation();
    if (this.popoverComponent && !this.popoverComponent.tbHidden) {
      this.popoverComponent.hide();
    }
    const trigger = matButton._elementRef.nativeElement;
    if (this.popoverService.hasPopover(trigger)) {
      this.popoverService.hidePopover(trigger);
    } else {
      const group = this.data.mappingType !== MappingType.OPCUA ? this.mappingForm.get('converter').get(this.converterType)
        : this.mappingForm;

      const keysControl = group.get(keysType);
      const ctx: { [key: string]: any } = {
        keys: keysControl.value,
        keysType,
        rawData: this.mappingForm.get('converter.type')?.value === MqttConverterType.BYTES,
        panelTitle: MappingKeysPanelTitleTranslationsMap.get(keysType),
        addKeyTitle: MappingKeysAddKeyTranslationsMap.get(keysType),
        deleteKeyTitle: MappingKeysDeleteKeyTranslationsMap.get(keysType),
        noKeysText: MappingKeysNoKeysTextTranslationsMap.get(keysType),
        withReportStrategy: this.data.withReportStrategy,
        connectorType: this.data.mappingType === MappingType.OPCUA ? ConnectorType.OPCUA : ConnectorType.MQTT,
        convertorType: this.converterType,
        liveValues: liveValuesOfMapping(keysType, group.get('deviceInfo')?.value),
      };
      if (this.data.mappingType === MappingType.OPCUA) {
        ctx.valueTypeKeys = Object.values(OPCUaSourceType);
        ctx.valueTypeEnum = OPCUaSourceType;
        ctx.valueTypes = SourceTypeTranslationsMap;
        ctx.sourceType = this.mappingForm.get('deviceNodeSource').value;
        if (keysType === MappingKeysType.TIMESERIES || keysType === MappingKeysType.ATTRIBUTES) {
          ctx.writeHandler = createKeysWriteHandler({
            dialog: this.matDialog,
            adapter: opcUaAdapter(),
            controls: {
              rpc: this.mappingForm.get(MappingKeysType.RPC_METHODS),
              attributeUpdates: this.mappingForm.get(MappingKeysType.ATTRIBUTES_UPDATES),
            },
          });
        }
      }
      this.keysPopupClosed = false;
      const popover = this.popoverService.displayPopover(trigger, this.renderer,
        this.viewContainerRef, MappingDataKeysPanelComponent, 'leftBottom', false, null,
        ctx,
        {},
        {}, {}, true);
      this.popoverComponent = popover;
      popover.tbComponentRef.instance.keysDataApplied.pipe(takeUntil(this.destroy$)).subscribe((keysData) => {
        popover.hide();
        keysControl.patchValue(keysData);
        keysControl.markAsDirty();
      });
      this.popoverComponent.tbHideStart.pipe(takeUntil(this.destroy$)).subscribe(() => {
        this.keysPopupClosed = true;
      });
    }
  }

  private prepareMappingData(): ConnectorMapping {
    const formValue = this.mappingForm.value;
    deleteNullProperties(formValue);
    switch (this.data.mappingType) {
      case MappingType.DATA:
        const { converter, topicFilter, subscriptionQos } = formValue;
        const { reportStrategy, ...restConverter } = converter[converter.type];
        return {
          topicFilter,
          subscriptionQos,
          ...(reportStrategy ? { reportStrategy } : {}),
          converter: {
            type: converter.type,
            ...restConverter,
          }
        };
      case MappingType.REQUESTS:
        return {
          requestType: formValue.requestType,
          requestValue: formValue.requestValue[formValue.requestType]
        };
      default:
        // A mapping without calls is saved as before.
        if (!formValue.method_calls?.length) {
          delete formValue.method_calls;
        }
        return formValue;
    }
  }

  private getFormValueData(): ConnectorMappingFormValue {
    if (this.data.value && Object.keys(this.data.value).length) {
      switch (this.data.mappingType) {
        case MappingType.DATA:
          const {converter, topicFilter, subscriptionQos, reportStrategy} = this.data.value;
          return {
            topicFilter,
            subscriptionQos,
            converter: {
              type: converter.type,
              [converter.type]: {
                ...converter,
                ...(reportStrategy ? { reportStrategy } : {}),
              }
            }
          } as ConverterMappingFormValue;
        case MappingType.REQUESTS:
          return {
            requestType: this.data.value.requestType,
            requestValue: {
              [this.data.value.requestType]: this.data.value.requestValue
            } as Record<RequestType, RequestMappingData>
          };
        default:
          return this.data.value as DeviceConnectorMapping;
      }
    }
  }

  private createDataMappingForm(): void {
    this.mappingForm.addControl('topicFilter',
      this.fb.control('', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]));
    this.mappingForm.addControl('subscriptionQos', this.fb.control(0));
    this.mappingForm.addControl('converter', this.fb.group({
      type: [MqttConverterType.JSON, []],
      json: this.fb.group({
        deviceInfo: [{}, []],
        attributes: [[], []],
        timeseries: [[], []],
        reportStrategy: [{value: null, disabled: !this.data.withReportStrategy}],
      }),
      bytes: this.fb.group({
        deviceInfo: [{}, []],
        attributes: [[], []],
        timeseries: [[], []],
        reportStrategy: [{value: null, disabled: !this.data.withReportStrategy}],
      }),
      custom: this.fb.group({
        extension: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        extensionConfig: [{}, []],
        reportStrategy: [{value: null, disabled: !this.data.withReportStrategy}],
      }),
    }));
    this.mappingForm.patchValue(this.getFormValueData());
    this.mappingForm.get('converter.type').valueChanges.pipe(
      startWith(this.mappingForm.get('converter.type').value),
      takeUntil(this.destroy$)
    ).subscribe((value) => {
      const converterGroup = this.mappingForm.get('converter');
      converterGroup.get('json').disable({emitEvent: false});
      converterGroup.get('bytes').disable({emitEvent: false});
      converterGroup.get('custom').disable({emitEvent: false});
      converterGroup.get(value).enable({emitEvent: false});
    });
  }

  private createRequestMappingForm(): void {
    this.mappingForm.addControl('requestType', this.fb.control(RequestType.CONNECT_REQUEST, []));
    this.mappingForm.addControl('requestValue', this.fb.group({
      connectRequests: this.fb.group({
        topicFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        deviceInfo: [{}, []]
      }),
      disconnectRequests: this.fb.group({
        topicFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        deviceInfo: [{}, []]
      }),
      attributeRequests: this.fb.group({
        topicFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        deviceInfo: this.fb.group({
          deviceNameExpressionSource: [MQTTSourceType.MSG, []],
          deviceNameExpression: ['', [Validators.required]],
        }),
        attributeNameExpressionSource: [MQTTSourceType.MSG, []],
        attributeNameExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        topicExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        valueExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        retain: [false, []]
      }),
      attributeUpdates: this.fb.group({
        deviceNameFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        attributeFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        topicExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        valueExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        retain: [true, []]
      }),
      serverSideRpc: this.fb.group({
        type: [ServerSideRPCType.TWO_WAY, []],
        deviceNameFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        methodFilter: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        requestTopicExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        responseTopicExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        valueExpression: ['', [Validators.required, Validators.pattern(noLeadTrailSpacesRegex)]],
        responseTopicQoS: [0, []],
        responseTimeout: [10000, [Validators.required, Validators.min(1)]],
      }),
      reportStrategy: [{value: null, disabled: !this.data.withReportStrategy}],
    }));
    this.mappingForm.get('requestType').valueChanges.pipe(
      startWith(this.mappingForm.get('requestType').value),
      takeUntil(this.destroy$)
    ).subscribe((value) => {
      const requestValueGroup = this.mappingForm.get('requestValue');
      requestValueGroup.get('connectRequests').disable({emitEvent: false});
      requestValueGroup.get('disconnectRequests').disable({emitEvent: false});
      requestValueGroup.get('attributeRequests').disable({emitEvent: false});
      requestValueGroup.get('attributeUpdates').disable({emitEvent: false});
      requestValueGroup.get('serverSideRpc').disable({emitEvent: false});
      requestValueGroup.get(value).enable();
    });
    this.mappingForm.get('requestValue.serverSideRpc.type').valueChanges.pipe(
      takeUntil(this.destroy$)
    ).subscribe((value) => {
      const requestValueGroup = this.mappingForm.get('requestValue.serverSideRpc');
      if (value === ServerSideRPCType.ONE_WAY) {
        requestValueGroup.get('responseTopicExpression').disable({emitEvent: false});
        requestValueGroup.get('responseTopicQoS').disable({emitEvent: false});
        requestValueGroup.get('responseTimeout').disable({emitEvent: false});
      } else {
        requestValueGroup.get('responseTopicExpression').enable({emitEvent: false});
        requestValueGroup.get('responseTopicQoS').enable({emitEvent: false});
        requestValueGroup.get('responseTimeout').enable({emitEvent: false});
      }
    });
    this.mappingForm.patchValue(this.getFormValueData());
  }

  private createOPCUAMappingForm(): void {
    this.mappingForm = this.fb.group({
      deviceNodeSource: [OPCUaSourceType.PATH, []],
      deviceNodePattern: ['', [Validators.required]],
      deviceInfo: [{}, []],
      attributes: [[], []],
      timeseries: [[], []],
      rpc_methods: [[], []],
      attributes_updates: [[], []],
      method_calls: [[], []],
      reportStrategy: [{value: null, disabled: !this.data.withReportStrategy}],
    });
    this.mappingForm.patchValue(this.getFormValueData());
  }
}
