// ChatPanel - Main container for chat feature
// WP-8: Transformed to Q palette brandkit styling
import React, { useState, useCallback, useEffect, useRef, useMemo } from 'react';
import { useConvex, useQuery, useMutation } from '../../hooks/useConvex.js';
import { api } from '../../api.js';
import { ChatSidebar } from './ChatSidebar.js';
import { ChatView } from './ChatView.js';
import { ThreadIconWithAssignment } from './ThreadItem.js';
import { ModeToggle } from './ModeToggle.js';
import { QIcon, useConfirm } from '../shared/index.js';
import { NamespaceSettings } from '../namespace/index.js';
import {
  DEFAULT_ATTACHMENT_MIME,
  isOversize,
  parseDraftAttachments,
  serializeDraftAttachments,
} from './attachmentUtils.js';

// localStorage keys for collapse states
const THREADS_PANE_COLLAPSED_KEY = 'workflow-engine:threads-pane-collapsed';
const ASSIGNMENT_PANE_COLLAPSED_KEY = 'workflow-engine:assignment-pane-collapsed';
const DRAFT_TEXT_KEY_PREFIX = 'workflow-engine:draft:';
const DRAFT_ATTACHMENTS_KEY_PREFIX = 'workflow-engine:draft-attachments:';

function draftTextKey(threadId) {
  return `${DRAFT_TEXT_KEY_PREFIX}${threadId}`;
}

function draftAttachmentsKey(threadId) {
  return `${DRAFT_ATTACHMENTS_KEY_PREFIX}${threadId}`;
}

function emptyDraft() {
  return { text: '', attachments: [] };
}

function normalizeDraft(value) {
  if (!value) return emptyDraft();
  if (typeof value === 'string') return { text: value, attachments: [] };
  return {
    text: typeof value.text === 'string' ? value.text : '',
    attachments: Array.isArray(value.attachments) ? value.attachments : [],
  };
}

function persistDraftAttachments(threadId, attachments) {
  try {
    const ready = (attachments || []).filter((attachment) =>
      attachment?.status === 'ready' && attachment.storageId
    );
    if (ready.length > 0) {
      localStorage.setItem(draftAttachmentsKey(threadId), serializeDraftAttachments(ready));
    } else {
      localStorage.removeItem(draftAttachmentsKey(threadId));
    }
  } catch {
    // Ignore localStorage errors.
  }
}

function toMessageAttachments(attachments) {
  return (attachments || [])
    .filter((attachment) => attachment.status === 'ready' && attachment.storageId)
    .map((attachment) => ({
      filename: attachment.filename,
      storageId: attachment.storageId,
      size: attachment.size,
      mime: attachment.mime || DEFAULT_ATTACHMENT_MIME,
    }));
}

function createPendingAttachmentId() {
  if (globalThis.crypto?.randomUUID) {
    return globalThis.crypto.randomUUID();
  }
  return `upload:${Date.now()}:${Math.random().toString(36).slice(2)}`;
}

function displayFileName(file) {
  return file?.name || `attachment-${Date.now()}`;
}

function shortUploadError(err) {
  if (err?.name === 'AbortError') return 'upload cancelled';
  if (err?.message) return err.message.length > 120 ? `${err.message.slice(0, 117)}...` : err.message;
  return 'upload failed';
}

/**
 * Get initial collapsed state from localStorage
 */
function getInitialCollapsedState() {
  try {
    const stored = localStorage.getItem(THREADS_PANE_COLLAPSED_KEY);
    return stored === 'true';
  } catch {
    return false;
  }
}

/**
 * Get initial assignment pane open state from localStorage
 */
function getInitialPaneOpen() {
  try {
    const stored = localStorage.getItem(ASSIGNMENT_PANE_COLLAPSED_KEY);
    return stored !== 'true';
  } catch {
    return false;
  }
}

/**
 * Chevron icon for collapse toggle
 */
function CollapseChevron({ collapsed }) {
  return React.createElement('svg', {
    className: `w-4 h-4 transition-transform duration-200 ${collapsed ? 'rotate-180' : ''}`,
    fill: 'none',
    stroke: 'currentColor',
    viewBox: '0 0 24 24',
    strokeWidth: '2'
  },
    React.createElement('path', {
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      d: 'M15 19l-7-7 7-7'
    })
  );
}

/**
 * Chat icon for collapsed state
 */
function ChatIcon() {
  return React.createElement('svg', {
    className: 'w-5 h-5',
    fill: 'none',
    stroke: 'currentColor',
    viewBox: '0 0 24 24',
    strokeWidth: '2'
  },
    React.createElement('path', {
      strokeLinecap: 'round',
      strokeLinejoin: 'round',
      d: 'M8 12h.01M12 12h.01M16 12h.01M21 12c0 4.418-4.03 8-9 8a9.863 9.863 0 01-4.255-.949L3 20l1.395-3.72C3.512 15.042 3 13.574 3 12c0-4.418 4.03-8 9-8s9 3.582 9 8z'
    })
  );
}

/**
 * Get status color from assignment status string
 */
function getStatusColor(status) {
  switch (status) {
    case 'active': return 'var(--q-teleport-bright)';
    case 'complete': return 'var(--q-slime1)';
    case 'completed': return 'var(--q-slime1)';
    case 'blocked': return 'var(--q-lava1)';
    case 'failed': return 'var(--q-lava1)';
    case 'pending': return 'var(--q-copper1)';
    default: return 'var(--q-iron1)';
  }
}

/**
 * Get alignment color from alignment status string
 */
function getAlignmentColor(alignmentStatus) {
  switch (alignmentStatus) {
    case 'aligned': return 'var(--q-slime1)';
    case 'misaligned': return 'var(--q-lava1)';
    case 'uncertain': return 'var(--q-torch)';
    default: return 'var(--q-slime1)';
  }
}

/**
 * CC3 Branding header — replaces the old aside sidebar header
 * Shows CC3 logo, title, connection status dot, and collapse chevron
 */
