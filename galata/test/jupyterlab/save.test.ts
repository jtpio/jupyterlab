// Copyright (c) Jupyter Development Team.
// Distributed under the terms of the Modified BSD License.

import type { IJupyterLabPageFixture } from '@jupyterlab/galata';
import { expect, galata, test } from '@jupyterlab/galata';

const DEFAULT_NAME = 'untitled';
const EXTENSION = {
  Text: '.txt',
  Notebook: '.ipynb',
  Markdown: '.md'
};

for (const type of ['Text', 'Notebook', 'Markdown']) {
  test(`Prompt to rename new ${type} file`, async ({ page }) => {
    await page.menu.clickMenuItem(
      type === 'Notebook' ? `File>New>${type}` : `File>New>${type} File`
    );

    await page
      .locator(`[role="main"] >> text=${DEFAULT_NAME}${EXTENSION[type]}`)
      .waitFor();

    if (type === 'Notebook') {
      // Select the kernel
      await page.click('.jp-Dialog >> button >> text=Select');
    }

    // Save is enabled once the document has loaded, and an open menu does
    // not update its items.
    await page.waitForFunction(() =>
      window.jupyterapp.commands.isEnabled('docmanager:save')
    );
    await page.menu.clickMenuItem(
      type === 'Markdown' ? `File>Save ${type} File` : `File>Save ${type}`
    );

    await page.locator('.jp-Dialog >> text=Rename file').waitFor();

    await expect(
      page.locator('.jp-Dialog >> input[placeholder="File name"]')
    ).toHaveValue(
      type === 'Notebook'
        ? `U${DEFAULT_NAME.slice(1)}${EXTENSION[type]}`
        : `${DEFAULT_NAME}${EXTENSION[type]}`
    );

    await page.click('.jp-Dialog >> button >> text=Cancel');
  });
}

for (const type of ['Text', 'Notebook', 'Markdown']) {
  test(`Should not prompt to rename new renamed ${type} file`, async ({
    page
  }) => {
    await page.menu.clickMenuItem(
      type === 'Notebook' ? `File>New>${type}` : `File>New>${type} File`
    );

    await page
      .locator(`[role="main"] >> text=${DEFAULT_NAME}${EXTENSION[type]}`)
      .waitFor();

    if (type === 'Notebook') {
      // Select the kernel
      await page.click('.jp-Dialog >> button >> text=Select');
    }

    await page.menu.clickMenuItem(
      type === 'Markdown' ? `File>Rename ${type} File…` : `File>Rename ${type}…`
    );

    await page.fill('.jp-Dialog >> input', `dummy${EXTENSION[type]}`);

    await page.click('.jp-Dialog >> button >> text=Rename');

    // The file stays untitled until the server confirms the rename.
    await page
      .locator(`[role="main"] >> text=dummy${EXTENSION[type]}`)
      .waitFor();

    await page.menu.clickMenuItem(
      type === 'Markdown' ? `File>Save ${type} File` : `File>Save ${type}`
    );

    await expect(page.locator('.jp-Dialog')).toHaveCount(0);
  });
}

/**
 * Get the text of a file, or the cell sources of a notebook, from the server.
 */
async function getSavedText(
  page: IJupyterLabPageFixture,
  path: string
): Promise<string | string[]> {
  return page.evaluate(async path => {
    const { contents } = window.jupyterapp.serviceManager;
    const { content } = await contents.get(path);
    return typeof content === 'string'
      ? content
      : content.cells.map(cell => cell.source);
  }, path);
}

test.describe('Trim trailing whitespace on save', () => {
  test.use({
    mockSettings: {
      ...galata.DEFAULT_SETTINGS,
      '@jupyterlab/notebook-extension:tracker': {
        trimTrailingWhitespaceOnSave: true
      },
      '@jupyterlab/fileeditor-extension:plugin': {
        trimTrailingWhitespaceOnSave: true
      }
    }
  });

  test('should trim the code cells of a notebook', async ({
    page,
    tmpPath
  }) => {
    const name = 'trim.ipynb';
    const path = `${tmpPath}/${name}`;
    await page.notebook.createNew(name);
    await page.notebook.setCell(0, 'code', 'a = 1  ');
    await page.notebook.addCell('markdown', 'line  ');
    await page.notebook.addCell('code', 'b = 2');

    // Leave the cursor after trailing whitespace.
    await page.notebook.enterCellEditingMode(2);
    await page.keyboard.press('Control+End');
    await page.keyboard.type('  ');
    await page.notebook.save();
    expect(await getSavedText(page, path)).toEqual([
      'a = 1',
      'line  ',
      'b = 2  '
    ]);

    await page.notebook.leaveCellEditingMode(2);
    await page.notebook.save();
    expect(await getSavedText(page, path)).toEqual([
      'a = 1',
      'line  ',
      'b = 2'
    ]);
  });

  test('should trim a text file', async ({ page, tmpPath }) => {
    const name = 'trim.py';
    const path = `${tmpPath}/${name}`;
    await page.contents.uploadContent('a = 1  \nb = 2\t\n', 'text', path);
    await page.filebrowser.open(name);

    // Leave the cursor after trailing whitespace.
    const editor = page.locator('.jp-FileEditor .cm-content');
    await editor.click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('c = 3  ');
    await page.evaluate(() =>
      window.jupyterapp.commands.execute('docmanager:save')
    );
    expect(await getSavedText(page, path)).toBe('a = 1\nb = 2\nc = 3  ');

    await editor.blur();
    await page.evaluate(() =>
      window.jupyterapp.commands.execute('docmanager:save')
    );
    expect(await getSavedText(page, path)).toBe('a = 1\nb = 2\nc = 3');
  });

  test('should not trim a Markdown file', async ({ page, tmpPath }) => {
    const name = 'trim.md';
    const path = `${tmpPath}/${name}`;
    await page.contents.uploadContent('line  \nbreak', 'text', path);
    await page.filebrowser.open(name);

    await page.locator('.jp-FileEditor .cm-content').click();
    await page.keyboard.press('Control+End');
    await page.keyboard.type('!');
    await page.evaluate(() =>
      window.jupyterapp.commands.execute('docmanager:save')
    );
    expect(await getSavedText(page, path)).toBe('line  \nbreak!');
  });
});
