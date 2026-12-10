/* eslint-disable */
/**
 * Generated `api` utility.
 *
 * THIS CODE IS AUTOMATICALLY GENERATED.
 *
 * To regenerate, run `npx convex dev`.
 * @module
 */

import type * as agentComms from "../agentComms.js";
import type * as assignments from "../assignments.js";
import type * as auth from "../auth.js";
import type * as chatJobs from "../chatJobs.js";
import type * as chatMessages from "../chatMessages.js";
import type * as chatThreads from "../chatThreads.js";
import type * as files from "../files.js";
import type * as http from "../http.js";
import type * as jobs from "../jobs.js";
import type * as lib_attachments from "../lib/attachments.js";
import type * as lib_groupTransition from "../lib/groupTransition.js";
import type * as lib_handover from "../lib/handover.js";
import type * as lib_harnessDefaults from "../lib/harnessDefaults.js";
import type * as lib_jobPrompts from "../lib/jobPrompts.js";
import type * as lib_notificationFeed from "../lib/notificationFeed.js";
import type * as lib_signals from "../lib/signals.js";
import type * as namespaces from "../namespaces.js";
import type * as notifications from "../notifications.js";
import type * as reflections from "../reflections.js";
import type * as reflectionsV2 from "../reflectionsV2.js";
import type * as scheduler from "../scheduler.js";
import type * as settings from "../settings.js";
import type * as signals from "../signals.js";

import type {
  ApiFromModules,
  FilterApi,
  FunctionReference,
} from "convex/server";

declare const fullApi: ApiFromModules<{
  agentComms: typeof agentComms;
  assignments: typeof assignments;
  auth: typeof auth;
  chatJobs: typeof chatJobs;
  chatMessages: typeof chatMessages;
  chatThreads: typeof chatThreads;
  files: typeof files;
  http: typeof http;
  jobs: typeof jobs;
  "lib/attachments": typeof lib_attachments;
  "lib/groupTransition": typeof lib_groupTransition;
  "lib/handover": typeof lib_handover;
  "lib/harnessDefaults": typeof lib_harnessDefaults;
  "lib/jobPrompts": typeof lib_jobPrompts;
  "lib/notificationFeed": typeof lib_notificationFeed;
  "lib/signals": typeof lib_signals;
  namespaces: typeof namespaces;
  notifications: typeof notifications;
  reflections: typeof reflections;
  reflectionsV2: typeof reflectionsV2;
  scheduler: typeof scheduler;
  settings: typeof settings;
  signals: typeof signals;
}>;

/**
 * A utility for referencing Convex functions in your app's public API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = api.myModule.myFunction;
 * ```
 */
export declare const api: FilterApi<
  typeof fullApi,
  FunctionReference<any, "public">
>;

/**
 * A utility for referencing Convex functions in your app's internal API.
 *
 * Usage:
 * ```js
 * const myFunctionReference = internal.myModule.myFunction;
 * ```
 */
export declare const internal: FilterApi<
  typeof fullApi,
  FunctionReference<any, "internal">
>;

export declare const components: {};
