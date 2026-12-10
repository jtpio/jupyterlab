// Copyright (c) Jupyter Development Team.
// Distributed under the terms of the Modified BSD License.

import type { CommandRegistry } from '@lumino/commands';
import { Signal } from '@lumino/signaling';
import { PathExt, Time } from '@jupyterlab/coreutils';
import type {
  IRunningSessionManagers,
  IRunningSessions
} from '@jupyterlab/running';
import type { ITranslator } from '@jupyterlab/translation';
import type { IRecentsManager, RecentDocument } from '@jupyterlab/docmanager';
import type { DocumentRegistry } from '@jupyterlab/docregistry';
import { fileIcon, LabIcon } from '@jupyterlab/ui-components';

/**
 * Add a section of recent documents to the running panel.
 *
 * @param options - The options of the section.
 */
export function addRecentsSessionManager(
  options: addRecentsSessionManager.IOptions
): void {
  const {
    managers,
    recentsManager,
    commands,
    docRegistry,
    translator,
    event,
    showTime = false
  } = options;
  const trans = translator.load('jupyterlab');
  const opened = event === 'opened';

  // The directories are in the list of recently opened documents, to open
  // them again in the file browser, but they are not documents.
  const recents = () =>
    (opened
      ? recentsManager.recentlyOpened
      : recentsManager.recentlyClosed
    ).filter(recent => recent.contentType !== 'directory');

  // The refresh button emits this signal too, to update the times.
  const runningChanged = new Signal<IRecentsManager, void>(recentsManager);
  recentsManager.changed.connect(() => runningChanged.emit(undefined));

  // The section can render at once when it is added, so the class must be
  // defined before.
  class RecentItem implements IRunningSessions.IRunningItem {
    constructor(recent: RecentDocument) {
      this._recent = recent;
    }
    async open() {
      const recent = this._recent;
      const isValid = await recentsManager.validate(recent);
      if (!isValid) {
        return;
      }
      await commands.execute('docmanager:open', {
        path: recent.path,
        factory: recent.factory
      });
      if (!opened) {
        recentsManager.removeRecent(recent, 'closed');
      }
    }
    shutdown() {
      recentsManager.removeRecent(this._recent, event);
    }
    icon() {
      if (!this._recent.factory) {
        return fileIcon;
      }
      // Prefer path inference as it is more granular.
      const fileTypes = docRegistry.getFileTypesForPath(this._recent.path);
      for (const fileType of fileTypes) {
        const icon = fileType.icon;
        if (icon instanceof LabIcon) {
          return icon;
        }
      }
      // Fallback to factory-base inference.
      const factory = docRegistry.getWidgetFactory(this._recent.factory);
      if (factory) {
        for (const fileTypeName of factory.fileTypes) {
          const fileType = docRegistry.getFileType(fileTypeName);
          const icon = fileType?.icon;
          if (icon instanceof LabIcon) {
            return icon;
          }
        }
      }
      return fileIcon;
    }
    label() {
      return PathExt.basename(this._recent.path);
    }
    labelTitle() {
      return this._recent.path;
    }
    detail() {
      const { timestamp } = this._recent;
      if (!showTime || timestamp === undefined) {
        return '';
      }
      return Time.formatHuman(new Date(timestamp), 'short');
    }

    private _recent: RecentDocument;
  }

  managers.add({
    id: opened ? 'jp-running-recently-opened' : 'jp-running-recently-closed',
    name: opened ? trans.__('Recently Opened') : trans.__('Recently Closed'),
    supportsMultipleViews: false,
    running: () => recents().map(recent => new RecentItem(recent)),
    shutdownAll: () => {
      for (const recent of recents()) {
        recentsManager.removeRecent(recent, event);
      }
    },
    refreshRunning: () => {
      // Remove the documents that do not exist anymore.
      for (const recent of recents()) {
        void recentsManager.validate(recent);
      }
      runningChanged.emit(undefined);
    },
    runningChanged,
    shutdownLabel: trans.__('Forget'),
    shutdownAllLabel: trans.__('Forget All'),
    shutdownAllConfirmationText: opened
      ? trans.__(
          'Are you sure you want to clear the list of recently opened documents?'
        )
      : trans.__('Are you sure you want to clear recently closed tabs?')
  });
}

/**
 * A namespace for the options of `addRecentsSessionManager`.
 */
export namespace addRecentsSessionManager {
  /**
   * The options of a section of recent documents.
   */
  export interface IOptions {
    /**
     * The IRunningSessionManagers used to register this section.
     */
    managers: IRunningSessionManagers;
    /**
     * The recent documents manager.
     */
    recentsManager: IRecentsManager;
    /**
     * The command registry.
     */
    commands: CommandRegistry;
    /**
     * The document registry.
     */
    docRegistry: DocumentRegistry;
    /**
     * The translator to use.
     */
    translator: ITranslator;
    /**
     * The list of documents to show: the recently opened or the recently
     * closed documents.
     */
    event: 'opened' | 'closed';
    /**
     * Whether to show when each document was opened or closed.
     *
     * The default is `false`.
     */
    showTime?: boolean;
  }
}

/**
 * Add the 'recently closed' section to the running panel.
 *
 * @param managers - The IRunningSessionManagers used to register this section.
 * @param recentsManager - The recent documents manager.
 * @param commands - The command registry.
 * @param docRegistry - Document registry.
 * @param translator - The translator to use.
 */
export function addRecentlyClosedSessionManager(
  managers: IRunningSessionManagers,
  recentsManager: IRecentsManager,
  commands: CommandRegistry,
  docRegistry: DocumentRegistry,
  translator: ITranslator
): void {
  addRecentsSessionManager({
    managers,
    recentsManager,
    commands,
    docRegistry,
    translator,
    event: 'closed'
  });
}
