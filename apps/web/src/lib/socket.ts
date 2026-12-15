import { io, type Socket } from 'socket.io-client';
import { localStore } from './api';

let socketInstance: Socket | null = null;

export function connectLobbySocket(): Socket {
  if (socketInstance) {
    socketInstance.auth = {
      unlockToken: localStore.getUnlockToken(),
      playerToken: localStore.getPlayerToken(),
    };
    if (!socketInstance.connected) {
      socketInstance.connect();
    }
    return socketInstance;
  }

  socketInstance = io({
    autoConnect: true,
    reconnection: true,
    reconnectionAttempts: Infinity,
    reconnectionDelay: 600,
    reconnectionDelayMax: 4000,
    withCredentials: true,
    transports: ['websocket', 'polling'],
    auth: {
      unlockToken: localStore.getUnlockToken(),
      playerToken: localStore.getPlayerToken(),
    },
  });

  return socketInstance;
}

export function getLobbySocket(): Socket | null {
  return socketInstance;
}

export function disconnectLobbySocket(): void {
  if (socketInstance) {
    socketInstance.disconnect();
    socketInstance = null;
  }
}

export function emitAck<T = { ok: boolean; error?: string }>(
  socket: Socket,
  event: string,
  payload?: unknown
): Promise<T> {
  return new Promise((resolve) => {
    const timer = window.setTimeout(() => {
      resolve({ ok: false, error: '连接超时，请检查 NAS 网络' } as T);
    }, 8000);

    const handler = (res: T) => {
      window.clearTimeout(timer);
      resolve(res);
    };

    if (payload === undefined) {
      socket.emit(event, handler);
    } else {
      socket.emit(event, payload, handler);
    }
  });
}
