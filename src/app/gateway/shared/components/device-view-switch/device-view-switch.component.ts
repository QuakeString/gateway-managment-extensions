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

import {
  afterNextRender,
  ChangeDetectionStrategy,
  Component,
  ElementRef,
  EventEmitter,
  inject,
  Injector,
  Input,
  Output
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { SharedModule } from '@shared/public-api';

/** What a device dialog shows: how to reach the device, or what is read from it. */
export type DeviceDialogView = 'connection' | 'mapping';

/** The view a device dialog opens on: a new device starts on its connection,
 *  a saved one on its data mapping, the part that changes after commissioning. */
export function initialDeviceDialogView(isEdit: boolean): DeviceDialogView {
  return isEdit ? 'mapping' : 'connection';
}

/**
 * The Connection | Data Mapping switch in a device dialog's title bar,
 * the same in every connector's device dialog.
 */
@Component({
  selector: 'st-device-view-switch',
  template: `
    <tb-toggle-select class="st-device-view-switch" appearance="fill"
                      [ngModel]="view" (ngModelChange)="switchTo($event)">
      <tb-toggle-option value="connection">{{ 'gateway.device-view-connection' | translate }}</tb-toggle-option>
      <tb-toggle-option value="mapping">{{ 'gateway.device-view-mapping' | translate }}</tb-toggle-option>
    </tb-toggle-select>
  `,
  styleUrls: ['./device-view-switch.component.scss'],
  changeDetection: ChangeDetectionStrategy.OnPush,
  standalone: true,
  imports: [CommonModule, SharedModule],
})
export class DeviceViewSwitchComponent {
  @Input() view: DeviceDialogView = 'connection';
  @Output() viewChange = new EventEmitter<DeviceDialogView>();

  private readonly host = inject(ElementRef<HTMLElement>);
  private readonly injector = inject(Injector);
  private glideEnd?: () => void;

  /** Switches the view, and lets the centred dialog glide to its new height
   *  instead of jumping. */
  switchTo(view: DeviceDialogView): void {
    const surface = (this.host.nativeElement as HTMLElement).closest<HTMLElement>('.mat-mdc-dialog-surface');
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    // From the height on screen, even half way through a glide.
    const from = surface?.getBoundingClientRect().height;
    this.glideEnd?.();
    this.viewChange.emit(view);
    if (!surface || reduced || !from) {
      return;
    }
    // After the new view is rendered and before it is painted.
    afterNextRender(() => {
      const to = surface.getBoundingClientRect().height;
      if (Math.abs(to - from) < 2) {
        return;
      }
      surface.style.height = `${from}px`;
      surface.style.overflow = 'hidden';
      surface.getBoundingClientRect();
      surface.style.transition = 'height 200ms ease';
      surface.style.height = `${to}px`;
      const done = () => {
        clearTimeout(timer);
        surface.removeEventListener('transitionend', onEnd);
        surface.style.removeProperty('height');
        surface.style.removeProperty('overflow');
        surface.style.removeProperty('transition');
        this.glideEnd = undefined;
      };
      const onEnd = (e: TransitionEvent) => e.target === surface && done();
      const timer = setTimeout(done, 300);
      surface.addEventListener('transitionend', onEnd);
      this.glideEnd = done;
    }, {injector: this.injector});
  }
}
