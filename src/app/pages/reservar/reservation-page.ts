import { Component, computed, inject, signal } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { Doctor, Modality, SPECIALTIES, doctorFullName, doctorSpecialtyName, specialtyFilterLabel } from '../medicos/doctors.models';
import { DoctorsService } from '../medicos/doctors.service';
import { AppointmentsService } from '../../services/appointments.service';
import { AuthService } from '../../services/auth.service';
import { CulqiCheckoutService } from '../../services/culqi-checkout.service';
import { PaymentsService } from '../../services/payments.service';
import { AvailabilityService, AvailableDoctorSlot } from '../../services/availability.service';
import { environment } from '../../../environments/environment';

const CULQI_MINIMUM_AMOUNT = 6;

@Component({ selector: 'app-reservation-page', standalone: true, imports: [DatePipe, FormsModule, RouterLink], templateUrl: './reservation-page.html', styleUrl: './reservation-page.css' })
export class ReservationPage {
  readonly doctorsService = inject(DoctorsService);
  readonly appointments = inject(AppointmentsService);
  private readonly auth = inject(AuthService);
  private readonly culqi = inject(CulqiCheckoutService);
  private readonly payments = inject(PaymentsService);
  private readonly availability = inject(AvailabilityService);
  private readonly route = inject(ActivatedRoute);
  readonly specialties = SPECIALTIES;
  readonly step = signal(1);
  readonly selectedSpecialty = signal('');
  readonly specialtyQuery = signal('');
  readonly profile = signal<Doctor|null>(null);
  readonly routedDoctor = signal<Doctor|null>(null);
  readonly selectedDoctorId = signal('');
  readonly availableSlots = signal<AvailableDoctorSlot[]>([]);
  readonly availabilityLoading = signal(false);
  readonly availabilityError = signal('');
  readonly modality = signal<Modality | ''>('');
  readonly date = signal('');
  readonly time = signal('');
  readonly reason = signal('');
  readonly symptoms = signal('');
  readonly notes = signal('');
  readonly message = signal('');
  readonly busy = signal(false);
  readonly createdId = signal('');
  readonly doctors = computed(() => this.doctorsService.doctors().filter((doctor) =>
    Boolean(doctor.availability?.length || doctor.slots.some((slot) => !slot.taken && this.isFuture(slot.date, slot.time))) &&
    (!this.selectedSpecialty() || doctorSpecialtyName(doctor.specialty) === doctorSpecialtyName(this.selectedSpecialty()))
  ));
  readonly filteredSpecialties = computed(() => this.specialties.filter(specialty => specialty.toLocaleLowerCase('es').includes(this.specialtyQuery().trim().toLocaleLowerCase('es'))));
  readonly selectedDoctor = computed(() => this.doctorsService.doctors().find((doctor) => doctor.id === this.selectedDoctorId()) ?? (this.routedDoctor()?.id === this.selectedDoctorId() ? this.routedDoctor() : null));
  readonly slots = computed(() => {
    return this.availableSlots().filter((slot) => (!this.modality() || slot.modality === this.modality()) && this.isFuture(slot.date, slot.time));
  });
  readonly selectedSlot = computed(() => this.slots().find((slot) => slot.date === this.date() && slot.time === this.time()) ?? null);
  readonly dates = computed(() => [...new Set(this.slots().map((slot) => slot.date))].sort());
  readonly times = computed(() => this.slots().filter((slot) => slot.date === this.date()).map((slot) => slot.time));
  readonly availableModalities = computed(() => [...new Set(this.availableSlots().map((slot) => slot.modality))]);
  readonly paymentAmountValid = computed(() => Number(this.selectedDoctor()?.price ?? 0) >= CULQI_MINIMUM_AMOUNT);

