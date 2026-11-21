export {
  buildFriendRespond,
  buildSend,
  parseFriendRequest,
  parseIncoming,
  parseStatus,
  threadOf,
  type WechatFrame,
  type WechatFriendRequest,
  type WechatIncoming,
  type WechatKind,
  type WechatSendResult,
  type WechatStatus,
} from "./protocol.js";

export {
  connect,
  type ClientHandle,
  type ClientOptions,
  type Transport,
  type WebSocketLike,
} from "./client.js";
