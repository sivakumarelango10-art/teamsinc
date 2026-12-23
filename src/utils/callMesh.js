/** Everyone sends to everyone, so upload and processor use grow with each person. */
export const MAX_CALL_PEOPLE = 8;
const TOTAL_VIDEO_BITRATE = 3_000_000;
const MAX_VIDEO_BITRATE = 1_500_000;

/**
 * One WebRTC connection to every other person in a call.
 *
 * The impolite side makes the first offer: Chrome can end up without any network path when an offer
 * that was only just made is rolled back. Later on both sides may change the connection at any time.
 * Colliding offers are then settled by the "perfect negotiation" pattern: the polite side gives way,
 * the other ignores the incoming offer. https://w3c.github.io/webrtc-pc/#perfect-negotiation-example
 */
export class CallMesh {
  peers = new Map(); // id -> { pc, stream, senders, isPolite, isOffering, isIgnoringOffer, isApplyingAnswer, timer }
  #tracks = { audio: null, video: null };
  #outgoing = new MediaStream(); // a shared stream id keeps voice and picture in sync
  #earlyCandidates = new Map();
  #isClosed = false;

  /** send(id, signal) delivers a signal to one person; onChange() reports any visible change. */
  constructor({ myId, send, onChange, createConnection, reconnectDelay = 4000, connectTimeout = 10_000 }) {
    Object.assign(this, { myId, send, onChange, createConnection, reconnectDelay, connectTimeout });
  }

  connect(id) {
    if (this.peers.has(id)) return this.peers.get(id);
    const pc = this.createConnection();
    const peer = { pc, stream: new MediaStream(), senders: {}, isPolite: this.myId > id };
    this.peers.set(id, peer);

    pc.onnegotiationneeded = () => this.#offer(id, peer);
    pc.onicecandidate = ({ candidate }) => candidate && this.send(id, { candidate });
    pc.ontrack = ({ track }) => {
      peer.stream.getTracks().filter((t) => t.kind === track.kind).forEach((t) => peer.stream.removeTrack(t));
      peer.stream.addTrack(track);
      this.onChange();
    };
    pc.onconnectionstatechange = () => this.#watch(id, peer);

    // Connects people who have neither a microphone nor a camera, too.
    pc.createDataChannel('presence', { negotiated: true, id: 0 });
    for (const kind of ['audio', 'video']) this.#applyTrack(peer, kind);
    this.#watch(id, peer);
    return peer;
  }

  async receive(id, { description, candidate }) {
    if (this.#isClosed) return; // A signal that was still on its way must not reopen the call.
    try {
      if (description) await this.#describe(id, this.connect(id), description);
      else if (candidate) await this.#addCandidate(id, candidate);
    } catch (err) {
      if (this.peers.has(id)) console.error('[Call] Connection step failed:', err);
    }
  }

  /** Sends this track to everyone from now on; null sends nothing. */
  async setTrack(kind, track) {
    this.#tracks[kind] = track;
    await Promise.all([...this.peers.values()].map((peer) => this.#applyTrack(peer, kind)));
  }

  /** Repeats an offer that may have been lost while either side was offline. */
  resend(id) {
    const pc = this.peers.get(id)?.pc;
    if (pc?.signalingState === 'have-local-offer') this.send(id, { description: pc.localDescription });
  }

  remove(id) {
    const peer = this.peers.get(id);
    this.#earlyCandidates.delete(id);
    if (!peer) return;
    clearTimeout(peer.timer);
    this.peers.delete(id);
    peer.pc.close();
    this.onChange();
  }

  close() {
    this.#isClosed = true;
    for (const id of [...this.peers.keys()]) this.remove(id);
  }

  async #offer(id, peer) {
    if (peer.isPolite && !peer.pc.remoteDescription) return;
    try {
      peer.isOffering = true;
      await peer.pc.setLocalDescription();
      this.send(id, { description: peer.pc.localDescription });
    } catch (err) {
      if (this.peers.get(id) === peer) console.error('[Call] Could not offer a connection:', err);
    } finally {
      peer.isOffering = false;
    }
  }

  async #describe(id, peer, description) {
    const { pc } = peer;
    // A repeated offer is answered twice; the first answer is enough.
    if (description.type === 'answer' && (peer.isApplyingAnswer || pc.signalingState !== 'have-local-offer')) return;
    const isReady = !peer.isOffering && (pc.signalingState === 'stable' || peer.isApplyingAnswer);
    peer.isIgnoringOffer = description.type === 'offer' && !isReady && !peer.isPolite;
    if (peer.isIgnoringOffer) return;

    peer.isApplyingAnswer = description.type === 'answer';
    try {
      await pc.setRemoteDescription(description); // rolls back our own pending offer if needed
    } finally {
      peer.isApplyingAnswer = false;
    }
    if (description.type === 'offer') {
      await pc.setLocalDescription();
      this.send(id, { description: pc.localDescription });
    }
    const early = this.#earlyCandidates.get(id) || [];
    this.#earlyCandidates.delete(id);
    for (const candidate of early) await pc.addIceCandidate(candidate);
  }

  async #addCandidate(id, candidate) {
    const peer = this.peers.get(id);
    if (!peer?.pc.remoteDescription) {
      this.#earlyCandidates.set(id, [...(this.#earlyCandidates.get(id) || []), candidate]);
      return;
    }
    try {
      await peer.pc.addIceCandidate(candidate);
    } catch (err) {
      // Candidates of an offer we ignored cannot be used, which is fine.
      if (!peer.isIgnoringOffer) throw err;
    }
  }

  #applyTrack(peer, kind) {
    const track = this.#tracks[kind];
    if (peer.senders[kind]) return peer.senders[kind].replaceTrack(track);
    if (track) peer.senders[kind] = peer.pc.addTrack(track, this.#outgoing);
    return undefined;
  }

  #watch(id, peer) {
    clearTimeout(peer.timer);
    const { connectionState } = peer.pc;
    if (connectionState === 'connected') this.#shareBandwidth();
    else if (connectionState === 'failed') this.#reconnect(id, peer);
    else {
      const delay = connectionState === 'disconnected' ? this.reconnectDelay : this.connectTimeout;
      peer.timer = setTimeout(() => this.#reconnect(id, peer), delay);
    }
    this.onChange();
  }

  /** Looks for a new network path, and keeps trying until there is one. */
  #reconnect(id, peer) {
    if (peer.pc.signalingState === 'have-local-offer') this.resend(id);
    else peer.pc.restartIce();
    peer.timer = setTimeout(() => this.#reconnect(id, peer), this.connectTimeout);
  }

  #shareBandwidth() {
    const maxBitrate = Math.min(MAX_VIDEO_BITRATE, Math.round(TOTAL_VIDEO_BITRATE / this.peers.size));
    for (const { senders: { video } } of this.peers.values()) {
      const parameters = video?.getParameters();
      if (!parameters?.encodings?.length) continue;
      parameters.encodings[0].maxBitrate = maxBitrate;
      video.setParameters(parameters).catch((err) => console.warn('[Call] Could not limit the video bitrate:', err));
    }
  }
}
