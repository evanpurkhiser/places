export async function requestMicrophone(signal: AbortSignal, resumeAudio: () => void) {
  // Both calls need the original tap. Safari may leave resume() pending
  // even after microphone permission is granted.
  const permission = navigator.mediaDevices.getUserMedia({audio: true});
  resumeAudio();
  const stream = await permission;

  function stop() {
    stream.getTracks().forEach(track => track.stop());
  }

  if (signal.aborted) {
    stop();
    return;
  }

  signal.addEventListener('abort', stop, {once: true});

  return {
    stream,
    release() {
      if (!signal.aborted) {
        signal.removeEventListener('abort', stop);
        stop();
      }
    },
  };
}
