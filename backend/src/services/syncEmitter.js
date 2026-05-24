/**
 * 同步事件发射器
 * 用于 fullSync 各步骤通过事件向 Socket.IO 推送实时日志
 */
const EventEmitter = require('events');

class SyncEmitter extends EventEmitter {}
const syncEmitter = new SyncEmitter();

module.exports = syncEmitter;
