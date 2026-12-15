// Convex API references
// Since we're not using codegen, we create function references manually

/**
 * API reference for Convex queries and mutations
 * Uses string-based function references that work with ConvexClient
 */
export const api = {
  scheduler: {
    // Get ready jobs (for runners)
    getReadyJobs: "scheduler:getReadyJobs"
  },

  // Global settings API
  settings: {
    getAudioNotifications: "settings:getAudioNotifications",
    setAudioNotifications: "settings:setAudioNotifications",
  },

  // Namespaces API
  namespaces: {
    list: "namespaces:list",
    get: "namespaces:get",
    getHarnessDefaults: "namespaces:getHarnessDefaults",
    updateHarnessDefaults: "namespaces:updateHarnessDefaults",
    setReflectionsEnabled: "namespaces:setReflectionsEnabled",
    setLobbyEnabled: "namespaces:setLobbyEnabled",
    setSignalTriageEnabled: "namespaces:setSignalTriageEnabled",
  },

  // Assignments API
  assignments: {
    list: "assignments:list",
    get: "assignments:get",
    getGroupChain: "assignments:getGroupChain",
    getChainWithTerminalJobs: "assignments:getChainWithTerminalJobs",
    backfillNamespaceCounts: "assignments:backfillNamespaceCounts",
    // Update assignment status
    update: "assignments:update",
  },

  // Jobs API
  jobs: {
    list: "jobs:list",
    getActiveGroupsWithJobs: "jobs:getActiveGroupsWithJobs",
    // Lazy prompt fetch for the job detail modal
    getPrompt: "jobs:getPrompt",
    // Kill signal for running jobs
    requestKill: "jobs:requestKill",
    // Retry a job group (cascade-deletes downstream, resets this group)
    retryGroup: "jobs:retryGroup",
  },

  // Reflection introspection API (V2 hard cutover — Phase 14)
  reflectionsV2: {
    byJob: "reflectionsV2:byJob",
    coverageRate: "reflectionsV2:coverageRate",
    recent: "reflectionsV2:recent",
    gaps: "reflectionsV2:gaps",
    countForEngineVersion: "reflectionsV2:countForEngineVersion",
  },

  // Signals log (read-only page)
  signals: {
    listAll: "signals:listAll",
    get: "signals:get",
  },

  // Chat threads API
  chatThreads: {
    // List all threads for a namespace
    list: "chatThreads:list",
    // List all threads cross-namespace
    listAll: "chatThreads:listAll",
    // Full-text search over thread titles + message bodies (title tier first)
    search: "chatThreads:search",
    // Get a single thread by ID
    get: "chatThreads:get",
    // Create a new thread
    create: "chatThreads:create",
    // Fork a thread: new jam thread inheriting the source's session context
    fork: "chatThreads:fork",
    // Hand over to a fresh Steward: new session-less jam thread pointed at this one
    handover: "chatThreads:handover",
    // Update thread mode (jam/cook)
    updateMode: "chatThreads:updateMode",
    // Update thread title
    updateTitle: "chatThreads:updateTitle",
    // Delete a thread
    remove: "chatThreads:remove",
    // Mark thread as read (unread tracking)
    markRead: "chatThreads:markRead",
    // Toggle thread pinned state
    togglePin: "chatThreads:togglePin",
    // Change focused assignment
    updateFocusAssignment: "chatThreads:updateFocusAssignment",
    // Backfill latestMessageAt for existing threads (run once)
    backfillLatestMessageAt: "chatThreads:backfillLatestMessageAt"
  },

  // Chat messages API
  chatMessages: {
    // List messages for a thread
    list: "chatMessages:list",
    // Add a message to a thread
    add: "chatMessages:add",
    // Discard an uploaded chat attachment before it is sent
    discardAttachment: "chatMessages:discardAttachment",
    // Get latest message timestamp for unread calc
    getLatestTimestamp: "chatMessages:getLatestTimestamp"
  },

  // File storage API
  files: {
    // Generate a Convex storage upload URL
    generateUploadUrl: "files:generateUploadUrl"
  },

  // Chat jobs API - LEGACY, kept for future cook mode conversion only
  chatJobs: {
    // LEGACY: Convert chat thread to assignment+job (creates assignment + job)
    // NOTE: DO NOT use for normal chat - use chatActions.sendMessage instead
    // This is for future "Convert to Assignment" feature (cook mode explicit conversion)
    trigger: "chatJobs:trigger",
    // Get active (pending/running) chat job for typing indicator
    getActiveForThread: "chatJobs:getActiveForThread",
    // Kill signal for chat jobs
    requestKill: "chatJobs:requestKill"
  },

};

// Status color mappings for consistent styling
export const statusColors = {
  pending: 'bg-yellow-500',
  active: 'bg-blue-500',
  blocked: 'bg-red-500',
  complete: 'bg-green-500',
  running: 'bg-purple-500',
  failed: 'bg-red-600',
};

export const statusTextColors = {
  pending: 'text-yellow-400',
  active: 'text-blue-400',
  blocked: 'text-red-400',
  complete: 'text-green-400',
  running: 'text-purple-400',
  failed: 'text-red-500',
};

export const statusBorderColors = {
  pending: 'border-yellow-500',
  active: 'border-blue-500',
  blocked: 'border-red-500',
  complete: 'border-green-500',
  running: 'border-purple-500',
  failed: 'border-red-600',
};
