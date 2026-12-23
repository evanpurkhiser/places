export async function requestMicrophone(signal: AbortSignal, resumeAudio: () => void) {
  // Both calls need the original tap. Safari may leave resume() pending
  // even after microphone permission is granted.
  const permission = navigator.mediaDevices.getUserMedia({audio: true});
  resumeAudio();
  const stream = await permission;
  const release = () => stream.getTracks().forEach(track => track.stop());

  if (signal.aborted) {
    release();
    return;
  }

  signal.addEventListener('abort', release, {once: true});

  return {stream, release};
}
