import React, { useMemo, useState } from 'react';
import { useQuery } from '../../hooks/useConvex.js';
import { api } from '../../api.js';
import { LoadingSkeleton, QIcon } from '../shared/index.js';
import { formatPayload, needsPersonLabel, signalState } from './signalsView.js';

const DAY_OPTIONS = [7, 30, 90];
const ROW_LIMIT = 200;
const COLUMN_COUNT = 7;

function formatReceived(value) {
  if (!Number.isFinite(value)) return 'unknown';
  return new Intl.DateTimeFormat(undefined, {
    month: 'short',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(new Date(value));
}

/** The full row, fetched only when the reader opens it. */
function SignalDetail({ row, onOpenThread }) {
  const { data, loading, error } = useQuery(api.signals.get, { namespaceId: row.namespaceId, id: row._id });

  return React.createElement('div', { className: 'signals-detail' },
    React.createElement('div', { className: 'signals-detail__block' },
      React.createElement('div', { className: 'introspection-section-label' }, 'Triage note'),
      React.createElement('p', { className: 'signals-detail__note' },
        row.note || 'No note. Triage has not looked at this signal.'
      )
    ),
    row.claimedBy && React.createElement('div', { className: 'signals-detail__block' },
      React.createElement('button', {
        type: 'button',
        className: 'q-btn q-btn--sm q-btn--runic',
        onClick: () => onOpenThread(row.claimedBy),
      }, 'OPEN THREAD')
    ),
    React.createElement('div', { className: 'signals-detail__block' },
      React.createElement('div', { className: 'introspection-section-label' }, 'Payload as sent (written by an outsider)'),
      loading && React.createElement(LoadingSkeleton, { variant: 'text', count: 3 }),
      error && React.createElement('p', { className: 'signals-detail__note' }, `Could not load the payload: ${error}`),
      !loading && !error && React.createElement('pre', { className: 'signals-detail__payload' },
        data ? formatPayload(data.payload) : 'This signal is no longer in the log.'
      )
    )
  );
}

function SignalRow({ row, namespaceName, open, onToggle, onOpenThread }) {
  const state = signalState(row);
  const detailId = `signal-detail-${row._id}`;

  return React.createElement(React.Fragment, null,
    React.createElement('tr', { className: `signals-row ${open ? 'signals-row--open' : ''}` },
      React.createElement('td', { className: 'signals-cell--nowrap' }, formatReceived(row.createdAt)),
      React.createElement('td', { className: 'signals-cell--nowrap' }, namespaceName),
      React.createElement('td', { className: 'signals-cell--nowrap' }, row.source),
      React.createElement('td', { className: 'signals-cell--headline' },
        React.createElement('button', {
          type: 'button',
          className: 'signals-row__toggle',
          'aria-expanded': open,
          'aria-controls': detailId,
          onClick: onToggle,
        },
          React.createElement(QIcon, { name: open ? 'chevronDown' : 'chevronRight', size: 14, color: 'currentColor' }),
          React.createElement('span', null, row.headline || '(empty)')
        )
      ),
      React.createElement('td', { className: 'signals-cell--nowrap' },
        React.createElement('span', { className: `signals-state signals-state--${state.tone}` }, state.label)
      ),
      React.createElement('td', { className: 'signals-cell--nowrap' }, needsPersonLabel(row)),
      React.createElement('td', { className: 'signals-cell--nowrap' },
        row.claimedBy
          ? React.createElement('button', {
              type: 'button',
              className: 'signals-thread-link',
              onClick: () => onOpenThread(row.claimedBy),
              title: `Open thread ${row.claimedBy}`,
            }, 'Open')
          : '—'
      )
    ),
    open && React.createElement('tr', { className: 'signals-row-detail', id: detailId },
      React.createElement('td', { colSpan: COLUMN_COUNT },
        React.createElement(SignalDetail, { row, onOpenThread })
      )
    )
  );
}

export function SignalsDashboard({ namespaces, responsive, onBack, onOpenThread }) {
  const namespaceOptions = useMemo(() => Array.isArray(namespaces) ? namespaces : [], [namespaces]);
  const [namespaceFilter, setNamespaceFilter] = useState('');
  const [days, setDays] = useState(30);
  const [openRowId, setOpenRowId] = useState(null);

  const namespaceNames = useMemo(
    () => Object.fromEntries(namespaceOptions.map((ns) => [ns._id, ns.name])),
    [namespaceOptions]
  );
  const armed = namespaceOptions.filter((ns) => ns.signalTriageEnabled === true);
  const filterArmed = namespaceFilter
    ? namespaceOptions.find((ns) => ns._id === namespaceFilter)?.signalTriageEnabled === true
    : null;

  const args = useMemo(() => ({
    limit: ROW_LIMIT,
    days,
    ...(namespaceFilter ? { namespaceId: namespaceFilter } : {}),
  }), [days, namespaceFilter]);
  const { data, loading, error } = useQuery(api.signals.listAll, args);
  const rows = data?.rows || [];

  return React.createElement('div', {
    className: `introspection-dashboard signals-dashboard ${responsive?.isMobile ? 'introspection-dashboard--mobile' : ''}`,
  },
    React.createElement('header', { className: 'introspection-topbar' },
      React.createElement('div', { className: 'introspection-titleblock' },
        React.createElement('div', { className: 'introspection-eyebrow' }, 'Steward Console'),
        React.createElement('h1', null, 'Signals'),
        React.createElement('p', null, 'What arrived from outside, and what was made of it.')
      ),
      React.createElement('div', { className: 'introspection-nav-actions' },
        React.createElement('button', {
          type: 'button',
          className: 'q-btn q-btn--md q-btn--runic',
          onClick: onBack,
        },
          React.createElement(QIcon, { name: 'chevronRight', size: 16, color: 'currentColor' }),
          'BACK TO THREADS'
        )
      )
    ),

    React.createElement('section', { className: 'signals-toolbar riveted-panel' },
      React.createElement('label', { className: 'introspection-control' },
        'Namespace',
        React.createElement('select', {
          className: 'introspection-select',
          value: namespaceFilter,
          onChange: (e) => { setNamespaceFilter(e.target.value); setOpenRowId(null); },
        },
          React.createElement('option', { value: '' }, 'All namespaces'),
          namespaceOptions.map((ns) =>
            React.createElement('option', { key: ns._id, value: ns._id }, ns.name)
          )
        )
      ),
      React.createElement('label', { className: 'introspection-control' },
        'Window',
        React.createElement('select', {
          className: 'introspection-select',
          value: String(days),
          onChange: (e) => setDays(Number(e.target.value)),
        },
          DAY_OPTIONS.map((d) =>
            React.createElement('option', { key: d, value: String(d) }, `Last ${d} days`)
          )
        )
      ),
      React.createElement('div', { className: 'signals-brake' },
        React.createElement('div', { className: 'introspection-section-label' }, 'Triage'),
        React.createElement('p', null,
          filterArmed === null
            ? (armed.length > 0
                ? `On for ${armed.map((ns) => ns.name).join(', ')}. Off everywhere else: signals are logged and skipped.`
                : 'Off for every namespace: signals are logged and skipped.')
            : (filterArmed
                ? 'On for this namespace.'
                : 'Off for this namespace: signals are logged and skipped.'),
          ' Switch it per namespace in namespace settings.'
        )
      )
    ),

    error && React.createElement('div', { className: 'introspection-error riveted-panel glow--lava' },
      React.createElement(QIcon, { name: 'warning', size: 20, color: 'var(--q-lava1)' }),
      React.createElement('span', null, `The signals log could not be read: ${error}`)
    ),

    loading && !data && !error && React.createElement(LoadingSkeleton, { variant: 'card', count: 2 }),

    data && rows.length === 0 && React.createElement('div', { className: 'introspection-empty introspection-empty--large riveted-panel' },
      `No signals in the last ${days} days.`
    ),

    rows.length > 0 && React.createElement('div', { className: 'signals-table-wrap riveted-panel' },
      React.createElement('table', { className: 'signals-table' },
        React.createElement('thead', null,
          React.createElement('tr', null,
            ['Received', 'Namespace', 'Source', 'Signal', 'State', 'Needs a person', 'Thread'].map((h) =>
              React.createElement('th', { key: h, scope: 'col' }, h)
            )
          )
        ),
        React.createElement('tbody', null,
          rows.map((row) =>
            React.createElement(SignalRow, {
              key: row._id,
              row,
              namespaceName: namespaceNames[row.namespaceId] || 'unknown',
              open: openRowId === row._id,
              onToggle: () => setOpenRowId(openRowId === row._id ? null : row._id),
              onOpenThread,
            })
          )
        )
      ),
      data?.cutShort && React.createElement('p', { className: 'introspection-panel-note signals-table__more' },
        `Showing the newest ${rows.length}. Pick a namespace or a shorter window to see further back.`
      )
    )
  );
}
