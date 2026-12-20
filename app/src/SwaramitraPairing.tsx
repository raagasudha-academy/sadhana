import { useEffect, useState } from 'react';
import {
  CheckCircle2,
  CircleAlert,
  LoaderCircle,
  RefreshCw,
  RotateCw,
  Smartphone,
  Wifi,
} from 'lucide-react';
import type { CloudSession } from './CloudAuth';
import DevEnvironmentControls from './DevEnvironmentControls';
import './swaramitraPairing.css';

type PairingStatus = {
  status:
    'starting' | 'waiting-for-scan' | 'verifying' | 'ready' | 'disconnected' | 'stopped' | 'error';
  updatedAt: string | null;
  qrDataUrl: string | null;
  qrExpiresAt?: string | null;
};

type WorkerRestart = {
  commandId: string;
  status: string;
  statusDetails?: string | null;
};
const apiUrl = import.meta.env.VITE_SWARAMITRA_PAIRING_API_URL?.trim().replace(/\/+$/, '') || '';
const stage = import.meta.env.VITE_SWARAMITRA_PAIRING_STAGE || 'dev';

const labels: Record<PairingStatus['status'], string> = {
  starting: 'Starting the WhatsApp worker',
  'waiting-for-scan': 'Waiting for you to scan',
  verifying: 'Checking the linked number',
  ready: 'Paired and ready',
  disconnected: 'WhatsApp disconnected',
  stopped: 'Worker is offline',
  error: 'Pairing needs attention',
};