function CC3BrandingHeader({ onToggleCollapse }) {
  const { connected, connecting, error } = useConvex();

  // Connection status dot color
  const statusColor = error ? 'var(--q-lava1)' : connecting ? 'var(--q-torch)' : connected ? 'var(--q-slime1)' : 'var(--q-iron1)';
  const statusPulse = connected && !error && !connecting;

  return React.createElement('div', {
    className: 'flex items-center justify-between px-3 py-2',
    style: { borderBottom: '1px solid var(--q-stone3)' }
  },
    React.createElement('div', { className: 'flex items-center gap-2', style: { minWidth: 0 } },
      React.createElement('img', {
        src: 'public/cc3icon.png',
        alt: 'CC3',
        style: { width: '20px', height: '20px', borderRadius: '3px', flexShrink: 0 }
      }),
      React.createElement('h1', {
        style: {
          fontFamily: 'var(--font-display)',
          fontSize: '18px',
          color: 'var(--q-torch)',
          letterSpacing: '2px',
          textTransform: 'uppercase',
          textShadow: '0 0 30px rgba(212, 160, 48, 0.22), 0 2px 4px var(--q-void0)',
          margin: 0,
          animation: 'torchFlicker 6s infinite',
          whiteSpace: 'nowrap'
        }
      }, 'CLAUDE COMMS III')
    ),
    React.createElement('div', { className: 'flex items-center gap-2' },
      // Connection status fullbright dot
      React.createElement('span', {
        className: `fullbright-dot fullbright-dot--sm ${statusPulse ? 'fullbright-dot--pulse' : ''}`,
        style: {
          background: `radial-gradient(circle, ${statusColor}, ${statusColor}88)`,
          boxShadow: `0 0 5px ${statusColor}88, 0 0 10px ${statusColor}44`
        },
        title: error ? 'Disconnected' : connecting ? 'Connecting' : connected ? 'Connected' : 'Unknown'
      }),
      // Collapse chevron
      React.createElement('button', {
        className: 'sidebar-collapse-btn p-1 transition-colors',
        onClick: onToggleCollapse,
        title: 'Collapse sidebar',
        'aria-label': 'Collapse sidebar',
        style: { backgroundColor: 'transparent' }
      },
        React.createElement('svg', {
          className: 'w-4 h-4 transition-transform duration-200',
          fill: 'none',
          stroke: 'currentColor',
          viewBox: '0 0 24 24',
          strokeWidth: '2',
          style: { color: 'var(--q-copper2)' }
        },
          React.createElement('path', {
            strokeLinecap: 'round',
            strokeLinejoin: 'round',
            d: 'M15 19l-7-7 7-7'
          })
        )
      )
    )
  );
}

function IntrospectionSidebarButton({ onOpenIntrospection, onOpenSignals }) {
  if (!onOpenIntrospection && !onOpenSignals) return null;

  return React.createElement('div', { className: 'introspection-sidebar-nav' },
    onOpenIntrospection && React.createElement('button', {
      type: 'button',
      className: 'q-btn q-btn--sm q-btn--slime introspection-sidebar-nav__button',
      onClick: onOpenIntrospection,
      title: 'Open reflection introspection',
      'aria-label': 'Open reflection introspection'
    },
      React.createElement(QIcon, { name: 'eye', size: 16, color: 'currentColor' }),
      'REFLECTIONS'
    ),
    onOpenSignals && React.createElement('button', {
      type: 'button',
      className: 'q-btn q-btn--sm q-btn--teleport introspection-sidebar-nav__button',
      onClick: onOpenSignals,
      title: 'Open the signals log',
      'aria-label': 'Open the signals log'
    },
      React.createElement(QIcon, { name: 'horn', size: 16, color: 'currentColor' }),
      'SIGNALS'
    )
  );
}

/**
 * MobileChatHeader - Compact header for mobile chat view
 * Replaces both the AppLayout mobile-header and ChatHeader on mobile
 */
function MobileChatHeader({
  thread,
  assignment,
  namespaceName,
  onToggleThreadsPane,
  onToggleAssignmentPane,
  paneOpen,
  onUpdateMode,
  sending,
  onOpenIntrospection,
  onOpenSignals
}) {
  return React.createElement('header', {
    className: 'mobile-chat-header'
  },
    // Left group: threads drawer toggle
    React.createElement('div', {
      className: 'flex items-center gap-1 flex-shrink-0'
    },
      // Threads - open threads drawer
      React.createElement('button', {
        type: 'button',
        onClick: onToggleThreadsPane,
        className: 'mobile-header-btn',
        'aria-label': 'Open threads',
        title: 'Threads'
      },
        React.createElement(QIcon, { name: 'menu', size: 20, color: 'currentColor' })
      )
    ),

    // Center: thread title + namespace subtext (or just namespace if no thread)
    React.createElement('div', {
      className: 'flex-1 min-w-0 px-2'
    },
      React.createElement('div', {
        className: 'truncate',
        style: {
          fontFamily: 'var(--font-display)',
          fontSize: '13px',
          letterSpacing: '1.5px',
          color: 'var(--q-bone3)',
          lineHeight: '1.2'
        }
      }, thread ? (thread.title || 'New Chat') : namespaceName),
      thread && React.createElement('div', {
        className: 'truncate',
        style: {
          fontFamily: 'var(--font-console)',
          fontSize: '9px',
          color: 'var(--q-bone0)',
          letterSpacing: '1px',
          lineHeight: '1.2',
          marginTop: '2px'
        }
      }, namespaceName)
    ),

    // Right group: status runes + compact mode toggle
    React.createElement('div', {
      className: 'flex items-center gap-1 flex-shrink-0'
    },
      // Status runes (only when assignment exists)
      assignment && React.createElement('div', {
        className: 'flex items-center gap-1 mr-1'
      },
        // Alignment rune (guardian mode only)
        thread?.mode === 'guardian' && React.createElement('span', {
          title: `Alignment: ${(assignment.alignmentStatus || 'aligned').toUpperCase()}`,
          style: { display: 'flex', alignItems: 'center' }
        },
          React.createElement(QIcon, {
            name: 'armor',
            size: 14,
            color: getAlignmentColor(assignment.alignmentStatus || 'aligned')
          })
        ),
        // Assignment status rune
        React.createElement('span', {
          title: `Status: ${(assignment.status || 'idle').toUpperCase()}`,
          style: { display: 'flex', alignItems: 'center' }
        },
          React.createElement(QIcon, {
            name: 'health',
            size: 14,
            color: getStatusColor(assignment.status)
          })
        )
      ),
      // Assignment pane toggle (only when assignment exists)
      assignment && React.createElement('button', {
        type: 'button',
        onClick: onToggleAssignmentPane,
        className: 'mobile-header-btn',
        'aria-label': paneOpen ? 'Hide assignment details' : 'Show assignment details',
        'aria-expanded': paneOpen,
        title: paneOpen ? 'Hide details' : 'Show details',
        style: paneOpen ? { color: 'var(--q-copper2)' } : undefined
      },
        React.createElement(QIcon, {
          name: 'route',
          size: 16,
          color: paneOpen ? 'var(--q-copper2)' : 'currentColor'
        })
      ),
      onOpenIntrospection && React.createElement('button', {
        type: 'button',
        onClick: onOpenIntrospection,
        className: 'mobile-header-btn',
        'aria-label': 'Open reflection introspection',
        title: 'Reflection introspection'
      },
        React.createElement(QIcon, {
          name: 'eye',
          size: 16,
          color: 'currentColor'
        })
      ),
      onOpenSignals && React.createElement('button', {
        type: 'button',
        onClick: onOpenSignals,
        className: 'mobile-header-btn',
        'aria-label': 'Open the signals log',
        title: 'Signals log'
      },
        React.createElement(QIcon, {
          name: 'horn',
          size: 16,
          color: 'currentColor'
        })
      ),
      // Compact mode toggle
      React.createElement(ModeToggle, {
        mode: thread?.mode || 'jam',
        onChange: onUpdateMode,
        disabled: sending,
        hasAssignment: !!thread?.assignmentId || !!assignment,
        compact: true
      })
    )
  );
}

