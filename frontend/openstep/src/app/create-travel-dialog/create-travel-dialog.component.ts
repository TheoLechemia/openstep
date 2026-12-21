import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MatButtonModule } from '@angular/material/button';
import { MAT_DIALOG_DATA, MatDialogModule, MatDialogRef } from '@angular/material/dialog';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatInputModule } from '@angular/material/input';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressSpinnerModule } from '@angular/material/progress-spinner';
import { MatSlideToggleModule } from '@angular/material/slide-toggle';
import { MatDatepickerModule } from '@angular/material/datepicker';
import { MatNativeDateModule } from '@angular/material/core';
import { CommonModule } from '@angular/common';
import { ApiService } from '../api.service';
import { resizeImage } from '../image-resize';

@Component({
  selector: 'app-create-travel-dialog',
  standalone: true,
  imports: [
    CommonModule,
    FormsModule,
    MatDialogModule,
    MatButtonModule,
    MatFormFieldModule,
    MatInputModule,
    MatIconModule,
    MatProgressSpinnerModule,
    MatSlideToggleModule,
    MatDatepickerModule,
    MatNativeDateModule,
  ],
  templateUrl: './create-travel-dialog.component.html',
  styleUrl: './create-travel-dialog.component.scss',
})
export class CreateTravelDialogComponent {
  name = '';
  description = '';
  startDate: Date | null = null;
  endDate: Date | null = null;
  isPublic = true;
  photo: File | null = null;
  photoPreview: string | null = null;
  loading = false;
  error = '';

  /** Travel being edited; null when creating a new one. */
  readonly travel: any = inject(MAT_DIALOG_DATA, { optional: true })?.travel ?? null;

  get isEdit(): boolean {
    return !!this.travel;
  }

  constructor(private _api: ApiService, private _dialogRef: MatDialogRef<CreateTravelDialogComponent>) {
    if (this.travel) {
      this.name = this.travel.name ?? '';
      this.description = this.travel.description ?? '';
      this.startDate = this.parseDate(this.travel.start_date);
      this.endDate = this.parseDate(this.travel.end_date);
      this.isPublic = !!this.travel.is_public;
      this.photoPreview = this.travel.main_photo ?? null;
    }
  }

  onPhotoSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files && input.files[0]) {
      this.photo = input.files[0];
      const reader = new FileReader();
      reader.onload = e => (this.photoPreview = e.target?.result as string);
      reader.readAsDataURL(this.photo);
    }
  }

  async submit(): Promise<void> {
    if (!this.name || !this.startDate || (!this.photo && !this.isEdit)) {
      this.error = 'Name, start date and media are mandatory.';
      return;
    }
    this.loading = true;
    this.error = '';
    const fd = new FormData();
    fd.append('name', this.name);
    fd.append('description', this.description);
    fd.append('start_date', this.formatDate(this.startDate));
    if (this.endDate) {
      fd.append('end_date', this.formatDate(this.endDate));
    } else if (this.isEdit) {
      fd.append('end_date', ''); // clears the end date
    }
    fd.append('is_public', String(this.isPublic));
    if (this.photo) {
      const photo = await resizeImage(this.photo);
      fd.append('main_photo', photo, photo.name);
    }

    const request$ = this.isEdit
      ? this._api.updateTravel(this.travel.uuid, fd)
      : this._api.createTravel(fd);

    request$.subscribe({
      next: (travel) => {
        this.loading = false;
        this._dialogRef.close(travel);
      },
      error: (err) => {
        this.loading = false;
        this.error = JSON.stringify(err.error) || (this.isEdit ? 'Erreur lors de la modification.' : 'Erreur lors de la création.');
      },
    });
  }

  /** Formats with local date parts: toISOString() would shift the day in UTC+ timezones. */
  private formatDate(d: Date): string {
    const pad = (n: number) => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  }

  /** Parses 'YYYY-MM-DD' as a local date (new Date('YYYY-MM-DD') would be UTC midnight). */
  private parseDate(value: string | null | undefined): Date | null {
    if (!value) return null;
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }
}
