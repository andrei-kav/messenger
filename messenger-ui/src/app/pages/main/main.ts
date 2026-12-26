import {Component, inject, OnInit, signal, WritableSignal} from '@angular/core';
import {ChatList} from '../../components/chat-list/chat-list';
import {ChatResponse} from '../../services/models/chat-response';
import {getChatsByReceiver, getMessages, saveMessage, setMessagesToSeen} from '../../services/functions';
import {Api} from '../../services/api';
import {KeycloakService} from '../../utils/keycloak/keycloak.service';
import {MessageResponse} from '../../services/models/message-response';
import {DatePipe} from '@angular/common';
import {PickerComponent} from '@ctrl/ngx-emoji-mart';
import {FormsModule} from '@angular/forms';
import {EmojiData} from '@ctrl/ngx-emoji-mart/ngx-emoji';
import {MessageRequest} from '../../services/models/message-request';

@Component({
  selector: 'app-main',
  imports: [
    ChatList, DatePipe, PickerComponent, FormsModule
  ],
  templateUrl: './main.html',
  styleUrl: './main.scss',
})
export class Main implements OnInit {

  private api: Api = inject(Api);
  private keycloakService: KeycloakService = inject(KeycloakService);

  messageContent: string = '';

  chats: WritableSignal<ChatResponse[]> = signal([]);
  chatMessages: WritableSignal<MessageResponse[]> = signal([]);
  selectedChat: WritableSignal<ChatResponse | null> = signal(null);
  showEmojis: WritableSignal<boolean> = signal(false);

  constructor() {
  }

  ngOnInit(): void {
    this.getAllCharts();
  }

  private getAllCharts(): void {
    this.api.invoke(getChatsByReceiver)
      .then((res: ChatResponse[]) => this.chats.set(res))
  }

  logout() {
    this.keycloakService.logout();
  }

  userProfile() {
    this.keycloakService.accountManagement();
  }

  onChatSelected(chat: ChatResponse): void {
    if (!this.chats().find((existing: ChatResponse) => existing.id === chat.id)) {
      // in case if the selected chat is just created
      this.chats.update((chats: ChatResponse[]) => {
        chats.unshift(chat);
        return chats;
      });
    }
    this.selectedChat.set(chat);
    this.getAllChatMessages(chat.id as string);
    this.setMessagesToSeen();
    this.selectedChat.update(chat => ({...chat, unreadCount: 0}));
  }

  private getAllChatMessages(id: string): void {
    this.api.invoke(getMessages, {'chat-id': id})
      .then((response: MessageResponse[]) => this.chatMessages.set(response));
  }

  private setMessagesToSeen() {
    this.api.invoke(setMessagesToSeen, {'chat-id': this.selectedChat()?.id as string});
  }

  isSelfMessage(message: MessageResponse) {
    return message.senderId === this.keycloakService.userId;
  }

  onMediaUploaded(target: EventTarget | null) {

  }

  onEmojiSelected(emojiSelected: any) {
    const emoji: EmojiData = emojiSelected.emoji;
    this.messageContent += emoji.native;
  }

  keyDown(event: KeyboardEvent) {
    if (event.key === 'Enter') {
      this.sendMessage();
    }
  }

  onInputMessageClicked() {
    this.setMessagesToSeen();
  }

  sendMessage() {
    if (this.messageContent && this.selectedChat()) {
      const messageReq: MessageRequest = {
        chatId: this.selectedChat()?.id,
        senderId: this.getSenderId(),
        receiverId: this.getReceiverId(),
        content: this.messageContent,
        type: "TEXT"
      };
      this.api.invoke(saveMessage, {body: messageReq})
        .then((response) => {
          const messageRes: MessageResponse = {
            senderId: this.getSenderId(),
            receiverId: this.getReceiverId(),
            content: this.messageContent,
            state: "SENT",
            type: "TEXT",
            createdAt: new Date().toString()
          };
          this.selectedChat.update(chat => ({...chat, lastMessage: this.messageContent}));
          this.chatMessages.update(messages => [...messages, messageRes]);
          this.messageContent = '';
          this.showEmojis.set(false);
        });
    }
  }

  private getSenderId(): string {
    if (this.selectedChat()?.senderId === this.keycloakService.userId) {
      return this.selectedChat()?.senderId as string;
    }
    return this.selectedChat()?.receiverId as string;
  }

  private getReceiverId(): string {
    if (this.selectedChat()?.senderId === this.keycloakService.userId) {
      return this.selectedChat()?.receiverId as string;
    }
    return this.selectedChat()?.senderId as string;
  }
}
