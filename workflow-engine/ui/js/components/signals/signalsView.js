// Pure read-side decisions for the signals log table. No DOM, no React.

/**
 * What became of a signal, as one state. A row carries several facts at once
 * (triage state, triage's answer, a claim, a close); the latest step in its
 * life is the one the user reads first.
 */
export function signalState(row) {
  if (!row) return { key: 'logged', label: 'Logged', tone: 'bone' };
  if (row.closedAt !== undefined && row.closedAt !== null) return { key: 'closed', label: 'Closed', tone: 'bone' };
  if (row.claimedBy) return { key: 'claimed', label: 'In thread', tone: 'copper' };
  if (row.escalation === 'waiting') return { key: 'waiting', label: 'Waiting for thread', tone: 'torch' };
  if (row.triage === 'skipped') return { key: 'skipped', label: 'Skipped (triage off)', tone: 'bone' };
  if (row.triage === 'failed') return { key: 'failed', label: 'Triage failed', tone: 'lava' };
  if (row.triage === 'pending' || row.triage === 'batched') return { key: 'pending', label: 'Awaiting triage', tone: 'teleport' };
  if (row.triage === 'noted') {
    return row.needsPerson === true
      ? { key: 'needs-person', label: 'Needs a person', tone: 'torch' }
      : { key: 'noted', label: 'Noted', tone: 'slime' };
  }
  // Rows from before triage existed carry no triage state at all.
  return { key: 'logged', label: 'Logged', tone: 'bone' };
}

/** Triage's answer to "does this need a person?"; a dash when it never answered. */
export function needsPersonLabel(row) {
  if (row?.needsPerson === true) return 'Yes';
  if (row?.needsPerson === false) return 'No';
  return '—';
}

/** A payload as the reader sees it: JSON pretty-printed, anything else as sent. */
export function formatPayload(payload) {
  if (typeof payload !== 'string') return '';
  try {
    return JSON.stringify(JSON.parse(payload), null, 2);
  } catch {
    return payload;
  }
}
