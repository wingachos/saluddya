import { Component, HostListener, computed, effect, inject, signal } from '@angular/core';
import { AppointmentWithProfiles, AppointmentsService } from '../../services/appointments.service';
import { AuthService } from '../../services/auth.service';
import { MessagesService } from '../../services/messages.service';
import { ConversationItem, ConversationListComponent } from './components/conversation-list.component';
import { ChatWindowComponent } from './components/chat-window.component';
import { ChatMessage } from './message-bubble.component';
import { JitsiCallComponent } from './jitsi-call.component';

type Filter = 'all' | 'unread';

@Component({
  selector: 'app-messages-page',
  standalone: true,
  imports: [ConversationListComponent, ChatWindowComponent, JitsiCallComponent],
  templateUrl: './messages-page.html',
  styleUrl: './messages-page.css',
})
export class MessagesPage {
  readonly appointments = inject(AppointmentsService);
  readonly messages = inject(MessagesService);
  private readonly auth = inject(AuthService);

  readonly selectedId = signal<string | null>(null);
  readonly filter = signal<Filter>('all');
  readonly query = signal('');
  readonly mobileChatOpen = signal(false);
  readonly draft = signal('');
  readonly toast = signal('');
  readonly modalOpen = signal(false);
  readonly appointmentQuery = signal('');
  readonly sending = signal(false);
  readonly callLoading = signal(false);
  readonly meeting = signal<{ appId: string; room: string; token: string; displayName: string } | null>(null);

