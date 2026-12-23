import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';
import { CallMesh } from '../src/utils/callMesh.js';
import { getIceServers } from '../server/routes/callsRoutes.js';

globalThis.MediaStream = class {
  tracks = [];
  getTracks() { return [...this.tracks]; }
  addTrack(track) { this.tracks.push(track); }
  removeTrack(track) { this.tracks = this.tracks.filter((t) => t !== track); }
};

const tick = () => new Promise((resolve) => setImmediate(resolve));
const settle = async () => { for (let i = 0; i < 20; i += 1) await tick(); };
const track = (kind, id = kind) => ({ kind, id });

/** The signalling rules of a browser's RTCPeerConnection, without any media. */
class FakeConnection {
  signalingState = 'stable';
  connectionState = 'new';
  localDescription = null;
  remoteDescription = null;
  candidates = [];
  senders = [];
  restarts = 0;
  received = new Set();

  constructor() { this.needsNegotiation = false; }
  #negotiate() {
    this.needsNegotiation = true;
    setImmediate(() => {
      if (!this.needsNegotiation || this.signalingState !== 'stable') return;
      this.needsNegotiation = false;
      this.onnegotiationneeded?.();
    });
  }
  createDataChannel() { this.#negotiate(); }
  addTrack(t) {
    const sender = {
      track: t,
      replaceTrack: async (next) => { sender.track = next; },
      getParameters: () => ({ encodings: [{}] }),
      setParameters: async (value) => { sender.parameters = value; }
    };
    this.senders.push(sender);
    this.#negotiate();
    return sender;
  }
  restartIce() { this.restarts += 1; this.#negotiate(); }
  async setLocalDescription() {
    await tick();
    const type = this.signalingState === 'have-remote-offer' ? 'answer' : 'offer';
    this.localDescription = { type, tracks: this.senders.map((s) => s.track).filter(Boolean) };
    this.signalingState = type === 'offer' ? 'have-local-offer' : 'stable';
    this.onicecandidate?.({ candidate: { for: type } });
  }
  async setRemoteDescription(description) {
    await tick();
    if (description.type === 'answer' && this.signalingState !== 'have-local-offer') {
      throw new Error(`InvalidStateError: answer while ${this.signalingState}`);
    }
    // An offer that arrives while ours is pending rolls ours back.
    if (description.type === 'offer' && this.signalingState === 'have-local-offer' && this.senders.length) this.needsNegotiation = true;
    this.remoteDescription = description;
    this.signalingState = description.type === 'offer' ? 'have-remote-offer' : 'stable';
    for (const t of description.tracks) {
      if (this.received.has(t)) continue;
      this.received.add(t);
      this.ontrack?.({ track: t });
    }
  }
  async addIceCandidate(candidate) {
    if (!this.remoteDescription) throw new Error('InvalidStateError: no remote description');
    this.candidates.push(candidate);
  }
  setState(state) { this.connectionState = state; this.onconnectionstatechange?.(); }
  close() { this.signalingState = 'closed'; }
}

/** A room whose people hear each other's signals, in order, unless they are offline. */
class Room {
  meshes = new Map();
  offline = new Set();
  sent = [];
  constructor({ connectTimeout = 60_000 } = {}) { this.connectTimeout = connectTimeout; }
  join(id, tracks = {}) {
    const mesh = new CallMesh({
      myId: id,
      createConnection: () => new FakeConnection(),
      reconnectDelay: 5,
      connectTimeout: this.connectTimeout,
      onChange: () => {},
      send: (to, signal) => {
        this.sent.push(`${id}: ${signal.description?.type || 'candidate'}`);
        if (this.offline.has(id) || this.offline.has(to)) return;
        setImmediate(() => this.meshes.get(to)?.receive(id, signal));
      }
    });
    for (const [kind, value] of Object.entries(tracks)) mesh.setTrack(kind, value);
    this.meshes.set(id, mesh);
    return mesh;
  }
  pc(from, to) { return this.meshes.get(from).peers.get(to).pc; }
  close() { this.meshes.forEach((mesh) => mesh.close()); }
  heard(from, to) { return this.meshes.get(from).peers.get(to).stream.getTracks().map((t) => t.id).sort(); }
}

describe('Call connections', () => {
  let room;
  let errors;
  beforeEach(() => {
    room = new Room();
    errors = mock.method(console, 'error', () => {}).mock;
  });
  afterEach(() => {
    room.close();
    mock.restoreAll();
  });

  it('connects two people who call each other at the same moment', async () => {
    const a = room.join('a', { audio: track('audio', 'a-mic') });
    const b = room.join('b', { audio: track('audio', 'b-mic') });
    a.connect('b');
    b.connect('a');
    await settle();

    assert.deepEqual([room.pc('a', 'b').signalingState, room.pc('b', 'a').signalingState], ['stable', 'stable']);
    assert.deepEqual([room.heard('a', 'b'), room.heard('b', 'a')], [['b-mic'], ['a-mic']]);
    assert.equal(errors.callCount(), 0);
  });

  it('lets only one side make the first offer', async () => {
    // Chrome never finds a network path when an offer that was only just made is rolled back.
    room.join('b', { audio: track('audio') }).connect('a');
    room.join('a', { audio: track('audio') }).connect('b');
    await settle();
    assert.deepEqual(room.sent.filter((signal) => !signal.endsWith('candidate')), ['a: offer', 'b: answer']);
  });

  it('starts over when a connection never comes about', async () => {
    room = new Room({ connectTimeout: 5 });
    room.join('b');
    room.join('a').connect('b');
    await settle();
    await new Promise((resolve) => setTimeout(resolve, 30));
    assert.ok(room.pc('a', 'b').restarts >= 1);
  });

  it('repeats an offer that nobody answered', async () => {
    room = new Room({ connectTimeout: 5 });
    room.join('b');
    room.offline.add('b');
    room.join('a').connect('b');
    await settle();
    room.offline.delete('b');
    const isAnswered = () => room.pc('a', 'b').remoteDescription && room.pc('a', 'b').signalingState === 'stable';
    const deadline = Date.now() + 2000; // the retry runs on a real timer, so count time and not ticks
    while (!isAnswered() && Date.now() < deadline) await tick();
    assert.ok(isAnswered());
  });

  it('accepts only the first of two answers to a repeated offer', async () => {
    const a = room.join('a');
    room.join('b');
    a.connect('b');
    await settle();
    await a.receive('b', { description: { type: 'answer', tracks: [] } });
    assert.equal(room.pc('a', 'b').signalingState, 'stable');
    assert.equal(errors.callCount(), 0);
  });

  it('stays closed when a signal arrives after leaving the call', async () => {
    const a = room.join('a');
    a.close();
    await a.receive('b', { description: { type: 'offer', tracks: [] } });
    assert.equal(a.peers.size, 0);
  });

  it('answers someone it has not seen join yet', async () => {
    room.join('a', { audio: track('audio', 'a-mic') }).connect('b');
    room.join('b', { audio: track('audio', 'b-mic') });
    await settle();
    assert.deepEqual(room.heard('a', 'b'), ['b-mic']);
  });

  it('keeps network candidates that arrive before the connection exists', async () => {
    const b = room.join('b');
    await b.receive('a', { candidate: { id: 'early' } });
    await b.receive('a', { description: { type: 'offer', tracks: [] } });
    assert.deepEqual(room.pc('b', 'a').candidates, [{ id: 'early' }]);
  });

  it('lets people without a microphone or camera listen in', async () => {
    room.join('listener').connect('speaker');
    room.join('speaker', { audio: track('audio', 'mic') }).connect('listener');
    await settle();
    assert.deepEqual(room.heard('listener', 'speaker'), ['mic']);
    assert.equal(room.pc('listener', 'speaker').signalingState, 'stable');
  });

  it('gives someone who joins during a screen share both the screen and the voice', async () => {
    const a = room.join('a', { audio: track('audio', 'a-mic'), video: track('video', 'a-camera') });
    await a.setTrack('video', track('video', 'a-screen'));
    room.join('late').connect('a');
    a.connect('late');
    await settle();
    assert.deepEqual(room.heard('late', 'a'), ['a-mic', 'a-screen']);
  });

  it('can turn the picture off and on again without adding another sender', async () => {
    const a = room.join('a', { video: track('video', 'camera') });
    room.join('b');
    a.connect('b');
    await settle();
    await a.setTrack('video', null);
    assert.equal(room.pc('a', 'b').senders[0].track, null);
    await a.setTrack('video', track('video', 'camera-2'));
    assert.deepEqual(room.pc('a', 'b').senders.map((s) => s.track.id), ['camera-2']);
  });

  it('starts sending a picture in the middle of a voice call', async () => {
    const a = room.join('a', { audio: track('audio', 'mic') });
    room.join('b');
    a.connect('b');
    await settle();
    await a.setTrack('video', track('video', 'camera'));
    await settle();
    assert.deepEqual(room.heard('b', 'a'), ['camera', 'mic']);
  });

  it('looks for a new network path when the connection fails or stays interrupted', async () => {
    const a = room.join('a');
    room.join('b');
    a.connect('b');
    await settle();
    const pc = room.pc('a', 'b');
    pc.setState('failed');
    assert.equal(pc.restarts, 1);

    pc.setState('disconnected');
    pc.setState('connected');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(pc.restarts, 1, 'a short interruption that recovers needs no restart');

    pc.setState('disconnected');
    await new Promise((resolve) => setTimeout(resolve, 20));
    assert.equal(pc.restarts, 2);
  });

  it('repeats an unanswered offer to someone who was offline when it was sent', async () => {
    const a = room.join('a', { audio: track('audio', 'a-mic') });
    const b = room.join('b', { audio: track('audio', 'b-mic') });
    room.offline.add('b');
    a.connect('b');
    await settle();
    assert.equal(room.pc('a', 'b').signalingState, 'have-local-offer');

    room.offline.delete('b');
    a.resend('b');
    await settle();
    assert.equal(room.pc('a', 'b').signalingState, 'stable');
    assert.deepEqual(b.peers.size, 1);
    assert.deepEqual(room.heard('b', 'a'), ['a-mic']);
  });

  it('shares the upload between the people it sends to', async () => {
    const a = room.join('a', { video: track('video', 'camera') });
    for (const id of ['b', 'c', 'd', 'e']) { room.join(id); a.connect(id); }
    await settle();
    room.pc('a', 'b').setState('connected');
    await settle();
    const { maxBitrate } = room.pc('a', 'b').senders[0].parameters.encodings[0];
    assert.ok(maxBitrate > 100_000 && maxBitrate <= 1_000_000, String(maxBitrate));
  });

  it('forgets a person who left and ignores their late signals', async () => {
    const a = room.join('a');
    room.join('b');
    a.connect('b');
    await settle();
    const pc = room.pc('a', 'b');
    a.remove('b');
    await a.receive('b', { candidate: { id: 'late' } });
    assert.equal(pc.signalingState, 'closed');
    assert.equal(a.peers.size, 0);
    assert.equal(errors.callCount(), 0);
  });
});

describe('Connection servers', () => {
  it('works without a relay', () => {
    assert.deepEqual(Object.keys(getIceServers('user-1', {})[0]), ['urls']);
    assert.equal(getIceServers('user-1', {}).length, 1);
  });

  it('issues relay credentials that expire and never contain the shared secret', () => {
    const env = { TURN_URLS: 'turn:relay.test:3478, turns:relay.test:5349', TURN_SECRET: 'keep-me-private' };
    const now = Date.UTC(2026, 0, 1);
    const [, relay] = getIceServers('user-1', env, now);
    assert.deepEqual(relay.urls, ['turn:relay.test:3478', 'turns:relay.test:5349']);
    const [expiry, user] = relay.username.split(':');
    assert.equal(user, 'user-1');
    assert.ok(Number(expiry) * 1000 > now && Number(expiry) * 1000 <= now + 24 * 3600_000);
    assert.match(relay.credential, /^[A-Za-z0-9+/]+=*$/);
    assert.doesNotMatch(JSON.stringify(relay), /keep-me-private/);
  });

  it('supports a relay with a fixed account', () => {
    const [, relay] = getIceServers('user-1', { TURN_URLS: 'turn:relay.test', TURN_USERNAME: 'u', TURN_CREDENTIAL: 'c' });
    assert.deepEqual([relay.username, relay.credential], ['u', 'c']);
  });
});
