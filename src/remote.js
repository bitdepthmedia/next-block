import { REMOTE_PROTOCOL, ROOM_ID } from './remote-match.js';

const inviteFrom = (hash) => new RegExp('^#room=(' + ROOM_ID + ')$').exec(hash)?.[1] ?? '';
const key = (id) => 'next-block.online.' + id;
function seatToken(id, value) {
  try {
    if (value === null) sessionStorage.removeItem(key(id));
    else if (value !== undefined) sessionStorage.setItem(key(id), value);
    else return sessionStorage.getItem(key(id));
  } catch {
    // A match can still be played when storage is unavailable.
  }
  return null;
}

export class OnlineMatch {
  constructor(page, getRecording, onChange) {
    this.page = page;
    this.getRecording = getRecording;
    this.onChange = onChange;
    this.invitation = inviteFrom(location.hash);
    this.room = '';
    this.token = '';
    this.view = null;
    this.socket = null;
    this.generation = 0;
    this.connected = false;
    this.pending = false;
    this.error = '';
    this.clock = null;
  }

  get host() { return this.view?.seat === 0; }
  get bothHere() { return this.connected && !!this.view?.present.every(Boolean); }
  get canResume() { return this.invitation && seatToken(this.invitation); }
  get inviteURL() {
    return this.room ? new URL(this.page + '#room=' + this.room, location.origin).href : '';
  }

  updateLocation(id) {
    const hash = id ? '#room=' + id : '';
    history.replaceState(history.state, '', location.pathname + location.search + hash);
    if (parent !== window) parent.postMessage({ type: 'oora:bitblock-room', hash }, location.origin);
  }

  async enter() {
    if (this.pending || this.room) return;
    const action = this.invitation ? 'join' : 'create';
    const id = this.invitation || this.retryRoom || crypto.randomUUID();
    this.retryRoom = id;
    const token = seatToken(id) || this.retryToken || crypto.randomUUID();
    this.retryToken = token;
    const generation = ++this.generation;
    this.pending = true;
    this.error = '';
    this.onChange();
    try {
      const recording = await this.getRecording();
      const response = await fetch('/api/bitblock/' + id + '/' + action, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token, recording: recording.id, protocol: REMOTE_PROTOCOL }),
        signal: AbortSignal.timeout(8000),
      });
      const body = await response.json().catch(() => null);
      if (generation !== this.generation) return;
      if (!response.ok || !body?.joined) {
        if (action === 'join' && response.status === 404) seatToken(id, null);
        throw Error(body?.error || 'Could not open the match. Try again.');
      }
      this.room = id;
      this.token = token;
      seatToken(id, token);
      this.updateLocation(id);
      this.connect(generation);
    } catch (error) {
      if (generation !== this.generation) return;
      this.pending = false;
      this.error = error.name === 'TimeoutError' || error instanceof TypeError
        ? 'Could not connect. Check your internet connection and try again.'
        : error.message;
      this.onChange();
    }
  }

  connect(generation, retry = 0) {
    if (generation !== this.generation) return;
    const url = new URL('/api/bitblock/' + this.room + '/live', location.origin);
    url.protocol = location.protocol === 'https:' ? 'wss:' : 'ws:';
    const ws = this.socket = new WebSocket(url, [REMOTE_PROTOCOL, this.token]);
    const timeout = setTimeout(() => ws.close(), 5000);
    ws.onmessage = (event) => {
      if (ws !== this.socket || generation !== this.generation) return;
      const message = JSON.parse(event.data);
      if (message.type === 'state') {
        clearTimeout(timeout);
        this.connected = true;
        this.pending = false;
        this.error = '';
        this.view = message;
        if (message.stage === 'playing' && this.clock?.round !== message.round) {
          this.clock = { round: message.round, start: performance.now() + message.startAt - message.now };
        }
      } else if (message.type === 'error') {
        this.error = message.message;
      }
      this.onChange();
    };
    ws.onclose = ({ code }) => {
      clearTimeout(timeout);
      if (ws !== this.socket || generation !== this.generation) return;
      this.connected = false;
      if (code === 4001 || code === 4000 || this.view?.stage === 'closed' || retry >= 3) {
        this.pending = false;
        if (this.view?.stage !== 'finished') {
          this.error = code === 4001 ? 'This seat is open in another tab.'
            : code === 4000 ? 'This match has ended.'
              : 'Connection lost. Reopen the invite to try again.';
        }
      } else {
        this.pending = true;
        setTimeout(() => this.connect(generation, retry + 1), 500 * (retry + 1));
      }
      this.onChange();
    };
  }

  send(message) {
    if (!this.connected || this.socket?.readyState !== WebSocket.OPEN) return false;
    this.socket.send(JSON.stringify(message));
    return true;
  }

  startRound() {
    if (this.host && this.bothHere && ['lobby', 'finished'].includes(this.view.stage))
      this.send({ type: 'start', round: this.view.round });
  }

  forfeit() {
    if (this.view?.stage === 'playing') this.send({ type: 'forfeit', round: this.view.round });
  }

  leave() {
    this.send({ type: 'leave' });
    this.generation++;
    if (this.socket && this.socket.readyState < WebSocket.CLOSING) this.socket.close();
    if (this.room) seatToken(this.room, null);
    this.updateLocation('');
    this.room = this.invitation = this.token = this.error = this.retryRoom = this.retryToken = '';
    this.view = this.socket = this.clock = null;
    this.connected = this.pending = false;
  }
}
