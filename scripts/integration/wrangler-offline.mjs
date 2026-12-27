// Preload only in the dry-run subprocess. Bundling requires no outbound TCP.
import { Socket } from 'node:net';
const connect = Socket.prototype.connect;
Socket.prototype.connect = function (...args) {
  const options = Array.isArray(args[0]) ? args[0][0] : args[0];
  if (typeof options?.path === 'string' && !options.port) return connect.apply(this, args);
  throw new Error('Wrangler dry-run must be offline');
};