export default function SwaramitraPairing({ cloud }: { cloud: CloudSession }) {
  const [devWorkerState, setDevWorkerState] = useState('unknown');
  const [pairing, setPairing] = useState<PairingStatus | null>(null);
  const [error, setError] = useState('');
  const [checking, setChecking] = useState(false);
  const [workerRestart, setWorkerRestart] = useState<WorkerRestart | null>(null);
  const [restartError, setRestartError] = useState('');
  const restarting = Boolean(
    workerRestart &&
    ['Pending', 'InProgress', 'Delayed', 'Cancelling'].includes(workerRestart.status),
  );

  useEffect(() => {
    if (!apiUrl || (stage === 'dev' && devWorkerState === 'stopped')) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      setChecking(true);
      try {
        const response = await (cloud.fetcher || fetch)(`${apiUrl}/api/ops/whatsapp/pairing`, {
          headers: { Authorization: `Bearer ${await cloud.getAccessToken()}` },
          cache: 'no-store',
        });
        const body = (await response.json()) as PairingStatus | { error?: string };
        if (!response.ok)
          throw new Error('error' in body ? body.error : 'Could not load pairing status.');
        if (active) {
          setPairing(body as PairingStatus);
          setError('');
        }
      } catch (cause) {
        if (active)
          setError(cause instanceof Error ? cause.message : 'Could not load pairing status.');
      } finally {
        pending = false;
        if (active) setChecking(false);
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 5_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [cloud, devWorkerState]);

  useEffect(() => {
    if (!apiUrl || !workerRestart?.commandId || !restarting) return;
    let active = true;
    let pending = false;
    const refresh = async () => {
      if (pending) return;
      pending = true;
      try {
        const query = new URLSearchParams({ commandId: workerRestart.commandId });
        const response = await (cloud.fetcher || fetch)(
          `${apiUrl}/api/ops/whatsapp/worker/restart?${query.toString()}`,
          {
            headers: { Authorization: `Bearer ${await cloud.getAccessToken()}` },
            cache: 'no-store',
          },
        );
        const body = (await response.json()) as WorkerRestart | { error?: string };
        if (!response.ok)
          throw new Error('error' in body ? body.error : 'Could not check restart status.');
        if (active) {
          setWorkerRestart(body as WorkerRestart);
          setRestartError('');
        }
      } catch (cause) {
        if (active)
          setRestartError(
            cause instanceof Error ? cause.message : 'Could not check restart status.',
          );
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = window.setInterval(() => void refresh(), 2_000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [cloud, restarting, workerRestart?.commandId]);

  const restartWorker = async () => {
    if (
      !apiUrl ||
      restarting ||
      !window.confirm(
        `Restart the ${stage.toUpperCase()} WhatsApp worker? This restarts the worker service, not the EC2 server.`,
      )
    )
      return;
    setRestartError('');
    setWorkerRestart(null);
    try {
      const response = await (cloud.fetcher || fetch)(`${apiUrl}/api/ops/whatsapp/worker/restart`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${await cloud.getAccessToken()}` },
      });
      const body = (await response.json()) as WorkerRestart | { error?: string };
      if (!response.ok)
        throw new Error('error' in body ? body.error : 'Could not restart the WhatsApp worker.');
      setWorkerRestart(body as WorkerRestart);
    } catch (cause) {
      setRestartError(
        cause instanceof Error ? cause.message : 'Could not restart the WhatsApp worker.',
      );
    }
  };
  const workerStopped = stage === 'dev' && devWorkerState === 'stopped';
  const ready = !workerStopped && pairing?.status === 'ready';
  const showQr =
    !workerStopped && pairing?.status === 'waiting-for-scan' && Boolean(pairing.qrDataUrl);

  return (
    <main className="swaramitra-pairing">
      <header className="swaramitra-pairing__header">
        <div>
          <p className="swaramitra-pairing__eyebrow">SWARAMITRA · {stage.toUpperCase()}</p>
          <h1>WhatsApp connection</h1>
          <p>
            Link the SwaraMitra WhatsApp number to the server. This page refreshes its status
            automatically.
          </p>
        </div>
        <span className={`swaramitra-pairing__badge${ready ? ' is-ready' : ''}`} role="status">
          {ready ? <CheckCircle2 size={18} /> : <Wifi size={18} />}
          {workerStopped ? 'Worker is offline' : labels[pairing?.status || 'starting']}
        </span>
      </header>

      {stage === 'dev' && (
        <DevEnvironmentControls cloud={cloud} onWorkerState={setDevWorkerState} />
      )}
      <section className="swaramitra-pairing__worker-control" aria-label="WhatsApp worker controls">
        <div>
          <strong>WhatsApp worker</strong>
          <p>
            Restart the WhatsApp service if it stops responding. This does not reboot the server.
          </p>
          {workerRestart && (
            <p className="swaramitra-pairing__restart-status" role="status">
              {restarting
                ? 'Restart requested. Waiting for the worker…'
                : workerRestart.status === 'Success'
                  ? 'Worker restart completed.'
                  : `Restart ${workerRestart.status.toLowerCase()}.${workerRestart.statusDetails ? ` ${workerRestart.statusDetails}` : ''}`}
            </p>
          )}
          {restartError && (
            <p className="swaramitra-pairing__restart-error" role="alert">
              {restartError}
            </p>
          )}
        </div>
        <button
          className="swaramitra-pairing__restart-button"
          type="button"
          onClick={() => void restartWorker()}
          disabled={!apiUrl || restarting || workerStopped}
        >
          {restarting ? <LoaderCircle className="is-spinning" size={17} /> : <RotateCw size={17} />}
          {restarting ? 'Restarting…' : 'Restart worker'}
        </button>
      </section>
      {!apiUrl ? (
        <section className="swaramitra-pairing__notice" role="alert">
          <CircleAlert size={20} />
          <div>
            <strong>Pairing page needs its API address.</strong>
            <p>
              Set VITE_SWARAMITRA_PAIRING_API_URL for this Sadhana environment, then rebuild the
              portal.
            </p>
          </div>
        </section>
      ) : workerStopped ? (
        <section className="swaramitra-pairing__waiting" role="status">
          <Wifi size={26} />
          <h2>Worker is offline</h2>
          <p>Start the Dev WhatsApp worker to check its pairing status.</p>
        </section>
      ) : error ? (
        <section className="swaramitra-pairing__notice" role="alert">
          <CircleAlert size={20} />
          <div>
            <strong>Could not check the connection.</strong>
            <p>{error}</p>
          </div>
        </section>
      ) : ready ? (
        <section className="swaramitra-pairing__ready">
          <CheckCircle2 size={44} />
          <h2>Phone linked successfully</h2>
          <p>
            The configured WhatsApp number is verified and SwaraMitra is ready to receive messages.
          </p>
        </section>
      ) : showQr ? (
        <section className="swaramitra-pairing__card">
          <div className="swaramitra-pairing__qr">
            <img src={pairing?.qrDataUrl || ''} alt="WhatsApp device-linking QR code" />
          </div>
          <div className="swaramitra-pairing__instructions">
            <h2>Scan with the SwaraMitra phone</h2>
            <ol>
              <li>Open WhatsApp on the phone that owns the SwaraMitra number.</li>
              <li>
                Tap <strong>Settings</strong> (or the menu) → <strong>Linked devices</strong>.
              </li>
              <li>
                Tap <strong>Link a device</strong> and scan this QR code.
              </li>
            </ol>
            <p className="swaramitra-pairing__hint">
              <Smartphone size={17} /> Keep this page open. QR codes refresh automatically; a green
              check appears when the expected number is verified.
            </p>
          </div>
        </section>
      ) : (
        <section className="swaramitra-pairing__waiting" role="status">
          {checking ? <LoaderCircle className="is-spinning" size={30} /> : <RefreshCw size={26} />}
          <h2>{workerStopped ? 'Worker is offline' : labels[pairing?.status || 'starting']}</h2>
          <p>
            {pairing?.status === 'verifying'
              ? 'The worker is confirming the linked account.'
              : 'The server is preparing a fresh pairing code. This page checks again every few seconds.'}
          </p>
        </section>
      )}
    </main>
  );
}
