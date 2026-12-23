import { Component, Input, OnChanges, OnDestroy, SimpleChanges, signal } from '@angular/core';

@Component({
  selector: 'app-error-alert',
  standalone: true,
  template: `
    @if (visible()) {
      <div class="error-banner {{ className }}" role="alert" aria-live="assertive" animate.enter="aviso-entrada" animate.leave="aviso-salida">
        <i class="bi bi-exclamation-circle" aria-hidden="true"></i>
        <div class="message-content">
          <span>{{ message }}</span>
          <ng-content />
        </div>
        <button type="button" class="close-button" aria-label="Cerrar aviso" (click)="dismiss()">
          <i class="bi bi-x-lg" aria-hidden="true"></i>
        </button>
      </div>
    }
  `,
  styles: [`
    .error-banner {
      display: flex;
      align-items: center;
      gap: 0.5rem;
      color: #842029;
      background: #f8d7da;
      border: 1px solid #f5c2c7;
      border-radius: 8px;
      font-size: 0.85rem;
    }

    .message-content {
      flex: 1;
      min-width: 0;
    }

    .close-button {
      display: grid;
      place-items: center;
      flex: 0 0 2rem;
      width: 2rem;
      height: 2rem;
      padding: 0;
      color: inherit;
      background: transparent;
      border: 0;
      border-radius: 4px;
      cursor: pointer;
      opacity: 0.75;
    }

    .close-button:hover,
    .close-button:focus-visible {
      opacity: 1;
      background: rgb(132 32 41 / 10%);
    }
  `]
})
export class ErrorAlertComponent implements OnChanges, OnDestroy {
  @Input({ required: true }) message = '';
  @Input() className = 'py-2 px-3 mb-3';

  readonly visible = signal(false);
  private timeoutId: ReturnType<typeof setTimeout> | undefined;

  ngOnChanges(changes: SimpleChanges): void {
    if (!changes['message']) return;
    this.clearTimer();
    this.visible.set(Boolean(this.message));
    if (this.message) this.timeoutId = setTimeout(() => this.visible.set(false), 7000);
  }

  ngOnDestroy(): void {
    this.clearTimer();
  }

  dismiss(): void {
    this.clearTimer();
    this.visible.set(false);
  }

  private clearTimer(): void {
    if (this.timeoutId !== undefined) clearTimeout(this.timeoutId);
  }
}