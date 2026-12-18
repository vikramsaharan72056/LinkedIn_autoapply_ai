import {
  WebSocketGateway,
  WebSocketServer,
  OnGatewayConnection,
  OnGatewayDisconnect,
  OnGatewayInit,
} from '@nestjs/websockets';
import { Server, Socket } from 'socket.io';
import { Injectable, Logger } from '@nestjs/common';

@WebSocketGateway({
  cors: {
    origin: [
      'http://localhost:5173',
      'http://localhost:5180',
      'http://localhost:3000',
    ],
    credentials: true,
  },
})
@Injectable()
export class EventsGateway implements OnGatewayInit, OnGatewayConnection, OnGatewayDisconnect {
  @WebSocketServer() server: Server;
  private readonly logger = new Logger(EventsGateway.name);

  /**
   * In a worker process (AUTOAPPLY_EVENT_RELAY=<core url>) every emit is also posted to the core, which
   * re-broadcasts it, so the board's single socket sees Hirist progress exactly like LinkedIn progress.
   */
  afterInit(server: Server) {
    const relay = (process.env.AUTOAPPLY_EVENT_RELAY || '').replace(/\/$/, '');
    if (!relay) return;
    const original = server.emit.bind(server);
    (server as any).emit = (event: string, ...args: any[]) => {
      original(event, ...args);
      fetch(`${relay}/events/relay`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ event, args }),
        signal: AbortSignal.timeout(3000),
      }).catch(() => undefined);
      return true;
    };
    this.logger.log(`Socket events are relayed to ${relay}`);
  }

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
