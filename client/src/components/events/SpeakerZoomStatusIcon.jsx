import React from 'react';
import { Video, VideoOff } from 'lucide-react';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

const STATUS_META = {
  registered: {
    registered: true,
    label: 'Registered as Zoom panelist',
    className: 'text-emerald-600',
  },
  uncertain: {
    registered: true,
    label: 'Registered in Zoom — ownership needs review',
    className: 'text-amber-600',
  },
  not_registered: {
    registered: false,
    label: 'Not yet registered on Zoom webinar',
    className: 'text-amber-600',
  },
  missing_email: {
    registered: false,
    label: 'Not registered in Zoom — missing email address',
    className: 'text-red-600',
  },
  invalid_email: {
    registered: false,
    label: 'Not registered in Zoom — invalid email address',
    className: 'text-red-600',
  },
  missing_name: {
    registered: false,
    label: 'Not registered in Zoom — missing speaker name',
    className: 'text-red-600',
  },
  missing_speaker: {
    registered: false,
    label: 'Not registered in Zoom — speaker record no longer exists',
    className: 'text-red-600',
  },
};

export function resolveSpeakerZoomStatus({
  speakerId,
  speaker = null,
  statusBySpeakerId = null,
  unsaved = false,
} = {}) {
  const id = String(speakerId ?? speaker?.id ?? '');
  const serverEntry = id && statusBySpeakerId ? statusBySpeakerId[id] : null;

  if (serverEntry && STATUS_META[serverEntry.status]) {
    const meta = STATUS_META[serverEntry.status];
    return {
      status: serverEntry.status,
      registered: Boolean(serverEntry.registered),
      label: meta.label,
      className: meta.className,
    };
  }

  if (!speaker) {
    return { status: 'missing_speaker', ...STATUS_META.missing_speaker };
  }

  const rawEmail = String(speaker.email || '').trim();
  const rawName = String(speaker.full_name ?? speaker.name ?? '').trim();
  if (!rawEmail) {
    return { status: 'missing_email', ...STATUS_META.missing_email };
  }
  if (!EMAIL_RE.test(rawEmail)) {
    return { status: 'invalid_email', ...STATUS_META.invalid_email };
  }
  if (!rawName) {
    return { status: 'missing_name', ...STATUS_META.missing_name };
  }

  return {
    status: 'not_registered',
    registered: false,
    label: unsaved
      ? 'Not yet registered on Zoom webinar (save to synchronise)'
      : STATUS_META.not_registered.label,
    className: STATUS_META.not_registered.className,
  };
}

export default function SpeakerZoomStatusIcon({
  speakerId,
  speaker = null,
  statusBySpeakerId = null,
  unsaved = false,
  className = '',
}) {
  const id = String(speakerId ?? speaker?.id ?? '');
  const resolved = resolveSpeakerZoomStatus({ speakerId: id, speaker, statusBySpeakerId, unsaved });
  const Icon = resolved.registered ? Video : VideoOff;

  return (
    <span
      role="img"
      aria-label={resolved.label}
      title={resolved.label}
      data-testid={id ? `speaker-zoom-status-${id}` : 'speaker-zoom-status'}
      data-zoom-status={resolved.status}
      className={`inline-flex items-center shrink-0 ${resolved.className} ${className}`.trim()}
    >
      <Icon className="w-3.5 h-3.5" aria-hidden="true" />
    </span>
  );
}
