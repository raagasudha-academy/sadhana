import { afterEach, expect, test, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import AudioFeedbackRecorder from '../../../src/AudioFeedbackRecorder';

class TestRecorder extends EventTarget {
  static isTypeSupported = (mime: string) => mime === 'audio/webm';
  static instance: TestRecorder;
  state = 'inactive';
  mimeType = 'audio/webm';
  constructor(_stream: MediaStream, _options?: MediaRecorderOptions) {
    super();
    TestRecorder.instance = this;
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    const data = new Event('dataavailable');
    Object.assign(data, { data: new Blob(['recorded sound'], { type: this.mimeType }) });
    this.dispatchEvent(data);
    this.dispatchEvent(new Event('stop'));
  }
}
function microphone() {
  const stop = vi.fn();
  const getUserMedia = vi.fn(async () => ({ getTracks: () => [{ stop }] }));
  vi.stubGlobal('MediaRecorder', TestRecorder);
  vi.stubGlobal('navigator', { ...navigator, mediaDevices: { getUserMedia } });
  return { stop, getUserMedia };
}
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

test('records supported audio, reports state and releases the microphone', async () => {
  const { stop, getUserMedia } = microphone();
  const onRecording = vi.fn();
  const onRecordingChange = vi.fn();
  render(<AudioFeedbackRecorder onRecording={onRecording} onRecordingChange={onRecordingChange} />);
  fireEvent.click(screen.getByRole('button', { name: 'Record optional audio feedback' }));
  await screen.findByText('Recording…');
  expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
  fireEvent.click(screen.getByRole('button', { name: 'Stop audio feedback recording' }));
  expect(onRecording).toHaveBeenCalledOnce();
  expect(onRecording.mock.calls[0]![0]).toMatchObject({
    name: 'audio-recording.webm',
    type: 'audio/webm',
  });
  expect(onRecordingChange.mock.calls.map(([value]) => value)).toEqual([true, false]);
  expect(stop).toHaveBeenCalledOnce();
}, 30000);

test('reports unsupported and denied microphone access', async () => {
  vi.stubGlobal('MediaRecorder', undefined);
  const view = render(<AudioFeedbackRecorder onRecording={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  expect(screen.getByRole('alert').textContent).toContain('not supported');
  view.unmount();
  const { getUserMedia } = microphone();
  getUserMedia.mockRejectedValueOnce(new Error('denied'));
  render(<AudioFeedbackRecorder onRecording={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  await waitFor(() =>
    expect(screen.getByRole('alert').textContent).toContain('Allow microphone access'),
  );
}, 30000);

test('releases a stream granted after unmount and handles recorder errors', async () => {
  const { stop, getUserMedia } = microphone();
  let grant!: (value: any) => void;
  getUserMedia.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        grant = resolve;
      }),
  );
  const view = render(<AudioFeedbackRecorder onRecording={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  view.unmount();
  grant({ getTracks: () => [{ stop }] });
  await waitFor(() => expect(stop).toHaveBeenCalledOnce());
  render(<AudioFeedbackRecorder onRecording={vi.fn()} />);
  fireEvent.click(screen.getByRole('button'));
  await screen.findByText('Recording…');
  act(() => {
    TestRecorder.instance.dispatchEvent(new Event('error'));
  });
  expect(screen.getByRole('alert').textContent).toContain('could not be completed');
  expect(stop).toHaveBeenCalledTimes(2);
}, 30000);

test('homework recordings can be reviewed, discarded and attached explicitly', async () => {
  const { stop } = microphone();
  const create = vi.fn(() => 'blob:recording');
  const revoke = vi.fn();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: create,
      revokeObjectURL: revoke,
    }),
  );
  const onRecording = vi.fn();
  render(
    <AudioFeedbackRecorder onRecording={onRecording} reviewBeforeUpload startText="Record audio" />,
  );
  fireEvent.click(screen.getByRole('button', { name: 'Record optional audio feedback' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  expect(screen.getByLabelText('Preview recording')).toBeTruthy();
  expect(onRecording).not.toHaveBeenCalled();
  fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
  expect(revoke).toHaveBeenCalledWith('blob:recording');
  fireEvent.click(screen.getByRole('button', { name: 'Record optional audio feedback' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  fireEvent.click(screen.getByRole('button', { name: 'Attach recording' }));
  expect(onRecording).toHaveBeenCalledOnce();
  expect(onRecording.mock.calls[0]![0]).toMatchObject({ type: 'audio/webm' });
  expect(stop).toHaveBeenCalledTimes(2);
}, 30000);

test('failed re-recording keeps the previous audio available', async () => {
  const { getUserMedia } = microphone();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:recording'),
      revokeObjectURL: vi.fn(),
    }),
  );
  render(<AudioFeedbackRecorder onRecording={vi.fn()} reviewBeforeUpload />);
  fireEvent.click(screen.getByRole('button', { name: 'Record optional audio feedback' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  getUserMedia.mockRejectedValueOnce(new Error('denied'));
  fireEvent.click(screen.getByRole('button', { name: 'Record again' }));
  await screen.findByRole('alert');
  expect(screen.getByLabelText('Preview recording')).toBeTruthy();
}, 30000);

test('keeps the recording available when attaching fails', async () => {
  microphone();
  vi.stubGlobal(
    'URL',
    Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => 'blob:recording'),
      revokeObjectURL: vi.fn(),
    }),
  );
  const onRecording = vi.fn(async () => false);
  render(<AudioFeedbackRecorder onRecording={onRecording} reviewBeforeUpload />);
  fireEvent.click(screen.getByRole('button', { name: 'Record optional audio feedback' }));
  await screen.findByRole('button', { name: 'Stop recording' });
  fireEvent.click(screen.getByRole('button', { name: 'Stop recording' }));
  fireEvent.click(screen.getByRole('button', { name: 'Attach recording' }));
  await waitFor(() =>
    expect(
      (screen.getByRole('button', { name: 'Attach recording' }) as HTMLButtonElement).disabled,
    ).toBe(false),
  );
  expect(screen.getByLabelText('Preview recording')).toBeTruthy();
}, 30000);
