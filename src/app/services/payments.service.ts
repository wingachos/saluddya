import { Injectable } from '@angular/core';
import { getSupabaseClient } from '../core/supabase/supabase.client';

@Injectable({ providedIn: 'root' })
export class PaymentsService {
  private readonly supabase = getSupabaseClient();

  async chargeWithCulqi(appointmentId: string, tokenId: string): Promise<{ error: string | null }> {
    const { data, error } = await this.supabase.functions.invoke('culqi-charge', {
      body: { appointmentId, tokenId },
    });
    if (!error) return { error: data?.error ?? null };

    let responseMessage: string | null = null;
    if ('context' in error && error.context instanceof Response) {
      try {
        const body = await error.context.clone().json() as { error?: string; user_message?: string };
        responseMessage = body.user_message ?? body.error ?? null;
      } catch {
        // Keep the Supabase error text when the function returned no JSON body.
      }
    }
    return { error: responseMessage ?? data?.error ?? error.message ?? 'No se pudo conectar con el servicio de pagos.' };
  }
}
