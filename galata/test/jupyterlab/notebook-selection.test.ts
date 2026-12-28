// Copyright (c) Jupyter Development Team.
// Distributed under the terms of the Modified BSD License.

import { expect, galata, test } from '@jupyterlab/galata';
import * as path from 'path';

const fileName = '20_empty_cells.ipynb';
const SCROLLER = '.jp-WindowedPanel-outer';
const SELECTED_CELLS = '.jp-Notebook-cell.jp-mod-selected';

test.use({
  // Playwright hides the scrollbars in headless Chromium by default
  launchOptions: async ({ launchOptions }, use) => {
    await use({ ...launchOptions, ignoreDefaultArgs: ['--hide-scrollbars'] });
  }
});

test.describe('Notebook cell selection', () => {
  test.beforeEach(async ({ page, tmpPath }) => {
    await page.contents.uploadFile(
      path.resolve(__dirname, `./notebooks/${fileName}`),
      `${tmpPath}/${fileName}`
    );
    await page.filebrowser.refresh();
    await page.notebook.open(fileName, { noKernel: true });
    await page.locator('.jp-NotebookPanel').waitFor();
    await page.notebook.activate(fileName);

    await page.notebook.selectCells(0, 2);
    await expect(page.locator(SELECTED_CELLS)).toHaveCount(3);
  });

  test('should keep the selection when dragging the scrollbar', async ({
    page
  }) => {
    const scroller = page.locator(SCROLLER);
    const box = (await scroller.boundingBox())!;
    const x = box.x + box.width - 5;

    await page.mouse.move(x, box.y + 0.1 * box.height);
    await page.mouse.down();
    await page.mouse.move(x, box.y + 0.3 * box.height, { steps: 5 });
    await page.mouse.up();

    // The notebook only scrolls if the press was on the scrollbar
    await expect
      .poll(() => scroller.evaluate(node => node.scrollTop))
      .toBeGreaterThan(0);
    await expect(page.locator(SELECTED_CELLS)).toHaveCount(3);
  });

  test('should keep the selection when using the cell toolbar after the scrollbar', async ({
    page
  }) => {
    const scroller = page.locator(SCROLLER);
    const box = (await scroller.boundingBox())!;

    await scroller.click({
      position: { x: box.width - 5, y: 0.1 * box.height }
    });
    await page
      .locator('.jp-mod-active .jp-cell-toolbar')
      .locator('[data-command="notebook:move-cell-down"]')
      .click();

    await expect(page.locator('.jp-Notebook-cell').first()).not.toHaveClass(
      /jp-mod-selected/
    );
    await expect(page.locator(SELECTED_CELLS)).toHaveCount(3);
  });

  test('should clear the selection when clicking outside of the cells', async ({
    page
  }) => {
    await page.locator(SCROLLER).click({ position: { x: 3, y: 3 } });

    await expect(page.locator(SELECTED_CELLS)).toHaveCount(1);
  });

  test('should keep the selection made by dragging over the cells', async ({
    page
  }) => {
    const prompts = page.locator('.jp-Notebook-cell .jp-InputArea-prompt');

    await prompts.nth(3).hover();
    await page.keyboard.down('Shift');
    await page.mouse.down();
    await prompts.nth(5).hover();
    await page.mouse.up();
    await page.keyboard.up('Shift');

    await expect(page.locator(SELECTED_CELLS)).toHaveCount(6);
  });

  test.describe('with the minimap', () => {
    test.use({
      mockSettings: {
        ...galata.DEFAULT_SETTINGS,
        '@jupyterlab/notebook-extension:tracker': {
          ...galata.DEFAULT_SETTINGS['@jupyterlab/notebook-extension:tracker'],
          windowingMode: 'full',
          showMinimap: true
        }
      }
    });

    test('should clear the selection when pressing a minimap item', async ({
      page
    }) => {
      await page
        .locator('.jp-WindowedPanel-scrollbar-item[data-index="10"]')
        .hover();
      await page.mouse.down();

      await expect(
        page.locator('.jp-mod-active[data-windowed-list-index="10"]')
      ).toBeVisible();
      await expect(page.locator(SELECTED_CELLS)).toHaveCount(1);
      await page.mouse.up();
    });
  });
});
