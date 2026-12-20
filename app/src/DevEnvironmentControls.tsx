import { useCallback, useEffect, useRef, useState } from 'react';
import { CircleAlert, LoaderCircle, Power } from 'lucide-react';
import type { CloudSession } from './CloudAuth';

type Component = 'all' | 'worker' | 'intake';
type Operation = {
  id: string;
  status: 'running' | 'completed' | 'failed' | 'unknown';
  message: string;
};
type Status = {
  worker: { state: string };
  intake: { state: string; waf: boolean; switchInstalled: boolean };
  operation: Operation | null;
};
const endpoint = import.meta.env.VITE_DEV_ENVIRONMENT_API_URL?.trim().replace(/\/+$/, '') || '';
const names: Record<Component, string> = {
  all: 'all Dev testing resources',
  worker: 'the Dev WhatsApp worker',
  intake: 'Dev Śruti intake and its WAF',
};

export default function DevEnvironmentControls({
  cloud,
  onWorkerState,
}: {
  cloud: CloudSession;
  onWorkerState: (state: string) => void;
}) {
  const [status, setStatus] = useState<Status | null>(null);
  const [error, setError] = useState('');
  const [pending, setPending] = useState<{ component: Component; enabled: boolean } | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const confirmRef = useRef<HTMLButtonElement>(null);
  const triggerRef = useRef<HTMLButtonElement | null>(null);
  const running = submitting || status?.operation?.status === 'running';

  const refresh = useCallback(async () => {
    if (!endpoint) return;
    try {
      const response = await (cloud.fetcher || fetch)(endpoint + '/api/ops/dev-environment', {
        headers: { Authorization: 'Bearer ' + (await cloud.getAccessToken()) },
        cache: 'no-store',
      });
      const body = (await response.json()) as Status & { error?: string };
      if (!response.ok) throw new Error(body.error || 'Could not check Dev resources.');
      if (!body.worker || !body.intake) throw new Error('Dev resource status is unavailable.');
      setStatus(body);
      onWorkerState(body.worker.state);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not check Dev resources.');
    }
  }, [cloud, onWorkerState]);

  useEffect(() => {
    if (!endpoint) return;
    void refresh();
    const timer = window.setInterval(() => void refresh(), running ? 5000 : 30000);
    return () => window.clearInterval(timer);
  }, [refresh, running]);

  useEffect(() => {
    if (pending) cancelRef.current?.focus();
  }, [pending]);

  const close = () => {
    setPending(null);
    window.setTimeout(() => triggerRef.current?.focus(), 0);
  };
  const open = (component: Component, enabled: boolean, target: HTMLButtonElement) => {
    triggerRef.current = target;
    setPending({ component, enabled });
  };
  const apply = async () => {
    if (!pending || running) return;
    const request = pending;
    close();
    setSubmitting(true);
    setError('');
    try {
      const response = await (cloud.fetcher || fetch)(endpoint + '/api/ops/dev-environment', {
        method: 'POST',
        headers: {
          Authorization: 'Bearer ' + (await cloud.getAccessToken()),
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(request),
      });
      const body = (await response.json()) as { id?: string; error?: string };
      if (!response.ok || !body.id)
        throw new Error(body.error || 'Could not start the Dev operation.');
      setStatus((previous) =>
        previous
          ? {
              ...previous,
              operation: { id: body.id!, status: 'running', message: 'Starting Dev operation…' },
            }
          : previous,
      );
      await refresh();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : 'Could not start the Dev operation.');
    } finally {
      setSubmitting(false);
    }
  };

  const workerOn = status?.worker.state === 'running';
  const intakeOn = status?.intake.state === 'enabled' && status.intake.waf;
  const workerKnown = ['running', 'stopped'].includes(status?.worker.state || '');
  const intakeKnown = Boolean(
    status?.intake.switchInstalled && ['enabled', 'disabled'].includes(status.intake.state),
  );
  const allOn = Boolean(workerOn && intakeOn);
  const allOff =
    status?.worker.state === 'stopped' && status.intake.state === 'disabled' && !status.intake.waf;
  const badge = !status ? 'Checking' : allOn ? 'Running' : allOff ? 'Paused' : 'Partly running';
  const switchRow = (
    component: Component,
    title: string,
    description: string,
    checked: boolean,
    available: boolean,
  ) => (
    <div className="dev-environment__row">
      <div>
        <strong>{title}</strong>
        <p>{description}</p>
      </div>
      <button
        type="button"
        className="dev-environment__switch"
        role="switch"
        aria-label={title}
        aria-checked={checked}
        disabled={!available || Boolean(running) || !endpoint || Boolean(error)}
        onClick={(event) => open(component, !checked, event.currentTarget)}
      >
        <span />
      </button>
    </div>
  );

  return (
    <section className="dev-environment" aria-label="Dev environment controls">
      <div className="dev-environment__heading">
        <h2>
          <Power size={20} aria-hidden="true" /> Dev environment
        </h2>
        <span className={'dev-environment__badge' + (allOn ? ' is-on' : '')} role="status">
          {badge}
        </span>
      </div>
      <p>Start testing resources when needed. Production stays running.</p>
      {switchRow(
        'all',
        'All Dev testing resources',
        'Controls the WhatsApp worker and Śruti intake with its WAF.',
        allOn,
        workerKnown && intakeKnown,
      )}
      {switchRow(
        'worker',
        'SwaraMitra WhatsApp worker',
        status
          ? 'EC2 ' + status.worker.state + ' · linked session retained'
          : 'Checking EC2 status…',
        workerOn,
        workerKnown,
      )}
      {switchRow(
        'intake',
        'Śruti public intake and WAF',
        status
          ? status.intake.state === 'unavailable'
            ? 'Status unavailable'
            : 'Intake ' +
              status.intake.state +
              ' · WAF ' +
              (status.intake.waf ? 'associated' : 'removed')
          : 'Checking intake status…',
        Boolean(intakeOn),
        intakeKnown,
      )}
      {!endpoint && (
        <p className="dev-environment__error" role="alert">
          Dev controls are not configured for this portal.
        </p>
      )}
      {status && !status.intake.switchInstalled && (
        <p className="dev-environment__error">
          The Dev intake switch is unavailable. Check the Dev stack configuration.
        </p>
      )}
      {error && (
        <p className="dev-environment__error" role="alert">
          <CircleAlert size={16} /> {error}
        </p>
      )}
      {status?.operation && status.operation.status !== 'completed' && (
        <p
          className={
            status.operation.status === 'failed'
              ? 'dev-environment__error'
              : 'dev-environment__progress'
          }
          role="status"
        >
          {status.operation.status === 'running' && (
            <LoaderCircle size={16} className="is-spinning" />
          )}
          {status.operation.status === 'unknown'
            ? 'Operation status is unknown. Check AWS before retrying.'
            : status.operation.message}
        </p>
      )}
      <p className="dev-environment__note">
        Dev storage and other provisioned services may still incur charges. Changes can take several
        minutes.
      </p>
      {pending && (
        <div
          className="dev-environment__overlay"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) close();
          }}
        >
          <div
            className="dev-environment__dialog"
            role="dialog"
            aria-modal="true"
            aria-labelledby="dev-confirm-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') close();
              if (
                event.key === 'Tab' &&
                event.shiftKey &&
                document.activeElement === cancelRef.current
              ) {
                event.preventDefault();
                confirmRef.current?.focus();
              } else if (
                event.key === 'Tab' &&
                !event.shiftKey &&
                document.activeElement === confirmRef.current
              ) {
                event.preventDefault();
                cancelRef.current?.focus();
              }
            }}
          >
            <h2 id="dev-confirm-title">
              {pending.enabled ? 'Start ' : 'Pause '}
              {names[pending.component]}?
            </h2>
            <p>
              {pending.enabled
                ? 'AWS resources may take a few minutes to start.'
                : 'Dev testing for this resource will be unavailable until it is started again.'}{' '}
              Production will remain unchanged.
            </p>
            <div className="dev-environment__actions">
              <button type="button" ref={cancelRef} onClick={close}>
                Cancel
              </button>
              <button
                type="button"
                ref={confirmRef}
                className="is-primary"
                onClick={() => void apply()}
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
