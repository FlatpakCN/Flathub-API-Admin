/**
 * 同步事件发射器
 * fullSync / incrementalSync 各步骤通过它发出 'sync:log' 事件。
 * 服务端已不承载同步（改由 CNB 流水线的 syncNow.js 执行），因此通常没有监听者，
 * 事件会自然丢弃；保留该模块是为了让同步内核与调用方解耦，便于后续挂接新的消费方。
 */
const EventEmitter = require('events');

class SyncEmitter extends EventEmitter {}
const syncEmitter = new SyncEmitter();

module.exports = syncEmitter;
