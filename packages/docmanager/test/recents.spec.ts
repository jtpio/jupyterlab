/*
 * Copyright (c) Jupyter Development Team.
 * Distributed under the terms of the Modified BSD License.
 */

import { PromiseDelegate } from '@lumino/coreutils';
import { StateDB } from '@jupyterlab/statedb';
import { ServiceManagerMock } from '@jupyterlab/services/lib/testutils';
import type { Contents, ServiceManager } from '@jupyterlab/services';
import type { RecentDocument } from '../src';
import { RecentsManager } from '../src';
import { PageConfig } from '@jupyterlab/coreutils';

describe('@jupyterlab/docmanager', () => {
  let manager: TestRecentsManager;
  let services: ServiceManager.IManager;

  class TestRecentsManager extends RecentsManager {
    public updateRootDir() {
      return super.updateRootDir();
    }
  }

  beforeAll(() => {
    services = new ServiceManagerMock();
  });

  beforeEach(() => {
    const stateDB = new StateDB();
    manager = new TestRecentsManager({
      stateDB,
      contents: services.contents
    });
  });

  afterEach(() => {
    manager.dispose();
    jest.restoreAllMocks();
  });

  /**
   * Wait for the pending state database reads and writes.
   */
  const waitForState = (ms = 0) =>
    new Promise(resolve => setTimeout(resolve, ms));

  /**
   * Make the contents manager answer after a delay, with a 404 error for the
   * paths that start with `gone`.
   */
  const mockContents = () => {
    jest
      .spyOn(services.contents, 'get')
      .mockImplementation(async (path: string) => {
        await waitForState(10);
        if (path.startsWith('gone')) {
          throw { response: { status: 404 } };
        }
        return {} as Contents.IModel;
      });
  };

  /**
   * Create a manager that saves each change at once, without path checks.
   */
  const createShared = (stateDB: StateDB, saveDelay = 0) =>
    new TestRecentsManager({
      stateDB,
      contents: services.contents,
      validateOnLoad: false,
      saveDelay
    });

  /**
   * Save recently opened documents of the current server root.
   */
  const saveOpened = (stateDB: StateDB, paths: string[]) =>
    stateDB.save('docmanager:recents', {
      opened: paths.map(path => ({
        root: PageConfig.getOption('serverRoot'),
        path,
        contentType: 'text/x-python'
      })),
      closed: []
    });

  /**
   * Get the paths of the saved recently opened documents.
   */
  const storedPaths = async (stateDB: StateDB): Promise<string[]> => {
    const stored = (await stateDB.fetch('docmanager:recents')) as {
      opened: RecentDocument[];
    };
    return stored.opened.map(recent => recent.path);
  };

  const setRootDir = (dir: string) => {
    PageConfig.setOption('serverRoot', dir);
    manager.updateRootDir();
  };

  describe('RecentsManager', () => {
    describe('#constructor()', () => {
      it('should create a new recents manager', () => {
        expect(manager).toBeInstanceOf(RecentsManager);
      });

      it('should emit `changed` signal after loading', async () => {
        const stateDB = new StateDB();
        const done = new PromiseDelegate<boolean>();
        manager = new TestRecentsManager({
          stateDB,
          contents: services.contents
        });
        manager.changed.connect(() => {
          done.resolve(true);
        });
        expect(await done.promise).toBe(true);
      });

      it('should check the paths when the state is loaded', async () => {
        const stateDB = new StateDB();
        await saveOpened(stateDB, ['test.py']);
        const get = jest.spyOn(services.contents, 'get');
        const other = new TestRecentsManager({
          stateDB,
          contents: services.contents
        });
        await waitForState();
        expect(get).toHaveBeenCalled();
        other.dispose();
      });

      it('should not check the paths with `validateOnLoad` false', async () => {
        const stateDB = new StateDB();
        await saveOpened(stateDB, ['test.py']);
        const get = jest.spyOn(services.contents, 'get');
        const other = createShared(stateDB);
        await waitForState();
        expect(get).not.toHaveBeenCalled();
        expect(other.recentlyOpened.map(r => r.path)).toEqual(['test.py']);
        other.dispose();
      });

      it('should remove the paths that do not exist', async () => {
        const stateDB = new StateDB();
        await saveOpened(stateDB, ['gone.py', 'kept.py']);
        mockContents();
        const other = new TestRecentsManager({
          stateDB,
          contents: services.contents,
          saveDelay: 0
        });
        await waitForState(50);
        expect(other.recentlyOpened.map(r => r.path)).toEqual(['kept.py']);
        expect(await storedPaths(stateDB)).toEqual(['kept.py']);
        other.dispose();
      });

      it('should ignore the malformed documents', async () => {
        const stateDB = new StateDB();
        await stateDB.save('docmanager:recents', {
          opened: [
            null,
            { path: 1 },
            {
              root: PageConfig.getOption('serverRoot'),
              path: 'test.py',
              contentType: 'text/x-python'
            }
          ],
          closed: 'not a list'
        });
        const other = createShared(stateDB);
        await waitForState();
        expect(other.recentlyOpened.map(r => r.path)).toEqual(['test.py']);
        expect(other.recentlyClosed.length).toBe(0);
        other.dispose();
      });

      it('should keep the documents added while the state loads', async () => {
        const stateDB = new StateDB();
        await saveOpened(stateDB, ['stored.py']);
        const other = createShared(stateDB, 500);
        other.addRecent(
          { path: 'added.py', contentType: 'text/x-python' },
          'opened'
        );
        await waitForState();
        expect(other.recentlyOpened.map(r => r.path)).toEqual([
          'added.py',
          'stored.py'
        ]);
        other.dispose();
      });
    });

    describe('#isDisposed', () => {
      it('should test whether the manager is disposed', () => {
        expect(manager.isDisposed).toBe(false);
        manager.dispose();
        expect(manager.isDisposed).toBe(true);
      });
    });

    describe('#addRecent()', () => {
      it('should add a document to recently opened list', () => {
        expect(manager.recentlyOpened.length).toBe(0);
        manager.addRecent(
          { path: 'test.py', contentType: 'text/x-python' },
          'opened'
        );
        expect(manager.recentlyOpened.length).toBe(1);
        expect(manager.recentlyClosed.length).toBe(0);
        expect(manager.recentlyOpened[0].path).toBe('test.py');
        manager.addRecent({ path: 'test', contentType: 'directory' }, 'opened');
        expect(manager.recentlyOpened.length).toBe(2);
      });

      it('should add a document to recently closed list', () => {
        expect(manager.recentlyClosed.length).toBe(0);
        manager.addRecent(
          { path: 'test.py', contentType: 'text/x-python' },
          'closed'
        );
        expect(manager.recentlyClosed.length).toBe(1);
        expect(manager.recentlyOpened.length).toBe(0);
        expect(manager.recentlyClosed[0].path).toBe('test.py');
        manager.addRecent({ path: 'test', contentType: 'directory' }, 'closed');
        expect(manager.recentlyClosed.length).toBe(2);
      });

      it('should auto-populate root dir', () => {
        manager.addRecent({ path: 'test', contentType: 'directory' }, 'opened');
        expect(manager.recentlyOpened[0].root).toBe(
          PageConfig.getOption('serverRoot')
        );
      });

      it('should stamp the time of the last opening', () => {
        const before = Date.now();
        manager.addRecent(
          { path: 'test.py', contentType: 'text/x-python' },
          'opened'
        );
        expect(manager.recentlyOpened[0].timestamp).toBeGreaterThanOrEqual(
          before
        );
      });

      it('should keep the documents that another manager saved', async () => {
        const stateDB = new StateDB();
        const first = createShared(stateDB);
        const second = createShared(stateDB);
        await waitForState();
        first.addRecent(
          { path: 'a.py', contentType: 'text/x-python' },
          'opened'
        );
        await waitForState();
        // The second manager does not know about `a.py` when it saves.
        expect(second.recentlyOpened.length).toBe(0);
        second.addRecent(
          { path: 'b.py', contentType: 'text/x-python' },
          'opened'
        );
        await waitForState();
        expect(await storedPaths(stateDB)).toEqual(['b.py', 'a.py']);
        expect(second.recentlyOpened.map(r => r.path)).toEqual([
          'b.py',
          'a.py'
        ]);
        first.dispose();
        second.dispose();
      });
    });

    describe('#removeRecent()', () => {
      it('should remove a document by path from correct list', () => {
        const document = { path: 'test.py', contentType: 'text/x-python' };
        manager.addRecent(document, 'opened');
        manager.addRecent(document, 'closed');
        expect(manager.recentlyOpened.length).toBe(1);
        expect(manager.recentlyClosed.length).toBe(1);
        manager.removeRecent(manager.recentlyOpened[0], 'closed');
        expect(manager.recentlyOpened.length).toBe(1);
        expect(manager.recentlyClosed.length).toBe(0);
      });
    });

    describe('#recentlyOpened()', () => {
      it('should filter out items from other root directories', () => {
        setRootDir('root_a');
        manager.addRecent({ path: 'a', contentType: 'directory' }, 'opened');
        setRootDir('root_b');
        manager.addRecent({ path: 'b', contentType: 'directory' }, 'opened');
        // Check for `root_b` (most recent)
        expect(manager.recentlyOpened.length).toBe(1);
        expect(manager.recentlyOpened[0].root).toBe('root_b');
        // Switch back to `root_a`
        setRootDir('root_a');
        expect(manager.recentlyOpened.length).toBe(1);
        expect(manager.recentlyOpened[0].root).toBe('root_a');
      });
    });

    describe('#recentlyClosed()', () => {
      it('should filter out items from other root directories', () => {
        setRootDir('root_a');
        manager.updateRootDir();
        manager.addRecent({ path: 'a', contentType: 'directory' }, 'closed');
        setRootDir('root_b');
        manager.addRecent({ path: 'b', contentType: 'directory' }, 'closed');
        // Check for `root_b` (most recent)
        expect(manager.recentlyClosed.length).toBe(1);
        expect(manager.recentlyClosed[0].root).toBe('root_b');
        // Switch back to `root_a`
        setRootDir('root_a');
        expect(manager.recentlyClosed.length).toBe(1);
        expect(manager.recentlyClosed[0].root).toBe('root_a');
      });
    });

    describe('#maximalRecentsLength', () => {
      it('should limit the number of items', () => {
        manager.maximalRecentsLength = 3;
        for (let i = 0; i < 10; i++) {
          const item = { path: `item${i}`, contentType: 'text/x-python' };
          manager.addRecent(item, 'opened');
          manager.addRecent(item, 'closed');
        }
        expect(manager.recentlyClosed.length).toBe(3);
        expect(manager.recentlyOpened.length).toBe(3);
        manager.maximalRecentsLength = 2;
        expect(manager.recentlyClosed.length).toBe(2);
        expect(manager.recentlyOpened.length).toBe(2);
      });
      it('should report current limit', () => {
        manager.maximalRecentsLength = 5;
        expect(manager.maximalRecentsLength).toBe(5);
      });
      it('should default to a non-negative number', () => {
        expect(manager.maximalRecentsLength).toBeGreaterThanOrEqual(0);
      });

      it('should keep the saved items until the limit is set', async () => {
        const stateDB = new StateDB();
        const paths = Array.from({ length: 15 }, (_, i) => `item${i}.py`);
        await saveOpened(stateDB, paths);
        const other = createShared(stateDB);
        await waitForState();
        other.addRecent(
          { path: 'new.py', contentType: 'text/x-python' },
          'opened'
        );
        await waitForState();
        expect((await storedPaths(stateDB)).length).toBe(16);
        other.maximalRecentsLength = 20;
        expect(other.recentlyOpened.length).toBe(16);
        other.dispose();
      });
    });

    describe('#reload()', () => {
      it('should load the documents saved by another manager', async () => {
        const stateDB = new StateDB();
        const first = createShared(stateDB);
        const second = createShared(stateDB);
        await waitForState();
        first.addRecent(
          { path: 'test.py', contentType: 'text/x-python' },
          'opened'
        );
        await waitForState();
        expect(second.recentlyOpened.length).toBe(0);
        await second.reload();
        expect(second.recentlyOpened.map(r => r.path)).toEqual(['test.py']);
        first.dispose();
        second.dispose();
      });

      it('should keep the changes that are not saved yet', async () => {
        const stateDB = new StateDB();
        const other = createShared(stateDB, 500);
        await waitForState();
        other.addRecent(
          { path: 'new.py', contentType: 'text/x-python' },
          'opened'
        );
        await other.reload();
        expect(other.recentlyOpened.map(r => r.path)).toEqual(['new.py']);
        other.dispose();
      });

      it('should not emit `changed` if nothing changed', async () => {
        const other = createShared(new StateDB());
        await waitForState();
        const changed = jest.fn();
        other.changed.connect(changed);
        await other.reload();
        expect(changed).not.toHaveBeenCalled();
        other.dispose();
      });

      it('should not keep the paths that the first load removes', async () => {
        const stateDB = new StateDB();
        await saveOpened(stateDB, ['gone.py']);
        mockContents();
        const other = new TestRecentsManager({
          stateDB,
          contents: services.contents,
          saveDelay: 0
        });
        await waitForState();
        // Another tab adds a document while the paths are checked.
        await saveOpened(stateDB, ['kept.py', 'gone.py']);
        await other.reload();
        await waitForState(50);
        expect(other.recentlyOpened.map(r => r.path)).toEqual(['kept.py']);
        expect(await storedPaths(stateDB)).toEqual(['kept.py']);
        other.dispose();
      });
    });

    describe('#changed()', () => {
      it('should emit when new item is added', async () => {
        const done = new PromiseDelegate<boolean>();
        manager.changed.connect(() => {
          done.resolve(true);
        });
        const item = { path: `test.py`, contentType: 'text/x-python' };
        manager.addRecent(item, 'opened');
        expect(await done.promise).toBe(true);
      });
      it('should emit when an item is removed', async () => {
        const done = new PromiseDelegate<boolean>();
        const item = { path: `test.py`, contentType: 'text/x-python' };
        manager.addRecent(item, 'opened');
        manager.changed.connect(() => {
          done.resolve(true);
        });
        manager.removeRecent(manager.recentlyOpened[0], 'opened');
        expect(await done.promise).toBe(true);
      });
    });
  });
});
