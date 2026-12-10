/*
 * Copyright (c) Jupyter Development Team.
 * Distributed under the terms of the Modified BSD License.
 */

import type {
  JupyterFrontEnd,
  JupyterFrontEndPlugin
} from '@jupyterlab/application';
import { IRecentsManager, RecentsManager } from '@jupyterlab/docmanager';
import { ISettingRegistry } from '@jupyterlab/settingregistry';
import { IStateDB } from '@jupyterlab/statedb';
import { ITranslator, nullTranslator } from '@jupyterlab/translation';

/**
 * A namespace for command IDs.
 */
namespace CommandIDs {
  export const clearRecents = 'docmanager:clear-recents';
}

namespace PluginIDs {
  export const recentsManager = '@jupyterlab/docmanager-extension:recents';
  export const recentsCommands =
    '@jupyterlab/docmanager-extension:recents-commands';
  export const reopenClosed =
    '@jupyterlab/docmanager-extension:reopen-recently-closed';
  export const mainPlugin = '@jupyterlab/docmanager-extension:plugin';
}

export const recentsManagerPlugin: JupyterFrontEndPlugin<IRecentsManager> = {
  id: PluginIDs.recentsManager,
  description: 'Provides a manager of recently opened and closed documents.',
  autoStart: true,
  requires: [IStateDB],
  provides: IRecentsManager,
  activate: (app: JupyterFrontEnd, stateDB: IStateDB): IRecentsManager => {
    return new RecentsManager({
      stateDB: stateDB,
      contents: app.serviceManager.contents
    });
  }
};

/**
 * The command and the setting of the recent documents.
 *
 * They are in a separate plugin, so that they also work with another
 * provider of the recents manager.
 */
export const recentsCommandsPlugin: JupyterFrontEndPlugin<void> = {
  id: PluginIDs.recentsCommands,
  description:
    'Adds the command to clear the recent documents, and applies the maximal number of recent documents from the settings.',
  autoStart: true,
  optional: [IRecentsManager, ISettingRegistry, ITranslator],
  activate: (
    app: JupyterFrontEnd,
    recentsManager: IRecentsManager | null,
    settingRegistry: ISettingRegistry | null,
    translator: ITranslator | null
  ): void => {
    if (!recentsManager) {
      return;
    }
    const trans = (translator ?? nullTranslator).load('jupyterlab');

    const updateSettings = (settings: ISettingRegistry.ISettings) => {
      recentsManager.maximalRecentsLength = settings.get('maxNumberRecents')
        .composite as number;
    };

    if (settingRegistry && 'maximalRecentsLength' in recentsManager) {
      void Promise.all([
        app.restored,
        settingRegistry.load(PluginIDs.mainPlugin)
      ]).then(([_, settings]) => {
        settings.changed.connect(updateSettings);
        updateSettings(settings);
      });
    }

    // Another provider of the recents manager can add its own command.
    if (app.commands.hasCommand(CommandIDs.clearRecents)) {
      return;
    }
    app.commands.addCommand(CommandIDs.clearRecents, {
      execute: () => {
        if (recentsManager.clearRecents) {
          recentsManager.clearRecents();
          return;
        }
        for (const event of ['opened', 'closed'] as const) {
          const recents =
            event === 'opened'
              ? recentsManager.recentlyOpened
              : recentsManager.recentlyClosed;
          for (const recent of recents) {
            recentsManager.removeRecent(recent, event);
          }
        }
      },
      isEnabled: () =>
        recentsManager.recentlyOpened.length != 0 ||
        recentsManager.recentlyClosed.length != 0,
      label: trans.__('Clear Recent Documents'),
      caption: trans.__('Clear the list of recently opened items.'),
      describedBy: {
        args: {
          type: 'object',
          properties: {}
        }
      }
    });
  }
};
