import {
  AfterViewChecked,
  Component,
  ElementRef,
  inject,
  OnDestroy,
  OnInit,
  signal,
  ViewChild,
  WritableSignal
} from '@angular/core';
import {ChatList} from '../../components/chat-list/chat-list';
import {ChatResponse} from '../../services/models/chat-response';
import {getChatsByReceiver, getMessages, saveMessage, setMessagesToSeen, uploadMedia} from '../../services/functions';
import {Api} from '../../services/api';
import {KeycloakService} from '../../utils/keycloak/keycloak.service';
import {MessageResponse} from '../../services/models/message-response';
import {DatePipe} from '@angular/common';
import {PickerComponent} from '@ctrl/ngx-emoji-mart';
import {FormsModule} from '@angular/forms';
import {EmojiData} from '@ctrl/ngx-emoji-mart/ngx-emoji';
import {MessageRequest} from '../../services/models/message-request';
import SockJS from 'sockjs-client';
import * as Stomp from 'stompjs';
import {Notification} from './notification';

@Component({
  selector: 'app-main',
  imports: [
    ChatList, DatePipe, PickerComponent, FormsModule
  ],
  templateUrl: './main.html',
  styleUrl: './main.scss',
})
export class Main implements OnInit, AfterViewChecked, OnDestroy {

  @ViewChild('scrollableDiv') scrollableDiv!: ElementRef<HTMLDivElement>;

  private api: Api = inject(Api);
  private keycloakService: KeycloakService = inject(KeycloakService);

  messageContent: string = '';

  chats: WritableSignal<ChatResponse[]> = signal([]);
  chatMessages: WritableSignal<MessageResponse[]> = signal([]);
  // TODO replace with selectedChatId !!!
  selectedChat: WritableSignal<ChatResponse | null> = signal(null);
  showEmojis: WritableSignal<boolean> = signal(false);

  private socketClient: Stomp.Client | undefined = undefined;
  private notificationSubscription: Stomp.Subscription | undefined = undefined;

  constructor() {
  }

  ngOnInit(): void {
    this.initWebSocket();
    this.getAllCharts();
  }

  ngAfterViewChecked(): void {
    this.scrollBottom();
  }

  ngOnDestroy(): void {
    if (this.socketClient) {
      this.socketClient.disconnect(() => {
        console.log("web socket connection disconnected")
      });
      this.notificationSubscription?.unsubscribe();
      this.socketClient = undefined;
    }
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
  }

  private getAllChatMessages(id: string): void {
    this.api.invoke(getMessages, {'chat-id': id})
      .then((response: MessageResponse[]) => this.chatMessages.set(response));
  }

  private setMessagesToSeen() {
    this.api.invoke(setMessagesToSeen, {'chat-id': this.selectedChat()?.id as string});
    this.selectedChat.update(chat => ({...chat, unreadCount: 0}));
    this.chats.update((chats: ChatResponse[]) => chats.map((chat: ChatResponse) => {
      if (chat.id === this.selectedChat()?.id) {
        return {...chat, unreadCount: 0};
      }
      return chat;
    }));
  }

  private uploadMedia(file: File) {
    return this.api.invoke(uploadMedia, {
      'chat-id': this.selectedChat()?.id as string,
      body: {file: file}
    });
  }

  isSelfMessage(message: MessageResponse) {
    return message.senderId === this.keycloakService.userId;
  }

