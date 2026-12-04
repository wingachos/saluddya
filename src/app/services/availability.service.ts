import { Injectable, signal } from '@angular/core';
import { SupabaseClient } from '@supabase/supabase-js';
import { getSupabaseClient } from '../core/supabase/supabase.client';
import { DoctorAvailabilityRow, Modality } from '../core/supabase/supabase.types';

export type { DoctorAvailabilityRow };

export interface AvailableDoctorSlot {
  date: string;
  time: string;
  modality: Modality;
  duration_minutes: number;
}

const DAY_NAMES = ['Domingo', 'Lunes', 'Martes', 'Miércoles', 'Jueves', 'Viernes', 'Sábado'];

@Injectable({ providedIn: 'root' })
export class AvailabilityService {
  private readonly supabase: SupabaseClient = getSupabaseClient();

  readonly availability = signal<DoctorAvailabilityRow[]>([]);
  readonly loading = signal(false);

  dayName(dayOfWeek: number): string {
    return DAY_NAMES[dayOfWeek] ?? '';
  }

  // ─── Disponibilidad recurrente ─────────────────────────────────────────

  async loadAvailability(doctorId: string): Promise<void> {
    this.loading.set(true);
    const { data } = await this.supabase
      .from('doctor_availability')
      .select('*')
      .eq('doctor_id', doctorId)
      .eq('is_active', true)
      .order('day_of_week');
    this.availability.set(data ?? []);
    this.loading.set(false);
  }

  async saveAvailability(
    doctorId: string,
    entries: Omit<DoctorAvailabilityRow, 'id' | 'created_at' | 'doctor_id'>[]
  ): Promise<{ error: string | null }> {
    const { error: availabilityError } = await this.supabase.from('doctor_availability').delete().eq('doctor_id', doctorId);
    if (availabilityError) return { error: availabilityError.message };

    if (entries.length === 0) {
      this.availability.set([]);
      return { error: null };
    }

    const { error } = await this.supabase.from('doctor_availability').insert(
      entries.map((e) => ({ ...e, doctor_id: doctorId }))
    );

    if (!error) await this.loadAvailability(doctorId);
    return { error: error?.message ?? null };
  }

  async getAvailableSlots(
    doctorId: string,
    startDate: string,
    days = 30,
  ): Promise<{ slots: AvailableDoctorSlot[]; error: string | null }> {
    const { data, error } = await this.supabase.rpc('get_available_doctor_slots', {
      p_doctor_id: doctorId,
      p_start_date: startDate,
      p_days: days,
    });
    return {
      slots: ((data ?? []) as AvailableDoctorSlot[]).map((slot) => ({
        ...slot,
        time: slot.time.slice(0, 5),
      })),
      error: error?.message ?? null,
    };
  }
}
