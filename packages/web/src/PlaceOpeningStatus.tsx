import type {formatOpeningStatus} from './opening-status.ts';

export function PlaceOpeningStatus({
  status,
}: {
  status: ReturnType<typeof formatOpeningStatus>;
}) {
  if (!status) {
    return null;
  }

  return (
    <span className="place-status" data-status={status.kind}>
      <span className="place-status-label">{status.label}</span>
      {status.detail && ` · ${status.detail}`}
    </span>
  );
}
