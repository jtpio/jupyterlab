/*
 * Copyright (c) Jupyter Development Team.
 * Distributed under the terms of the Modified BSD License.
 */

import { PageConfig } from '@jupyterlab/coreutils';
import type { Contents, ServerConnection } from '@jupyterlab/services';
import type { IStateDB } from '@jupyterlab/statedb';
import { Debouncer } from '@lumino/polling';
import type { ISignal } from '@lumino/signaling';
import { Signal } from '@lumino/signaling';
import type { IRecentsManager, RecentDocument } from './tokens';

/**
 * Manager for recently opened and closed documents.
 *
 * Each change is applied at once to the lists in memory, and again to the
 * stored lists when they are saved. Thus several managers can share a state
 * database, for example in several browser tabs, without losing the changes
 * of each other.
 */
export class RecentsManager implements IRecentsManager {
  constructor(options: RecentsManager.IOptions) {
    this._saveDelay = options.saveDelay ?? 500;
    this._saveDebouncer = new Debouncer(() => this._save(), this._saveDelay);
    this._stateDB = options.stateDB;
    this._contentsManager = options.contents;
    this.updateRootDir();

    this._loadRecents(options.validateOnLoad ?? true).catch(r => {
      console.error(`Failed to load recent list from state:\n${r}`);
    });
  }

  /**
   * Whether the manager is disposed or not.
   */
  get isDisposed(): boolean {
    return this._isDisposed;
  }

  /**
   * List of recently opened items
   */
  get recentlyOpened(): RecentDocument[] {
    return this._recents.opened
      .filter(r => r.root === this._serverRoot)
      .slice(0, this._maxRecentsLength);
  }

  /**
   * List of recently opened items
   */
  get recentlyClosed(): RecentDocument[] {
    return this._recents.closed
      .filter(r => r.root === this._serverRoot)
      .slice(0, this._maxRecentsLength);
  }

  /**
   * Signal emitted when the recent list changes.
   */
  get changed(): ISignal<IRecentsManager, void> {
    return this._recentsChanged;
  }

  /**
   * Maximal number of recent items to list.
   *
   * The stored lists keep all the items until this value is set, so that an
   * early change does not remove the items above the default value.
   */
  get maximalRecentsLength(): number {
    return this._maxRecentsLength;
  }
  set maximalRecentsLength(value: number) {
    this._maxRecentsLength = Math.round(Math.max(1, value));
    this._maxRecentsLengthSet = true;
    this._recentsChanged.emit(undefined);
  }

  /**
   * Dispose recent manager resources
   */
  dispose(): void {
    if (this.isDisposed) {
      return;
    }
    this._isDisposed = true;
    Signal.clearData(this);
    this._saveDebouncer.dispose();
  }

  /**
   * Add a new path to the recent list.
   */
  addRecent(
    document: Omit<RecentDocument, 'root'>,
    event: 'opened' | 'closed'
  ): void {
    const recent: RecentDocument = {
      ...document,
      root: this._serverRoot,
      timestamp: document.timestamp ?? Date.now()
    };
    this._update(recents => {
      // Check if it's already present; if so remove it
      const list = recents[event];
      const existingIndex = list.findIndex(r => r.path === recent.path);
      if (existingIndex >= 0) {
        list.splice(existingIndex, 1);
      }
      // Add to the front of the list
      list.unshift(recent);
    });
  }

  /**
   * Clear the recents list
   */
  clearRecents(): void {
    this._update(recents => {
      recents.opened = [];
      recents.closed = [];
    });
  }

  /**
   * Remove the document from recents list.
   */
  removeRecent(document: RecentDocument, event: 'opened' | 'closed'): void {
    this._removeRecent(document.path, [event]);
  }

  /**
   * Load the recent documents again from the state database.
   *
   * Use it when another browser tab or window changed the recent documents
   * in a state database that they share. The changes of this manager that are
   * not saved yet are kept. The paths are not validated.
   */
  async reload(): Promise<void> {
    await this._reload(false);
  }

