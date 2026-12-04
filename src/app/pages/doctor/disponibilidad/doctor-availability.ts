import { Component, inject, OnInit, signal } from '@angular/core';
import { NgIf, NgFor, NgClass } from '@angular/common';
import { AuthService } from '../../../services/auth.service';
import { AvailabilityService, DoctorAvailabilityRow } from '../../../services/availability.service';
import { DoctorsService } from '../../medicos/doctors.service';

type Modality = 'presencial' | 'virtual';

interface AvailabilityEntry {
  dayOfWeek: number;
  startTime: string;
  endTime: string;
  slotDurationMinutes: number;
  modality: Modality;
}

@Component({
  selector: 'app-doctor-availability',
  standalone: true,
  imports: [NgIf, NgFor, NgClass],
  templateUrl: './doctor-availability.html',
  styleUrl: './doctor-availability.css',
})
export class DoctorAvailabilityComponent implements OnInit {
  private readonly auth = inject(AuthService);
  private readonly availabilityService = inject(AvailabilityService);
  private readonly doctorsService = inject(DoctorsService);
  readonly days = ['Domingo','Lunes','Martes','Miércoles','Jueves','Viernes','Sábado'];
  readonly weekDays = [{id:1,label:'Lunes'},{id:2,label:'Martes'},{id:3,label:'Miércoles'},{id:4,label:'Jueves'},{id:5,label:'Viernes'},{id:6,label:'Sábado'},{id:0,label:'Domingo'}];
  // Cada celda representa una hora completa; el último bloque termina a las 19:00.
  readonly gridHours = Array.from({length: 11}, (_, i) => `${String(i + 8).padStart(2, '0')}:00`);
  readonly loading = this.availabilityService.loading;
  readonly currentAvailability = this.availabilityService.availability;

  doctorId = signal<string | null>(null);
  saving = signal(false);
  generating = signal(false);
  successMsg = signal('');
  errorMsg = signal('');

  entries = signal<AvailabilityEntry[]>([]);
  selectedModality = signal<Modality>('presencial');

  async ngOnInit(): Promise<void> {
    const user = this.auth.currentUser();
    if (user) {
      const doctor = await this.doctorsService.getByProfileId(user.id);
      if (doctor) {
        this.doctorId.set(doctor.id);
        await this.availabilityService.loadAvailability(doctor.id);
        // Mapear disponibilidad existente a entries
        this.entries.set(
          this.currentAvailability().map((a) => ({
            dayOfWeek: a.day_of_week,
            startTime: a.start_time,
            endTime: a.end_time,
            slotDurationMinutes: a.slot_duration_minutes,
            modality: a.modality,
          }))
        );
      }
    }
  }

  toggleHour(dayOfWeek: number, startTime: string): void {
    const endTime = this.minutesToTime(this.timeInMinutes(startTime) + 60);
    const existing = this.entries().findIndex((entry) => entry.dayOfWeek === dayOfWeek && entry.startTime === startTime && entry.endTime === endTime && entry.slotDurationMinutes === 60 && entry.modality === this.selectedModality());
    if (existing >= 0) { this.removeEntry(existing); return; }
    const overlaps = this.entries().filter((entry) => entry.dayOfWeek === dayOfWeek && entry.startTime < endTime && entry.endTime > startTime);
    if (overlaps.length) {
      const canConvert = overlaps.every((entry) => entry.slotDurationMinutes !== 60 && entry.startTime <= startTime && entry.endTime >= endTime);
      if (!canConvert) { this.errorMsg.set('Ese bloque se cruza con otro horario. Elimina primero el horario que lo cubre.'); return; }
      const converted = overlaps.flatMap((entry) => {
        const blocks: AvailabilityEntry[] = [];
        for (let minute = this.timeInMinutes(entry.startTime); minute + 60 <= this.timeInMinutes(entry.endTime); minute += 60) {
          const from = this.minutesToTime(minute), to = this.minutesToTime(minute + 60);
          if (from !== startTime) blocks.push({ dayOfWeek, startTime: from, endTime: to, slotDurationMinutes: 60, modality: entry.modality });
        }
        return blocks;
      });
      this.entries.update((list) => [...list.filter((entry) => !overlaps.includes(entry)), ...converted]);
      this.errorMsg.set('');
      return;
    }
    this.errorMsg.set('');
    this.entries.update((list) => [...list, { dayOfWeek, startTime, endTime, slotDurationMinutes: 60, modality: this.selectedModality() }]);
  }

  isHourSelected(dayOfWeek: number, startTime: string): boolean {
    const end = this.minutesToTime(this.timeInMinutes(startTime) + 60);
    return this.entries().some((entry) => entry.dayOfWeek === dayOfWeek && entry.startTime < end && entry.endTime > startTime);
  }

  private timeInMinutes(value: string): number { const [hour, minute] = value.split(':').map(Number); return hour * 60 + minute; }
  private minutesToTime(value: number): string { return `${String(Math.floor(value / 60)).padStart(2, '0')}:${String(value % 60).padStart(2, '0')}`; }

  removeEntry(index: number): void {
    this.entries.update((list) => list.filter((_, i) => i !== index));
  }

  async save(): Promise<void> {
    const id = this.doctorId();
    if (!id) return;
    this.saving.set(true);
    this.successMsg.set('');
    this.errorMsg.set('');

    const { error } = await this.availabilityService.saveAvailability(
      id,
      this.entries().map((e) => ({
        day_of_week: e.dayOfWeek,
        start_time: e.startTime,
        end_time: e.endTime,
        slot_duration_minutes: e.slotDurationMinutes,
        modality: e.modality,
        is_active: true,
      }))
    );

    if (error) {
      this.errorMsg.set('Error al guardar: ' + error);
    } else {
      const today = new Date();
      const fromDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
      const result = await this.availabilityService.generateSlots(id, fromDate, 60);
      if (result.error) this.errorMsg.set('Se guardó la disponibilidad, pero no se pudieron publicar las fechas: ' + result.error);
      else this.successMsg.set(`Disponibilidad guardada. Se publicaron ${result.generated} turnos en los próximos 60 días.`);
    }
    this.saving.set(false);
  }

  async generateSlots(): Promise<void> {
    const id = this.doctorId();
    if (!id) return;
    this.generating.set(true);
    this.successMsg.set('');

    const today = new Date();
    const fromDate = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`;
    const { generated, error } = await this.availabilityService.generateSlots(id, fromDate, 60);

    if (error) {
      this.errorMsg.set('Error generando slots: ' + error);
    } else {
      this.successMsg.set(`Se generaron ${generated} slots disponibles para los próximos 60 días.`);
    }
    this.generating.set(false);
  }

  dayName(d: number): string { return this.days[d] ?? ''; }

  slotCount(e: AvailabilityEntry): number {
    const [sh, sm] = e.startTime.split(':').map(Number);
    const [eh, em] = e.endTime.split(':').map(Number);
    const total = (eh * 60 + em) - (sh * 60 + sm);
    return Math.max(0, Math.floor(total / e.slotDurationMinutes));
  }
}
