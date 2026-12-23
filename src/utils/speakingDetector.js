const CHECK_EVERY_MS = 150;
const SPEAKING_LEVEL = 26; // 0-255, above the noise of a quiet room

/** Watches several audio streams with one AudioContext and reports the ids of the people speaking. */
export function createSpeakingDetector(onChange) {
  const context = new AudioContext();
  const watched = new Map(); // id -> { track, source, analyser }
  const levels = new Uint8Array(32);
  let speaking = '';

  const timer = setInterval(() => {
    const ids = [...watched].filter(([, { analyser }]) => {
      analyser.getByteFrequencyData(levels);
      return levels.reduce((sum, level) => sum + level, 0) / levels.length > SPEAKING_LEVEL;
    }).map(([id]) => id);
    if (ids.join() === speaking) return;
    speaking = ids.join();
    onChange(new Set(ids));
  }, CHECK_EVERY_MS);

  const unwatch = (id) => {
    watched.get(id)?.source.disconnect();
    watched.delete(id);
  };

  return {
    /** Safe to call repeatedly: only a new microphone track starts a new measurement. */
    watch(id, stream) {
      const track = stream?.getAudioTracks()[0];
      if (watched.get(id)?.track === track) return;
      unwatch(id);
      if (!track) return;
      if (context.state === 'suspended') context.resume();
      const source = context.createMediaStreamSource(new MediaStream([track]));
      const analyser = context.createAnalyser();
      analyser.fftSize = levels.length * 2;
      source.connect(analyser);
      watched.set(id, { track, source, analyser });
    },
    unwatch,
    close() {
      clearInterval(timer);
      watched.clear();
      context.close();
    }
  };
}