  readonly currentUser = this.auth.currentUser;
  readonly inbox = this.messages.inboxMessages;
  private activeUserId: string | null = null;
  private readonly userDataEffect = effect((onCleanup) => {
    const user = this.currentUser();
    if (!user) {
      this.activeUserId = null;
      return;
    }
    if (this.auth.profile()?.id !== user.id || this.activeUserId === user.id) return;
    this.activeUserId = user.id;
    void Promise.all([this.appointments.load(), this.messages.loadInbox()]);
    this.messages.subscribeToInbox((appointmentId) => {
      void this.messages.loadInbox();
      if (this.selectedId() === appointmentId) {
        void this.messages.loadConversation(appointmentId).then(() => this.messages.markAsRead(appointmentId));
      }
    });
    onCleanup(() => this.messages.unsubscribe());
  });
  readonly conversationItems = computed<ConversationItem[]>(() => {
    const user = this.currentUser();
    if (!user || user.role === 'admin') return [];
    return this.appointments.appointments()
      .filter((appointment) => appointment.status !== 'cancelada')
      .filter((appointment) => this.selectedId() === appointment.id || this.inbox().some((message) => message.appointment_id === appointment.id))
      .map((appointment) => this.toConversation(appointment, user.id, user.role));
  });
  readonly visibleConversations = computed(() => {
    const query = this.query().trim().toLocaleLowerCase('es');
    return this.conversationItems()
      .filter((item) => this.filter() === 'all' || item.unread > 0)
      .filter((item) => !query || `${item.participantName} ${item.specialty} ${item.lastMessage}`.toLocaleLowerCase('es').includes(query))
      .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime());
  });
  readonly selected = computed(() => this.conversationItems().find((item) => item.id === this.selectedId()) ?? null);
  readonly selectedAppointment = computed(() => this.appointments.appointments().find((item) => item.id === this.selectedId()) ?? null);
  readonly selectedMessages = computed<ChatMessage[]>(() => {
    const userId = this.currentUser()?.id;
    return this.messages.messages().map((message) => ({
      id: message.id,
      sender: message.sender_id === userId ? 'mine' : 'other',
      text: message.content,
      date: new Date(message.created_at),
      status: message.is_read ? 'read' : 'sent',
    }));
  });
  readonly counts = computed(() => ({
    all: this.conversationItems().length,
    unread: this.conversationItems().reduce((count, item) => count + item.unread, 0),
  }));
  readonly appointmentOptions = computed(() => {
    const query = this.appointmentQuery().trim().toLocaleLowerCase('es');
    return this.appointments.appointments()
      .filter((appointment) => appointment.status !== 'cancelada')
      .filter((appointment) => !query || `${appointment.doctorName} ${appointment.patient?.full_name ?? ''} ${appointment.specialty} ${appointment.date}`.toLocaleLowerCase('es').includes(query))
      .sort((a, b) => `${b.date} ${b.time}`.localeCompare(`${a.date} ${a.time}`));
  });

  selectConversation(appointmentId: string): void {
    this.selectedId.set(appointmentId);
    this.mobileChatOpen.set(true);
    this.draft.set('');
    void this.messages.loadConversation(appointmentId).then(() => this.messages.markAsRead(appointmentId));
  }

  async sendMessage(): Promise<void> {
    const text = this.draft().trim();
    const appointment = this.selectedAppointment();
    const user = this.currentUser();
    if (!text || !appointment || !user || this.sending()) return;
    const receiverId = this.otherParticipantId(appointment, user.id, user.role);
    if (!receiverId) {
      this.notify('No se pudo identificar a la otra persona de esta cita.');
      return;
    }

    this.sending.set(true);
    const result = await this.messages.send(user.id, receiverId, appointment.id, text);
    this.sending.set(false);
    if (result.error) {
      console.error('Error enviando mensaje de cita:', result.error);
      this.notify(`No se pudo enviar el mensaje: ${result.error}`);
      return;
    }
    this.draft.set('');
    await this.messages.loadConversation(appointment.id);
  }

  async startCall(): Promise<void> {
    const appointment = this.selectedAppointment();
    if (!appointment || this.callLoading()) return;
    this.callLoading.set(true);
    try {
      const result = await this.messages.createJitsiMeeting(appointment.id);
      if (result.error || !result.data) {
        this.notify(result.error ?? 'No se pudo iniciar la videollamada.');
        return;
      }
      this.meeting.set(result.data);
    } catch (error) {
      console.error('Error iniciando videollamada:', error);
      this.notify('No se pudo conectar con el servicio de llamadas. Inténtalo de nuevo.');
    } finally {
      this.callLoading.set(false);
    }
  }

  beginAppointmentConversation(appointment: AppointmentWithProfiles): void {
    this.modalOpen.set(false);
    this.appointmentQuery.set('');
    this.selectConversation(appointment.id);
  }

  closeMeeting(): void { this.meeting.set(null); }

  conversationPartnerName(appointment: AppointmentWithProfiles): string {
    return this.currentUser()?.role === 'doctor'
      ? appointment.patient?.full_name ?? 'Paciente'
      : appointment.doctorName;
  }

  notify(message: string): void {
    this.toast.set(message);
    setTimeout(() => this.toast.set(''), 4500);
  }

  @HostListener('document:keydown.escape') closeModal(): void {
    this.modalOpen.set(false);
  }

  private toConversation(appointment: AppointmentWithProfiles, userId: string, role: 'patient' | 'doctor' | 'admin'): ConversationItem {
    const otherId = this.otherParticipantId(appointment, userId, role);
    const other = role === 'patient' ? appointment.doctor_profile : appointment.patient;
    const recent = this.inbox().filter((message) => message.appointment_id === appointment.id);
    const latest = recent[0];
    const unread = recent.filter((message) => message.receiver_id === userId && !message.is_read).length;
    const name = other?.full_name ?? (role === 'patient' ? 'Médico' : 'Paciente');
    return {
      id: appointment.id,
      participantId: otherId ?? '',
      participantName: name,
      specialty: `${appointment.specialty} · ${this.formatAppointment(appointment)}`,
      initials: name.split(/\s+/).slice(0, 2).map((part) => part[0]).join('').toUpperCase(),
      color: '#087bfa',
      available: false,
      unread,
      updatedAt: latest ? new Date(latest.created_at) : new Date(appointment.created_at),
      lastMessage: latest?.content ?? 'Inicia una conversación para esta cita.',
      modality: appointment.modality,
      status: appointment.status,
      appointmentDate: appointment.date,
      appointmentTime: appointment.time,
    };
  }

  private otherParticipantId(appointment: AppointmentWithProfiles, userId: string, role: 'patient' | 'doctor' | 'admin'): string | null {
    if (role === 'patient') return appointment.doctor_profile?.id ?? null;
    if (role === 'doctor') return appointment.patient_id === userId ? null : appointment.patient_id;
    return null;
  }

  private formatAppointment(appointment: AppointmentWithProfiles): string {
    const date = new Date(`${appointment.date}T${appointment.time}`);
    return new Intl.DateTimeFormat('es-PE', { dateStyle: 'short', timeStyle: 'short' }).format(date);
  }
}