  /**
   * Check if the recent item is valid, remove if it from both lists if it is not.
   */
  async validate(recent: RecentDocument): Promise<boolean> {
    const valid = await this._isValid(recent);
    if (!valid) {
      this._removeRecent(recent.path);
    }
    return valid;
  }

  /**
   * Set server root dir.
   *
   * Note: protected to allow unit-testing.
   */
  protected updateRootDir() {
    this._serverRoot = PageConfig.getOption('serverRoot');
  }

  /**
   * Remove a path from both lists (opened and closed).
   */
  private _removeRecent(
    path: string,
    lists: ('opened' | 'closed')[] = ['opened', 'closed']
  ): void {
    if (!lists.some(type => this._recents[type].some(r => r.path === path))) {
      return;
    }
    this._update(recents => {
      for (const type of lists) {
        recents[type] = recents[type].filter(r => r.path !== path);
      }
    });
  }

  /**
   * Apply a change to the lists in memory, and save it.
   */
  private _update(operation: Private.Operation): void {
    operation(this._recents);
    this._normalize(this._recents);
    this._pending.push(operation);
    this._scheduleSave();
    this._recentsChanged.emit(undefined);
  }

  /**
   * Limit the length of the lists, and put the items of the current server
   * root first.
   */
  private _normalize(recents: Private.RecentsDatabase): void {
    for (const type of ['opened', 'closed'] as const) {
      const list = this._maxRecentsLengthSet
        ? recents[type].slice(0, this._maxRecentsLength)
        : recents[type];
      recents[type] = list.sort((a, b) => {
        if (a.root === b.root) {
          return 0;
        } else {
          return a.root !== this._serverRoot ? 1 : -1;
        }
      });
    }
  }

  /**
   * Check if the path of a given recent document exists.
   */
  private async _isValid(recent: RecentDocument): Promise<boolean> {
    try {
      await this._contentsManager.get(recent.path, { content: false });
    } catch (e) {
      if ((e as ServerConnection.ResponseError).response?.status === 404) {
        return false;
      }
    }
    return true;
  }

  /**
   * Load the recent items from the state, then remove the items whose path
   * does not exist.
   */
  private async _loadRecents(validate: boolean): Promise<void> {
    await this._reload(true);
    if (!validate || this.isDisposed) {
      return;
    }
    const recents = [...this._recents.opened, ...this._recents.closed];
    const invalidPaths = new Set(await this._getInvalidPaths(recents));
    if (this.isDisposed) {
      return;
    }
    for (const path of invalidPaths) {
      this._removeRecent(path);
    }
  }

  /**
   * Read the stored lists, and apply the changes that are not saved yet.
   */
  private async _reload(emit: boolean): Promise<void> {
    const recents = Private.parseRecents(
      await this._stateDB.fetch(Private.stateDBKey)
    );
    if (this.isDisposed) {
      return;
    }
    for (const operation of [...this._saving, ...this._pending]) {
      operation(recents);
    }
    this._normalize(recents);
    if (emit || !Private.isEqual(recents, this._recents)) {
      this._recents = recents;
      this._recentsChanged.emit(undefined);
    }
  }

  /**
   * Get the list of invalid path in recents.
   */
  private async _getInvalidPaths(recents: RecentDocument[]): Promise<string[]> {
    const invalidPathsOrNulls = await Promise.all(
      recents.map(async r => {
        if (await this._isValid(r)) {
          return null;
        } else {
          return r.path;
        }
      })
    );
    return invalidPathsOrNulls.filter(x => typeof x === 'string') as string[];
  }

  /**
   * Save the changes now, or after the save delay.
   */
  private _scheduleSave(): void {
    if (this.isDisposed) {
      return;
    }
    if (this._saveDelay > 0) {
      this._saveDebouncer.invoke().catch(console.warn);
    } else {
      void this._save();
    }
  }

