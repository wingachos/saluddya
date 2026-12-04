import { Injectable, signal } from '@angular/core';
import { FunctionsHttpError, SupabaseClient, RealtimeChannel } from '@supabase/supabase-js';
import { getSupabaseClient } from '../core/supabase/supabase.client';
import { MessageRow } from '../core/supabase/supabase.types';

export interface MessageWithSender extends MessageRow {
  sender: { full_name: string; avatar_url: string | null } | null;
}

export interface JitsiMeetingToken {
  appId: string;
  room: string;
  token: string;
  displayName: string;
}

@Injectable({ providedIn: 'root' })
export class MessagesService {
  private readonly supabase: SupabaseClient = getSupabaseClient();
  private channel: RealtimeChannel | null = null;

  readonly messages = signal<MessageWithSender[]>([]);
  readonly inboxMessages = signal<MessageRow[]>([]);
  readonly loading = signal(false);
  readonly error = signal<string | null>(null);

  async loadInbox(): Promise<void> {
    const { data, error } = await this.supabase
      .from('messages')
      .select('*')
      .order('created_at', { ascending: false });
    if (error) {
      this.error.set('No se pudieron cargar los mensajes.');
      return;
    }
    this.error.set(null);
    this.inboxMessages.set((data ?? []) as MessageRow[]);
  }

  async loadConversation(appointmentId: string): Promise<void> {
    this.loading.set(true);
    this.error.set(null);
    const { data, error } = await this.supabase
      .from('messages')
      .select('*, sender:profiles!messages_sender_id_fkey(full_name, avatar_url)')
      .eq('appointment_id', appointmentId)
      .order('created_at', { ascending: true });
    if (error) this.error.set('No se pudieron cargar los mensajes de esta cita.');
    this.messages.set((data ?? []) as MessageWithSender[]);
    this.loading.set(false);
  }

  subscribeToInbox(onChange: (appointmentId: string) => void): void {
    this.unsubscribe();
    this.channel = this.supabase
      .channel('my-appointment-messages')
      .on('postgres_changes', { event: 'INSERT', schema: 'public', table: 'messages' }, (payload) => {
        const appointmentId = (payload.new as MessageRow).appointment_id;
        if (appointmentId) onChange(appointmentId);
      })
      .subscribe();
  }

  unsubscribe(): void {
    if (this.channel) {
      this.supabase.removeChannel(this.channel);
      this.channel = null;
    }
  }

  async send(senderId: string, receiverId: string, appointmentId: string, content: string): Promise<{ error: string | null }> {
    const { error } = await this.supabase.from('messages').insert({
      sender_id: senderId,
      receiver_id: receiverId,
      content: content.trim(),
      appointment_id: appointmentId,
    });
    if (!error) await this.loadInbox();
    return { error: error?.message ?? null };
  }

  async markAsRead(appointmentId: string): Promise<void> {
    const { error } = await this.supabase.rpc('mark_appointment_messages_read', { p_appointment_id: appointmentId });
    if (error) {
      this.error.set('No se pudieron marcar los mensajes como leídos. Aplica las migraciones de Supabase.');
      return;
    }
    await this.loadInbox();
  }

  async getUnreadCount(userId: string): Promise<number> {
    const { count } = await this.supabase
      .from('messages')
      .select('id', { count: 'exact', head: true })
      .eq('receiver_id', userId)
      .eq('is_read', false);
    return count ?? 0;
  }

  async createJitsiMeeting(appointmentId: string): Promise<{ data: JitsiMeetingToken | null; error: string | null }> {
    const { data, error } = await this.supabase.functions.invoke<JitsiMeetingToken>('create-jaas-token', {
      body: { appointmentId },
    });
    if (!error) return { data, error: null };
    if (error instanceof FunctionsHttpError) {
      try {
        const body = await error.context.json() as { error?: string };
        return { data: null, error: body.error ?? error.message };
      } catch {
        return { data: null, error: error.message };
      }
    }
    return { data: null, error: error.message };
  }
}
