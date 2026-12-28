// Loaded before the app: gives it a private address that exists only here, so the test never opens a port on the real network,
// and lets the test move the clock of the main process. The ports of a real RGB node are closed to the app.
const https = require('node:https'), net = require('node:net'), os = require('node:os');
const ADDRESS = '192.168.77.2';
os.networkInterfaces = () => ({ test0: [{ address: ADDRESS, family: 'IPv4', internal: false }] });
const { listen } = net.Server.prototype;
net.Server.prototype.listen = function (...args) { return listen.apply(this, args.map(value => (value === ADDRESS ? '127.0.0.1' : value))); };
const { connect } = net.Socket.prototype;
net.Socket.prototype.connect = function (...args) {
  if ([3001, 3002].includes(Number(args.flat()[0]?.port ?? args.flat()[0]))) throw new Error('A test must not reach a real node');
  return connect.apply(this, args);
};
const PHONE = '192.168.77.3';
const { emit } = https.Server.prototype;
https.Server.prototype.emit = function (name, ...args) {
  if (name === 'request') Object.defineProperty(args[0].socket, 'remoteAddress', { configurable: true, value: PHONE });
  return emit.call(this, name, ...args);
};
const realNow = Date.now;
globalThis.bitcodeTestClock = { offset: 0 };
Date.now = () => realNow() + globalThis.bitcodeTestClock.offset;
