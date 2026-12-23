import { getRecorderOptions, toRecordingFile } from './mediaRecording.js';

const WIDTH = 1280;
const HEIGHT = 720;
const FRAMES_PER_SECOND = 24;

/** Draws every picture in the call side by side. */
function drawVideos(canvasContext, videos) {
  canvasContext.fillStyle = '#0a0a0a';
  canvasContext.fillRect(0, 0, WIDTH, HEIGHT);
  const columns = Math.ceil(Math.sqrt(videos.length));
  const rows = Math.ceil(videos.length / columns);
  const cellWidth = WIDTH / columns;
  const cellHeight = HEIGHT / rows;
  videos.forEach((video, index) => {
    if (!video.videoWidth) return;
    const scale = Math.min(cellWidth / video.videoWidth, cellHeight / video.videoHeight);
    const width = video.videoWidth * scale;
    const height = video.videoHeight * scale;
    canvasContext.drawImage(video,
      (index % columns) * cellWidth + (cellWidth - width) / 2,
      Math.floor(index / columns) * cellHeight + (cellHeight - height) / 2,
      width, height);
  });
}

/**
 * Records everyone in the call: all voices mixed, all pictures in one frame.
 * getVideos() and getStreams() are asked again and again, so people may come and go.
 * stop() resolves to the finished video file.
 */
export function startCallRecording({ getVideos, getStreams }) {
  const canvas = Object.assign(document.createElement('canvas'), { width: WIDTH, height: HEIGHT });
  const canvasContext = canvas.getContext('2d');
  const audio = new AudioContext();
  const mix = audio.createMediaStreamDestination();
  const mixedTracks = new Set();

  const update = () => {
    drawVideos(canvasContext, getVideos());
    for (const track of getStreams().flatMap((stream) => stream.getAudioTracks())) {
      if (mixedTracks.has(track)) continue;
      mixedTracks.add(track);
      audio.createMediaStreamSource(new MediaStream([track])).connect(mix);
    }
  };
  update();
  const timer = setInterval(update, 1000 / FRAMES_PER_SECOND);

  const output = new MediaStream([...canvas.captureStream(FRAMES_PER_SECOND).getVideoTracks(), ...mix.stream.getAudioTracks()]);
  const recorder = new MediaRecorder(output, getRecorderOptions('video'));
  const chunks = [];
  recorder.ondataavailable = ({ data }) => data.size && chunks.push(data);
  recorder.start(1000);

  return {
    stop: () => new Promise((resolve) => {
      recorder.onstop = () => {
        clearInterval(timer);
        output.getTracks().forEach((track) => track.stop());
        audio.close();
        resolve(toRecordingFile(chunks, recorder.mimeType, `teamsync-call-${new Date().toISOString().slice(0, 10)}`));
      };
      recorder.stop();
    })
  };
}
