// MP4 plays in every current browser, including Safari on iPhone, so it is tried first.
const FORMATS = {
  audio: ['audio/mp4;codecs=mp4a.40.2', 'audio/webm;codecs=opus', 'audio/mp4', 'audio/ogg;codecs=opus'],
  video: ['video/mp4;codecs=avc1.42E01E,mp4a.40.2', 'video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/mp4', 'video/webm']
};
const EXTENSIONS = { mp4: 'mp4', webm: 'webm', ogg: 'ogg' };

export const isRecordingSupported = () => typeof MediaRecorder !== 'undefined' && Boolean(navigator.mediaDevices?.getUserMedia);

/** MediaRecorder options for the best format this browser can record ({} lets it choose). */
export function getRecorderOptions(kind, isSupported = (type) => MediaRecorder.isTypeSupported(type)) {
  const mimeType = FORMATS[kind].find(isSupported);
  return mimeType ? { mimeType } : {};
}

/** Wraps recorded chunks in a file whose name and type match what was really recorded. */
export function toRecordingFile(chunks, mimeType, name) {
  const type = (mimeType || chunks[0]?.type || 'audio/webm').split(';')[0];
  return new File(chunks, `${name}.${EXTENSIONS[type.split('/')[1]] || 'webm'}`, { type });
}
