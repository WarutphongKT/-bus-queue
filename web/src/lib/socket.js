import { io } from 'socket.io-client';

export const socket = io({
  transports: ['websocket', 'polling'],
  reconnectionDelay: 800,
  reconnectionDelayMax: 4000,
});