  /**
   * Save the changes to the state, one save at a time.
   */
  private _save(): Promise<void> {
    this._saveQueue = this._saveQueue.then(async () => {
      try {
        await this._saveChanges();
      } catch (e) {
        console.warn('Saving recents failed', e);
      }
    });
    return this._saveQueue;
  }

  /**
   * Apply the changes to the stored lists, which other managers can have
   * changed, and save them.
   */
  private async _saveChanges(): Promise<void> {
    if (!this._pending.length || this.isDisposed) {
      return;
    }
    this._saving = this._pending;
    this._pending = [];
    try {
      const recents = Private.parseRecents(
        await this._stateDB.fetch(Private.stateDBKey)
      );
      for (const operation of this._saving) {
        operation(recents);
      }
      this._normalize(recents);
      await this._stateDB.save(Private.stateDBKey, recents);
    } finally {
      this._saving = [];
    }
    // Show the changes of the other managers.
    await this._reload(false);
  }

  private _recentsChanged = new Signal<this, void>(this);
  private _serverRoot: string;
  private _stateDB: IStateDB;
  private _contentsManager: Contents.IManager;
  private _recents: Private.RecentsDatabase = {
    opened: [],
    closed: []
  };
  private _pending: Private.Operation[] = [];
  private _saving: Private.Operation[] = [];
  private _saveQueue: Promise<void> = Promise.resolve();
  private _saveDebouncer: Debouncer<void>;
  private _saveDelay: number;
  private _isDisposed = false;
  private _maxRecentsLength = 10;
  private _maxRecentsLengthSet = false;
}

/**
 * Namespace for RecentsManager statics.
 */
export namespace RecentsManager {
  /**
   * Initialization options for RecentsManager.
   */
  export interface IOptions {
    /**
     * State database used to store the recent documents.
     */
    stateDB: IStateDB;
    /**
     * Contents manager used for path validation.
     */
    contents: Contents.IManager;
    /**
     * Whether to remove the documents whose path does not exist when the
     * manager loads the state. Each check sends a request to the server.
     *
     * The default is `true`.
     */
    validateOnLoad?: boolean;
    /**
     * Time in milliseconds to wait before the manager saves a change in the
     * state database. Use `0` to save each change at once, for example when
     * several browser tabs share the state database.
     *
     * The default is `500`.
     */
    saveDelay?: number;
  }
}

namespace Private {
  /**
   * Key reserved in the state database.
   */
  export const stateDBKey = 'docmanager:recents';
  /**
   * The data structure for the state database value.
   */
  export type RecentsDatabase = {
    [key: string]: RecentDocument[];
    opened: RecentDocument[];
    closed: RecentDocument[];
  };

  /**
   * A change of the recent documents.
   */
  export type Operation = (recents: RecentsDatabase) => void;

  /**
   * Read the stored recent documents, and keep only the valid items.
   *
   * The state can come from an older version, or from another application
   * that shares the state database.
   */
  export function parseRecents(value: unknown): RecentsDatabase {
    const stored = value as Partial<Record<string, unknown>> | undefined;
    return {
      opened: parseList(stored?.opened),
      closed: parseList(stored?.closed)
    };
  }

  /**
   * Whether two states have the same recent documents.
   */
  export function isEqual(a: RecentsDatabase, b: RecentsDatabase): boolean {
    return (
      JSON.stringify([a.opened, a.closed]) ===
      JSON.stringify([b.opened, b.closed])
    );
  }

  /**
   * Keep only the valid recent documents of a stored list.
   */
  function parseList(value: unknown): RecentDocument[] {
    if (!Array.isArray(value)) {
      return [];
    }
    return value.filter((item): item is RecentDocument => {
      const recent = item as Partial<RecentDocument> | null;
      return (
        typeof recent?.path === 'string' &&
        typeof recent.root === 'string' &&
        typeof recent.contentType === 'string'
      );
    });
  }
}
