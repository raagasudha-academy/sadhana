import { Mic, Square, Trash2, UploadCloud } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

const MAX_AUDIO_BYTES = 20_000_000;

export default function AudioFeedbackRecorder({
  onRecording,
  onRecordingChange,
  disabled = false,
  label = 'Record optional audio feedback',
  startText = 'Record',
  stopText = 'Stop',
  reviewBeforeUpload = false,
}: {
  onRecording: (file: File) => void | Promise<boolean>;
  onRecordingChange?: (recording: boolean) => void;
  disabled?: boolean;
  label?: string;
  startText?: string;
  stopText?: string;
  reviewBeforeUpload?: boolean;
}) {
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const chunksRef = useRef<Blob[]>([]);
  const onRecordingRef = useRef(onRecording);
  const onRecordingChangeRef = useRef(onRecordingChange);
  const mountedRef = useRef(false);
  const [recording, setRecording] = useState(false);
  const [error, setError] = useState('');
  const [requesting, setRequesting] = useState(false);
  const [attaching, setAttaching] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [draft, setDraft] = useState<{ file: File; url: string } | null>(null);
  const draftUrlRef = useRef<string | null>(null);
  const startedAtRef = useRef(0);
  const requestingRef = useRef(false);

  useEffect(() => {
    if (!recording) return;
    const timer = window.setInterval(
      () => setElapsed(Math.floor((Date.now() - startedAtRef.current) / 1000)),
      250,
    );
    return () => window.clearInterval(timer);
  }, [recording]);

  const clearDraft = () => {
    if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
    draftUrlRef.current = null;
    setDraft(null);
  };

  useEffect(() => {
    onRecordingRef.current = onRecording;
  }, [onRecording]);

  useEffect(() => {
    onRecordingChangeRef.current = onRecordingChange;
  }, [onRecordingChange]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
      draftUrlRef.current = null;
    };
  }, []);

  const stopTracks = () => {
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    recorderRef.current = null;
    if (mountedRef.current) {
      setRecording(false);
      onRecordingChangeRef.current?.(false);
    }
  };

  const startRecording = async () => {
    if (requestingRef.current) return;
    setError('');
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === 'undefined') {
      setError('Audio recording is not supported in this browser.');
      return;
    }

    requestingRef.current = true;
    setRequesting(true);
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (!mountedRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const candidates = ['audio/webm;codecs=opus', 'audio/webm', 'audio/mp4', 'audio/aac'];
      const mimeType = candidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType })
        : new MediaRecorder(stream);
      chunksRef.current = [];
      recorderRef.current = recorder;
      recorder.addEventListener('dataavailable', (event) => {
        if (event.data.size) chunksRef.current.push(event.data);
      });
      recorder.addEventListener('stop', () => {
        const mime = (recorder.mimeType || chunksRef.current[0]?.type || '')
          .split(';')[0]
          .toLowerCase();
        const extensionByMime: Record<string, string> = {
          'audio/webm': 'webm',
          'audio/mp4': 'm4a',
          'audio/aac': 'aac',
        };
        const extension = extensionByMime[mime];
        const blob = new Blob(chunksRef.current, { type: mime });
        stopTracks();
        if (!mountedRef.current) return;
        if (!extension || !blob.size) {
          setError('This browser did not produce a supported audio recording.');
          return;
        }
        if (blob.size > MAX_AUDIO_BYTES) {
          setError('The recording is over the 20 MB limit. Please record a shorter message.');
          return;
        }
        const file = new File([blob], `audio-recording.${extension}`, { type: mime });
        if (reviewBeforeUpload) {
          if (draftUrlRef.current) URL.revokeObjectURL(draftUrlRef.current);
          const url = URL.createObjectURL(file);
          draftUrlRef.current = url;
          setDraft({ file, url });
        } else {
          onRecordingRef.current(file);
        }
      });
      recorder.addEventListener('error', () => {
        if (mountedRef.current)
          setError('The audio recording could not be completed. Please try again.');
        stopTracks();
      });
      recorder.start();
      if (draftUrlRef.current) clearDraft();
      startedAtRef.current = Date.now();
      setElapsed(0);
      setRecording(true);
      onRecordingChangeRef.current?.(true);
    } catch {
      stopTracks();
      if (mountedRef.current) setError('Allow microphone access to record audio.');
    } finally {
      requestingRef.current = false;
      if (mountedRef.current) setRequesting(false);
    }
  };

  const stopRecording = () => {
    if (recorderRef.current?.state === 'recording') recorderRef.current.stop();
  };

  if (reviewBeforeUpload) {
    const time = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;
    return (
      <div className="tw-audio-recorder homework-audio-recorder">
        {draft ? (
          <>
            <strong>Review recording</strong>
            <audio controls src={draft.url} preload="metadata" aria-label="Preview recording" />
            <div className="homework-audio-actions">
              <button
                type="button"
                disabled={disabled || attaching}
                onClick={() => {
                  void startRecording();
                }}
              >
                <Mic size={17} /> Record again
              </button>
              <button type="button" disabled={disabled || attaching} onClick={clearDraft}>
                <Trash2 size={17} /> Discard
              </button>
              <button
                type="button"
                className="homework-audio-attach"
                disabled={disabled || attaching}
                onClick={async () => {
                  setAttaching(true);
                  try {
                    const uploaded = await onRecordingRef.current(draft.file);
                    if (uploaded !== false && mountedRef.current) clearDraft();
                  } catch {
                    if (mountedRef.current)
                      setError('Could not attach the recording. Please try again.');
                  } finally {
                    if (mountedRef.current) setAttaching(false);
                  }
                }}
              >
                <UploadCloud size={17} /> {attaching ? 'Attaching…' : 'Attach recording'}
              </button>
            </div>
          </>
        ) : (
          <>
            <button
              type="button"
              className={
                recording
                  ? 'tw-audio-recorder-button tw-audio-recorder-stop'
                  : 'tw-audio-recorder-button tw-audio-recorder-start'
              }
              disabled={disabled || requesting}
              aria-label={recording ? 'Stop recording' : label}
              onClick={() => (recording ? stopRecording() : void startRecording())}
            >
              {recording ? <Square size={17} fill="currentColor" /> : <Mic size={18} />}
              {recording ? 'Stop recording' : requesting ? 'Opening microphone…' : startText}
            </button>
            <span role="timer" aria-live="off">
              {recording ? `Recording · ${time}` : ''}
            </span>
          </>
        )}
        {error && <small role="alert">{error}</small>}
      </div>
    );
  }

  return (
    <div className="tw-audio-recorder">
      <button
        type="button"
        className={`tw-audio-recorder-button ${
          recording ? 'tw-audio-recorder-stop' : 'tw-audio-recorder-start'
        }`}
        aria-label={recording ? 'Stop audio feedback recording' : label}
        title={recording ? 'Stop recording' : label}
        disabled={disabled}
        onClick={() => (recording ? stopRecording() : void startRecording())}
      >
        {recording ? <Square size={18} fill="currentColor" /> : <Mic size={18} />}
        {recording ? stopText : startText}
      </button>
      <span role="status" aria-live="polite">
        {recording ? 'Recording…' : ''}
      </span>
      {error && <small role="alert">{error}</small>}
    </div>
  );
}
