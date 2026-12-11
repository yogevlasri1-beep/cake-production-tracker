/**
 * «פעמון» מהענן: חיבור Realtime של Supabase (WebSocket, פרוטוקול Phoenix) לטבלאות הייצור.
 * כשמכשיר אחר כותב — הענן מצלצל, והאפליקציה מושכת מיד במסלול הרגיל (pullRecentProductionHistory).
 * הפעמון לא מעביר דאטה ולא כותב כלום: רק אומר «יש משהו חדש».
 * אם החיבור נופל / לא נפתח — הבדיקה הרגילה ממשיכה (isHealthy() = false).
 */

export const REALTIME_HEARTBEAT_MS = 25000;
export const REALTIME_TOKEN_CHECK_MS = 60000;
const RECONNECT_STEPS_MS = [1000, 2000, 5000, 10000, 30000];

export function realtimeSocketUrl(supabaseUrl, apiKey) {
  const base = String(supabaseUrl || '').replace(/\/+$/, '').replace(/^http/, 'ws');
  return `${base}/realtime/v1/websocket?apikey=${encodeURIComponent(apiKey || '')}&vsn=1.0.0`;
}

export function realtimeJoinPayload({ tables = [], kitchenId, accessToken }) {
  return {
    config: {
      broadcast: { ack: false, self: false },
      presence: { key: '' },
      private: false,
      postgres_changes: tables.map((table) => ({
        event: '*',
        schema: 'public',
        table,
        ...(kitchenId ? { filter: `kitchen_id=eq.${kitchenId}` } : {}),
      })),
    },
    access_token: accessToken,
  };
}

/** מתוך הודעת postgres_changes: איזו טבלה, ומאיזה מכשיר. */
export function realtimeChangeOf(message) {
  if (message?.event !== 'postgres_changes') return null;
  const data = message.payload?.data || {};
  const table = data.table || null;
  if (!table) return null;
  const row = data.record || data.old_record || {};
  return { table, deviceId: row.device_id || null, type: data.type || null };
}

/**
 * @param {object} o
 * @param {string} o.supabaseUrl
 * @param {string} o.apiKey
 * @param {() => Promise<string|null>} o.getToken
 * @param {string[]} o.tables — שמות טבלאות sync_*
 * @param {string} o.kitchenId
 * @param {string} o.deviceId — שינויים של המכשיר הזה לא מצלצלים
 * @param {(table: string) => void} o.onChange
 * @param {() => void} [o.onReconnect] — אחרי חיבור מחדש: מושכים פעם אחת (מה שפוספס בזמן הניתוק)
 */