  onMediaUploaded(target: EventTarget | null) {
    const file = this.extractFileFromTarget(target);
    if (file !== null) {
      const reader = new FileReader();
      reader.onload = () => {
        if (reader.result) {
          const mediaLines = reader.result.toString().split(',')[1];
          this.uploadMedia(file).then(() => {
            const message: MessageResponse = {
              senderId: this.getSenderId(),
              receiverId: this.getReceiverId(),
              content: "Attachment",
              type: "IMAGE",
              state: "SENT",
              media: [mediaLines],
              createdAt: new Date().toString()
            };
            this.chatMessages.update((messages: MessageResponse[]) => [...messages, message]);
          })
        }
      };
      reader.readAsDataURL(file);
    }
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
          const message: MessageResponse = {
            senderId: this.getSenderId(),
            receiverId: this.getReceiverId(),
            content: this.messageContent,
            state: "SENT",
            type: "TEXT",
            createdAt: new Date().toString()
          };
          this.selectedChat.update((chat) => ({
            ...chat,
            lastMessage: message.content,
            lastMessageTime: message.createdAt,
          }));
          this.chatMessages.update(messages => [...messages, message]);
          this.chats.update((chats: ChatResponse[]) => chats.map((chat: ChatResponse) => {
            if (chat.id === this.selectedChat()?.id) {
              return {
                ...chat,
                lastMessage: message.content,
                lastMessageTime: message.createdAt,
              }
            }
            return chat;
          }));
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

  private initWebSocket(): void {
    if (this.keycloakService.keycloak.tokenParsed?.sub) {
      let ws: WebSocket = new SockJS("http://localhost:8080/ws");
      this.socketClient = Stomp.over(ws);
      // const subUrl = `/users/${this.keycloakService.keycloak.tokenParsed?.sub}/chat`;
      const subUrl = '/users/queue/chat';
      this.socketClient.connect({Authorization: `Bearer ${this.keycloakService.keycloak.token}`},
        // once we are connected to websocket
        // callback function
        () => {
          console.log('STOMP connected');
          this.notificationSubscription = this.socketClient?.subscribe(subUrl,
            (message: any) => {
              if (message.body) {
                const notification: Notification = JSON.parse(message.body);
                this.handleNotification(notification);
              }
            },
            () => console.error("Error while connecting to websocket")
          );
        },
        (error) => {
          console.error('STOMP connection error:', error);
        })
    }
  }

  private handleNotification(notification: Notification): void {
    if (!notification) {
      return;
    }
    if (this.chats().find((chat: ChatResponse) => chat.id === notification.chatId)) {
      this.chats.update((chats: ChatResponse[]) => chats.map((chat: ChatResponse) => {
        if (chat.id === notification.chatId) {
          if (["MESSAGE", "IMAGE"].includes(notification.type as string)) {
            return {
              ...chat,
              lastMessage: notification.type === "MESSAGE" ? notification.content : "Attachment",
              lastMessageTime: new Date().toString(),
              unreadCount: (chat.unreadCount ?? 0) + 1,
            }
          }
        }
        return chat;
      }));

      if (this.selectedChat()?.id === notification.chatId) {
        switch (notification.type) {
          case "MESSAGE":
          case "IMAGE":
            const message: MessageResponse = {
              senderId: notification.senderId,
              receiverId: notification.receiverId,
              content: notification.content,
              type: notification.messageType,
              media: notification.media,
              createdAt: new Date().toString()
            };
            this.selectedChat.update((chat: ChatResponse | null) => {
              if (!chat) return chat;
              return {
                ...chat,
                lastMessage: notification.type === "MESSAGE" ? notification.content : "Attachment",
                lastMessageTime: message.createdAt,
                unreadCount: (chat.unreadCount ?? 0) + 1,
              };
            });
            this.chatMessages.update((messages: MessageResponse[]) => [...messages, message]);
            break;
          case "SEEN":
            this.chatMessages.update((messages: MessageResponse[]) => messages.map((message: MessageResponse) => {
              message.state = "SEEN";
              return message;
            }));
            break;
        }
      }
    } else if (notification.type === "MESSAGE") {
      // new chat needs to be created
      const newChat: ChatResponse = {
        id: notification.chatId,
        senderId: notification.senderId,
        receiverId: notification.receiverId,
        lastMessage: notification.content,
        name: notification.chatName,
        unreadCount: 1,
        lastMessageTime: new Date().toString()
      };
      this.chats.update((chats: ChatResponse[]) => [newChat, ...chats]);
    }
  }

  private extractFileFromTarget(target: EventTarget | null): File | null {
    const htmlInputTarget = target as HTMLInputElement;
    if (target === null || htmlInputTarget.files === null) {
      return null;
    }
    return htmlInputTarget.files[0];
  }

  private scrollBottom(): void {
    if (this.scrollableDiv) {
      const div: HTMLDivElement = this.scrollableDiv.nativeElement;
      div.scrollTop = div.scrollHeight;
    }
  }
}
