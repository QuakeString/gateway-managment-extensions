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

import { AfterViewInit, Component, Input, OnInit, ViewChild, ChangeDetectionStrategy, OnDestroy } from '@angular/core';
import { MatDialogRef } from '@angular/material/dialog';
import { MatSort } from '@angular/material/sort';
import { MatTableDataSource } from '@angular/material/table';
import { MatPaginator } from '@angular/material/paginator';
import { AggregationType, DataKeyType, PageLink, Direction, SortOrder, SharedModule } from '@shared/public-api';
import { WidgetContext } from '@home/models/widget-component.models';
import { GatewayLogData, LogLink, GatewayStatus } from './models/public-api';
import { CommonModule } from '@angular/common';
import { TranslateService } from '@ngx-translate/core';

@Component({
  selector: 'tb-gateway-logs',
  templateUrl: './gateway-logs.component.html',
  styleUrls: ['./gateway-logs.component.scss'],
  standalone: true,
  changeDetection: ChangeDetectionStrategy.Eager,
  imports: [
    CommonModule,
    SharedModule,
    ]
})
export class GatewayLogsComponent implements OnInit, AfterViewInit, OnDestroy {

  pageLink: PageLink;

  dataSource: MatTableDataSource<GatewayLogData>;

  displayedColumns = ['ts', 'status', 'message'];

  @Input()
  ctx: WidgetContext;

  @Input()
  dialogRef: MatDialogRef<any>;

  @ViewChild(MatSort) sort: MatSort;
  @ViewChild(MatPaginator) paginator: MatPaginator;

  logLinks: Array<LogLink>;

  activeLink: LogLink;

  gatewayLogLinks: Array<LogLink> = [
    {
      name: this.translate.instant('gateway.logs.columns.general'),
      key: 'LOGS'
    }, {
      name: this.translate.instant('gateway.logs.columns.service'),
      key: 'SERVICE_LOGS'
    },
    {
      name: this.translate.instant('gateway.logs.columns.connection'),
      key: 'CONNECTION_LOGS'
    }, {
      name: this.translate.instant('gateway.logs.columns.storage'),
      key: 'STORAGE_LOGS'
    },
    {
      key: 'EXTENSIONS_LOGS',
      name: this.translate.instant('gateway.logs.columns.extension'),
    }];


  constructor(
    private translate: TranslateService,
  ) {
    const sortOrder: SortOrder = {property: 'ts', direction: Direction.DESC};
    this.pageLink = new PageLink(10, 0, null, sortOrder);
    this.dataSource = new MatTableDataSource<GatewayLogData>([]);
  }

  ngOnInit(): void {
    this.updateWidgetTitle();
  }

