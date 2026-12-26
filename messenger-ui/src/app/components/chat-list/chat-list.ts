import {Component, inject, input, InputSignal, output, OutputEmitterRef, signal, WritableSignal} from '@angular/core';
import {ChatResponse} from '../../services/models/chat-response';
import {DatePipe} from '@angular/common';
import {UserResponse} from '../../services/models/user-response';
import {Api} from '../../services/api';
import {createChat, getAllUsers} from '../../services/functions';
import {KeycloakService} from '../../utils/keycloak/keycloak.service';

@Component({
  selector: 'app-chat-list',
  imports: [
    DatePipe
  ],
  templateUrl: './chat-list.html',
  styleUrl: './chat-list.scss',
})
export class ChatList {

  private api: Api = inject(Api);
  private keycloakService: KeycloakService = inject(KeycloakService);

  chats: InputSignal<ChatResponse[]> = input<ChatResponse[]>([]);
  chatSelected: OutputEmitterRef<ChatResponse> = output<ChatResponse>();

  searchNewContact: WritableSignal<boolean> = signal(false);
  contacts: WritableSignal<UserResponse[]> = signal<UserResponse[]>([]);

  constructor() {}

  searchContact(): void {
    this.api.invoke(getAllUsers)
      .then((users: UserResponse[]) => {
        this.contacts.set(users);
        this.searchNewContact.set(true);
      })
  }

  onChatClicked(chat: ChatResponse): void {
    this.chatSelected.emit(chat);
  }

  wrapMessage(lastMessage: string | undefined): string {
    if (lastMessage && lastMessage.length <= 20) {
      return lastMessage;
    }
    return lastMessage?.substring(0, 17) + "...";
  }

  selectContact(contact: UserResponse): void {
    this.api.invoke(createChat, {
      'sender-id': this.keycloakService.userId,
      'receiver-id': contact.id as string
    }).then(result => {
      const chat: ChatResponse = {
        id: result.response,
        name: contact.firstName + " " + contact.lastName,
        recipientOnline: contact.online,
        lastMessageTime: contact.lastSeen,
        senderId: this.keycloakService.userId,
        receiverId: contact.id
      };
      // this.chats().unshift(chat);
      this.searchNewContact.set(false);
      this.chatSelected.emit(chat);
    })
  }
}