export function createRealtimeDoorbell({
  supabaseUrl, apiKey, getToken, tables, kitchenId, deviceId, onChange, onReconnect = () => {},
  WebSocketImpl = typeof WebSocket !== 'undefined' ? WebSocket : null,
  setTimer = setTimeout, clearTimer = clearTimeout, setRepeat = setInterval, clearRepeat = clearInterval,
} = {}) {
  const topic = `realtime:${kitchenId || 'kitchen'}-sync`;
  let ws = null;
  let ref = 0;
  let joinRef = null;
  let joined = false;
  let subscribed = false;
  let stopped = true;
  let token = null;
  let attempts = 0;
  let everConnected = false;
  let heartbeatTimer = null;
  let tokenTimer = null;
  let reconnectTimer = null;
  let awaitingHeartbeat = null;

  const send = (msg) => {
    if (ws && ws.readyState === 1) ws.send(JSON.stringify(msg));
  };

  const clearTimers = () => {
    if (heartbeatTimer) clearRepeat(heartbeatTimer);
    if (tokenTimer) clearRepeat(tokenTimer);
    if (reconnectTimer) clearTimer(reconnectTimer);
    heartbeatTimer = null;
    tokenTimer = null;
    reconnectTimer = null;
  };

  const closeSocket = () => {
    joined = false;
    subscribed = false;
    awaitingHeartbeat = null;
    const old = ws;
    ws = null;
    if (old) {
      old.onopen = null; old.onmessage = null; old.onclose = null; old.onerror = null;
      try { old.close(); } catch { /* ignore */ }
    }
  };

  const scheduleReconnect = () => {
    clearTimers();
    closeSocket();
    if (stopped) return;
    const wait = RECONNECT_STEPS_MS[Math.min(attempts, RECONNECT_STEPS_MS.length - 1)];
    attempts++;
    reconnectTimer = setTimer(() => { reconnectTimer = null; connect(); }, wait);
  };

  const onMessage = (raw) => {
    let msg;
    try { msg = JSON.parse(raw); } catch { return; }
    if (msg.topic === 'phoenix' && msg.event === 'phx_reply') {
      if (msg.ref === awaitingHeartbeat) awaitingHeartbeat = null;
      return;
    }
    if (msg.topic !== topic) return;
    if (msg.event === 'phx_reply' && msg.ref === joinRef) {
      if (msg.payload?.status === 'ok') {
        joined = true;
        // בחלק מהגרסאות אין הודעת system — האישור על ה-join מספיק
        if (Array.isArray(msg.payload?.response?.postgres_changes)) subscribed = true;
        const wasReconnect = everConnected;
        everConnected = true;
        attempts = 0;
        if (wasReconnect) onReconnect();
      } else {
        scheduleReconnect();
      }
      return;
    }
    if (msg.event === 'system') {
      if (msg.payload?.status === 'ok') subscribed = true;
      else if (msg.payload?.status === 'error') { subscribed = false; scheduleReconnect(); }
      return;
    }
    if (msg.event === 'phx_error' || msg.event === 'phx_close') {
      scheduleReconnect();
      return;
    }
    const change = realtimeChangeOf(msg);
    if (!change) return;
    if (deviceId && change.deviceId === deviceId) return;
    onChange(change.table);
  };

  const connect = async () => {
    if (stopped || !WebSocketImpl) return;
    token = await getToken().catch(() => null);
    if (stopped) return;
    if (!token) { scheduleReconnect(); return; }
    try {
      ws = new WebSocketImpl(realtimeSocketUrl(supabaseUrl, apiKey));
    } catch {
      scheduleReconnect();
      return;
    }
    ws.onopen = () => {
      ref += 1;
      joinRef = String(ref);
      send({
        topic, event: 'phx_join', ref: joinRef, join_ref: joinRef,
        payload: realtimeJoinPayload({ tables, kitchenId, accessToken: token }),
      });
      heartbeatTimer = setRepeat(() => {
        if (awaitingHeartbeat) { scheduleReconnect(); return; } // לא ענה לדופק הקודם
        ref += 1;
        awaitingHeartbeat = String(ref);
        send({ topic: 'phoenix', event: 'heartbeat', payload: {}, ref: awaitingHeartbeat });
      }, REALTIME_HEARTBEAT_MS);
      tokenTimer = setRepeat(async () => {
        const next = await getToken().catch(() => null);
        if (next && next !== token) {
          token = next;
          ref += 1;
          send({ topic, event: 'access_token', payload: { access_token: next }, ref: String(ref), join_ref: joinRef });
        }
      }, REALTIME_TOKEN_CHECK_MS);
    };
    ws.onmessage = (ev) => onMessage(ev.data);
    ws.onclose = () => scheduleReconnect();
    ws.onerror = () => { /* onclose יגיע */ };
  };

  return {
    start() {
      if (!stopped) return;
      stopped = false;
      connect();
    },
    stop() {
      stopped = true;
      clearTimers();
      closeSocket();
    },
    /** חיבור חי? (נפתח, מנוי לטבלאות). אחרת — לא סומכים עליו. */
    isHealthy() {
      return !stopped && joined && subscribed && !!ws && ws.readyState === 1;
    },
    /** חזרה לאפליקציה: אם החיבור נפל ברקע — מחברים מיד. */
    wake() {
      if (stopped || ws) return;
      if (reconnectTimer) { clearTimer(reconnectTimer); reconnectTimer = null; }
      connect();
    },
  };
}