/**
 * ChatPanel component - Main container managing chat state
 * WP-5: Transformed from per-namespace to cross-namespace operations center.
 * No longer requires namespaceId/namespaceName props — fetches all threads via listAll.
 * @param {Object} props
 * @param {Array} props.namespaces - All namespace objects from parent (for filter + map)
 * @param {Object} props.responsive - Responsive mode info (optional, for WP-5)
 */
export function ChatPanel({ namespaces, responsive, mobileBackTrigger, onOpenIntrospection, onOpenSignals }) {
  const confirm = useConfirm();
  const [selectedThreadId, setSelectedThreadId] = useState(() => {
    try { return new URLSearchParams(window.location.search).get('thread'); } catch { return null; }
  });
  const [creating, setCreating] = useState(false);
  const [sending, setSending] = useState(false);

  // WP-3: Threads pane collapse state with localStorage persistence
  const [threadsPaneCollapsed, setThreadsPaneCollapsed] = useState(getInitialCollapsedState);

  // WP-5: Mobile drawer state for threads pane
  const [threadsMobileOpen, setThreadsMobileOpen] = useState(false);

  // Assignment pane state (lifted from ChatView for mobile header access)
  const [paneOpen, setPaneOpen] = useState(getInitialPaneOpen);

  // Mobile back button: close all panes when triggered from AppLayout
  useEffect(() => {
    if (mobileBackTrigger > 0) {
      setThreadsMobileOpen(false);
      setPaneOpen(false);
    }
  }, [mobileBackTrigger]);

  // WP-6/Phase 21: Draft state management — in-memory Map + localStorage mirrors.
  const draftsRef = useRef(new Map());
  const draftTimersRef = useRef(new Map());
  const uploadControllersRef = useRef(new Map());
  const currentDraftThreadRef = useRef(null);
  const [currentDraft, setCurrentDraft] = useState('');
  const [currentDraftAttachments, setCurrentDraftAttachments] = useState([]);

  // Load draft from localStorage on first access for a given threadId
  const getDraft = useCallback((threadId) => {
    if (!threadId) return emptyDraft();
    if (draftsRef.current.has(threadId)) {
      return normalizeDraft(draftsRef.current.get(threadId));
    }

    try {
      const text = localStorage.getItem(draftTextKey(threadId)) || '';
      const attachments = parseDraftAttachments(localStorage.getItem(draftAttachmentsKey(threadId)));
      const draft = { text, attachments };
      draftsRef.current.set(threadId, draft);
      return draft;
    } catch {
      return emptyDraft();
    }
  }, []);

  // Save draft text (in-memory immediate, localStorage debounced at 500ms).
  const saveDraftText = useCallback((threadId, text) => {
    if (!threadId) return;
    const previous = getDraft(threadId);
    draftsRef.current.set(threadId, { ...previous, text });

    const existing = draftTimersRef.current.get(threadId);
    if (existing) clearTimeout(existing);
    draftTimersRef.current.set(threadId, setTimeout(() => {
      try {
        if (text) {
          localStorage.setItem(draftTextKey(threadId), text);
        } else {
          localStorage.removeItem(draftTextKey(threadId));
        }
      } catch {
        // Ignore localStorage errors
      }
    }, 500));
  }, [getDraft]);

  const setDraftAttachments = useCallback((threadId, updater) => {
    if (!threadId) return [];
    const previous = getDraft(threadId);
    const nextAttachments = typeof updater === 'function'
      ? updater(previous.attachments)
      : updater;
    const safeAttachments = Array.isArray(nextAttachments) ? nextAttachments : [];

    draftsRef.current.set(threadId, {
      ...previous,
      attachments: safeAttachments,
    });
    persistDraftAttachments(threadId, safeAttachments);

    if (currentDraftThreadRef.current === threadId) {
      setCurrentDraftAttachments(safeAttachments);
    }

    return safeAttachments;
  }, [getDraft]);

  // Clear draft from both in-memory and localStorage.
  const clearDraft = useCallback((threadId) => {
    if (!threadId) return;
    draftsRef.current.delete(threadId);
    try {
      localStorage.removeItem(draftTextKey(threadId));
      localStorage.removeItem(draftAttachmentsKey(threadId));
    } catch {
      // Ignore localStorage errors
    }
    const timer = draftTimersRef.current.get(threadId);
    if (timer) clearTimeout(timer);
    draftTimersRef.current.delete(threadId);
    if (currentDraftThreadRef.current === threadId) {
      setCurrentDraft('');
      setCurrentDraftAttachments([]);
    }
  }, []);

  // WP-6: markRead mutation
  const markRead = useMutation(api.chatThreads.markRead);

  // WP-5: Namespace filter state — empty set means "show all"
  const [selectedNamespaceIds, setSelectedNamespaceIds] = useState(new Set());

  // Settings modal state
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [settingsNamespaceId, setSettingsNamespaceId] = useState(null);

  // Open settings — if one namespace is filtered, use that; otherwise use first
  const handleOpenSettings = useCallback(() => {
    let targetNsId = null;
    if (selectedNamespaceIds.size === 1) {
      targetNsId = selectedNamespaceIds.values().next().value;
    } else if (namespaces && namespaces.length === 1) {
      targetNsId = namespaces[0]._id;
    } else if (namespaces && namespaces.length > 0) {
      // Multiple namespaces, none filtered — use first
      targetNsId = namespaces[0]._id;
    }
    if (targetNsId) {
      setSettingsNamespaceId(targetNsId);
      setSettingsOpen(true);
    }
  }, [selectedNamespaceIds, namespaces]);

  const handleCloseSettings = useCallback(() => {
    setSettingsOpen(false);
  }, []);

  // WP-5: Toggle a namespace in/out of the filter set
  const handleToggleNamespace = useCallback((nsId) => {
    setSelectedNamespaceIds(prev => {
      const next = new Set(prev);
      if (next.has(nsId)) {
        next.delete(nsId);
      } else {
        next.add(nsId);
      }
      return next;
    });
  }, []);

  // WP-5: Build namespaceMap (id -> name) from namespaces prop
  const namespaceMap = useMemo(() => {
    if (!namespaces) return {};
    const map = {};
    for (const ns of namespaces) {
      map[ns._id] = ns.name;
    }
    return map;
  }, [namespaces]);

  // Thread search — raw input + debounced term. Non-empty term swaps the
  // recency/pins list for ranked full-text results (title tier above body tier).
  const [searchInput, setSearchInput] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  useEffect(() => {
    const t = setTimeout(() => setSearchTerm(searchInput.trim()), 250);
    return () => clearTimeout(t);
  }, [searchInput]);
  const searching = searchTerm.length > 0;

  // Thread pagination — increase limit to load more
  const [threadLimit, setThreadLimit] = useState(50);

  // Fetch threads cross-namespace, paginated by limit, sorted by latestMessageAt desc
  const { data: allThreads, loading: loadingThreads } = useQuery(
    api.chatThreads.listAll,
    { limit: threadLimit }
  );

  // Whether there may be more threads beyond current limit
  const hasMoreThreads = allThreads && allThreads.length >= threadLimit;

  const handleLoadMoreThreads = useCallback(() => {
    setThreadLimit(prev => prev + 50);
  }, []);

  // WP-5: Client-side namespace filtering
  const threads = useMemo(() => {
    if (!allThreads) return null;
    if (selectedNamespaceIds.size === 0) return allThreads; // No filter = show all
    return allThreads.filter(t => selectedNamespaceIds.has(t.namespaceId));
  }, [allThreads, selectedNamespaceIds]);

  // Search results — query runs only while searching. Namespace scoping is applied
  // server-side (post-lookup for body hits), so results need no client-side filter.
  const searchArgs = useMemo(() => {
    const nsIds = [...selectedNamespaceIds];
    return nsIds.length > 0
      ? { query: searchTerm, namespaceIds: nsIds, limit: 40 }
      : { query: searchTerm, limit: 40 };
  }, [searchTerm, selectedNamespaceIds]);
  const { data: searchResults, loading: searchLoading } = useQuery(
    searching ? api.chatThreads.search : null,
    searching ? searchArgs : {}
  );

  // The list the sidebar renders: search results while searching, else the
  // namespace-filtered recency/pins list. Selected-thread resolution below stays
  // on the recency list + get() fallback, so an off-list result still opens.
  const displayThreads = searching ? (searchResults || null) : threads;

  // Get selected thread object (must be defined before useMemos that reference it)
  const listedSelectedThread = threads?.find(t => t._id === selectedThreadId) || null;
  const unfilteredSelectedThread = allThreads?.find(t => t._id === selectedThreadId) || null;
  const selectedThreadNeedsLookup = !!selectedThreadId && !!allThreads && !loadingThreads && !unfilteredSelectedThread;
  const {
    data: lookedUpSelectedThread,
    loading: loadingSelectedThreadLookup,
    error: selectedThreadLookupError
  } = useQuery(
    selectedThreadNeedsLookup ? api.chatThreads.get : null,
    selectedThreadNeedsLookup ? { id: selectedThreadId } : {}
  );
  const [requestedSelectedThreadLookupId, setRequestedSelectedThreadLookupId] = useState(null);
  useEffect(() => {
    setRequestedSelectedThreadLookupId(selectedThreadNeedsLookup ? selectedThreadId : null);
  }, [selectedThreadNeedsLookup, selectedThreadId]);
  const selectedThreadLookupRequested = requestedSelectedThreadLookupId === selectedThreadId;
  const selectedThreadFromLookup = lookedUpSelectedThread?._id === selectedThreadId ? lookedUpSelectedThread : null;
  const selectedThreadFromLookupVisible = !!selectedThreadFromLookup && (
    selectedNamespaceIds.size === 0 || selectedNamespaceIds.has(selectedThreadFromLookup.namespaceId)
  );
  const selectedThreadHiddenByFilter = !!unfilteredSelectedThread && !listedSelectedThread;
  const selectedThreadFromLookupHiddenByFilter = !!selectedThreadFromLookup && !selectedThreadFromLookupVisible;
  const selectedThread = listedSelectedThread || (selectedThreadFromLookupVisible ? selectedThreadFromLookup : null);
  const renderedThreadId = selectedThread?._id || null;
  currentDraftThreadRef.current = renderedThreadId;

  // Per-assignment subscription for the selected thread's assignment
  const { data: selectedAssignment } = useQuery(
    selectedThread?.assignmentId ? api.assignments.get : null,
    selectedThread?.assignmentId ? { id: selectedThread.assignmentId } : {}
  );

  // Fetch messages for selected thread
  const { data: messages, loading: loadingMessages } = useQuery(
    renderedThreadId ? api.chatMessages.list : null,
    renderedThreadId ? { threadId: renderedThreadId } : {}
  );

  // Query for active chatJob to show typing indicator
  const { data: activeChatJob } = useQuery(
    renderedThreadId ? api.chatJobs.getActiveForThread : null,
    renderedThreadId ? { threadId: renderedThreadId } : {}
  );

  // Show typing indicator when there's an active job (pending or running)
  const isProcessing = !!activeChatJob;

  // Mutations
  const createThread = useMutation(api.chatThreads.create);
  const addMessage = useMutation(api.chatMessages.add);
  const updateMode = useMutation(api.chatThreads.updateMode);
  const updateTitle = useMutation(api.chatThreads.updateTitle);
  const removeThread = useMutation(api.chatThreads.remove);
  const triggerChatJob = useMutation(api.chatJobs.trigger);
  const forkThread = useMutation(api.chatThreads.fork);
  const handoverThread = useMutation(api.chatThreads.handover);
  const generateUploadUrl = useMutation(api.files.generateUploadUrl);
  const discardAttachment = useMutation(api.chatMessages.discardAttachment);

  // WP-7: Mutation hooks for assignment & agent control (U5, U6, R1, R2)
  const updateAssignmentStatus = useMutation(api.assignments.update);
  const updateFocusAssignment = useMutation(api.chatThreads.updateFocusAssignment);
  const killJob = useMutation(api.jobs.requestKill);
  const killChatJob = useMutation(api.chatJobs.requestKill);
  const retryGroup = useMutation(api.jobs.retryGroup);

  // WP-5: No longer reset selection on namespace change (cross-namespace view)
  // Auto-select first thread if none selected and threads exist
  useEffect(() => {
    if (!selectedThreadId && threads?.length > 0 && !loadingThreads) {
      setSelectedThreadId(threads[0]._id);
    }
  }, [threads, selectedThreadId, loadingThreads]);

  // FIX-5: Auto-reselect when namespace filter hides the currently selected thread
  useEffect(() => {
    if (!threads || !selectedThreadId || loadingThreads) return;
    if (listedSelectedThread) return;
    if (selectedThreadHiddenByFilter) {
      setSelectedThreadId(threads.length > 0 ? threads[0]._id : null);
      return;
    }
    if (!selectedThreadNeedsLookup || !selectedThreadLookupRequested || loadingSelectedThreadLookup) return;
    if (selectedThreadLookupError || !selectedThreadFromLookup || selectedThreadFromLookupHiddenByFilter) {
      setSelectedThreadId(threads.length > 0 ? threads[0]._id : null);
    }
  }, [
    threads,
    selectedThreadId,
    loadingThreads,
    listedSelectedThread,
    selectedThreadHiddenByFilter,
    selectedThreadNeedsLookup,
    selectedThreadLookupRequested,
    loadingSelectedThreadLookup,
    selectedThreadLookupError,
    selectedThreadFromLookup,
    selectedThreadFromLookupHiddenByFilter
  ]);

  // WP-6: Load draft when selected thread changes
  useEffect(() => {
    const draft = getDraft(renderedThreadId);
    setCurrentDraft(draft.text);
    setCurrentDraftAttachments(draft.attachments);
  }, [renderedThreadId, getDraft]);

  // WP-6: Handle draft text change from ChatInput
  const handleDraftChange = useCallback((text) => {
    setCurrentDraft(text);
    saveDraftText(renderedThreadId, text);
  }, [renderedThreadId, saveDraftText]);

  // WP-6: markRead callback for MessageList — fires when messages render
  const handleMarkRead = useCallback(() => {
    if (renderedThreadId) {
      markRead({ id: renderedThreadId }).catch(() => {});
    }
  }, [renderedThreadId, markRead]);

  // WP-6: Also call markRead when thread is first selected
  useEffect(() => {
    if (renderedThreadId) {
      markRead({ id: renderedThreadId }).catch(() => {});
    }
  }, [renderedThreadId, markRead]);

  const startAttachmentUpload = useCallback((threadId, file) => {
    if (!threadId || !file) return;

    const id = createPendingAttachmentId();
    const mime = file.type || DEFAULT_ATTACHMENT_MIME;
    const size = Number.isFinite(file.size) ? file.size : 0;
    const controller = new AbortController();
    uploadControllersRef.current.set(id, controller);

    const pending = {
      id,
      filename: displayFileName(file),
      storageId: null,
      size,
      mime,
      status: 'uploading',
      oversize: isOversize(size),
    };

    setDraftAttachments(threadId, (attachments) => [...attachments, pending]);

    (async () => {
      try {
        const uploadUrl = await generateUploadUrl({});
        const response = await fetch(uploadUrl, {
          method: 'POST',
          headers: { 'Content-Type': mime },
          body: file,
          signal: controller.signal,
        });

        if (!response.ok) {
          throw new Error(`upload failed with HTTP ${response.status}`);
        }

        const result = await response.json();
        if (!result?.storageId) {
          throw new Error('upload response missing storage id');
        }

        let attachmentStillPending = false;
        setDraftAttachments(threadId, (attachments) => {
          attachmentStillPending = attachments.some((attachment) => attachment.id === id);
          return attachments.map((attachment) =>
            attachment.id === id
              ? { ...attachment, storageId: result.storageId, status: 'ready', error: undefined }
              : attachment
          );
        });

        if (!attachmentStillPending) {
          discardAttachment({ storageId: result.storageId }).catch((err) => {
            console.error('Failed to discard late attachment upload:', err);
          });
        }
      } catch (err) {
        if (controller.signal.aborted || err?.name === 'AbortError') return;
        setDraftAttachments(threadId, (attachments) => attachments.map((attachment) =>
          attachment.id === id
            ? { ...attachment, status: 'error', error: shortUploadError(err) }
            : attachment
        ));
      } finally {
        uploadControllersRef.current.delete(id);
      }
    })();
  }, [generateUploadUrl, discardAttachment, setDraftAttachments]);

  const handleAddFilesToDraft = useCallback((fileList) => {
    if (!renderedThreadId || !fileList) return;
    Array.from(fileList)
      .filter(Boolean)
      .forEach((file) => startAttachmentUpload(renderedThreadId, file));
  }, [renderedThreadId, startAttachmentUpload]);

  const handleRemoveDraftAttachment = useCallback((attachmentId) => {
    if (!renderedThreadId || !attachmentId) return;

    let removed = null;
    setDraftAttachments(renderedThreadId, (attachments) => {
      removed = attachments.find((attachment) => attachment.id === attachmentId) || null;
      return attachments.filter((attachment) => attachment.id !== attachmentId);
    });

    if (!removed) return;

    if (removed.status === 'uploading') {
      uploadControllersRef.current.get(removed.id)?.abort();
      uploadControllersRef.current.delete(removed.id);
    }

    if (removed.status === 'ready' && removed.storageId) {
      discardAttachment({ storageId: removed.storageId }).catch((err) => {
        console.error('Failed to discard attachment:', err);
      });
    }
  }, [renderedThreadId, setDraftAttachments, discardAttachment]);

  const cleanupPendingAttachmentsForThread = useCallback(async (threadId) => {
    if (!threadId) return;
    const draft = getDraft(threadId);
    const discardPromises = [];

    for (const attachment of draft.attachments) {
      if (attachment.status === 'uploading') {
        uploadControllersRef.current.get(attachment.id)?.abort();
        uploadControllersRef.current.delete(attachment.id);
      }

      if (attachment.status === 'ready' && attachment.storageId) {
        discardPromises.push(discardAttachment({ storageId: attachment.storageId }));
      }
    }

    clearDraft(threadId);

    const results = await Promise.allSettled(discardPromises);
    results.forEach((result) => {
      if (result.status === 'rejected') {
        console.error('Failed to discard pending attachment during thread delete:', result.reason);
      }
    });
  }, [getDraft, discardAttachment, clearDraft]);

  // WP-5: Handle creating a new thread
  // Accepts optional namespaceId; falls back to first filtered or first available
  const handleCreateThread = useCallback(async (namespaceId) => {
    if (creating) return;

    // Determine which namespace to create the thread in
    let targetNamespaceId = namespaceId || null;
    if (!targetNamespaceId) {
      if (selectedNamespaceIds.size > 0) {
        targetNamespaceId = selectedNamespaceIds.values().next().value;
      } else if (namespaces && namespaces.length > 0) {
        targetNamespaceId = namespaces[0]._id;
      }
    }

    if (!targetNamespaceId) return;

    setCreating(true);
    try {
      const newThreadId = await createThread({ namespaceId: targetNamespaceId });
      setSelectedThreadId(newThreadId);
    } catch (err) {
      console.error('Failed to create thread:', err);
    } finally {
      setCreating(false);
    }
  }, [creating, selectedNamespaceIds, namespaces, createThread]);

  // Handle selecting a thread
  const handleSelectThread = useCallback((thread) => {
    setSelectedThreadId(thread._id);
  }, []);

  // Handle deleting a thread
  const handleDeleteThread = useCallback(async (threadId) => {
    const ok = await confirm({
      title: 'Delete conversation',
      message: 'Are you sure you want to delete this conversation? This cannot be undone.',
      confirmLabel: 'DELETE',
      danger: true
    });
    if (!ok) return;

    try {
      await cleanupPendingAttachmentsForThread(threadId);
      await removeThread({ id: threadId });
      if (selectedThreadId === threadId) {
        setSelectedThreadId(null);
      }
    } catch (err) {
      console.error('Failed to delete thread:', err);
    }
  }, [removeThread, selectedThreadId, confirm, cleanupPendingAttachmentsForThread]);

  // Handle sending a message
  const handleSendMessage = useCallback(async (content) => {
    if (!renderedThreadId || sending) return;
    const draft = getDraft(renderedThreadId);
    const readyAttachments = toMessageAttachments(draft.attachments);
    const hasUploading = draft.attachments.some((attachment) => attachment.status === 'uploading');
    const messageContent = content.trim().length > 0 ? content : '';
    if (hasUploading || (!messageContent.trim() && readyAttachments.length === 0)) return;

    setSending(true);
    try {
      // 1. Add user message immediately for instant feedback
      const messageId = await addMessage({
        threadId: renderedThreadId,
        role: 'user',
        content: messageContent,
        ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {})
      });

      // 2. Trigger chat job - runner picks it up and executes Claude
      //    Response is saved to chatMessages by the runner
      //    UI updates via Convex real-time subscription
      await triggerChatJob({
        threadId: renderedThreadId,
        triggerMessageId: messageId
      });

      // WP-6: Clear draft on successful send
      clearDraft(renderedThreadId);
      setCurrentDraft('');
      setCurrentDraftAttachments([]);
    } catch (err) {
      console.error('Failed to send message:', err);
    } finally {
      setSending(false);
    }
  }, [renderedThreadId, sending, getDraft, addMessage, triggerChatJob, clearDraft]);

  // Send-to-fork: branch the message into a new jam thread that inherits
  // this thread's session context. The fork mutation is atomic (thread +
  // message + chat job); on success we jump to the fork and clear the
  // parent's draft — the text went somewhere, it shouldn't linger here.
  const handleSendToFork = useCallback(async (content) => {
    if (!renderedThreadId || sending) return;
    const draft = getDraft(renderedThreadId);
    const readyAttachments = toMessageAttachments(draft.attachments);
    const hasUploading = draft.attachments.some((attachment) => attachment.status === 'uploading');
    const messageContent = content.trim().length > 0 ? content : '';
    if (hasUploading || (!messageContent.trim() && readyAttachments.length === 0)) return;

    setSending(true);
    try {
      const { threadId: forkThreadId } = await forkThread({
        sourceThreadId: renderedThreadId,
        content: messageContent,
        ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {})
      });
      clearDraft(renderedThreadId);
      setCurrentDraft('');
      setCurrentDraftAttachments([]);
      setSelectedThreadId(forkThreadId);
    } catch (err) {
      console.error('Failed to fork thread:', err);
      // Keep both draft parts intact if the fork mutation fails.
      saveDraftText(renderedThreadId, messageContent);
      setDraftAttachments(renderedThreadId, draft.attachments);
      setCurrentDraft(messageContent);
      setCurrentDraftAttachments(draft.attachments);
    } finally {
      setSending(false);
    }
  }, [renderedThreadId, sending, getDraft, forkThread, clearDraft, saveDraftText, setDraftAttachments]);

  // Handover: open a fresh, session-less Steward thread on the typed topic,
  // pointed at this thread for readback. Same atomic shape and same
  // jump-and-clear-draft behaviour as fork; the server composes the wrapper.
  const handleSendToHandover = useCallback(async (topic) => {
    if (!renderedThreadId || sending) return;
    const draft = getDraft(renderedThreadId);
    const readyAttachments = toMessageAttachments(draft.attachments);
    const hasUploading = draft.attachments.some((attachment) => attachment.status === 'uploading');
    if (hasUploading || !topic.trim()) return;

    setSending(true);
    try {
      const { threadId: newThreadId } = await handoverThread({
        sourceThreadId: renderedThreadId,
        topic,
        ...(readyAttachments.length > 0 ? { attachments: readyAttachments } : {})
      });
      clearDraft(renderedThreadId);
      setCurrentDraft('');
      setCurrentDraftAttachments([]);
      setSelectedThreadId(newThreadId);
    } catch (err) {
      console.error('Failed to hand over thread:', err);
      // Keep both draft parts intact if the handover mutation fails.
      saveDraftText(renderedThreadId, topic);
      setDraftAttachments(renderedThreadId, draft.attachments);
      setCurrentDraft(topic);
      setCurrentDraftAttachments(draft.attachments);
    } finally {
      setSending(false);
    }
  }, [renderedThreadId, sending, getDraft, handoverThread, clearDraft, saveDraftText, setDraftAttachments]);

  // Origin banner data (fork or handover): parent thread's title from the
  // already-subscribed thread list (no extra query; falls back gracefully if
  // outside the window). `kind` picks the banner's wording and glyph.
  const forkOrigin = useMemo(() => {
    const originId = selectedThread?.forkedFrom || selectedThread?.handedOverFrom;
    if (!originId) return null;
    const parent = allThreads?.find(t => t._id === originId);
    return {
      threadId: originId,
      kind: selectedThread?.forkedFrom ? 'fork' : 'handover',
      title: parent?.title || 'original thread'
    };
  }, [selectedThread?.forkedFrom, selectedThread?.handedOverFrom, allThreads]);

  const handleSelectForkOrigin = useCallback(() => {
    if (forkOrigin) setSelectedThreadId(forkOrigin.threadId);
  }, [forkOrigin]);

  // Handle updating thread title
  const handleUpdateTitle = useCallback(async (title) => {
    if (!renderedThreadId) return;

    try {
      await updateTitle({ id: renderedThreadId, title });
    } catch (err) {
      console.error('Failed to update title:', err);
    }
  }, [renderedThreadId, updateTitle]);

  // Handle updating thread mode
  const handleUpdateMode = useCallback(async (mode) => {
    if (!renderedThreadId) return;

    try {
      await updateMode({ id: renderedThreadId, mode });
    } catch (err) {
      console.error('Failed to update mode:', err);
    }
  }, [renderedThreadId, updateMode]);

  // WP-7: Assignment status update callback (U5)
  const handleUpdateAssignmentStatus = useCallback(async (status) => {
    if (!selectedAssignment?._id) return;
    try {
      await updateAssignmentStatus({ id: selectedAssignment._id, status });
    } catch (err) {
      console.error('Failed to update assignment status:', err);
    }
  }, [selectedAssignment?._id, updateAssignmentStatus]);

  // PM Nudge update callback
  const handleUpdateNudge = useCallback(async (pmNudge) => {
    if (!selectedAssignment?._id) return;
    try {
      await updateAssignmentStatus({ id: selectedAssignment._id, pmNudge });
    } catch (err) {
      console.error('Failed to update nudge:', err);
    }
  }, [selectedAssignment?._id, updateAssignmentStatus]);

  // WP-7: Focus assignment change callback (U6)
  const handleChangeFocusAssignment = useCallback(async (assignmentId) => {
    if (!renderedThreadId) return;
    try {
      await updateFocusAssignment({ id: renderedThreadId, assignmentId });
    } catch (err) {
      console.error('Failed to change focus assignment:', err);
    }
  }, [renderedThreadId, updateFocusAssignment]);

  // WP-7: Kill job callback (R1)
  const handleKillJob = useCallback(async (jobId) => {
    try {
      await killJob({ id: jobId });
    } catch (err) {
      console.error('Failed to kill job:', err);
    }
  }, [killJob]);

  // WP-7: Kill chat job callback (R2)
  const handleKillChatJob = useCallback(async (chatJobId) => {
    try {
      await killChatJob({ id: chatJobId });
    } catch (err) {
      console.error('Failed to kill chat job:', err);
    }
  }, [killChatJob]);

  // Retry a job group (cascade-deletes downstream, resets this group)
  const handleRetryGroup = useCallback(async (groupId, downstreamCount) => {
    const msg = downstreamCount > 0
      ? `Retry this group? ${downstreamCount} downstream group${downstreamCount === 1 ? '' : 's'} will be deleted.`
      : 'Retry this group?';
    const ok = await confirm({
      title: 'Retry group',
      message: msg,
      confirmLabel: 'RETRY',
      danger: downstreamCount > 0
    });
    if (!ok) return;
    try {
      await retryGroup({ id: groupId });
    } catch (err) {
      console.error('Failed to retry group:', err);
    }
  }, [retryGroup, confirm]);

  // WP-3: Handle toggling threads pane collapse
  const handleToggleThreadsPane = useCallback(() => {
    // WP-5: On mobile, toggle drawer instead of collapse
    if (responsive?.isMobile) {
      setThreadsMobileOpen(prev => !prev);
      return;
    }
    setThreadsPaneCollapsed(prev => {
      const newValue = !prev;
      try {
        localStorage.setItem(THREADS_PANE_COLLAPSED_KEY, String(newValue));
      } catch {
        // Ignore localStorage errors
      }
      return newValue;
    });
  }, [responsive?.isMobile]);

  // WP-5: Close mobile threads drawer
  const handleCloseThreadsMobile = useCallback(() => {
    setThreadsMobileOpen(false);
  }, []);

  // Assignment pane toggle (lifted from ChatView for mobile header access)
  const handleTogglePane = useCallback(() => {
    setPaneOpen(prev => {
      const newValue = !prev;
      try {
        localStorage.setItem(ASSIGNMENT_PANE_COLLAPSED_KEY, String(!newValue));
      } catch {
        // Ignore localStorage errors
      }
      return newValue;
    });
  }, []);

  const handleClosePane = useCallback(() => {
    setPaneOpen(false);
    try {
      localStorage.setItem(ASSIGNMENT_PANE_COLLAPSED_KEY, 'true');
    } catch {
      // Ignore localStorage errors
    }
  }, []);

  // Auto-open pane when thread changes and has assignment
  useEffect(() => {
    setPaneOpen(!!selectedAssignment);
  }, [selectedThread?._id]); // eslint-disable-line react-hooks/exhaustive-deps

  // WP-5: Derive namespace name for the selected thread (for mobile header)
  const selectedThreadNamespaceName = selectedThread ? (namespaceMap[selectedThread.namespaceId] || '') : '';

  // WP-5: Build threads pane classes based on responsive mode
  // WP-8: Remove gray-* Tailwind classes, use Q palette via inline styles
  const threadsPaneClasses = [
    'threads-pane',
    'flex-shrink-0',
    'overflow-hidden',
    'transition-all',
    'duration-300',
    'ease-in-out',
    threadsPaneCollapsed ? 'threads-pane-collapsed' : 'threads-pane-expanded',
    responsive?.isMobile && threadsMobileOpen ? 'threads-mobile-open' : ''
  ].filter(Boolean).join(' ');

  // WP-8: Threads pane inline styles using Q palette
  const threadsPaneStyle = {
    backgroundColor: 'var(--q-stone0)',
    borderRight: '1px solid var(--q-stone3)'
  };

  return React.createElement('div', {
    className: 'chat-panel flex flex-1 min-h-0'
  },
    // Mobile chat header (replaces both AppLayout mobile-header and ChatHeader on mobile)
    responsive?.isMobile && React.createElement(MobileChatHeader, {
      thread: selectedThread,
      assignment: selectedAssignment || null,
      namespaceName: selectedThreadNamespaceName,
      onToggleThreadsPane: handleToggleThreadsPane,
      onToggleAssignmentPane: handleTogglePane,
      paneOpen: paneOpen,
      onUpdateMode: handleUpdateMode,
      sending: sending || isProcessing,
      onOpenIntrospection: onOpenIntrospection,
      onOpenSignals: onOpenSignals
    }),

    // WP-5: Mobile threads overlay
    responsive?.isMobile && React.createElement('div', {
      className: `threads-overlay ${threadsMobileOpen ? 'visible' : ''}`,
      onClick: handleCloseThreadsMobile,
      'aria-hidden': 'true'
    }),

    // WP-3: Collapsible thread sidebar container with Q palette styling
    React.createElement('div', {
      className: threadsPaneClasses,
      style: threadsPaneStyle,
      'aria-hidden': responsive?.isMobile && !threadsMobileOpen
    },
      // Collapsed state: icon-only strip with expand button
      threadsPaneCollapsed && React.createElement('div', {
        className: 'threads-pane-collapsed-content h-full flex flex-col items-center py-3 gap-3'
      },
        // Expand button - Q palette styling
        React.createElement('button', {
          type: 'button',
          onClick: handleToggleThreadsPane,
          className: 'threads-toggle p-2 transition-colors flex-shrink-0 chat-panel-collapse-btn',
          style: {
            color: 'var(--q-bone0)',
            borderRadius: 0
          },
          title: 'Expand conversations',
          'aria-label': 'Expand conversations'
        },
          React.createElement(CollapseChevron, { collapsed: true })
        ),

        // New Chat Button (Collapsed) - Q palette copper instead of blue
        React.createElement('button', {
          type: 'button',
          onClick: handleCreateThread,
          disabled: creating,
          className: `p-2 transition-colors flex-shrink-0 chat-panel-new-btn ${creating ? 'opacity-50 cursor-wait' : ''}`,
          style: {
            // Q palette: copper glow (replaces blue-500/10, blue-400)
            backgroundColor: 'rgba(122, 78, 40, 0.15)', // copper1 at 15%
            color: 'var(--q-copper2)',
            borderRadius: 0
          },
          title: 'New Chat'
        },
          React.createElement('svg', {
             className: 'w-5 h-5',
             fill: 'none',
             stroke: 'currentColor',
             viewBox: '0 0 24 24',
             strokeWidth: '2'
           },
             React.createElement('path', {
               strokeLinecap: 'round',
               strokeLinejoin: 'round',
               d: 'M12 4v16m8-8H4'
             })
           )
        ),
        onOpenIntrospection && React.createElement('button', {
          type: 'button',
          onClick: onOpenIntrospection,
          className: 'p-2 transition-colors flex-shrink-0 chat-panel-new-btn introspection-collapsed-btn',
          style: {
            backgroundColor: 'rgba(60, 116, 32, 0.14)',
            color: 'var(--q-slime1)',
            borderRadius: 0
          },
          title: 'Reflection Introspection',
          'aria-label': 'Reflection Introspection'
        },
          React.createElement(QIcon, { name: 'eye', size: 18, color: 'currentColor' })
        ),
        onOpenSignals && React.createElement('button', {
          type: 'button',
          onClick: onOpenSignals,
          className: 'p-2 transition-colors flex-shrink-0 chat-panel-new-btn signals-collapsed-btn',
          style: {
            backgroundColor: 'rgba(96, 64, 160, 0.16)',
            color: 'var(--q-teleport-bright)',
            borderRadius: 0
          },
          title: 'Signals log',
          'aria-label': 'Signals log'
        },
          React.createElement(QIcon, { name: 'horn', size: 18, color: 'currentColor' })
        ),

        // Scrollable Thread Icons
        React.createElement('div', {
          className: 'flex-1 w-full overflow-y-auto overflow-x-hidden flex flex-col items-center gap-2 py-2 scrollbar-hide'
        },
          displayThreads && displayThreads.map(thread =>
            React.createElement(ThreadIconWithAssignment, {
              key: thread._id,
              thread: thread,
              isSelected: selectedThreadId === thread._id,
              onClick: () => handleSelectThread(thread)
            })
          )
        )
      ),

      // Expanded state: full sidebar
      !threadsPaneCollapsed && React.createElement('div', {
        className: 'threads-pane-expanded-content h-full flex flex-col'
      },
        // CC3 Branding header with connection status and collapse toggle
        React.createElement(CC3BrandingHeader, {
          onToggleCollapse: handleToggleThreadsPane
        }),
        React.createElement(IntrospectionSidebarButton, {
          onOpenIntrospection: onOpenIntrospection,
          onOpenSignals: onOpenSignals
        }),
        // ChatSidebar content (without its own header)
        // WP-5: Pass namespace filter props and namespaceMap for cross-namespace view
        React.createElement(ChatSidebar, {
          threads: displayThreads || [],
          selectedThreadId: selectedThreadId,
          onSelectThread: handleSelectThread,
          onCreateThread: handleCreateThread,
          onCreateInNamespace: handleCreateThread,
          onDeleteThread: handleDeleteThread,
          loading: searching ? searchLoading : loadingThreads,
          searchTerm: searchInput,
          onSearchChange: setSearchInput,
          searching: searching,
          creating: creating,
          namespaces: namespaces,
          selectedNamespaceIds: selectedNamespaceIds,
          onToggleNamespace: handleToggleNamespace,
          namespaceMap: namespaceMap,
          hasMore: hasMoreThreads,
          onLoadMore: handleLoadMoreThreads,
          onOpenSettings: handleOpenSettings
        })
      )
    ),

    // Main chat view (pass chain data for assignment pane + responsive mode)
    // WP-6: Added draftText, onDraftChange, onMarkRead props for draft persistence and markRead
    React.createElement(ChatView, {
      thread: selectedThread,
      assignment: selectedAssignment || null,
      assignmentId: selectedThread?.assignmentId || null,
      messages: messages || [],
      onSendMessage: handleSendMessage,
      onUpdateTitle: handleUpdateTitle,
      onUpdateMode: handleUpdateMode,
      loadingMessages: loadingMessages,
      sending: sending || isProcessing,
      responsive: responsive,
      onToggleThreadsPane: handleToggleThreadsPane,
      paneOpen: paneOpen,
      onTogglePane: handleTogglePane,
      onClosePane: handleClosePane,
      draftText: currentDraft,
      onDraftChange: handleDraftChange,
      pendingAttachments: currentDraftAttachments,
      onAddFiles: handleAddFilesToDraft,
      onRemoveAttachment: handleRemoveDraftAttachment,
      onMarkRead: handleMarkRead,
      onUpdateAssignmentStatus: handleUpdateAssignmentStatus,
      onUpdateNudge: handleUpdateNudge,
      onChangeFocusAssignment: handleChangeFocusAssignment,
      onKillJob: handleKillJob,
      onKillChatJob: handleKillChatJob,
      onRetryGroup: handleRetryGroup,
      activeChatJob: activeChatJob || null,
      onSendToFork: handleSendToFork,
      onSendToHandover: handleSendToHandover,
      forkOrigin: forkOrigin,
      onSelectForkOrigin: handleSelectForkOrigin
    }),

    // Settings modal
    React.createElement(NamespaceSettings, {
      isOpen: settingsOpen,
      onClose: handleCloseSettings,
      namespaceId: settingsNamespaceId,
      namespaceName: settingsNamespaceId ? (namespaceMap[settingsNamespaceId] || '') : '',
      allNamespaceIds: namespaces ? namespaces.map(ns => ns._id) : [],
      namespaces: namespaces,
      onSwitchNamespace: setSettingsNamespaceId,
    })
  );
}

export default ChatPanel;