  constructor() {
    void this.doctorsService.load().then(() => {
      const doctorId = this.selectedDoctorId();
      const doctor = this.doctorsService.doctors().find((item) => item.id === doctorId);
      if (doctor && !this.availableSlots().length) void this.loadAvailableSlots(doctorId);
    });
    this.route.queryParamMap.subscribe((params) => {
      const specialty = params.get('especialidad');
      if (specialty) this.selectedSpecialty.set(specialtyFilterLabel(specialty));
      const doctorId = params.get('medico');
      if (doctorId) {
        this.selectedDoctorId.set(doctorId);
        this.step.set(2);
        void this.doctorsService.getById(doctorId).then((doctor) => {
          if (doctor) {
            this.routedDoctor.set(doctor);
            this.selectedSpecialty.set(doctor.specialty);
            this.step.set(3);
            void this.loadAvailableSlots(doctorId);
          }
          else this.message.set('Ese perfil ya no está disponible.');
        });
      }
    });
  }
  fullName(doctor: Doctor): string { return doctorFullName(doctor); }
  selectProfileDoctor():void{const doctor=this.profile();if(!doctor)return;this.selectDoctor(doctor);this.profile.set(null);this.step.set(3);}
  selectSpecialty(value: string): void { this.selectedSpecialty.set(value); this.selectedDoctorId.set(''); this.routedDoctor.set(null); this.availableSlots.set([]); this.modality.set(''); this.date.set(''); this.time.set(''); }
  selectDoctor(doctor: Doctor): void { this.selectedDoctorId.set(doctor.id); this.routedDoctor.set(doctor); this.selectedSpecialty.set(doctor.specialty); this.availableSlots.set([]); this.modality.set(''); this.date.set(''); this.time.set(''); void this.loadAvailableSlots(doctor.id); }
  selectModality(value: Modality): void { this.modality.set(value); this.date.set(''); this.time.set(''); }
  selectDate(value: string): void { this.date.set(value); this.time.set(''); }
  back(): void { if (this.step() > 1) this.step.update((value) => value - 1); }
  continue(): void {
    this.message.set('');
    const valid = this.step() === 1 ? !!this.selectedSpecialty() : this.step() === 2 ? !!this.selectedDoctorId() : this.step() === 3 ? !!this.modality() && !!this.date() && !!this.time() : this.step() === 4 ? this.reason().trim().length >= 3 : false;
    if (!valid) { this.message.set('Completa los datos requeridos para continuar.'); return; }
    if (this.step() < 5) this.step.update((value) => value + 1);
  }
  async confirm(): Promise<void> {
    const doctor = this.selectedDoctor();
    if (!doctor || this.busy() || !this.reason().trim()) return;
    if (Number(doctor.price) < CULQI_MINIMUM_AMOUNT) {
      this.message.set('Culqi requiere un pago mínimo de S/ 6.00. El profesional debe actualizar el precio de la consulta.');
      return;
    }
    if (!environment.culqiPublicKey) {
      this.message.set('Los pagos aún no están configurados. El administrador debe agregar la llave pública de Culqi para activar esta etapa.');
      return;
    }
    const user = this.auth.currentUser();
    if (!user) { this.message.set('Tu sesión expiró. Ingresa nuevamente para pagar.'); return; }
    this.busy.set(true); this.message.set('');
    let appointmentId = this.createdId();
    if (!appointmentId) {
      const result = await this.appointments.create({
        doctorId: doctor.id,
        specialtyId: doctor.specialty_id ?? null,
        date: this.date(),
        time: this.time(),
        modality: this.modality() as Modality,
        price: doctor.price,
        reason: this.reason().trim(),
        symptoms: this.symptoms().trim(),
        durationMinutes: this.selectedSlot()?.duration_minutes ?? 60,
      });
      if (result.error || !result.data) {
        this.busy.set(false);
        this.message.set(result.error ?? 'Ese horario ya no está disponible. Elige otro.');
        this.step.set(3); this.date.set(''); this.time.set('');
        await this.doctorsService.load();
        return;
      }
      appointmentId = result.data.id;
      this.createdId.set(appointmentId);
    }
    try {
      const paymentToken = await this.culqi.open({ publicKey: environment.culqiPublicKey, amount: Number(doctor.price), email: user.email, fullName: user.fullName });
      const result = await this.payments.chargeWithCulqi(appointmentId, paymentToken);
      if (result.error) throw new Error(result.error);
      this.step.set(6);
    } catch (error) {
      this.message.set(error instanceof Error ? error.message : 'No se pudo completar el pago. Puedes intentarlo nuevamente.');
    } finally {
      this.busy.set(false);
    }
  }
  private async loadAvailableSlots(doctorId: string): Promise<void> {
    this.availabilityLoading.set(true);
    this.availabilityError.set('');
    const startDate = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Lima' }).format(new Date());
    const result = await this.availability.getAvailableSlots(doctorId, startDate, 60);
    if (this.selectedDoctorId() === doctorId) {
      this.availableSlots.set(result.slots);
      if (result.error) this.availabilityError.set('No se pudo cargar la disponibilidad del médico.');
    }
    this.availabilityLoading.set(false);
  }
  private isFuture(date: string, time: string): boolean {
    const [year, month, day] = date.split('-').map(Number); const [hour, minute] = time.split(':').map(Number);
    return new Date(year, month - 1, day, hour, minute).getTime() > Date.now();
  }
}
