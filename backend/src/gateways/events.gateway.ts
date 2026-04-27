import { WebSocketGateway, WebSocketServer, OnGatewayConnection, OnGatewayDisconnect } from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';

@WebSocketGateway({
  cors: { origin: ['http://localhost:5173', 'http://localhost:3000'], credentials: true },
})
@Injectable()
export class EventsGateway implements OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(EventsGateway.name);

  handleConnection(client: Socket) {
    this.logger.log(`Client connected: ${client.id}`);
  }

  handleDisconnect(client: Socket) {
    this.logger.log(`Client disconnected: ${client.id}`);
  }

  emitApplicationUpdate(data: any) {
    this.server?.emit('application:update', data);
  }

  emitJobProcessed(data: any) {
    this.server?.emit('job:processed', data);
  }

  emitApplyStatus(data: any) {
    this.server?.emit('apply:status', data);
  }
}
