export async function requestMicrophone(
  signal: AbortSignal,
  resumeAudio: () => void,
  onEnded: () => void,
) {
  // Both calls need the original tap. Safari may leave resume() pending
  // even after microphone permission is granted.
  const permission = navigator.mediaDevices.getUserMedia({audio: true});
  resumeAudio();
  const stream = await permission;

  const tracks = stream.getAudioTracks();

  function stop() {
    for (const track of tracks) {
      track.removeEventListener('ended', onEnded);
      track.stop();
    }
  }

  if (signal.aborted) {
    stop();
    throw signal.reason;
  }

  signal.addEventListener('abort', stop, {once: true});

  for (const track of tracks) {
    track.addEventListener('ended', onEnded, {once: true});
  }

  if (!tracks.length || tracks.some(track => track.readyState === 'ended')) {
    onEnded();
  }

  /**
   * Stop the microphone while the rest of the recording session drains.
   */
  function release() {
    if (!signal.aborted) {
      signal.removeEventListener('abort', stop);
      stop();
    }
  }

  return {stream, release};
}