  ngAfterViewInit(): void {
    this.dataSource.sort = this.sort;
    this.dataSource.paginator = this.paginator;
    this.ctx.defaultSubscription.onTimewindowChangeFunction = timewindow => {
      timewindow = this.rawValues(timewindow);
      this.ctx.defaultSubscription.options.timeWindowConfig = timewindow;
      this.ctx.defaultSubscription.updateDataSubscriptions();
      return timewindow;
    };
    if (this.ctx.settings.isConnectorLog && this.ctx.settings.connectorLogState) {
      const connector = this.ctx.stateController.getStateParams()[this.ctx.settings.connectorLogState];
      // Route by the log's SOURCE FILE, not by substring-matching the
      // whole message. The old `message.includes('_converter.py')`
      // rule mis-routed two ways:
      //   - Exception tracebacks that traverse the converter file
      //     are emitted by the connector logger but their stringified
      //     frames include `_converter.py` paths — wrongly routed
      //     to the Converter tab.
      //   - Connector logs whose text mentions the word "converter"
      //     (e.g. the name of the instance they dispatched to) read
      //     like converter logs even though they're connector-side.
      // The Python formatter prefixes every line with `[filename]`;
      // match on that bracketed prefix alone so routing tracks the
      // *emitter* rather than the surrounding text.
      const filenameMatch = /\[([^\]]+\.py)\]/;
      const sourceFileOf = (msg: string): string => {
        const m = filenameMatch.exec(msg || '');
        return m ? m[1] : '';
      };
      const isConverterSource = (msg: string) => sourceFileOf(msg).endsWith('_converter.py');
      this.logLinks = [{
        key: `${connector.key}_LOGS`,
        name: this.translate.instant('gateway.connector'),
        filterFn: (attrData) => !isConverterSource(attrData.message)
      }, {
        key: `${connector.key}_converter_LOGS`,
        name: this.translate.instant('gateway.converter'),
        filterFn: (attrData) => isConverterSource(attrData.message)
      }];
    } else {
      this.logLinks = this.gatewayLogLinks;
    }
    this.activeLink = this.logLinks[0];
    this.changeSubscription();
  }

  private updateWidgetTitle(): void {
    if (this.ctx.settings.isConnectorLog && this.ctx.settings.connectorLogState) {
      const widgetTitle = this.ctx.widgetConfig.title;
      const titlePlaceholder = '${connectorName}';
      if (widgetTitle.includes(titlePlaceholder)) {
        const connector = this.ctx.stateController.getStateParams()[this.ctx.settings.connectorLogState];
        this.ctx.widgetTitle = widgetTitle.replace(titlePlaceholder, connector.key);
      }
    }
  }


  private updateData() {
    if (this.ctx.defaultSubscription.data.length && this.ctx.defaultSubscription.data[0]) {
      let attrData = this.ctx.defaultSubscription.data[0].data.map(data => {
        const result = {
          ts: data[0],
          key: this.activeLink.key,
          message: data[1],
          status: 'INVALID LOG FORMAT' as GatewayStatus
        };

        try {
          result.message = /\[(.*)/.exec(data[1])[0];
        } catch (e) {
          result.message = data[1];
        }

        try {
          // The Rust gateway writes Rust's level names (WARN); the Python
          // one wrote WARNING. Both are the same level here.
          const level = data[1].match(/\|(\w+)\|/)[1];
          result.status = (level === 'WARN' ? GatewayStatus.WARNING : level) as GatewayStatus;
        } catch (e) {
          result.status = 'INVALID LOG FORMAT' as GatewayStatus;
        }

        return result;
      });
      if (this.activeLink.filterFn) {
        attrData = attrData.filter(data => this.activeLink.filterFn(data));
      }
      this.dataSource.data = attrData;
    }
  }

  onTabChanged(link: LogLink) {
    this.activeLink = link;
    this.changeSubscription();
  }

  statusClass(status: GatewayStatus): string {
    switch (status) {
      case GatewayStatus.DEBUG:
      case GatewayStatus.TRACE:
        return 'status status-debug';
      case GatewayStatus.WARNING:
        return 'status status-warning';
      case GatewayStatus.ERROR:
      case GatewayStatus.CRITICAL:
      case GatewayStatus.EXCEPTION:
        return 'status status-error';
      default:
        return 'status status-info';
    }
  }

  statusClassMsg(status?: GatewayStatus): string {
    if (status === GatewayStatus.EXCEPTION) {
      return 'msg-status-exception';
    }
  }

  trackByLogTs(_: number, log: GatewayLogData): number {
    return log.ts;
  }

  /**
   * Log lines are text: an aggregated window (the widget shipped with AVG over
   * 5 min) returns nothing for them. Always read the raw lines, newest first,
   * whatever the widget's or dashboard's time window says.
   */
  private rawValues<T extends { aggregation?: any }>(timewindow: T): T {
    if (!timewindow) {
      return timewindow;
    }
    const limit = Math.max(Number(timewindow.aggregation?.limit) || 0, 1000);
    return {...timewindow, aggregation: {...(timewindow.aggregation || {}), type: AggregationType.NONE, limit}};
  }

  /** Retry timer while the widget's entity is still being resolved. */
  private subscribeRetry: ReturnType<typeof setTimeout> | null = null;
  private subscribeAttempts = 0;

  ngOnDestroy(): void {
    if (this.subscribeRetry) {
      clearTimeout(this.subscribeRetry);
      this.subscribeRetry = null;
    }
  }

  private changeSubscription() {
    if (this.subscribeRetry) {
      clearTimeout(this.subscribeRetry);
      this.subscribeRetry = null;
    }
    // On a fresh page load the dashboard resolves the widget's entity (alias,
    // state entity) after this view is created, so the first call found no
    // entity and the logs were never subscribed: the table stayed "No
    // telemetry found" until something re-ran this. Try again until the
    // entity is known, however slow the server is (200 ms, growing to 2 s
    // between tries); the timer stops when the widget is destroyed.
    if (!(this.ctx.datasources?.length && this.ctx.datasources[0].entity && this.ctx.defaultSubscription?.options?.datasources)) {
      const delay = Math.min(200 * Math.pow(1.5, this.subscribeAttempts++), 2000);
      this.subscribeRetry = setTimeout(() => this.changeSubscription(), delay);
      return;
    }
    this.subscribeAttempts = 0;
    // The subscription builds each request from its own timeWindowConfig.
    const subscription = this.ctx.defaultSubscription as any;
    subscription.timeWindowConfig = this.rawValues(subscription.timeWindowConfig);
    this.ctx.defaultSubscription.options.datasources[0].dataKeys = [{
      name: this.activeLink.key,
      type: DataKeyType.timeseries,
      settings: {}
    }];
    this.ctx.defaultSubscription.unsubscribe();
    this.ctx.defaultSubscription.updateDataSubscriptions();
    this.ctx.defaultSubscription.callbacks.onDataUpdated = () => {
      this.updateData();
    };
  }
}
