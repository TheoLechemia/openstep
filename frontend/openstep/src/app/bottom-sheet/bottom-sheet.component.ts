import {
  ChangeDetectionStrategy, Component, ElementRef, EventEmitter, HostBinding, inject, Input, OnChanges, Output,
} from '@angular/core';

/** Release speed (px/ms) above which a drag goes to the next snap point in its direction */
const FLICK_SPEED = 0.4;
/** Moves under this distance (px) are a tap on the handle, not a drag */
const DRAG_THRESHOLD = 6;

/**
 * Mobile bottom sheet over a full screen map, with a drag handle and snap
 * points (`snapHeights`, from the lowest to the highest). Drag the handle or
 * the header (`[sheetHeader]` content) up / down, or tap the handle, to move
 * between them. `snap` is the index of the current snap point.
 *
 *   <app-bottom-sheet [snapHeights]="['300px', 'calc(100% - 84px)']" [(snap)]="level" label="Travels">
 *     <div sheetHeader>…</div>
 *     …body…
 *   </app-bottom-sheet>
 */
@Component({
  selector: 'app-bottom-sheet',
  standalone: true,
  templateUrl: './bottom-sheet.component.html',
  styleUrl: './bottom-sheet.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'd-flex flex-column' },
})
export class BottomSheetComponent implements OnChanges {
  /** CSS heights of the snap points (px, %, calc…), lowest first */
  @Input() snapHeights: string[] = ['300px', 'calc(100% - 84px)']; // top one: under the floating app header
  @Input() snap = 0;
  @Output() snapChange = new EventEmitter<number>();
  /** Accessible name of the sheet */
  @Input() label = '';

  @HostBinding('attr.role') readonly role = 'region';
  @HostBinding('attr.aria-label') get ariaLabel() { return this.label; }
  @HostBinding('class.is-dragging') dragging = false;

  private _el: HTMLElement = inject(ElementRef).nativeElement;
  private _drag?: {
    pointerId: number;
    startY: number;
    startHeight: number;
    snaps: number[]; // px, lowest first
    lastY: number;
    lastTime: number;
    speed: number; // px/ms, > 0 upwards
  };
  /** The click that follows a drag must not move the sheet */
  private _skipClick = false;

  get isTop(): boolean {
    return this.snap >= this.snapHeights.length - 1;
  }

  ngOnChanges(): void {
    this._applyHeight();
  }

  /** Tap on the handle: one snap point up, or down from the top one */
  step(): void {
    if (this._skipClick) {
      this._skipClick = false;
      return;
    }
    this._setSnap(this.isTop ? this.snap - 1 : this.snap + 1);
  }

  onPointerDown(event: PointerEvent): void {
    // Buttons and fields of the header keep working (the handle itself is a button)
    const target = event.target as HTMLElement;
    const control = target.closest('button, a, input, textarea, select');
    if (control && !control.classList.contains('sheet-handle')) return;
    if (event.button !== 0) return;

    this._drag = {
      pointerId: event.pointerId,
      startY: event.clientY,
      startHeight: this._el.offsetHeight,
      snaps: this._snapPixels(),
      lastY: event.clientY,
      lastTime: event.timeStamp,
      speed: 0,
    };
  }

  onPointerMove(event: PointerEvent): void {
    const drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    const moved = drag.startY - event.clientY;
    if (!this.dragging) {
      if (Math.abs(moved) < DRAG_THRESHOLD) return;
      // Only now: a simple tap must still reach the handle button
      this.dragging = true;
      (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    }

    const elapsed = event.timeStamp - drag.lastTime;
    if (elapsed > 0) drag.speed = (drag.lastY - event.clientY) / elapsed;
    drag.lastY = event.clientY;
    drag.lastTime = event.timeStamp;

    const min = drag.snaps[0];
    const max = drag.snaps[drag.snaps.length - 1];
    const height = Math.min(max, Math.max(min, drag.startHeight + moved));
    this._el.style.height = `${height}px`;
  }

  onPointerUp(event: PointerEvent): void {
    const drag = this._drag;
    if (!drag || event.pointerId !== drag.pointerId) return;
    this._drag = undefined;
    if (!this.dragging) return;

    this.dragging = false;
    this._skipClick = true;
    this._setSnap(this._releaseSnap(drag.snaps, this._el.offsetHeight, drag.speed));
    this._applyHeight();
    // No click after a drag on some browsers: do not swallow the next real tap
    setTimeout(() => (this._skipClick = false));
  }

  /** A quick flick goes to the next snap point in its direction, otherwise the nearest one */
  private _releaseSnap(snaps: number[], height: number, speed: number): number {
    if (speed > FLICK_SPEED) {
      const above = snaps.findIndex(s => s > height + 1);
      return above === -1 ? snaps.length - 1 : above;
    }
    if (speed < -FLICK_SPEED) {
      for (let i = snaps.length - 1; i >= 0; i--) {
        if (snaps[i] < height - 1) return i;
      }
      return 0;
    }
    let nearest = 0;
    snaps.forEach((s, i) => {
      if (Math.abs(s - height) < Math.abs(snaps[nearest] - height)) nearest = i;
    });
    return nearest;
  }

  private _setSnap(snap: number): void {
    snap = Math.max(0, Math.min(this.snapHeights.length - 1, snap));
    if (snap === this.snap) return;
    this.snap = snap;
    this._applyHeight();
    this.snapChange.emit(snap);
  }

  private _applyHeight(): void {
    const index = Math.max(0, Math.min(this.snapHeights.length - 1, this.snap));
    this._el.style.height = this.snapHeights[index];
  }

  /** Snap points in px (they can be %, calc…) */
  private _snapPixels(): number[] {
    const style = this._el.style;
    const current = style.height;
    style.transition = 'none';
    const pixels = this.snapHeights.map(height => {
      style.height = height;
      return this._el.offsetHeight;
    });
    style.height = current;
    // Read layout again before re-enabling the animation (no jump)
    void this._el.offsetHeight;
    style.transition = '';
    return pixels;
  }
}
