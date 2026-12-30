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

import { ChangeDetectionStrategy, ChangeDetectorRef, Component, Inject, OnDestroy, signal, ViewEncapsulation } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { SharedModule } from '@shared/public-api';
import { DeviceService } from '@core/public-api';
import { Subscription } from 'rxjs';
import {
  allValuesSelected,
  BrowsedNode,
  canExpand,
  expandToValues,
  hasUnread,
  OpcUaTreeNode,
  OpcUaTreeRow,
  PickedDevice,
  pickedDevices,
  setSelected,
  toggleValues,
  toTreeNodes,
  treeRows,
  valuesBelow,
} from './opc-ua-node-tree';

/** One EndpointDescription returned by opcua_discoverEndpoints. Multiple
 *  endpoints can share an applicationUri — they're the same server with
 *  different security policy/mode/token combinations. */
interface Endpoint {
  endpointUrl: string;
  securityPolicyUri: string;
  securityMode: string;
  securityLevel: number;
  userTokenTypes?: string[];
  applicationUri?: string;
}

/** One server in the left-panel list. May come from a URL probe (user
 *  typed the URL in server-config) OR from a network search. */
interface ScanServer {
  id: string;
  applicationUri: string;
  applicationName: string;
  productUri: string;
  endpointUrl: string;
  securityPolicyUri: string;
  securityMode: string;
  discoveryUrls: string[];
  endpoints: Endpoint[];
  objects: OpcUaTreeNode[];
  origin: 'probe' | 'scan';
  selectedEndpointIndex: number;
  /** Why the gateway could not read the server's objects. */
  objectsError?: string;
  warnings?: string[];
}

/** A server that also answers without a path lists every endpoint twice; the
 *  one with the path is enough here. */
function withoutShortAddresses(endpoints: Endpoint[]): Endpoint[] {
  const parts = (endpoint: Endpoint) => /^(\w[\w.+-]*:\/\/[^/]*)\/?(.*)$/.exec(endpoint.endpointUrl || '') ?? ['', '', ''];
  return endpoints.filter(endpoint => {
    const [, host, path] = parts(endpoint);
    return path || !endpoints.some(other => {
      const [, otherHost, otherPath] = parts(other);
      return otherPath && otherHost === host
        && other.securityPolicyUri === endpoint.securityPolicyUri
        && other.securityMode === endpoint.securityMode;
    });
  });
}

export interface OpcUaScanDialogData {
  gatewayDeviceId: string;
  connectorName: string;
  /** If present, the dialog auto-probes this URL on open and shows its
   *  server entry in the left list. The operator can still click "Scan
   *  network" to look for other servers. */
  initialUrl?: string;
  /** Existing mapping device-node NodeIds — shown dimmed so the operator
   *  doesn't re-add what's already mapped. */
  existingDeviceNodes?: string[];
}

export interface OpcUaScanDialogResult {
  endpointUrl: string;
  securityPolicy: string;
  /** Object nodes the operator ticked in the right panel. Each entry
   *  carries the tags (Variables at any depth) they ticked below that
   *  device — empty array if the operator only wanted the device
   *  container with no prefilled timeseries. */
  devices: PickedDevice[];
}

@Component({
  selector: 'tb-opc-ua-scan-dialog',
  templateUrl: './opc-ua-scan-dialog.component.html',
  styleUrls: ['./opc-ua-scan-dialog.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  // Encapsulation.None so the SCSS can reach the `.cdk-overlay-pane` +
  // `.mat-mdc-dialog-container` that wrap this dialog — needed to
  // force full-screen behaviour on xs + sm breakpoints (tb-fullscreen-
  // dialog only activates < 600px, but tablets break the layout too).
  // All selectors in the SCSS are prefixed with `.opc-scan-dialog-panel`
  // so this doesn't leak globally.
  encapsulation: ViewEncapsulation.None,
  standalone: true,
  imports: [CommonModule, SharedModule, ReactiveFormsModule],
})
export class OpcUaScanDialogComponent implements OnDestroy {

  /** URL input lives inside the dialog now — operator can edit it, hit
   *  Discover to (re)probe, or tap Scan network to search for servers.
   *  Prefilled from whatever was in the Server tab URL field when the
   *  dialog opened. */
  urlInput = new FormControl('');

  /** Which addresses Scan network tries; empty for the gateway's own
   *  networks. */
  networkInput = new FormControl('');
  /** What the last search covered and found, as a translation key. */
  readonly scanSummary = signal<{ text: string; params?: Record<string, unknown> } | null>(null);

  probing = false;     // URL probe in flight
  scanning = false;    // network search in flight
  warnings: string[] = [];
  globalError: string | null = null;

  servers: ScanServer[] = [];
  selectedServerId: string | null = null;

  existingSet: Set<string>;

  /** Filters the tree by name or NodeId, at any depth. */
  nodeSearch = new FormControl('');
  /** The lines of the selected server's tree on screen, and how many there
   *  are: a large folder is drawn a piece at a time. */
  rows: OpcUaTreeRow[] = [];
  rowCount = 0;
  private static readonly ROWS_STEP = 300;
  private rowCap = OpcUaScanDialogComponent.ROWS_STEP;
  /** Searching, but some folders have not been read yet. */
  searchIncomplete = false;
  private picked: PickedDevice[] = [];

  readonly canExpand = canExpand;
  readonly valuesBelow = valuesBelow;
  readonly allValuesSelected = allValuesSelected;

  private searchSub: Subscription;

  /** Held references so Cancel can abort an in-flight RPC. */
  private probeSub?: Subscription;
  private scanSub?: Subscription;
  private browseSubs = new Set<Subscription>();

  fullscreen = false;

  /** The header button: the whole window, or back to the dialog size. */
  toggleFullscreen(): void {
    this.fullscreen = !this.fullscreen;
    if (this.fullscreen) {
      this.dialogRef.addPanelClass('st-opc-scan-fullscreen');
      this.dialogRef.updateSize('100vw', '100vh');
    } else {
      this.dialogRef.removePanelClass('st-opc-scan-fullscreen');
      this.dialogRef.updateSize('900px', 'auto');
    }
    this.cd.markForCheck();
  }

  constructor(
    private dialogRef: MatDialogRef<OpcUaScanDialogComponent, OpcUaScanDialogResult | null>,
    @Inject(MAT_DIALOG_DATA) public data: OpcUaScanDialogData,
    private deviceService: DeviceService,
    private cd: ChangeDetectorRef,
  ) {
    this.existingSet = new Set((data.existingDeviceNodes || []).filter(Boolean));
    this.urlInput.setValue(data.initialUrl || '');
    this.searchSub = this.nodeSearch.valueChanges.subscribe(() => {
      this.rowCap = OpcUaScanDialogComponent.ROWS_STEP;
      this.loadForSearch();
      this.updateTree();
    });
    if (data.initialUrl) {
      // Convenience: if the operator had a URL in the Server tab, probe
      // it right away. They can still cancel and/or tap Scan network.
      this.probeUrl(data.initialUrl);
    }
  }

  ngOnDestroy(): void {
    this.probeSub?.unsubscribe();
    this.scanSub?.unsubscribe();
    this.searchSub.unsubscribe();
    this.browseSubs.forEach(sub => sub.unsubscribe());
  }

  /** Fired by the in-dialog Discover button. Uses whatever is currently
   *  in the URL input — empty URL is a no-op. */
  discoverFromInput(): void {
    const url = (this.urlInput.value || '').trim();
    if (!url) return;
    this.probeUrl(url);
  }

  cancelProbe(): void {
    this.probeSub?.unsubscribe();
    this.probeSub = undefined;
    this.probing = false;
    this.cd.markForCheck();
  }

  cancelScan(): void {
    this.scanSub?.unsubscribe();
    this.scanSub = undefined;
    this.scanning = false;
    this.cd.markForCheck();
  }

  dismissError(): void {
    this.globalError = null;
    this.cd.markForCheck();
  }

  /** Maps gateway backend error payloads to user-facing text. Any
   *  routing-style failure (404, no error string, or common "not
   *  found / disabled / unreachable" wording) collapses to a single
   *  actionable prompt — "enable the connector". Only surfaces the
   *  raw error when the backend returned something specific the
   *  operator can act on (e.g. "Invalid node id"). */
  private translateBackendError(body: any): string {
    const raw = ((body?.error as string | undefined) || '').trim();
    const lower = raw.toLowerCase();
    const routingIssue = !raw
      || lower.includes('not found')
      || lower.includes('disabled')
      || lower.includes('unreachable')
      || body?.code === 404;
    if (routingIssue) {
      return 'Connector is disabled or not responding. Enable it in the Connectors list and try again.';
    }
    return raw;
  }

  get selectedServer(): ScanServer | undefined {
    return this.servers.find(s => s.id === this.selectedServerId);
  }

  // ---------------------------------------------------------------------
  // Left panel: probe + scan
  // ---------------------------------------------------------------------

  /** Probe the given URL via `opcua_scanServers` with probeUrl param — the
   *  backend returns the same ScanServer shape as a network search so the UI
   *  only has to merge one list. Cancellable via cancelProbe(). */
  probeUrl(url: string): void {
    if (!url) return;
    this.probeSub?.unsubscribe();
    this.probing = true;
    this.globalError = null;
    this.cd.markForCheck();

    this.probeSub = this.deviceService.sendTwoWayRpcCommand(this.data.gatewayDeviceId, {
      method: 'opcua_scanServers',
      params: { probeUrl: url },
      timeout: 20000,
    }).subscribe({
      next: (res: any) => {
        this.probing = false;
        const body = res?.result ?? res ?? {};
        if (body.success === false || body.error) {
          this.globalError = this.translateBackendError(body);
          this.cd.markForCheck();
          return;
        }
        this.mergeServers(body.servers || [], body.warnings || [], 'probe');
        if (!this.selectedServerId && this.servers.length) {
          this.selectServer(this.servers[0]);
        }
        this.cd.markForCheck();
      },
      error: () => {
        this.probing = false;
        this.globalError = 'Connector is disabled or not responding. Enable it in the Connectors list and try again.';
        this.cd.markForCheck();
      },
    });
  }

  /** The gateway tries the OPC UA port on every address of a network: its
   *  own, or the one entered. Cancellable via cancelScan(). */
  scanNetwork(): void {
    this.scanSub?.unsubscribe();
    this.scanning = true;
    this.globalError = null;
    this.warnings = [];
    this.scanSummary.set(null);
    this.cd.markForCheck();

    const network = (this.networkInput.value || '').trim();
    this.scanSub = this.deviceService.sendTwoWayRpcCommand(this.data.gatewayDeviceId, {
      method: 'opcua_scanServers',
      params: network ? { network } : {},
      timeout: 35000,
    }).subscribe({
      next: (res: any) => {
        this.scanning = false;
        const body = res?.result ?? res ?? {};
        if (body.success === false || body.error) {
          this.globalError = this.translateBackendError(body);
          this.cd.markForCheck();
          return;
        }
        // A gateway up to 4.18.6 does not try addresses, and its warnings are
        // only about the discovery server it did ask.
        const searched = Array.isArray(body.networks);
        this.mergeServers(body.servers || [], searched ? body.warnings || [] : [], 'scan');
        this.scanSummary.set(this.summaryOf(body, searched));
        const found = new Set((body.servers || []).map((server: any) => this.serverId(server)));
        const first = this.servers.find(server => found.has(server.id));
        if (first && !found.has(this.selectedServerId)) {
          this.selectServer(first);
        }
        this.cd.markForCheck();
      },
      error: () => {
        this.scanning = false;
        this.globalError = 'Connector is disabled or not responding. Enable it in the Connectors list and try again.';
        this.cd.markForCheck();
      },
    });
  }

  private summaryOf(body: any, searched: boolean): { text: string; params?: Record<string, unknown> } {
    const count = (body.servers || []).length;
    if (!searched) {
      return { text: 'gateway.opc-scan.unsupported' };
    }
    if (!body.networks.length) {
      return { text: 'gateway.opc-scan.no-network' };
    }
    const params = { networks: body.networks.join(', '), count };
    return { text: count ? 'gateway.opc-scan.result' : 'gateway.opc-scan.nothing-found', params };
  }

  /** The same server under the same address is one entry. The application
   *  URI alone is not enough: devices of one type often share it. */
  private serverId(server: any): string {
    const uri = (server.applicationUri || '').trim();
    const address = (server.discoveryUrls?.[0] || server.endpointUrl || '')
      .trim().toLowerCase().replace(/^opc\.tcp:\/\//, '').replace(/\/.*$/, '');
    if (!uri && !address) return '';
    return `${uri}|${address && !/:\d+$/.test(address) ? address + ':4840' : address}`;
  }

  /** Deduplicate by serverId. Existing entries keep their selection/expansion
   *  state — only their endpoint/objects metadata is refreshed. */
  private mergeServers(incoming: any[], warnings: string[], origin: 'probe' | 'scan'): void {
    if (warnings?.length) {
      this.warnings = [...this.warnings, ...warnings];
    }
    for (const s of incoming) {
      const id = this.serverId(s);
      if (!id) continue;

      const endpoints: Endpoint[] = (s.endpoints || []).length
        ? withoutShortAddresses(s.endpoints)
        : (s.endpointUrl ? [{
            endpointUrl: s.endpointUrl,
            securityPolicyUri: s.securityPolicyUri || '',
            securityMode: s.securityMode || '',
            securityLevel: 0,
            userTokenTypes: [],
            applicationUri: s.applicationUri,
          }] : []);

      const existing = this.servers.find(e => e.id === id);
      if (existing) {
        // Merge: keep operator's selected endpoint + per-device state.
        existing.endpoints = endpoints.length ? endpoints : existing.endpoints;
        existing.endpointUrl = s.endpointUrl || existing.endpointUrl;
        existing.securityPolicyUri = s.securityPolicyUri || existing.securityPolicyUri;
        existing.securityMode = s.securityMode || existing.securityMode;
        existing.applicationName = s.applicationName || existing.applicationName;
        existing.productUri = s.productUri || existing.productUri;
        existing.objects = this.mergeObjects(existing.objects, s.objects || []);
        existing.objectsError = s.objectsError;
      } else {
        this.servers.push({
          id,
          applicationUri: s.applicationUri || '',
          applicationName: s.applicationName || '',
          productUri: s.productUri || '',
          endpointUrl: s.endpointUrl || (endpoints[0]?.endpointUrl ?? ''),
          securityPolicyUri: s.securityPolicyUri || (endpoints[0]?.securityPolicyUri ?? ''),
          securityMode: s.securityMode || (endpoints[0]?.securityMode ?? ''),
          discoveryUrls: s.discoveryUrls || [],
          endpoints,
          objects: toTreeNodes(s.objects || []),
          objectsError: s.objectsError,
          origin,
          selectedEndpointIndex: 0,
        });
      }
    }
    this.updateTree();
  }

  private mergeObjects(existing: OpcUaTreeNode[], incoming: BrowsedNode[]): OpcUaTreeNode[] {
    const known = new Set(existing.map(o => o.nodeId));
    return [...existing, ...toTreeNodes(incoming.filter(o => !known.has(o.nodeId)))];
  }

  /** No endpoint lets a client in without a login, so the gateway cannot
   *  show the server's data here. */
  needsLogin(server: ScanServer): boolean {
    const types = server.endpoints.map(endpoint => endpoint.userTokenTypes ?? []);
    return types.some(list => list.length) && !types.some(list => list.includes('Anonymous'));
  }

  selectServer(server: ScanServer): void {
    this.selectedServerId = server.id;
    this.rowCap = OpcUaScanDialogComponent.ROWS_STEP;
    this.loadForSearch();
    this.updateTree();
  }

  // ---------------------------------------------------------------------
  // Right panel: endpoint pick, device/tag selection, lazy browse
  // ---------------------------------------------------------------------

  pickEndpoint(index: number): void {
    const srv = this.selectedServer;
    if (!srv || !srv.endpoints[index]) return;
    srv.selectedEndpointIndex = index;
    const ep = srv.endpoints[index];
    srv.endpointUrl = ep.endpointUrl;
    srv.securityPolicyUri = ep.securityPolicyUri;
    srv.securityMode = ep.securityMode;
    this.cd.markForCheck();
  }

  /** What is drawn and counted follows from the tree: call after every
   *  change to it. */
  private updateTree(): void {
    const objects = this.selectedServer?.objects ?? [];
    const search = this.nodeSearch.value || '';
    const rows = treeRows(objects, search);
    this.rowCount = rows.length;
    this.rows = rows.slice(0, this.rowCap);
    this.searchIncomplete = !!search.trim() && hasUnread(objects);
    this.picked = pickedDevices(objects);
    this.cd.markForCheck();
  }

  showMoreRows(): void {
    this.rowCap += OpcUaScanDialogComponent.ROWS_STEP;
    this.updateTree();
  }

  toggleSelect(node: OpcUaTreeNode): void {
    if (this.isExisting(node)) return;
    setSelected(node, !node.selected);
    this.updateTree();
  }

  toggleAllValues(node: OpcUaTreeNode): void {
    toggleValues(node);
    this.updateTree();
  }

  /** Opens or closes a folder. The first time, the gateway reads everything
   *  below it, however deep; what does not fit one answer is read when that
   *  folder is opened. A gateway older than 4.18.5 answers one level at a
   *  time, which works the same way, a click per level. */
  toggleExpand(node: OpcUaTreeNode): void {
    if (node.expanded) {
      node.expanded = false;
    } else {
      node.expanded = true;
      if (!node.children) {
        this.load(node);
      }
    }
    this.updateTree();
  }

  /** The next children of a folder that has more than fit one answer. */
  loadMore(node: OpcUaTreeNode): void {
    this.load(node);
    this.updateTree();
  }

  private load(node: OpcUaTreeNode, done?: () => void): void {
    const srv = this.selectedServer;
    if (!srv || node.loading) return;
    node.loading = true;
    node.loadError = undefined;
    const finish = (error?: string) => {
      node.loading = false;
      node.loadError = error;
      this.updateTree();
      done?.();
    };
    this.browseSubs.add(this.deviceService.sendTwoWayRpcCommand(this.data.gatewayDeviceId, {
      method: 'opcua_browseUrl',
      params: {
        url: srv.endpointUrl || srv.discoveryUrls[0],
        nodeId: node.nodeId,
        recursive: true,
        offset: node.fetched,
      },
      timeout: 20000,
    }).subscribe({
      next: (res: any) => {
        const body = res?.result ?? res ?? {};
        if (body.success === false || body.error) {
          finish(this.translateBackendError(body));
          return;
        }
        const children: BrowsedNode[] = body.children || [];
        const first = !node.children;
        node.children = [...(node.children ?? []), ...toTreeNodes(children, node)];
        node.fetched += children.length;
        node.total = children.length ? (body.total ?? node.fetched) : node.fetched;
        if (first) {
          expandToValues(node);
        }
        finish();
      },
      error: () => finish('Connector is disabled or not responding.'),
    }));
  }

  /** A search looks everywhere, so it reads the folders under Objects that
   *  have not been opened yet, one after the other. */
  private loadForSearch(): void {
    if (!(this.nodeSearch.value || '').trim()) return;
    const objects = this.selectedServer?.objects ?? [];
    if (objects.some(o => o.loading)) return;
    const next = objects.find(o => !o.children && !o.loadError);
    if (next) {
      this.load(next, () => this.loadForSearch());
    }
  }

  isExisting(node: OpcUaTreeNode): boolean {
    return !node.isVariable && this.existingSet.has(node.nodeId);
  }

  selectedDeviceCount(): number {
    return this.picked.length;
  }

  selectedTagCount(): number {
    return this.picked.reduce((count, device) => count + device.tags.length, 0);
  }

  // ---------------------------------------------------------------------
  // Result
  // ---------------------------------------------------------------------

  apply(): void {
    const srv = this.selectedServer;
    if (!srv || !srv.endpointUrl) return;
    const policy = (srv.securityPolicyUri || '').split('#').pop() || '';

    this.dialogRef.close({
      endpointUrl: srv.endpointUrl,
      securityPolicy: policy,
      devices: this.picked,
    });
  }

  cancel(): void {
    this.dialogRef.close(null);
  }

  /** Clear the server list + warnings. Leaves the URL input intact so
   *  the operator can re-run Discover/Scan without retyping. */
  clearResults(): void {
    this.cancelProbe();
    this.cancelScan();
    this.servers = [];
    this.warnings = [];
    this.selectedServerId = null;
    this.globalError = null;
    this.updateTree();
  }

  trackServer(_: number, s: ScanServer): string {
    return s.id;
  }

  trackRow(_: number, row: OpcUaTreeRow): string {
    return row.id;
  }

  shortPolicy(uri: string): string {
    return (uri || '').split('#').pop() || uri || '—';
  }
}
